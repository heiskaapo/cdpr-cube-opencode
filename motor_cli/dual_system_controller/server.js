'use strict';

// CDPR Dual-System AI Controller Server (:8794)
//   - System 1 (Slow / Long-Horizon): Meta Muse Ember 1.1 (OpenRouter)
//     Plans task phases and dynamically authors multiple-choice `decisionQuestions`
//   - System 2 (Fast / High-Frequency): Google Gemini Decisions 2 API (`gemini-decision-2`)
//     Runs fast motor-choice loop using System 1's questions + live Phone IMU + Camera
//   - User-Assisted Start: User manually tensions cradle in center -> clicks
//     "Mark Tensioned Center (Start Here)" -> locks all 8 motors & anchors starting pose from IMU!

const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

function getLiveWlanIp() {
  const ifaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      const wifiScore = /wi-?fi|wlan|wireless/i.test(name) ? 2 : (/192\.168\.|10\./.test(a.address) ? 1 : 0);
      candidates.push({ ip: a.address, score: wifiScore });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.ip || '127.0.0.1';
}
const { RigProxy, sleep, clamp } = require('../live_agent/rig_proxy');
const { loadKinematicsConfig, inverseKinematics } = require('../cdpr_kinematics');
const { MOTOR_SPECS, resolveApiKey: resolveGeminiKey } = require('../decision_leveler/decision_client');
const {
  DEFAULT_OPENROUTER_MODEL,
  resolveOpenRouterKey,
  resolveOpenRouterModel,
  callMuseEmberOrchestrator,
  runMockMuseEmberOrchestrator,
} = require('./orchestrator_client');

function readLocalEnvVar(name) {
  try {
    const txt = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith('#')) continue;
      const m = new RegExp(`^\\s*${name}\\s*=\\s*(.*)\\s*$`).exec(line);
      if (m) {
        const val = m[1].replace(/^["']|["']$/g, '').trim();
        if (val) return val;
      }
    }
  } catch {}
  return '';
}

function resolveDualGeminiKey(overrideKey = '') {
  return String(overrideKey || readLocalEnvVar('GEMINI_API_KEY') || resolveGeminiKey() || '').trim();
}
const {
  tensionPctToTargetSg,
  sgToTensionPct,
  callSystem2Decision2,
  evaluateMockSystem2,
} = require('./decision_runner');

const PORT = Number(process.env.CDPR_DUAL_PORT || 8794);
const HOST = '127.0.0.1';
const HUB_URL = (process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789').replace(/\/+$/, '');
const ROOT = __dirname;
const LOCAL_ENV_PATH = path.join(ROOT, '.env');
const PHONE_HUB_SCRIPT = path.resolve(ROOT, '..', 'phone_hub.js');
const FALLBACK_FRAME_PATH = path.resolve(ROOT, '..', 'homing_frame.jpg');
const HISTORY_PATH = path.join(ROOT, 'history.jsonl');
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

let rig = new RigProxy({ sim: !START_LIVE });
let hubProc = null;
let runtimeOpenRouterKey = '';
let runtimeGeminiKey = '';
let loopAbort = null;
const sseClients = new Set();

const config = {
  system1Engine: resolveOpenRouterKey() ? 'muse-ember-openrouter' : 'muse-ember-sim',
  system1Model: resolveOpenRouterModel(),
  // Always default System 2 to Google Gemini Decisions 2 AI (5x fast settings)
  system2Engine: 'gemini-decision-2',
  system2Model: 'gemini-decision-2',
  targetTensionPct: 50,      // User-selectable slider 0..100% (50% = SG 130 snug)
  maxStepMm: 4.5,
  feedMmS: 30,
  settleMs: 120,
  minConfidence: 0.52,
  maxTotalTicks: 120,
  requireLiveImuInLiveMode: true,
  centerPosMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
};

const state = {
  mode: START_LIVE ? 'LIVE' : 'SIM',
  armed: true,
  rigConnected: false,
  rigError: null,
  running: false,
  phase: 'IDLE', // IDLE | SYSTEM1_PLANNING | SYSTEM2_LOOP | MOVING | DONE | STOPPED | ERROR
  userGoal: 'Level the phone flat facing straight down and center the camera over the blue ring with cross',
  startAnchor: {
    marked: false,
    markedAt: null,
    poseMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
    startImu: null,
  },
  poseMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
  rotDeg: [0, 0, 0],
  cableLengthsMm: {},
  simState: {
    pos: [0, 0, 132.5],
    roll: 6.8,
    pitch: -5.4,
    yaw: 0,
  },
  phone: {
    hubOnline: false,
    imuOnline: false,
    camOnline: false,
    camFps: 0,
    sampleRateHz: 0,
    wlanUrl: `http://${getLiveWlanIp()}:8789/phone`,
    tunnelUrl: null,
    localUrl: null,
    imuSource: 'sim',
    camSource: 'none',
    imu: { roll: 6.8, pitch: -5.4, yaw: 0, gx: 1.16, gy: -0.92, gz: 9.70, rx: 0, ry: 0, rz: 0 },
    vision: null,
  },
  usage: {
    sessionStartedAt: new Date().toISOString(),
    totalUsd: 0,
    system1Usd: 0,
    system2Usd: 0,
    system1Calls: 0,
    system2Calls: 0,
    system1Tokens: { in: 0, out: 0, total: 0 },
    system2Tokens: { in: 0, out: 0, total: 0 },
    timeline: [],
  },
  system1: {
    replanCount: 0,
    lastLatencyMs: null,
    lastEngine: null,
    lastModel: null,
    activePlan: null,
    completedSubgoals: [],
    lastError: null,
  },
  system2: {
    tickCount: 0,
    subgoalTicks: 0,
    reachedStreak: 0,
    lastLatencyMs: null,
    lastDecision: null,
    lastError: null,
  },
  motors: MOTOR_SPECS.map((m) => ({
    ...m,
    choice: 'hold',
    confidence: 0,
    choiceProb: 0,
    desiredReelInMm: 0,
    tensionBiasMm: 0,
    combinedReelInMm: 0,
    sgResult: null,
    tensionPct: null,
    probabilities: { reel_in: 0, hold: 1, let_out: 0 },
    lastMm: 0,
    held: false,
    manualDir: 0,
  })),
  tensionSummary: {
    targetPct: 50,
    targetSg: 130,
    avgPct: null,
    minPct: null,
    maxPct: null,
    spreadPct: null,
    probedCount: 0,
    balanced: false,
  },
  manualFeedMmS: 18,
  keys: {
    openRouterSet: Boolean(resolveOpenRouterKey()),
    geminiSet: Boolean(resolveDualGeminiKey()),
  },
  logs: [],
  config,
};

function initCableLengthsFromPose(pos, rot) {
  const ik = inverseKinematics({ pos, rot }, KIN_CFG);
  const map = {};
  for (const m of MOTOR_SPECS) {
    map[m.corner] = Number(ik[m.corner].lengthMm.toFixed(2));
  }
  state.cableLengthsMm = map;
}
initCableLengthsFromPose(state.poseMm, [state.simState.roll, state.simState.pitch, 0]);

function resetSessionUsage() {
  state.usage = {
    sessionStartedAt: new Date().toISOString(),
    totalUsd: 0,
    system1Usd: 0,
    system2Usd: 0,
    system1Calls: 0,
    system2Calls: 0,
    system1Tokens: { in: 0, out: 0, total: 0 },
    system2Tokens: { in: 0, out: 0, total: 0 },
    timeline: [],
  };
}

function recordModelUsage({ system, model, label, latencyMs, costInfo }) {
  const ci = costInfo || { usd: 0, exact: true, tokensIn: 0, tokensOut: 0, totalTokens: 0, pricingNote: 'sim' };
  const usd = Number(ci.usd) || 0;
  const tIn = Number(ci.tokensIn) || 0;
  const tOut = Number(ci.tokensOut) || 0;
  const tTot = Number(ci.totalTokens) || (tIn + tOut);

  if (system === 'S1') {
    state.usage.system1Calls += 1;
    state.usage.system1Usd = Number((state.usage.system1Usd + usd).toFixed(6));
    state.usage.system1Tokens.in += tIn;
    state.usage.system1Tokens.out += tOut;
    state.usage.system1Tokens.total += tTot;
  } else {
    state.usage.system2Calls += 1;
    state.usage.system2Usd = Number((state.usage.system2Usd + usd).toFixed(6));
    state.usage.system2Tokens.in += tIn;
    state.usage.system2Tokens.out += tOut;
    state.usage.system2Tokens.total += tTot;
  }
  state.usage.totalUsd = Number((state.usage.system1Usd + state.usage.system2Usd).toFixed(6));

  const seq = state.usage.timeline.length + 1;
  state.usage.timeline.push({
    seq,
    at: new Date().toISOString(),
    system,
    model,
    label,
    latencyMs: Number(latencyMs) || 0,
    tokensIn: tIn,
    tokensOut: tOut,
    totalTokens: tTot,
    costUsd: Number(usd.toFixed(6)),
    cumUsd: state.usage.totalUsd,
    exact: Boolean(ci.exact),
    pricingNote: ci.pricingNote || '',
  });
  if (state.usage.timeline.length > 150) state.usage.timeline.shift();
}

function updateTensionSummaryFromRig(sgByMotor = null) {
  if (sgByMotor && typeof sgByMotor === 'object') {
    for (const m of state.motors) {
      const v = sgByMotor[m.id] ?? sgByMotor[String(m.id)];
      if (v != null && Number.isFinite(Number(v)) && Number(v) > 0) {
        m.sgResult = Math.round(Number(v));
        m.tensionPct = sgToTensionPct(m.sgResult);
      }
    }
  } else if (state.rigConnected) {
    const rSt = rig.status();
    if (Array.isArray(rSt?.motors)) {
      for (const rm of rSt.motors) {
        const m = state.motors.find((x) => x.id === Number(rm.id));
        if (m && rm.sgResult != null && Number(rm.sgResult) > 0) {
          m.sgResult = Math.round(Number(rm.sgResult));
          m.tensionPct = sgToTensionPct(m.sgResult);
        }
      }
    }
  }
  const targetPct = Math.round(config.targetTensionPct);
  const targetSg = tensionPctToTargetSg(targetPct);
  const vals = state.motors.map((m) => m.tensionPct).filter((v) => v != null);
  const avgPct = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  const minPct = vals.length ? Math.min(...vals) : null;
  const maxPct = vals.length ? Math.max(...vals) : null;
  const spreadPct = vals.length ? (maxPct - minPct) : null;
  const balanced = vals.length >= 6 && spreadPct <= 22 && Math.abs(avgPct - targetPct) <= 15;
  state.tensionSummary = {
    targetPct,
    targetSg,
    avgPct,
    minPct,
    maxPct,
    spreadPct,
    probedCount: vals.length,
    balanced,
  };
  return state.tensionSummary;
}

// Fast zero-net-motion StallGuard4 tension probe across all 8 motors (+/-1.5 mm sniff)
async function probeAllTensions(signal = null) {
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  await rig.holdAll(true);
  const allIn = MOTOR_SPECS.map((m) => ({ motorId: m.id, mmSigned: +1.5 }));
  const allOut = MOTOR_SPECS.map((m) => ({ motorId: m.id, mmSigned: -1.5 }));
  const r1 = await rig.reelCables({ moves: allIn, feedMmS: 26, sampleSg: true }, { signal });
  await rig.reelCables({ moves: allOut, feedMmS: 26, sampleSg: false }, { signal });
  const sum = updateTensionSummaryFromRig(r1?.sgByMotor);
  addLog(
    'info',
    `StallGuard4 probe (8/8): avg=${sum.avgPct ?? '—'}% (spread=${sum.spreadPct ?? '—'}%, target=${sum.targetPct}% / SG=${sum.targetSg})`
  );
  emitState();
  return sum;
}

function broadcast(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(frame); } catch { sseClients.delete(res); }
  }
}

function emitState() {
  state.keys.openRouterSet = Boolean(resolveOpenRouterKey(runtimeOpenRouterKey));
  state.keys.geminiSet = Boolean(resolveDualGeminiKey(runtimeGeminiKey));
  broadcast('state', state);
}

function addLog(level, msg) {
  const entry = { at: new Date().toISOString(), level, msg };
  state.logs.push(entry);
  if (state.logs.length > 200) state.logs.shift();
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

function updatePoseEstimateFromMoves(moves) {
  // Update tracked pose & cable lengths smoothly from executed motor pulses
  let dx = 0, dy = 0, dz = 0, dRoll = 0, dPitch = 0;
  for (const mv of moves) {
    const spec = MOTOR_SPECS.find((m) => m.id === mv.motorId);
    if (!spec) continue;
    const prevL = state.cableLengthsMm[spec.corner] ?? 160;
    state.cableLengthsMm[spec.corner] = Number(Math.max(10, prevL - mv.mmSigned).toFixed(2));
    const dzSign = spec.layer === 'TOP' ? 1 : -1;
    // Approximate linearized Jacobian response for SIM & pose tracking
    dx += spec.xSign * mv.mmSigned * 0.28;
    dy += spec.ySign * mv.mmSigned * 0.28;
    dz += dzSign * mv.mmSigned * 0.22;
    // Hardware-verified OnePlus 8 IMU sign: lifting RIGHT (+X) decreases rollDeg (-); lifting BACK (+Y) increases pitchDeg (+).
    dRoll -= spec.xSign * (dzSign * mv.mmSigned) * 0.34;
    dPitch += spec.ySign * (dzSign * mv.mmSigned) * 0.22;
  }
  state.poseMm = [
    clamp(Number((state.poseMm[0] + dx).toFixed(2)), -50, 50),
    clamp(Number((state.poseMm[1] + dy).toFixed(2)), -50, 50),
    clamp(Number((state.poseMm[2] + dz).toFixed(2)), 40, 230),
  ];
  if (state.mode === 'SIM') {
    state.simState.pos = state.poseMm.slice();
    state.simState.roll = clamp(Number((state.simState.roll + dRoll).toFixed(2)), -30, 30);
    state.simState.pitch = clamp(Number((state.simState.pitch + dPitch).toFixed(2)), -30, 30);
  }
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

let lastLiveImuMs = 0;
const LIVE_IMU_GRACE_MS = 5000;

async function pollPhoneHub() {
  let hubData = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(1200) });
      if (r.ok) { hubData = await r.json(); break; }
    } catch {}
    if (attempt === 0) await sleep(150);
  }

  const liveWlanUrl = `http://${getLiveWlanIp()}:8789/phone`;
  state.phone.wlanUrl = liveWlanUrl;

  if (hubData) {
    state.phone.hubOnline = true;
    state.phone.camOnline = Boolean(hubData.camOnline);
    state.phone.camFps = Number(hubData.camFps || 0);
    state.phone.sampleRateHz = Number(hubData.sampleRateHz || 0);
    state.phone.tunnelUrl = hubData.tunnelUrl || null;
    state.phone.localUrl = liveWlanUrl;
    state.phone.vision = hubData.vision || null;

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
      state.rotDeg = [state.phone.imu.roll, state.phone.imu.pitch, 0];
    } else if (state.mode === 'LIVE' && lastLiveImuMs > 0) {
      // Never inject fake SIM tilt values in LIVE mode during brief phone-hub hiccups
      state.phone.imuOnline = (Date.now() - lastLiveImuMs) < LIVE_IMU_GRACE_MS;
      state.phone.imuSource = 'phone';
    } else {
      state.phone.imuOnline = false;
      const g = gravityFromRollPitch(state.simState.roll, state.simState.pitch);
      state.phone.imuSource = 'sim';
      state.phone.imu = { roll: state.simState.roll, pitch: state.simState.pitch, yaw: state.simState.yaw, ...g, rx: 0, ry: 0, rz: 0 };
      state.rotDeg = [state.simState.roll, state.simState.pitch, 0];
    }
    state.phone.camSource = hubData.camOnline ? 'phone' : (fs.existsSync(FALLBACK_FRAME_PATH) ? 'sim-fallback' : 'none');
  } else {
    if (state.mode === 'LIVE' && lastLiveImuMs > 0 && (Date.now() - lastLiveImuMs) < LIVE_IMU_GRACE_MS) {
      state.phone.imuOnline = true;
    } else {
      state.phone.hubOnline = false;
      state.phone.imuOnline = false;
      state.phone.camOnline = false;
      if (state.mode !== 'LIVE' || lastLiveImuMs === 0) {
        const g = gravityFromRollPitch(state.simState.roll, state.simState.pitch);
        state.phone.imuSource = 'sim';
        state.phone.imu = { roll: state.simState.roll, pitch: state.simState.pitch, yaw: state.simState.yaw, ...g, rx: 0, ry: 0, rz: 0 };
        state.rotDeg = [state.simState.roll, state.simState.pitch, 0];
      }
      state.phone.camSource = fs.existsSync(FALLBACK_FRAME_PATH) ? 'sim-fallback' : 'none';
    }
  }
  return state.phone;
}

async function fetchCameraFrameBase64() {
  if (state.phone.hubOnline && state.phone.camOnline) {
    try {
      const r = await fetch(`${HUB_URL}/api/cam/frame.jpg`, { signal: AbortSignal.timeout(1200) });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 200) return { data: buf.toString('base64'), source: 'phone', bytes: buf.length };
      }
    } catch {}
  }
  if (state.mode === 'SIM' && fs.existsSync(FALLBACK_FRAME_PATH)) {
    const buf = fs.readFileSync(FALLBACK_FRAME_PATH);
    return { data: buf.toString('base64'), source: 'sim-fallback', bytes: buf.length };
  }
  return { data: null, source: 'none', bytes: 0 };
}

function saveKeysToLocalEnv({ openRouterKey, geminiKey }) {
  const existing = {};
  try {
    const raw = fs.readFileSync(LOCAL_ENV_PATH, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m) existing[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
    }
  } catch {}
  if (openRouterKey !== undefined && String(openRouterKey).trim()) {
    existing.OPENROUTER_API_KEY = String(openRouterKey).trim();
    runtimeOpenRouterKey = existing.OPENROUTER_API_KEY;
  }
  if (!existing.OPENROUTER_DEFAULT_MODEL) {
    existing.OPENROUTER_DEFAULT_MODEL = config.system1Model || DEFAULT_OPENROUTER_MODEL;
  }
  if (geminiKey !== undefined && String(geminiKey).trim()) {
    existing.GEMINI_API_KEY = String(geminiKey).trim();
    runtimeGeminiKey = existing.GEMINI_API_KEY;
  }
  const lines = Object.entries(existing).map(([k, v]) => `${k}=${v}`);
  fs.writeFileSync(LOCAL_ENV_PATH, lines.join('\n') + '\n', 'utf8');
}

let connectInFlight = null;

async function connectRig(simMode) {
  if (connectInFlight) return connectInFlight;
  connectInFlight = (async () => {
    try { await rig.disconnect(); } catch {}
    rig = new RigProxy({ sim: simMode });
    state.mode = simMode ? 'SIM' : 'LIVE';
    state.armed = true;
    state.rigConnected = false;
    state.rigError = null;
    emitState();

    try {
      await rig.connect();
      state.rigConnected = true;
      addLog('ok', `Rig connected (${state.mode}): 4 boards / 8 motors ready.`);
    } catch (err) {
      state.rigConnected = false;
      state.rigError = err.message;
      addLog('error', `Rig connect failed (${state.mode}): ${err.message}`);
      throw err;
    } finally {
      emitState();
    }
  })();
  try {
    return await connectInFlight;
  } finally {
    connectInFlight = null;
  }
}

// User-assisted start: user tensions the cradle in the center by hand, then clicks this!
// Locks all 8 motors (HOLD ON) and anchors exact starting 6-DOF pose & cable lengths from live IMU.
async function markTensionedCenter() {
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  await pollPhoneHub();
  await rig.holdAll(true);
  for (const m of state.motors) m.held = true;

  const startPos = config.centerPosMm.slice();
  const startImu = { ...state.phone.imu };
  const startRotKin = [-startImu.roll, startImu.pitch, 0];

  state.poseMm = startPos.slice();
  state.rotDeg = [startImu.roll, startImu.pitch, 0];
  if (state.mode === 'SIM') state.simState.pos = startPos.slice();
  initCableLengthsFromPose(startPos, startRotKin);

  try {
    await rig.applyCalibratedLengths(state.cableLengthsMm, { markHomed: true });
  } catch {}

  state.startAnchor = {
    marked: true,
    markedAt: new Date().toISOString(),
    poseMm: startPos.slice(),
    startImu,
  };
  addLog(
    'ok',
    `✓ Anchored tensioned center at [${startPos.join(', ')}] mm from ${state.phone.imuSource.toUpperCase()} IMU ` +
    `(roll=${startImu.roll}°, pitch=${startImu.pitch}°) — all 8 motors LOCKED.`
  );
  emitState();
  return state.startAnchor;
}

// System 1: Ask Muse Ember to think long-horizon & author the multiple-choice questions for System 2
async function runSystem1Plan(replanReason = 'initial_plan', signal = null) {
  await pollPhoneHub();
  state.phase = 'SYSTEM1_PLANNING';
  state.system1.lastError = null;
  emitState();

  const useLiveOpenRouter = config.system1Engine === 'muse-ember-openrouter';
  addLog('info', `[System 1 · ${useLiveOpenRouter ? config.system1Model : 'muse-ember-sim'}] Planning (${replanReason}) for goal: "${state.userGoal}"...`);

  const frameForS1 = await fetchCameraFrameBase64();
  updateTensionSummaryFromRig();
  const params = {
    userGoal: state.userGoal,
    startAnchor: state.startAnchor,
    poseMm: state.poseMm,
    imu: state.phone.imu,
    cableLengthsMm: state.cableLengthsMm,
    tensionSummary: state.tensionSummary,
    targetTensionPct: config.targetTensionPct,
    imageBase64: frameForS1.data,
    previousPlan: state.system1.activePlan,
    completedSubgoals: state.system1.completedSubgoals,
    recentTicks: recentTickHistory,
    replanReason,
    apiKey: runtimeOpenRouterKey,
    model: config.system1Model,
    signal,
  };

  const res = useLiveOpenRouter
    ? await callMuseEmberOrchestrator(params)
    : runMockMuseEmberOrchestrator(params);

  state.system1.replanCount += 1;
  state.system1.lastLatencyMs = res.latencyMs;
  state.system1.lastEngine = res.engine;
  state.system1.lastModel = res.model;
  state.system1.activePlan = res.plan;
  state.system2.subgoalTicks = 0;
  state.system2.reachedStreak = 0;

  recordModelUsage({
    system: 'S1',
    model: res.model,
    label: res.plan.taskComplete ? 'task_complete' : res.plan.subgoalId,
    latencyMs: res.latencyMs,
    costInfo: res.costInfo,
  });

  addLog(
    'ok',
    `[System 1] Ready in ${res.latencyMs} ms ($${(res.costInfo?.usd || 0).toFixed(5)}) -> ${res.plan.taskComplete ? 'TASK COMPLETE' : res.plan.subgoalId}: ` +
    `${res.plan.subgoalDescription} (${res.plan.questionStats.totalQuestions} Decisions 2 questions compiled)`
  );
  emitState();
  return res.plan;
}

const recentTickHistory = [];

function computeMovesFromSystem2(decision, plan) {
  const cp = plan.controlParams || {};
  const maxStep = clamp(Number(config.maxStepMm) || 4.5, 0.6, 8.0);
  const tolDeg = Number(cp.toleranceDeg ?? 1.5);
  const tolMm = Number(cp.toleranceMm ?? 4.0);
  const topOnly = Boolean(cp.topOnly);

  const posErrNorm = Math.hypot(...(decision.posErrMm || [0, 0, 0]));
  const maxRotErr = Math.max(
    Math.abs(decision.rotErrDeg?.[0] ?? 0),
    Math.abs(decision.rotErrDeg?.[1] ?? 0)
  );
  const tensionOk = state.tensionSummary.probedCount < 4 || state.tensionSummary.balanced || (decision.tensionBalanced?.prob ?? 1) >= 0.65;
  const sensorReached = posErrNorm <= tolMm && maxRotErr <= tolDeg && tensionOk;

  if ((decision.goalReached.prob >= 0.72 && tensionOk) || sensorReached) {
    return {
      moves: [],
      safe: true,
      reached: true,
      reason: sensorReached
        ? `Subgoal reached (rotErr=${maxRotErr.toFixed(1)}°, posErr=${posErrNorm.toFixed(1)}mm, tension=${state.tensionSummary.avgPct ?? '—'}%)`
        : `Subgoal reached (prob=${decision.goalReached.prob.toFixed(2)})`,
    };
  }

  // Strictly obey Gemini Decisions 2's chosen motor actions (`reel_in` / `let_out` / `hold`),
  // with brisk proportional magnitude up to maxStep (4.5 mm) tapering smoothly near 0!
  const scoreFrac = clamp(Number(decision.stepScale.score) / 3.0, 0.35, 1.0);
  const tickCapMm = clamp(Number((maxStep * scoreFrac).toFixed(2)), 0.6, maxStep);
  const moves = [];
  for (const m of decision.motors) {
    if (topOnly && m.layer === 'BOT') continue;
    if (m.choice === 'hold') continue;
    if (m.choiceProb < config.minConfidence) continue;
    const sign = m.choice === 'reel_in' ? 1 : m.choice === 'let_out' ? -1 : 0;
    if (!sign) continue;
    const rawComb = Math.abs(Number(m.combinedReelInMm ?? m.desiredReelInMm) || 0);
    const propMm = rawComb > 0 ? clamp(rawComb * 0.72, 0.5, tickCapMm) : tickCapMm;
    const mm = Number((sign * propMm * clamp(m.choiceProb, 0.7, 1.0)).toFixed(2));
    if (Math.abs(mm) >= 0.3) {
      moves.push({ motorId: m.id, corner: m.corner, mmSigned: mm, choice: m.choice, prob: m.choiceProb });
    }
  }
  return {
    moves,
    safe: true,
    reached: moves.length === 0 && sensorReached,
    reason: moves.length ? `Running ${moves.length}/8 motors (cap ${tickCapMm} mm)` : 'All motors held',
  };
}

// System 2: Single high-frequency decision & motor execution tick
async function runSystem2Tick(signal = null) {
  await pollPhoneHub();
  if (state.mode === 'LIVE' && config.requireLiveImuInLiveMode && !state.phone.imuOnline) {
    for (let retry = 0; retry < 6 && !state.phone.imuOnline; retry++) {
      if (signal && signal.aborted) break;
      await sleep(500);
      await pollPhoneHub();
    }
  }
  if (state.mode === 'LIVE' && config.requireLiveImuInLiveMode && !state.phone.imuOnline) {
    throw new Error('Phone IMU (:8789) is offline. Connect your phone in the cradle or switch to SIM.');
  }
  if (!state.system1.activePlan) {
    await runSystem1Plan('initial_plan', signal);
  }
  const plan = state.system1.activePlan;
  if (plan.taskComplete) return { taskComplete: true, reached: true, moves: [] };

  state.phase = 'SYSTEM2_LOOP';
  emitState();

  const useCloudS2 = config.system2Engine === 'gemini-decision-2';
  // For Cloud Decisions 2 turbo speed: only upload JPEG when near-level (<3 deg) for visual confirmation;
  // during pure IMU leveling, text-only Decisions 2 cuts API latency ~2x! (System 1 ALWAYS gets the full photo.)
  const needImgForS2 = useCloudS2 && Math.max(Math.abs(state.phone.imu.roll), Math.abs(state.phone.imu.pitch)) <= 3.0;
  const frame = needImgForS2 ? await fetchCameraFrameBase64() : { data: null };
  const sgByMotor = Object.fromEntries(state.motors.map((m) => [m.id, m.sgResult]));
  const s2Params = {
    plan,
    poseMm: state.poseMm,
    imu: state.phone.imu,
    vision: state.phone.vision,
    imageBase64: frame.data,
    includeImage: needImgForS2,
    sgByMotor,
    targetTensionPct: config.targetTensionPct,
    recentTicks: recentTickHistory,
    apiKey: resolveDualGeminiKey(runtimeGeminiKey),
    model: config.system2Model,
    signal,
  };

  const decision = useCloudS2
    ? await callSystem2Decision2(s2Params)
    : evaluateMockSystem2(s2Params);

  state.system2.tickCount += 1;
  state.system2.subgoalTicks += 1;
  state.system2.lastLatencyMs = decision.latencyMs;
  state.system2.lastDecision = decision;
  state.system2.lastError = null;

  recordModelUsage({
    system: 'S2',
    model: decision.model,
    label: `tick #${state.system2.tickCount}`,
    latencyMs: decision.latencyMs,
    costInfo: decision.costInfo,
  });

  const action = computeMovesFromSystem2(decision, plan);
  if (action.reached) state.system2.reachedStreak += 1;
  else state.system2.reachedStreak = 0;

  for (const m of decision.motors) {
    const row = state.motors.find((x) => x.id === m.id);
    const mv = action.moves.find((x) => x.motorId === m.id);
    if (row) {
      row.choice = m.choice;
      row.confidence = m.confidence;
      row.choiceProb = m.choiceProb;
      row.desiredReelInMm = m.desiredReelInMm;
      row.tensionBiasMm = m.tensionBiasMm ?? 0;
      row.combinedReelInMm = m.combinedReelInMm ?? m.desiredReelInMm;
      row.probabilities = m.probabilities;
      row.lastMm = mv ? mv.mmSigned : 0;
    }
  }

  if (action.moves.length > 0) {
    state.phase = 'MOVING';
    emitState();
    const moveRes = await rig.reelCables(
      {
        moves: action.moves.map((mv) => ({ motorId: mv.motorId, mmSigned: mv.mmSigned })),
        feedMmS: config.feedMmS,
        sampleSg: true,
      },
      { signal }
    );
    updateTensionSummaryFromRig(moveRes?.sgByMotor);
    updatePoseEstimateFromMoves(action.moves);
    await sleep(state.mode === 'SIM' ? 60 : config.settleMs);
    await pollPhoneHub();
  }

  const movedSummary = action.moves.map((mv) => `M${mv.motorId}:${mv.mmSigned > 0 ? '+' : ''}${mv.mmSigned}mm`).join(' ');
  const rec = {
    at: new Date().toISOString(),
    tick: state.system2.tickCount,
    subgoalId: plan.subgoalId,
    rollDeg: state.phone.imu.roll,
    pitchDeg: state.phone.imu.pitch,
    poseMm: state.poseMm.slice(),
    goalReachedProb: decision.goalReached.prob,
    isSafeProb: decision.isSafe.prob,
    stepScale: decision.stepScale.score,
    latencyMs: decision.latencyMs,
    movedSummary: movedSummary || 'hold',
  };
  recentTickHistory.push(rec);
  if (recentTickHistory.length > 40) recentTickHistory.shift();
  try { fs.appendFileSync(HISTORY_PATH, JSON.stringify(rec) + '\n', 'utf8'); } catch {}

  addLog(
    action.reached ? 'ok' : 'info',
    `[System 2 #${rec.tick} · ${decision.latencyMs}ms] roll=${rec.rollDeg.toFixed(1)}° pitch=${rec.pitchDeg.toFixed(1)}° ` +
    `pose=[${rec.poseMm.map((v) => v.toFixed(1)).join(',')}] goalP=${rec.goalReachedProb.toFixed(2)} -> ${rec.movedSummary}`
  );
  emitState();
  return { taskComplete: false, ...action, decision };
}

async function runDualSystemLoop() {
  if (state.running) return;
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  if (!state.startAnchor.marked) {
    await markTensionedCenter();
  }

  state.running = true;
  resetSessionUsage();
  state.system1.completedSubgoals = [];
  state.system1.replanCount = 0;
  state.system1.activePlan = null;
  state.system2.tickCount = 0;
  state.system2.subgoalTicks = 0;
  state.system2.reachedStreak = 0;
  recentTickHistory.length = 0;
  loopAbort = new AbortController();
  const signal = loopAbort.signal;

  try {
    // Capture initial live StallGuard4 tensions across all 8 motors before System 1 plans!
    await probeAllTensions(signal).catch(() => {});
    let plan = await runSystem1Plan('initial_plan', signal);
    while (state.running && !signal.aborted && state.system2.tickCount < config.maxTotalTicks) {
      if (plan.taskComplete) {
        state.phase = 'DONE';
        addLog('ok', `=== DUAL-SYSTEM GOAL COMPLETE: ${plan.planSummary} ===`);
        break;
      }

      const tickRes = await runSystem2Tick(signal);

      const maxSubTicks = plan.controlParams?.maxTicksBeforeReplan || 6;
      const subgoalDone = state.system2.reachedStreak >= 2 || (tickRes.reached && tickRes.moves.length === 0);
      if (subgoalDone) {
        state.system1.completedSubgoals.push({
          subgoalId: plan.subgoalId,
          subgoalDescription: plan.subgoalDescription,
          ticks: state.system2.subgoalTicks,
          at: new Date().toISOString(),
        });
        plan = await runSystem1Plan('subgoal_reached', signal);
      } else if (state.system2.subgoalTicks >= maxSubTicks) {
        plan = await runSystem1Plan('periodic_long_horizon_replan', signal);
      }
    }
    if (state.phase !== 'DONE' && state.phase !== 'STOPPED') {
      state.phase = signal.aborted ? 'STOPPED' : 'DONE';
    }
  } catch (err) {
    if (signal.aborted || err.name === 'AbortError' || err.aborted) {
      state.phase = 'STOPPED';
      addLog('warn', 'Dual-system loop stopped.');
    } else {
      state.phase = 'ERROR';
      state.system1.lastError = err.message;
      addLog('error', `Loop error: ${err.message}`);
    }
  } finally {
    state.running = false;
    loopAbort = null;
    emitState();
  }
}

let manualWatchdog = null;
let manualActive = false;

function clearManualDirs(silent = false) {
  if (manualWatchdog) { clearTimeout(manualWatchdog); manualWatchdog = null; }
  const wasActive = manualActive;
  manualActive = false;
  for (const m of state.motors) m.manualDir = 0;
  try { rig.setManualDirs({}, state.manualFeedMmS); } catch {}
  if (wasActive && !silent) emitState();
}

function stopLoop() {
  if (loopAbort) loopAbort.abort();
  state.running = false;
  clearManualDirs(true);
  try { rig.stopMotion(); } catch {}
  state.phase = 'STOPPED';
  emitState();
}

async function emergencyStop() {
  stopLoop();
  try { await rig.estop(); } catch {}
  for (const m of state.motors) m.held = false;
  state.armed = state.mode === 'SIM';
  state.phase = 'STOPPED';
  addLog('warn', 'EMERGENCY STOP — all 8 motors stopped and released!');
  emitState();
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 256 * 1024) { req.destroy(); reject(new Error('Body too large')); }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = u.pathname;
  try {
    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(state)}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (p === '/api/state' && req.method === 'GET') {
      await pollPhoneHub();
      return sendJson(res, 200, state);
    }

    if (p === '/api/frame.jpg' && req.method === 'GET') {
      const f = await fetchCameraFrameBase64();
      if (!f.data) return sendJson(res, 404, { error: 'No camera frame available' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      res.end(Buffer.from(f.data, 'base64'));
      return;
    }

    if (p === '/api/config' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.userGoal != null) state.userGoal = String(b.userGoal).trim() || state.userGoal;
      if (b.system1Engine) config.system1Engine = String(b.system1Engine);
      if (b.system1Model) config.system1Model = String(b.system1Model).trim();
      if (b.system2Engine) config.system2Engine = String(b.system2Engine);
      if (b.targetTensionPct != null) {
        config.targetTensionPct = clamp(Math.round(Number(b.targetTensionPct)), 0, 100);
        updateTensionSummaryFromRig();
      }
      if (b.maxStepMm != null) config.maxStepMm = clamp(Number(b.maxStepMm) || 4.5, 0.6, 8.0);
      if (b.feedMmS != null) config.feedMmS = clamp(Number(b.feedMmS) || 30, 6, 55);
      if (b.settleMs != null) config.settleMs = clamp(Number(b.settleMs) || 120, 40, 1000);
      if (b.minConfidence != null) config.minConfidence = clamp(Number(b.minConfidence) || 0.55, 0.35, 0.95);
      if (b.simTilt && state.mode === 'SIM') {
        state.simState.roll = clamp(Number(b.simTilt.roll ?? state.simState.roll), -25, 25);
        state.simState.pitch = clamp(Number(b.simTilt.pitch ?? state.simState.pitch), -25, 25);
        await pollPhoneHub();
      }
      emitState();
      return sendJson(res, 200, { ok: true, state });
    }

    if (p === '/api/keys' && req.method === 'POST') {
      const b = await readBody(req);
      saveKeysToLocalEnv({ openRouterKey: b.openRouterKey, geminiKey: b.geminiKey });
      if (b.openRouterKey) config.system1Engine = 'muse-ember-openrouter';
      if (b.geminiKey) config.system2Engine = 'gemini-decision-2';
      addLog('ok', 'API key(s) saved locally to gitignored .env.');
      emitState();
      return sendJson(res, 200, { ok: true, keys: state.keys });
    }

    if (p === '/api/mode' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop loop before switching mode' });
      const b = await readBody(req);
      const wantSim = String(b.mode || 'SIM').toUpperCase() !== 'LIVE';
      await connectRig(wantSim);
      return sendJson(res, 200, { ok: true, state });
    }

    if (p === '/api/arm' && req.method === 'POST') {
      const b = await readBody(req);
      state.armed = Boolean(b.armed);
      addLog(state.armed ? 'warn' : 'info', state.armed ? 'LIVE motors ARMED.' : 'LIVE motors DISARMED.');
      emitState();
      return sendJson(res, 200, { ok: true, armed: state.armed });
    }

    if (p === '/api/hold' && req.method === 'POST') {
      const b = await readBody(req);
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      const on = Boolean(b.on);
      await rig.holdAll(on);
      for (const m of state.motors) m.held = on;
      addLog('info', on ? 'All 8 motors LOCKED (HOLD ON).' : 'All 8 motors FREE (ready for hand tensioning in center).');
      emitState();
      return sendJson(res, 200, { ok: true, held: on });
    }

    if (p === '/api/manual/dirs' && req.method === 'POST') {
      const b = await readBody(req);
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop autonomous loop before manual key jogging' });
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      if (b.feedMmS != null && Number.isFinite(Number(b.feedMmS))) {
        state.manualFeedMmS = clamp(Number(b.feedMmS), 4, 40);
      }
      const rawDirs = (b.dirs && typeof b.dirs === 'object') ? b.dirs : {};
      const cleanDirs = {};
      let any = false;
      for (const m of state.motors) {
        const v = Number(rawDirs[m.id] ?? rawDirs[String(m.id)] ?? 0);
        const d = v > 0 ? 1 : (v < 0 ? -1 : 0);
        m.manualDir = d;
        if (d !== 0) {
          cleanDirs[m.id] = d;
          any = true;
        }
      }
      if (any && !manualActive) {
        // Ensure all 8 motors are held so unselected cables never drop during manual center tensioning
        try {
          await rig.holdAll(true);
          for (const m of state.motors) m.held = true;
        } catch {}
      }
      manualActive = any;
      rig.setManualDirs(cleanDirs, state.manualFeedMmS);
      if (manualWatchdog) { clearTimeout(manualWatchdog); manualWatchdog = null; }
      if (any) {
        manualWatchdog = setTimeout(() => clearManualDirs(false), 650);
      }
      emitState();
      return sendJson(res, 200, { ok: true, active: any, dirs: cleanDirs, feedMmS: state.manualFeedMmS });
    }

    if (p === '/api/mark-center' && req.method === 'POST') {
      const anchor = await markTensionedCenter();
      return sendJson(res, 200, { ok: true, startAnchor: anchor, state });
    }

    if (p === '/api/run/plan' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.userGoal) state.userGoal = String(b.userGoal).trim();
      const plan = await runSystem1Plan('manual_replan');
      state.phase = 'IDLE';
      emitState();
      return sendJson(res, 200, { ok: true, plan, state });
    }

    if (p === '/api/run/step' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Loop already running' });
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      const r = await runSystem2Tick();
      state.phase = 'IDLE';
      emitState();
      return sendJson(res, 200, { ok: true, result: r, state });
    }

    if (p === '/api/run/start' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.userGoal) state.userGoal = String(b.userGoal).trim();
      if (b.system1Engine) config.system1Engine = String(b.system1Engine);
      if (b.system2Engine) config.system2Engine = String(b.system2Engine);
      runDualSystemLoop().catch(() => {});
      return sendJson(res, 200, { ok: true, started: true, state });
    }

    if (p === '/api/run/stop' && req.method === 'POST') {
      stopLoop();
      return sendJson(res, 200, { ok: true, state });
    }

    if (p === '/api/tension/probe' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop loop before manual tension probe' });
      const sum = await probeAllTensions();
      return sendJson(res, 200, { ok: true, tensionSummary: sum, state });
    }

    if (p === '/api/usage/reset' && req.method === 'POST') {
      resetSessionUsage();
      emitState();
      return sendJson(res, 200, { ok: true, usage: state.usage });
    }

    if (p === '/api/estop' && req.method === 'POST') {
      await emergencyStop();
      return sendJson(res, 200, { ok: true, state });
    }

    const filePath = path.join(ROOT, p === '/' ? 'index.html' : path.basename(p));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err.message });
  }
});

const hubPollTimer = setInterval(() => {
  if (!state.running) {
    pollPhoneHub().then(() => emitState()).catch(() => {});
  }
}, 1000);

const ssePingTimer = setInterval(() => {
  for (const res of sseClients) {
    try { res.write(': ping\n\n'); } catch { sseClients.delete(res); }
  }
}, 15000);

async function shutdown() {
  clearInterval(hubPollTimer);
  clearInterval(ssePingTimer);
  stopLoop();
  try { await rig.disconnect(); } catch {}
  if (hubProc) { try { hubProc.kill(); } catch {} }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, async () => {
  console.log(`CDPR Dual-System Controller (Muse Ember + Gemini Decisions 2) at http://${HOST}:${PORT}/ [${state.mode}]`);
  await ensurePhoneHubRunning();
  await pollPhoneHub();
  if (state.mode === 'SIM') {
    await connectRig(true).catch(() => {});
  } else {
    await connectRig(false).catch(() => {});
  }
});
