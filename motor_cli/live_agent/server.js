'use strict';

// CDPR Live Agent bridge: GPT-Live-1.2 (browser voice/video) <-> rig.js (motors)
// <-> phone hub :8789 (IMU + downward camera).
//
// Deliberately thin: no SDK, no extra abstraction layers. This server
//  1. creates the Live session (POST /v1/live/sessions, Responses delegation)
//     with the robot tools registered on the backend model,
//  2. attaches a sideband WebSocket and answers backend function calls by
//     invoking rig.js directly (plus hub camera/IMU reads),
//  3. serves the one-page console and proxies the robot MJPEG stream.
//
// Default is SIM (no COM ports). Live motors need `--live` AND the browser
// ARM button. Voice tools can never arm it.

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const { Rig, sleep, clamp } = require('./rig');
const { CODER_TOOLS, executeCoderTool, runCoderAgent } = require('./coder_agent');

// ---------------------------------------------------------------- env / args
const ENV_PATH = path.join(__dirname, '.env');
(function loadDotEnv() {
  try {
    for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || line.trim().startsWith('#')) continue;
      if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
})();

const args = process.argv.slice(2);
const SIM = !args.includes('--live');
const CHECK_ONLY = args.includes('--check');
const PORT = Number(process.env.CDPR_LIVE_PORT || 8790);
const HUB_URL = (process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789').replace(/\/+$/, '');
const BACKEND_MODEL = process.env.CDPR_LIVE_BACKEND_MODEL || 'gpt-6-luna';
// Muse Ember backend via DIRECT Meta Model API (client delegation): GPT-Live
// delegates to THIS server, which runs Muse as the tool-using planner against
// https://api.meta.ai/v1/chat/completions. Selected automatically when
// MODEL_API_KEY (or META_API_KEY) is present; force with CDPR_LIVE_DELEGATION.
const META_KEY = process.env.MODEL_API_KEY || process.env.META_API_KEY || '';
const MUSE_MODEL = process.env.CDPR_LIVE_MUSE_MODEL || 'muse-ember-1.1';
const MUSE_REASONING = process.env.CDPR_LIVE_MUSE_REASONING || 'max';
const CODER_MODEL = process.env.CDPR_LIVE_CODER_MODEL || MUSE_MODEL;
const CODER_REASONING = process.env.CDPR_LIVE_CODER_REASONING || 'max';
const MAX_OPS_STEPS = clamp(Number(process.env.CDPR_LIVE_OPS_MAX_STEPS) || 28, 6, 50);
const DELEGATION = (process.env.CDPR_LIVE_DELEGATION || (META_KEY ? 'client' : 'responses')).toLowerCase();
const API_KEY = process.env.OPENAI_API_KEY || '';
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

const rig = new Rig({ sim: SIM });
let armed = SIM; // SIM counts as armed; LIVE waits for the browser ARM button.

// ------------------------------------------------------------------ prompts
function loadBackendInstructions() {
  try {
    const skill = fs.readFileSync(
      path.join(__dirname, '..', '..', '.agents', 'skills', 'cdpr-live-voice', 'SKILL.md'), 'utf8');
    const m = /<!-- LIVE_INSTRUCTIONS_START -->([\s\S]*?)<!-- LIVE_INSTRUCTIONS_END -->/.exec(skill);
    if (m && m[1].trim().length > 100) return m[1].trim();
  } catch {}
  return 'You operate a CDPR cable robot in millimetres, Z-up. Call get_robot_status before any robot request. '
    + 'Use move_robot for absolute poses, jog_robot for relative moves, tighten_cable for cables. '
    + 'Never estimate numbers from images; completion claims only from tool results.';
}

const FRONTEND_INSTRUCTIONS = `You are GPT-Live-1.2, the voice front end of a 3-system CDPR cable-robot controller. Speak briefly and naturally.
You cannot move motors or edit files yourself. Instead, delegate requests to the two specialized Muse Ember 1.1 backend agents and wait for their verified result before speaking numbers or claiming completion:
1. Operational Agent (Muse OPS): runs closed-loop feedback control over motors, IMU, and downward camera (status, move/jog, tighten/loosen cables, leveling, home, hold, stop). For multi-step goals like tensioning cables, leveling tilt, or aligning vision, Muse OPS iterates in a closed loop—act, measure IMU/vision delta, adjust—and may send live progress updates along the way before reporting final verified results.
2. Coding Agent (Muse CODER): inspects, diagnoses, and modifies operational robot software (rig.js, server.js, cdpr_kinematics.js, index.html, boards.json, SKILL.md) and safely hot-reloads or restarts.
Interruption policy: stop speaking immediately when the user interrupts or says stop/wait. Do not finish your sentence.
Numbers: read back coordinates digit-clear (say "minus" for negatives). Never invent a pose, tension, code edit, or completion.
If the backend says SIM mode, tell the user nothing physical moved. If it says LIVE is not armed, tell the user to press ARM LIVE in the browser.`;

function fnTool(name, description, properties, required = []) {
  return {
    type: 'function',
    name,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
    strict: false,
  };
}

const num = (description) => ({ type: 'number', description });

const TOOLS = [
  fnTool('get_robot_status',
    'Fresh robot + sensor truth: commanded pose (mm/deg), homed state, feasibility/tensions, all 8 motors (board, port, pulley, UART or STEP/DIR, held), estimated cable lengths, phone IMU (roll/pitch/gyro/accel), downward-camera vision detector (ok, widthPx, angleDeg, cross) and camera online/fps. Call before any robot request and to verify results.',
    {}),
  fnTool('move_robot',
    'Move the cradle to an absolute pose (mm, deg). Omit a field to keep its current value (read from get_robot_status first). By default waits for completion + 180 ms settle and returns before/after/delta IMU & vision readings for closed-loop control (set wait=false to return immediately with operationId).',
    { xMm: num('Target X mm'), yMm: num('Target Y mm'), zMm: num('Target Z mm'),
      rollDeg: num('Target roll deg'), pitchDeg: num('Target pitch deg'), yawDeg: num('Target yaw deg'),
      speedMmS: num('Speed mm/s, 5..60, default 25'),
      wait: { type: 'boolean', description: 'Wait for completion and return before/after/delta IMU & vision (default true)' } }),
  fnTool('jog_robot',
    'Relative move from the current pose: dxMm/dyMm/dzMm in mm, dRollDeg/dPitchDeg/dYawDeg in degrees. Clamped server-side. By default waits for completion + settle and returns before/after/delta IMU & vision readings so you can iterate in a closed loop.',
    { dxMm: num('Delta X mm'), dyMm: num('Delta Y mm'), dzMm: num('Delta Z mm'),
      dRollDeg: num('Delta roll deg'), dPitchDeg: num('Delta pitch deg'), dYawDeg: num('Delta yaw deg'),
      speedMmS: num('Speed mm/s, 5..60, default 25'),
      wait: { type: 'boolean', description: 'Wait for completion and return before/after/delta IMU & vision (default true)' } }),
  fnTool('tighten_cable',
    'Reel cable(s) in to tighten (positive amountMm) or out to loosen (negative) at a constant feed rate (steady mm/s pull, not a pulse). motorId 1..8 = one cable (mapping motor->pulley is in get_robot_status); omit motorId to reel all 8 cables together at the same feed. By default waits for completion + settle and returns before/after/delta IMU (roll/pitch/accel) & vision so you can verify slack vs taut response and iterate.',
    { motorId: { type: 'integer', minimum: 1, maximum: 8, description: 'Motor 1..8; omit for all cables' },
      amountMm: num('mm per cable, positive tightens, negative loosens; clamped to ±20 mm single cable, ±5 mm all cables'),
      feedMmS: num('Constant reel feed mm/s, 0.5..8, default 4'),
      wait: { type: 'boolean', description: 'Wait for completion and return before/after/delta IMU & vision (default true)' } },
    ['amountMm']),
  fnTool('go_home', 'Move to the configured home pose and zero home there. By default waits for completion and returns before/after/delta sensor telemetry.',
    { wait: { type: 'boolean', description: 'Wait for completion and return sensor delta (default true)' } }),
  fnTool('zero_home', 'Declare the CURRENT commanded pose as home (no motion). Only when the user explicitly says the current position is home.', {}),
  fnTool('set_all_hold', 'Lock (on=true) or release (on=false) holding torque on all 8 motors.',
    { on: { type: 'boolean', description: 'true locks, false releases' } }, ['on']),
  fnTool('stop_all', 'Freeze motion immediately. release=true also drops holding torque (cradle goes slack) — only if the user asks to release.',
    { release: { type: 'boolean' } }),
  fnTool('cancel_operation', 'Cancel a running operation by operationId.',
    { operationId: { type: 'string' } }, ['operationId']),
  fnTool('get_operation', 'Poll an operation (omit operationId for the current/last one): status running/completed/failed/cancelled plus result or error.',
    { operationId: { type: 'string' } }),
  fnTool('look_at_robot_camera', 'Attach a fresh frame from the robot downward phone camera for qualitative inspection (cable slack, tilt, rails in view). Precision still comes from get_robot_status vision numbers.', {}),
];

// ---------------------------------------------------------------- phone hub
let hubCache = { at: 0, data: null };
async function phoneSnapshot(forceFresh = false) {
  if (!forceFresh && hubCache.data && Date.now() - hubCache.at < 100) return hubCache.data;
  let data = null;
  try {
    const res = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(2000) });
    if (res.ok) data = await res.json();
  } catch {}
  hubCache = { at: Date.now(), data };
  return data;
}

function compactSensor(phone) {
  if (!phone || (!phone.online && !phone.camOnline)) return { online: false };
  return {
    online: Boolean(phone.online),
    camOnline: Boolean(phone.camOnline),
    rollDeg: phone.imu ? phone.imu.rollDeg : null,
    pitchDeg: phone.imu ? phone.imu.pitchDeg : null,
    accel: phone.imu ? phone.imu.accel : null,
    visionOk: phone.vision ? Boolean(phone.vision.ok) : false,
    widthPx: phone.vision ? phone.vision.widthPx : 0,
    angleDeg: phone.vision ? phone.vision.angleDeg : 0,
    centerY: phone.vision ? phone.vision.centerY : null,
    crossOk: phone.vision && phone.vision.cross ? Boolean(phone.vision.cross.ok) : false,
  };
}

function round2(v) {
  return Number.isFinite(v) ? Number(v.toFixed(2)) : null;
}

function computeSensorDelta(before, after) {
  const b = compactSensor(before);
  const a = compactSensor(after);
  if (!b.online && !a.online) return { note: 'phone IMU offline — no sensor feedback available' };
  const dRollDeg = (b.rollDeg != null && a.rollDeg != null) ? round2(a.rollDeg - b.rollDeg) : null;
  const dPitchDeg = (b.pitchDeg != null && a.pitchDeg != null) ? round2(a.pitchDeg - b.pitchDeg) : null;
  let accelShift = null;
  if (Array.isArray(b.accel) && Array.isArray(a.accel) && b.accel.every((v) => v != null) && a.accel.every((v) => v != null)) {
    accelShift = round2(Math.hypot(a.accel[0] - b.accel[0], a.accel[1] - b.accel[1], a.accel[2] - b.accel[2]));
  }
  const dWidthPx = (b.widthPx != null && a.widthPx != null) ? round2(a.widthPx - b.widthPx) : null;
  const dAngleDeg = (b.angleDeg != null && a.angleDeg != null) ? round2(a.angleDeg - b.angleDeg) : null;
  const tiltResponseDeg = (dRollDeg != null && dPitchDeg != null) ? round2(Math.hypot(dRollDeg, dPitchDeg)) : null;
  return { dRollDeg, dPitchDeg, tiltResponseDeg, accelShift, dWidthPx, dAngleDeg };
}

function summarizePhone(s) {
  if (!s) return { online: false, camOnline: false, note: `phone hub unreachable at ${HUB_URL}` };
  const l = s.latest || {};
  const flip180 = Number(rig.boardConfig && rig.boardConfig.chassisYawDeg) === 180;
  const sgn = flip180 ? -1 : 1;
  return {
    online: Boolean(s.online),
    camOnline: Boolean(s.camOnline),
    camFps: s.camFps || 0,
    sampleRateHz: s.sampleRateHz || 0,
    chassisYawDeg: flip180 ? 180 : 0,
    imu: {
      rollDeg: l.roll != null ? Number((sgn * Number(l.roll)).toFixed(2)) : null,
      pitchDeg: l.pitch != null ? Number((sgn * Number(l.pitch)).toFixed(2)) : null,
      accel: [l.ax, l.ay, l.az].map((v, i) => (v != null ? Number(((i < 2 ? sgn : 1) * Number(v)).toFixed(2)) : null)),
      gyro: [l.gx, l.gy, l.gz].map((v, i) => (v != null ? Number(((i < 2 ? sgn : 1) * Number(v)).toFixed(2)) : null)),
    },
    vision: s.vision ? {
      ok: s.vision.ok, fresh: s.vision.fresh, widthPx: s.vision.widthPx,
      angleDeg: s.vision.angleDeg, centerY: s.vision.centerY, confidence: s.vision.confidence,
      cross: s.vision.cross || null,
    } : null,
  };
}

function fetchHubFrame(timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.get(`${HUB_URL}/api/cam.mjpg`, (res) => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`hub cam HTTP ${res.statusCode}`)); }
      let buf = Buffer.alloc(0);
      const timer = setTimeout(() => { req.destroy(); reject(new Error('hub cam frame timeout')); }, timeoutMs);
      res.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        const headEnd = buf.indexOf('\r\n\r\n');
        if (headEnd < 0) return;
        const head = buf.slice(0, headEnd).toString('ascii');
        const m = /Content-Length:\s*(\d+)/i.exec(head);
        if (!m) return;
        const len = Number(m[1]);
        if (buf.length >= headEnd + 4 + len) {
          clearTimeout(timer);
          const jpeg = buf.slice(headEnd + 4, headEnd + 4 + len);
          req.destroy();
          resolve(jpeg);
        }
      });
      res.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- operations
const ops = new Map();
let currentOpId = null;
let opSeq = 0;
let delegationAbortGen = 0;

function abortActiveLoops() {
  delegationAbortGen += 1;
}

function publicOp(op) {
  if (!op) return null;
  return {
    operationId: op.id, kind: op.kind, status: op.status,
    startedAt: op.startedAt, finishedAt: op.finishedAt || null,
    result: op.result || null, error: op.error || null,
  };
}

function startOp(kind, fn) {
  if (currentOpId) {
    const cur = ops.get(currentOpId);
    if (cur && cur.status === 'running') {
      const err = new Error(`busy: ${cur.kind} (${cur.id}) is running`);
      err.busyOpId = cur.id;
      throw err;
    }
  }
  const id = `op_${Date.now().toString(36)}_${++opSeq}`;
  const ctrl = new AbortController();
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const op = { id, kind, status: 'running', startedAt: new Date().toISOString(), ctrl, done, result: null, error: null, finishedAt: null };
  ops.set(id, op);
  currentOpId = id;
  (async () => {
    try {
      op.result = await fn(ctrl.signal);
      op.status = 'completed';
    } catch (e) {
      op.status = e && e.aborted ? 'cancelled' : 'failed';
      op.error = String((e && e.message) || e);
    } finally {
      op.finishedAt = new Date().toISOString();
      if (currentOpId === id) currentOpId = ops.get(id).status === 'running' ? id : currentOpId;
      resolveDone(op);
    }
  })();
  return op;
}

async function waitForOpWithFeedback(op, beforePhone, extra = {}) {
  await op.done;
  if (op.status === 'completed') {
    // Fast mechanical settle window (~2-3 IMU frames at 25-30 Hz)
    await sleep(80);
  }
  const afterPhone = summarizePhone(await phoneSnapshot(true));
  return {
    operationId: op.id,
    status: op.status,
    error: op.error || null,
    ...extra,
    result: op.result || null,
    poseMm: rig.status().poseMm,
    before: compactSensor(beforePhone),
    after: compactSensor(afterPhone),
    delta: computeSensorDelta(beforePhone, afterPhone),
  };
}

function cancelOp(id) {
  abortActiveLoops();
  const op = ops.get(id || currentOpId);
  if (!op || op.status !== 'running') return false;
  try { op.ctrl.abort(); } catch {}
  rig.stopMotion();
  return true;
}

// --------------------------------------------------------------------- tools
function needArmed() {
  if (!armed) throw new Error('LIVE mode is not armed. Ask the user to press ARM LIVE in the browser console.');
}

async function executeTool(name, a = {}) {
  switch (name) {
    case 'get_robot_status': {
      const phone = summarizePhone(await phoneSnapshot(true));
      return { rig: rig.status(), phone, armed, mode: rig.sim ? 'SIM' : 'LIVE' };
    }
    case 'move_robot': {
      needArmed();
      const cur = rig.pose;
      const target = {
        pos: [
          a.xMm != null ? Number(a.xMm) : cur.pos[0],
          a.yMm != null ? Number(a.yMm) : cur.pos[1],
          a.zMm != null ? Number(a.zMm) : cur.pos[2],
        ],
        rot: [
          a.rollDeg != null ? Number(a.rollDeg) : cur.rot[0],
          a.pitchDeg != null ? Number(a.pitchDeg) : cur.rot[1],
          a.yawDeg != null ? Number(a.yawDeg) : cur.rot[2],
        ],
      };
      const delta = target.pos.map((v, i) => Math.abs(v - cur.pos[i]));
      const rDelta = target.rot.map((v, i) => Math.abs(v - cur.rot[i]));
      if (delta.some((v) => !Number.isFinite(v)) || rDelta.some((v) => !Number.isFinite(v))) {
        throw new Error('move_robot needs finite numeric pose fields');
      }
      if (Math.max(...delta) > 150 || Math.max(...rDelta) > 25) {
        throw new Error(`jump too large (dx/dy/dz up to ${Math.max(...delta).toFixed(0)} mm, rot up to ${Math.max(...rDelta).toFixed(0)} deg) — split into smaller moves`);
      }
      const speed = clamp(Number(a.speedMmS) || 25, 5, 60);
      const wait = a.wait !== false;
      const beforePhone = wait ? summarizePhone(await phoneSnapshot(true)) : null;
      const op = startOp('move', (signal) => rig.moveTo(target.pos, target.rot, { speedMmS: speed, signal }));
      if (wait) return waitForOpWithFeedback(op, beforePhone, { target, speedMmS: speed });
      return { operationId: op.id, status: 'running', target, speedMmS: speed };
    }
    case 'jog_robot': {
      needArmed();
      const d = [a.dxMm, a.dyMm, a.dzMm].map((v) => clamp(Number(v) || 0, -60, 60));
      const dr = [a.dRollDeg, a.dPitchDeg, a.dYawDeg].map((v) => clamp(Number(v) || 0, -15, 15));
      if (d.every((v) => v === 0) && dr.every((v) => v === 0)) throw new Error('jog_robot needs a non-zero delta');
      const speed = clamp(Number(a.speedMmS) || 25, 5, 60);
      const targetPos = rig.pose.pos.map((v, i) => v + d[i]);
      const targetRot = rig.pose.rot.map((v, i) => v + dr[i]);
      const wait = a.wait !== false;
      const beforePhone = wait ? summarizePhone(await phoneSnapshot(true)) : null;
      const op = startOp('jog', (signal) => rig.moveTo(targetPos, targetRot, { speedMmS: speed, signal }));
      if (wait) return waitForOpWithFeedback(op, beforePhone, { deltaMm: d, deltaDeg: dr, targetPos, targetRot });
      return { operationId: op.id, status: 'running', deltaMm: d, deltaDeg: dr, targetPos, targetRot };
    }
    case 'tighten_cable': {
      needArmed();
      const amount = Number(a.amountMm);
      if (!Number.isFinite(amount) || amount === 0) throw new Error('tighten_cable needs a non-zero amountMm (positive tightens)');
      const motorId = a.motorId != null && a.motorId !== '' ? Number(a.motorId) : null;
      if (motorId !== null && (!Number.isInteger(motorId) || motorId < 1 || motorId > 8)) {
        throw new Error('motorId must be 1..8 or omitted for all cables');
      }
      const feedMmS = clamp(Number(a.feedMmS) || 4, 0.5, 8);
      const effectiveAmount = motorId
        ? clamp(amount, -20, 20) : clamp(amount, -5, 5);
      const wait = a.wait !== false;
      const beforePhone = wait ? summarizePhone(await phoneSnapshot(true)) : null;
      const pulley = motorId && rig.motors[motorId] ? rig.motors[motorId].pulley : 'all';
      const op = startOp('tighten', (signal) => rig.tighten({ motorId, amountMm: effectiveAmount, feedMmS }, { signal }));
      if (wait) return waitForOpWithFeedback(op, beforePhone, { motorId: motorId || 'all', pulley, amountMm: effectiveAmount, feedMmS });
      return { operationId: op.id, status: 'running', motorId: motorId || 'all', pulley, amountMm: effectiveAmount, feedMmS };
    }
    case 'go_home': {
      needArmed();
      const wait = a.wait !== false;
      const beforePhone = wait ? summarizePhone(await phoneSnapshot(true)) : null;
      const op = startOp('go_home', (signal) => rig.goHome({ signal, speedMmS: 25 }));
      if (wait) return waitForOpWithFeedback(op, beforePhone, { homeMm: rig.homePos });
      return { operationId: op.id, status: 'running', homeMm: rig.homePos };
    }
    case 'zero_home': {
      needArmed();
      return { zeroed: true, ...rig.zeroHome() };
    }
    case 'set_all_hold': {
      needArmed();
      return await rig.holdAll(Boolean(a.on));
    }
    case 'stop_all': {
      const cancelled = cancelOp();
      const frozen = rig.freeze(Boolean(a.release));
      return { cancelledRunning: cancelled, ...frozen };
    }
    case 'cancel_operation': {
      return { cancelled: cancelOp(String(a.operationId || '')) };
    }
    case 'get_operation': {
      const op = ops.get(String(a.operationId || currentOpId || ''));
      if (!op) return { error: 'no such operation', operationId: a.operationId || null };
      return publicOp(op);
    }
    case 'look_at_robot_camera': {
      const phone = summarizePhone(await phoneSnapshot());
      let image = null;
      if (phone.camOnline) {
        try {
          const jpeg = await fetchHubFrame(3500);
          if (jpeg && jpeg.length > 200) image = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
        } catch {}
      }
      return {
        attachedToBackend: Boolean(image),
        note: image
          ? 'A fresh downward-camera frame is attached below for qualitative inspection.'
          : 'No fresh frame available; the console still shows the stream. Use vision numbers from get_robot_status.',
        phone,
        _imageDataUrl: image,
      };
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

async function callTool(name, argsObj) {
  try {
    const out = await executeTool(name, argsObj || {});
    const { _imageDataUrl, ...clean } = out || {};
    return { output: clean, imageDataUrl: _imageDataUrl || null };
  } catch (e) {
    const payload = { error: String((e && e.message) || e) };
    if (e && e.busyOpId) payload.runningOperationId = e.busyOpId;
    return { output: payload, imageDataUrl: null };
  }
}

// ------------------------------------------------------------- Live sideband
let sideband = null; // { ws, sessionId, delegations: Map, seen: Set }
const seenEventIds = new Set();

function sbSend(obj) {
  if (sideband && sideband.ws && sideband.ws.readyState === 1) {
    sideband.ws.send(JSON.stringify(obj));
    return true;
  }
  return false;
}

let transcriptBuffer = '';
let transcriptBufferAt = 0;
// Merged conversation turns for client-delegation context (Muse backend).
const transcriptTurns = [];
function noteTurn(role, text) {
  const last = transcriptTurns[transcriptTurns.length - 1];
  if (last && last.role === role) last.text += text;
  else transcriptTurns.push({ role, text });
  if (transcriptTurns.length > 40) transcriptTurns.splice(0, transcriptTurns.length - 40);
}
function noteTranscriptDelta(text) {
  const now = Date.now();
  if (now - transcriptBufferAt > 4000) transcriptBuffer = '';
  transcriptBufferAt = now;
  transcriptBuffer = (transcriptBuffer + ' ' + text).slice(-300);
  if (/\b(stop|halt|freeze|seis|pysäyt|lopeta)\b/i.test(transcriptBuffer)) {
    const cur = currentOpId && ops.get(currentOpId);
    if (cur && cur.status === 'running') {
      console.log(`[guardrail] voice stop detected -> cancelling ${cur.id}`);
      cancelOp(cur.id);
      sbSend({
        type: 'session.instructions.append',
        event_id: `stop_${Date.now()}`,
        delegation_id: null,
        content: 'The user said stop. Motion has been cancelled by the local guardrail. Briefly confirm you stopped, then wait.',
      });
    }
    transcriptBuffer = '';
  }
}

function delegationState(id) {
  if (!sideband.delegations.has(id)) {
    sideband.delegations.set(id, {
      pending: new Set(), resultsSent: new Set(), continuedFor: new Set(),
      responseId: null, timer: null, imageQueued: null,
    });
  }
  return sideband.delegations.get(id);
}

function scheduleContinue(delegationId) {
  const st = delegationState(delegationId);
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(async () => {
    if (!sideband) return;
    if (st.pending.size === 0 && st.responseId && !st.continuedFor.has(st.responseId)) {
      st.continuedFor.add(st.responseId);
      if (st.imageQueued) {
        sbSend({
          type: 'response.item.create',
          event_id: `img_${Date.now()}`,
          item: {
            type: 'message', role: 'user',
            content: [{ type: 'input_image', image_url: st.imageQueued }],
          },
        });
        st.imageQueued = null;
      }
      sbSend({ type: 'response.create', event_id: `cont_${Date.now()}` });
    }
  }, 300);
}

async function handleFunctionCall(delegationId, item) {
  const st = delegationState(delegationId);
  if (st.resultsSent.has(item.call_id)) return;
  st.resultsSent.add(item.call_id);
  let parsed = {};
  try { parsed = JSON.parse(item.arguments || '{}'); } catch {}
  console.log(`[tool] ${item.name} ${JSON.stringify(parsed).slice(0, 220)}`);
  const { output, imageDataUrl } = await callTool(item.name, parsed);
  sbSend({
    type: 'response.item.create',
    event_id: `out_${item.call_id}`,
    item: { type: 'function_call_output', call_id: item.call_id, output: JSON.stringify(output) },
  });
  if (imageDataUrl) st.imageQueued = imageDataUrl;
  st.pending.delete(item.call_id);
  scheduleContinue(delegationId);
}

function attachSideband(sessionId) {
  if (sideband && sideband.ws) { try { sideband.ws.close(); } catch {} }
  sideband = { ws: null, sessionId, delegations: new Map() };
  const url = `wss://api.openai.com/v1/live/sessions/${encodeURIComponent(sessionId)}/attach`;
  let ws;
  try {
    ws = new WebSocket(url, { headers: { Authorization: `Bearer ${API_KEY}` } });
  } catch (e) {
    console.error('[sideband] constructor failed:', e.message);
    return;
  }
  sideband.ws = ws;
  ws.addEventListener('open', () => console.log('[sideband] attached', sessionId));
  ws.addEventListener('close', () => console.log('[sideband] closed'));
  ws.addEventListener('error', (e) => console.error('[sideband] error', e.message || ''));
  ws.addEventListener('message', async (ev) => {
    let msg;
    try { msg = JSON.parse(String(ev.data)); } catch { return; }
    if (msg.event_id) {
      if (seenEventIds.has(msg.event_id)) return;
      seenEventIds.add(msg.event_id);
      if (seenEventIds.size > 4000) seenEventIds.clear();
    }
    if (msg.type === 'session.input_transcript.delta' && msg.delta) {
      noteTranscriptDelta(msg.delta);
      noteTurn('user', msg.delta);
    }
    if (msg.type === 'session.output_transcript.delta' && msg.delta) noteTurn('assistant', msg.delta);
    if (msg.type === 'session.delegation.created' && DELEGATION === 'client') {
      const depId = msg.delegation && msg.delegation.id;
      if (depId) runClientDelegation(depId).catch((e) => console.error('[client-delegation] failed:', e.message));
    }
    if (msg.type === 'error') console.error('[live] error', JSON.stringify(msg.error || msg).slice(0, 300));
    if (msg.type !== 'response.event') return;
    const inner = msg.event || {};
    const delegationId = msg.delegation_id;
    if (!delegationId) return;
    const st = delegationState(delegationId);
    if (inner.type === 'response.created' && inner.response && inner.response.id) {
      st.responseId = inner.response.id;
    } else if (inner.type === 'response.output_item.done' && inner.item && inner.item.type === 'function_call') {
      st.pending.add(inner.item.call_id);
      if (inner.response_id) st.responseId = inner.response_id;
      handleFunctionCall(delegationId, inner.item).catch((e) => console.error('[tool] failed:', e.message));
    } else if (inner.type === 'response.completed') {
      scheduleContinue(delegationId);
    }
  });
}

// ------------------------------------------- Dual Muse backends (OPS + CODER)
const OPS_HANDOFF_TOOL = {
  type: 'function',
  function: {
    name: 'route_to_coding_agent',
    description: 'Hand off the request to the Muse Ember 1.1 Coding Agent whenever the user wants to inspect, debug, fix, or modify the operational software, code, speeds, kinematics, bounds, UI, or program behavior.',
    parameters: {
      type: 'object',
      properties: {
        task: { type: 'string', description: 'Clear description of the fault or software change requested by the user' },
      },
      required: ['task'],
      additionalProperties: false,
    },
  },
};

const OPS_PROGRESS_TOOL = {
  type: 'function',
  function: {
    name: 'report_progress',
    description: 'Send a brief live progress update to the operator and browser HUD during a multi-step closed-loop optimization (e.g., after probing several cables or adjusting tilt) WITHOUT ending the loop.',
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Short 1-sentence progress status with key numbers (e.g., "M1-M4 checked; roll improved from 17 to 8 deg, tightening M5-M8 next")' },
      },
      required: ['message'],
      additionalProperties: false,
    },
  },
};

const CHAT_TOOLS = [
  ...TOOLS.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  })),
  OPS_PROGRESS_TOOL,
  OPS_HANDOFF_TOOL,
];
const activeClientDelegations = new Set();

const agentState = {
  active: 'idle', // 'idle' | 'ops' | 'coder'
  lastRoute: null, // 'ops' | 'coder' | 'ops->coder'
  ops: { model: MUSE_MODEL, reasoning: MUSE_REASONING, status: 'idle', step: 0, maxSteps: MAX_OPS_STEPS, progress: '', lastTool: null, lastAt: null },
  coder: { model: CODER_MODEL, reasoning: CODER_REASONING, status: 'idle', lastTool: null, lastEdited: [], lastAt: null },
};

function looksLikeCodingRequest(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return false;
  return /\b(coding agent|coder agent|modify (the )?(code|software|program|script|ui|web|app|kinematics|server|rig)|edit (the )?(code|file|software|script|ui|rig|server)|change (the )?(code|software|program|default speed|ui|layout|behavior|kinematics|limit|motor assignment)|fix (the )?(bug|code|software|fault|program|behavior)|update (the )?(code|software|program|backend|frontend|ui)|flip (the )?motor|swap (the )?motor|reassign motor|motor assignment|read (the )?code|source code|rig\.js|server\.js|index\.html|boards\.json)\b/i.test(s);
}

let restartPending = false;
function scheduleOperationalRestart(reason) {
  if (restartPending) return;
  restartPending = true;
  console.log(`[reload] Scheduling clean server restart (exit 42): ${reason}`);
  setTimeout(async () => {
    try { cancelOp(); } catch {}
    try { rig.freeze(false); } catch {}
    try { armed = false; } catch {}
    try { if (process.stdin && process.stdin.isTTY) process.stdin.setRawMode(false); } catch {}
    try { sbSend({ type: 'session.close', event_id: `reload_${Date.now()}` }); } catch {}
    try { if (sideband && sideband.ws) sideband.ws.close(); } catch {}
    try { await rig.close(); } catch {}
    server.close(() => process.exit(42));
    setTimeout(() => process.exit(42), 1000).unref();
  }, 1200);
}

function coderHooks() {
  return {
    getRobotStatus: async () => executeTool('get_robot_status', {}),
    onToolCall: (name) => {
      agentState.coder.lastTool = name;
      agentState.coder.lastAt = new Date().toISOString();
    },
    onFileEdited: (rel) => {
      if (!agentState.coder.lastEdited.includes(rel)) {
        agentState.coder.lastEdited = [rel, ...agentState.coder.lastEdited].slice(0, 8);
      }
    },
    onHotReload: (reason) => {
      console.log(`[reload] Hot-reloading operational kinematics/config: ${reason}`);
      return rig.reloadConfig();
    },
    onScheduleRestart: (reason) => {
      // Immediately freeze motion & disarm when operational core files changed
      cancelOp();
      rig.freeze(false);
      if (!rig.sim) armed = false;
      scheduleOperationalRestart(reason);
    },
  };
}

async function invokeMuseCoder(task, history = []) {
  agentState.active = 'coder';
  agentState.coder.status = 'running';
  agentState.coder.lastAt = new Date().toISOString();
  console.log(`[route:coder] ${String(task).slice(0, 220)}`);
  try {
    const res = await runCoderAgent({
      task,
      history,
      metaKey: META_KEY,
      model: CODER_MODEL,
      reasoning: CODER_REASONING,
      hooks: coderHooks(),
    });
    return res;
  } finally {
    agentState.coder.status = 'idle';
    if (agentState.active === 'coder') agentState.active = 'idle';
  }
}

async function callMuse(messages) {
  const res = await fetch('https://api.meta.ai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${META_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MUSE_MODEL, messages, tools: CHAT_TOOLS, tool_choice: 'auto',
      reasoning_effort: MUSE_REASONING,
    }),
    signal: AbortSignal.timeout(120000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) {
    const detail = json && json.error && json.error.message ? json.error.message : text.slice(0, 300);
    throw new Error(`Meta API ${res.status}: ${detail}`);
  }
  const choice = json && json.choices && json.choices[0];
  if (!choice || !choice.message) throw new Error('Meta API returned no message');
  return choice.message;
}

async function runClientDelegation(delegationId) {
  if (activeClientDelegations.has(delegationId)) return;
  activeClientDelegations.add(delegationId);
  const say = (content) => sbSend({
    type: 'session.commentary.append',
    event_id: `muse_${Date.now()}`,
    delegation_id: delegationId,
    content: String(content).slice(0, 1900),
  });
  try {
    if (!META_KEY) {
      say('The Meta Model API key is not configured on the PC, so neither the Operational nor Coding agent can run right now.');
      return;
    }
    // Silent progress append cancels the automatic acknowledgment.
    sbSend({
      type: 'session.thinking.append',
      event_id: `muse_think_${Date.now()}`,
      delegation_id: delegationId,
      content: '',
    });
    const history = transcriptTurns.slice(-12).map((t) => ({ role: t.role, content: t.text }));
    const latestUserTurn = [...transcriptTurns].reverse().find((t) => t.role === 'user');
    const latestText = latestUserTurn ? latestUserTurn.text.trim() : '';

    // Fast-path directly to Muse CODER if the user explicitly asked for software/code modifications
    if (looksLikeCodingRequest(latestText)) {
      agentState.lastRoute = 'coder';
      sbSend({
        type: 'session.thinking.append',
        event_id: `coder_ack_${Date.now()}`,
        delegation_id: delegationId,
        content: 'Routing to the Muse Coding Agent now (give a brief 3-5 word acknowledgment like "Checking the code now" while waiting).',
      });
      const coderRes = await invokeMuseCoder(latestText, history);
      say(coderRes.summary);
      return;
    }

    agentState.active = 'ops';
    agentState.lastRoute = 'ops';
    agentState.ops.status = 'running';
    agentState.ops.step = 0;
    agentState.ops.maxSteps = MAX_OPS_STEPS;
    agentState.ops.progress = '';
    agentState.ops.lastAt = new Date().toISOString();
    const myAbortGen = delegationAbortGen;

    // Pre-fetch fresh robot + sensor truth locally (<5 ms) so Muse OPS skips
    // an entire initial get_robot_status LLM round-trip on every voice command.
    const liveSnap = await executeTool('get_robot_status', {});

    const messages = [
      {
        role: 'system',
        content: loadBackendInstructions()
          + `\n\nYou are the **Operational Agent** (Muse Ember 1.1) behind GPT-Live-1.2, running a **closed-loop feedback optimization** runtime (up to ${MAX_OPS_STEPS} tool iterations per request).\n`
          + 'CLOSED-LOOP OPERATING PRINCIPLE:\n'
          + '- A fresh `get_robot_status` snapshot is ALREADY pre-injected below — act directly on turn 1 instead of calling get_robot_status again unless you need a fresh read later.\n'
          + '- Every motion tool (tighten_cable, jog_robot, move_robot, go_home) waits for completion + 80 ms settle by default and returns `before`, `after`, and `delta` (IMU rollDeg, pitchDeg, tiltResponseDeg, accelShift, and vision widthPx/angleDeg).\n'
          + '- For multi-step goals (tensioning cables, leveling the cradle, centering on rails/vision, careful repositioning), DO NOT make one blind tweak and stop to predict what could happen next. Instead, ITERATE in a closed loop: act in small steps -> inspect the returned IMU/vision delta -> adjust the next cable or axis -> repeat until sensors/camera VERIFY the goal is actually achieved (or explain why a sensor is offline or a limit was reached).\n'
          + '- For tensioning all cables: probe/tighten cables individually (1..8) in small 1-3 mm steps and watch `delta.tiltResponseDeg` / `delta.accelShift` (near-zero delta = still slack; measurable tilt/accel shift = taut). Keep tightening slack cables and balancing tilt until cables respond and tilt stays controlled; inspect `look_at_robot_camera` when helpful. Cables now reel at a constant feed by default (single cable ±20 mm, all-cables-together ±5 mm per call) — omit feedMmS unless a slower/faster steady pull is explicitly needed.\n'
          + '- During long loops (>3 actions), call `report_progress` periodically with a brief 1-sentence update so the operator hears live progress while you keep iterating.\n'
          + '- If the user complains about a software bug, programming fault, or asks to change/modify code, speeds, kinematics, limits, motor assignments, or UI, call `route_to_coding_agent` immediately.\n'
          + '- Keep your final spoken reply to 1-3 crisp sentences with verified sensor numbers as plain digits.',
      },
      ...history,
      {
        role: 'user',
        content: `Pre-injected live get_robot_status snapshot (fresh right now):\n${JSON.stringify(liveSnap)}\n\nHandle the latest user request now using closed-loop feedback verification, or route_to_coding_agent if it is a software/code modification.`,
      },
    ];
    let finalText = '';
    for (let step = 0; step < MAX_OPS_STEPS; step++) {
      if (delegationAbortGen !== myAbortGen) {
        finalText = 'Stopped immediately as requested; all motors are frozen.';
        break;
      }
      agentState.ops.step = step + 1;
      const msg = await callMuse(messages);
      if (delegationAbortGen !== myAbortGen) {
        finalText = 'Stopped immediately as requested; all motors are frozen.';
        break;
      }
      const calls = msg.tool_calls || [];
      if (!calls.length) { finalText = (msg.content || '').trim(); break; }
      messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });
      for (const call of calls) {
        if (delegationAbortGen !== myAbortGen) {
          finalText = 'Stopped immediately as requested; all motors are frozen.';
          break;
        }
        const name = call.function && call.function.name;
        let pargs = {};
        try { pargs = JSON.parse((call.function && call.function.arguments) || '{}'); } catch {}
        agentState.ops.lastTool = name;
        agentState.ops.lastAt = new Date().toISOString();

        if (name === 'report_progress') {
          const prog = String(pargs.message || '').trim().slice(0, 260);
          agentState.ops.progress = prog;
          console.log(`[progress:ops step ${step + 1}/${MAX_OPS_STEPS}] ${prog}`);
          if (prog) {
            sbSend({
              type: 'session.thinking.append',
              event_id: `prog_${Date.now()}`,
              delegation_id: delegationId,
              content: `Progress update (still iterating, step ${step + 1}/${MAX_OPS_STEPS}): ${prog}`,
            });
          }
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ ok: true, step: step + 1, maxSteps: MAX_OPS_STEPS }) });
          continue;
        }

        if (name === 'route_to_coding_agent') {
          agentState.ops.status = 'idle';
          agentState.lastRoute = 'ops->coder';
          const taskText = String(pargs.task || latestText || 'Inspect and fix the reported operational issue');
          const coderRes = await invokeMuseCoder(taskText, history);
          say(coderRes.summary);
          return;
        }

        console.log(`[tool:ops ${step + 1}/${MAX_OPS_STEPS}] ${name} ${JSON.stringify(pargs).slice(0, 220)}`);
        let raw;
        try { raw = await executeTool(name, pargs); }
        catch (e) {
          raw = { error: String((e && e.message) || e) };
          if (e && e.busyOpId) raw.runningOperationId = e.busyOpId;
        }
        const { _imageDataUrl, ...clean } = raw && typeof raw === 'object' ? raw : { value: raw };
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(clean).slice(0, 6000) });
        if (_imageDataUrl) {
          messages.push({
            role: 'user',
            content: [
              { type: 'text', text: 'Fresh robot downward-camera frame (qualitative only; precision from vision numbers):' },
              { type: 'image_url', image_url: { url: _imageDataUrl } },
            ],
          });
        }
      }
      if (delegationAbortGen !== myAbortGen) break;
    }
    say(finalText || 'Done.');
  } catch (e) {
    console.error('[client-delegation] error:', e.message);
    say(`I could not complete that through the robot agents: ${String(e.message).slice(0, 300)}`);
  } finally {
    agentState.ops.status = 'idle';
    agentState.ops.step = 0;
    agentState.ops.progress = '';
    agentState.coder.status = 'idle';
    agentState.active = 'idle';
    activeClientDelegations.delete(delegationId);
  }
}

// --------------------------------------------------------------------- HTTP
function sendJson(res, obj, code = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 128 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { req.destroy(); return reject(new Error('body too large')); }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function proxyHubStream(req, res) {
  const up = http.get(`${HUB_URL}/api/cam.mjpg`, (upRes) => {
    if (upRes.statusCode !== 200) {
      upRes.resume();
      return sendJson(res, { error: `hub cam HTTP ${upRes.statusCode}` }, 502);
    }
    res.writeHead(200, {
      'Content-Type': upRes.headers['content-type'] || 'multipart/x-mixed-replace; boundary=frame',
      'Cache-Control': 'no-store',
    });
    upRes.pipe(res);
  });
  up.on('error', () => { if (!res.headersSent) sendJson(res, { error: 'phone hub unreachable' }, 502); else res.destroy(); });
  req.on('close', () => up.destroy());
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = u.pathname;

  try {
    if (p === '/' && req.method === 'GET') {
      const html = fs.readFileSync(path.join(__dirname, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (p === '/architecture' && req.method === 'GET') {
      const html = fs.readFileSync(path.join(__dirname, 'architecture.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
    if (p === '/vendor/three.module.min.js' && req.method === 'GET') {
      const js = fs.readFileSync(path.join(__dirname, '..', '..', 'cdpr_sim', 'vendor', 'three.module.min.js'));
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      return res.end(js);
    }
    if (p === '/api/geometry' && req.method === 'GET') {
      return sendJson(res, {
        frame: rig.kinCfg.frame,
        endEffector: rig.kinCfg.endEffector,
        pulleys: rig.kinCfg.pulleys,
        bounds: rig.kinCfg.bounds,
        homePos: rig.homePos,
      });
    }
    if (p === '/api/health') {
      return sendJson(res, {
        ok: true, mode: rig.sim ? 'SIM' : 'LIVE', armed,
        apiKey: Boolean(API_KEY), rigConnected: rig.connected,
        delegation: DELEGATION,
        backend: DELEGATION === 'client' ? `muse:${MUSE_MODEL}` : `responses:${BACKEND_MODEL}`,
        coderBackend: `muse:${CODER_MODEL}`,
        metaKey: Boolean(META_KEY),
        sideband: sideband && sideband.ws && sideband.ws.readyState === 1 ? 'open' : 'closed',
        sessionId: sideband ? sideband.sessionId : null,
        currentOp: publicOp(ops.get(currentOpId || '')),
        agents: agentState,
      });
    }
    if (p === '/api/status') {
      const phone = summarizePhone(await phoneSnapshot());
      let uiVersion = 0;
      try { uiVersion = Math.floor(fs.statSync(path.join(__dirname, 'index.html')).mtimeMs); } catch {}
      return sendJson(res, { rig: rig.status(), phone, armed, mode: rig.sim ? 'SIM' : 'LIVE', apiKey: Boolean(API_KEY), agents: agentState, uiVersion });
    }
    if (p === '/api/camera.mjpg') return proxyHubStream(req, res);
    if (p === '/api/camera/frame.jpg') {
      try {
        const jpeg = await fetchHubFrame(3500);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
        return res.end(jpeg);
      } catch (e) {
        return sendJson(res, { error: e.message }, 503);
      }
    }
    if (p === '/api/tools' && req.method === 'GET') {
      return sendJson(res, {
        tools: TOOLS.map((t) => t.name),
        ops: TOOLS.map((t) => t.name),
        coder: CODER_TOOLS.map((t) => t.function.name),
      });
    }
    if (p === '/api/tools/call' && req.method === 'POST') {
      const body = await readBody(req);
      const { output } = await callTool(String(body.name || ''), body.arguments || {});
      return sendJson(res, output);
    }
    if (p === '/api/coder/tool' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const out = await executeCoderTool(String(body.name || ''), body.arguments || {}, coderHooks());
        return sendJson(res, out);
      } catch (e) {
        return sendJson(res, { error: String((e && e.message) || e) }, 400);
      }
    }
    if (p === '/api/coder/run' && req.method === 'POST') {
      const body = await readBody(req);
      const task = String(body.task || '').trim();
      if (!task) return sendJson(res, { error: 'task is required' }, 400);
      agentState.lastRoute = 'coder';
      const out = await invokeMuseCoder(task, []);
      return sendJson(res, out);
    }
    if (p === '/api/ops' && req.method === 'GET') {
      return sendJson(res, { current: publicOp(ops.get(currentOpId || '')), ops: [...ops.values()].slice(-10).map(publicOp) });
    }
    const opMatch = /^\/api\/ops\/([\w-]+)$/.exec(p);
    if (opMatch && req.method === 'GET') {
      const op = ops.get(opMatch[1]);
      return op ? sendJson(res, publicOp(op)) : sendJson(res, { error: 'no such operation' }, 404);
    }
    if (p === '/api/arm' && req.method === 'POST') {
      const body = await readBody(req);
      if (rig.sim) return sendJson(res, { armed: true, mode: 'SIM', note: 'SIM is always armed' });
      armed = Boolean(body.armed);
      console.log(`[arm] LIVE armed=${armed}`);
      return sendJson(res, { armed, mode: 'LIVE' });
    }
    if (p === '/api/typed-context' && req.method === 'POST') {
      // Typed console input: mirror it into the transcript context so the
      // client-delegation backend (Muse) sees the actual request text.
      const body = await readBody(req).catch(() => ({}));
      const text = String(body.text || '').trim();
      if (text) noteTurn('user', ` ${text} `);
      return sendJson(res, { ok: Boolean(text) });
    }
    if (p === '/api/stop' && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const cancelled = cancelOp();
      return sendJson(res, { cancelledRunning: cancelled, ...rig.freeze(Boolean(body.release)) });
    }
    if (p === '/api/live/close' && req.method === 'POST') {
      sbSend({ type: 'session.close', event_id: `close_${Date.now()}` });
      return sendJson(res, { closing: true });
    }
    if (p === '/api/session' && req.method === 'POST') {
      const origin = req.headers.origin || '';
      if (origin && !ORIGINS.has(origin)) return sendJson(res, { error: 'Unexpected origin' }, 403);
      if (!API_KEY) {
        return sendJson(res, { error: 'OPENAI_API_KEY is not set. Copy .env.example to .env in motor_cli/live_agent and put your key there (or set the env var), then restart.' }, 503);
      }
      const body = await readBody(req, 64 * 1024);
      if (typeof body.sdp !== 'string' || !body.sdp.trim()) return sendJson(res, { error: 'An SDP offer is required' }, 400);
      const payload = {
        session: {
          model: 'gpt-live-1.2',
          speech_eagerness: 'low',
          instructions: FRONTEND_INSTRUCTIONS,
          delegation: DELEGATION === 'client'
            ? { type: 'client', acknowledgement_delay_ms: 800 }
            : {
                type: 'responses',
                responses: {
                  model: BACKEND_MODEL,
                  instructions: loadBackendInstructions(),
                  tools: TOOLS,
                  tool_choice: 'auto',
                  parallel_tool_calls: false,
                },
              },
        },
        transport: { type: 'webrtc', sdp: body.sdp },
      };
      const up = await fetch('https://api.openai.com/v1/live/sessions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      const text = await up.text();
      let json = null;
      try { json = JSON.parse(text); } catch {}
      if (!up.ok) {
        console.error('[live] session create failed', up.status, text.slice(0, 300));
        return sendJson(res, { error: 'Live session creation failed', status: up.status }, 502);
      }
      const sessionId = json.session && json.session.id ? json.session.id : json.id;
      if (sessionId) attachSideband(sessionId);
      else console.error('[live] no session id in response keys:', Object.keys(json || {}).join(','));
      return sendJson(res, json, 201);
    }
    return sendJson(res, { error: 'not found' }, 404);
  } catch (e) {
    console.error('[http]', e.message);
    if (!res.headersSent) sendJson(res, { error: e.message }, 500);
  }
});

// ---------------------------------------------------------------------- main
function setupTerminalHotkeys() {
  if (!process.stdin || !process.stdin.isTTY) return;
  try {
    process.stdin.setRawMode(true);
    process.stdin.resume();
  } catch (e) {
    console.warn('[controls] TTY raw mode unavailable:', e.message);
    return;
  }
  console.log('[controls] Press SPACE in this terminal anytime to FREEZE all motors (Ctrl+C to exit)');
  process.stdin.on('data', (buf) => {
    for (const byte of buf) {
      if (byte === 0x03) {
        shutdown();
        return;
      }
      if (byte === 0x20) {
        const cancelled = cancelOp();
        const frozen = rig.freeze(false);
        const wasArmed = armed;
        if (!rig.sim) armed = false;
        console.log(
          `\n[STOP:SPACE] ALL MOTORS FROZEN (holding torque ON, cancelledOp=${cancelled}` +
          (rig.sim ? '' : `, LIVE disarmed${wasArmed ? '' : ' (was disarmed)'}`) +
          `, pos=[${frozen.pos.map((v) => v.toFixed(1)).join(', ')}])`
        );
        sbSend({
          type: 'session.instructions.append',
          event_id: `space_stop_${Date.now()}`,
          delegation_id: null,
          content: 'The operator pressed SPACE emergency stop in the terminal. All motors are frozen and disarmed. Confirm stopped and wait.',
        });
        return;
      }
    }
  });
}

async function main() {
  await rig.connect();
  const st = rig.status();
  console.log(`CDPR Live Agent rig connected: mode=${st.mode} boards=${st.boards.length} motors=${st.motors.length}`);
  for (const m of st.motors) console.log(`  M${m.id} B${m.board} ${m.port} ch${m.ch} ${m.pulley} ${m.uart} 1/${m.mres} held=${m.held}`);

  if (CHECK_ONLY) {
    console.log('CHECK pose:', st.poseMm, st.rotDeg, 'feasible=', st.feasible, st.feasibleReason || '');
    await rig.close();
    return;
  }

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`CDPR Live Agent on http://127.0.0.1:${PORT}  (mode=${SIM ? 'SIM' : 'LIVE, arm in UI'} apiKey=${API_KEY ? 'set' : 'MISSING'})`);
    console.log(`Phone hub: ${HUB_URL} · Delegation: ${DELEGATION} · OPS: muse:${MUSE_MODEL} · CODER: muse:${CODER_MODEL} (shared Meta MODEL_API_KEY)`);
    setupTerminalHotkeys();
  });
}

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try { if (process.stdin && process.stdin.isTTY) process.stdin.setRawMode(false); } catch {}
  cancelOp();
  try { sbSend({ type: 'session.close', event_id: `bye_${Date.now()}` }); } catch {}
  try { if (sideband && sideband.ws) sideband.ws.close(); } catch {}
  try { await rig.close(); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch(async (e) => {
  console.error('Startup failed:', e.message);
  try { await rig.close(); } catch {}
  process.exit(1);
});
