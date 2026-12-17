'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const PORT = Number(process.env.GAME_PORT || 8785);
const HOST = '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const VENDOR_DIR = path.resolve(__dirname, '..', '..', 'cdpr_sim', 'vendor');
const BRIDGE_SCRIPT = path.resolve(__dirname, '..', 'serial-bridge.ps1');
const BOARDS_CONFIG = path.resolve(__dirname, '..', 'boards.json');

const SPOOL_RADIUS_MM = 10.0; // Ø20 mm spool drum
const SPOOL_CIRC_MM = 2 * Math.PI * SPOOL_RADIUS_MM;
const MAX_RATE_HZ = 36000;
const LOOP_MS = 40; // 25 Hz smooth IK control loop
const DT = LOOP_MS / 1000;

const CUBE_CENTER = [0, 0, 270];
const BOUNDS = {
  xMin: -125, xMax: 125,
  yMin: -110, yMax: 110,
  zMin: 140,  zMax: 385,
};

// Exact CAD anchors + cradle lug attachment offsets (mm, Z-up)
const CORNER_META = {
  TOP_FL: { label: 'Top Front-Left',  anchor: [-250, -206, 465], lug: [-95, -46,  6] },
  TOP_FR: { label: 'Top Front-Right', anchor: [ 250, -206, 465], lug: [ 95, -46,  6] },
  TOP_BR: { label: 'Top Back-Right',  anchor: [ 250,  206, 465], lug: [ 95,  46,  6] },
  TOP_BL: { label: 'Top Back-Left',   anchor: [-250,  206, 465], lug: [-95,  46,  6] },
  BOT_FL: { label: 'Bot Front-Left',  anchor: [-250, -206,  75], lug: [-95, -46, -6] },
  BOT_FR: { label: 'Bot Front-Right', anchor: [ 250, -206,  75], lug: [ 95, -46, -6] },
  BOT_BR: { label: 'Bot Back-Right',  anchor: [ 250,  206,  75], lug: [ 95,  46, -6] },
  BOT_BL: { label: 'Bot Back-Left',   anchor: [-250,  206,  75], lug: [-95,  46, -6] },
};

const DEFAULT_CORNER_BY_MOTOR = [
  null,
  'TOP_FR', 'BOT_FR',
  'TOP_BR', 'BOT_BR',
  'TOP_BL', 'BOT_BL',
  'TOP_FL', 'BOT_FL',
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.')) return n.address;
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

  waitFor(pred, timeoutMs = 15000) {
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
// State
// ---------------------------------------------------------------------------
const sseClients = new Set();
const mjpegClients = new Set();
let tunnelUrl = null;
let tunnelProc = null;

const phone = {
  connected: false,
  lastSeenMs: 0,
  sampleRateHz: 0,
  rateWinStart: Date.now(),
  rateWinCount: 0,
  latest: {
    ax: 0, ay: 0, az: 0,
    gx: 0, gy: 0, gz: 9.81,
    rx: 0, ry: 0, rz: 0,
    alpha: 0, beta: 0, gamma: 0,
    hasLinAcc: false,
  },
  ring: [], // rolling 15s of timestamped IMU samples for 3D calibration
  camOnline: false,
  lastCamMs: 0,
  camFps: 0,
  camWinStart: Date.now(),
  camWinCount: 0,
  latestJpeg: null,
};

const cal = {
  running: false,
  abort: false,
  activeMotor: null,
  stage: 'idle', // idle | scanning | verifying | done | error
  summary: null, // { motors: {...}, axisTest: { X, Y, Z }, updatedAt }
};

const rig = {
  connected: false,
  connecting: false,
  error: null,
  boards: [],
  motors: {},
  boardConfig: loadBoardConfig(),
  irun: 16,
  ihold: 16,
};

const pilot = {
  pos: [...CUBE_CENTER],     // current estimated cradle 3D pos (mm)
  vel: [0, 0, 0],            // current smooth velocity (mm/s)
  input: [0, 0, 0],          // normalized keyboard axes [-1..1]
  lastInputMs: 0,
  speedMmS: 40,              // 20 (Slow), 40 (Normal), 65 (Fast)
  homing: false,
  motorsMoving: false,
  status: 'Ready — click Connect & Lock 8 (or press WASD + Q/E in preview mode).',
};

const tension = {
  running: false,
  abort: false,
  activeMotor: null,
  rpm: 25,
  irun: 8,   // Gentle 26% pull torque -> physically cannot overpower 77% holding motors!
  ihold: 24, // Strong 77% holding torque on all non-pulling motors during tensioning
  sgLive: {}, // motorId -> { sg, thresh, state }
};

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(msg); } catch {}
  }
}

function getMotorListForUi() {
  if (Object.keys(rig.motors).length > 0) {
    return Object.keys(rig.motors).map(Number).sort((a, b) => a - b).map((id) => {
      const m = rig.motors[id];
      const meta = CORNER_META[m.corner] || CORNER_META[DEFAULT_CORNER_BY_MOTOR[id]];
      return {
        id: m.id,
        board: m.board.index,
        port: m.board.port,
        ch: m.ch,
        online: m.online,
        mres: m.mres,
        fullSteps: m.fullSteps,
        reelDir: m.reelDir,
        sgThresh: m.sgThresh,
        held: m.held,
        corner: m.corner,
        cornerLabel: meta ? meta.label : m.corner,
        anchor: m.anchor,
        lug: m.lug,
        hz: m.lastHz || 0,
        sg: tension.sgLive[id] || null,
      };
    });
  }
  // Preview list from boards.json before hardware is connected
  const out = [];
  for (const b of rig.boardConfig.boards || []) {
    for (const mc of b.motors || []) {
      const id = (Number(b.board) - 1) * 2 + Number(mc.ch);
      const corner = mc.corner || DEFAULT_CORNER_BY_MOTOR[id];
      const meta = CORNER_META[corner] || CORNER_META.TOP_FR;
      out.push({
        id,
        board: Number(b.board),
        port: b.fallbackPort || '',
        ch: Number(mc.ch),
        online: mc.sgThresh !== null,
        mres: mc.fixedMres || 8,
        fullSteps: mc.fullSteps || 200,
        reelDir: mc.reelDir === -1 ? -1 : 1,
        sgThresh: mc.sgThresh ?? 80,
        held: false,
        corner,
        cornerLabel: meta.label,
        anchor: Array.isArray(mc.anchorMm) ? mc.anchorMm : meta.anchor,
        lug: meta.lug,
        hz: 0,
        sg: null,
      });
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

function publicState() {
  const now = Date.now();
  const imuOnline = phone.lastSeenMs > 0 && (now - phone.lastSeenMs) < 4500;
  const camOnline = phone.lastCamMs > 0 && (now - phone.lastCamMs) < 4500;
  phone.connected = imuOnline || camOnline;
  phone.camOnline = camOnline;
  return {
    tunnelUrl,
    lanUrl: `http://${getLanIp()}:${PORT}`,
    localUrl: `http://127.0.0.1:${PORT}`,
    phone: {
      connected: phone.connected,
      imuOnline,
      camOnline,
      sampleRateHz: imuOnline ? phone.sampleRateHz : 0,
      camFps: camOnline ? phone.camFps : 0,
      latest: phone.latest,
    },
    rig: {
      connected: rig.connected,
      connecting: rig.connecting,
      error: rig.error,
      boardCount: rig.boards.length,
      irun: rig.irun,
      ihold: rig.ihold,
    },
    pilot: {
      pos: pilot.pos.map((v) => Number(v.toFixed(1))),
      vel: pilot.vel.map((v) => Number(v.toFixed(1))),
      speedMmS: pilot.speedMmS,
      homing: pilot.homing,
      status: pilot.status,
    },
    tension: {
      running: tension.running,
      activeMotor: tension.activeMotor,
      rpm: tension.rpm,
      irun: tension.irun,
      ihold: tension.ihold,
    },
    cal: {
      running: cal.running,
      activeMotor: cal.activeMotor,
      stage: cal.stage,
      summary: cal.summary,
    },
    motors: getMotorListForUi(),
    bounds: BOUNDS,
    cubeCenter: CUBE_CENTER,
  };
}

function pushState() {
  broadcast('state', publicState());
}

// ---------------------------------------------------------------------------
// Exact 8-Cable Inverse Kinematics
// ---------------------------------------------------------------------------
function cableLengthMm(pos, anchor, lug) {
  const dx = anchor[0] - (pos[0] + lug[0]);
  const dy = anchor[1] - (pos[1] + lug[1]);
  const dz = anchor[2] - (pos[2] + lug[2]);
  return Math.hypot(dx, dy, dz);
}

function sendBoardSpeeds(hzByMotor) {
  if (!rig.connected) return;
  for (const b of rig.boards) {
    const id1 = b.motorIds[0];
    const id2 = b.motorIds[1];
    const h1 = hzByMotor[id1] || 0;
    const h2 = hzByMotor[id2] || 0;
    rig.motors[id1].lastHz = h1;
    rig.motors[id2].lastHz = h2;
    b.client.send(`SET ${h1} ${h2}`);
  }
}

function stopMotionPreserveHold() {
  pilot.vel = [0, 0, 0];
  pilot.input = [0, 0, 0];
  pilot.homing = false;
  if (pilot.motorsMoving) {
    pilot.motorsMoving = false;
    sendBoardSpeeds({});
  }
}

// 25 Hz control loop: smoothly drives both the 3D scene AND the 8 physical motors!
setInterval(() => {
  if (tension.running || cal.running) return;

  const now = Date.now();
  let targetVel = [0, 0, 0];

  if (pilot.homing) {
    const dx = CUBE_CENTER[0] - pilot.pos[0];
    const dy = CUBE_CENTER[1] - pilot.pos[1];
    const dz = CUBE_CENTER[2] - pilot.pos[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1.5) {
      pilot.pos = [...CUBE_CENTER];
      pilot.homing = false;
      targetVel = [0, 0, 0];
      pilot.status = 'Returned to cube center (0, 0, 270 mm).';
      pushState();
    } else {
      const spd = Math.min(pilot.speedMmS, Math.max(12, dist * 2.2));
      targetVel = [(dx / dist) * spd, (dy / dist) * spd, (dz / dist) * spd];
    }
  } else if (now - pilot.lastInputMs < 450) {
    const [ix, iy, iz] = pilot.input;
    const mag = Math.hypot(ix, iy, iz);
    if (mag > 0.01) {
      const scale = mag > 1 ? 1 / mag : 1;
      targetVel = [
        ix * scale * pilot.speedMmS,
        iy * scale * pilot.speedMmS,
        iz * scale * pilot.speedMmS,
      ];
    }
  }

  // Smooth acceleration/deceleration ramp (220 mm/s^2 -> zero jerk on cables)
  const maxDelta = 220 * DT;
  for (let a = 0; a < 3; a++) {
    const diff = targetVel[a] - pilot.vel[a];
    if (Math.abs(diff) <= maxDelta) pilot.vel[a] = targetVel[a];
    else pilot.vel[a] += Math.sign(diff) * maxDelta;
  }

  const speedNow = Math.hypot(pilot.vel[0], pilot.vel[1], pilot.vel[2]);
  if (speedNow < 0.25) {
    if (pilot.motorsMoving) {
      pilot.vel = [0, 0, 0];
      pilot.motorsMoving = false;
      sendBoardSpeeds({});
      broadcast('pose', { pos: pilot.pos, vel: pilot.vel, hz: {} });
    }
    return;
  }

  // Compute clamped next 3D position
  const prevPos = [...pilot.pos];
  const nextPos = [
    clamp(prevPos[0] + pilot.vel[0] * DT, BOUNDS.xMin, BOUNDS.xMax),
    clamp(prevPos[1] + pilot.vel[1] * DT, BOUNDS.yMin, BOUNDS.yMax),
    clamp(prevPos[2] + pilot.vel[2] * DT, BOUNDS.zMin, BOUNDS.zMax),
  ];

  // Zero velocity on any axis touching the safe workspace boundary
  for (let a = 0; a < 3; a++) {
    if (Math.abs(nextPos[a] - prevPos[a]) < 1e-4) pilot.vel[a] = 0;
  }

  const actualStep = Math.hypot(
    nextPos[0] - prevPos[0],
    nextPos[1] - prevPos[1],
    nextPos[2] - prevPos[2]
  );
  if (actualStep < 1e-4) {
    if (pilot.motorsMoving) {
      pilot.motorsMoving = false;
      sendBoardSpeeds({});
    }
    return;
  }

  pilot.pos = nextPos;

  // Exact finite-difference cable reel speeds -> exact per-motor step frequencies
  const hzByMotor = {};
  if (rig.connected) {
    for (const id of Object.keys(rig.motors).map(Number)) {
      const m = rig.motors[id];
      const L0 = cableLengthMm(prevPos, m.anchor, m.lug);
      const L1 = cableLengthMm(nextPos, m.anchor, m.lug);
      // Positive reelInMm = cable shortened (motor reels IN along reelDir)
      const reelInMmPerSec = (L0 - L1) / DT;
      const revPerSec = reelInMmPerSec / SPOOL_CIRC_MM;
      const rawHz = Math.round(revPerSec * m.fullSteps * m.mres) * m.reelDir;
      hzByMotor[id] = clamp(rawHz, -MAX_RATE_HZ, MAX_RATE_HZ);
    }
    sendBoardSpeeds(hzByMotor);
    pilot.motorsMoving = true;
  } else {
    pilot.motorsMoving = true;
  }

  broadcast('pose', {
    pos: pilot.pos.map((v) => Number(v.toFixed(1))),
    vel: pilot.vel.map((v) => Number(v.toFixed(1))),
    hz: hzByMotor,
  });
}, LOOP_MS);

// ---------------------------------------------------------------------------
// Hardware Connection & Auto-Tensioning
// ---------------------------------------------------------------------------
async function disconnectRig() {
  tension.abort = true;
  tension.running = false;
  stopMotionPreserveHold();
  for (const b of rig.boards) {
    try { b.client.send('STOP'); await b.client.close(); } catch {}
  }
  rig.boards = [];
  rig.motors = {};
  rig.connected = false;
  rig.connecting = false;
  pushState();
}

async function connectRig(forceFreePorts = true) {
  if (rig.connecting) return;
  rig.connecting = true;
  rig.error = null;
  pilot.status = 'Connecting to all 4 XIAO RP2040 boards...';
  pushState();

  try {
    await disconnectRig();
    rig.connecting = true;

    if (forceFreePorts) {
      try {
        execFileSync(
          'powershell.exe',
          [
            '-NoProfile', '-NonInteractive', '-Command',
            "Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -and $_.CommandLine -match 'spatial_cal[\\\\/]server\\.js|tension_cli\\.js|stepper_cli\\.js') -or ($_.Name -eq 'powershell.exe' -and $_.CommandLine -match '-File.*serial-bridge\\.ps1') } | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
          ],
          { windowsHide: true, timeout: 6000 }
        );
        await sleep(500);
      } catch {}
    }

    rig.boardConfig = loadBoardConfig();
    const devices = detectXiaoDevices(rig.boardConfig.boards);
    if (devices.length === 0) throw new Error('No Seeed XIAO RP2040 boards found on USB.');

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
        const corner = (mCfg && mCfg.corner) || DEFAULT_CORNER_BY_MOTOR[id] || 'TOP_FR';
        const meta = CORNER_META[corner] || CORNER_META.TOP_FR;
        const fixedMres = mCfg && mCfg.fixedMres ? Number(mCfg.fixedMres) : null;
        const directSpool = Boolean(rig.boardConfig?.directSpoolCalibration);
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
          sgThresh: (mCfg && Number(mCfg.sgThresh)) || 80,
          corner,
          anchor: Array.isArray(mCfg?.anchorMm) ? mCfg.anchorMm : meta.anchor,
          lug: directSpool ? [0, 0, 0] : meta.lug,
          held: false,
          lastHz: 0,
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
              if (typeof d.hold === 'boolean') rig.motors[gid].held = d.hold;
            }
          } catch {}
        } else if (line.startsWith('SG ')) {
          const parts = line.split(' ');
          const chNum = Number(parts[1]);
          const sgVal = Number(parts[2]);
          const thr = Number(parts[3]);
          if ((chNum === 1 || chNum === 2) && Number.isFinite(sgVal)) {
            const gid = b.motorIds[chNum - 1];
            // Only overwrite sgLive when firmware's own threshold is active; adaptive mode manages sgLive directly
            if (tension.running && tension.activeMotor === gid && thr > 0) {
              tension.sgLive[gid] = { sg: sgVal, thresh: thr, state: 'TENSIONING' };
              broadcast('sg', { motorId: gid, sg: sgVal, thresh: thr });
            }
          }
        }
      };

      b.client.onError = (err) => {
        rig.error = err.message;
        rig.connected = false;
        pilot.status = `Serial error: ${err.message}`;
        pushState();
      };
    }

    await Promise.all(rig.boards.map(async (b) => {
      await b.client.connect();
      await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 3000);
      await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 3500);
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
    pilot.status = `LIVE · All ${Object.keys(rig.motors).length} motors locked & ready! Use WASD + E/Q to fly.`;
    pushState();
  } catch (err) {
    rig.connecting = false;
    rig.connected = false;
    rig.error = err.message;
    pilot.status = `Connect failed: ${err.message}`;
    for (const b of rig.boards) {
      try { await b.client.close(); } catch {}
    }
    rig.boards = [];
    pushState();
  }
}

async function ensureAllHeld(force = false) {
  for (const id of Object.keys(rig.motors).map(Number)) {
    const m = rig.motors[id];
    if (force || !m.held) {
      await m.board.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 2000);
      m.held = true;
    }
  }
}

// Boosts all OTHER UART motors to strong holding torque (IHOLD=24/31 = 77%)
// while dropping the 1 active pulling motor to gentle pull torque (IRUN=8/31 = 26%).
// That 3x torque asymmetry makes it physically impossible for a pulling motor to jump a held motor!
async function applyTorqueAsymmetry(pullingMotorId, pullIrun = tension.irun, lockIhold = tension.ihold) {
  for (const id of Object.keys(rig.motors).map(Number)) {
    const m = rig.motors[id];
    if (!m.online) continue;
    const isPull = id === pullingMotorId;
    const irun = isPull ? pullIrun : rig.irun;
    const ihold = isPull ? Math.min(20, lockIhold) : lockIhold;
    try {
      await m.board.client.command(`TMC_CURRENT ${m.ch} ${irun} ${ihold} 20`, (l) => l.startsWith('TMC_OK '), 1500);
    } catch {}
  }
}

async function restoreNormalCurrent() {
  for (const id of Object.keys(rig.motors).map(Number)) {
    const m = rig.motors[id];
    if (!m.online) continue;
    try {
      await m.board.client.command(`TMC_CURRENT ${m.ch} ${rig.irun} ${rig.ihold} 20`, (l) => l.startsWith('TMC_OK '), 1500);
    } catch {}
  }
}

// Instant-safe Adaptive StallGuard4 auto-tension:
// - Other 7 motors hold at IHOLD=24/31 (77% torque); pulling motor pulls gently at IRUN=8/31 (26%)
// - Ignores only 180 ms spin-up (~4 mm), then stops IMMEDIATELY if SG <= 35 (already tight!)
//   OR if SG drops below 65% of running peak SG_max for 2 consecutive readings.
async function autoTensionMotor(id) {
  const m = rig.motors[id];
  if (!m || !m.online) return 'manual';
  tension.activeMotor = id;
  tension.sgLive[id] = { sg: null, thresh: 35, state: 'TENSIONING' };
  pilot.status = `Auto-tensioning M${id} (${m.corner}, gentle IRUN=${tension.irun} vs others IHOLD=${tension.ihold})...`;
  pushState();

  await applyTorqueAsymmetry(id, tension.irun, tension.ihold);
  await ensureAllHeld(true);

  const hz = clamp(Math.round((tension.rpm * m.fullSteps * m.mres) / 60), 180, MAX_RATE_HZ) * m.reelDir;
  const maxMs = 4500;
  const start = await m.board.client.command(
    `TMC_TENSION ${m.ch} ${hz} 0 ${maxMs} 1`,
    (l) => l === 'TMC_TENSION_START' || l.startsWith('ERR '),
    2500
  );
  if (start.startsWith('ERR ')) {
    tension.sgLive[id] = { sg: null, thresh: 35, state: 'ERR' };
    return 'error';
  }

  const t0 = Date.now();
  let sgMax = 0;
  let lowStreak = 0;
  let lastSg = null;
  let lastThr = 35;
  let result = 'timeout';

  try {
    result = await new Promise((resolve) => {
      let settled = false;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        m.board.client.onLine = prevOnLine;
        resolve(res);
      };

      const hardTimer = setTimeout(() => finish('timeout'), maxMs + 500);
      const prevOnLine = m.board.client.onLine;
      m.board.client.onLine = (line) => {
        if (prevOnLine) prevOnLine(line);
        if (settled) return;
        if (tension.abort) { finish('aborted'); return; }
        if (line.startsWith('TMC_TENSION_DONE')) { finish('timeout'); return; }
        if (line.startsWith('SG ')) {
          const parts = line.split(' ');
          const chNum = Number(parts[1]);
          const sgVal = Number(parts[2]);
          if (chNum !== m.ch || !Number.isFinite(sgVal)) return;
          lastSg = sgVal;
          const elapsed = Date.now() - t0;
          if (elapsed < 180) return; // short 180 ms spin-up ignore (~4 mm)

          if (sgVal > sgMax) sgMax = sgVal;
          // Immediate safety floor (35) prevents ever over-pulling an already-tight cable!
          // Adaptive drop (65% of peak) catches slack cables going taut cleanly.
          const dynThr = sgMax >= 55 ? Math.max(35, Math.round(sgMax * 0.65)) : 35;
          lastThr = dynThr;
          tension.sgLive[id] = { sg: sgVal, thresh: dynThr, state: 'TENSIONING' };
          broadcast('sg', { motorId: id, sg: sgVal, thresh: dynThr });

          if (sgVal <= dynThr) {
            lowStreak++;
            if (lowStreak >= 2) finish('taut');
          } else {
            lowStreak = 0;
          }
        }
      };
    });
  } finally {
    // Stop cleanly while PRESERVING HOLD ON on BOTH channels of this board!
    try {
      await m.board.client.command('SET 0 0', (l) => l === 'IDLE' || l === 'RUN', 1500);
      await m.board.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 1500);
      m.held = true;
    } catch {}
  }

  tension.sgLive[id] = {
    sg: lastSg,
    thresh: lastThr,
    state: result === 'taut' ? 'TAUT' : result.toUpperCase(),
  };
  return result;
}

async function runAutoTensionAll() {
  if (!rig.connected || tension.running) return;
  stopMotionPreserveHold();
  tension.running = true;
  tension.abort = false;
  pilot.status = `Boosting all holding motors to IHOLD=${tension.ihold}/31 before gentle auto-tensioning...`;
  pushState();

  try {
    await ensureAllHeld(true);
    const order = [7, 8, 1, 2, 5, 6].filter((id) => rig.motors[id] && rig.motors[id].online);
    let tautCount = 0;
    for (const id of order) {
      if (tension.abort) break;
      const res = await autoTensionMotor(id);
      if (res === 'taut') tautCount++;
    }
    await restoreNormalCurrent();
    await ensureAllHeld(true);
    pilot.status = tension.abort
      ? 'Auto-tension aborted (all motors HELD).'
      : `Auto-tension done (${tautCount}/${order.length} UART cables gently taut & HELD). Use Hold +IN on M3/M4 (Board 2) if needed.`;
  } catch (err) {
    await restoreNormalCurrent();
    pilot.status = `Auto-tension error: ${err.message}`;
  } finally {
    tension.running = false;
    tension.activeMotor = null;
    pushState();
  }
}

async function setManualReelMotor(id, dirSign) {
  if (!rig.connected || tension.running) return;
  stopMotionPreserveHold();
  const m = rig.motors[id];
  if (!m) return;
  if (dirSign === 0) {
    await m.board.client.command('SET 0 0', (l) => l === 'IDLE' || l === 'RUN', 1500);
    await restoreNormalCurrent();
    await ensureAllHeld(true);
    pilot.status = `M${id} (${m.corner}) locked — all ${Object.keys(rig.motors).length} motors HELD.`;
    pushState();
    return;
  }
  await ensureAllHeld(true);
  // Strong hold on all other UART motors (IHOLD=24) while gently reeling M_id (IRUN=9)
  await applyTorqueAsymmetry(id, 9, tension.ihold);
  const hz = clamp(Math.round((22 * m.fullSteps * m.mres) / 60), 100, MAX_RATE_HZ) * m.reelDir * dirSign;
  const h1 = m.ch === 1 ? hz : 0;
  const h2 = m.ch === 2 ? hz : 0;
  await m.board.client.command(`SET ${h1} ${h2}`, (l) => l === 'RUN' || l === 'IDLE', 1500);
  pilot.status = `Reeling M${id} (${m.corner}) ${dirSign > 0 ? 'IN' : 'OUT'} gently (others locked @ IHOLD=${tension.ihold})...`;
  pushState();
}

async function nudgeOneMotor(id, dirSign, ms = 180) {
  if (!rig.connected || tension.running) return;
  stopMotionPreserveHold();
  await ensureAllHeld();
  const m = rig.motors[id];
  if (!m) return;
  const hz = clamp(Math.round((25 * m.fullSteps * m.mres) / 60), 100, MAX_RATE_HZ) * m.reelDir * dirSign;
  await m.board.client.command(`JOG ${m.ch} ${hz} ${ms}`, (l) => l === 'RUN' || l.startsWith('ERR '), 1500);
  pilot.status = `Nudged M${id} (${m.corner}) ${dirSign > 0 ? 'IN' : 'OUT'} — all 8 motors stay HELD.`;
  pushState();
}

// ---------------------------------------------------------------------------
// Direct-From-Motor 3D Spatial Calibration (No Hooks Assumed!)
// Measures each motor's TRUE 3D pull unit vector directly from the phone IMU
// across 3 crisp out-and-back cycles, intersects each ray with the physical
// cube frame to reconstruct actual spool 3D coordinates, updates IK live, and
// runs a closed-loop 3-axis (+X, +Y, +Z) verification check!
// ---------------------------------------------------------------------------
function norm3(v) {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n < 1e-6 ? [0, 0, 0] : [v[0] / n, v[1] / n, v[2] / n];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function rayToCubeFrameMm(origin, dir) {
  const d = norm3(dir);
  const box = { xMin: -265, xMax: 265, yMin: -265, yMax: 265, zMin: 35, zMax: 455 };
  let tMin = Infinity;
  const check = (o, comp, bound) => {
    if (Math.abs(comp) < 1e-5) return;
    const t = (bound - o) / comp;
    if (t > 20 && t < tMin) tMin = t;
  };
  check(origin[0], d[0], box.xMin);
  check(origin[0], d[0], box.xMax);
  check(origin[1], d[1], box.yMin);
  check(origin[1], d[1], box.yMax);
  check(origin[2], d[2], box.zMin);
  check(origin[2], d[2], box.zMax);
  if (!Number.isFinite(tMin)) tMin = 300;
  return [
    Math.round(origin[0] + d[0] * tMin),
    Math.round(origin[1] + d[1] * tMin),
    Math.round(origin[2] + d[2] * tMin),
  ];
}

function labelFromVec(v) {
  const z = v[2] >= 0.12 ? 'TOP' : (v[2] <= -0.12 ? 'BOT' : 'MID');
  const y = v[1] >= 0 ? 'B' : 'F';
  const x = v[0] >= 0 ? 'R' : 'L';
  return `${z}_${y}${x}`;
}

function samplesBetween(t0, t1) {
  return phone.ring.filter((s) => s.ts >= t0 && s.ts <= t1);
}

function meanSampleVec(samples, kx, ky, kz) {
  if (!samples.length) return [0, 0, 0];
  let sx = 0, sy = 0, sz = 0;
  for (const s of samples) { sx += s[kx]; sy += s[ky]; sz += s[kz]; }
  return [sx / samples.length, sy / samples.length, sz / samples.length];
}

function extractWindowImpulse(baseSamples, moveSamples, sign) {
  if (!moveSamples.length) return { vec: [0, 0, 0], peak: 0 };
  const useLin = baseSamples.some((s) => s.hasLinAcc) || moveSamples.some((s) => s.hasLinAcc);
  const bG = meanSampleVec(baseSamples, 'gx', 'gy', 'gz');
  const bL = meanSampleVec(baseSamples, 'ax', 'ay', 'az');
  const t0 = moveSamples[0].ts;
  const onset = moveSamples.filter((s) => (s.ts - t0) <= 230);
  let vx = 0, vy = 0, vz = 0, wSum = 0, peak = 0;
  for (const s of onset) {
    const x = (useLin ? (s.ax - bL[0]) : (s.gx - bG[0])) * sign;
    const y = (useLin ? (s.ay - bL[1]) : (s.gy - bG[1])) * sign;
    const z = (useLin ? (s.az - bL[2]) : (s.gz - bG[2])) * sign;
    const mag = Math.hypot(x, y, z);
    if (mag > peak) peak = mag;
    // Magnitude-squared weighting isolates crisp onset tug cleanly above vibration floor
    const w = mag * mag;
    vx += x * w;
    vy += y * w;
    vz += z * w;
    wSum += w;
  }
  return wSum < 1e-6 ? { vec: [0, 0, 0], peak } : { vec: [vx / wSum, vy / wSum, vz / wSum], peak };
}

async function moveMotorMmExact(id, deltaMm, rpm) {
  const m = rig.motors[id];
  const steps = Math.max(1, Math.round((Math.abs(deltaMm) / SPOOL_CIRC_MM) * m.fullSteps * m.mres));
  const signedSteps = steps * (deltaMm >= 0 ? 1 : -1) * m.reelDir;
  const hz = clamp(Math.round((rpm * m.fullSteps * m.mres) / 60), 150, MAX_RATE_HZ);
  const estMs = Math.ceil((steps / hz) * 1000) + 1800;
  const doneP = m.board.client.waitFor((l) => l === 'IDLE', estMs);
  const res = await m.board.client.command(`MOVE ${m.ch} ${signedSteps} ${hz}`, (l) => l === 'RUN' || l.startsWith('ERR '), 2000);
  if (res.startsWith('ERR ')) {
    m.board.client.cancelWaiters('move err');
    throw new Error(`M${id} MOVE failed: ${res}`);
  }
  await doneP;
}

async function calibrateSingleMotorDirect(id, pullMm = 12, rpm = 45, cycles = 3) {
  cal.activeMotor = id;
  pilot.status = `Calibrating M${id} (direct spool 3D ray · ${pullMm} mm × ${cycles})...`;
  pushState();

  const cycleUnits = [];
  let sumX = 0, sumY = 0, sumZ = 0, peakMax = 0;

  for (let c = 0; c < cycles; c++) {
    if (cal.abort) throw new Error('Aborted');
    const tb0 = Date.now();
    await sleep(260);
    const tb1 = Date.now();

    const to0 = Date.now();
    await moveMotorMmExact(id, -pullMm, rpm);
    await sleep(160);
    const to1 = Date.now();
    await sleep(200);

    const ti0 = Date.now();
    await moveMotorMmExact(id, +pullMm, rpm);
    await sleep(190);
    const ti1 = Date.now();
    await sleep(220);

    const baseS = samplesBetween(tb0, tb1);
    const outS = samplesBetween(to0, to1);
    const inS = samplesBetween(ti0, ti1);
    const impOut = extractWindowImpulse(baseS, outS, -1);
    const impIn = extractWindowImpulse(baseS, inS, +1);

    const comb = [
      impIn.vec[0] * 1.5 + impOut.vec[0] * 0.85,
      impIn.vec[1] * 1.5 + impOut.vec[1] * 0.85,
      impIn.vec[2] * 1.5 + impOut.vec[2] * 0.85,
    ];
    const u = norm3(comb);
    cycleUnits.push(u);
    sumX += comb[0];
    sumY += comb[1];
    sumZ += comb[2];
    peakMax = Math.max(peakMax, impIn.peak, impOut.peak);
  }

  const unit = norm3([sumX, sumY, sumZ]);
  let pairSum = 0, pairN = 0;
  for (let i = 0; i < cycleUnits.length; i++) {
    for (let j = i + 1; j < cycleUnits.length; j++) {
      pairSum += dot3(cycleUnits[i], cycleUnits[j]);
      pairN++;
    }
  }
  const consistencyPct = pairN ? clamp(Math.round((pairSum / pairN) * 100), 0, 100) : 100;
  const anchorMm = rayToCubeFrameMm(CUBE_CENTER, unit);
  const label = labelFromVec(unit);

  return {
    id,
    unit: unit.map((x) => Number(x.toFixed(4))),
    anchorMm,
    label,
    peakAccel: Number(peakMax.toFixed(2)),
    consistencyPct,
  };
}

// Run a gentle 15 mm closed-loop move along one axis (+X, +Y, or +Z) and return to center,
// measuring the phone's actual 3D acceleration vector to verify flight axis accuracy!
async function verifyFlightAxis(axisName, dirVec, distMm = 15, speedMmS = 45) {
  const durMs = Math.round((distMm / speedMmS) * 1000);
  const steps = Math.max(1, Math.round(durMs / LOOP_MS));
  const driveStep = async (sign) => {
    const t0 = Date.now();
    for (let k = 0; k < steps; k++) {
      if (cal.abort) break;
      const v = [dirVec[0] * speedMmS * sign, dirVec[1] * speedMmS * sign, dirVec[2] * speedMmS * sign];
      const hzByMotor = {};
      for (const id of Object.keys(rig.motors).map(Number)) {
        const m = rig.motors[id];
        const u = norm3([
          m.anchor[0] - CUBE_CENTER[0],
          m.anchor[1] - CUBE_CENTER[1],
          m.anchor[2] - CUBE_CENTER[2],
        ]);
        const reelInMmS = dot3(u, v);
        const rawHz = Math.round((reelInMmS / SPOOL_CIRC_MM) * m.fullSteps * m.mres) * m.reelDir;
        hzByMotor[id] = clamp(rawHz, -MAX_RATE_HZ, MAX_RATE_HZ);
      }
      sendBoardSpeeds(hzByMotor);
      await sleep(LOOP_MS);
    }
    sendBoardSpeeds({});
    await sleep(160);
    return [t0, Date.now()];
  };

  const tb0 = Date.now();
  await sleep(240);
  const tb1 = Date.now();
  const [tp0, tp1] = await driveStep(+1);
  await sleep(200);
  const [tm0, tm1] = await driveStep(-1);
  await sleep(220);

  const baseS = samplesBetween(tb0, tb1);
  const posS = samplesBetween(tp0, tp1);
  const negS = samplesBetween(tm0, tm1);
  const impP = extractWindowImpulse(baseS, posS, +1);
  const impN = extractWindowImpulse(baseS, negS, -1);
  const meas = norm3([impP.vec[0] + impN.vec[0], impP.vec[1] + impN.vec[1], impP.vec[2] + impN.vec[2]]);
  const cos = clamp(dot3(meas, dirVec), -1, 1);
  const errDeg = Math.round((Math.acos(cos) * 180) / Math.PI);
  return {
    axis: axisName,
    measured: meas.map((x) => Number(x.toFixed(3))),
    errorDeg: errDeg,
    peakAccel: Number(Math.max(impP.peak, impN.peak).toFixed(2)),
  };
}

async function runDirectMotorCalibration(opts = {}) {
  if (cal.running || tension.running) throw new Error('Another routine is already running.');
  if (!rig.connected) throw new Error('Motors not connected. Click Connect & Lock 8 first.');
  const now = Date.now();
  if (!(phone.lastSeenMs > 0 && (now - phone.lastSeenMs) < 4500)) {
    throw new Error('Phone IMU not streaming. Open the Phone Cam QR link and tap Start Camera + IMU.');
  }

  stopMotionPreserveHold();
  cal.running = true;
  cal.abort = false;
  cal.stage = 'scanning';
  cal.summary = null;
  const pullMm = clamp(Number(opts.pullMm) || 12, 6, 20);
  const rpm = clamp(Number(opts.rpm) || 45, 25, 60);
  const cycles = clamp(Number(opts.cycles) || 3, 2, 4);
  pilot.status = `Direct-motor 3D calibration started (${pullMm} mm × ${cycles}, no hooks assumed)...`;
  pushState();

  try {
    await ensureAllHeld(true);
    const ids = Object.keys(rig.motors).map(Number).sort((a, b) => a - b);
    const results = {};

    for (const id of ids) {
      if (cal.abort) break;
      await applyTorqueAsymmetry(id, 11, 24); // Strong hold on other 7 motors during calibration!
      const r = await calibrateSingleMotorDirect(id, pullMm, rpm, cycles);
      results[id] = r;

      // Immediately update live motor anchor & zero lug offset (direct from spool!)
      const m = rig.motors[id];
      m.anchor = r.anchorMm.slice();
      m.lug = [0, 0, 0];
      m.corner = r.label;
      if (m.cfg) {
        m.cfg.corner = r.label;
        m.cfg.anchorMm = r.anchorMm.slice();
        m.cfg.measuredVec = r.unit.slice();
        m.cfg.peakAccel = r.peakAccel;
        m.cfg.consistencyPct = r.consistencyPct;
      }
      pushState();
    }

    if (cal.abort) {
      cal.stage = 'idle';
      pilot.status = '3D calibration aborted.';
      return null;
    }

    // Persist direct-spool 3D calibration to boards.json
    rig.boardConfig.directSpoolCalibration = true;
    rig.boardConfig.spatialCalibration = {
      updatedAt: new Date().toISOString(),
      mode: 'direct-spool-imu',
      pullMm,
      rpm,
      cycles,
      cubeCenterMm: CUBE_CENTER,
    };
    saveBoardConfig(rig.boardConfig);
    pilot.pos = [...CUBE_CENTER];

    // Closed-loop 3-axis flight verification (+X, +Y, +Z)
    cal.stage = 'verifying';
    cal.activeMotor = null;
    pilot.status = 'Saved 3D spool map! Running closed-loop +X, +Y, +Z axis verification...';
    pushState();

    const axisTest = {};
    axisTest.X = await verifyFlightAxis('X', [1, 0, 0]);
    if (!cal.abort) axisTest.Y = await verifyFlightAxis('Y', [0, 1, 0]);
    if (!cal.abort) axisTest.Z = await verifyFlightAxis('Z', [0, 0, 1]);

    cal.summary = {
      motors: results,
      axisTest,
      updatedAt: rig.boardConfig.spatialCalibration.updatedAt,
    };
    cal.stage = 'done';
    pilot.status = `3D spool map saved & verified! Axis errors: X ${axisTest.X?.errorDeg ?? '--'}°, Y ${axisTest.Y?.errorDeg ?? '--'}°, Z ${axisTest.Z?.errorDeg ?? '--'}°. Ready to fly!`;
    pushState();
    return cal.summary;
  } catch (err) {
    cal.stage = 'error';
    pilot.status = `Calibration error: ${err.message}`;
    pushState();
    throw err;
  } finally {
    cal.running = false;
    cal.activeMotor = null;
    sendBoardSpeeds({});
    try { await restoreNormalCurrent(); await ensureAllHeld(true); } catch {}
    pushState();
  }
}

async function pulseOneMotor(id) {
  if (!rig.connected || tension.running) return;
  stopMotionPreserveHold();
  await ensureAllHeld();
  const m = rig.motors[id];
  if (!m) return;
  const steps = Math.max(1, Math.round((8 / SPOOL_CIRC_MM) * m.fullSteps * m.mres));
  const hz = clamp(Math.round((30 * m.fullSteps * m.mres) / 60), 150, MAX_RATE_HZ);
  const done1 = m.board.client.waitFor((l) => l === 'IDLE', 3000);
  await m.board.client.command(`MOVE ${m.ch} ${-steps * m.reelDir} ${hz}`, (l) => l === 'RUN' || l.startsWith('ERR '), 1500);
  await done1;
  await sleep(140);
  const done2 = m.board.client.waitFor((l) => l === 'IDLE', 3000);
  await m.board.client.command(`MOVE ${m.ch} ${steps * m.reelDir} ${hz}`, (l) => l === 'RUN' || l.startsWith('ERR '), 1500);
  await done2;
  pilot.status = `Pulsed M${id} (${m.corner}) 8 mm out & back.`;
  pushState();
}

// ---------------------------------------------------------------------------
// HTTP Server
// ---------------------------------------------------------------------------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 64 * 1024) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function readRawBuffer(req, maxBytes = 512 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        reject(new Error('Frame too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function pushMjpegFrame(jpegBuf) {
  const header = Buffer.from(
    `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpegBuf.length}\r\n\r\n`
  );
  const tail = Buffer.from('\r\n');
  for (const res of mjpegClients) {
    try {
      res.write(header);
      res.write(jpegBuf);
      res.write(tail);
    } catch {
      mjpegClients.delete(res);
    }
  }
}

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
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(chunk.toString('utf8'));
      if (m && m[0] !== tunnelUrl) {
        tunnelUrl = m[0];
        console.log(`[TUNNEL] Phone HTTPS ready: ${tunnelUrl}/phone`);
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
      phone.latest = {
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
      phone.ring.push(phone.latest);
      phone.rateWinCount++;
    }
    const cutoff = now - 15000;
    while (phone.ring.length > 0 && phone.ring[0].ts < cutoff) phone.ring.shift();
    if (now - phone.rateWinStart >= 1000) {
      phone.sampleRateHz = Math.round((phone.rateWinCount * 1000) / (now - phone.rateWinStart));
      phone.rateWinStart = now;
      phone.rateWinCount = 0;
    }
    const wasOnline = phone.connected;
    phone.lastSeenMs = now;
    phone.connected = true;
    if (!wasOnline) pushState();
    broadcast('imu', { latest: phone.latest, rateHz: phone.sampleRateHz });
    return sendJson(res, { ok: true, pos: pilot.pos, connected: rig.connected });
  }

  if (p === '/api/cam' && req.method === 'POST') {
    try {
      const buf = await readRawBuffer(req, 512 * 1024);
      if (buf.length > 200) {
        const now = Date.now();
        const wasCam = phone.camOnline;
        phone.latestJpeg = buf;
        phone.lastCamMs = now;
        phone.camOnline = true;
        phone.connected = true;
        phone.camWinCount++;
        if (now - phone.camWinStart >= 1000) {
          phone.camFps = Math.round((phone.camWinCount * 1000) / (now - phone.camWinStart));
          phone.camWinStart = now;
          phone.camWinCount = 0;
        }
        pushMjpegFrame(buf);
        if (!wasCam) pushState();
      }
      return sendJson(res, { ok: true, fps: phone.camFps });
    } catch (err) {
      return sendJson(res, { error: err.message }, 400);
    }
  }

  if (p === '/api/cam.mjpg' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Connection: 'keep-alive',
    });
    mjpegClients.add(res);
    if (phone.latestJpeg) pushMjpegFrame(phone.latestJpeg);
    req.on('close', () => mjpegClients.delete(res));
    return;
  }

  if (p === '/api/cam.jpg' && req.method === 'GET') {
    if (!phone.latestJpeg) {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
    res.end(phone.latestJpeg);
    return;
  }

  if (p === '/api/drive' && req.method === 'POST') {
    const body = await readBody(req);
    if (!tension.running) {
      const vx = clamp(Number(body.vx) || 0, -1, 1);
      const vy = clamp(Number(body.vy) || 0, -1, 1);
      const vz = clamp(Number(body.vz) || 0, -1, 1);
      if (Math.abs(vx) + Math.abs(vy) + Math.abs(vz) > 0.01) pilot.homing = false;
      pilot.input = [vx, vy, vz];
      pilot.lastInputMs = Date.now();
    }
    return sendJson(res, { ok: true });
  }

  if (p === '/api/speed' && req.method === 'POST') {
    const body = await readBody(req);
    pilot.speedMmS = clamp(Number(body.speedMmS) || 40, 10, 90);
    pilot.status = `Flight speed -> ${pilot.speedMmS} mm/s`;
    pushState();
    return sendJson(res, { ok: true, speedMmS: pilot.speedMmS });
  }

  if (p === '/api/home' && req.method === 'POST') {
    if (!tension.running) {
      pilot.homing = true;
      pilot.input = [0, 0, 0];
      pilot.status = 'Returning cradle smoothly to center (0, 0, 270 mm)...';
      pushState();
    }
    return sendJson(res, { ok: true });
  }

  if (p === '/api/zero' && req.method === 'POST') {
    stopMotionPreserveHold();
    pilot.pos = [...CUBE_CENTER];
    pilot.status = 'Origin zeroed: current physical cradle position set as center (0, 0, 270 mm).';
    pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rig/connect' && req.method === 'POST') {
    connectRig(true);
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rig/hold' && req.method === 'POST') {
    const body = await readBody(req);
    if (!rig.connected) return sendJson(res, { error: 'Not connected' }, 400);
    stopMotionPreserveHold();
    for (const id of Object.keys(rig.motors).map(Number)) {
      const m = rig.motors[id];
      await m.board.client.command(`TMC_HOLD ${m.ch} ${body.on ? 'on' : 'off'}`, (l) => l.startsWith('TMC_OK '), 2000);
      m.held = Boolean(body.on);
    }
    pilot.status = body.on ? 'All 8 motors LOCKED (holding torque ON).' : 'All 8 motors RELEASED (FREE).';
    pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rig/estop' && req.method === 'POST') {
    const body = await readBody(req);
    tension.abort = true;
    tension.running = false;
    cal.abort = true;
    cal.running = false;
    stopMotionPreserveHold();
    if (body.release) {
      for (const b of rig.boards) {
        b.client.cancelWaiters('estop');
        b.client.send('STOP');
      }
      for (const m of Object.values(rig.motors)) m.held = false;
      pilot.status = 'E-STOP RELEASED: all 8 motors FREE.';
    } else {
      // Safe freeze in mid-air (keeps holding torque so phone doesn't drop!)
      for (const b of rig.boards) {
        b.client.cancelWaiters('freeze');
        b.client.send('SET 0 0');
      }
      pilot.status = 'FROZEN IN AIR: motion halted, all 8 motors holding.';
    }
    pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/calibrate' && req.method === 'POST') {
    const body = await readBody(req);
    runDirectMotorCalibration(body).catch(() => {});
    return sendJson(res, { ok: true });
  }

  if (p === '/api/tension/auto' && req.method === 'POST') {
    runAutoTensionAll();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/tension/one' && req.method === 'POST') {
    const body = await readBody(req);
    const id = Number(body.motorId);
    if (!rig.connected || tension.running) return sendJson(res, { error: 'Busy or offline' }, 409);
    tension.running = true;
    tension.abort = false;
    ensureAllHeld(true)
      .then(() => autoTensionMotor(id))
      .then((r) => { pilot.status = `M${id} tension result: ${r.toUpperCase()} (all motors HELD).`; })
      .catch((e) => { pilot.status = `M${id} tension error: ${e.message}`; })
      .finally(async () => {
        await restoreNormalCurrent();
        tension.running = false;
        tension.activeMotor = null;
        pushState();
      });
    return sendJson(res, { ok: true });
  }

  if (p === '/api/tension/nudge' && req.method === 'POST') {
    const body = await readBody(req);
    await nudgeOneMotor(Number(body.motorId), Number(body.dir) >= 0 ? 1 : -1, clamp(Number(body.ms) || 180, 100, 400));
    return sendJson(res, { ok: true });
  }

  if (p === '/api/tension/reel' && req.method === 'POST') {
    const body = await readBody(req);
    await setManualReelMotor(Number(body.motorId), Number(body.dir) || 0);
    return sendJson(res, { ok: true });
  }

  if (p === '/api/motor/flip' && req.method === 'POST') {
    const body = await readBody(req);
    const m = rig.motors[Number(body.motorId)];
    if (m) {
      m.reelDir = -m.reelDir;
      if (m.cfg) m.cfg.reelDir = m.reelDir;
      saveBoardConfig(rig.boardConfig);
      pilot.status = `Flipped M${m.id} (${m.corner}) reel-in dir -> ${m.reelDir > 0 ? '+IN' : '-IN'} (saved).`;
      pushState();
    }
    return sendJson(res, { ok: true });
  }

  if (p === '/api/tension/thresh' && req.method === 'POST') {
    const body = await readBody(req);
    const id = Number(body.motorId);
    const val = clamp(Number(body.sgThresh) || 80, 10, 300);
    if (rig.motors[id]) {
      rig.motors[id].sgThresh = val;
      if (rig.motors[id].cfg) rig.motors[id].cfg.sgThresh = val;
      saveBoardConfig(rig.boardConfig);
    }
    pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/motor/pulse' && req.method === 'POST') {
    const body = await readBody(req);
    pulseOneMotor(Number(body.motorId)).catch(() => {});
    return sendJson(res, { ok: true });
  }

  if (p === '/api/motor/swap' && req.method === 'POST') {
    const body = await readBody(req);
    const a = rig.motors[Number(body.m1)];
    const b = rig.motors[Number(body.m2)];
    if (a && b) {
      [a.corner, b.corner] = [b.corner, a.corner];
      [a.anchor, b.anchor] = [b.anchor, a.anchor];
      [a.lug, b.lug] = [b.lug, a.lug];
      if (a.cfg) { a.cfg.corner = a.corner; a.cfg.anchorMm = a.anchor; }
      if (b.cfg) { b.cfg.corner = b.corner; b.cfg.anchorMm = b.anchor; }
      saveBoardConfig(rig.boardConfig);
      pilot.status = `Swapped M${a.id} (${a.corner}) <-> M${b.id} (${b.corner}) & saved.`;
      pushState();
    }
    return sendJson(res, { ok: true });
  }

  if (p === '/' || p === '/index.html') return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  if (p === '/phone' || p === '/phone.html') return serveFile(res, path.join(PUBLIC_DIR, 'phone.html'));
  if (p.startsWith('/vendor/')) return serveFile(res, path.join(VENDOR_DIR, path.basename(p)));
  const rel = p.replace(/^\/+/, '');
  if (!rel.includes('..')) return serveFile(res, path.join(PUBLIC_DIR, rel));
  res.writeHead(404);
  res.end('Not found');
});

setInterval(() => {
  const now = Date.now();
  const imuOnline = phone.lastSeenMs > 0 && (now - phone.lastSeenMs) < 4500;
  const camOnline = phone.lastCamMs > 0 && (now - phone.lastCamMs) < 4500;
  const anyNow = imuOnline || camOnline;
  if (anyNow !== phone.connected || camOnline !== phone.camOnline) {
    phone.connected = anyNow;
    phone.camOnline = camOnline;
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
  console.log(`CDPR 3D Pilot Game running at http://127.0.0.1:${PORT}/`);
  startCloudflareTunnel();
});
