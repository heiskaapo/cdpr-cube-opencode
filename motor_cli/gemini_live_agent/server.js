'use strict';

// CDPR Gemini Live Agent: direct Google Gemini Live API (BidiGenerateContent WebSocket)
// <-> rig_worker.js (4 XIAO boards / 8 TMC2209 motors, smooth trapezoidal profiles)
// <-> phone hub :8789 (IMU + downward camera).
//
// Forked from motor_cli/live_agent/ so the OpenAI GPT-Live version remains untouched.
// Key advantages of this fork:
//   1. Direct native tool calling: Gemini Live emits `toolCall` directly over the
//      WebSocket with zero extra backend LLM delegation hop.
//   2. Synchronous verified completion: motion tools await physical completion + settle
//      and return before/after/delta IMU & vision telemetry before Gemini announces "done".
//   3. Smooth continuous trapezoidal motion (ramp-up -> steady cruise -> ramp-down)
//      with OS-timer drift compensation (no 40ms/47ms pulsing).
//   4. Live downward camera video frames streamed directly into Gemini Live.
//
// Safety invariants preserved:
//   - Default mode is SIM (no COM ports). LIVE needs `--live` AND browser ARM button.
//   - Voice tools can NEVER arm LIVE.
//   - Browser STOP, terminal SPACEBAR, and spoken "stop" immediately freeze motors locally.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { RigProxy, sleep, clamp } = require('./rig_proxy');
const { acceptWebSocketUpgrade } = require('./ws_server');
const {
  MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S,
  REEL_FEED_MM_S, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S,
  REEL_SINGLE_MAX_MM, REEL_ALL_MAX_MM,
} = require('./rig');

// ---------------------------------------------------------------- env / args
const ENV_PATH = path.join(__dirname, '.env');
function loadDotEnv() {
  const loaded = {};
  try {
    for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!m || line.trim().startsWith('#')) continue;
      const val = m[2].replace(/^["']|["']$/g, '').trim();
      loaded[m[1]] = val;
      if (process.env[m[1]] === undefined || process.env[m[1]] === '') process.env[m[1]] = val;
    }
  } catch {}
  return loaded;
}
loadDotEnv();

function getGeminiApiKey() {
  // Re-read .env dynamically so pasting the key works even without restarting the server.
  const envFile = loadDotEnv();
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    envFile.GEMINI_API_KEY ||
    envFile.GOOGLE_API_KEY ||
    ''
  ).trim();
}

const args = process.argv.slice(2);
const SIM = !args.includes('--live');
const CHECK_ONLY = args.includes('--check');
const PORT = Number(process.env.CDPR_GEMINI_PORT || 8791);
const HUB_URL = (process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789').replace(/\/+$/, '');
const DEFAULT_MODEL_ENV = (process.env.GEMINI_LIVE_MODEL || 'auto').trim();
const DEFAULT_VOICE = (process.env.GEMINI_LIVE_VOICE || 'Puck').trim();
const VALID_THINKING_LEVELS = new Set(['MINIMAL', 'LOW', 'MEDIUM', 'HIGH', 'OFF']);
function normalizeThinkingLevel(v, fallback = 'LOW') {
  const s = String(v || '').trim().toUpperCase();
  return VALID_THINKING_LEVELS.has(s) ? s : fallback;
}
const DEFAULT_THINKING_LEVEL = normalizeThinkingLevel(process.env.GEMINI_LIVE_THINKING, 'LOW');
const ORIGINS = new Set([`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]);

const GEMINI_WS_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const GEMINI_MODELS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models';

const PREFERRED_LIVE_MODELS = [
  'gemini-live-duplex-1',
  'gemini-live-1',
  'gemini-3.1-flash-live-preview',
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-2.5-flash-native-audio-preview-09-2025',
  'gemini-2.5-flash-preview-native-audio-dialog',
  'gemini-2.0-flash-live-001',
];

const rig = new RigProxy({ sim: SIM });
let armed = SIM; // SIM counts as armed; LIVE waits for the browser ARM button.

// --------------------------------------------------------- Gemini Tool Schema
// Gemini Live BidiGenerateContent uses OpenAPI-style UPPERCASE types.
const gNum = (description) => ({ type: 'NUMBER', description });
const gInt = (description) => ({ type: 'INTEGER', description });
const gBool = (description) => ({ type: 'BOOLEAN', description });
const gStr = (description) => ({ type: 'STRING', description });

function gTool(name, description, properties, required = []) {
  const decl = {
    name,
    description,
    parameters: {
      type: 'OBJECT',
      properties,
    },
  };
  if (required.length) decl.parameters.required = required;
  return decl;
}

const CORNER_ENUM = ['TOP_FL', 'BOT_FL', 'TOP_FR', 'BOT_FR', 'TOP_BL', 'BOT_BL', 'TOP_BR', 'BOT_BR'];

function normalizeCorner(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (CORNER_ENUM.includes(s)) return s;
  const isTop = /(^|_)(TOP|UPPER|HIGH)(_|$)|^T[FB][LR]$/.test(s);
  const isBot = /(^|_)(BOT|BOTTOM|LOWER|LOW)(_|$)|^B[FB][LR]$/.test(s);
  const isFront = /(^|_)(FRONT|FWD)(_|$)|F[LR]$/.test(s);
  const isBack = /(^|_)(BACK|REAR)(_|$)|[TB]B[LR]$/.test(s);
  const isLeft = /(^|_)LEFT(_|$)|L$/.test(s);
  const isRight = /(^|_)RIGHT(_|$)|R$/.test(s);
  if ((isTop !== isBot) && (isFront !== isBack) && (isLeft !== isRight)) {
    return `${isTop ? 'TOP' : 'BOT'}_${isFront ? 'F' : 'B'}${isLeft ? 'L' : 'R'}`;
  }
  return null;
}

function resolveMotorByCornerOrId(motorId, corner) {
  if (corner != null && corner !== '') {
    const c = normalizeCorner(corner);
    if (!c) throw new Error(`Invalid corner "${corner}". Use one of: ${CORNER_ENUM.join(', ')}`);
    const found = Object.values(rig.motors).find((m) => m.pulley === c);
    if (!found) throw new Error(`No motor mapped to corner ${c}`);
    return found.id;
  }
  if (motorId != null && motorId !== '') {
    const id = Number(motorId);
    if (!Number.isInteger(id) || id < 1 || id > 8) {
      throw new Error('motorId must be 1..8 or omitted for all cables');
    }
    return id;
  }
  return null;
}

const GEMINI_FUNCTION_DECLARATIONS = [
  gTool(
    'get_robot_status',
    'Read fresh robot and sensor truth: commanded pose (mm/deg), homed state, workspace feasibility and cable tensions, all 8 motors (id 1..8, board, port, pulley corner, UART or STEP/DIR, microstepping, held state, estimated cable length), phone IMU (rollDeg, pitchDeg, gyro, accel), downward-camera vision detector (ok, widthPx, angleDeg, cross), and armed/mode status. Always trust these numbers instead of guessing from video.',
    {}
  ),
  gTool(
    'move_robot',
    `Move the phone cradle smoothly (trapezoidal ramp-up -> steady cruise -> ramp-down) to an absolute 6-DOF pose in millimetres and degrees. Omit any field to keep its current value. Returns immediately when physical motion completes with state="ready" (ready=true) plus pose and before/after/delta IMU & vision telemetry. Allowed pose box: X -55..55, Y -55..55, Z 0..270, roll -25..25, pitch -25..25, yaw -30..30.`,
    {
      xMm: gNum('Target X position in mm (-55..55)'),
      yMm: gNum('Target Y position in mm (-55..55)'),
      zMm: gNum('Target Z height in mm (0..270)'),
      rollDeg: gNum('Target roll in degrees (-25..25)'),
      pitchDeg: gNum('Target pitch in degrees (-25..25)'),
      yawDeg: gNum('Target yaw in degrees (-30..30)'),
      speedMmS: gNum(`Cruise speed in mm/s (${MOVE_MIN_SPEED_MM_S}..${MOVE_MAX_SPEED_MM_S}, default ${MOVE_DEFAULT_SPEED_MM_S})`),
    }
  ),
  gTool(
    'jog_robot',
    `Relative smooth trapezoidal move from the current pose: dxMm/dyMm/dzMm in mm (each clamped to -80..80), dRollDeg/dPitchDeg/dYawDeg in degrees (each clamped to -20..20). Returns immediately when physical motion completes with state="ready" (ready=true) plus pose and before/after/delta IMU & vision feedback.`,
    {
      dxMm: gNum('Relative delta X in mm (-80..80)'),
      dyMm: gNum('Relative delta Y in mm (-80..80)'),
      dzMm: gNum('Relative delta Z in mm (-80..80)'),
      dRollDeg: gNum('Relative delta roll in degrees (-20..20)'),
      dPitchDeg: gNum('Relative delta pitch in degrees (-20..20)'),
      dYawDeg: gNum('Relative delta yaw in degrees (-20..20)'),
      speedMmS: gNum(`Cruise speed in mm/s (${MOVE_MIN_SPEED_MM_S}..${MOVE_MAX_SPEED_MM_S}, default ${MOVE_DEFAULT_SPEED_MM_S})`),
    }
  ),
  gTool(
    'tighten_cable',
    `Continuously reel cable(s) in to tighten (positive amountMm) or out to loosen (negative amountMm) using a smooth trapezoidal profile (ramp-up -> steady feed -> ramp-down). Prefer passing corner (TOP_FL, BOT_FL, TOP_FR, BOT_FR, TOP_BL, BOT_BL, TOP_BR, BOT_BR — already in operator view: FL=front-left, FR=front-right, BL=back-left, BR=back-right) OR motorId 1..8 for one cable (clamped to ±${REEL_SINGLE_MAX_MM} mm). Omit both corner and motorId to reel all 8 cables together smoothly (clamped to ±${REEL_ALL_MAX_MM} mm per cable). Returns immediately when reeling finishes with state="ready" (ready=true) and before/after/delta IMU & vision readings.`,
    {
      corner: {
        type: 'STRING',
        enum: CORNER_ENUM,
        description: 'Preferred: cable corner in operator perspective (TOP_FL, BOT_FL, TOP_FR, BOT_FR, TOP_BL, BOT_BL, TOP_BR, BOT_BR). Omit both corner and motorId for all 8 cables.',
      },
      motorId: gInt('Optional Motor ID 1..8 if the operator explicitly names a motor number. Ignored if corner is set.'),
      amountMm: gNum(`Cable length to reel in mm. Positive tightens (reels in), negative loosens (reels out). Clamped to ±${REEL_SINGLE_MAX_MM} mm single cable, ±${REEL_ALL_MAX_MM} mm all cables.`),
      feedMmS: gNum(`Steady reel cruise speed in mm/s (${REEL_FEED_MIN_MM_S}..${REEL_FEED_MAX_MM_S}, default ${REEL_FEED_MM_S})`),
    },
    ['amountMm']
  ),
  gTool(
    'reel_cables',
    `Simultaneously reel any chosen subset of cables (1..8) by individual signed amounts in ONE synchronized smooth trapezoidal move (ramp-up -> steady cruise -> ramp-down). Specify each move by corner (preferred: TOP_FL, BOT_FL, TOP_FR, BOT_FR, TOP_BL, BOT_BL, TOP_BR, BOT_BR — already in operator view) or motorId 1..8. Returns immediately when reeling finishes with state="ready" (ready=true) and before/after/delta IMU & vision readings.`,
    {
      moves: {
        type: 'ARRAY',
        description: 'List of per-cable movements to execute simultaneously.',
        items: {
          type: 'OBJECT',
          properties: {
            corner: {
              type: 'STRING',
              enum: CORNER_ENUM,
              description: 'Preferred: cable corner in operator view (TOP_FL, BOT_FL, TOP_FR, BOT_FR, TOP_BL, BOT_BL, TOP_BR, BOT_BR).',
            },
            motorId: gInt('Optional Motor ID 1..8 (used if corner is omitted).'),
            amountMm: gNum(`Signed cable reel in mm (+ tightens, - loosens, clamped to ±${REEL_SINGLE_MAX_MM} mm)`),
          },
          required: ['amountMm'],
        },
      },
      feedMmS: gNum(`Steady cruise feed speed for the fastest cable in mm/s (${REEL_FEED_MIN_MM_S}..${REEL_FEED_MAX_MM_S}, default ${REEL_FEED_MM_S})`),
    },
    ['moves']
  ),
  gTool(
    'go_home',
    `Smoothly move the cradle back to the configured home pose and zero home there. Returns immediately when motion finishes with state="ready" (ready=true) and before/after/delta telemetry.`,
    {
      speedMmS: gNum(`Cruise speed in mm/s (${MOVE_MIN_SPEED_MM_S}..${MOVE_MAX_SPEED_MM_S}, default ${MOVE_DEFAULT_SPEED_MM_S})`),
    }
  ),
  gTool(
    'zero_home',
    'Declare the CURRENT physical position as home (no motor motion). ONLY call when the operator explicitly says the current position is home.',
    {}
  ),
  gTool(
    'set_all_hold',
    'Lock (on=true) or release (on=false) stepper holding torque on all 8 motors.',
    {
      on: gBool('true to lock all 8 motors with holding torque, false to release torque'),
    },
    ['on']
  ),
  gTool(
    'stop_all',
    'Emergency freeze all motors immediately. Keep release=false (holds torque so cradle does not drop) unless the operator explicitly asks to release/drop torque.',
    {
      release: gBool('Set true ONLY if the user explicitly asks to release holding torque (cradle goes slack). Default false.'),
    }
  ),
  gTool(
    'cancel_operation',
    'Cancel a currently running motion operation immediately and freeze motors with holding torque ON.',
    {
      operationId: gStr('Optional operationId to cancel; omit to cancel the current running operation.'),
    }
  ),
  gTool(
    'get_operation',
    'Inspect the status (running/completed/failed/cancelled) and result of the current or a specific operation.',
    {
      operationId: gStr('Optional operationId; omit for the current/most recent operation.'),
    }
  ),
  gTool(
    'look_at_robot_camera',
    'Capture a fresh downward phone-camera image and inject it directly into your visual stream, alongside fresh IMU and vision detector numbers.',
    {}
  ),
];

function buildSystemInstruction(initialSnap) {
  const motorLines = (initialSnap && initialSnap.rig && initialSnap.rig.motors || [])
    .map((m) => `  M${m.id}: ${m.pulley} (Board ${m.board} ch${m.ch}, ${m.uart}, 1/${m.mres}, held=${m.held})`)
    .join('\n');

  return [
    'You are Gemini Live controlling a physical 8-cable CDPR (Cable-Driven Parallel Robot): a OnePlus 8 phone cradle suspended by 8 cables inside a 3030 aluminum cube frame.',
    'Coordinates: millimetres, Z-up, origin centered between cable anchors in XY; Z=0 bottom anchor plane, Z=270 top anchor plane. Allowed pose box: X -55..55, Y -55..55, Z 0..270, roll -25..25, pitch -25..25, yaw -30..30 deg. The phone camera points straight down.',
    '',
    'CRITICAL ACCURACY & TIMING RULES:',
    '- NEVER say an action is done, moved, tightened, or finished BEFORE you receive its toolResponse with `state: "ready"` (`ready: true`). Only announce completion after the tool returns ready.',
    '- Every motor tool (`move_robot`, `jog_robot`, `tighten_cable`, `reel_cables`, `go_home`) executes smooth continuous trapezoidal motion (ramp-up -> steady cruise -> ramp-down) and returns `state: "ready"` (`ready: true`) the instant the motors finish — no extra wait or polling is needed.',
    '- Prefer smooth, decisive continuous moves over tiny twitchy pulses: for example, if the user asks to tighten a cable by 15 mm or move up 30 mm, issue it in ONE clean tool call (or use `reel_cables` to adjust multiple cables together simultaneously) rather than breaking it into tiny 1–2 mm pulses.',
    '- For closed-loop goals (tensioning unknown slack, leveling tilt, aligning with vision), check `delta.tiltResponseDeg` / `delta.accelShift` / `after.rollDeg` / `after.pitchDeg` after each move and iterate until sensors confirm the goal.',
    '- If mode is SIM, state clearly that motion is simulated and nothing physical moved. If LIVE is not armed, tools will refuse — tell the operator to press ARM LIVE in the browser.',
    '- Corner names and IMU signs are ALREADY in the operator\'s direct perspective: FL = front-left, FR = front-right, BL = back-left, BR = back-right. NEVER mentally flip or mirror left/right or front/back. Always prefer passing `corner` (e.g. `corner: "BOT_FL"` for front bottom left) to `tighten_cable` and `reel_cables` unless the operator explicitly gives a motor number.',
    '- Rail order along the phone: back end beam, plus-marked rail (camera end), minus-marked rail (charging-port end), front beam.',
    '- Keep spoken replies crisp, natural, and short (1–2 sentences). Speak numbers clearly as digits ("X 20, Y minus 10, Z 150"). Never invent numbers.',
    '',
    `Current live state at session start: mode=${initialSnap ? initialSnap.mode : '?'}, armed=${initialSnap ? initialSnap.armed : '?'}, pose=${JSON.stringify(initialSnap && initialSnap.rig ? initialSnap.rig.poseMm : [])} mm, rot=${JSON.stringify(initialSnap && initialSnap.rig ? initialSnap.rig.rotDeg : [])} deg.`,
    motorLines ? `Motor-to-pulley mapping:\n${motorLines}` : '',
  ].filter(Boolean).join('\n');
}

// ---------------------------------------------------------------- phone hub
let hubCache = { at: 0, data: null };
async function phoneSnapshot(forceFresh = false) {
  if (!forceFresh && hubCache.data && Date.now() - hubCache.at < 100) return hubCache.data;
  let data = null;
  try {
    const res = await fetch(`${HUB_URL}/api/status`, { signal: AbortSignal.timeout(250) });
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

function fetchHubFrame(timeoutMs = 3500) {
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
      resolveDone(op);
    }
  })();
  return op;
}

async function waitForOpWithFeedback(op, beforePhone, extra = {}) {
  await op.done;
  const afterPhone = summarizePhone(await phoneSnapshot(true));
  const isReady = op.status === 'completed';
  return {
    state: isReady ? 'ready' : op.status,
    ready: isReady,
    done: isReady,
    operationId: op.id,
    status: op.status,
    error: op.error || null,
    mode: rig.sim ? 'SIM' : 'LIVE',
    ...extra,
    result: op.result || null,
    poseMm: rig.status().poseMm,
    rotDeg: rig.status().rotDeg,
    before: compactSensor(beforePhone),
    after: compactSensor(afterPhone),
    delta: computeSensorDelta(beforePhone, afterPhone),
  };
}

function cancelOp(id) {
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
      if (Math.max(...delta) > 200 || Math.max(...rDelta) > 35) {
        throw new Error(`jump too large (dx/dy/dz up to ${Math.max(...delta).toFixed(0)} mm, rot up to ${Math.max(...rDelta).toFixed(0)} deg) — split into smaller moves`);
      }
      const speed = clamp(Number(a.speedMmS) || MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S);
      const beforePhone = summarizePhone(await phoneSnapshot(true));
      const op = startOp('move', (signal) => rig.moveTo(target.pos, target.rot, { speedMmS: speed, signal }));
      return waitForOpWithFeedback(op, beforePhone, { target, speedMmS: speed });
    }
    case 'jog_robot': {
      needArmed();
      const d = [a.dxMm, a.dyMm, a.dzMm].map((v) => clamp(Number(v) || 0, -80, 80));
      const dr = [a.dRollDeg, a.dPitchDeg, a.dYawDeg].map((v) => clamp(Number(v) || 0, -20, 20));
      if (d.every((v) => v === 0) && dr.every((v) => v === 0)) throw new Error('jog_robot needs a non-zero delta');
      const speed = clamp(Number(a.speedMmS) || MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S);
      const targetPos = rig.pose.pos.map((v, i) => v + d[i]);
      const targetRot = rig.pose.rot.map((v, i) => v + dr[i]);
      const beforePhone = summarizePhone(await phoneSnapshot(true));
      const op = startOp('jog', (signal) => rig.moveTo(targetPos, targetRot, { speedMmS: speed, signal }));
      return waitForOpWithFeedback(op, beforePhone, { deltaMm: d, deltaDeg: dr, targetPos, targetRot, speedMmS: speed });
    }
    case 'tighten_cable': {
      needArmed();
      const amount = Number(a.amountMm);
      if (!Number.isFinite(amount) || amount === 0) throw new Error('tighten_cable needs a non-zero amountMm (positive tightens)');
      const motorId = resolveMotorByCornerOrId(a.motorId, a.corner);
      const feedMmS = clamp(Number(a.feedMmS) || REEL_FEED_MM_S, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
      const effectiveAmount = motorId
        ? clamp(amount, -REEL_SINGLE_MAX_MM, REEL_SINGLE_MAX_MM)
        : clamp(amount, -REEL_ALL_MAX_MM, REEL_ALL_MAX_MM);
      const beforePhone = summarizePhone(await phoneSnapshot(true));
      const pulley = motorId && rig.motors[motorId] ? rig.motors[motorId].pulley : 'all';
      const op = startOp('tighten', (signal) => rig.tighten({ motorId, amountMm: effectiveAmount, feedMmS }, { signal }));
      return waitForOpWithFeedback(op, beforePhone, { motorId: motorId || 'all', corner: pulley, pulley, amountMm: effectiveAmount, feedMmS });
    }
    case 'reel_cables': {
      needArmed();
      const rawMoves = Array.isArray(a.moves) ? a.moves : [];
      if (!rawMoves.length) throw new Error('reel_cables requires a non-empty moves array');
      const cleaned = [];
      for (const mv of rawMoves) {
        const motorId = resolveMotorByCornerOrId(mv && mv.motorId, mv && mv.corner);
        const amountMm = clamp(Number(mv && mv.amountMm) || 0, -REEL_SINGLE_MAX_MM, REEL_SINGLE_MAX_MM);
        if (!motorId) {
          throw new Error(`Each move in reel_cables needs corner or motorId (got ${JSON.stringify(mv)})`);
        }
        if (amountMm !== 0) cleaned.push({ motorId, mmSigned: amountMm });
      }
      if (!cleaned.length) throw new Error('reel_cables needs at least one non-zero amountMm');
      const feedMmS = clamp(Number(a.feedMmS) || REEL_FEED_MM_S, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
      const beforePhone = summarizePhone(await phoneSnapshot(true));
      const op = startOp('reel_cables', (signal) => rig.reelCables({ moves: cleaned, feedMmS }, { signal }));
      return waitForOpWithFeedback(op, beforePhone, { moves: cleaned, feedMmS });
    }
    case 'go_home': {
      needArmed();
      const speed = clamp(Number(a.speedMmS) || MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S);
      const beforePhone = summarizePhone(await phoneSnapshot(true));
      const op = startOp('go_home', (signal) => rig.goHome({ signal, speedMmS: speed }));
      return waitForOpWithFeedback(op, beforePhone, { homeMm: rig.homePos, speedMmS: speed });
    }
    case 'zero_home': {
      needArmed();
      return { zeroed: true, ...(await rig.zeroHome()) };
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
      if (!op) return { state: 'ready', ready: true, done: true, error: 'no such operation', operationId: a.operationId || null };
      const isReady = op.status === 'completed';
      return {
        state: isReady ? 'ready' : op.status,
        ready: op.status !== 'running',
        done: isReady,
        ...publicOp(op),
      };
    }
    case 'look_at_robot_camera': {
      const phone = summarizePhone(await phoneSnapshot(true));
      let jpegBase64 = null;
      if (phone.camOnline) {
        try {
          const jpeg = await fetchHubFrame(3500);
          if (jpeg && jpeg.length > 200) jpegBase64 = jpeg.toString('base64');
        } catch {}
      }
      return {
        injectedToLiveStream: Boolean(jpegBase64),
        note: jpegBase64
          ? 'Fresh downward-camera frame injected into your live visual input; use vision/IMU numbers for precision.'
          : 'Camera frame unavailable right now; check phone.camOnline and vision numbers.',
        phone,
        _jpegBase64: jpegBase64,
      };
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

async function callTool(name, argsObj) {
  try {
    const out = await executeTool(name, argsObj || {});
    const { _jpegBase64, ...clean } = out || {};
    const withState = {
      state: 'ready',
      ready: true,
      done: true,
      ...clean,
    };
    return { output: withState, jpegBase64: _jpegBase64 || null };
  } catch (e) {
    const payload = {
      state: 'error',
      ready: false,
      done: false,
      error: String((e && e.message) || e),
    };
    if (e && e.busyOpId) {
      payload.state = 'busy';
      payload.runningOperationId = e.busyOpId;
    }
    return { output: payload, jpegBase64: null };
  }
}

// --------------------------------------------------- Gemini model discovery
let modelsCache = { at: 0, liveModels: [], resolved: null };

async function listGeminiLiveModels(force = false) {
  const key = getGeminiApiKey();
  if (!key) return { liveModels: [], resolved: null, error: 'GEMINI_API_KEY not set' };
  if (!force && modelsCache.liveModels.length && Date.now() - modelsCache.at < 60000) {
    return modelsCache;
  }
  try {
    const res = await fetch(`${GEMINI_MODELS_ENDPOINT}?key=${encodeURIComponent(key)}&pageSize=100`, {
      signal: AbortSignal.timeout(8000),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !Array.isArray(json.models)) {
      const msg = (json && json.error && json.error.message) || `HTTP ${res.status}`;
      return { liveModels: [], resolved: null, error: msg };
    }
    const liveModels = json.models
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('bidiGenerateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);

    let resolved = null;
    for (const pref of PREFERRED_LIVE_MODELS) {
      if (liveModels.includes(pref)) { resolved = pref; break; }
    }
    if (!resolved && liveModels.length) resolved = liveModels[0];
    modelsCache = { at: Date.now(), liveModels, resolved };
    return modelsCache;
  } catch (e) {
    return { liveModels: [], resolved: null, error: e.message };
  }
}

async function resolveModelName(requested) {
  const req = String(requested || '').trim().replace(/^models\//, '');
  if (req && req.toLowerCase() !== 'auto') return req;
  if (DEFAULT_MODEL_ENV && DEFAULT_MODEL_ENV.toLowerCase() !== 'auto') {
    return DEFAULT_MODEL_ENV.replace(/^models\//, '');
  }
  const disc = await listGeminiLiveModels();
  return disc.resolved || 'gemini-live-1';
}

// --------------------------------------------------- Gemini Live WS Bridge
const liveState = {
  connected: false,
  model: null,
  voice: DEFAULT_VOICE,
  thinkingLevel: DEFAULT_THINKING_LEVEL,
  activeTool: null,
  lastToolAt: null,
  toolCount: 0,
};

let activeSession = null; // { clientWs, geminiWs, setupDone, model, cancelledIds, transcriptBuf, transcriptAt }

function closeActiveSession(reason = 'replaced') {
  if (!activeSession) return;
  const s = activeSession;
  activeSession = null;
  liveState.connected = false;
  liveState.activeTool = null;
  try { if (s.geminiWs && s.geminiWs.readyState <= 1) s.geminiWs.close(1000, reason); } catch {}
}

function handleVoiceStopGuardrail(session, text) {
  const now = Date.now();
  if (now - session.transcriptAt > 4000) session.transcriptBuf = '';
  session.transcriptAt = now;
  session.transcriptBuf = (session.transcriptBuf + ' ' + text).slice(-300);
  if (/\b(stop|halt|freeze|seis|pysäyt|lopeta)\b/i.test(session.transcriptBuf)) {
    const cur = currentOpId && ops.get(currentOpId);
    if (cur && cur.status === 'running') {
      console.log(`[guardrail] voice stop detected -> cancelling ${cur.id}`);
      cancelOp(cur.id);
      session.clientWs.sendJson({ type: 'guardrail_stop', operationId: cur.id });
    }
    session.transcriptBuf = '';
  }
}

function attachBrowserWs(clientWs) {
  console.log('[ws] browser connected');

  async function startGemini(opts = {}) {
    const apiKey = getGeminiApiKey();
    if (!apiKey) {
      clientWs.sendJson({
        type: 'error',
        message: 'GEMINI_API_KEY is missing. Put GEMINI_API_KEY=... in motor_cli/gemini_live_agent/.env and click Voice again.',
      });
      return;
    }

    closeActiveSession('restarting');
    const model = await resolveModelName(opts.model);
    const voice = String(opts.voice || liveState.voice || DEFAULT_VOICE || 'Puck').trim();
    const thinkingLevel = normalizeThinkingLevel(opts.thinkingLevel, liveState.thinkingLevel || DEFAULT_THINKING_LEVEL);
    const initialSnap = await executeTool('get_robot_status', {});

    const url = `${GEMINI_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
    console.log(`[gemini] connecting model=${model} voice=${voice} thinking=${thinkingLevel}`);

    const geminiWs = new WebSocket(url);
    const session = {
      clientWs,
      geminiWs,
      setupDone: false,
      model,
      voice,
      thinkingLevel,
      cancelledIds: new Set(),
      transcriptBuf: '',
      transcriptAt: 0,
    };
    activeSession = session;
    liveState.model = model;
    liveState.voice = voice;
    liveState.thinkingLevel = thinkingLevel;

    geminiWs.addEventListener('open', () => {
      if (activeSession !== session) return;
      const generationConfig = {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: voice },
          },
        },
      };
      if (thinkingLevel !== 'OFF') {
        generationConfig.thinkingConfig = { thinkingLevel };
      }
      const setupPayload = {
        setup: {
          model: `models/${model}`,
          generationConfig,
          systemInstruction: {
            parts: [{ text: buildSystemInstruction(initialSnap) }],
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
        },
      };
      geminiWs.send(JSON.stringify(setupPayload));
    });

    geminiWs.addEventListener('message', async (ev) => {
      if (activeSession !== session) return;
      let rawText;
      if (typeof ev.data === 'string') {
        rawText = ev.data;
      } else if (ev.data instanceof ArrayBuffer) {
        rawText = Buffer.from(ev.data).toString('utf8');
      } else if (typeof ev.data?.text === 'function') {
        rawText = await ev.data.text();
      } else {
        rawText = String(ev.data);
      }

      let msg;
      try { msg = JSON.parse(rawText); } catch { return; }

      if (msg.setupComplete) {
        session.setupDone = true;
        liveState.connected = true;
        console.log(`[gemini] setupComplete (${model}, thinking=${thinkingLevel})`);
        clientWs.sendJson({
          type: 'setup_complete',
          model,
          voice,
          thinkingLevel,
          tools: GEMINI_FUNCTION_DECLARATIONS.length,
        });
        return;
      }

      if (msg.toolCallCancellation && Array.isArray(msg.toolCallCancellation.ids)) {
        for (const id of msg.toolCallCancellation.ids) session.cancelledIds.add(id);
        console.log('[gemini] toolCallCancellation:', msg.toolCallCancellation.ids.join(','));
        cancelOp();
        clientWs.sendJson({ type: 'tool_cancelled', ids: msg.toolCallCancellation.ids });
        return;
      }

      if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
        const calls = msg.toolCall.functionCalls;
        const responses = [];
        for (const fc of calls) {
          const callId = fc.id;
          const name = fc.name;
          const pargs = fc.args || {};
          if (session.cancelledIds.has(callId)) continue;

          liveState.activeTool = name;
          liveState.lastToolAt = new Date().toISOString();
          liveState.toolCount += 1;
          console.log(`[tool:gemini] ${name} ${JSON.stringify(pargs).slice(0, 220)}`);
          clientWs.sendJson({ type: 'tool_start', id: callId, name, args: pargs });

          const t0 = Date.now();
          const { output, jpegBase64 } = await callTool(name, pargs);
          const ms = Date.now() - t0;
          console.log(`[tool:gemini] ${name} finished in ${ms} ms`);

          if (liveState.activeTool === name) liveState.activeTool = null;
          clientWs.sendJson({ type: 'tool_done', id: callId, name, ms, output });

          if (session.cancelledIds.has(callId) || activeSession !== session || geminiWs.readyState !== 1) {
            continue;
          }
          // If look_at_robot_camera captured a fresh frame, push it right into Gemini's video input.
          if (jpegBase64 && geminiWs.readyState === 1) {
            geminiWs.send(JSON.stringify({
              realtimeInput: {
                video: { mimeType: 'image/jpeg', data: jpegBase64 },
              },
            }));
          }
          responses.push({
            id: callId,
            name,
            response: { output },
          });
        }
        if (responses.length && activeSession === session && geminiWs.readyState === 1) {
          geminiWs.send(JSON.stringify({
            toolResponse: { functionResponses: responses },
          }));
        }
        return;
      }

      // Top-level or nested transcriptions
      const inTx = msg.inputTranscription || (msg.serverContent && msg.serverContent.inputTranscription);
      if (inTx && inTx.text) {
        handleVoiceStopGuardrail(session, inTx.text);
        clientWs.sendJson({ type: 'transcript', role: 'user', text: inTx.text });
      }
      const outTx = msg.outputTranscription || (msg.serverContent && msg.serverContent.outputTranscription);
      if (outTx && outTx.text) {
        clientWs.sendJson({ type: 'transcript', role: 'assistant', text: outTx.text });
      }

      if (msg.serverContent) {
        const sc = msg.serverContent;
        if (sc.interrupted) {
          clientWs.sendJson({ type: 'interrupted' });
        }
        if (sc.modelTurn && Array.isArray(sc.modelTurn.parts)) {
          for (const part of sc.modelTurn.parts) {
            if (part.inlineData && part.inlineData.data && /^audio\/pcm/i.test(part.inlineData.mimeType || '')) {
              const pcm = Buffer.from(part.inlineData.data, 'base64');
              clientWs.sendBinary(pcm);
            } else if (part.text && !part.thought) {
              clientWs.sendJson({ type: 'model_text', text: part.text });
            }
          }
        }
        if (sc.turnComplete) {
          clientWs.sendJson({ type: 'turn_complete' });
        }
      }
    });

    geminiWs.addEventListener('error', (err) => {
      const m = (err && err.message) || 'Gemini WebSocket error';
      console.error('[gemini] error:', m);
      if (activeSession === session) {
        clientWs.sendJson({ type: 'error', message: m });
      }
    });

    geminiWs.addEventListener('close', (ev) => {
      console.log(`[gemini] closed code=${ev.code} reason=${ev.reason || ''}`);
      if (activeSession === session) {
        activeSession = null;
        liveState.connected = false;
        liveState.activeTool = null;
        clientWs.sendJson({
          type: 'closed',
          code: ev.code,
          reason: ev.reason || (ev.code === 1008 ? 'Model or policy rejected — check GEMINI_API_KEY and model selection.' : 'Session closed'),
        });
      }
    });
  }

  clientWs.on('binary', (pcmBuf) => {
    if (!activeSession || activeSession.clientWs !== clientWs || !activeSession.setupDone) return;
    if (activeSession.geminiWs.readyState !== 1) return;
    activeSession.geminiWs.send(JSON.stringify({
      realtimeInput: {
        audio: {
          mimeType: 'audio/pcm;rate=16000',
          data: pcmBuf.toString('base64'),
        },
      },
    }));
  });

  clientWs.on('text', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'start' || msg.type === 'reconfigure') {
      startGemini(msg).catch((e) => {
        console.error(`[gemini] ${msg.type} failed:`, e.message);
        clientWs.sendJson({ type: 'error', message: e.message });
      });
    } else if (msg.type === 'stop_session') {
      closeActiveSession('user ended');
    } else if (msg.type === 'video_frame' && msg.data) {
      if (!activeSession || activeSession.clientWs !== clientWs || !activeSession.setupDone) return;
      if (activeSession.geminiWs.readyState !== 1) return;
      activeSession.geminiWs.send(JSON.stringify({
        realtimeInput: {
          video: {
            mimeType: 'image/jpeg',
            data: String(msg.data),
          },
        },
      }));
    } else if (msg.type === 'text' && msg.text) {
      if (!activeSession || activeSession.clientWs !== clientWs || !activeSession.setupDone) return;
      if (activeSession.geminiWs.readyState !== 1) return;
      handleVoiceStopGuardrail(activeSession, String(msg.text));
      activeSession.geminiWs.send(JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text: String(msg.text) }] }],
          turnComplete: true,
        },
      }));
    }
  });

  clientWs.on('close', () => {
    if (activeSession && activeSession.clientWs === clientWs) {
      closeActiveSession('browser disconnected');
    }
    console.log('[ws] browser disconnected');
  });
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
    if (p === '/api/health' && req.method === 'GET') {
      const hasKey = Boolean(getGeminiApiKey());
      return sendJson(res, {
        ok: true,
        provider: 'google-gemini-live',
        mode: rig.sim ? 'SIM' : 'LIVE',
        armed,
        hostPid: process.pid,
        workerPid: rig.workerPid,
        rigConnected: rig.connected,
        apiKey: hasKey,
        envPath: ENV_PATH,
        live: liveState,
        tools: GEMINI_FUNCTION_DECLARATIONS.map((t) => t.name),
        currentOp: publicOp(ops.get(currentOpId || '')),
      });
    }
    if (p === '/api/models' && req.method === 'GET') {
      const disc = await listGeminiLiveModels(u.searchParams.get('refresh') === '1');
      return sendJson(res, {
        configured: DEFAULT_MODEL_ENV,
        resolved: disc.resolved || (DEFAULT_MODEL_ENV !== 'auto' ? DEFAULT_MODEL_ENV : 'gemini-live-1'),
        liveModels: disc.liveModels,
        preferred: PREFERRED_LIVE_MODELS,
        error: disc.error || null,
      });
    }
    if (p === '/api/config' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.thinkingLevel !== undefined) {
        liveState.thinkingLevel = normalizeThinkingLevel(body.thinkingLevel, liveState.thinkingLevel);
      }
      if (body.voice) liveState.voice = String(body.voice).trim();
      if (body.model) liveState.model = String(body.model).trim();
      return sendJson(res, {
        ok: true,
        thinkingLevel: liveState.thinkingLevel,
        voice: liveState.voice,
        model: liveState.model,
      });
    }
    if (p === '/api/status' && req.method === 'GET') {
      const phone = summarizePhone(await phoneSnapshot());
      return sendJson(res, {
        rig: rig.status(),
        phone,
        armed,
        mode: rig.sim ? 'SIM' : 'LIVE',
        apiKey: Boolean(getGeminiApiKey()),
        live: liveState,
        currentOp: publicOp(ops.get(currentOpId || '')),
      });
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
        tools: GEMINI_FUNCTION_DECLARATIONS.map((t) => t.name),
        declarations: GEMINI_FUNCTION_DECLARATIONS,
      });
    }
    if (p === '/api/tools/call' && req.method === 'POST') {
      const body = await readBody(req);
      const { output } = await callTool(String(body.name || ''), body.arguments || {});
      return sendJson(res, output);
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
    if (p === '/api/stop' && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const cancelled = cancelOp();
      return sendJson(res, { cancelledRunning: cancelled, ...rig.freeze(Boolean(body.release)) });
    }
    return sendJson(res, { error: 'not found' }, 404);
  } catch (e) {
    console.error('[http]', e.message);
    if (!res.headersSent) sendJson(res, { error: e.message }, 500);
  }
});

server.on('upgrade', (req, socket, head) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const origin = req.headers.origin || '';
  if (u.pathname !== '/ws/live' || (origin && !ORIGINS.has(origin))) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.destroy();
    return;
  }
  const ws = acceptWebSocketUpgrade(req, socket, head);
  if (ws) attachBrowserWs(ws);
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
        if (activeSession && activeSession.geminiWs.readyState === 1 && activeSession.setupDone) {
          activeSession.geminiWs.send(JSON.stringify({
            clientContent: {
              turns: [{ role: 'user', parts: [{ text: '[SYSTEM EMERGENCY STOP: operator pressed SPACE. All motors are frozen and disarmed. Confirm stopped and wait.]' }] }],
              turnComplete: true,
            },
          }));
        }
        return;
      }
    }
  });
}

async function main() {
  await rig.connect();
  const st = rig.status();
  console.log(`CDPR Gemini Live rig connected: mode=${st.mode} boards=${st.boards.length} motors=${st.motors.length}`);
  for (const m of st.motors) console.log(`  M${m.id} B${m.board} ${m.port} ch${m.ch} ${m.pulley} ${m.uart} 1/${m.mres} held=${m.held}`);

  if (CHECK_ONLY) {
    console.log('CHECK pose:', st.poseMm, st.rotDeg, 'feasible=', st.feasible, st.feasibleReason || '');
    console.log('CHECK tools:', GEMINI_FUNCTION_DECLARATIONS.length, GEMINI_FUNCTION_DECLARATIONS.map((t) => t.name).join(', '));
    await rig.close();
    return;
  }

  server.listen(PORT, '127.0.0.1', () => {
    const hasKey = Boolean(getGeminiApiKey());
    console.log(`CDPR Gemini Live Agent on http://127.0.0.1:${PORT}  (mode=${SIM ? 'SIM' : 'LIVE, arm in UI'} GEMINI_API_KEY=${hasKey ? 'set' : 'MISSING'})`);
    console.log(`Phone hub: ${HUB_URL} · Model: ${DEFAULT_MODEL_ENV} · Voice: ${DEFAULT_VOICE} · Direct tools: ${GEMINI_FUNCTION_DECLARATIONS.length}`);
    if (!hasKey) console.log(`Put GEMINI_API_KEY=... into ${ENV_PATH} (reloaded live on Voice connect).`);
    setupTerminalHotkeys();
  });
}

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try { if (process.stdin && process.stdin.isTTY) process.stdin.setRawMode(false); } catch {}
  cancelOp();
  closeActiveSession('shutdown');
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
