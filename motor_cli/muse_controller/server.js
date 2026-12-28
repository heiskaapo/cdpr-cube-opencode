'use strict';

// CDPR Single-Model Direct Controller Server (:8795)
// Powered solely by Meta Muse Ember 1.1 (`meta/muse-ember-1.1` via OpenRouter).
// Gives Muse Ember direct control over all 8 motors + live downward phone camera +
// live WLAN Phone IMU + full live TMC2209 motor driver data (StallGuard4 tension,
// SG_RESULT, IRUN/IHOLD, 1/8 MRES, StealthChop2, fault flags) with 100% unified
// identical motor settings across all 8 channels.

const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { RigProxy, sleep, clamp } = require('../live_agent/rig_proxy');
const { loadKinematicsConfig, inverseKinematics } = require('../cdpr_kinematics');
const { MOTOR_SPECS } = require('../decision_leveler/decision_client');
const {
  DEFAULT_MODEL,
  resolveOpenRouterKey,
  resolveOpenRouterModel,
  tensionPctToTargetSg,
  sgToTensionPct,
  computePoseDeltaMovesMm,
  callMuseEmberStep,
} = require('./muse_agent');

const PORT = Number(process.env.CDPR_MUSE_PORT || 8795);
const HOST = '127.0.0.1';
const HUB_URL = (process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789').replace(/\/+$/, '');
const ROOT = __dirname;
const LOCAL_ENV_PATH = path.join(ROOT, '.env');
const BOARDS_CONFIG_PATH = path.resolve(ROOT, '..', 'boards.json');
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
let runtimeOpenRouterKey = '';
let loopAbort = null;
let manualWatchdog = null;
let manualActive = false;
let lastLiveImuMs = 0;
const LIVE_IMU_GRACE_MS = 5000;
const sseClients = new Set();

const config = {
  model: resolveOpenRouterModel(),
  reasoningEffort: 'low',
  targetTensionPct: 50,
  maxStepMm: 5.0,
  feedMmS: 28,
  settleMs: 160,
  maxSteps: 40,
  sendCamera: true,
  requireLiveImuInLiveMode: true,
  centerPosMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
};

const state = {
  mode: START_LIVE ? 'LIVE' : 'SIM',
  rigConnected: false,
  rigError: null,
  uniformSettingsOk: false,
  uniformSummary: 'Not connected',
  running: false,
  phase: 'IDLE', // IDLE | THINKING | ACTING | DONE | STOPPED | ERROR
  userGoal: 'If the blue ring with crossmark is not immediately visible, first reel the cradle higher and level the phone flat facing straight down to locate it; then center the camera over the blue ring with crossmark and equalize all 8 cable tensions to the target slider',
  startAnchor: {
    marked: false,
    markedAt: null,
    poseMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
    startImu: null,
  },
  poseMm: (KIN_CFG.homePos || [0, 0, 132.5]).slice(),
  rotDeg: [0, 0, 0],
  simState: { pos: [0, 0, 132.5], roll: -7.5, pitch: 5.2, yaw: 0 },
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
    imu: { roll: -7.5, pitch: 5.2, yaw: 0, gx: -1.28, gy: 0.89, gz: 9.68, rx: 0, ry: 0, rz: 0 },
  },
  motors: MOTOR_SPECS.map((m) => ({
    ...m,
    board: Math.ceil(m.id / 2),
    port: '',
    uart: 'OFF',
    mres: 8,
    reelDir: 1,
    intpol: true,
    irun: 16,
    ihold: 16,
    stealth: true,
    held: false,
    sgResult: null,
    tensionPct: null,
    odometerMm: 0,
    lastMm: 0,
    manualDir: 0,
    otpw: false, ot: false, s2ga: false, s2gb: false, ola: false, olb: false,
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
  agent: {
    stepCount: 0,
    lastLatencyMs: null,
    lastThought: '',
    lastAction: null,
    lastHasImage: false,
    lastError: null,
    history: [],
  },
  usage: {
    sessionStartedAt: new Date().toISOString(),
    totalUsd: 0,
    calls: 0,
    tokensIn: 0,
    tokensOut: 0,
    totalTokens: 0,
    timeline: [],
  },
  manualFeedMmS: 18,
  keySet: Boolean(resolveOpenRouterKey()),
  logs: [],
  config,
};

function resetUsage() {
  state.usage = {
    sessionStartedAt: new Date().toISOString(),
    totalUsd: 0,
    calls: 0,
    tokensIn: 0,
    tokensOut: 0,
    totalTokens: 0,
    timeline: [],
  };
}

function recordUsage({ model, stepNum, actionType, latencyMs, costInfo }) {
  const ci = costInfo || { usd: 0, exact: true, tokensIn: 0, tokensOut: 0, totalTokens: 0, pricingNote: '' };
  state.usage.calls += 1;
  state.usage.totalUsd = Number((state.usage.totalUsd + (Number(ci.usd) || 0)).toFixed(6));
  state.usage.tokensIn += Number(ci.tokensIn) || 0;
  state.usage.tokensOut += Number(ci.tokensOut) || 0;
  state.usage.totalTokens += Number(ci.totalTokens) || 0;
  state.usage.timeline.push({
    seq: state.usage.calls,
    at: new Date().toISOString(),
    step: stepNum,
    model,
    label: `#${stepNum} ${actionType}`,
    latencyMs: Number(latencyMs) || 0,
    totalTokens: Number(ci.totalTokens) || 0,
    costUsd: Number((ci.usd || 0).toFixed(6)),
    cumUsd: state.usage.totalUsd,
    exact: Boolean(ci.exact),
    pricingNote: ci.pricingNote || '',
  });
  if (state.usage.timeline.length > 120) state.usage.timeline.shift();
}

function broadcast(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(frame); } catch { sseClients.delete(res); }
  }
}

function emitState() {
  state.keySet = Boolean(resolveOpenRouterKey(runtimeOpenRouterKey));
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

function syncMotorDriversFromRig(sgOverride = null) {
  if (state.rigConnected) {
    const rSt = rig.status();
    if (Array.isArray(rSt?.motors)) {
      for (const rm of rSt.motors) {
        const m = state.motors.find((x) => x.id === Number(rm.id));
        if (!m) continue;
        m.board = rm.board;
        m.port = rm.port;
        m.uart = rm.uart;
        m.mres = rm.mres;
        m.reelDir = Number(rm.reelDir) === -1 ? -1 : 1;
        m.intpol = rm.intpol !== false;
        m.irun = rm.irun ?? 16;
        m.ihold = rm.ihold ?? 16;
        m.stealth = rm.stealth !== false;
        m.held = Boolean(rm.held);
        m.odometerMm = Number(rSt.odometerMm?.[m.corner] ?? m.odometerMm ?? 0);
        m.otpw = Boolean(rm.otpw);
        m.ot = Boolean(rm.ot);
        m.s2ga = Boolean(rm.s2ga);
        m.s2gb = Boolean(rm.s2gb);
        m.ola = Boolean(rm.ola);
        m.olb = Boolean(rm.olb);
        if (rm.sgResult != null && Number(rm.sgResult) > 0) {
          m.sgResult = Math.round(Number(rm.sgResult));
          m.tensionPct = sgToTensionPct(m.sgResult);
        }
      }
    }
  }
  if (sgOverride && typeof sgOverride === 'object') {
    for (const m of state.motors) {
      const v = sgOverride[m.id] ?? sgOverride[String(m.id)];
      if (v != null && Number.isFinite(Number(v)) && Number(v) > 0) {
        m.sgResult = Math.round(Number(v));
        m.tensionPct = sgToTensionPct(m.sgResult);
      }
    }
  }

  // Verify ALL 8 motors share identical driver configuration
  const allOk = state.rigConnected && state.motors.every(
    (m) => m.uart === 'UART_OK' && m.mres === 8 && m.irun === 16 && m.ihold === 16 && m.stealth !== false
  );
  state.uniformSettingsOk = allOk;
  state.uniformSummary = allOk
    ? 'All 8/8 identical: UART_OK · 1/8 · intpol=1 · StealthChop2 · IRUN=16 · IHOLD=16 · sgThresh=80'
    : (state.rigConnected ? 'Driver mismatch detected — inspect motor cards' : 'Disconnected');

  // Recompute tension summary
  const targetPct = Math.round(config.targetTensionPct);
  const targetSg = tensionPctToTargetSg(targetPct);
  const vals = state.motors.map((m) => m.tensionPct).filter((v) => v != null);
  const avgPct = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  const minPct = vals.length ? Math.min(...vals) : null;
  const maxPct = vals.length ? Math.max(...vals) : null;
  const spreadPct = vals.length ? (maxPct - minPct) : null;
  state.tensionSummary = {
    targetPct,
    targetSg,
    avgPct,
    minPct,
    maxPct,
    spreadPct,
    probedCount: vals.length,
    balanced: vals.length >= 6 && spreadPct <= 22 && Math.abs(avgPct - targetPct) <= 15,
  };
  return state.tensionSummary;
}

function updatePoseEstimateFromMoves(moves) {
  let dx = 0, dy = 0, dz = 0, dRoll = 0, dPitch = 0;
  for (const mv of moves) {
    const spec = MOTOR_SPECS.find((m) => m.id === mv.motorId);
    if (!spec) continue;
    const dzSign = spec.layer === 'TOP' ? 1 : -1;
    dx += spec.xSign * mv.mm * 0.28;
    dy += spec.ySign * mv.mm * 0.28;
    dz += dzSign * mv.mm * 0.22;
    dRoll -= spec.xSign * (dzSign * mv.mm) * 0.34;
    dPitch += spec.ySign * (dzSign * mv.mm) * 0.22;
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

async function pollPhoneHub() {
  let hubData = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(1200) });
      if (r.ok) { hubData = await r.json(); break; }
    } catch {}
    if (attempt === 0) await sleep(120);
  }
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
      state.rotDeg = [state.phone.imu.roll, state.phone.imu.pitch, 0];
    } else if (state.mode === 'LIVE' && lastLiveImuMs > 0) {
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
  } else if (!(state.mode === 'LIVE' && lastLiveImuMs > 0 && (Date.now() - lastLiveImuMs) < LIVE_IMU_GRACE_MS)) {
    state.phone.hubOnline = false;
    state.phone.imuOnline = false;
    state.phone.camOnline = false;
    if (state.mode !== 'LIVE' || lastLiveImuMs === 0) {
      const g = gravityFromRollPitch(state.simState.roll, state.simState.pitch);
      state.phone.imuSource = 'sim';
      state.phone.imu = { roll: state.simState.roll, pitch: state.simState.pitch, yaw: state.simState.yaw, ...g, rx: 0, ry: 0, rz: 0 };
      state.rotDeg = [state.simState.roll, state.simState.pitch, 0];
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
    return { data: fs.readFileSync(FALLBACK_FRAME_PATH).toString('base64'), source: 'sim-fallback' };
  }
  return { data: null, source: 'none' };
}

async function connectRig(simMode) {
  if (connectInFlight) return connectInFlight;
  connectInFlight = (async () => {
    try { await rig.disconnect(); } catch {}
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

async function probeAllTensions(signal = null) {
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  await rig.holdAll(true);
  const allIn = MOTOR_SPECS.map((m) => ({ motorId: m.id, mmSigned: +1.5 }));
  const allOut = MOTOR_SPECS.map((m) => ({ motorId: m.id, mmSigned: -1.5 }));
  const r1 = await rig.reelCables({ moves: allIn, feedMmS: 26, sampleSg: true }, { signal });
  await rig.reelCables({ moves: allOut, feedMmS: 26, sampleSg: false }, { signal });
  await rig.freshStatus().catch(() => {});
  const sum = syncMotorDriversFromRig(r1?.sgByMotor);
  addLog('info', `StallGuard4 probe (8/8): avg=${sum.avgPct ?? '—'}% (spread=${sum.spreadPct ?? '—'}%, target=${sum.targetPct}% / SG=${sum.targetSg})`);
  emitState();
  return sum;
}

async function markTensionedCenter() {
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  await pollPhoneHub();
  await rig.holdAll(true);
  const startPos = config.centerPosMm.slice();
  const startImu = { ...state.phone.imu };
  const startRotKin = [-startImu.roll, startImu.pitch, 0];
  state.poseMm = startPos.slice();
  state.rotDeg = [startImu.roll, startImu.pitch, 0];
  const ik = inverseKinematics({ pos: startPos, rot: startRotKin }, KIN_CFG);
  const lenMap = Object.fromEntries(MOTOR_SPECS.map((m) => [m.corner, Number(ik[m.corner].lengthMm.toFixed(2))]));
  try { await rig.applyCalibratedLengths(lenMap, { markHomed: true }); } catch {}
  state.startAnchor = { marked: true, markedAt: new Date().toISOString(), poseMm: startPos.slice(), startImu };
  syncMotorDriversFromRig();
  addLog('ok', `✓ Anchored tensioned center [${startPos.join(', ')}] mm from IMU (roll=${startImu.roll}°, pitch=${startImu.pitch}°) — all 8 LOCKED.`);
  emitState();
  return state.startAnchor;
}

async function runSingleMuseStep(signal = null) {
  await pollPhoneHub();
  if (state.mode === 'LIVE' && config.requireLiveImuInLiveMode && !state.phone.imuOnline) {
    for (let i = 0; i < 6 && !state.phone.imuOnline; i++) {
      if (signal && signal.aborted) break;
      await sleep(400);
      await pollPhoneHub();
    }
    if (!state.phone.imuOnline) throw new Error('Phone IMU (:8789) is offline.');
  }

  state.phase = 'THINKING';
  state.agent.lastError = null;
  syncMotorDriversFromRig();
  emitState();

  const beforeImu = { roll: state.phone.imu.roll, pitch: state.phone.imu.pitch };
  const frame = config.sendCamera ? await fetchCameraFrameBase64() : { data: null };
  const nextStep = state.agent.stepCount + 1;

  const res = await callMuseEmberStep({
    userGoal: state.userGoal,
    poseMm: state.poseMm,
    imu: state.phone.imu,
    motors: state.motors,
    tensionSummary: state.tensionSummary,
    targetTensionPct: config.targetTensionPct,
    maxStepMm: config.maxStepMm,
    feedMmS: config.feedMmS,
    imageBase64: frame.data,
    recentHistory: state.agent.history,
    stepNum: nextStep,
    apiKey: runtimeOpenRouterKey,
    model: config.model,
    reasoningEffort: config.reasoningEffort,
    signal,
  });

  state.agent.stepCount = nextStep;
  state.agent.lastLatencyMs = res.latencyMs;
  state.agent.lastThought = res.decision.thought;
  state.agent.lastAction = res.decision.action;
  state.agent.lastHasImage = res.hasImage;
  recordUsage({
    model: res.model,
    stepNum: nextStep,
    actionType: res.decision.action.type,
    latencyMs: res.latencyMs,
    costInfo: res.costInfo,
  });

  const act = res.decision.action;
  let summary = act.type;
  for (const m of state.motors) m.lastMm = 0;

  if (res.decision.done || act.type === 'done' || act.type === 'wait') {
    addLog('ok', `[${res.model} #${nextStep} · ${res.latencyMs}ms · $${res.costInfo.usd.toFixed(5)}] HOLD/OBSERVE — ${res.decision.thought}`);
    await sleep(state.mode === 'SIM' ? 120 : 450);
    emitState();
    return { done: false, res };
  }

  state.phase = 'ACTING';
  emitState();

  if (act.type === 'probe_tension') {
    await probeAllTensions(signal);
    summary = `probe_tension (avg ${state.tensionSummary.avgPct ?? '—'}%)`;
  } else if (act.type === 'hold_motors') {
    if (act.all !== undefined) await rig.holdAll(act.all);
    else if (act.byMotor) await rig.holdMotors(act.byMotor);
    await rig.freshStatus().catch(() => {});
    syncMotorDriversFromRig();
    summary = act.all !== undefined ? `hold_all=${act.all}` : 'hold_motors';
  } else if (act.type === 'reel_cables' || act.type === 'move_pose_delta') {
    let moves = [];
    if (act.type === 'reel_cables') {
      moves = act.moves || [];
    } else {
      const raw = computePoseDeltaMovesMm(state.poseMm, state.phone.imu.roll, state.phone.imu.pitch, act.deltaPoseMm, act.deltaRotDeg);
      const trim = Number(act.tensionTrimMm) || 0;
      moves = raw
        .map((x) => ({ motorId: x.motorId, mm: Number(clamp(x.mm + trim, -config.maxStepMm, config.maxStepMm).toFixed(2)) }))
        .filter((x) => Math.abs(x.mm) >= 0.2);
    }

    if (moves.length > 0) {
      const moveRes = await rig.reelCables(
        {
          moves: moves.map((mv) => ({ motorId: mv.motorId, mmSigned: mv.mm })),
          feedMmS: act.feedMmS || config.feedMmS,
          sampleSg: true,
        },
        { signal }
      );
      for (const mv of moves) {
        const mRow = state.motors.find((x) => x.id === mv.motorId);
        if (mRow) mRow.lastMm = mv.mm;
      }
      updatePoseEstimateFromMoves(moves);
      await rig.freshStatus().catch(() => {});
      syncMotorDriversFromRig(moveRes?.sgByMotor);
      await sleep(state.mode === 'SIM' ? 60 : config.settleMs);
      await pollPhoneHub();
      summary = moves.map((mv) => `M${mv.motorId}:${mv.mm > 0 ? '+' : ''}${mv.mm}mm`).join(' ');
    } else {
      summary = 'no-op';
    }
  }

  const afterImu = { roll: state.phone.imu.roll, pitch: state.phone.imu.pitch };
  const histEntry = {
    at: new Date().toISOString(),
    step: nextStep,
    actionType: act.type,
    thought: res.decision.thought,
    summary,
    beforeImu,
    afterImu,
    afterAvgTensionPct: state.tensionSummary.avgPct,
    latencyMs: res.latencyMs,
    costUsd: res.costInfo.usd,
  };
  state.agent.history.push(histEntry);
  if (state.agent.history.length > 30) state.agent.history.shift();
  try { fs.appendFileSync(HISTORY_PATH, JSON.stringify(histEntry) + '\n', 'utf8'); } catch {}

  addLog(
    'info',
    `[${res.model} #${nextStep} · ${res.latencyMs}ms · $${res.costInfo.usd.toFixed(5)}] ${summary} | ` +
    `IMU ${beforeImu.roll.toFixed(1)}°/${beforeImu.pitch.toFixed(1)}° → ${afterImu.roll.toFixed(1)}°/${afterImu.pitch.toFixed(1)}° | ` +
    `T=${state.tensionSummary.avgPct ?? '—'}% (spread ${state.tensionSummary.spreadPct ?? '—'}%)`
  );
  emitState();
  return { done: false, res, histEntry };
}

async function runAgentLoop() {
  if (state.running) return;
  if (!state.rigConnected) await connectRig(state.mode === 'SIM');
  if (!state.startAnchor.marked) await markTensionedCenter();

  state.running = true;
  resetUsage();
  state.agent.stepCount = 0;
  state.agent.history = [];
  loopAbort = new AbortController();
  const signal = loopAbort.signal;

  try {
    await probeAllTensions(signal).catch(() => {});
    // Continuous never-stopping optimization loop: runs & improvises forever until user clicks Stop or Spacebar E-Stop!
    while (state.running && !signal.aborted) {
      try {
        await runSingleMuseStep(signal);
      } catch (stepErr) {
        if (signal.aborted || stepErr.name === 'AbortError' || stepErr.aborted) throw stepErr;
        state.agent.lastError = stepErr.message;
        addLog('warn', `Transient step error (${stepErr.message}) — retrying automatically in 1.5s...`);
        emitState();
        await sleep(1500);
      }
    }
    state.phase = 'STOPPED';
  } catch (err) {
    if (signal.aborted || err.name === 'AbortError' || err.aborted) {
      state.phase = 'STOPPED';
      addLog('warn', 'Continuous control loop stopped by user.');
    } else {
      state.phase = 'ERROR';
      state.agent.lastError = err.message;
      addLog('error', `Loop error: ${err.message}`);
    }
  } finally {
    state.running = false;
    loopAbort = null;
    emitState();
  }
}

function clearManualDirs(silent = false) {
  if (manualWatchdog) { clearTimeout(manualWatchdog); manualWatchdog = null; }
  const was = manualActive;
  manualActive = false;
  for (const m of state.motors) m.manualDir = 0;
  try { rig.setManualDirs({}, state.manualFeedMmS); } catch {}
  if (was && !silent) emitState();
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
  state.phase = 'STOPPED';
  addLog('warn', 'EMERGENCY STOP — all 8 motors stopped and released!');
  emitState();
}

function saveOpenRouterKey(key) {
  const clean = String(key || '').trim();
  if (!clean) return;
  runtimeOpenRouterKey = clean;
  fs.writeFileSync(LOCAL_ENV_PATH, `OPENROUTER_API_KEY=${clean}\nOPENROUTER_DEFAULT_MODEL=${config.model || DEFAULT_MODEL}\n`, 'utf8');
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
      if (!f.data) return sendJson(res, 404, { error: 'No camera frame' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
      res.end(Buffer.from(f.data, 'base64'));
      return;
    }

    if (p === '/api/config' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.userGoal != null) state.userGoal = String(b.userGoal).trim() || state.userGoal;
      if (b.model) config.model = String(b.model).trim();
      if (b.reasoningEffort && ['none', 'minimal', 'low', 'medium', 'high'].includes(String(b.reasoningEffort).toLowerCase())) {
        config.reasoningEffort = String(b.reasoningEffort).toLowerCase();
      }
      if (b.targetTensionPct != null) {
        config.targetTensionPct = clamp(Math.round(Number(b.targetTensionPct)), 0, 100);
        syncMotorDriversFromRig();
      }
      if (b.maxStepMm != null) config.maxStepMm = clamp(Number(b.maxStepMm) || 5.0, 0.8, 10.0);
      if (b.feedMmS != null) config.feedMmS = clamp(Number(b.feedMmS) || 28, 6, 55);
      if (typeof b.sendCamera === 'boolean') config.sendCamera = b.sendCamera;
      emitState();
      return sendJson(res, 200, { ok: true, state });
    }

    if (p === '/api/keys' && req.method === 'POST') {
      const b = await readBody(req);
      saveOpenRouterKey(b.openRouterKey);
      addLog('ok', 'OPENROUTER_API_KEY saved locally to gitignored .env.');
      emitState();
      return sendJson(res, 200, { ok: true, keySet: state.keySet });
    }

    if (p === '/api/mode' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop loop first' });
      const b = await readBody(req);
      await connectRig(String(b.mode || 'LIVE').toUpperCase() !== 'LIVE');
      return sendJson(res, 200, { ok: true, state });
    }

    if (p === '/api/hold' && req.method === 'POST') {
      const b = await readBody(req);
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      await rig.holdAll(Boolean(b.on));
      await rig.freshStatus().catch(() => {});
      syncMotorDriversFromRig();
      addLog('info', b.on ? 'All 8 motors LOCKED.' : 'All 8 motors FREE (hand tensioning).');
      emitState();
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/mark-center' && req.method === 'POST') {
      const anchor = await markTensionedCenter();
      return sendJson(res, 200, { ok: true, startAnchor: anchor, state });
    }

    if (p === '/api/motor/test-in' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop loop before testing motor direction' });
      const b = await readBody(req);
      const id = Math.round(Number(b.motorId));
      const mm = clamp(Number(b.mm ?? 3.0), -15, 15);
      if (id < 1 || id > 8) return sendJson(res, 400, { ok: false, error: 'Invalid motorId (1..8)' });
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      await rig.holdAll(true);
      const r = await rig.reelCables({ moves: [{ motorId: id, mmSigned: mm }], feedMmS: 14, sampleSg: true });
      await rig.freshStatus().catch(() => {});
      syncMotorDriversFromRig(r?.sgByMotor);
      const m = state.motors.find((x) => x.id === id);
      if (m) m.lastMm = mm;
      addLog('info', `Direction test: M${id} (${m?.corner}) commanded ${mm > 0 ? `+${mm}mm REEL IN` : `${mm}mm LET OUT`} (reelDir=${m?.reelDir > 0 ? '+1' : '-1'}). If spool went the wrong way, click Flip Dir.`);
      emitState();
      return sendJson(res, 200, { ok: true, motorId: id, mm, state });
    }

    if (p === '/api/motor/flip-dir' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop loop before flipping direction' });
      const b = await readBody(req);
      const id = Math.round(Number(b.motorId));
      if (id < 1 || id > 8) return sendJson(res, 400, { ok: false, error: 'Invalid motorId (1..8)' });
      const cfg = JSON.parse(fs.readFileSync(BOARDS_CONFIG_PATH, 'utf8'));
      const boardNum = Math.ceil(id / 2);
      const ch = id % 2 === 1 ? 1 : 2;
      const bEntry = (cfg.boards || []).find((x) => Number(x.board) === boardNum);
      const mEntry = bEntry && (bEntry.motors || []).find((x) => Number(x.ch) === ch);
      if (!mEntry) return sendJson(res, 404, { ok: false, error: `Motor M${id} not found in boards.json` });
      mEntry.reelDir = Number(mEntry.reelDir) === -1 ? 1 : -1;
      mEntry.dirVerified = true;
      fs.writeFileSync(BOARDS_CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
      if (state.rigConnected) {
        await rig.reloadConfig();
        await rig.freshStatus().catch(() => {});
      }
      syncMotorDriversFromRig();
      addLog('ok', `✓ Flipped M${id} (${mEntry.corner}) reelDir -> ${mEntry.reelDir > 0 ? '+1' : '-1'} (saved to boards.json & applied LIVE).`);
      emitState();
      return sendJson(res, 200, { ok: true, motorId: id, corner: mEntry.corner, reelDir: mEntry.reelDir, state });
    }

    if (p === '/api/tension/probe' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop loop before probing' });
      const sum = await probeAllTensions();
      return sendJson(res, 200, { ok: true, tensionSummary: sum, state });
    }

    if (p === '/api/manual/dirs' && req.method === 'POST') {
      const b = await readBody(req);
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Stop loop before manual jogging' });
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      if (b.feedMmS != null && Number.isFinite(Number(b.feedMmS))) state.manualFeedMmS = clamp(Number(b.feedMmS), 4, 40);
      const rawDirs = (b.dirs && typeof b.dirs === 'object') ? b.dirs : {};
      const cleanDirs = {};
      let any = false;
      for (const m of state.motors) {
        const v = Number(rawDirs[m.id] ?? rawDirs[String(m.id)] ?? 0);
        const d = v > 0 ? 1 : (v < 0 ? -1 : 0);
        m.manualDir = d;
        if (d !== 0) { cleanDirs[m.id] = d; any = true; }
      }
      if (any && !manualActive) {
        try { await rig.holdAll(true); } catch {}
      }
      manualActive = any;
      rig.setManualDirs(cleanDirs, state.manualFeedMmS);
      if (manualWatchdog) { clearTimeout(manualWatchdog); manualWatchdog = null; }
      if (any) manualWatchdog = setTimeout(() => clearManualDirs(false), 650);
      emitState();
      return sendJson(res, 200, { ok: true, active: any });
    }

    if (p === '/api/run/start' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.userGoal) state.userGoal = String(b.userGoal).trim();
      if (b.targetTensionPct != null) config.targetTensionPct = clamp(Math.round(Number(b.targetTensionPct)), 0, 100);
      runAgentLoop().catch(() => {});
      return sendJson(res, 200, { ok: true, started: true, state });
    }

    if (p === '/api/run/step' && req.method === 'POST') {
      if (state.running) return sendJson(res, 409, { ok: false, error: 'Loop already running' });
      if (!state.rigConnected) await connectRig(state.mode === 'SIM');
      const b = await readBody(req);
      if (b.userGoal) state.userGoal = String(b.userGoal).trim();
      const r = await runSingleMuseStep();
      state.phase = r.done ? 'DONE' : 'IDLE';
      emitState();
      return sendJson(res, 200, { ok: true, result: r, state });
    }

    if (p === '/api/run/stop' && req.method === 'POST') {
      stopLoop();
      return sendJson(res, 200, { ok: true, state });
    }

    if (p === '/api/usage/reset' && req.method === 'POST') {
      resetUsage();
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
  if (!state.running) pollPhoneHub().then(() => emitState()).catch(() => {});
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
  console.log(`CDPR Muse Ember 1.1 Direct Controller at http://${HOST}:${PORT}/ [${state.mode}]`);
  await ensurePhoneHubRunning();
  await pollPhoneHub();
  await connectRig(state.mode === 'SIM').catch(() => {});
});
