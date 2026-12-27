'use strict';

// CDPR Gemini Decision 2 Leveling Controller Server (:8792)
// Runs a closed-loop leveling controller using Google's `gemini-decision-2` Decisions API
// (POST /v1beta/decisions, 0 output tokens), taking:
//   1. Downward phone camera JPEG from the cradle (via Phone Hub :8789 /api/cam/frame.jpg)
//   2. Live IMU sensor feed (via Phone Hub :8789 /api/status)
// and letting `gemini-decision-2` choose per tick which of the 8 CDPR motors to run
// (reel_in / let_out) or not run (hold), executed via live_agent/rig_proxy.js.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { RigProxy, sleep, clamp } = require('../live_agent/rig_proxy');
const {
  DEFAULT_MODEL,
  MOTOR_SPECS,
  resolveApiKey,
  cornerHeightDeltaMm,
  callGeminiDecision2,
  evaluateMockDecision2,
} = require('./decision_client');

const PORT = Number(process.env.CDPR_DECISION_PORT || 8792);
const HOST = '127.0.0.1';
const HUB_URL = (process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789').replace(/\/+$/, '');
const ROOT = __dirname;
const PHONE_HUB_SCRIPT = path.resolve(ROOT, '..', 'phone_hub.js');
const FALLBACK_FRAME_PATH = path.resolve(ROOT, '..', 'homing_frame.jpg');
const HISTORY_LOG_PATH = path.join(ROOT, 'history.jsonl');
const LOCAL_ENV_PATH = path.join(ROOT, '.env');

const START_LIVE = process.argv.includes('--live');
const NO_AUTO_HUB = process.argv.includes('--no-hub');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
};

let rig = new RigProxy({ sim: !START_LIVE });
let hubProc = null;
let runtimeApiKey = '';
const sseClients = new Set();

const config = {
  model: DEFAULT_MODEL,
  engine: 'gemini-decision-2', // 'gemini-decision-2' | 'mock-dry-run'
  toleranceDeg: 1.5,
  maxStepMm: 4.0,
  minConfidence: 0.55,
  feedMmS: 14,
  settleMs: 450,
  maxTicks: 40,
  topOnly: false,
  requireLivePhoneInLiveMode: true,
};

const state = {
  mode: START_LIVE ? 'LIVE' : 'SIM',
  armed: !START_LIVE, // SIM is armed by default; LIVE requires explicit ARM in UI
  rigConnected: false,
  rigError: null,
  loopRunning: false,
  loopPhase: 'IDLE', // IDLE | THINKING | MOVING | SETTLING | LEVELLED | STOPPED | ERROR
  tickCount: 0,
  levelStreak: 0,
  lastError: null,
  lastTickAt: null,
  apiKeyPresent: Boolean(resolveApiKey()),
  phone: {
    hubOnline: false,
    imuOnline: false,
    camOnline: false,
    camFps: 0,
    sampleRateHz: 0,
    tunnelUrl: null,
    localUrl: null,
    imuSource: 'sim', // 'phone' | 'sim'
    camSource: 'none', // 'phone' | 'sim-fallback' | 'none'
    imu: { roll: 7.4, pitch: -5.2, yaw: 0, gx: 1.26, gy: -0.89, gz: 9.69, rx: 0, ry: 0, rz: 0 },
    vision: null,
  },
  simImu: { roll: 7.4, pitch: -5.2, yaw: 0 },
  motors: MOTOR_SPECS.map((m) => ({
    ...m,
    choice: 'hold',
    confidence: 0,
    choiceProb: 0,
    probabilities: { reel_in: 0, hold: 1, let_out: 0 },
    lastMm: 0,
    running: false,
  })),
  lastDecision: null,
  history: [],
  config,
};

let loopAbort = null;

function broadcast(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(frame); } catch { sseClients.delete(res); }
  }
}

function emitState() {
  state.apiKeyPresent = Boolean(resolveApiKey(runtimeApiKey));
  broadcast('state', state);
}

function emitLog(level, msg) {
  broadcast('log', { level, msg, ts: Date.now() });
}

function gravityFromRollPitch(rollDeg, pitchDeg) {
  const r = rollDeg * Math.PI / 180;
  const p = pitchDeg * Math.PI / 180;
  const g = 9.81;
  const gx = g * Math.sin(r);
  const gy = g * Math.sin(p) * Math.cos(r);
  const gz = g * Math.cos(p) * Math.cos(r);
  return { gx: Number(gx.toFixed(3)), gy: Number(gy.toFixed(3)), gz: Number(gz.toFixed(3)) };
}

function applySimMovesToTilt(moves) {
  // Approximate physical cradle tilt response to cable reel moves (+mm = reel IN).
  // TOP cable reeling IN lifts that corner (+Z); BOT cable reeling IN pulls it down (-Z).
  let dRoll = 0;
  let dPitch = 0;
  for (const mv of moves) {
    const spec = MOTOR_SPECS.find((m) => m.id === mv.motorId);
    if (!spec) continue;
    const dz = spec.layer === 'TOP' ? mv.mmSigned : -mv.mmSigned;
    // Right (+X) lifting increases rollDeg; Back (+Y) lifting increases pitchDeg.
    // halfX = 46mm -> ~1.24 deg/mm; halfY = 95mm -> ~0.60 deg/mm, shared across 4 corners
    dRoll += (spec.xSign * dz * 0.34);
    dPitch += (spec.ySign * dz * 0.22);
  }
  state.simImu.roll = clamp(Number((state.simImu.roll + dRoll).toFixed(2)), -30, 30);
  state.simImu.pitch = clamp(Number((state.simImu.pitch + dPitch).toFixed(2)), -30, 30);
}

async function ensurePhoneHubRunning() {
  try {
    const r = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(500) });
    if (r.ok) return true;
  } catch {}
  if (NO_AUTO_HUB || !fs.existsSync(PHONE_HUB_SCRIPT)) return false;
  try {
    hubProc = spawn(process.execPath, [PHONE_HUB_SCRIPT], {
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
    const r = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(400) });
    if (r.ok) hubData = await r.json();
  } catch {}

  if (hubData) {
    state.phone.hubOnline = true;
    state.phone.imuOnline = Boolean(hubData.online);
    state.phone.camOnline = Boolean(hubData.camOnline);
    state.phone.camFps = Number(hubData.camFps || 0);
    state.phone.sampleRateHz = Number(hubData.sampleRateHz || 0);
    state.phone.tunnelUrl = hubData.tunnelUrl || null;
    state.phone.localUrl = hubData.localUrl || null;
    state.phone.vision = hubData.vision || null;

    if (hubData.online && hubData.latest) {
      const l = hubData.latest;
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
    } else {
      const g = gravityFromRollPitch(state.simImu.roll, state.simImu.pitch);
      state.phone.imuSource = 'sim';
      state.phone.imu = {
        roll: state.simImu.roll,
        pitch: state.simImu.pitch,
        yaw: state.simImu.yaw,
        ...g,
        rx: 0, ry: 0, rz: 0,
      };
    }
    state.phone.camSource = hubData.camOnline
      ? 'phone'
      : (fs.existsSync(FALLBACK_FRAME_PATH) ? 'sim-fallback' : 'none');
  } else {
    state.phone.hubOnline = false;
    state.phone.imuOnline = false;
    state.phone.camOnline = false;
    state.phone.imuSource = 'sim';
    const g = gravityFromRollPitch(state.simImu.roll, state.simImu.pitch);
    state.phone.imu = {
      roll: state.simImu.roll,
      pitch: state.simImu.pitch,
      yaw: state.simImu.yaw,
      ...g,
      rx: 0, ry: 0, rz: 0,
    };
    state.phone.camSource = fs.existsSync(FALLBACK_FRAME_PATH) ? 'sim-fallback' : 'none';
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

function computeMovesFromDecision(decision, imu) {
  const maxTilt = Math.max(Math.abs(imu.roll), Math.abs(imu.pitch));
  const isSafe = decision.isSafe.prob >= 0.5;
  const isLevel = decision.isLevel.prob >= 0.72 && maxTilt <= config.toleranceDeg;

  if (!isSafe) {
    return { moves: [], reason: `Safety gate blocked (is_safe=${decision.isSafe.prob.toFixed(2)})`, safe: false, level: false };
  }
  if (isLevel || maxTilt <= config.toleranceDeg * 0.7) {
    return { moves: [], reason: `Level within +/-${config.toleranceDeg} deg`, safe: true, level: true };
  }

  // Scale step magnitude smoothly from Gemini Decision 2's continuous expected score (0..3)
  const scoreFrac = clamp(Number(decision.stepScale.score) / 3.0, 0.15, 1.0);
  const baseMm = clamp(Number((config.maxStepMm * scoreFrac).toFixed(2)), 0.6, config.maxStepMm);

  const moves = [];
  for (const m of decision.motors) {
    if (config.topOnly && m.layer === 'BOT') continue;
    if (m.choice === 'hold') continue;
    if (m.choiceProb < config.minConfidence) continue;
    const sign = m.choice === 'reel_in' ? 1 : m.choice === 'let_out' ? -1 : 0;
    if (!sign) continue;
    // Weight subtly by choice confidence so higher-certainty corners lead
    const mm = Number((sign * baseMm * clamp(m.choiceProb, 0.5, 1.0)).toFixed(2));
    if (Math.abs(mm) >= 0.35) {
      moves.push({ motorId: m.id, corner: m.corner, mmSigned: mm, choice: m.choice, prob: m.choiceProb });
    }
  }

  return {
    moves,
    reason: moves.length ? `Running ${moves.length}/8 motors (base ${baseMm} mm)` : 'All motors held by Decision 2 confidence gate',
    safe: true,
    level: moves.length === 0 && maxTilt <= config.toleranceDeg,
  };
}

async function runSingleTick(signal) {
  await pollPhoneHub();
  if (state.mode === 'LIVE' && !state.armed) {
    throw new Error('LIVE mode is disarmed. Click ARM LIVE before running motors.');
  }
  if (state.mode === 'LIVE' && config.requireLivePhoneInLiveMode && !state.phone.imuOnline) {
    throw new Error('Phone IMU is offline on :8789. Connect the phone in the cradle (or switch to SIM) before LIVE leveling.');
  }

  state.loopPhase = 'THINKING';
  state.lastError = null;
  emitState();

  const frame = await fetchCameraFrameBase64();
  const imuBefore = { ...state.phone.imu };
  const decisionParams = {
    imu: imuBefore,
    vision: state.phone.vision,
    imageBase64: frame.data,
    imageMimeType: 'image/jpeg',
    toleranceDeg: config.toleranceDeg,
    topOnly: config.topOnly,
    recentHistory: state.history.slice(-4),
    model: config.model,
    apiKey: runtimeApiKey,
    signal,
  };

  const decision = config.engine === 'mock-dry-run'
    ? evaluateMockDecision2(decisionParams)
    : await callGeminiDecision2(decisionParams);

  const plan = computeMovesFromDecision(decision, imuBefore);

  // Update per-motor decision display
  const moveById = new Map(plan.moves.map((mv) => [mv.motorId, mv]));
  state.motors = decision.motors.map((m) => ({
    ...m,
    lastMm: moveById.has(m.id) ? moveById.get(m.id).mmSigned : 0,
    running: moveById.has(m.id),
  }));
  state.lastDecision = decision;
  state.tickCount += 1;
  state.lastTickAt = new Date().toISOString();

  if (!plan.safe) {
    state.loopPhase = 'STOPPED';
    state.lastError = plan.reason;
    emitLog('error', `Tick #${state.tickCount}: ${plan.reason}`);
    emitState();
    return { done: true, reason: plan.reason, decision, plan };
  }

  let execResult = null;
  if (plan.moves.length > 0) {
    state.loopPhase = 'MOVING';
    emitState();
    execResult = await rig.reelCables(
      {
        moves: plan.moves.map((mv) => ({ motorId: mv.motorId, mmSigned: mv.mmSigned })),
        feedMmS: config.feedMmS,
      },
      { signal }
    );
    if (state.phone.imuSource === 'sim') {
      applySimMovesToTilt(plan.moves);
    }
    state.levelStreak = 0;
  } else if (plan.level) {
    state.levelStreak += 1;
  }

  state.motors = state.motors.map((m) => ({ ...m, running: false }));
  state.loopPhase = 'SETTLING';
  emitState();

  if (plan.moves.length > 0 && config.settleMs > 0) {
    await sleep(config.settleMs);
  }
  await pollPhoneHub();
  const imuAfter = { ...state.phone.imu };

  const movedSummary = plan.moves.length
    ? plan.moves.map((mv) => `${mv.corner}:${mv.mmSigned > 0 ? '+' : ''}${mv.mmSigned}mm`).join(', ')
    : 'HOLD ALL';

  const record = {
    tick: state.tickCount,
    ts: state.lastTickAt,
    engine: decision.engine,
    latencyMs: decision.latencyMs,
    hasImage: decision.hasImage,
    camSource: frame.source,
    rollDeg: imuBefore.roll,
    pitchDeg: imuBefore.pitch,
    rollAfterDeg: imuAfter.roll,
    pitchAfterDeg: imuAfter.pitch,
    isLevelProb: decision.isLevel.prob,
    isSafeProb: decision.isSafe.prob,
    stepScore: decision.stepScale.score,
    movedCount: plan.moves.length,
    movedSummary,
    reason: plan.reason,
  };
  state.history.push(record);
  if (state.history.length > 80) state.history.shift();
  try { fs.appendFileSync(HISTORY_LOG_PATH, JSON.stringify(record) + '\n', 'utf8'); } catch {}

  emitLog(
    plan.level ? 'ok' : 'info',
    `Tick #${record.tick} (${decision.engine}, ${decision.latencyMs}ms): roll ${imuBefore.roll.toFixed(1)}°→${imuAfter.roll.toFixed(1)}°, pitch ${imuBefore.pitch.toFixed(1)}°→${imuAfter.pitch.toFixed(1)}° | ${movedSummary}`
  );

  const converged = state.levelStreak >= 2 || (plan.level && Math.max(Math.abs(imuAfter.roll), Math.abs(imuAfter.pitch)) <= config.toleranceDeg);
  if (converged) {
    state.loopPhase = 'LEVELLED';
  }
  emitState();
  return { done: converged, reason: plan.reason, record, decision, execResult };
}

async function startLevelingLoop() {
  if (state.loopRunning) return;
  if (!state.rigConnected) await connectRig(state.mode === 'LIVE');
  state.loopRunning = true;
  state.levelStreak = 0;
  state.lastError = null;
  loopAbort = new AbortController();
  const signal = loopAbort.signal;
  emitLog('info', `Started Gemini Decision 2 leveling loop (${state.mode}, ${config.engine}).`);
  emitState();

  try {
    for (let i = 0; i < config.maxTicks; i++) {
      if (signal.aborted || !state.loopRunning) break;
      const out = await runSingleTick(signal);
      if (out.done) {
        emitLog('ok', `Leveling loop finished: ${out.reason}`);
        break;
      }
      if (signal.aborted || !state.loopRunning) break;
      await sleep(150);
    }
  } catch (err) {
    if (!signal.aborted) {
      state.lastError = err.message;
      state.loopPhase = 'ERROR';
      emitLog('error', `Loop stopped: ${err.message}`);
    }
  } finally {
    state.loopRunning = false;
    loopAbort = null;
    if (state.loopPhase !== 'LEVELLED' && state.loopPhase !== 'ERROR') {
      state.loopPhase = 'IDLE';
    }
    state.motors = state.motors.map((m) => ({ ...m, running: false }));
    emitState();
  }
}

function stopLoop(release = false) {
  state.loopRunning = false;
  if (loopAbort) {
    try { loopAbort.abort(); } catch {}
    loopAbort = null;
  }
  try { rig.freeze(Boolean(release)); } catch {}
  state.loopPhase = 'STOPPED';
  state.motors = state.motors.map((m) => ({ ...m, running: false }));
  emitLog('warn', release ? 'STOPPED and motors released.' : 'STOPPED — all motors frozen & held.');
  emitState();
}

async function connectRig(live) {
  stopLoop(false);
  try { await rig.close(); } catch {}
  state.mode = live ? 'LIVE' : 'SIM';
  state.armed = !live;
  state.rigConnected = false;
  state.rigError = null;
  state.loopPhase = 'IDLE';
  emitState();

  rig = new RigProxy({ sim: !live });
  try {
    await rig.connect();
    if (live) {
      try { await rig.holdAll(true); } catch {}
    }
    state.rigConnected = true;
    emitLog('ok', `Rig connected in ${state.mode} mode.${live ? ' Press ARM LIVE to enable motion.' : ''}`);
  } catch (err) {
    state.rigConnected = false;
    state.rigError = err.message;
    emitLog('error', `Rig connect (${state.mode}) failed: ${err.message}`);
  }
  emitState();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 131072) req.destroy(); });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function saveLocalApiKey(key) {
  runtimeApiKey = String(key || '').trim();
  if (runtimeApiKey) {
    try { fs.writeFileSync(LOCAL_ENV_PATH, `GEMINI_API_KEY=${runtimeApiKey}\n`, 'utf8'); } catch {}
  }
  state.apiKeyPresent = Boolean(resolveApiKey(runtimeApiKey));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = url.pathname;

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
    if (f.data) {
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'no-store',
        'X-Cam-Source': f.source,
      });
      res.end(Buffer.from(f.data, 'base64'));
    } else {
      res.writeHead(503);
      res.end('No camera frame available');
    }
    return;
  }

  if (p === '/api/start' && req.method === 'POST') {
    startLevelingLoop().catch(() => {});
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/step' && req.method === 'POST') {
    if (state.loopRunning) return sendJson(res, 409, { ok: false, error: 'Loop already running' });
    try {
      const ctrl = new AbortController();
      loopAbort = ctrl;
      const result = await runSingleTick(ctrl.signal);
      loopAbort = null;
      if (state.loopPhase !== 'LEVELLED' && state.loopPhase !== 'ERROR') state.loopPhase = 'IDLE';
      emitState();
      return sendJson(res, 200, { ok: true, result });
    } catch (err) {
      loopAbort = null;
      state.lastError = err.message;
      state.loopPhase = 'ERROR';
      emitLog('error', err.message);
      emitState();
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (p === '/api/stop' && req.method === 'POST') {
    const body = await readJsonBody(req).catch(() => ({}));
    stopLoop(Boolean(body.release));
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/mode' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const wantLive = String(body.mode || '').toUpperCase() === 'LIVE';
      await connectRig(wantLive);
      return sendJson(res, 200, { ok: state.rigConnected, mode: state.mode, error: state.rigError });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (p === '/api/arm' && req.method === 'POST') {
    const body = await readJsonBody(req).catch(() => ({}));
    state.armed = Boolean(body.armed);
    if (!state.armed) stopLoop(false);
    emitLog(state.armed ? 'warn' : 'info', state.armed ? 'LIVE motors ARMED.' : 'Motors DISARMED.');
    emitState();
    return sendJson(res, 200, { ok: true, armed: state.armed });
  }

  if (p === '/api/config' && req.method === 'POST') {
    try {
      const b = await readJsonBody(req);
      if (b.engine === 'gemini-decision-2' || b.engine === 'mock-dry-run') config.engine = b.engine;
      if (b.model) config.model = String(b.model).trim();
      if (b.toleranceDeg != null) config.toleranceDeg = clamp(Number(b.toleranceDeg) || 1.5, 0.3, 10);
      if (b.maxStepMm != null) config.maxStepMm = clamp(Number(b.maxStepMm) || 4.0, 0.5, 12);
      if (b.minConfidence != null) config.minConfidence = clamp(Number(b.minConfidence) || 0.55, 0.3, 0.95);
      if (b.feedMmS != null) config.feedMmS = clamp(Number(b.feedMmS) || 14, 4, 35);
      if (b.settleMs != null) config.settleMs = clamp(Number(b.settleMs) || 450, 100, 3000);
      if (b.topOnly != null) config.topOnly = Boolean(b.topOnly);
      if (b.requireLivePhoneInLiveMode != null) config.requireLivePhoneInLiveMode = Boolean(b.requireLivePhoneInLiveMode);
      if (typeof b.apiKey === 'string' && b.apiKey.trim()) saveLocalApiKey(b.apiKey);
      emitState();
      return sendJson(res, 200, { ok: true, config, apiKeyPresent: state.apiKeyPresent });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (p === '/api/sim-tilt' && req.method === 'POST') {
    const b = await readJsonBody(req).catch(() => ({}));
    state.simImu.roll = clamp(b.roll != null ? Number(b.roll) : (Math.random() * 18 - 9), -20, 20);
    state.simImu.pitch = clamp(b.pitch != null ? Number(b.pitch) : (Math.random() * 14 - 7), -20, 20);
    state.simImu.roll = Number(state.simImu.roll.toFixed(1));
    state.simImu.pitch = Number(state.simImu.pitch.toFixed(1));
    state.levelStreak = 0;
    await pollPhoneHub();
    emitLog('info', `Simulated tilt set to roll=${state.simImu.roll}°, pitch=${state.simImu.pitch}°.`);
    emitState();
    return sendJson(res, 200, { ok: true, simImu: state.simImu });
  }

  // Static files
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(full);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(full).pipe(res);
});

let pollTimer = null;

async function shutdown() {
  clearInterval(pollTimer);
  stopLoop(false);
  try { await rig.close(); } catch {}
  if (hubProc) { try { hubProc.kill(); } catch {} }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, async () => {
  console.log(`CDPR Gemini Decision 2 Leveling Controller running at http://${HOST}:${PORT}/ (${state.mode})`);
  await ensurePhoneHubRunning();
  await connectRig(START_LIVE);
  await pollPhoneHub();
  emitState();
  pollTimer = setInterval(async () => {
    if (!state.loopRunning) {
      await pollPhoneHub();
      emitState();
    }
  }, 600);
});
