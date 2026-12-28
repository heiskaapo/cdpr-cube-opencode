'use strict';

// CDPR Algorithmic Remote Operation, Arbitrary-Angle Auto-Level & Active Tension Server (:8796)
// Pure code-based closed-loop control (zero LLM calls):
//   - Arrow keys: XY translation (Box or Cradle-Yaw frame) + R/F or PgUp/PgDn: Z
//   - A/W/D (+ S/Q/E): 3D rotations (Yaw / Pitch / Roll)
//   - Code-based arbitrary-angle PD leveling using live 3D gravity vector + nonlinear IK
//   - Active algorithmic StallGuard4 tensioning using exact pose-dependent 2D null-space projection

const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { RigProxy, sleep } = require('../live_agent/rig_proxy');
const { loadKinematicsConfig, inverseKinematics, forwardKinematics } = require('../cdpr_kinematics');
const { MOTOR_SPECS } = require('../decision_leveler/decision_client');
const {
  clamp,
  wrapDeg,
  tensionPctToTargetSg,
  sgToTensionPct,
  extractImuAttitude,
  computeLevelStepDeg,
  computeActiveTensionTrimMm,
  computeTeleopStepMovesMm,
} = require('./teleop_control');
const {
  createInitialPairState,
  runPairTensionSequence,
} = require('./pair_tensioner');

const PORT = Number(process.env.CDPR_TELEOP_PORT || 8796);
const HOST = '127.0.0.1';
const HUB_URL = (process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789').replace(/\/+$/, '');
const ROOT = __dirname;
const VENDOR_DIR = path.resolve(ROOT, '..', '..', 'cdpr_sim', 'vendor');
const BOARDS_CONFIG_PATH = path.resolve(ROOT, '..', 'boards.json');
const PHONE_HUB_SCRIPT = path.resolve(ROOT, '..', 'phone_hub.js');
const FALLBACK_FRAME_PATH = path.resolve(ROOT, '..', 'homing_frame.jpg');
const KIN_CFG = loadKinematicsConfig();

const START_LIVE = process.argv.includes('--live');
const NO_AUTO_HUB = process.argv.includes('--no-hub');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
};

function getLiveWlanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254.')) continue;
      const score = /wi-?fi|wlan|wireless/i.test(name) ? 2 : (/192\.168\.|10\./.test(a.address) ? 1 : 0);
      candidates.push({ ip: a.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip || '127.0.0.1';
}

let rig = new RigProxy({ sim: !START_LIVE });
let connectInFlight = null;
let hubProc = null;
let manualWatchdog = null;
let manualActive = false;
let controlLoopRunning = false;
let loopAbort = null;
let pairAbort = null;
let pairUserStopRequested = false;
let lastLiveImuMs = 0;
let levelSettledTicks = 0;
let equalizeTicksRemaining = 0;
const LIVE_IMU_GRACE_MS = 5000;
const TELEOP_WATCHDOG_MS = 420;
const sseClients = new Set();

const config = {
  xySpeedMmS: 26,          // Linear XY/Z speed (mm/s)
  rotSpeedDegS: 22,        // Rotation speed for A/W/D/S/Q/E (deg/s)
  feedMmS: 32,             // Cable feed speed (mm/s)
  tickMs: 110,             // Control loop tick period (ms)
  adAxis: 'yaw',           // 'yaw' (A/D=Yaw, W/S=Pitch, Q/E=Roll) | 'roll' (A/D=Roll, W/S=Pitch, Q/E=Yaw)
  xyFrame: 'box',          // 'box' (world frame) | 'cradle' (yaw-aligned heading)
  useImuYaw: false,        // Fuse relative phone IMU alpha into yaw estimate
  autoLevelMode: 'off',    // 'off' | 'once' | 'continuous'
  levelKp: 0.55,
  levelMaxStepDeg: 4.5,
  levelDeadbandDeg: 0.7,
  activeTensionOn: false,  // Off by default so tensioning never runs independently
  continuousSenseOn: false, // Off by default so the robot never wiggles/moves independently!
  senseSteps: 10,          // Exact hardware microsteps (±0.39mm @ 1/8) if user enables Live Sense
  senseRateHz: 600,
  sensePulseMm: 0.39,
  senseFeedMmS: 38,
  senseIntervalMs: 10,
  psuVolts: 15,
  hookOffsetMm: 0.0,       // Cable length at hook contact (0.0 mm = exact zero at hook)
  targetTensionPct: 50,
  tensionGain: 0.048,
  tensionDeadbandPct: 8,
  nullSpaceBlend: 0.65,
  centerPosMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
};

const teleopInput = {
  vx: 0, vy: 0, vz: 0,
  vRoll: 0, vPitch: 0, vYaw: 0,
  keys: [],
  lastAt: 0,
};

const state = {
  mode: START_LIVE ? 'LIVE' : 'SIM',
  rigConnected: false,
  rigError: null,
  uniformSettingsOk: false,
  uniformSummary: 'Not connected',
  loopState: 'IDLE', // IDLE | TELEOP | LEVELING | EQUALIZING | STOPPED
  poseMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
  kinRotDeg: [0, 0, 0], // [kinRoll, kinPitch, yaw]
  yawZeroImuAlpha: null,
  simState: { pos: [0, 0, 132.5], roll: -12.5, pitch: 8.8, yaw: 18.0 },
  phone: {
    hubOnline: false,
    imuOnline: false,
    camOnline: false,
    camFps: 0,
    sampleRateHz: 0,
    wlanUrl: `http://${getLiveWlanIp()}:8789/phone`,
    tunnelUrl: null,
    imuSource: 'sim',
    camSource: 'none',
    imu: { roll: -12.5, pitch: 8.8, yaw: 18.0, gx: -2.12, gy: 1.48, gz: 9.46, rx: 0, ry: 0, rz: 0 },
  },
  attitude: {
    imuRollDeg: -12.5,
    imuPitchDeg: 8.8,
    kinRollDeg: 12.5,
    kinPitchDeg: 8.8,
    yawDeg: 0,
    tiltMagDeg: 15.29,
    isLevel: false,
    inverted: false,
  },
  motors: MOTOR_SPECS.map((m) => ({
    ...m,
    board: Math.ceil(m.id / 2),
    port: '',
    ch: ((m.id - 1) % 2) + 1,
    uart: 'OFF',
    version: null,
    mres: 8,
    reelDir: 1,
    intpol: true,
    irun: 16,
    ihold: 16,
    csActual: null,
    stealth: true,
    spread: false,
    held: false,
    standstill: true,
    running: false,
    fwRate: 0,
    lastHz: 0,
    tstep: null,
    ms1: null,
    ms2: null,
    enn: null,
    sgResult: null,
    sgMin: null,
    sgMax: null,
    sgSlack: null,         // Per-motor learned/calibrated 15V free-spin (0% slack) SG_RESULT
    sgUpdatedAt: null,
    tensionPct: null,
    wrenchTensionN: null,
    cableMm: null,
    zeroed: false,         // True once user pressed Enter at this motor's hook
    hookZeroOdoMm: null,   // Rig odometerMm snapshot at the exact instant of hook contact
    rolledOutMm: null,     // Exact booked cable rolled out from hook (mm) = hookOffset + (hookZeroOdo - odo)
    odometerMm: 0,
    grossTravelMm: 0,
    lastMm: 0,
    lastTrimMm: 0,
    manualDir: 0,
    otpw: false, ot: false, s2ga: false, s2gb: false, ola: false, olb: false,
  })),
  bookkeeping: {
    zeroedCount: 0,
    allZeroed: false,
    fkPosMm: null,         // Exact 3D position [X, Y, Z] solved from the 8 booked cable lengths!
    fkRotDeg: null,        // Exact 3D orientation [kinRoll, kinPitch, yaw] from 8 booked lengths!
    fkRmsErrorMm: null,    // Forward-kinematics residual RMS error (mm)
    hookOffsetMm: 0.0,
    updatedAt: null,
  },
  tmcStream: {
    scans: 0,
    lastScanAt: null,
    scanMs: null,
  },
  tensionSummary: {
    targetPct: 50,
    targetSg: 130,
    avgPct: null,
    minPct: null,
    maxPct: null,
    spreadPct: null,
    probedCount: 0,
    balanced: false,
    lastNullSpaceNorm: 0,
  },
  teleop: {
    active: false,
    vx: 0, vy: 0, vz: 0,
    vRoll: 0, vPitch: 0, vYaw: 0,
    keys: [],
    tickCount: 0,
    lastTickMs: 0,
  },
  manualFeedMmS: 18,
  pairCal: createInitialPairState(),
  logs: [],
  config,
};

function broadcast(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(frame); } catch { sseClients.delete(res); }
  }
}

function emitState() {
  broadcast('state', state);
}

function addLog(level, msg) {
  const entry = { at: new Date().toISOString(), level, msg };
  state.logs.push(entry);
  if (state.logs.length > 220) state.logs.shift();
  broadcast('log', entry);
}

function gravityFromRollPitch(rollDeg, pitchDeg) {
  const r = rollDeg * Math.PI / 180;
  const p = pitchDeg * Math.PI / 180;
  const g = 9.81;
  return {
    gx: Number((g * Math.sin(r)).toFixed(3)),
    gy: Number((g * Math.sin(p) * Math.cos(r)).toFixed(3)),
    gz: Number((g * Math.cos(p) * Math.cos(r)).toFixed(3)),
  };
}

function refreshAttitudeFromImu() {
  const att = extractImuAttitude(state.phone.imu);
  let yawDeg = state.kinRotDeg[2];
  if (config.useImuYaw && state.phone.imuOnline && Number.isFinite(Number(state.phone.imu.yaw))) {
    if (state.yawZeroImuAlpha == null) state.yawZeroImuAlpha = Number(state.phone.imu.yaw);
    yawDeg = Number(wrapDeg(Number(state.phone.imu.yaw) - state.yawZeroImuAlpha).toFixed(1));
  }
  state.kinRotDeg = [att.kinRollDeg, att.kinPitchDeg, yawDeg];
  state.attitude = {
    imuRollDeg: att.imuRollDeg,
    imuPitchDeg: att.imuPitchDeg,
    kinRollDeg: att.kinRollDeg,
    kinPitchDeg: att.kinPitchDeg,
    yawDeg: Number(yawDeg.toFixed(1)),
    tiltMagDeg: att.tiltMagDeg,
    isLevel: att.tiltMagDeg <= config.levelDeadbandDeg,
    inverted: att.inverted,
  };
  return state.attitude;
}

function syncMotorDriversFromRig(sgOverride = null, lastTrimByMotorId = null) {
  if (state.rigConnected) {
    const rSt = rig.status();
    if (Array.isArray(rSt?.motors)) {
      for (const rm of rSt.motors) {
        const m = state.motors.find((x) => x.id === Number(rm.id));
        if (!m) continue;
        m.board = rm.board;
        m.port = rm.port;
        m.ch = rm.ch ?? m.ch;
        m.uart = rm.uart;
        m.version = rm.version ?? m.version;
        m.mres = rm.mres;
        m.reelDir = Number(rm.reelDir) === -1 ? -1 : 1;
        m.intpol = rm.intpol !== false;
        m.irun = rm.irun ?? 16;
        m.ihold = rm.ihold ?? 16;
        m.csActual = rm.csActual ?? m.csActual;
        m.stealth = rm.stealth !== false;
        m.spread = Boolean(rm.spread);
        m.held = Boolean(rm.held);
        m.standstill = rm.standstill !== undefined ? Boolean(rm.standstill) : m.standstill;
        m.running = Boolean(rm.running);
        m.fwRate = Number(rm.fwRate || 0);
        m.lastHz = Number(rm.lastHz || 0);
        m.tstep = rm.tstep ?? m.tstep;
        m.ms1 = rm.ms1 ?? m.ms1;
        m.ms2 = rm.ms2 ?? m.ms2;
        m.enn = rm.enn ?? m.enn;
        m.cableMm = rm.cableMm ?? m.cableMm;
        m.odometerMm = Number(rSt.odometerMm?.[m.corner] ?? m.odometerMm ?? 0);
        m.grossTravelMm = Number(rSt.grossTravelMm?.[m.corner] ?? m.grossTravelMm ?? 0);
        m.wrenchTensionN = rSt.tensionsN?.byPulley?.[m.corner] != null
          ? Number(Number(rSt.tensionsN.byPulley[m.corner]).toFixed(2))
          : m.wrenchTensionN;
        m.otpw = Boolean(rm.otpw);
        m.ot = Boolean(rm.ot);
        m.s2ga = Boolean(rm.s2ga);
        m.s2gb = Boolean(rm.s2gb);
        m.ola = Boolean(rm.ola);
        m.olb = Boolean(rm.olb);
        if (rm.sgMin != null) m.sgMin = Math.round(Number(rm.sgMin));
        if (rm.sgMax != null) m.sgMax = Math.round(Number(rm.sgMax));
        if (rm.sgUpdatedAt != null) m.sgUpdatedAt = rm.sgUpdatedAt;
        if (rm.sgResult != null && Number(rm.sgResult) > 0) {
          const sgVal = Math.round(Number(rm.sgResult));
          m.sgResult = sgVal;
          // Auto-learn each motor's 15V free-spin slack ceiling (never below current moving SG)
          if (m.sgSlack == null || sgVal > m.sgSlack) {
            m.sgSlack = Math.max(sgVal, m.sgMax || sgVal);
          }
          m.tensionPct = sgToTensionPct(m.sgResult, m.sgSlack);
        }
      }
    }
  }
  if (sgOverride && typeof sgOverride === 'object') {
    for (const m of state.motors) {
      const v = sgOverride[m.id] ?? sgOverride[String(m.id)];
      if (v != null && Number.isFinite(Number(v)) && Number(v) > 0) {
        const sgVal = Math.round(Number(v));
        m.sgResult = sgVal;
        if (m.sgSlack == null || sgVal > m.sgSlack) m.sgSlack = sgVal;
        m.tensionPct = sgToTensionPct(m.sgResult, m.sgSlack);
      }
    }
  }
  if (lastTrimByMotorId) {
    for (const m of state.motors) {
      m.lastTrimMm = Number(lastTrimByMotorId[m.id] || 0);
    }
  }

  const allOk = state.rigConnected && state.motors.every(
    (m) => m.uart === 'UART_OK' && m.mres === 8 && m.irun === 16 && m.ihold === 16 && m.stealth !== false
  );
  state.uniformSettingsOk = allOk;
  state.uniformSummary = allOk
    ? 'All 8/8 identical: UART_OK · 1/8 · intpol=1 · StealthChop2 · IRUN=16 · IHOLD=16 · sgThresh=80'
    : (state.rigConnected ? 'Driver mismatch detected — inspect motor cards' : 'Disconnected');

  // Update exact cable roll-out bookkeeping for every zeroed motor and solve 6-DOF FK when 8/8 zeroed!
  updateCableBookkeepingAndFk();

  const targetPct = Math.round(config.targetTensionPct);
  const targetSg = tensionPctToTargetSg(targetPct);
  const vals = state.motors.map((m) => m.tensionPct).filter((v) => v != null);
  const avgPct = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  const minPct = vals.length ? Math.min(...vals) : null;
  const maxPct = vals.length ? Math.max(...vals) : null;
  const spreadPct = vals.length ? (maxPct - minPct) : null;
  state.tensionSummary = {
    ...state.tensionSummary,
    targetPct,
    targetSg,
    avgPct,
    minPct,
    maxPct,
    spreadPct,
    probedCount: vals.length,
    balanced: vals.length >= 6 && spreadPct <= 18 && Math.abs(avgPct - targetPct) <= 12,
  };
  return state.tensionSummary;
}

async function ensurePhoneHubRunning() {
  try {
    const r = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(500) });
    if (r.ok) return true;
  } catch {}
  if (NO_AUTO_HUB || !fs.existsSync(PHONE_HUB_SCRIPT)) return false;
  try {
    hubProc = spawn(process.execPath, [PHONE_HUB_SCRIPT, '--no-tunnel'], {
      cwd: path.dirname(PHONE_HUB_SCRIPT),
      windowsHide: true,
      stdio: 'ignore',
    });
    hubProc.on('exit', () => { hubProc = null; });
    for (let i = 0; i < 12; i++) {
      await sleep(250);
      try {
        const r = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(400) });
        if (r.ok) return true;
      } catch {}
    }
  } catch {}
  return false;
}

async function pollPhoneHub() {
  let hubData = null;
  try {
    const r = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(900) });
    if (r.ok) hubData = await r.json();
  } catch {}
  state.phone.wlanUrl = `http://${getLiveWlanIp()}:8789/phone`;

  if (hubData) {
    state.phone.hubOnline = true;
    state.phone.camOnline = Boolean(hubData.camOnline);
    state.phone.camFps = Number(hubData.camFps || 0);
    state.phone.sampleRateHz = Number(hubData.sampleRateHz || 0);
    state.phone.tunnelUrl = hubData.tunnelUrl || null;
    if (hubData.online && hubData.latest) {
      const l = hubData.latest;
      lastLiveImuMs = Date.now();
      state.phone.imuOnline = true;
      state.phone.imuSource = 'phone';
      state.phone.imu = {
        roll: Number((Number(l.roll) || 0).toFixed(2)),
        pitch: Number((Number(l.pitch) || 0).toFixed(2)),
        yaw: Number((Number(l.alpha) || 0).toFixed(1)),
        gx: Number((Number(l.gx) || 0).toFixed(3)),
        gy: Number((Number(l.gy) || 0).toFixed(3)),
        gz: Number((Number(l.gz) || 9.81).toFixed(3)),
        rx: Number((Number(l.rx) || 0).toFixed(2)),
        ry: Number((Number(l.ry) || 0).toFixed(2)),
        rz: Number((Number(l.rz) || 0).toFixed(2)),
      };
    } else if (state.mode === 'LIVE' && lastLiveImuMs > 0) {
      state.phone.imuOnline = (Date.now() - lastLiveImuMs) < LIVE_IMU_GRACE_MS;
      state.phone.imuSource = 'phone';
    } else {
      state.phone.imuOnline = false;
      const g = gravityFromRollPitch(state.simState.roll, state.simState.pitch);
      state.phone.imuSource = 'sim';
      state.phone.imu = { roll: state.simState.roll, pitch: state.simState.pitch, yaw: state.simState.yaw, ...g, rx: 0, ry: 0, rz: 0 };
    }
    state.phone.camSource = hubData.camOnline ? 'phone' : (fs.existsSync(FALLBACK_FRAME_PATH) ? 'sim-fallback' : 'none');
  } else if (!(state.mode === 'LIVE' && lastLiveImuMs > 0 && (Date.now() - lastLiveImuMs) < LIVE_IMU_GRACE_MS)) {
    state.phone.hubOnline = false;
    state.phone.imuOnline = false;
    state.phone.camOnline = false;
    if (state.mode !== 'LIVE' || lastLiveImuMs === 0) {
      const g = gravityFromRollPitch(state.simState.roll, state.simState.pitch);
      state.phone.imuSource = 'sim';
      state.phone.imu = { roll: state.simState.roll, pitch: state.simState.pitch, yaw: state.simState.yaw, ...g, rx: 0, ry: 0, rz: 0 };
    }
  }
  refreshAttitudeFromImu();
  return state.phone;
}

async function connectRig(simMode) {
  if (connectInFlight) return connectInFlight;
  connectInFlight = (async () => {
    try { await rig.close(); } catch {}
    rig = new RigProxy({ sim: simMode });
    state.mode = simMode ? 'SIM' : 'LIVE';
    state.rigConnected = false;
    state.rigError = null;
    emitState();

    try {
      await rig.connect();
      state.rigConnected = true;
      await rig.freshStatus().catch(() => {});
      syncMotorDriversFromRig();
      addLog('ok', `Rig connected (${state.mode}): ${state.uniformSummary}`);
    } catch (err) {
      state.rigConnected = false;
      state.rigError = err.message;
      addLog('error', `Rig connect failed (${state.mode}): ${err.message}`);
      throw err;
    } finally {
      emitState();
    }
  })();
  try { return await connectInFlight; } finally { connectInFlight = null; }
}

function markMotorZeroAtHook(motorId) {
  const m = state.motors.find((x) => x.id === Number(motorId));
  if (!m) return null;
  m.zeroed = true;
  m.hookZeroOdoMm = Number(m.odometerMm || 0);
  m.rolledOutMm = Number((config.hookOffsetMm || 0).toFixed(2));
  updateCableBookkeepingAndFk();
  return m;
}

function updateCableBookkeepingAndFk() {
  let zCount = 0;
  const lengthsByPulley = {};
  for (const m of state.motors) {
    if (m.zeroed && m.hookZeroOdoMm != null) {
      zCount += 1;
      // Paying cable OUT decreases odometerMm => increases rolledOutMm!
      const len = Math.max(0, (Number(config.hookOffsetMm) || 0) + (m.hookZeroOdoMm - Number(m.odometerMm || 0)));
      m.rolledOutMm = Number(len.toFixed(2));
      m.cableMm = m.rolledOutMm;
      lengthsByPulley[m.corner] = m.rolledOutMm;
    } else {
      m.rolledOutMm = null;
    }
  }
  state.bookkeeping.zeroedCount = zCount;
  state.bookkeeping.allZeroed = zCount === 8;
  state.bookkeeping.hookOffsetMm = Number(config.hookOffsetMm || 0);

  if (zCount === 8) {
    try {
      const seed = { pos: state.poseMm.slice(), rot: state.kinRotDeg.slice() };
      const fk = forwardKinematics(lengthsByPulley, KIN_CFG, seed, 35);
      if (fk && Array.isArray(fk.pos) && fk.pos.every(Number.isFinite)) {
        state.bookkeeping.fkPosMm = fk.pos.map((v) => Number(v.toFixed(2)));
        state.bookkeeping.fkRotDeg = fk.rot.map((v) => Number(v.toFixed(2)));
        state.bookkeeping.fkRmsErrorMm = Number(fk.rmsErrorMm.toFixed(2));
        state.bookkeeping.updatedAt = new Date().toISOString();
        // Drive the live 3D simulation pose directly from the exact 8-cable FK!
        state.poseMm = state.bookkeeping.fkPosMm.slice();
      }
    } catch {}
  } else {
    state.bookkeeping.fkPosMm = null;
    state.bookkeeping.fkRotDeg = null;
    state.bookkeeping.fkRmsErrorMm = null;
  }
}

async function moveToBookedCenter(signal = null) {
  if (!state.bookkeeping.allZeroed) {
    throw new Error(`Only ${state.bookkeeping.zeroedCount}/8 cables are zeroed — zero all 4 pairs first.`);
  }
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  await rig.holdAll(true);
  const homePos = (KIN_CFG.homePos || [0, 0, 132.5]).slice();
  const ikHome = inverseKinematics({ pos: homePos, rot: [0, 0, 0] }, KIN_CFG);

  // Build exact cable deltas from booked rolledOutMm -> target center IK lengths
  const totalMoves = [];
  for (const m of state.motors) {
    const tgtLen = ikHome[m.corner].lengthMm;
    const curLen = m.rolledOutMm;
    // Positive mmSigned = reel IN (shorten cable)
    const reelInMm = curLen - tgtLen;
    totalMoves.push({ motorId: m.id, mmSigned: Number(reelInMm.toFixed(2)) });
  }
  const maxAbs = Math.max(...totalMoves.map((mv) => Math.abs(mv.mmSigned)));
  const chunks = Math.max(1, Math.ceil(maxAbs / 10));
  addLog('info', `Moving cradle from booked lengths to exact center [${homePos.join(', ')}] mm (max Δ=${maxAbs.toFixed(1)} mm)...`);
  for (let c = 0; c < chunks; c++) {
    if (signal?.aborted) break;
    const stepMoves = totalMoves.map((mv) => ({
      motorId: mv.motorId,
      mmSigned: Number((mv.mmSigned / chunks).toFixed(3)),
    }));
    await rig.reelCables({ moves: stepMoves, feedMmS: 26, sampleSg: true }, { signal });
    await rig.freshStatus().catch(() => {});
    syncMotorDriversFromRig();
    emitState();
  }
  // Sync calibrated digital twin into rig worker too!
  const lengthsByPulley = Object.fromEntries(state.motors.map((m) => [m.corner, m.rolledOutMm]));
  await rig.applyCalibratedLengths(lengthsByPulley, { markHomed: true }).catch(() => {});
  addLog('ok', `At booked center! FK pos=[${(state.bookkeeping.fkPosMm || homePos).join(', ')}] mm (RMS=${state.bookkeeping.fkRmsErrorMm ?? '—'} mm).`);
  emitState();
}

async function probeAllTensions(signal = null, { quiet = false } = {}) {
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  const steps = clamp(Math.round(Number(config.senseSteps) || 12), 6, 40);
  const rateHz = clamp(Number(config.senseRateHz) || 600, 200, 2000);
  const res = await rig.microWiggleSense({ steps, rateHz });
  syncMotorDriversFromRig(res?.sgByMotor);
  const sum = state.tensionSummary;
  if (!quiet) {
    addLog('info', `Zero-drift hardware probe (8/8, ±${steps} steps / ±${(steps / 25.465).toFixed(2)}mm @ 15V): avg=${sum.avgPct ?? '—'}% (spread=${sum.spreadPct ?? '—'}%)`);
  }
  emitState();
  return sum;
}

function hasActiveTeleopInput() {
  if ((Date.now() - teleopInput.lastAt) > TELEOP_WATCHDOG_MS) {
    teleopInput.vx = 0; teleopInput.vy = 0; teleopInput.vz = 0;
    teleopInput.vRoll = 0; teleopInput.vPitch = 0; teleopInput.vYaw = 0;
    teleopInput.keys = [];
    return false;
  }
  return (
    Math.abs(teleopInput.vx) > 0.01 ||
    Math.abs(teleopInput.vy) > 0.01 ||
    Math.abs(teleopInput.vz) > 0.01 ||
    Math.abs(teleopInput.vRoll) > 0.01 ||
    Math.abs(teleopInput.vPitch) > 0.01 ||
    Math.abs(teleopInput.vYaw) > 0.01
  );
}

function shouldControlLoopWork() {
  if (manualActive || state.pairCal.running) return false;
  if (hasActiveTeleopInput()) return true;
  if (config.autoLevelMode === 'continuous' || config.autoLevelMode === 'once') return true;
  if (equalizeTicksRemaining > 0) return true;
  return false;
}

function ensureControlLoop() {
  if (controlLoopRunning) return;
  if (!shouldControlLoopWork()) return;
  runControlLoop().catch((err) => {
    addLog('error', `Control loop error: ${err.message}`);
    state.loopState = 'IDLE';
    emitState();
  });
}

async function runControlLoop() {
  if (controlLoopRunning) return;
  controlLoopRunning = true;
  loopAbort = new AbortController();
  const signal = loopAbort.signal;

  try {
    if (!state.rigConnected) await connectRig(state.mode === 'SIM');
    await rig.holdAll(true);

    while (!signal.aborted && shouldControlLoopWork()) {
      const t0 = Date.now();
      await pollPhoneHub();

      const teleopOn = hasActiveTeleopInput();
      const dtSec = clamp(config.tickMs / 1000, 0.05, 0.25);

      let dx = teleopOn ? teleopInput.vx * config.xySpeedMmS * dtSec : 0;
      let dy = teleopOn ? teleopInput.vy * config.xySpeedMmS * dtSec : 0;
      let dz = teleopOn ? teleopInput.vz * config.xySpeedMmS * dtSec : 0;

      // User manual rotation commands (in kinematics frame: kinRoll = -imuRoll, kinPitch = +imuPitch, yaw = +yaw)
      const userRotRoll = teleopOn ? teleopInput.vRoll * config.rotSpeedDegS * dtSec : 0;
      const userRotPitch = teleopOn ? teleopInput.vPitch * config.rotSpeedDegS * dtSec : 0;
      const userRotYaw = teleopOn ? teleopInput.vYaw * config.rotSpeedDegS * dtSec : 0;
      const userTilting = Math.abs(userRotRoll) > 0.01 || Math.abs(userRotPitch) > 0.01;

      let dKinRoll = userRotRoll;
      let dKinPitch = userRotPitch;
      let dYaw = userRotYaw;
      let levelingActiveThisTick = false;

      // Code-based arbitrary-angle leveling (yields roll/pitch only while user actively holds roll/pitch keys)
      if ((config.autoLevelMode === 'continuous' || config.autoLevelMode === 'once') && !userTilting) {
        const lvl = computeLevelStepDeg({
          imu: state.phone.imu,
          targetImuRollDeg: 0,
          targetImuPitchDeg: 0,
          kp: config.levelKp,
          maxStepDeg: config.levelMaxStepDeg,
          deadbandDeg: config.levelDeadbandDeg,
        });
        state.attitude.isLevel = lvl.isLevel;
        if (lvl.isLevel) {
          levelSettledTicks += 1;
          if (config.autoLevelMode === 'once' && levelSettledTicks >= 3) {
            config.autoLevelMode = 'off';
            addLog('ok', `Auto-Level complete! Roll=${state.attitude.imuRollDeg}°, Pitch=${state.attitude.imuPitchDeg}°, Yaw=${state.attitude.yawDeg}°`);
          }
        } else {
          levelSettledTicks = 0;
          dKinRoll += lvl.dKinRollDeg;
          dKinPitch += lvl.dKinPitchDeg;
          levelingActiveThisTick = true;
        }
      } else if (userTilting && config.autoLevelMode === 'once') {
        config.autoLevelMode = 'off';
        levelSettledTicks = 0;
      }

      // Active algorithmic StallGuard4 tension equalization (2D null-space + bounded slack rescue)
      let trimRes = { byMotorId: null, activeCount: 0, maxErrPct: 0, nullSpaceNorm: 0 };
      const equalizingNow = equalizeTicksRemaining > 0;
      if (config.activeTensionOn || equalizingNow) {
        trimRes = computeActiveTensionTrimMm({
          pose: { pos: state.poseMm, rot: state.kinRotDeg },
          kinCfg: KIN_CFG,
          motors: state.motors,
          targetTensionPct: config.targetTensionPct,
          tensionGain: equalizingNow ? config.tensionGain * 1.35 : config.tensionGain,
          deadbandPct: equalizingNow ? Math.max(4, config.tensionDeadbandPct - 3) : config.tensionDeadbandPct,
          maxTrimMm: equalizingNow ? 2.2 : 1.5,
          nullSpaceBlend: config.nullSpaceBlend,
        });
        state.tensionSummary.lastNullSpaceNorm = trimRes.nullSpaceNorm;
      }

      // Compute exact nonlinear 6-DOF IK cable moves around the ACTUAL current 3D pose & orientation
      const step = computeTeleopStepMovesMm({
        curPosMm: state.poseMm,
        curKinRotDeg: state.kinRotDeg,
        deltaPosMm: [dx, dy, dz],
        deltaKinRotDeg: [dKinRoll, dKinPitch, dYaw],
        xyFrame: config.xyFrame,
        kinCfg: KIN_CFG,
        tensionTrimByMotorId: (teleopOn || levelingActiveThisTick || equalizingNow) ? trimRes.byMotorId : null,
        maxCableStepMm: 6.5,
      });

      state.loopState = teleopOn
        ? 'TELEOP'
        : (levelingActiveThisTick ? 'LEVELING' : (equalizingNow ? 'EQUALIZING' : 'IDLE'));

      state.teleop = {
        active: teleopOn,
        vx: teleopInput.vx,
        vy: teleopInput.vy,
        vz: teleopInput.vz,
        vRoll: teleopInput.vRoll,
        vPitch: teleopInput.vPitch,
        vYaw: teleopInput.vYaw,
        keys: teleopInput.keys.slice(),
        tickCount: state.teleop.tickCount + 1,
        lastTickMs: Date.now() - t0,
      };

      if (step.anyMotion) {
        const exec = await rig.reelCables({
          moves: step.moves.map((m) => ({ motorId: m.motorId, mmSigned: m.mmSigned })),
          feedMmS: clamp(config.feedMmS, 10, 60),
          sampleSg: true,
        }, { signal });

        for (const mv of step.moves) {
          const m = state.motors.find((x) => x.id === mv.motorId);
          if (m) {
            m.lastMm = mv.mmSigned;
            m.lastTrimMm = mv.trimMm;
          }
        }
        state.poseMm = step.nextPosMm;
        state.kinRotDeg = step.nextKinRotDeg;

        if (state.mode === 'SIM') {
          state.simState.pos = step.nextPosMm.slice();
          state.simState.roll = Number((-step.nextKinRotDeg[0]).toFixed(2));
          state.simState.pitch = Number(step.nextKinRotDeg[1].toFixed(2));
          state.simState.yaw = Number(step.nextKinRotDeg[2].toFixed(1));
          // Simulate StallGuard4 converging toward target tension when trimmed
          const fakeSg = {};
          for (const mv of step.moves) {
            const m = state.motors.find((x) => x.id === mv.motorId);
            const curSg = m?.sgResult ?? 130;
            // Reel IN (+mmSigned) increases tension => lowers SG
            fakeSg[mv.motorId] = Math.round(clamp(curSg - mv.trimMm * 14, 62, 198));
          }
          syncMotorDriversFromRig(fakeSg, trimRes.byMotorId);
        } else {
          syncMotorDriversFromRig(exec?.sgByMotor, trimRes.byMotorId);
        }
      } else {
        for (const m of state.motors) { m.lastMm = 0; m.lastTrimMm = 0; }
      }

      if (equalizingNow) {
        equalizeTicksRemaining -= 1;
        if (trimRes.activeCount === 0 || equalizeTicksRemaining <= 0) {
          equalizeTicksRemaining = 0;
          addLog('ok', `Tension equalized: avg=${state.tensionSummary.avgPct ?? '—'}% (spread=${state.tensionSummary.spreadPct ?? '—'}%, target=${config.targetTensionPct}%)`);
        }
      }

      state.teleop.lastTickMs = Date.now() - t0;
      emitState();

      const waitMs = Math.max(15, config.tickMs - (Date.now() - t0));
      await sleep(waitMs);
    }
  } catch (err) {
    if (!err.aborted && !signal.aborted) {
      addLog('error', `Control loop stopped: ${err.message}`);
    }
  } finally {
    controlLoopRunning = false;
    loopAbort = null;
    state.loopState = 'IDLE';
    state.teleop.active = false;
    for (const m of state.motors) { m.lastMm = 0; }
    emitState();
  }
}

function emergencyStop(release = false) {
  teleopInput.vx = 0; teleopInput.vy = 0; teleopInput.vz = 0;
  teleopInput.vRoll = 0; teleopInput.vPitch = 0; teleopInput.vYaw = 0;
  teleopInput.keys = [];
  config.autoLevelMode = 'off';
  config.continuousSenseOn = false;
  equalizeTicksRemaining = 0;
  levelSettledTicks = 0;
  manualActive = false;
  if (manualWatchdog) { clearTimeout(manualWatchdog); manualWatchdog = null; }
  for (const m of state.motors) { m.manualDir = 0; m.lastMm = 0; }
  if (loopAbort) { try { loopAbort.abort(); } catch {} }
  if (pairAbort) { try { pairAbort.abort(); } catch {} }
  if (state.rigConnected) {
    if (release) rig.freeze(true);
    else rig.stopMotion();
  }
  state.loopState = 'STOPPED';
  state.teleop.active = false;
  addLog('warn', release ? 'EMERGENCY RELEASE — motors de-energized.' : 'STOP — all motion halted & holding.');
  emitState();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 2_000_000) req.destroy(); });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = url.pathname;

  try {
    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (req.method === 'GET' && p === '/api/state') {
      return sendJson(res, 200, state);
    }

    if (req.method === 'GET' && p === '/api/kinematics') {
      return sendJson(res, 200, {
        ...KIN_CFG,
        motorSpecs: MOTOR_SPECS,
      });
    }

    if (req.method === 'GET' && p.startsWith('/vendor/')) {
      const vRel = p.slice('/vendor/'.length).replace(/^\/+/, '');
      const vPath = path.resolve(VENDOR_DIR, vRel);
      if (vPath.startsWith(VENDOR_DIR) && fs.existsSync(vPath) && fs.statSync(vPath).isFile()) {
        const ext = path.extname(vPath).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
        return fs.createReadStream(vPath).pipe(res);
      }
      res.writeHead(404);
      return res.end('Vendor asset not found');
    }

    if (req.method === 'GET' && p === '/api/cam/frame.jpg') {
      if (state.phone.hubOnline && state.phone.camOnline) {
        try {
          const r = await fetch(`${HUB_URL}/api/cam/frame.jpg`, { signal: AbortSignal.timeout(1200) });
          if (r.ok) {
            const buf = Buffer.from(await r.arrayBuffer());
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
            return res.end(buf);
          }
        } catch {}
      }
      if (fs.existsSync(FALLBACK_FRAME_PATH)) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
        return res.end(fs.readFileSync(FALLBACK_FRAME_PATH));
      }
      res.writeHead(204);
      return res.end();
    }

    if (req.method === 'POST' && p === '/api/teleop/input') {
      const body = await readJsonBody(req);
      teleopInput.vx = clamp(Number(body.vx) || 0, -1, 1);
      teleopInput.vy = clamp(Number(body.vy) || 0, -1, 1);
      teleopInput.vz = clamp(Number(body.vz) || 0, -1, 1);
      teleopInput.vRoll = clamp(Number(body.vRoll) || 0, -1, 1);
      teleopInput.vPitch = clamp(Number(body.vPitch) || 0, -1, 1);
      teleopInput.vYaw = clamp(Number(body.vYaw) || 0, -1, 1);
      teleopInput.keys = Array.isArray(body.keys) ? body.keys.slice(0, 12) : [];
      teleopInput.lastAt = Date.now();
      ensureControlLoop();
      return sendJson(res, 200, { ok: true, active: hasActiveTeleopInput() });
    }

    if (req.method === 'POST' && p === '/api/config') {
      const body = await readJsonBody(req);
      if (body.xySpeedMmS != null) config.xySpeedMmS = clamp(Number(body.xySpeedMmS) || 26, 4, 55);
      if (body.rotSpeedDegS != null) config.rotSpeedDegS = clamp(Number(body.rotSpeedDegS) || 22, 4, 48);
      if (body.feedMmS != null) config.feedMmS = clamp(Number(body.feedMmS) || 32, 10, 60);
      if (body.adAxis === 'yaw' || body.adAxis === 'roll') config.adAxis = body.adAxis;
      if (body.xyFrame === 'box' || body.xyFrame === 'cradle') config.xyFrame = body.xyFrame;
      if (body.useImuYaw != null) config.useImuYaw = Boolean(body.useImuYaw);
      if (body.activeTensionOn != null) config.activeTensionOn = Boolean(body.activeTensionOn);
      if (body.continuousSenseOn != null) {
        config.continuousSenseOn = Boolean(body.continuousSenseOn);
        addLog('info', `Continuous micro-movement tension sensing ${config.continuousSenseOn ? 'ON' : 'OFF'} (±${config.sensePulseMm}mm every ${(config.senseIntervalMs / 1000).toFixed(1)}s @ ${config.psuVolts}V).`);
      }
      if (body.senseSteps != null) {
        config.senseSteps = clamp(Math.round(Number(body.senseSteps) || 12), 6, 40);
        config.sensePulseMm = Number((config.senseSteps / 25.465).toFixed(2));
      }
      if (body.sensePulseMm != null) {
        config.sensePulseMm = clamp(Number(body.sensePulseMm) || 0.47, 0.24, 2.0);
        config.senseSteps = clamp(Math.round(config.sensePulseMm * 25.465), 6, 40);
      }
      if (body.senseIntervalMs != null) config.senseIntervalMs = clamp(Number(body.senseIntervalMs) || 30, 10, 5000);
      if (body.targetTensionPct != null) {
        config.targetTensionPct = clamp(Number(body.targetTensionPct), 0, 100);
        syncMotorDriversFromRig();
      }
      if (body.levelKp != null) config.levelKp = clamp(Number(body.levelKp) || 0.55, 0.15, 1.2);
      if (body.levelMaxStepDeg != null) config.levelMaxStepDeg = clamp(Number(body.levelMaxStepDeg) || 4.5, 1, 10);
      if (body.tensionGain != null) config.tensionGain = clamp(Number(body.tensionGain) || 0.048, 0.01, 0.12);
      if (body.autoLevelMode && ['off', 'once', 'continuous'].includes(body.autoLevelMode)) {
        config.autoLevelMode = body.autoLevelMode;
        levelSettledTicks = 0;
        if (config.autoLevelMode !== 'off') ensureControlLoop();
      }
      emitState();
      return sendJson(res, 200, { ok: true, config });
    }

    if (req.method === 'POST' && p === '/api/level/once') {
      config.autoLevelMode = 'once';
      levelSettledTicks = 0;
      addLog('info', `Auto-Level (one-shot) started from Roll=${state.attitude.imuRollDeg}°, Pitch=${state.attitude.imuPitchDeg}°, Yaw=${state.attitude.yawDeg}°`);
      emitState();
      ensureControlLoop();
      return sendJson(res, 200, { ok: true, autoLevelMode: config.autoLevelMode });
    }

    if (req.method === 'POST' && p === '/api/level/toggle') {
      config.autoLevelMode = config.autoLevelMode === 'continuous' ? 'off' : 'continuous';
      levelSettledTicks = 0;
      addLog('info', config.autoLevelMode === 'continuous'
        ? `Continuous Auto-Level ON (works at any orientation, keeping Roll→0° & Pitch→0° while preserving Yaw=${state.attitude.yawDeg}°)`
        : 'Continuous Auto-Level OFF.');
      emitState();
      if (config.autoLevelMode === 'continuous') ensureControlLoop();
      return sendJson(res, 200, { ok: true, autoLevelMode: config.autoLevelMode });
    }

    if (req.method === 'POST' && p === '/api/tension/probe') {
      const sum = await probeAllTensions();
      return sendJson(res, 200, { ok: true, tensionSummary: sum });
    }

    if (req.method === 'POST' && p === '/api/tension/zero-slack') {
      // Pulse all 8 motors once and lock current moving SG_RESULT as each motor's 0% slack baseline (15V)
      await probeAllTensions(null, { quiet: true });
      for (const m of state.motors) {
        if (m.sgResult != null && m.sgResult > 0) {
          m.sgSlack = m.sgResult;
          m.tensionPct = sgToTensionPct(m.sgResult, m.sgSlack);
        }
      }
      syncMotorDriversFromRig();
      addLog('ok', `Calibrated 0% slack SG baseline (15V): ${state.motors.map((m) => `M${m.id}=${m.sgSlack ?? '—'}`).join(' ')}`);
      emitState();
      return sendJson(res, 200, { ok: true, sgSlackByMotor: Object.fromEntries(state.motors.map((m) => [m.id, m.sgSlack])) });
    }

    if (req.method === 'POST' && p === '/api/tmc/scan') {
      if (!state.rigConnected) return sendJson(res, 409, { ok: false, error: 'Rig not connected' });
      const t0 = Date.now();
      await rig.readStallGuard();
      await rig.freshStatus().catch(() => {});
      state.tmcStream.scans += 1;
      state.tmcStream.lastScanAt = new Date().toISOString();
      state.tmcStream.scanMs = Date.now() - t0;
      syncMotorDriversFromRig();
      emitState();
      return sendJson(res, 200, { ok: true, scanMs: state.tmcStream.scanMs, motors: state.motors });
    }

    if (req.method === 'POST' && p === '/api/tmc/reset-peaks') {
      if (state.rigConnected) {
        await rig.resetSgPeaks().catch(() => {});
        await rig.freshStatus().catch(() => {});
      }
      for (const m of state.motors) { m.sgMin = m.sgResult; m.sgMax = m.sgResult; }
      syncMotorDriversFromRig();
      emitState();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/api/tension/equalize') {
      if (state.tensionSummary.probedCount < 6) {
        await probeAllTensions();
      }
      equalizeTicksRemaining = 12;
      addLog('info', `Algorithmic Tension Equalization started -> target ${config.targetTensionPct}% (SG=${tensionPctToTargetSg(config.targetTensionPct)})`);
      emitState();
      ensureControlLoop();
      return sendJson(res, 200, { ok: true, targetTensionPct: config.targetTensionPct });
    }

    if (req.method === 'POST' && p === '/api/book/reset') {
      for (const m of state.motors) {
        m.zeroed = false;
        m.hookZeroOdoMm = null;
        m.rolledOutMm = null;
      }
      state.pairCal.pairResults = {};
      state.pairCal.motorHits = {};
      updateCableBookkeepingAndFk();
      addLog('info', 'Cable roll-out bookkeeping reset (0/8 zeroed).');
      emitState();
      return sendJson(res, 200, { ok: true, bookkeeping: state.bookkeeping });
    }

    if (req.method === 'POST' && p === '/api/book/mark-zero') {
      const body = await readJsonBody(req);
      const id = Number(body.motorId);
      if (!(id >= 1 && id <= 8)) return sendJson(res, 400, { ok: false, error: 'motorId must be 1..8' });
      if (state.rigConnected) await rig.freshStatus().catch(() => {});
      syncMotorDriversFromRig();
      const m = markMotorZeroAtHook(id);
      addLog('ok', `Manually marked M${id} ${m.corner} = ${m.rolledOutMm} mm at hook (${state.bookkeeping.zeroedCount}/8 zeroed).`);
      emitState();
      return sendJson(res, 200, { ok: true, motor: m, bookkeeping: state.bookkeeping });
    }

    if (req.method === 'POST' && p === '/api/book/move-center') {
      await moveToBookedCenter();
      return sendJson(res, 200, { ok: true, bookkeeping: state.bookkeeping });
    }

    if (req.method === 'POST' && p === '/api/book/slack-unzeroed') {
      const body = await readJsonBody(req);
      const mm = clamp(Number(body.mm ?? 50), 10, 180);
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      await rig.holdAll(true);
      const moves = state.motors.filter((m) => !m.zeroed).map((m) => ({ motorId: m.id, mmSigned: -mm }));
      if (moves.length) {
        const chunks = Math.max(1, Math.ceil(mm / 14));
        for (let c = 0; c < chunks; c++) {
          await rig.reelCables({
            moves: moves.map((mv) => ({ motorId: mv.motorId, mmSigned: Number((mv.mmSigned / chunks).toFixed(3)) })),
            feedMmS: 34,
            sampleSg: false,
          });
        }
        await rig.freshStatus().catch(() => {});
        syncMotorDriversFromRig();
        addLog('info', `Actively paid out -${mm} mm slack on ${moves.length} unzeroed cable(s).`);
        emitState();
      }
      return sendJson(res, 200, { ok: true, count: moves.length, mm });
    }

    if (req.method === 'POST' && p === '/api/pair/config') {
      const body = await readJsonBody(req);
      if (body.stopMode === 'manual' || body.stopMode === 'auto') state.pairCal.stopMode = body.stopMode;
      if (body.mode === 'diagonal' || body.mode === 'corner') state.pairCal.mode = body.mode;
      if (body.otherMotors === 'smart' || body.otherMotors === 'release' || body.otherMotors === 'hold') {
        state.pairCal.otherMotors = body.otherMotors;
      }
      if (body.jumpThreshold != null) state.pairCal.jumpThreshold = clamp(Number(body.jumpThreshold) || 18, 6, 45);
      if (body.sgDropRatio != null) state.pairCal.sgDropRatio = clamp(Number(body.sgDropRatio) || 0.32, 0.15, 0.65);
      if (body.stepMm != null) state.pairCal.stepMm = clamp(Number(body.stepMm) || 3.0, 1.0, 8.0);
      if (body.centerAfterPair != null) state.pairCal.centerAfterPair = Boolean(body.centerAfterPair);
      emitState();
      return sendJson(res, 200, { ok: true, pairCal: state.pairCal });
    }

    if (req.method === 'POST' && p === '/api/pair/mark-stop') {
      if (!state.pairCal.running) return sendJson(res, 200, { ok: true, running: false });
      pairUserStopRequested = true;
      addLog('info', `User STOP/MARK received for M${state.pairCal.activeMotorId || ''} ${state.pairCal.activeCorner || ''} (${state.pairCal.phase}).`);
      return sendJson(res, 200, { ok: true, marked: true });
    }

    if (req.method === 'POST' && p === '/api/pair/stop') {
      pairUserStopRequested = false;
      if (pairAbort) { try { pairAbort.abort(); } catch {} }
      if (state.rigConnected) rig.stopMotion();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/api/pair/start') {
      const body = await readJsonBody(req);
      if (state.pairCal.running) {
        return sendJson(res, 409, { ok: false, error: 'Pair tensioning is already running' });
      }
      // Pause normal teleop/auto-level loop cleanly
      config.autoLevelMode = 'off';
      equalizeTicksRemaining = 0;
      pairUserStopRequested = false;
      if (loopAbort) { try { loopAbort.abort(); } catch {} }
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');

      const pairIndices = Array.isArray(body.pairIndices) && body.pairIndices.length
        ? body.pairIndices.map(Number).filter((n) => n >= 1 && n <= 4)
        : [1, 2, 3, 4];

      pairAbort = new AbortController();
      state.loopState = 'PAIR_TENSION';
      emitState();

      runPairTensionSequence({
        rig,
        mode: state.mode,
        pairIndices,
        opts: body,
        pairState: state.pairCal,
        getBookedMotor: (id) => state.motors.find((x) => x.id === Number(id)),
        onHookZeroed: async (motorId, corner) => {
          if (state.rigConnected) await rig.freshStatus().catch(() => {});
          syncMotorDriversFromRig();
          markMotorZeroAtHook(motorId);
          // If all 8 cables are now zeroed, sync the calibrated lengths into the rig worker too!
          if (state.bookkeeping.allZeroed && state.rigConnected) {
            const lMap = Object.fromEntries(state.motors.map((m) => [m.corner, m.rolledOutMm]));
            await rig.applyCalibratedLengths(lMap, { markHomed: true }).catch(() => {});
            addLog('ok', `ALL 8/8 CABLES ZEROED! Exact FK position = [${(state.bookkeeping.fkPosMm || []).join(', ')}] mm (RMS=${state.bookkeeping.fkRmsErrorMm} mm).`);
          }
          emitState();
        },
        isUserStopRequested: () => pairUserStopRequested,
        clearUserStop: () => { pairUserStopRequested = false; },
        signal: pairAbort.signal,
        onLog: (lvl, msg) => addLog(lvl, msg),
        onProgress: ({ sgPatch, activeMoves } = {}) => {
          if (Array.isArray(activeMoves)) {
            for (const m of state.motors) m.lastMm = 0;
            for (const mv of activeMoves) {
              const m = state.motors.find((x) => x.id === mv.motorId);
              if (m) m.lastMm = Number((mv.mmSigned || 0).toFixed(2));
            }
          }
          syncMotorDriversFromRig(sgPatch || null);
          state.loopState = state.pairCal.running ? 'PAIR_ZERO' : 'IDLE';
          emitState();
        },
      }).finally(() => {
        pairAbort = null;
        pairUserStopRequested = false;
        for (const m of state.motors) m.lastMm = 0;
        if (state.loopState === 'PAIR_ZERO') state.loopState = 'IDLE';
        emitState();
      });

      return sendJson(res, 200, { ok: true, started: true, pairIndices });
    }

    if (req.method === 'POST' && p === '/api/anchor/mark') {
      await pollPhoneHub();
      state.poseMm = config.centerPosMm.slice();
      state.yawZeroImuAlpha = Number.isFinite(Number(state.phone.imu.yaw)) ? Number(state.phone.imu.yaw) : null;
      state.kinRotDeg = [state.attitude.kinRollDeg, state.attitude.kinPitchDeg, 0];
      if (state.rigConnected) {
        await rig.holdAll(true);
        await rig.syncPose(state.poseMm, state.kinRotDeg, { markHomed: true }).catch(() => {});
      }
      addLog('ok', `Center & Yaw zeroed at [${state.poseMm.join(', ')}] mm (IMU Roll=${state.attitude.imuRollDeg}°, Pitch=${state.attitude.imuPitchDeg}°).`);
      emitState();
      return sendJson(res, 200, { ok: true, poseMm: state.poseMm, kinRotDeg: state.kinRotDeg });
    }

    if (req.method === 'POST' && p === '/api/yaw/zero') {
      state.yawZeroImuAlpha = Number.isFinite(Number(state.phone.imu.yaw)) ? Number(state.phone.imu.yaw) : null;
      state.kinRotDeg[2] = 0;
      state.attitude.yawDeg = 0;
      addLog('info', 'Yaw reference zeroed to 0°.');
      emitState();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/api/rig/connect') {
      const body = await readJsonBody(req);
      const simMode = body.mode ? String(body.mode).toUpperCase() === 'SIM' : (state.mode === 'SIM');
      await connectRig(simMode);
      return sendJson(res, 200, { ok: true, mode: state.mode, rigConnected: state.rigConnected, uniformSettingsOk: state.uniformSettingsOk });
    }

    if (req.method === 'POST' && p === '/api/rig/stop') {
      emergencyStop(false);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/api/rig/release') {
      emergencyStop(true);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && p === '/api/motor/test-in') {
      const body = await readJsonBody(req);
      const motorId = Number(body.motorId);
      const mm = clamp(Number(body.mm ?? 3.0), -10, 10);
      if (!(motorId >= 1 && motorId <= 8)) return sendJson(res, 400, { ok: false, error: 'motorId must be 1..8' });
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      await rig.holdAll(true);
      const m = state.motors.find((x) => x.id === motorId);
      const resMove = await rig.reelCables({
        moves: [{ motorId, mmSigned: mm }],
        feedMmS: 20,
        sampleSg: true,
      });
      await rig.freshStatus().catch(() => {});
      syncMotorDriversFromRig(resMove?.sgByMotor);
      addLog('info', `Direction check M${motorId} (${m?.corner || ''}, reelDir=${m?.reelDir > 0 ? '+1' : '-1'}): commanded ${mm >= 0 ? '+' : ''}${mm.toFixed(1)} mm IN — verify cable TIGHTENED.`);
      emitState();
      return sendJson(res, 200, { ok: true, motorId, mm, reelDir: m?.reelDir });
    }

    if (req.method === 'POST' && p === '/api/motor/flip-dir') {
      const body = await readJsonBody(req);
      const motorId = Number(body.motorId);
      if (!(motorId >= 1 && motorId <= 8)) return sendJson(res, 400, { ok: false, error: 'motorId must be 1..8' });
      const raw = JSON.parse(fs.readFileSync(BOARDS_CONFIG_PATH, 'utf8'));
      let found = null;
      for (const b of raw.boards || []) {
        const bNum = Number(b.board);
        for (const mot of b.motors || []) {
          const id = (bNum - 1) * 2 + Number(mot.ch);
          if (id === motorId) {
            mot.reelDir = Number(mot.reelDir) === -1 ? 1 : -1;
            mot.dirVerified = true;
            found = { id, pulley: mot.corner, reelDir: mot.reelDir };
          }
        }
      }
      if (!found) return sendJson(res, 404, { ok: false, error: `Motor ${motorId} not found in boards.json` });
      fs.writeFileSync(BOARDS_CONFIG_PATH, JSON.stringify(raw, null, 2) + '\n', 'utf8');
      if (state.rigConnected) {
        await rig.reloadConfig();
        await rig.freshStatus().catch(() => {});
      }
      syncMotorDriversFromRig();
      addLog('ok', `Flipped M${motorId} (${found.pulley}) reelDir -> ${found.reelDir > 0 ? '+1' : '-1'} (saved to boards.json & applied LIVE).`);
      emitState();
      return sendJson(res, 200, { ok: true, ...found });
    }

    if (req.method === 'POST' && p === '/api/manual') {
      const body = await readJsonBody(req);
      const dirs = body.dirs || {};
      const feed = clamp(Number(body.feedMmS) || state.manualFeedMmS || 18, 4, 50);
      state.manualFeedMmS = feed;
      let any = false;
      for (const m of state.motors) {
        const d = Number(dirs[m.id] || dirs[String(m.id)] || 0);
        m.manualDir = d > 0 ? 1 : (d < 0 ? -1 : 0);
        if (m.manualDir !== 0) any = true;
      }
      manualActive = any;
      if (any) {
        if (!state.rigConnected) await connectRig(state.mode === 'SIM');
        rig.setManualDirs(dirs, feed);
        if (manualWatchdog) clearTimeout(manualWatchdog);
        manualWatchdog = setTimeout(() => {
          manualActive = false;
          for (const m of state.motors) m.manualDir = 0;
          if (state.rigConnected) rig.setManualDirs({}, state.manualFeedMmS);
          emitState();
        }, 500);
      } else {
        if (manualWatchdog) { clearTimeout(manualWatchdog); manualWatchdog = null; }
        if (state.rigConnected) rig.setManualDirs({}, feed);
      }
      emitState();
      return sendJson(res, 200, { ok: true, active: any });
    }

    // Static files — single unified 3D Visualization UI served at both / and /viz3d.html
    const rel = (p === '/' || p === '/viz3d.html') ? 'index.html' : p.replace(/^\/+/, '');
    const filePath = path.join(ROOT, rel);
    if (filePath.startsWith(ROOT) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return fs.createReadStream(filePath).pipe(res);
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
  }
});

let tmcPollBusy = false;
let sensePulseBusy = false;
let lastSensePulseAt = 0;
let lastReadOnlyScanAt = 0;

setInterval(async () => {
  if (!state.rigConnected || tmcPollBusy || sensePulseBusy || controlLoopRunning || state.pairCal.running || manualActive) return;

  // Continuous high-frequency exact-step hardware micro-wiggle (+N then -N steps = 0 net drift!)
  const now = Date.now();
  if (config.continuousSenseOn && (now - lastSensePulseAt) >= clamp(config.senseIntervalMs ?? 30, 10, 5000)) {
    sensePulseBusy = true;
    const t0 = Date.now();
    try {
      await probeAllTensions(null, { quiet: true });
      state.tmcStream.scans += 1;
      state.tmcStream.lastScanAt = new Date().toISOString();
      state.tmcStream.scanMs = Date.now() - t0;
      lastSensePulseAt = Date.now();
      emitState();
    } catch {
    } finally {
      sensePulseBusy = false;
    }
    return;
  }

  // When continuous sensing is OFF, run read-only UART scan ~1.2 Hz for CS/TSTEP/pins/faults
  if (!config.continuousSenseOn && (now - lastReadOnlyScanAt) >= 800) {
    lastReadOnlyScanAt = now;
    tmcPollBusy = true;
    const t0 = Date.now();
    try {
      await rig.readStallGuard();
      await rig.freshStatus().catch(() => {});
      state.tmcStream.scans += 1;
      state.tmcStream.lastScanAt = new Date().toISOString();
      state.tmcStream.scanMs = Date.now() - t0;
      syncMotorDriversFromRig();
      emitState();
    } catch {
    } finally {
      tmcPollBusy = false;
    }
  }
}, 25);

setInterval(async () => {
  await pollPhoneHub();
  if (state.rigConnected) syncMotorDriversFromRig();
  emitState();
}, 250);

server.listen(PORT, HOST, async () => {
  const modeTag = START_LIVE ? 'LIVE' : 'SIM';
  console.log(`CDPR Algorithmic Teleop, Auto-Level & Active Tension Controller at http://${HOST}:${PORT}/ [${modeTag}]`);
  await ensurePhoneHubRunning();
  await pollPhoneHub();
  if (START_LIVE) {
    connectRig(false).catch(() => {});
  } else {
    connectRig(true).catch(() => {});
  }
});

process.on('SIGINT', async () => {
  try { emergencyStop(false); } catch {}
  try { await rig.close(); } catch {}
  process.exit(0);
});
