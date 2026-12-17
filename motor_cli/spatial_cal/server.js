'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const PORT = Number(process.env.SPATIAL_PORT || 8782);
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const VENDOR_DIR = path.resolve(__dirname, '..', '..', 'cdpr_sim', 'vendor');
const BRIDGE_SCRIPT = path.resolve(__dirname, '..', 'serial-bridge.ps1');
const BOARDS_CONFIG = path.resolve(__dirname, '..', 'boards.json');

const SPOOL_RADIUS_MM = 10.0; // Ø20 mm drum -> 62.83 mm / rev
const SPOOL_CIRC_MM = 2 * Math.PI * SPOOL_RADIUS_MM;
const MAX_RATE_HZ = 40000;

// Exact CAD anchor coordinates in millimetres (Z-up, centered at XY=0, cube center Z=270 mm)
// Matches cdpr_sim/app.js: inner 500x500, top guides (±250, ±206, 465), lower winches (±250, ±206, 75)
const CUBE_CENTER = [0, 0, 270];
const CORNERS = [
  { id: 'TOP_FL', label: 'Top Front-Left',   pos: [-250, -206, 465] },
  { id: 'TOP_FR', label: 'Top Front-Right',  pos: [ 250, -206, 465] },
  { id: 'TOP_BR', label: 'Top Back-Right',   pos: [ 250,  206, 465] },
  { id: 'TOP_BL', label: 'Top Back-Left',    pos: [-250,  206, 465] },
  { id: 'BOT_FL', label: 'Bot Front-Left',   pos: [-250, -206,  75] },
  { id: 'BOT_FR', label: 'Bot Front-Right',  pos: [ 250, -206,  75] },
  { id: 'BOT_BR', label: 'Bot Back-Right',   pos: [ 250,  206,  75] },
  { id: 'BOT_BL', label: 'Bot Back-Left',    pos: [-250,  206,  75] },
].map((c) => {
  const dx = c.pos[0] - CUBE_CENTER[0];
  const dy = c.pos[1] - CUBE_CENTER[1];
  const dz = c.pos[2] - CUBE_CENTER[2];
  const n = Math.hypot(dx, dy, dz) || 1;
  return { ...c, unit: [dx / n, dy / n, dz / n] };
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function norm3(v) {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len < 1e-6) return [0, 0, 0];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function rotateYawZ(v, deg) {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.')) {
        return n.address;
      }
    }
  }
  return '127.0.0.1';
}

function loadBoardConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(BOARDS_CONFIG, 'utf8'));
    if (Array.isArray(cfg?.boards)) return cfg;
  } catch {}
  return { boards: [] };
}

function saveBoardConfig(cfg) {
  fs.writeFileSync(BOARDS_CONFIG, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

function detectXiaoDevices(boardMap) {
  const ps =
    '$p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass=\'Ports\' AND Present=True" | ' +
    'Select-Object @{N=\'Name\';E={$_.Name}},@{N=\'Id\';E={$_.DeviceID}}; ' +
    'if ($p) { $p | ConvertTo-Json -Compress } else { \'[]\' }';
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  const parsed = JSON.parse(raw.trim() || '[]');
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const seen = new Set();
  const found = [];
  for (const d of list) {
    const m = /\b(COM[1-9]\d*)\b/i.exec(d?.Name || '');
    const id = String(d?.Id || '');
    if (m && /VID_2E8A&PID_(000A|8042|010A|800A|810A)/i.test(id)) {
      const port = m[1].toUpperCase();
      if (seen.has(port)) continue;
      seen.add(port);
      const serial = id.split('\\').pop().toUpperCase();
      const entry =
        boardMap.find((e) => e.serial && e.serial.toUpperCase() === serial) ||
        boardMap.find((e) => e.fallbackPort && e.fallbackPort.toUpperCase() === port);
      found.push({
        port,
        serial,
        boardNum: entry ? Number(entry.board) : null,
        cfgEntry: entry || null,
      });
    }
  }
  found.sort((a, b) => {
    const ao = a.boardNum ?? 999;
    const bo = b.boardNum ?? 999;
    if (ao !== bo) return ao - bo;
    return Number(a.port.slice(3)) - Number(b.port.slice(3));
  });
  return found;
}

class XiaoClient {
  constructor(port) {
    this.port = port;
    this.proc = null;
    this.buf = '';
    this.open = false;
    this.closed = false;
    this.waiters = [];
    this.onLine = null;
    this.onError = null;
  }

  connect(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.closeNow();
        reject(new Error(`Timed out opening ${this.port}.`));
      }, timeoutMs);

      this.proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', BRIDGE_SCRIPT, '-Port', this.port],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      this.proc.stdout.setEncoding('utf8');
      this.proc.stdout.on('data', (chunk) => {
        this.buf += chunk;
        let nl;
        while ((nl = this.buf.indexOf('\n')) >= 0) {
          const raw = this.buf.slice(0, nl).trim();
          this.buf = this.buf.slice(nl + 1);
          if (!raw) continue;
          let evt;
          try { evt = JSON.parse(raw); } catch { continue; }
          if (evt.type === 'open') {
            this.open = true;
            clearTimeout(timer);
            resolve();
          } else if (evt.type === 'rx') {
            for (let i = 0; i < this.waiters.length; i++) {
              const w = this.waiters[i];
              if (w.pred(evt.line)) {
                this.waiters.splice(i, 1);
                clearTimeout(w.timer);
                w.resolve(evt.line);
                break;
              }
            }
            if (this.onLine) this.onLine(evt.line);
          } else if (evt.type === 'error') {
            clearTimeout(timer);
            const err = new Error(`${this.port}: ${evt.message || 'Serial error'}`);
            if (!this.open) reject(err);
            else if (this.onError) this.onError(err);
          } else if (evt.type === 'closed') {
            this.closed = true;
          }
        }
      });
    });
  }

  send(cmd) {
    if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(`${cmd}\n`);
  }

  command(cmd, pred, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for ${cmd}`));
      }, timeoutMs);
      this.waiters.push(entry);
      this.send(cmd);
    });
  }

  waitFor(pred, timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for event`));
      }, timeoutMs);
      this.waiters.push(entry);
    });
  }

  cancelWaiters(reason = 'cancelled') {
    while (this.waiters.length) {
      const w = this.waiters.shift();
      clearTimeout(w.timer);
      w.reject(new Error(reason));
    }
  }

  async close() {
    if (this.closed || !this.proc) return;
    this.cancelWaiters('closing');
    try { this.send('__CLOSE__'); this.proc.stdin.end(); } catch {}
    await new Promise((r) => {
      const t = setTimeout(() => { try { this.proc.kill(); } catch {} r(); }, 400);
      this.proc.once('exit', () => { clearTimeout(t); r(); });
    });
  }

  closeNow() {
    if (!this.proc) return;
    this.cancelWaiters('closing');
    try { this.send('__CLOSE_NOW__'); } catch {}
    try { this.proc.kill(); } catch {}
  }
}

// ---------------------------------------------------------------------------
// Global App State
// ---------------------------------------------------------------------------
const sseClients = new Set();
let tunnelUrl = null;
let tunnelProc = null;

const rig = {
  connected: false,
  connecting: false,
  error: null,
  boards: [], // { index, port, serial, cfgEntry, client, motorIds }
  motors: {}, // 1..8 -> motor object
  boardConfig: loadBoardConfig(),
  irun: 14,
  ihold: 14,
};

const phone = {
  connected: false,
  lastSeenMs: 0,
  sampleRateHz: 0,
  sampleCount: 0,
  rateWindowStart: Date.now(),
  rateWindowCount: 0,
  latest: {
    t: 0,
    ax: 0, ay: 0, az: 0,           // linear acceleration (gravity removed)
    gx: 0, gy: 0, gz: 9.81,        // acceleration including gravity
    rx: 0, ry: 0, rz: 0,           // gyro deg/s
    alpha: 0, beta: 0, gamma: 0,   // orientation deg
    hasLinAcc: false,
  },
  ring: [], // rolling 12 seconds of samples (~700 samples)
};

const cal = {
  running: false,
  abort: false,
  activeMotor: null,
  phase: 'idle',
  message: 'Connect phone via QR code, then connect & lock motors to begin 3D spatial scan.',
  pullMm: 10,
  rpm: 35,
  cycles: 2,
  yawOffsetDeg: 0,
  results: {}, // motorId -> { vec: [x,y,z], worldVec: [x,y,z], peakAccel, snr, confidence, cornerId, cornerLabel, anchorMm }
  assignmentScore: 0,
  savedAt: null,
};

// Preload any previously saved spatial calibration from boards.json
function preloadSavedResults() {
  const cfg = loadBoardConfig();
  for (let bi = 0; bi < cfg.boards.length; bi++) {
    const b = cfg.boards[bi];
    for (const m of b.motors || []) {
      const id = (Number(b.board) - 1) * 2 + Number(m.ch);
      if (m.corner && Array.isArray(m.anchorMm)) {
        const corner = CORNERS.find((c) => c.id === m.corner);
        cal.results[id] = {
          motorId: id,
          vec: Array.isArray(m.measuredVec) ? m.measuredVec : (corner ? corner.unit : [0, 0, 0]),
          worldVec: Array.isArray(m.measuredWorldVec) ? m.measuredWorldVec : (corner ? corner.unit : [0, 0, 0]),
          peakAccel: m.peakAccel || 0,
          confidence: m.confidence || 100,
          cornerId: m.corner,
          cornerLabel: corner ? corner.label : m.corner,
          anchorMm: m.anchorMm,
          saved: true,
        };
      }
    }
  }
}
preloadSavedResults();

function broadcast(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(msg); } catch {}
  }
}

function publicState() {
  const now = Date.now();
  const phoneOnline = phone.lastSeenMs > 0 && (now - phone.lastSeenMs) < 4500;
  phone.connected = phoneOnline;
  const motorsSummary = {};
  for (const id of Object.keys(rig.motors).map(Number).sort((a, b) => a - b)) {
    const m = rig.motors[id];
    motorsSummary[id] = {
      id: m.id,
      board: m.board.index,
      port: m.board.port,
      ch: m.ch,
      online: m.online,
      mres: m.mres,
      fullSteps: m.fullSteps,
      reelDir: m.reelDir,
      held: m.held,
    };
  }
  return {
    tunnelUrl,
    lanUrl: `http://${getLanIp()}:${PORT}`,
    localUrl: `http://127.0.0.1:${PORT}`,
    phone: {
      connected: phoneOnline,
      sampleRateHz: phoneOnline ? phone.sampleRateHz : 0,
      latest: phone.latest,
    },
    rig: {
      connected: rig.connected,
      connecting: rig.connecting,
      error: rig.error,
      boardCount: rig.boards.length,
      irun: rig.irun,
      ihold: rig.ihold,
      motors: motorsSummary,
    },
    cal: {
      running: cal.running,
      activeMotor: cal.activeMotor,
      phase: cal.phase,
      message: cal.message,
      pullMm: cal.pullMm,
      rpm: cal.rpm,
      cycles: cal.cycles,
      yawOffsetDeg: cal.yawOffsetDeg,
      assignmentScore: cal.assignmentScore,
      savedAt: cal.savedAt,
      results: cal.results,
    },
    corners: CORNERS,
    cubeCenter: CUBE_CENTER,
  };
}

function pushState() {
  broadcast('state', publicState());
}

// ---------------------------------------------------------------------------
// Rig Connection & Motor Control
// ---------------------------------------------------------------------------
async function disconnectRig() {
  cal.abort = true;
  cal.running = false;
  for (const b of rig.boards) {
    try { b.client.send('STOP'); await b.client.close(); } catch {}
  }
  rig.boards = [];
  rig.motors = {};
  rig.connected = false;
  rig.connecting = false;
  pushState();
}

async function connectRig(forceFreePorts = false) {
  if (rig.connecting) return;
  rig.connecting = true;
  rig.error = null;
  pushState();

  try {
    await disconnectRig();
    rig.connecting = true;

    if (forceFreePorts) {
      // Stop any existing motor_cli/tension_cli processes holding the COM ports
      try {
        execFileSync(
          'powershell.exe',
          [
            '-NoProfile', '-NonInteractive', '-Command',
            "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'tension_cli\\.js|stepper_cli\\.js|serial-bridge\\.ps1' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
          ],
          { windowsHide: true, timeout: 6000 }
        );
        await sleep(500);
      } catch {}
    }

    rig.boardConfig = loadBoardConfig();
    const devices = detectXiaoDevices(rig.boardConfig.boards);
    if (devices.length === 0) {
      throw new Error('No Seeed XIAO RP2040 boards detected on USB.');
    }

    rig.boards = devices.map((d, bi) => ({
      index: d.boardNum ?? (bi + 1),
      port: d.port,
      serial: d.serial,
      cfgEntry: d.cfgEntry,
      client: new XiaoClient(d.port),
      motorIds: [bi * 2 + 1, bi * 2 + 2],
    }));

    rig.motors = {};
    for (let bi = 0; bi < rig.boards.length; bi++) {
      const b = rig.boards[bi];
      for (let ch = 1; ch <= 2; ch++) {
        const id = bi * 2 + ch;
        const mCfg = Array.isArray(b.cfgEntry?.motors) ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch) : null;
        const fixedMres = mCfg && mCfg.fixedMres ? Number(mCfg.fixedMres) : null;
        rig.motors[id] = {
          id,
          board: b,
          ch,
          cfg: mCfg,
          online: false,
          mres: fixedMres || 8,
          fixedMres,
          fullSteps: (mCfg && Number(mCfg.fullSteps)) || 200,
          reelDir: (mCfg && Number(mCfg.reelDir) === -1) ? -1 : 1,
          held: false,
        };
      }

      b.client.onLine = (line) => {
        if (line.startsWith('TMC_SCAN ')) {
          try {
            const list = JSON.parse(line.slice(9));
            for (const d of list) {
              if (d.motor === 1 || d.motor === 2) {
                const gid = b.motorIds[d.motor - 1];
                const m = rig.motors[gid];
                m.online = Boolean(d.connected);
                if (d.connected) {
                  m.mres = d.mres || 8;
                  m.held = Boolean(d.hold);
                } else {
                  m.mres = m.fixedMres || (d.motor === 2 ? 32 : 8);
                }
              }
            }
          } catch {}
        } else if (line.startsWith('TMC_OK ')) {
          try {
            const d = JSON.parse(line.slice(7));
            if (d.motor === 1 || d.motor === 2) {
              const gid = b.motorIds[d.motor - 1];
              const m = rig.motors[gid];
              if (typeof d.hold === 'boolean') m.held = d.hold;
            }
          } catch {}
        }
      };
      b.client.onError = (err) => {
        rig.error = err.message;
        rig.connected = false;
        pushState();
      };
    }

    await Promise.all(rig.boards.map(async (b) => {
      await b.client.connect();
      await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 3000);
      await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 3500);
      // Immediately set strong holding torque and lock BOTH channels so hanging cables stay taut!
      for (const id of b.motorIds) {
        const m = rig.motors[id];
        if (m.online) {
          await b.client.command(`TMC_CURRENT ${m.ch} ${rig.irun} ${rig.ihold} 20`, (l) => l.startsWith('TMC_OK '), 2000);
        }
        await b.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 2000);
        m.held = true;
      }
    }));

    rig.connected = true;
    rig.connecting = false;
    cal.message = `Connected & LOCKED all ${Object.keys(rig.motors).length} motors across ${rig.boards.length} boards (IHOLD=${rig.ihold}/31).`;
    pushState();
  } catch (err) {
    rig.connecting = false;
    rig.connected = false;
    rig.error = err.message;
    cal.message = `Connection error: ${err.message}`;
    for (const b of rig.boards) {
      try { await b.client.close(); } catch {}
    }
    rig.boards = [];
    pushState();
  }
}

async function lockAllMotors(on) {
  for (const id of Object.keys(rig.motors).map(Number)) {
    const m = rig.motors[id];
    await m.board.client.command(`TMC_HOLD ${m.ch} ${on ? 'on' : 'off'}`, (l) => l.startsWith('TMC_OK '), 2000);
    m.held = on;
  }
  cal.message = on ? 'All motors LOCKED (holding torque ON).' : 'All motors RELEASED (FREE).';
  pushState();
}

async function moveMotorMm(id, deltaMm, rpm) {
  const m = rig.motors[id];
  if (!m) throw new Error(`Unknown motor M${id}`);
  const steps = Math.max(1, Math.round((Math.abs(deltaMm) / SPOOL_CIRC_MM) * m.fullSteps * m.mres));
  // Positive deltaMm = reel IN (uses verified reelDir)
  const signedSteps = steps * (deltaMm >= 0 ? 1 : -1) * m.reelDir;
  const hz = clamp(Math.round((rpm * m.fullSteps * m.mres) / 60), 150, MAX_RATE_HZ);
  const estMs = Math.ceil((steps / hz) * 1000) + 1800;

  const donePromise = m.board.client.waitFor((l) => l === 'IDLE', estMs);
  const res = await m.board.client.command(`MOVE ${m.ch} ${signedSteps} ${hz}`, (l) => l === 'RUN' || l.startsWith('ERR '), 2000);
  if (res.startsWith('ERR ')) {
    m.board.client.cancelWaiters('move err');
    throw new Error(`M${id} MOVE failed: ${res}`);
  }
  await donePromise;
}

// ---------------------------------------------------------------------------
// IMU Signal Analysis & 3D Optimal 8-Corner Assignment
// ---------------------------------------------------------------------------
function getSamplesBetween(tStart, tEnd) {
  return phone.ring.filter((s) => s.ts >= tStart && s.ts <= tEnd);
}

function meanVec(samples, keyX, keyY, keyZ) {
  if (!samples.length) return [0, 0, 0];
  let sx = 0, sy = 0, sz = 0;
  for (const s of samples) {
    sx += s[keyX];
    sy += s[keyY];
    sz += s[keyZ];
  }
  return [sx / samples.length, sy / samples.length, sz / samples.length];
}

// Extract clean impulse direction pointing TOWARD anchor M_i during an OUT->IN cycle:
// - During OUT onset (first 240 ms): phone accelerates AWAY from anchor (-u), so we negate it
// - During IN onset (first 240 ms): phone accelerates TOWARD anchor (+u)
// - Gravity tilt shift while slacked (g_slacked - g_base) is also checked as secondary sanity info
function analyzeCycle(baseSamples, outSamples, inSamples) {
  const useLin = baseSamples.some((s) => s.hasLinAcc) || inSamples.some((s) => s.hasLinAcc);
  const baseG = meanVec(baseSamples, 'gx', 'gy', 'gz');
  const baseLin = meanVec(baseSamples, 'ax', 'ay', 'az');

  // Noise floor during quiet baseline
  let noiseSq = 0;
  for (const s of baseSamples) {
    const x = useLin ? (s.ax - baseLin[0]) : (s.gx - baseG[0]);
    const y = useLin ? (s.ay - baseLin[1]) : (s.gy - baseG[1]);
    const z = useLin ? (s.az - baseLin[2]) : (s.gz - baseG[2]);
    noiseSq += x * x + y * y + z * z;
  }
  const noiseRms = Math.sqrt(noiseSq / Math.max(1, baseSamples.length));

  function windowImpulse(samples, sign) {
    if (!samples.length) return { vec: [0, 0, 0], peak: 0 };
    const t0 = samples[0].ts;
    // Focus on the crisp initial acceleration onset (first 230 ms before rebound/damping)
    const onset = samples.filter((s) => (s.ts - t0) <= 230);
    let vx = 0, vy = 0, vz = 0;
    let peak = 0;
    let weightSum = 0;
    for (const s of onset) {
      const x = (useLin ? (s.ax - baseLin[0]) : (s.gx - baseG[0])) * sign;
      const y = (useLin ? (s.ay - baseLin[1]) : (s.gy - baseG[1])) * sign;
      const z = (useLin ? (s.az - baseLin[2]) : (s.gz - baseG[2])) * sign;
      const mag = Math.hypot(x, y, z);
      if (mag > peak) peak = mag;
      // Weight by magnitude so strong initial tug dominates over quiet frames
      const w = mag;
      vx += x * w;
      vy += y * w;
      vz += z * w;
      weightSum += w;
    }
    if (weightSum < 1e-6) return { vec: [0, 0, 0], peak };
    return { vec: [vx / weightSum, vy / weightSum, vz / weightSum], peak };
  }

  // OUT moves away from anchor (-1); IN pulls directly toward anchor (+1)
  const impOut = windowImpulse(outSamples, -1);
  const impIn = windowImpulse(inSamples, +1);

  // Pull-IN is the sharpest direct tension vector (weight 1.4x vs OUT 0.8x)
  const combined = [
    impIn.vec[0] * 1.4 + impOut.vec[0] * 0.8,
    impIn.vec[1] * 1.4 + impOut.vec[1] * 0.8,
    impIn.vec[2] * 1.4 + impOut.vec[2] * 0.8,
  ];
  const peak = Math.max(impIn.peak, impOut.peak);
  return {
    vec: combined,
    peak,
    noiseRms: Math.max(0.04, noiseRms),
  };
}

// Exact optimal 1-to-1 assignment of measured motor vectors to the 8 physical cube corners
// Searches over all 4 cardinal phone yaw orientations (0, 90, 180, 270 deg) to auto-align phone frame -> cube frame!
function solveSpatialAssignment(manualYawDeg = null) {
  const motorIds = Object.keys(cal.results)
    .map(Number)
    .filter((id) => cal.results[id] && Array.isArray(cal.results[id].vec))
    .sort((a, b) => a - b);

  if (motorIds.length === 0) return;

  const yawCandidates = manualYawDeg !== null ? [manualYawDeg] : [0, 90, 180, 270];
  let bestOverall = { score: -Infinity, yaw: 0, assign: [] };

  for (const yaw of yawCandidates) {
    const rotVecs = motorIds.map((id) => norm3(rotateYawZ(cal.results[id].vec, yaw)));
    const n = motorIds.length;
    const used = new Array(CORNERS.length).fill(false);
    const cur = new Array(n);
    let bestYawScore = -Infinity;
    let bestYawAssign = null;

    // Exact DFS branch-and-bound over <= 8! permutations (runs in < 1 ms in Node)
    function dfs(idx, acc) {
      if (acc + (n - idx) <= bestYawScore) return; // upper bound prune (max dot = 1 per remaining motor)
      if (idx === n) {
        if (acc > bestYawScore) {
          bestYawScore = acc;
          bestYawAssign = cur.slice();
        }
        return;
      }
      const v = rotVecs[idx];
      for (let ci = 0; ci < CORNERS.length; ci++) {
        if (used[ci]) continue;
        used[ci] = true;
        cur[idx] = ci;
        dfs(idx + 1, acc + dot3(v, CORNERS[ci].unit));
        used[ci] = false;
      }
    }
    dfs(0, 0);

    if (bestYawScore > bestOverall.score) {
      bestOverall = { score: bestYawScore, yaw, assign: bestYawAssign };
    }
  }

  cal.yawOffsetDeg = bestOverall.yaw;
  cal.assignmentScore = Math.round((bestOverall.score / motorIds.length) * 100);

  for (let i = 0; i < motorIds.length; i++) {
    const id = motorIds[i];
    const r = cal.results[id];
    const corner = CORNERS[bestOverall.assign[i]];
    const wv = norm3(rotateYawZ(r.vec, cal.yawOffsetDeg));
    const align = Math.max(0, dot3(wv, corner.unit));
    r.worldVec = wv;
    r.cornerId = corner.id;
    r.cornerLabel = corner.label;
    r.anchorMm = corner.pos.slice();
    r.alignPct = Math.round(align * 100);
    r.saved = false;
  }
}

async function exciteOneMotor(id) {
  if (!rig.connected) throw new Error('Motors not connected. Click Connect & Lock first.');
  if (!phone.connected) throw new Error('Phone IMU not streaming. Open the QR link on your phone and tap Enable Sensors.');

  cal.activeMotor = id;
  cal.phase = `Scanning M${id}`;
  cal.message = `Measuring M${id} (Board ${rig.motors[id].board.index} ${rig.motors[id].board.port}): gentle ${cal.pullMm} mm out-and-back pull × ${cal.cycles}...`;
  pushState();

  // Ensure all motors are held tight before exciting M_i
  for (const mid of Object.keys(rig.motors).map(Number)) {
    if (!rig.motors[mid].held) {
      await rig.motors[mid].board.client.command(`TMC_HOLD ${rig.motors[mid].ch} on`, (l) => l.startsWith('TMC_OK '), 2000);
      rig.motors[mid].held = true;
    }
  }

  let accX = 0, accY = 0, accZ = 0;
  let maxPeak = 0;
  let snrSum = 0;

  for (let c = 0; c < cal.cycles; c++) {
    if (cal.abort) throw new Error('Scan aborted');

    // 1. Baseline capture (300 ms still)
    const tBase0 = Date.now();
    await sleep(300);
    const tBase1 = Date.now();

    // 2. Loosen OUT by pullMm (never over-tensions!)
    const tOut0 = Date.now();
    await moveMotorMm(id, -cal.pullMm, cal.rpm);
    await sleep(160);
    const tOut1 = Date.now();

    // Wait briefly for oscillation to damp
    await sleep(220);

    // 3. Pull IN by exact same pullMm (snaps cleanly toward anchor M_i and restores tension!)
    const tIn0 = Date.now();
    await moveMotorMm(id, +cal.pullMm, cal.rpm);
    await sleep(200);
    const tIn1 = Date.now();

    await sleep(250);

    const baseS = getSamplesBetween(tBase0, tBase1);
    const outS = getSamplesBetween(tOut0, tOut1);
    const inS = getSamplesBetween(tIn0, tIn1);
    const res = analyzeCycle(baseS, outS, inS);
    accX += res.vec[0];
    accY += res.vec[1];
    accZ += res.vec[2];
    if (res.peak > maxPeak) maxPeak = res.peak;
    snrSum += res.peak / res.noiseRms;
  }

  const unit = norm3([accX, accY, accZ]);
  const avgSnr = snrSum / Math.max(1, cal.cycles);
  const confidence = clamp(Math.round(Math.min(100, (avgSnr / 8) * 100)), 5, 100);

  cal.results[id] = {
    motorId: id,
    vec: unit,
    worldVec: norm3(rotateYawZ(unit, cal.yawOffsetDeg)),
    peakAccel: Number(maxPeak.toFixed(2)),
    snr: Number(avgSnr.toFixed(1)),
    confidence,
    cornerId: null,
    cornerLabel: 'Pending',
    anchorMm: null,
    alignPct: 0,
    saved: false,
  };

  solveSpatialAssignment(null);
  cal.message = `M${id} measured (peak ${maxPeak.toFixed(2)} m/s², SNR ${avgSnr.toFixed(1)}×) -> ${cal.results[id].cornerLabel}`;
  pushState();
}

async function runFullSpatialScan() {
  if (cal.running) return;
  cal.running = true;
  cal.abort = false;
  cal.results = {};
  pushState();

  try {
    const ids = Object.keys(rig.motors).map(Number).sort((a, b) => a - b);
    for (const id of ids) {
      if (cal.abort) break;
      await exciteOneMotor(id);
    }
    if (!cal.abort) {
      solveSpatialAssignment(null);
      cal.phase = 'complete';
      cal.message = `3D spatial map complete! ${ids.length}/8 motors matched (${cal.assignmentScore}% alignment, yaw ${cal.yawOffsetDeg}°). Inspect in 3D and click Save.`;
    } else {
      cal.phase = 'aborted';
      cal.message = 'Spatial scan aborted.';
    }
  } catch (err) {
    cal.phase = 'error';
    cal.message = `Scan stopped: ${err.message}`;
  } finally {
    cal.running = false;
    cal.activeMotor = null;
    pushState();
  }
}

function saveCalibrationToBoardsJson() {
  const cfg = loadBoardConfig();
  for (const b of cfg.boards) {
    for (const m of b.motors || []) {
      const id = (Number(b.board) - 1) * 2 + Number(m.ch);
      const r = cal.results[id];
      if (!r || !r.cornerId) continue;
      m.corner = r.cornerId;
      m.anchorMm = r.anchorMm;
      m.measuredVec = r.vec.map((v) => Number(v.toFixed(4)));
      m.measuredWorldVec = r.worldVec.map((v) => Number(v.toFixed(4)));
      m.peakAccel = r.peakAccel;
      m.confidence = r.confidence;
      r.saved = true;
    }
  }
  cfg.spatialCalibration = {
    updatedAt: new Date().toISOString(),
    phoneYawOffsetDeg: cal.yawOffsetDeg,
    alignmentPct: cal.assignmentScore,
    cubeCenterMm: CUBE_CENTER,
  };
  saveBoardConfig(cfg);
  cal.savedAt = cfg.spatialCalibration.updatedAt;
  cal.message = 'Saved 3D motor anchor map to motor_cli/boards.json! Ready for 3D remote control.';
  pushState();
}

// ---------------------------------------------------------------------------
// Cloudflare HTTPS Quick-Tunnel (required for iOS/Android DeviceMotionEvent!)
// ---------------------------------------------------------------------------
function startCloudflareTunnel() {
  if (process.env.NO_TUNNEL === '1') return;
  let bin = 'cloudflared';
  const localBin = 'C:\\Users\\aapoh\\.local\\bin\\cloudflared.exe';
  if (fs.existsSync(localBin)) bin = localBin;

  try {
    tunnelProc = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--no-autoupdate'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(text);
      if (m && m[0] !== tunnelUrl) {
        tunnelUrl = m[0];
        console.log(`[TUNNEL] HTTPS ready: ${tunnelUrl}/phone`);
        pushState();
      }
    };
    tunnelProc.stdout.on('data', onData);
    tunnelProc.stderr.on('data', onData);
    tunnelProc.on('exit', () => { tunnelProc = null; });
  } catch (err) {
    console.warn('[TUNNEL] Could not launch cloudflared:', err.message);
  }
}

// ---------------------------------------------------------------------------
// HTTP Server
// ---------------------------------------------------------------------------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 256 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, obj, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function serveFile(res, filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  const p = url.pathname;

  if (p === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    sseClients.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(publicState())}\n\n`);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (p === '/api/state' && req.method === 'GET') {
    return sendJson(res, publicState());
  }

  if (p === '/api/imu' && req.method === 'POST') {
    const body = await readBody(req);
    const now = Date.now();
    const batch = Array.isArray(body.samples) ? body.samples : [body];
    for (const s of batch) {
      if (!s || typeof s !== 'object') continue;
      const sample = {
        ts: now,
        ax: Number(s.ax) || 0,
        ay: Number(s.ay) || 0,
        az: Number(s.az) || 0,
        gx: Number(s.gx) || 0,
        gy: Number(s.gy) || 0,
        gz: Number(s.gz) || 0,
        rx: Number(s.rx) || 0,
        ry: Number(s.ry) || 0,
        rz: Number(s.rz) || 0,
        alpha: Number(s.alpha) || 0,
        beta: Number(s.beta) || 0,
        gamma: Number(s.gamma) || 0,
        hasLinAcc: Boolean(s.hasLinAcc),
      };
      phone.latest = sample;
      phone.ring.push(sample);
      phone.sampleCount++;
      phone.rateWindowCount++;
    }
    const cutoff = now - 12000;
    while (phone.ring.length > 0 && phone.ring[0].ts < cutoff) phone.ring.shift();
    if (now - phone.rateWindowStart >= 1000) {
      phone.sampleRateHz = Math.round((phone.rateWindowCount * 1000) / (now - phone.rateWindowStart));
      phone.rateWindowStart = now;
      phone.rateWindowCount = 0;
    }
    const wasConnected = phone.connected;
    phone.lastSeenMs = now;
    phone.connected = true;
    if (!wasConnected) pushState();
    broadcast('imu', { latest: phone.latest, rateHz: phone.sampleRateHz });
    return sendJson(res, { ok: true, activeMotor: cal.activeMotor, phase: cal.phase });
  }

  if (p === '/api/rig/connect' && req.method === 'POST') {
    const body = await readBody(req);
    connectRig(Boolean(body.forceFree));
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rig/disconnect' && req.method === 'POST') {
    await disconnectRig();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rig/hold' && req.method === 'POST') {
    const body = await readBody(req);
    if (!rig.connected) return sendJson(res, { error: 'Not connected' }, 400);
    await lockAllMotors(Boolean(body.on));
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rig/estop' && req.method === 'POST') {
    cal.abort = true;
    cal.running = false;
    for (const b of rig.boards) {
      b.client.cancelWaiters('estop');
      b.client.send('STOP');
    }
    for (const m of Object.values(rig.motors)) m.held = false;
    cal.message = 'EMERGENCY STOP: all motors released.';
    pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/cal/scan-all' && req.method === 'POST') {
    const body = await readBody(req);
    if (body.pullMm) cal.pullMm = clamp(Number(body.pullMm), 4, 25);
    if (body.rpm) cal.rpm = clamp(Number(body.rpm), 15, 60);
    if (body.cycles) cal.cycles = clamp(Number(body.cycles), 1, 4);
    runFullSpatialScan();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/cal/scan-one' && req.method === 'POST') {
    const body = await readBody(req);
    const id = Number(body.motorId);
    if (body.pullMm) cal.pullMm = clamp(Number(body.pullMm), 4, 25);
    if (body.rpm) cal.rpm = clamp(Number(body.rpm), 15, 60);
    if (body.cycles) cal.cycles = clamp(Number(body.cycles), 1, 4);
    if (cal.running) return sendJson(res, { error: 'Scan already running' }, 409);
    cal.running = true;
    cal.abort = false;
    exciteOneMotor(id)
      .catch((err) => { cal.message = `M${id} error: ${err.message}`; })
      .finally(() => { cal.running = false; cal.activeMotor = null; pushState(); });
    return sendJson(res, { ok: true });
  }

  if (p === '/api/cal/yaw' && req.method === 'POST') {
    const body = await readBody(req);
    const yaw = ((Number(body.yawDeg) || 0) % 360 + 360) % 360;
    solveSpatialAssignment(yaw);
    cal.message = `Re-solved 8-corner match at phone yaw ${yaw}° (${cal.assignmentScore}% alignment).`;
    pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/cal/swap' && req.method === 'POST') {
    const body = await readBody(req);
    const a = cal.results[Number(body.m1)];
    const b = cal.results[Number(body.m2)];
    if (a && b) {
      [a.cornerId, b.cornerId] = [b.cornerId, a.cornerId];
      [a.cornerLabel, b.cornerLabel] = [b.cornerLabel, a.cornerLabel];
      [a.anchorMm, b.anchorMm] = [b.anchorMm, a.anchorMm];
      a.saved = false;
      b.saved = false;
      cal.message = `Swapped corners for M${body.m1} <-> M${body.m2}. Click Save to persist.`;
      pushState();
    }
    return sendJson(res, { ok: true });
  }

  if (p === '/api/cal/save' && req.method === 'POST') {
    saveCalibrationToBoardsJson();
    return sendJson(res, { ok: true });
  }

  // Static files
  if (p === '/' || p === '/index.html') return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  if (p === '/phone' || p === '/phone.html') return serveFile(res, path.join(PUBLIC_DIR, 'phone.html'));
  if (p.startsWith('/vendor/')) {
    const name = path.basename(p);
    return serveFile(res, path.join(VENDOR_DIR, name));
  }
  const rel = p.replace(/^\/+/, '');
  if (!rel.includes('..')) {
    return serveFile(res, path.join(PUBLIC_DIR, rel));
  }
  res.writeHead(404);
  res.end('Not found');
});

// Heartbeat phone disconnect detection
setInterval(() => {
  const was = phone.connected;
  const nowOnline = phone.lastSeenMs > 0 && (Date.now() - phone.lastSeenMs) < 4500;
  if (was !== nowOnline) {
    phone.connected = nowOnline;
    pushState();
  }
}, 1000);

process.on('SIGINT', async () => {
  if (tunnelProc) try { tunnelProc.kill(); } catch {}
  await disconnectRig();
  process.exit(0);
});
process.on('SIGTERM', async () => {
  if (tunnelProc) try { tunnelProc.kill(); } catch {}
  await disconnectRig();
  process.exit(0);
});

server.listen(PORT, HOST, () => {
  console.log(`CDPR Spatial Calibration Studio running at http://127.0.0.1:${PORT}/`);
  console.log(`LAN URL: http://${getLanIp()}:${PORT}/phone`);
  startCloudflareTunnel();
});
