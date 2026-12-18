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

const SPOOL_RADIUS_MM = 10.0; // Ø20 mm drum -> 62.83 mm / rev
const SPOOL_CIRC_MM = 2 * Math.PI * SPOOL_RADIUS_MM;
const MAX_RATE_HZ = 36000;
const LOOP_MS = 40; // 25 Hz exact 6-DOF 8-hook IK loop
const DT = LOOP_MS / 1000;

// Exact physical hook geometry measured from robot photos + cable_guide_twist_parallel.py:
//  - 3030 frame outer 560x560x480 mm, inner opening 500x500x420 mm (bottom rails Z=0..30, top Z=450..480)
//  - 8 green twist-in hooks mounted in the front & back horizontal X-rails (Y = ±265 mm),
//    right beside the 28 mm corner gussets (X = ±216 mm), eyelet center 4.5 mm from rail face:
//      Top 4 hooks:    Z = 450 - 4.5 = 445.5 mm
//      Bottom 4 hooks: Z =  30 + 4.5 =  34.5 mm
//  - Exact geometric center between all 8 hooks: (0, 0, 240.0) mm
//  - Green phone cradle oriented with long axis along Y (±95 mm) and short axis along X (±46 mm)
const CUBE_CENTER = [0, 0, 240];
const BOUNDS = {
  xMin: -120, xMax: 120,
  yMin: -115, yMax: 115,
  zMin: 110,  zMax: 370,
  rollMin: -25, rollMax: 25,
  pitchMin: -25, pitchMax: 25,
  yawMin: -30, yawMax: 30,
};

const HOOK_META = {
  TOP_FL: { label: 'Top Front-Left',  hook: [-216, -265, 445.5], lug: [-46, -95,  5] },
  TOP_FR: { label: 'Top Front-Right', hook: [ 216, -265, 445.5], lug: [ 46, -95,  5] },
  TOP_BR: { label: 'Top Back-Right',  hook: [ 216,  265, 445.5], lug: [ 46,  95,  5] },
  TOP_BL: { label: 'Top Back-Left',   hook: [-216,  265, 445.5], lug: [-46,  95,  5] },
  BOT_FL: { label: 'Bot Front-Left',  hook: [-216, -265,  34.5], lug: [-46, -95, -5] },
  BOT_FR: { label: 'Bot Front-Right', hook: [ 216, -265,  34.5], lug: [ 46, -95, -5] },
  BOT_BR: { label: 'Bot Back-Right',  hook: [ 216,  265,  34.5], lug: [ 46,  95, -5] },
  BOT_BL: { label: 'Bot Back-Left',   hook: [-216,  265,  34.5], lug: [-46,  95, -5] },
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

function wrapDeg180(a) {
  let d = ((a + 180) % 360 + 360) % 360 - 180;
  return d;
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
let tunnelUrl = process.env.TUNNEL_URL || null;
let tunnelProc = null;

const phone = {
  connected: false,
  lastSeenMs: 0,
  sampleRateHz: 0,
  rateWinStart: Date.now(),
  rateWinCount: 0,
  latest: {
    ts: 0,
    ax: 0, ay: 0, az: 0,
    gx: 0, gy: 0, gz: 9.81,
    rx: 0, ry: 0, rz: 0,
    alpha: 0, beta: 0, gamma: 0,
    hasLinAcc: false,
  },
  ring: [],
  camOnline: false,
  lastCamMs: 0,
  camFps: 0,
  camWinStart: Date.now(),
  camWinCount: 0,
  latestJpeg: null,
  lastCamSeq: 0,
  rtcFps: 0,
  rtcConnected: false,
};

const rtc = {
  offerId: 0,
  offer: null,
  answer: null,
  phoneCandidates: [],
  pcCandidates: [],
  requestNonce: 0,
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
  pos: [...CUBE_CENTER],      // mm [x, y, z]
  rot: [0, 0, 0],             // deg [roll, pitch, yaw]
  vel: [0, 0, 0],             // mm/s
  rotVel: [0, 0, 0],          // deg/s [vroll, vpitch, vyaw]
  input: [0, 0, 0, 0, 0, 0],  // [vx, vy, vz, vroll, vpitch, vyaw] in -1..1
  lastInputMs: 0,
  speedMmS: 40,
  rotDegS: 18,
  motorsMoving: false,
  homeAlphaDeg: null,         // optional compass reference saved by Set Home
  status: 'Ready — 8 exact green hooks loaded. Connect motors & phone to tension, home & fly.',
};

const tension = {
  running: false,
  abort: false,
  activeMotor: null,
  rpm: 28,
  irun: 11,  // Gentle 35% pull (moves smoothly, still >2x weaker than IHOLD=24!)
  ihold: 24, // Strong 77% holding lock on all other 7 motors
  sgLive: {},
};

const homing = {
  running: false,
  abort: false,
  stage: 'idle', // idle | centering | leveling | done | error
  imuJac: null,  // learned 2x2 matrix mapping (dRoll, dPitch) -> (dImuRoll, dImuPitch)
};

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(msg); } catch {}
  }
}

function tiltFromGravity(gx, gy, gz) {
  const roll = (Math.atan2(gx, Math.hypot(gy, gz)) * 180) / Math.PI;
  const pitch = (Math.atan2(gy, Math.hypot(gx, gz)) * 180) / Math.PI;
  return { roll, pitch };
}

function getLiveHorizonDeg() {
  const s = phone.latest;
  const gx = s.gx || 0;
  const gy = s.gy || 0;
  const gz = s.gz || 9.81;
  const gMag = Math.hypot(gx, gy, gz) || 9.81;
  const { roll, pitch } = tiltFromGravity(gx, gy, gz);
  return {
    roll: Number(roll.toFixed(1)),
    pitch: Number(pitch.toFixed(1)),
    yaw: Number((s.alpha || 0).toFixed(1)),
    gForce: Number((gMag / 9.81).toFixed(2)),
    levelOk: Math.abs(roll) < 1.5 && Math.abs(pitch) < 1.5,
  };
}

function getMotorListForUi() {
  if (Object.keys(rig.motors).length > 0) {
    return Object.keys(rig.motors).map(Number).sort((a, b) => a - b).map((id) => {
      const m = rig.motors[id];
      const meta = HOOK_META[m.corner] || HOOK_META[DEFAULT_CORNER_BY_MOTOR[id]];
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
        cornerLabel: meta.label,
        hook: meta.hook,
        lug: meta.lug,
        hz: m.lastHz || 0,
        sg: tension.sgLive[id] || null,
      };
    });
  }
  const out = [];
  for (const b of rig.boardConfig.boards || []) {
    for (const mc of b.motors || []) {
      const id = (Number(b.board) - 1) * 2 + Number(mc.ch);
      const corner = mc.corner || DEFAULT_CORNER_BY_MOTOR[id] || 'TOP_FR';
      const meta = HOOK_META[corner] || HOOK_META.TOP_FR;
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
        hook: meta.hook,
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
  const camOnline = (phone.lastCamMs > 0 && (now - phone.lastCamMs) < 4500) || phone.rtcConnected;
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
      rtcConnected: phone.rtcConnected,
      sampleRateHz: imuOnline ? phone.sampleRateHz : 0,
      camFps: phone.rtcConnected ? (phone.rtcFps || 30) : (camOnline ? phone.camFps : 0),
      latest: phone.latest,
      horizon: imuOnline ? getLiveHorizonDeg() : null,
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
      rot: pilot.rot.map((v) => Number(v.toFixed(1))),
      speedMmS: pilot.speedMmS,
      homeAlphaDeg: pilot.homeAlphaDeg,
      status: pilot.status,
    },
    tension: {
      running: tension.running,
      activeMotor: tension.activeMotor,
      rpm: tension.rpm,
      irun: tension.irun,
      ihold: tension.ihold,
    },
    homing: {
      running: homing.running,
      stage: homing.stage,
      imuJac: homing.imuJac,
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
// Exact 6-DOF 8-Hook Kinematics
//   Rotation order: R = Rz(yaw) * Ry(roll) * Rx(pitch)
//   roll  > 0 tilts +X side DOWN / -X side UP
//   pitch > 0 tilts +Y side UP   / -Y side DOWN
//   yaw   > 0 rotates CCW viewed from +Z
// ---------------------------------------------------------------------------
function transformLug(pos, rotDeg, lug) {
  const rx = (rotDeg[1] * Math.PI) / 180; // pitch about X
  const ry = (rotDeg[0] * Math.PI) / 180; // roll about Y
  const rz = (rotDeg[2] * Math.PI) / 180; // yaw about Z
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  let [x, y, z] = lug;
  // Rx (pitch)
  let y1 = y * cx - z * sx;
  let z1 = y * sx + z * cx;
  let x1 = x;
  // Ry (roll)
  let x2 = x1 * cy + z1 * sy;
  let z2 = -x1 * sy + z1 * cy;
  let y2 = y1;
  // Rz (yaw)
  let x3 = x2 * cz - y2 * sz;
  let y3 = x2 * sz + y2 * cz;
  let z3 = z2;

  return [pos[0] + x3, pos[1] + y3, pos[2] + z3];
}

function cableLengthMm(pos, rotDeg, hook, lug) {
  const w = transformLug(pos, rotDeg, lug);
  return Math.hypot(hook[0] - w[0], hook[1] - w[1], hook[2] - w[2]);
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
  pilot.rotVel = [0, 0, 0];
  pilot.input = [0, 0, 0, 0, 0, 0];
  if (pilot.motorsMoving) {
    pilot.motorsMoving = false;
    sendBoardSpeeds({});
  }
}

function applyPoseStep(prevPos, prevRot, nextPos, nextRot, dtSec) {
  const hzByMotor = {};
  if (rig.connected) {
    for (const id of Object.keys(rig.motors).map(Number)) {
      const m = rig.motors[id];
      const L0 = cableLengthMm(prevPos, prevRot, m.hook, m.lug);
      const L1 = cableLengthMm(nextPos, nextRot, m.hook, m.lug);
      const reelInMmPerSec = (L0 - L1) / dtSec;
      const revPerSec = reelInMmPerSec / SPOOL_CIRC_MM;
      const rawHz = Math.round(revPerSec * m.fullSteps * m.mres) * m.reelDir;
      hzByMotor[id] = clamp(rawHz, -MAX_RATE_HZ, MAX_RATE_HZ);
    }
    sendBoardSpeeds(hzByMotor);
    pilot.motorsMoving = true;
  }
  return hzByMotor;
}

// Smoothly interpolate cradle pose from current (pos, rot) -> (targetPos, targetRot)
async function movePoseSmooth(targetPos, targetRot, durationMs = 700, checkAbort = () => false) {
  const steps = Math.max(4, Math.round(durationMs / LOOP_MS));
  const p0 = pilot.pos.slice();
  const r0 = pilot.rot.slice();
  for (let k = 1; k <= steps; k++) {
    if (checkAbort()) break;
    // Smooth cosine ease-in-out
    const u = 0.5 - 0.5 * Math.cos((Math.PI * k) / steps);
    const prevP = pilot.pos.slice();
    const prevR = pilot.rot.slice();
    const nextP = [
      p0[0] + (targetPos[0] - p0[0]) * u,
      p0[1] + (targetPos[1] - p0[1]) * u,
      p0[2] + (targetPos[2] - p0[2]) * u,
    ];
    const nextR = [
      r0[0] + (targetRot[0] - r0[0]) * u,
      r0[1] + (targetRot[1] - r0[1]) * u,
      r0[2] + (targetRot[2] - r0[2]) * u,
    ];
    pilot.pos = nextP;
    pilot.rot = nextR;
    const hz = applyPoseStep(prevP, prevR, nextP, nextR, DT);
    broadcast('pose', { pos: pilot.pos, rot: pilot.rot, hz });
    await sleep(LOOP_MS);
  }
  sendBoardSpeeds({});
  pilot.motorsMoving = false;
  broadcast('pose', { pos: pilot.pos, rot: pilot.rot, hz: {} });
}

// 25 Hz interactive 6-DOF keyboard flight loop (X, Y, Z, Roll, Pitch, Yaw)
setInterval(() => {
  if (tension.running || homing.running) return;

  const now = Date.now();
  let targetVel = [0, 0, 0];
  let targetRotVel = [0, 0, 0];

  if (now - pilot.lastInputMs < 450) {
    const [ix, iy, iz, iroll, ipitch, iyaw] = pilot.input;
    const mag = Math.hypot(ix, iy, iz);
    if (mag > 0.01) {
      const s = mag > 1 ? 1 / mag : 1;
      targetVel = [ix * s * pilot.speedMmS, iy * s * pilot.speedMmS, iz * s * pilot.speedMmS];
    }
    if (Math.abs(iroll) > 0.01) targetRotVel[0] = iroll * pilot.rotDegS;
    if (Math.abs(ipitch) > 0.01) targetRotVel[1] = ipitch * pilot.rotDegS;
    if (Math.abs(iyaw) > 0.01) targetRotVel[2] = iyaw * pilot.rotDegS;
  }

  const maxDelta = 220 * DT;
  for (let a = 0; a < 3; a++) {
    const diff = targetVel[a] - pilot.vel[a];
    if (Math.abs(diff) <= maxDelta) pilot.vel[a] = targetVel[a];
    else pilot.vel[a] += Math.sign(diff) * maxDelta;
  }
  const maxRotDelta = 120 * DT;
  for (let a = 0; a < 3; a++) {
    const diff = targetRotVel[a] - pilot.rotVel[a];
    if (Math.abs(diff) <= maxRotDelta) pilot.rotVel[a] = targetRotVel[a];
    else pilot.rotVel[a] += Math.sign(diff) * maxRotDelta;
  }

  const linSpeed = Math.hypot(pilot.vel[0], pilot.vel[1], pilot.vel[2]);
  const rotSpeed = Math.hypot(pilot.rotVel[0], pilot.rotVel[1], pilot.rotVel[2]);
  if (linSpeed < 0.25 && rotSpeed < 0.15) {
    if (pilot.motorsMoving) {
      pilot.vel = [0, 0, 0];
      pilot.rotVel = [0, 0, 0];
      pilot.motorsMoving = false;
      sendBoardSpeeds({});
      broadcast('pose', { pos: pilot.pos, rot: pilot.rot, hz: {} });
    }
    return;
  }

  const prevPos = pilot.pos.slice();
  const prevRot = pilot.rot.slice();
  const nextPos = [
    clamp(prevPos[0] + pilot.vel[0] * DT, BOUNDS.xMin, BOUNDS.xMax),
    clamp(prevPos[1] + pilot.vel[1] * DT, BOUNDS.yMin, BOUNDS.yMax),
    clamp(prevPos[2] + pilot.vel[2] * DT, BOUNDS.zMin, BOUNDS.zMax),
  ];
  const nextRot = [
    clamp(prevRot[0] + pilot.rotVel[0] * DT, BOUNDS.rollMin, BOUNDS.rollMax),
    clamp(prevRot[1] + pilot.rotVel[1] * DT, BOUNDS.pitchMin, BOUNDS.pitchMax),
    clamp(prevRot[2] + pilot.rotVel[2] * DT, BOUNDS.yawMin, BOUNDS.yawMax),
  ];

  for (let a = 0; a < 3; a++) {
    if (Math.abs(nextPos[a] - prevPos[a]) < 1e-4) pilot.vel[a] = 0;
    if (Math.abs(nextRot[a] - prevRot[a]) < 1e-4) pilot.rotVel[a] = 0;
  }

  pilot.pos = nextPos;
  pilot.rot = nextRot;
  const hz = applyPoseStep(prevPos, prevRot, nextPos, nextRot, DT);
  pilot.motorsMoving = true;

  broadcast('pose', {
    pos: pilot.pos.map((v) => Number(v.toFixed(1))),
    rot: pilot.rot.map((v) => Number(v.toFixed(1))),
    hz,
  });
}, LOOP_MS);

// ---------------------------------------------------------------------------
// Hardware Connection, Anti-Jump Auto-Tension & Closed-Loop Home & Level
// ---------------------------------------------------------------------------
async function disconnectRig() {
  tension.abort = true;
  tension.running = false;
  homing.abort = true;
  homing.running = false;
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
        const meta = HOOK_META[corner] || HOOK_META.TOP_FR;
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
          sgThresh: (mCfg && Number(mCfg.sgThresh)) || 80,
          corner,
          hook: meta.hook.slice(),
          lug: meta.lug.slice(),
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
            if (tension.running && tension.activeMotor === gid) {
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
    pilot.status = `LIVE · ${Object.keys(rig.motors).length}/8 motors locked (8 exact green hooks active).`;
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
  // Run across all 4 boards in parallel (~60 ms total instead of ~1.5 s sequential!)
  await Promise.all(rig.boards.map(async (b) => {
    for (const id of b.motorIds) {
      const m = rig.motors[id];
      if (force || !m.held) {
        try {
          await b.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 2000);
          m.held = true;
        } catch {}
      }
    }
  }));
}

async function applyTorqueAsymmetry(pullingMotorId, pullIrun = tension.irun, lockIhold = tension.ihold) {
  await Promise.all(rig.boards.map(async (b) => {
    for (const id of b.motorIds) {
      const m = rig.motors[id];
      if (!m.online) continue;
      const isPull = id === pullingMotorId;
      const irun = isPull ? pullIrun : rig.irun;
      const ihold = isPull ? Math.min(20, lockIhold) : lockIhold;
      try {
        await b.client.command(`TMC_CURRENT ${m.ch} ${irun} ${ihold} 20`, (l) => l.startsWith('TMC_OK '), 1500);
      } catch {}
    }
  }));
}

async function restoreNormalCurrent() {
  await Promise.all(rig.boards.map(async (b) => {
    for (const id of b.motorIds) {
      const m = rig.motors[id];
      if (!m.online) continue;
      try {
        await b.client.command(`TMC_CURRENT ${m.ch} ${rig.irun} ${rig.ihold} 20`, (l) => l.startsWith('TMC_OK '), 1500);
      } catch {}
    }
  }));
}

// Uses firmware's native StallGuard4 trip (thresh > 0) so tensionGuard.active ALWAYS clears
// immediately on trip/timeout (zero lingering UART polling blocking subsequent WASD/Homing moves!).
async function autoTensionMotor(id) {
  const m = rig.motors[id];
  if (!m || !m.online) return 'manual';
  const thr = clamp(Number(m.sgThresh) || 65, 25, 160);
  tension.activeMotor = id;
  tension.sgLive[id] = { sg: null, thresh: thr, state: 'TENSIONING' };
  pilot.status = `Auto-tensioning M${id} (${m.corner}, IRUN=${tension.irun} vs IHOLD=${tension.ihold}, SG<=${thr})...`;
  pushState();

  await applyTorqueAsymmetry(id, tension.irun, tension.ihold);

  const hz = clamp(Math.round((tension.rpm * m.fullSteps * m.mres) / 60), 180, MAX_RATE_HZ) * m.reelDir;
  const maxMs = 4000;
  const start = await m.board.client.command(
    `TMC_TENSION ${m.ch} ${hz} ${thr} ${maxMs} 1`,
    (l) => l === 'TMC_TENSION_START' || l.startsWith('ERR '),
    2500
  );
  if (start.startsWith('ERR ')) {
    tension.sgLive[id] = { sg: null, thresh: thr, state: 'ERR' };
    return 'error';
  }

  let result = 'timeout';
  let finalSg = tension.sgLive[id]?.sg ?? null;
  try {
    const done = await m.board.client.waitFor(
      (l) => l.startsWith('TMC_TENSION_TRIP ') || l.startsWith('TMC_TENSION_DONE') || l === 'IDLE',
      maxMs + 1000
    );
    if (done.startsWith('TMC_TENSION_TRIP ')) {
      finalSg = Number(done.split(' ')[2]);
      result = 'taut';
      m.held = true;
    } else {
      finalSg = tension.sgLive[id]?.sg ?? null;
      result = 'timeout';
      m.held = true;
    }
  } catch {
    result = tension.abort ? 'aborted' : 'timeout';
  }

  tension.sgLive[id] = {
    sg: finalSg,
    thresh: thr,
    state: result === 'taut' ? 'TAUT' : result.toUpperCase(),
  };
  return result;
}

async function runAutoTensionAll() {
  if (!rig.connected || tension.running || homing.running) return;
  stopMotionPreserveHold();
  tension.running = true;
  tension.abort = false;
  pilot.status = `Boosting holding motors to IHOLD=${tension.ihold}/31 before gentle auto-tensioning...`;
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
      : `Auto-tension done (${tautCount}/${order.length} UART cables taut & HELD). Tighten M3/M4 with Hold +IN if needed.`;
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
  if (!rig.connected || tension.running || homing.running) return;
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
  await applyTorqueAsymmetry(id, 9, tension.ihold);
  const hz = clamp(Math.round((22 * m.fullSteps * m.mres) / 60), 100, MAX_RATE_HZ) * m.reelDir * dirSign;
  const h1 = m.ch === 1 ? hz : 0;
  const h2 = m.ch === 2 ? hz : 0;
  await m.board.client.command(`SET ${h1} ${h2}`, (l) => l === 'RUN' || l === 'IDLE', 1500);
  pilot.status = `Reeling M${id} (${m.corner}) ${dirSign > 0 ? 'IN' : 'OUT'} gently (others locked @ IHOLD=${tension.ihold})...`;
  pushState();
}

// ---------------------------------------------------------------------------
// Closed-Loop Homing Move:
//  1) Smoothly centers cradle to (0, 0, 240) mm and squares yaw -> 0° parallel to axes
//  2) Uses phone IMU gravity (gx, gy, gz) in closed loop to level pitch & roll to < 0.8° of horizon!
//     (Auto-learns phone mounting orientation via a tiny 2.5° probe so it works no matter how
//      the phone is placed in the cradle.)
// ---------------------------------------------------------------------------
async function readAveragedTilt(windowMs = 240) {
  const t0 = Date.now();
  await sleep(windowMs);
  const t1 = Date.now();
  const samples = phone.ring.filter((s) => s.ts >= t0 && s.ts <= t1);
  if (samples.length === 0) {
    return getLiveHorizonDeg();
  }
  let gx = 0, gy = 0, gz = 0, sinA = 0, cosA = 0;
  for (const s of samples) {
    gx += s.gx;
    gy += s.gy;
    gz += s.gz;
    const rad = ((s.alpha || 0) * Math.PI) / 180;
    sinA += Math.sin(rad);
    cosA += Math.cos(rad);
  }
  gx /= samples.length;
  gy /= samples.length;
  gz /= samples.length;
  const { roll, pitch } = tiltFromGravity(gx, gy, gz);
  const yaw = ((Math.atan2(sinA, cosA) * 180) / Math.PI + 360) % 360;
  return { roll, pitch, yaw };
}

function solveDampedStep(J, rollErr, pitchErr, lambda = 0.15) {
  // Solve (J^T J + lambda * I) * [dR, dP]^T = J^T * [-rollErr, -pitchErr]^T
  // Never blows up even when det(J) is small!
  const a11 = J.j11 * J.j11 + J.j21 * J.j21 + lambda;
  const a12 = J.j11 * J.j12 + J.j21 * J.j22;
  const a22 = J.j12 * J.j12 + J.j22 * J.j22 + lambda;
  const b1 = -(J.j11 * rollErr + J.j21 * pitchErr);
  const b2 = -(J.j12 * rollErr + J.j22 * pitchErr);
  const d = a11 * a22 - a12 * a12;
  if (Math.abs(d) < 1e-6) return { dR: 0, dP: 0 };
  return {
    dR: (a22 * b1 - a12 * b2) / d,
    dP: (-a12 * b1 + a11 * b2) / d,
  };
}

async function probeImuJacobian(baseTilt) {
  const probeDeg = 5.0; // Large enough (~3-5 mm cable motion) to clear slack & backlash cleanly
  const pSave = pilot.pos.slice();
  const rSave = pilot.rot.slice();

  pilot.status = `Homing: probing roll axis (+${probeDeg}°)...`;
  pushState();
  await movePoseSmooth(pSave, [rSave[0] + probeDeg, rSave[1], rSave[2]], 520, () => homing.abort);
  if (homing.abort) return null;
  await sleep(220);
  const tRoll = await readAveragedTilt(240);
  await movePoseSmooth(pSave, rSave, 520, () => homing.abort);
  if (homing.abort) return null;
  await sleep(220);
  const midTilt = await readAveragedTilt(220);

  pilot.status = `Homing: probing pitch axis (+${probeDeg}°)...`;
  pushState();
  await movePoseSmooth(pSave, [rSave[0], rSave[1] + probeDeg, rSave[2]], 520, () => homing.abort);
  if (homing.abort) return null;
  await sleep(220);
  const tPitch = await readAveragedTilt(240);
  await movePoseSmooth(pSave, rSave, 520, () => homing.abort);
  if (homing.abort) return null;
  await sleep(220);

  const j11 = (tRoll.roll - baseTilt.roll) / probeDeg;
  const j21 = (tRoll.pitch - baseTilt.pitch) / probeDeg;
  const j12 = (tPitch.roll - midTilt.roll) / probeDeg;
  const j22 = (tPitch.pitch - midTilt.pitch) / probeDeg;
  const n1 = Math.hypot(j11, j21);
  const n2 = Math.hypot(j12, j22);
  const det = j11 * j22 - j12 * j21;
  const sinAngle = (n1 > 1e-4 && n2 > 1e-4) ? Math.abs(det) / (n1 * n2) : 0;

  console.log(
    `[HOMING] Probe J=[[${j11.toFixed(2)}, ${j12.toFixed(2)}], [${j21.toFixed(2)}, ${j22.toFixed(2)}]] ` +
    `n1=${n1.toFixed(2)} n2=${n2.toFixed(2)} det=${det.toFixed(2)} sin=${sinAngle.toFixed(2)}`
  );

  // Physical rigid body check: both axes must respond (>= 0.2 deg/deg) and be reasonably independent
  if (n1 >= 0.2 && n2 >= 0.2 && Math.abs(det) >= 0.12 && sinAngle >= 0.3) {
    return { j11, j12, j21, j22, det };
  }
  return null;
}

async function runHomeAndLevel(opts = {}) {
  const recenter = opts.recenter !== false;
  if (!rig.connected || homing.running || tension.running) return;
  stopMotionPreserveHold();
  homing.running = true;
  homing.abort = false;
  homing.stage = recenter ? 'centering' : 'leveling';
  pushState();

  try {
    await ensureAllHeld(true);

    // Step 1: Smoothly return to cube center (0, 0, 240 mm) and square yaw = 0°
    if (recenter) {
      const dist = Math.hypot(
        pilot.pos[0] - CUBE_CENTER[0],
        pilot.pos[1] - CUBE_CENTER[1],
        pilot.pos[2] - CUBE_CENTER[2]
      );
      const yawErr = Math.abs(pilot.rot[2]);
      if (dist > 1 || yawErr > 0.5) {
        const dur = clamp(Math.round(Math.max(dist / 35, yawErr / 15) * 1000), 450, 4000);
        pilot.status = `Homing: moving smoothly to center (0, 0, 240 mm) & yaw 0°...`;
        pushState();
        await movePoseSmooth([...CUBE_CENTER], [pilot.rot[0], pilot.rot[1], 0], dur, () => homing.abort);
      }
    }

    if (homing.abort) {
      homing.stage = 'idle';
      pilot.status = 'Homing cancelled.';
      return;
    }

    // Step 2: Closed-loop Horizon Leveling via phone IMU gravity (with strict monotonicity & rollback!)
    const imuLive = phone.lastSeenMs > 0 && (Date.now() - phone.lastSeenMs) < 4500;
    if (!imuLive) {
      homing.stage = 'done';
      pilot.status = 'Centered at (0, 0, 240 mm), yaw 0°. Connect Phone Cam + IMU for automatic horizon leveling.';
      return;
    }

    homing.stage = 'leveling';
    pilot.status = 'Homing: measuring phone horizon tilt...';
    pushState();
    await sleep(220);
    let tilt = await readAveragedTilt(240);

    let reprobedThisRun = false;
    if (!homing.imuJac && (Math.abs(tilt.roll) >= 0.8 || Math.abs(tilt.pitch) >= 0.8)) {
      homing.imuJac = await probeImuJacobian(tilt);
      reprobedThisRun = true;
      if (!homing.abort) tilt = await readAveragedTilt(240);
    }

    // Closed-loop leveling with HARD divergence rollback — impossible to run away!
    let stoppedUnsafely = false;
    let stallCount = 0;
    let gainScale = 0.8;

    for (let iter = 1; iter <= 18; iter++) {
      if (homing.abort) break;
      const errBefore = Math.hypot(tilt.roll, tilt.pitch);
      if (Math.abs(tilt.roll) < 0.8 && Math.abs(tilt.pitch) < 0.8) break;

      if (!homing.imuJac) {
        if (!reprobedThisRun) {
          homing.imuJac = await probeImuJacobian(tilt);
          reprobedThisRun = true;
          if (!homing.abort) tilt = await readAveragedTilt(240);
        }
        if (!homing.imuJac) {
          stoppedUnsafely = true;
          break;
        }
      }

      const J = homing.imuJac;
      const { dR: rawDR, dP: rawDP } = solveDampedStep(J, tilt.roll, tilt.pitch, 0.15);
      const maxStep = errBefore > 15 ? 8.0 : 4.0;
      const stepMag = Math.hypot(rawDR * gainScale, rawDP * gainScale);
      const scale = stepMag > maxStep ? maxStep / stepMag : 1.0;
      const dR = rawDR * gainScale * scale;
      const dP = rawDP * gainScale * scale;

      if (Math.hypot(dR, dP) < 0.25) break;

      pilot.status = `Leveling (${iter}/18): roll ${tilt.roll.toFixed(1)}°, pitch ${tilt.pitch.toFixed(1)}°...`;
      pushState();

      const curP = pilot.pos.slice();
      const prevR = pilot.rot.slice();
      const durMs = clamp(Math.round(Math.hypot(dR, dP) * 95), 380, 800);
      await movePoseSmooth(curP, [prevR[0] + dR, prevR[1] + dP, prevR[2]], durMs, () => homing.abort);
      if (homing.abort) break;
      await sleep(220);
      const nextTilt = await readAveragedTilt(240);
      const errAfter = Math.hypot(nextTilt.roll, nextTilt.pitch);

      console.log(
        `[HOMING] iter=${iter} cmd=(${dR.toFixed(1)}, ${dP.toFixed(1)}) ` +
        `tilt=(${tilt.roll.toFixed(1)}, ${tilt.pitch.toFixed(1)}) -> (${nextTilt.roll.toFixed(1)}, ${nextTilt.pitch.toFixed(1)}) ` +
        `err ${errBefore.toFixed(1)} -> ${errAfter.toFixed(1)}`
      );

      // HARD MONOTONICITY GUARD: if tilt got worse, UNDO immediately & re-probe once!
      if (errAfter > errBefore + 0.6) {
        pilot.status = `Tilt worsened (${errBefore.toFixed(1)}° -> ${errAfter.toFixed(1)}°) — rolling back safely...`;
        pushState();
        await movePoseSmooth(curP, prevR, durMs, () => homing.abort);
        await sleep(220);
        tilt = await readAveragedTilt(240);
        homing.imuJac = null;
        if (!reprobedThisRun && !homing.abort) {
          homing.imuJac = await probeImuJacobian(tilt);
          reprobedThisRun = true;
          gainScale = 0.65;
          if (!homing.abort) tilt = await readAveragedTilt(240);
          continue;
        }
        stoppedUnsafely = true;
        break;
      }

      // Online gentle Broyden Jacobian refinement as cradle geometry moves toward level
      const cmdNorm2 = dR * dR + dP * dP;
      if (cmdNorm2 >= 2.25) {
        const obsDRoll = nextTilt.roll - tilt.roll;
        const obsDPitch = nextTilt.pitch - tilt.pitch;
        const predDRoll = J.j11 * dR + J.j12 * dP;
        const predDPitch = J.j21 * dR + J.j22 * dP;
        const alpha = 0.3;
        const nj11 = J.j11 + alpha * ((obsDRoll - predDRoll) * dR) / cmdNorm2;
        const nj12 = J.j12 + alpha * ((obsDRoll - predDRoll) * dP) / cmdNorm2;
        const nj21 = J.j21 + alpha * ((obsDPitch - predDPitch) * dR) / cmdNorm2;
        const nj22 = J.j22 + alpha * ((obsDPitch - predDPitch) * dP) / cmdNorm2;
        const ndet = nj11 * nj22 - nj12 * nj21;
        if (Math.abs(ndet) >= 0.12) {
          homing.imuJac = { j11: nj11, j12: nj12, j21: nj21, j22: nj22, det: ndet };
        }
      }

      if (errBefore - errAfter < 0.25) {
        stallCount++;
        gainScale = Math.max(0.45, gainScale * 0.75);
        tilt = nextTilt;
        if (stallCount >= 3) break;
      } else {
        stallCount = 0;
        tilt = nextTilt;
      }
    }

    // Optional compass-assisted yaw alignment if user previously saved a parallel robot heading
    if (!homing.abort && !stoppedUnsafely && pilot.homeAlphaDeg !== null) {
      const yawDiff = wrapDeg180(pilot.homeAlphaDeg - tilt.yaw);
      if (Math.abs(yawDiff) > 2.5 && Math.abs(yawDiff) < 35) {
        pilot.status = `Aligning yaw (${yawDiff.toFixed(1)}° toward saved parallel axis)...`;
        pushState();
        const corr = clamp(yawDiff * 0.7, -12, 12);
        await movePoseSmooth(pilot.pos.slice(), [pilot.rot[0], pilot.rot[1], pilot.rot[2] + corr], 550, () => homing.abort);
        await sleep(200);
        tilt = await readAveragedTilt(200);
      }
    }

    const levelNow = Math.abs(tilt.roll) < 2.0 && Math.abs(tilt.pitch) < 2.0;

    // Only zero virtual roll/pitch when the cradle actually reached level!
    if (!homing.abort && levelNow) {
      if (recenter) pilot.pos = [...CUBE_CENTER];
      pilot.rot = [0, 0, 0];
    } else if (!homing.abort && recenter) {
      pilot.pos = [...CUBE_CENTER];
    }

    homing.stage = levelNow ? 'done' : 'error';
    if (homing.abort) {
      pilot.status = 'Homing cancelled.';
    } else if (levelNow) {
      pilot.status = `Homed & levelled! Horizon: roll ${tilt.roll.toFixed(1)}°, pitch ${tilt.pitch.toFixed(1)}° at center (0, 0, 240 mm).`;
    } else {
      homing.imuJac = null;
      pilot.status = `Stopped safely (not level: roll ${tilt.roll.toFixed(1)}°, pitch ${tilt.pitch.toFixed(1)}°) — check cable slack or M3/M4 tension.`;
    }
  } catch (err) {
    homing.stage = 'error';
    pilot.status = `Homing error: ${err.message}`;
  } finally {
    homing.running = false;
    sendBoardSpeeds({});
    try { await ensureAllHeld(true); } catch {}
    pushState();
  }
}

// ---------------------------------------------------------------------------
// Cloudflare HTTPS Tunnel + HTTP Server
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
      if (total > maxBytes) { reject(new Error('Frame too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function pushMjpegFrame(jpegBuf) {
  const header = Buffer.from(`--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpegBuf.length}\r\n\r\n`);
  const tail = Buffer.from('\r\n');
  for (const res of mjpegClients) {
    try { res.write(header); res.write(jpegBuf); res.write(tail); } catch { mjpegClients.delete(res); }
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

  if (p === '/api/diag' && req.method === 'GET') {
    const out = {};
    await Promise.all(rig.boards.map(async (b) => {
      try {
        out[b.port] = await b.client.command('STATUS', (l) => l.startsWith('STATUS '), 1500);
      } catch (e) {
        out[b.port] = `ERR: ${e.message}`;
      }
    }));
    return sendJson(res, out);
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
    const cutoff = now - 10000;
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
    broadcast('imu', { latest: phone.latest, rateHz: phone.sampleRateHz, horizon: getLiveHorizonDeg() });
    return sendJson(res, { ok: true, pos: pilot.pos, connected: rig.connected, rtcReq: rtc.requestNonce });
  }

  if (p === '/api/rtc/request' && req.method === 'POST') {
    rtc.requestNonce++;
    return sendJson(res, { ok: true, rtcReq: rtc.requestNonce, offerId: rtc.offerId, offer: rtc.offer });
  }

  if (p === '/api/rtc/offer' && req.method === 'POST') {
    const body = await readBody(req);
    rtc.offerId = Number(body.offerId) || (rtc.offerId + 1);
    rtc.offer = body.sdp || null;
    rtc.answer = null;
    rtc.phoneCandidates = [];
    rtc.pcCandidates = [];
    broadcast('rtc_offer', { offerId: rtc.offerId, sdp: rtc.offer });
    return sendJson(res, { ok: true, offerId: rtc.offerId });
  }

  if (p === '/api/rtc/answer' && req.method === 'POST') {
    const body = await readBody(req);
    if (Number(body.offerId) === rtc.offerId) {
      rtc.answer = body.sdp || null;
    }
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rtc/ice' && req.method === 'POST') {
    const body = await readBody(req);
    if (Number(body.offerId) === rtc.offerId && body.candidate) {
      if (body.role === 'phone') {
        rtc.phoneCandidates.push(body.candidate);
        broadcast('rtc_ice', { offerId: rtc.offerId, candidate: body.candidate });
      } else {
        rtc.pcCandidates.push(body.candidate);
      }
    }
    return sendJson(res, { ok: true });
  }

  if (p === '/api/rtc/poll' && req.method === 'GET') {
    const offerId = Number(url.searchParams.get('offerId') || 0);
    const after = Number(url.searchParams.get('after') || 0);
    if (offerId !== rtc.offerId) {
      return sendJson(res, { answer: null, candidates: [], nextIdx: 0, rtcReq: rtc.requestNonce });
    }
    return sendJson(res, {
      answer: rtc.answer,
      candidates: rtc.pcCandidates.slice(after),
      nextIdx: rtc.pcCandidates.length,
      rtcReq: rtc.requestNonce,
    });
  }

  if (p === '/api/rtc/stats' && req.method === 'POST') {
    const body = await readBody(req);
    const wasConn = phone.rtcConnected;
    phone.rtcConnected = Boolean(body.connected);
    phone.rtcFps = Math.max(0, Math.round(Number(body.fps) || 0));
    if (phone.rtcConnected) {
      phone.lastCamMs = Date.now();
      phone.camOnline = true;
      phone.connected = true;
    }
    if (wasConn !== phone.rtcConnected) pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/cam' && req.method === 'POST') {
    try {
      const seq = Number(req.headers['x-seq'] || 0);
      const buf = await readRawBuffer(req, 512 * 1024);
      if (buf.length > 200) {
        if (seq > 0 && seq <= phone.lastCamSeq && (phone.lastCamSeq - seq) < 1000) {
          return sendJson(res, { ok: true, dropped: true, fps: phone.camFps });
        }
        if (seq > 0) phone.lastCamSeq = seq;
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
      return sendJson(res, { ok: true, fps: phone.camFps, rtcReq: rtc.requestNonce });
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

  if (p === '/api/drive' && req.method === 'POST') {
    const body = await readBody(req);
    if (!tension.running && !homing.running) {
      pilot.input = [
        clamp(Number(body.vx) || 0, -1, 1),
        clamp(Number(body.vy) || 0, -1, 1),
        clamp(Number(body.vz) || 0, -1, 1),
        clamp(Number(body.vroll) || 0, -1, 1),
        clamp(Number(body.vpitch) || 0, -1, 1),
        clamp(Number(body.vyaw) || 0, -1, 1),
      ];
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

  if (p === '/api/home-level' && req.method === 'POST') {
    const body = await readBody(req);
    runHomeAndLevel({ recenter: body.recenter !== false }).catch(() => {});
    return sendJson(res, { ok: true });
  }

  if (p === '/api/zero' && req.method === 'POST') {
    stopMotionPreserveHold();
    pilot.pos = [...CUBE_CENTER];
    pilot.rot = [0, 0, 0];
    if (phone.lastSeenMs > 0 && (Date.now() - phone.lastSeenMs) < 4500) {
      pilot.homeAlphaDeg = Number((phone.latest.alpha || 0).toFixed(1));
    }
    pilot.status = `Set Home (0, 0, 240 mm) & parallel yaw reference${pilot.homeAlphaDeg !== null ? ` (${pilot.homeAlphaDeg}°)` : ''}.`;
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
    homing.abort = true;
    homing.running = false;
    stopMotionPreserveHold();
    if (body.release) {
      for (const b of rig.boards) {
        b.client.cancelWaiters('estop');
        b.client.send('STOP');
      }
      for (const m of Object.values(rig.motors)) m.held = false;
      pilot.status = 'E-STOP RELEASED: all 8 motors FREE.';
    } else {
      for (const b of rig.boards) {
        b.client.cancelWaiters('freeze');
        b.client.send('SET 0 0');
      }
      pilot.status = 'FROZEN IN AIR: motion halted, all 8 motors holding.';
    }
    pushState();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/tension/auto' && req.method === 'POST') {
    runAutoTensionAll();
    return sendJson(res, { ok: true });
  }

  if (p === '/api/tension/one' && req.method === 'POST') {
    const body = await readBody(req);
    const id = Number(body.motorId);
    if (!rig.connected || tension.running || homing.running) return sendJson(res, { error: 'Busy or offline' }, 409);
    tension.running = true;
    tension.abort = false;
    ensureAllHeld(true)
      .then(() => autoTensionMotor(id))
      .then((r) => { pilot.status = `M${id} tension: ${r.toUpperCase()} (all motors HELD).`; })
      .catch((e) => { pilot.status = `M${id} error: ${e.message}`; })
      .finally(async () => {
        await restoreNormalCurrent();
        tension.running = false;
        tension.activeMotor = null;
        pushState();
      });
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

  if (p === '/api/motor/swap' && req.method === 'POST') {
    const body = await readBody(req);
    const a = rig.motors[Number(body.m1)];
    const b = rig.motors[Number(body.m2)];
    if (a && b) {
      [a.corner, b.corner] = [b.corner, a.corner];
      [a.hook, b.hook] = [b.hook, a.hook];
      [a.lug, b.lug] = [b.lug, a.lug];
      if (a.cfg) a.cfg.corner = a.corner;
      if (b.cfg) b.cfg.corner = b.corner;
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
  const camOnline = (phone.lastCamMs > 0 && (now - phone.lastCamMs) < 4500) || phone.rtcConnected;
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
  console.log(`CDPR 3D Pilot Game (Exact 8-Hook Edition) running at http://127.0.0.1:${PORT}/`);
  startCloudflareTunnel();
});
