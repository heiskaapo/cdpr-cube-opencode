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
const { spawn } = require('node:child_process');
const { RigProxy, sleep, clamp } = require('./rig_proxy');
const { acceptWebSocketUpgrade } = require('./ws_server');
const { inverseKinematics, loadKinematicsConfig, checkPoseFeasible, transformLug } = require('../cdpr_kinematics');
const {
  MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S,
  REEL_FEED_MM_S, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S,
} = require('./rig');

const BEAM_ANGLE_SCRIPT = path.join(__dirname, 'measure_beam_angle.py');
const COMPARE_FRAMES_SCRIPT = path.join(__dirname, 'compare_frames.py');
const COMPOSE_VIEWS_SCRIPT = path.join(__dirname, 'compose_views.py');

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

function getOpenAiApiKey() {
  const envFile = loadDotEnv();
  return (
    process.env.OPENAI_API_KEY ||
    envFile.OPENAI_API_KEY ||
    ''
  ).trim();
}

const OPENAI_REALTIME_WS_ENDPOINT = 'wss://api.openai.com/v1/realtime';
const OPENAI_MODELS_ENDPOINT = 'https://api.openai.com/v1/models';
const OPENAI_VOICES = new Set(['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar']);

// Official per-1M-token USD pricing table for live cost tracking
function getModelPricingPer1M(modelName) {
  const m = String(modelName || '').toLowerCase();
  if (/gpt-realtime.*mini/.test(m)) {
    return { textIn: 0.60, textCachedIn: 0.06, textOut: 2.40, audioIn: 10.00, audioCachedIn: 0.30, audioOut: 20.00, imageIn: 0.80, imageCachedIn: 0.08 };
  }
  if (/gpt-realtime/.test(m)) {
    return { textIn: 4.00, textCachedIn: 0.40, textOut: 24.00, audioIn: 32.00, audioCachedIn: 0.40, audioOut: 64.00, imageIn: 5.00, imageCachedIn: 0.50 };
  }
  // Approximate fallback rates for Gemini Live flash models
  return { textIn: 0.50, textCachedIn: 0.05, textOut: 2.00, audioIn: 3.00, audioCachedIn: 0.30, audioOut: 12.00, imageIn: 1.00, imageCachedIn: 0.10 };
}

function createEmptyCostState(modelName = null) {
  return {
    model: modelName || null,
    totalUsd: 0,
    turns: 0,
    tokens: {
      total: 0,
      inputText: 0,
      inputTextCached: 0,
      inputAudio: 0,
      inputAudioCached: 0,
      inputImage: 0,
      inputImageCached: 0,
      outputText: 0,
      outputAudio: 0,
    },
    startedAt: new Date().toISOString(),
    updatedAt: null,
  };
}

function accumulateOpenAiUsage(costState, usage, modelName) {
  if (!costState || !usage || typeof usage !== 'object') return 0;
  const p = getModelPricingPer1M(modelName || costState.model);
  const inDet = usage.input_token_details || {};
  const cDet = inDet.cached_tokens_details || {};
  const outDet = usage.output_token_details || {};

  const cText = Math.max(0, Number(cDet.text_tokens) || 0);
  const cAudio = Math.max(0, Number(cDet.audio_tokens) || 0);
  const cImage = Math.max(0, Number(cDet.image_tokens) || 0);

  const inTextRaw = Math.max(0, Number(inDet.text_tokens) || 0);
  const inAudioRaw = Math.max(0, Number(inDet.audio_tokens) || 0);
  const inImageRaw = Math.max(0, Number(inDet.image_tokens) || 0);

  const uText = Math.max(0, inTextRaw - cText);
  const uAudio = Math.max(0, inAudioRaw - cAudio);
  const uImage = Math.max(0, inImageRaw - cImage);

  const outText = Math.max(0, Number(outDet.text_tokens) || 0);
  const outAudio = Math.max(0, Number(outDet.audio_tokens) || 0);

  const turnUsd = (
    uText * p.textIn +
    cText * p.textCachedIn +
    uAudio * p.audioIn +
    cAudio * p.audioCachedIn +
    uImage * p.imageIn +
    cImage * p.imageCachedIn +
    outText * p.textOut +
    outAudio * p.audioOut
  ) / 1e6;

  costState.model = modelName || costState.model;
  costState.totalUsd = Number((costState.totalUsd + turnUsd).toFixed(6));
  costState.turns += 1;
  costState.tokens.total += Math.max(0, Number(usage.total_tokens) || (inTextRaw + inAudioRaw + inImageRaw + outText + outAudio));
  costState.tokens.inputText += uText;
  costState.tokens.inputTextCached += cText;
  costState.tokens.inputAudio += uAudio;
  costState.tokens.inputAudioCached += cAudio;
  costState.tokens.inputImage += uImage;
  costState.tokens.inputImageCached += cImage;
  costState.tokens.outputText += outText;
  costState.tokens.outputAudio += outAudio;
  costState.updatedAt = new Date().toISOString();
  return turnUsd;
}

function accumulateGeminiUsage(costState, meta, modelName) {
  if (!costState || !meta || typeof meta !== 'object') return 0;
  const p = getModelPricingPer1M(modelName || costState.model);
  const promptTok = Math.max(0, Number(meta.promptTokenCount) || 0);
  const respTok = Math.max(0, Number(meta.responseTokenCount) || 0);
  if (!promptTok && !respTok) return 0;
  // Use modality details when provided, else approximate as audio/text
  let inText = 0, inAudio = 0, inImage = 0, outText = 0, outAudio = 0;
  if (Array.isArray(meta.promptTokensDetails) && meta.promptTokensDetails.length) {
    for (const d of meta.promptTokensDetails) {
      const n = Math.max(0, Number(d.tokenCount) || 0);
      const mod = String(d.modality || '').toUpperCase();
      if (mod === 'AUDIO') inAudio += n;
      else if (mod === 'IMAGE' || mod === 'VIDEO') inImage += n;
      else inText += n;
    }
  } else {
    inText = promptTok;
  }
  if (Array.isArray(meta.responseTokensDetails) && meta.responseTokensDetails.length) {
    for (const d of meta.responseTokensDetails) {
      const n = Math.max(0, Number(d.tokenCount) || 0);
      const mod = String(d.modality || '').toUpperCase();
      if (mod === 'AUDIO') outAudio += n;
      else outText += n;
    }
  } else {
    outAudio = respTok;
  }
  const turnUsd = (
    inText * p.textIn +
    inAudio * p.audioIn +
    inImage * p.imageIn +
    outText * p.textOut +
    outAudio * p.audioOut
  ) / 1e6;
  costState.model = modelName || costState.model;
  costState.totalUsd = Number((costState.totalUsd + turnUsd).toFixed(6));
  costState.turns += 1;
  costState.tokens.total += promptTok + respTok;
  costState.tokens.inputText += inText;
  costState.tokens.inputAudio += inAudio;
  costState.tokens.inputImage += inImage;
  costState.tokens.outputText += outText;
  costState.tokens.outputAudio += outAudio;
  costState.updatedAt = new Date().toISOString();
  return turnUsd;
}

function isOpenAiRealtimeModel(modelName) {
  return /^gpt-realtime/i.test(String(modelName || '').trim());
}

function normalizeOpenAiVoice(v) {
  const s = String(v || '').trim().toLowerCase();
  return OPENAI_VOICES.has(s) ? s : 'alloy';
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
  'gpt-realtime-2.1-mini',
  'gpt-realtime-2.1',
  'gpt-realtime-1.5',
  'gemini-robotics-er-2-streaming-preview',
  'gemini-4-live',
  'gemini-live-duplex-1',
  'gemini-live-1',
  'gemini-3.1-flash-live-preview',
  'gemini-3.8-live',
  'gemini-2.5-flash-native-audio-preview-12-2025',
  'gemini-2.5-flash-native-audio-preview-09-2025',
  'gemini-2.5-flash-preview-native-audio-dialog',
  'gemini-2.0-flash-live-001',
];

function toOpenAiSchema(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(toOpenAiSchema);
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' && typeof v === 'string') out[k] = v.toLowerCase();
    else out[k] = toOpenAiSchema(v);
  }
  return out;
}

function getOpenAiTools() {
  return GEMINI_FUNCTION_DECLARATIONS.map((d) => ({
    type: 'function',
    name: d.name,
    description: d.description,
    parameters: toOpenAiSchema(d.parameters),
  }));
}

function isTextOnlyLiveModel(modelName) {
  return /robotics-er/i.test(String(modelName || ''));
}

const rig = new RigProxy({ sim: SIM });
let armed = true; // Ready to operate immediately on startup (Esc / DISARM still stops anytime).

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
    'get_status',
    'Read purely kinematic 6-DOF robot pose (X/Y/Z mm, roll/pitch/yaw deg, inlier RMS mm), all 8 cable tracked free lengths and taut/slack/skip states, all 8 motor states, and optional camera guidance feed (phone downward and/or tablet external view when online — visual guidance only, not used for localization).',
    {
      camera: {
        type: 'STRING',
        enum: ['auto', 'both', 'phone', 'tablet', 'none'],
        description: 'Optional visual guidance camera feed: "auto" (default: side-by-side both if tablet is online, else active cam), "both", "phone", "tablet", or "none".',
      },
      goalComplete: gBool('Set true ONLY when you have verified the operator\'s goal is fully achieved and you want to end the autonomous control loop.'),
      withCamera: gBool('Legacy alias: set false to skip capturing a camera frame (same as camera="none").'),
    }
  ),
  gTool(
    'reel_cables',
    `Reel cables smoothly (+ tightens, - loosens) in ONE synchronized trapezoidal move with no per-call distance limit. Pass allMm to reel all 8 cables equally together, OR pass moves=[{corner|motorId, amountMm}, ...] for any 1..8 individual cables. Corner names (TOP_FL, BOT_FL, TOP_FR, BOT_FR, TOP_BL, BOT_BL, TOP_BR, BOT_BR) are already in operator perspective.`,
    {
      allMm: gNum('Reel ALL 8 cables together by this signed amount in mm (+ tightens, - loosens). Ignored if moves is provided.'),
      moves: {
        type: 'ARRAY',
        description: 'Per-cable movements to execute simultaneously (1..8 cables).',
        items: {
          type: 'OBJECT',
          properties: {
            corner: {
              type: 'STRING',
              enum: CORNER_ENUM,
              description: 'Preferred: cable corner in operator view (TOP_FL, BOT_FL, TOP_FR, BOT_FR, TOP_BL, BOT_BL, TOP_BR, BOT_BR).',
            },
            motorId: gInt('Optional Motor ID 1..8 (used if corner is omitted).'),
            amountMm: gNum('Signed cable reel in mm (+ tightens, - loosens), any distance.'),
          },
          required: ['amountMm'],
        },
      },
      feedMmS: gNum(`Steady cruise feed speed for the fastest cable in mm/s (${REEL_FEED_MIN_MM_S}..${REEL_FEED_MAX_MM_S}, default ${REEL_FEED_MM_S})`),
      goalComplete: gBool('Set true ONLY if this single move finishes the operator\'s goal and no further adjustments are needed. Leave false (default) during multi-step autonomous tasks so the loop keeps running automatically without waiting for the operator.'),
    }
  ),
  gTool(
    'stop_all',
    'Emergency freeze all motors immediately (cancels any active move). By default keeps holding torque ON so the cradle does not drop. Pass hold=false ONLY if the operator explicitly asks to release holding torque, or hold=true to re-lock holding torque on all 8 motors.',
    {
      hold: gBool('Optional: true locks holding torque on all 8 motors; false releases holding torque (cradle goes slack). Omit to freeze while keeping torque held.'),
    }
  ),
  gTool(
    'correct_imu_angle_mismatch',
    'Compare live phone IMU roll/pitch against the kinematically calculated roll/pitch, compute the exact per-motor cable length errors causing the mismatch, log them with pulledFrom metadata, and update the digital twin (optionally driving motors to restore the original kinematic angle).',
    {
      apply: gBool('Set true (default) to apply the error correction to tracked cable lengths and log per-motor errors; set false for read-only mismatch preview.'),
      moveToOriginalAngle: gBool('Optional: if true, after correcting the tracked cable lengths to match the true IMU angle, smoothly move the motors via IK to return the cradle to the original commanded kinematic angle (default false).'),
      minCableErrMm: gNum('Minimum per-cable error threshold in mm to adjust/log (default 1.0 mm).'),
    }
  ),
];

function buildSystemInstruction(initialSnap) {
  const motorLines = (initialSnap && initialSnap.motors || [])
    .map((m) => `  M${m.id}: ${m.pulley} (Board ${m.board} ch${m.ch}, ${m.uart}, 1/${m.mres}, held=${m.held})`)
    .join('\n');

  return [
    'You are Gemini Live controlling a physical 8-cable CDPR (Cable-Driven Parallel Robot): a OnePlus 8 phone cradle suspended by 8 cables inside a 3030 aluminum cube frame.',
    'PURELY KINEMATIC LOCALIZATION + OPTIONAL CAMERA GUIDANCE:',
    '- Localization is 100% KINEMATIC: the robot\'s 6-DOF pose (`kinematics.poseMm` [X, Y, Z], `kinematics.rotDeg` [roll, pitch, yaw], and per-cable `trackedMm` / `geomMm` / `state`) is solved directly from the 8 tracked cable lengths. Phone IMU data is NOT used.',
    '- OPTIONAL VISUAL GUIDANCE (cameras are for navigation/visual confirmation only, NOT localization):',
    '  1. PHONE DOWNWARD CAMERA (`camera: "phone"` or LEFT side of composite): optional close-up view straight down from the cradle onto the desk and aluminum beams.',
    '  2. TABLET EXTERNAL CAMERA (`camera: "tablet"` or RIGHT side of composite): optional wide external view of the cube frame.',
    '- When cameras are online, live video (~1 fps) and post-move snapshots send them as visual guidance. You can also call `get_status({ camera: "none" })` for purely kinematic feedback without cameras.',
    '',
    'AUTONOMOUS CONTINUOUS OPERATION:',
    '- Once the operator gives you a task or goal, you have FULL STANDING AUTHORIZATION to work independently and continuously for as long as needed — even across long multi-minute runs and dozens of iterations.',
    '- NEVER pause to ask the operator for permission, confirmation, or approval between steps (never ask "Should I continue?", "Would you like me to keep going?", "Can I adjust further?", or similar).',
    '- CRITICAL TURN-TAKING RULE: Speaking a sentence without emitting a tool call ENDS YOUR TURN in Live mode! Therefore, while working toward an active goal, DO NOT speak progress updates ("I am moving the motors...", "Proceeding with...") between steps — stay completely silent and emit the next `reel_cables` or `get_status` tool call immediately.',
    '- Pass `goalComplete: false` (default) on every intermediate `reel_cables` call; pass `goalComplete: true` ONLY on the final `reel_cables` or verification `get_status` call once the goal is truly achieved. If your turn ever ends early mid-task, the controller will automatically send an `[AUTO-CONTINUE]` pulse with the latest kinematic pose — immediately emit the next `reel_cables` call (or call `get_status({ goalComplete: true, camera: "none" })` and announce completion if done).',
    '- Only stop when: (1) the goal is fully achieved, (2) the operator interrupts you or tells you to stop, or (3) a tool returns a blocking error (such as disarmed or hardware fault).',
    '',
    'TOOLS (3 total): `get_status`, `reel_cables`, `stop_all`.',
    '',
    'CRITICAL ACCURACY & TIMING RULES:',
    '- NEVER say an action is done, moved, tightened, or finished BEFORE you receive its toolResponse with `state: "ready"` (`ready: true`). Only announce completion after the tool returns ready.',
    '- `reel_cables` executes smooth continuous trapezoidal motion across 1..8 cables simultaneously and returns `state: "ready"` (`ready: true`), updated 6-DOF kinematic pose/orientation, per-cable free lengths, and an optional post-move camera guidance frame the instant physical motion finishes — no polling is needed.',
    '- `get_status` returns the 6-DOF kinematic pose, all 8 cable lengths/states, all 8 motor states, and optional camera guidance (`camera: "auto" | "both" | "phone" | "tablet" | "none"`).',
    '- Prefer smooth, decisive continuous moves over tiny twitchy pulses: issue multi-cable moves together in ONE `reel_cables` call rather than breaking them into tiny 1–2 mm pulses.',
    '- If mode is SIM, state clearly that motion is simulated and nothing physical moved. If LIVE is not armed, tools will refuse — tell the operator to press ARM in the browser.',
    '- Corner names are ALREADY in the operator\'s direct perspective: FL = front-left, FR = front-right, BL = back-left, BR = back-right. Prefer `corner` over `motorId` in `reel_cables` unless the operator names a motor number.',
    '- Keep spoken replies crisp, natural, and short (1–2 sentences). Speak numbers clearly as digits. Never invent numbers.',
    '',
    `Current live state at session start: mode=${initialSnap ? initialSnap.mode : '?'}, armed=${initialSnap ? initialSnap.armed : '?'}, phoneCam=${initialSnap && initialSnap.camera && initialSnap.camera.phone ? initialSnap.camera.phone.online : '?'}, tabletCam=${initialSnap && initialSnap.camera && initialSnap.camera.tablet ? initialSnap.camera.tablet.online : '?'}.`,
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

function wrapDeg(deg) {
  let d = Number(deg) || 0;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

function tiltFromGravityDeg(gx, gy, gz) {
  const roll = (Math.atan2(gx, Math.hypot(gy, gz)) * 180) / Math.PI;
  const pitch = (Math.atan2(gy, Math.hypot(gx, gz)) * 180) / Math.PI;
  return { rollDeg: roll, pitchDeg: pitch };
}

function gravityFromTiltDeg(rollDeg, pitchDeg, g = 9.81) {
  const r = (Number(rollDeg) || 0) * Math.PI / 180;
  const p = (Number(pitchDeg) || 0) * Math.PI / 180;
  const gx = g * Math.sin(r);
  const gy = g * Math.sin(p) * Math.cos(r);
  const gz = Math.sqrt(Math.max(0, g * g - gx * gx - gy * gy));
  return [round2(gx), round2(gy), round2(gz)];
}

function compactSensor(phone) {
  if (!phone || (!phone.online && !phone.camOnline)) return { online: false };
  return {
    online: Boolean(phone.online),
    camOnline: Boolean(phone.camOnline),
    rollDeg: phone.imu ? phone.imu.rollDeg : null,
    pitchDeg: phone.imu ? phone.imu.pitchDeg : null,
    yawDeg: phone.imu ? phone.imu.yawDeg : null,
    gravity: phone.imu ? phone.imu.gravity : null,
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
  if (!s) return { online: false, camOnline: false, cam2Online: false, note: `phone hub unreachable at ${HUB_URL}` };
  const l = s.latest || {};
  const flip180 = Number(rig.boardConfig && rig.boardConfig.chassisYawDeg) === 180;
  const sgn = flip180 ? -1 : 1;
  return {
    online: Boolean(s.online),
    camOnline: Boolean(s.camOnline),
    camFps: s.camFps || 0,
    cam2Online: Boolean(s.cam2Online),
    cam2Fps: s.cam2Fps || 0,
    ipadTunnelUrl: s.ipadTunnelUrl || null,
    ipadLocalUrl: s.ipadLocalUrl || null,
    phoneTunnelUrl: s.tunnelUrl || null,
    phoneLocalUrl: s.localUrl || null,
    sampleRateHz: s.sampleRateHz || 0,
    chassisYawDeg: flip180 ? 180 : 0,
    audio: s.audio ? {
      online: Boolean(s.audio.online),
      rms: Number(s.audio.rms) || 0,
      noiseFloor: Number(s.audio.noiseFloor) || 0.005,
      liveHz: s.audio.liveHz != null ? Number(s.audio.liveHz) : null,
      confidence: Number(s.audio.confidence) || 0,
      pluckSeq: Number(s.audio.pluckSeq) || 0,
      pluckHz: s.audio.pluckHz != null ? Number(s.audio.pluckHz) : null,
      pluckConfidence: Number(s.audio.pluckConfidence) || 0,
      pluckAt: Number(s.audio.pluckAt) || 0,
      sampleRate: Number(s.audio.sampleRate) || 48000,
    } : { online: false, rms: 0, liveHz: null, confidence: 0, pluckSeq: 0, pluckHz: null, pluckConfidence: 0, pluckAt: 0 },
    imu: {
      rollDeg: l.roll != null ? Number((sgn * Number(l.roll)).toFixed(2)) : null,
      pitchDeg: l.pitch != null ? Number((sgn * Number(l.pitch)).toFixed(2)) : null,
      yawDeg: l.alpha != null ? Number(wrapDeg(Number(l.alpha)).toFixed(2)) : null,
      accel: [l.ax, l.ay, l.az].map((v, i) => (v != null ? Number(((i < 2 ? sgn : 1) * Number(v)).toFixed(2)) : null)),
      gravity: [l.gx, l.gy, l.gz].map((v, i) => (v != null ? Number(((i < 2 ? sgn : 1) * Number(v)).toFixed(2)) : null)),
      gyro: [l.gx, l.gy, l.gz].map((v, i) => (v != null ? Number(((i < 2 ? sgn : 1) * Number(v)).toFixed(2)) : null)),
      spinDegS: [l.rx, l.ry, l.rz].map((v) => (v != null ? Number(Number(v).toFixed(2)) : null)),
    },
    vision: s.vision ? {
      ok: s.vision.ok, fresh: s.vision.fresh, widthPx: s.vision.widthPx,
      angleDeg: s.vision.angleDeg, centerY: s.vision.centerY, confidence: s.vision.confidence,
      cross: s.vision.cross || null,
    } : null,
  };
}

async function fetchSingleJpeg(endpointPath, timeoutMs = 2000) {
  const res = await fetch(`${HUB_URL}${endpointPath}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${endpointPath} HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length <= 200) throw new Error(`${endpointPath} empty frame`);
  return buf;
}

function composeDualFrames(phoneJpeg, ipadJpeg, timeoutMs = 3500) {
  return new Promise((resolve, reject) => {
    const py = spawn('python', [COMPOSE_VIEWS_SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = [];
    let done = false;
    const finish = (err, buf) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(buf);
    };
    const timer = setTimeout(() => {
      try { py.kill(); } catch {}
      finish(new Error('compose_views timeout'));
    }, timeoutMs);
    py.stdout.on('data', (c) => chunks.push(c));
    py.on('error', (e) => finish(e));
    py.on('close', (code) => {
      const out = Buffer.concat(chunks);
      if (code === 0 && out.length > 200) finish(null, out);
      else finish(new Error(`compose_views failed (code=${code})`));
    });
    try {
      const h1 = Buffer.alloc(4); h1.writeUInt32BE(phoneJpeg.length, 0);
      const h2 = Buffer.alloc(4); h2.writeUInt32BE(ipadJpeg.length, 0);
      py.stdin.write(Buffer.concat([h1, phoneJpeg, h2, ipadJpeg]));
      py.stdin.end();
    } catch (e) {
      finish(e);
    }
  });
}

async function captureGeminiViewFrame(mode = 'auto', phone = null) {
  const m = String(mode || 'auto').toLowerCase();
  if (m === 'none') return { jpegBase64: null, source: 'none' };
  const ph = phone || summarizePhone(await phoneSnapshot(true));
  const wantPhone = m === 'auto' || m === 'both' || m === 'phone';
  const wantIpad = m === 'auto' || m === 'both' || m === 'tablet' || m === 'ipad';

  let phoneBuf = null;
  let ipadBuf = null;
  if (wantPhone && ph.camOnline) {
    try { phoneBuf = await fetchSingleJpeg('/api/cam/frame.jpg', 1800); }
    catch { try { phoneBuf = await fetchHubFrame(2200); } catch {} }
  }
  if (wantIpad && ph.cam2Online) {
    try { ipadBuf = await fetchSingleJpeg('/api/cam2/frame.jpg', 1800); } catch {}
  }

  if (phoneBuf && ipadBuf) {
    try {
      const comp = await composeDualFrames(phoneBuf, ipadBuf, 3000);
      return { jpegBase64: comp.toString('base64'), source: 'both_composite' };
    } catch {
      return { jpegBase64: ipadBuf.toString('base64'), source: 'tablet' };
    }
  }
  if (phoneBuf) return { jpegBase64: phoneBuf.toString('base64'), source: 'phone' };
  if (ipadBuf) return { jpegBase64: ipadBuf.toString('base64'), source: 'tablet' };
  return { jpegBase64: null, source: 'none' };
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

// ------------------------------------ Opposing-Corner Digital Twin Localization
const DIGITAL_TWIN_CAL_PATH = path.join(__dirname, 'digital_twin_cal.json');
const SAVED_LENGTHS_PATH = path.join(__dirname, 'saved_cable_lengths.json');
const TAPE_BASELINE_PATH = path.join(__dirname, 'tape_baseline_lengths.json');
const LENGTH_HISTORY_PATH = path.join(__dirname, 'cable_length_history.jsonl');
const CORRECTIONS_LOG_PATH = path.join(__dirname, 'motor_corrections_log.jsonl');
const ERROR_MODEL_PATH = path.join(__dirname, 'motor_error_model.json');
const TUNER_REF_PATH = path.join(__dirname, 'tuner_ref.json');

function loadTunerState() {
  try {
    if (fs.existsSync(TUNER_REF_PATH)) {
      const d = JSON.parse(fs.readFileSync(TUNER_REF_PATH, 'utf8'));
      if (d && typeof d === 'object') return d;
    }
  } catch {}
  return { ref: null, tunedByCorner: {} };
}
let tunerState = loadTunerState();
function saveTunerState() {
  try { atomicWriteJson(TUNER_REF_PATH, tunerState); } catch {}
}

function getTunerStatus(rigSnap, phoneSnap, precomputedLoc = null) {
  const st = rigSnap || rig.status();
  const est = precomputedLoc ? precomputedLoc.estimatedLengthsMm : computeCalibratedLengthsFromOdometer((st && st.odometerMm) || {});
  const cableTension = precomputedLoc ? precomputedLoc.cableTension : computeCableTensionState(st, null, est).cableTension;
  const kHzM = tunerState.ref && Number.isFinite(Number(tunerState.ref.kHzM))
    ? Number(tunerState.ref.kHzM)
    : null;
  const targetHzByCorner = {};
  const lengthMmByCorner = {};
  for (const c of CORNER_ENUM) {
    const t = cableTension[c] || {};
    const lenMm = est[c] != null ? Number(est[c]) : (t.geomMm != null ? Number(t.geomMm) : null);
    lengthMmByCorner[c] = lenMm != null ? Number(lenMm.toFixed(1)) : null;
    if (kHzM != null && lenMm != null && lenMm >= 15) {
      targetHzByCorner[c] = Number((kHzM / (lenMm / 1000)).toFixed(1));
    } else {
      targetHzByCorner[c] = null;
    }
  }
  return {
    ref: tunerState.ref || null,
    tunedByCorner: tunerState.tunedByCorner || {},
    targetHzByCorner,
    lengthMmByCorner,
    audio: (phoneSnap && phoneSnap.audio) || { online: false, rms: 0, liveHz: null, pluckSeq: 0, pluckHz: null },
    phoneTunnelUrl: (phoneSnap && phoneSnap.phoneTunnelUrl) || null,
    phoneLocalUrl: (phoneSnap && phoneSnap.phoneLocalUrl) || null,
  };
}
// Start with non-UART Board 2 corners (TOP_BL, BOT_BL) first so remaining unlocalized motors freewheel freely
const LOC_PAIRS = [
  { id: 0, label: 'Pair 1', corners: ['TOP_BL', 'BOT_FR'] },
  { id: 1, label: 'Pair 2', corners: ['TOP_FR', 'BOT_BL'] },
  { id: 2, label: 'Pair 3', corners: ['TOP_FL', 'BOT_BR'] },
  { id: 3, label: 'Pair 4', corners: ['TOP_BR', 'BOT_FL'] },
];

const locState = {
  active: false,
  pairIndex: 0,
  sideIndex: 0,
  pulling: false,
  pullingCorner: null,
  pullMotors: [],         // [{ motorId, corner, role: 'reel'|'opposing'|'zeroed', dir: +1|-1, paused: false }]
  hookOffsetMm: 12,
  feedMmS: 20,
  slackMm: 100,
  zeroOdometer: {},       // { [pulley]: odometerMm at hook contact }
  lastMeasuredState: {},  // { [pulley]: { at, lengthMm, odometerMm, grossTravelMm, poseMm, rotDeg } }
  pairSpans: {},          // { [pairId]: { measuredTravelMm, anchorDistMm, lugDistMm, expectedTravelMm, diffMm } }
  calibrated: null,
  lastAction: 'Idle — click Localize to run opposing-corner calibration',
};

async function applyLocalizationHoldPolicy() {
  if (!locState.active) return null;
  const pair = LOC_PAIRS[locState.pairIndex] || LOC_PAIRS[0];
  const activeSet = new Set(pair.corners);
  const holdByMotorId = {};
  const freeCorners = [];
  const heldDoneCorners = [];
  for (const p2 of LOC_PAIRS) {
    for (const c of p2.corners) {
      const mId = cornerToMotorId(c);
      const isDone = locState.zeroOdometer[c] != null;
      const isActive = activeSet.has(c);
      // Active pair AND already-localized motors MUST stay held so odometer never slips untracked.
      // Unlocalized non-active motors are set to EN=HIGH (0 holding torque / freewheeling).
      const wantHold = isActive || isDone;
      holdByMotorId[mId] = wantHold;
      if (!wantHold) freeCorners.push(c);
      else if (!isActive && isDone) heldDoneCorners.push(c);
    }
  }
  await rig.holdMotors(holdByMotorId);
  return { freeCorners, heldDoneCorners, holdByMotorId };
}

function cornerToMotorId(corner) {
  const found = Object.values(rig.motors).find((m) => m.pulley === corner);
  if (!found) throw new Error(`No motor mapped to ${corner}`);
  return found.id;
}

function pairExpectedDiagonalMm(cornerA, cornerB) {
  const pA = rig.kinCfg && rig.kinCfg.pulleys && rig.kinCfg.pulleys[cornerA];
  const pB = rig.kinCfg && rig.kinCfg.pulleys && rig.kinCfg.pulleys[cornerB];
  if (!pA || !pB) return null;
  const anchorDist = Math.hypot(
    pA.anchor[0] - pB.anchor[0],
    pA.anchor[1] - pB.anchor[1],
    pA.anchor[2] - pB.anchor[2]
  );
  const lugDist = Math.hypot(
    pA.lug[0] - pB.lug[0],
    pA.lug[1] - pB.lug[1],
    pA.lug[2] - pB.lug[2]
  );
  return {
    anchorDistMm: Number(anchorDist.toFixed(1)),
    lugDistMm: Number(lugDist.toFixed(1)),
    expectedTravelMm: Number(Math.max(0, anchorDist - lugDist - 2 * locState.hookOffsetMm).toFixed(1)),
  };
}

function computeCalibratedLengthsFromOdometer(odomMap) {
  const out = {};
  for (const pair of LOC_PAIRS) {
    for (const c of pair.corners) {
      if (locState.zeroOdometer[c] == null) continue;
      const curOdom = Number(odomMap && odomMap[c]) || 0;
      const deltaReeledIn = curOdom - locState.zeroOdometer[c];
      out[c] = Number(Math.max(0, locState.hookOffsetMm - deltaReeledIn).toFixed(2));
    }
  }
  return out;
}

// Exact match to Three.js Euler(pitch, yaw, roll, 'YXZ') under r2t(x,y,z)=(x,z,-y)
// and cdpr_kinematics.js rotateVector: R = Rz(+yaw) * Rx(+pitch) * Ry(-roll)
function rotVecImu3D(rollDeg, pitchDeg, yawDeg, v) {
  const ry = (-(Number(rollDeg) || 0)) * Math.PI / 180;
  const rx = (Number(pitchDeg) || 0) * Math.PI / 180;
  const rz = (Number(yawDeg) || 0) * Math.PI / 180;
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const [x, y, z] = v;
  const x1 = x * cy + z * sy, y1 = y, z1 = -x * sy + z * cy;
  const x2 = x1, y2 = y1 * cx - z1 * sx, z2 = y1 * sx + z1 * cx;
  return [x2 * cz - y2 * sz, x2 * sz + y2 * cz, z2];
}

// Small NxN Gaussian elimination helper for robust IRLS pose solver (4x4 or 6x6)
function solveLinearNxN(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    if (Math.abs(M[piv][col]) < 1e-10) return null;
    if (piv !== col) [M[col], M[piv]] = [M[piv], M[col]];
    const div = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return Array.from({ length: n }, (_, i) => M[i][n]);
}

// Robust Huber/IRLS consensus pose solver:
// - When phone IMU is online: fixes live IMU roll/pitch and solves 4-DOF (X, Y, Z, yaw)
// - When phone IMU is offline: solves ALL 6-DOF (X, Y, Z, roll, pitch, yaw) with multi-start IRLS
//   so a skipped/corrupted cable cannot poison roll/pitch or drag the 3D cradle off-center!
function solveRobustConsensusPose(pulleys, estimatedLengthsMm, initPos, rollDeg, pitchDeg, initYawDeg, lockImuTilt = true, fastWarm = false) {
  const trackedCorners = Object.keys(pulleys).filter((c) => estimatedLengthsMm && estimatedLengthsMm[c] != null);
  const solve6 = !lockImuTilt && trackedCorners.length >= 6;
  const dim = solve6 ? 6 : 4;
  if (trackedCorners.length < dim) return null;

  const evalGeom = (pv) => {
    const r = solve6 ? pv[3] : rollDeg;
    const pt = solve6 ? pv[4] : pitchDeg;
    const yw = solve6 ? pv[5] : pv[3];
    const out = {};
    for (const c of trackedCorners) {
      const spec = pulleys[c];
      const rl = rotVecImu3D(r, pt, yw, spec.lug);
      out[c] = Math.hypot(spec.anchor[0] - (pv[0] + rl[0]), spec.anchor[1] - (pv[1] + rl[1]), spec.anchor[2] - (pv[2] + rl[2]));
    }
    return out;
  };

  const clampState = (v) => solve6
    ? [
        clamp(v[0], -140, 140),
        clamp(v[1], -170, 170),
        clamp(v[2], 5, 265),
        clamp(v[3], -80, 80),
        clamp(v[4], -80, 80),
        clamp(v[5], -90, 90),
      ]
    : [
        clamp(v[0], -140, 140),
        clamp(v[1], -170, 170),
        clamp(v[2], 5, 265),
        clamp(v[3], -90, 90),
      ];

  const huberDelta = 12.0;
  const eps = 1e-2;
  const huberLoss = (gl) => {
    let s = 0;
    for (const c of trackedCorners) {
      const ae = Math.abs(estimatedLengthsMm[c] - gl[c]);
      s += ae <= huberDelta ? 0.5 * ae * ae : huberDelta * (ae - 0.5 * huberDelta);
    }
    return s;
  };

  const starts = solve6
    ? [
        [Number(initPos[0]) || 0, Number(initPos[1]) || 0, Number(initPos[2]) || 132.5, Number(rollDeg) || 0, Number(pitchDeg) || 0, Number(initYawDeg) || 0],
        [0, 0, 132.5, 0, 0, 0],
        [0, 30, 140, 0, 50, 0],
        [0, 30, 140, 0, -50, 0],
      ]
    : [[Number(initPos[0]) || 0, Number(initPos[1]) || 0, Number(initPos[2]) || 132.5, Number(initYawDeg) || 0]];

  const maxOuter = fastWarm ? 5 : 8;
  const maxInner = fastWarm ? 8 : 14;
  let bestSol = null;
  for (let si = 0; si < starts.length; si++) {
    const st0 = starts[si];
    let p = clampState(st0);
    const weights = {};
    for (const c of trackedCorners) weights[c] = 1.0;

    for (let outer = 0; outer < maxOuter; outer++) {
      let lam = 1e-2;
      const evalRes = (pv) => {
        const gl = evalGeom(pv);
        const r = [];
        let cost = 0;
        for (const c of trackedCorners) {
          const v = Math.sqrt(weights[c]) * (estimatedLengthsMm[c] - gl[c]);
          r.push(v);
          cost += v * v;
        }
        return { r, cost };
      };
      let cur = evalRes(p);
      for (let it = 0; it < maxInner; it++) {
        if (cur.cost < 1e-3) break;
        const J = Array.from({ length: trackedCorners.length }, () => new Array(dim).fill(0));
        for (let j = 0; j < dim; j++) {
          const pp = p.slice();
          pp[j] += eps;
          const rp = evalRes(pp).r;
          for (let i = 0; i < trackedCorners.length; i++) J[i][j] = (rp[i] - cur.r[i]) / eps;
        }
        const JTJ = Array.from({ length: dim }, () => new Array(dim).fill(0));
        const rhs = new Array(dim).fill(0);
        for (let j = 0; j < dim; j++) {
          for (let k = 0; k < dim; k++) {
            let s = 0;
            for (let i = 0; i < trackedCorners.length; i++) s += J[i][j] * J[i][k];
            JTJ[j][k] = s + (j === k ? lam : 0);
          }
          let g = 0;
          for (let i = 0; i < trackedCorners.length; i++) g -= J[i][j] * cur.r[i];
          rhs[j] = g;
        }
        const dx = solveLinearNxN(JTJ, rhs);
        if (!dx) { lam *= 10; continue; }
        const cand = clampState(p.map((v, j) => v + dx[j]));
        const next = evalRes(cand);
        if (next.cost < cur.cost) {
          const improved = cur.cost - next.cost;
          p = cand;
          cur = next;
          lam = Math.max(1e-5, lam * 0.5);
          if (improved < 1e-3) break;
        } else {
          lam *= 4;
          if (lam > 1e4) break;
        }
      }
      const gl = evalGeom(p);
      let maxDw = 0;
      for (const c of trackedCorners) {
        const ae = Math.abs(estimatedLengthsMm[c] - gl[c]);
        const nw = ae <= huberDelta ? 1.0 : Math.pow(huberDelta / ae, 2);
        maxDw = Math.max(maxDw, Math.abs(nw - weights[c]));
        weights[c] = nw;
      }
      if (maxDw < 1e-3 && outer >= 1) break;
    }

    const finalGeom = evalGeom(p);
    const loss = huberLoss(finalGeom);
    if (!bestSol || loss < bestSol.loss) {
      bestSol = { p, weights: { ...weights }, finalGeom, loss };
    }
    // If warm-start already converged tightly (< 5 mm RMS), skip remaining cold starts
    if (si === 0 && loss < 12.5 * trackedCorners.length) break;
  }

  const { p, weights, finalGeom } = bestSol;
  let inlierSq = 0;
  let inlierCount = 0;
  for (const c of trackedCorners) {
    if (weights[c] >= 0.25) {
      const e = estimatedLengthsMm[c] - finalGeom[c];
      inlierSq += e * e;
      inlierCount++;
    }
  }
  const outRot = solve6
    ? [Number(p[3].toFixed(2)), Number(p[4].toFixed(2)), Number(p[5].toFixed(2))]
    : [Number(rollDeg.toFixed(2)), Number(pitchDeg.toFixed(2)), Number(p[3].toFixed(2))];
  return {
    pos: p.slice(0, 3).map((v) => Number(v.toFixed(2))),
    rot: outRot,
    inlierCount,
    inlierRmsMm: inlierCount ? Number(Math.sqrt(inlierSq / inlierCount).toFixed(2)) : null,
    weights,
  };
}

// Fast memoized cable tension + robust 6-DOF solver (warm-started from previous pose, <1 ms during moves, 0 ms idle)
let _tensionCacheKey = '';
let _tensionCacheVal = null;

function lengthsFingerprint(est) {
  if (!est) return '';
  let s = '';
  for (const c of CORNER_ENUM) {
    const v = est[c];
    s += v == null ? '-|' : `${Math.round(Number(v) * 20)}|`;
  }
  return s;
}

// Compute live TAUT / SLACK / SKIP-OFFSET status for every tracked cable using purely kinematic
// 6-DOF Huber/IRLS consensus pose (never relies on phone IMU).
function computeCableTensionState(rigSnap, _phoneSnap, estimatedLengthsMm) {
  const key = lengthsFingerprint(estimatedLengthsMm);
  if (key && key === _tensionCacheKey && _tensionCacheVal) {
    return _tensionCacheVal;
  }
  const pulleys = (rig.kinCfg && rig.kinCfg.pulleys) || {};
  const prevRob = _tensionCacheVal && _tensionCacheVal.robustPose;
  const initPos = (prevRob && Array.isArray(prevRob.pos))
    ? prevRob.pos
    : ((rigSnap && Array.isArray(rigSnap.poseMm) && rigSnap.poseMm.length === 3) ? rigSnap.poseMm : [0, 0, 132.5]);
  const rigRot = (prevRob && Array.isArray(prevRob.rot))
    ? prevRob.rot
    : ((rigSnap && Array.isArray(rigSnap.rotDeg) && rigSnap.rotDeg.length === 3) ? rigSnap.rotDeg : [0, 0, 0]);
  const initRoll = Number(rigRot[0] || 0);
  const initPitch = Number(rigRot[1] || 0);
  const initYaw = Number(rigRot[2] || 0);

  const robust = solveRobustConsensusPose(pulleys, estimatedLengthsMm, initPos, initRoll, initPitch, initYaw, false, Boolean(prevRob));
  const pos = robust ? robust.pos : initPos;
  const rollDeg = robust ? robust.rot[0] : initRoll;
  const pitchDeg = robust ? robust.rot[1] : initPitch;
  const yawDeg = robust ? robust.rot[2] : initYaw;

  const out = {};
  for (const [corner, spec] of Object.entries(pulleys)) {
    const rLug = rotVecImu3D(rollDeg, pitchDeg, yawDeg, spec.lug);
    const wx = pos[0] + rLug[0], wy = pos[1] + rLug[1], wz = pos[2] + rLug[2];
    const geomMm = Number(Math.hypot(spec.anchor[0] - wx, spec.anchor[1] - wy, spec.anchor[2] - wz).toFixed(1));
    const tracked = estimatedLengthsMm && estimatedLengthsMm[corner] != null ? Number(estimatedLengthsMm[corner]) : null;
    if (tracked == null) {
      out[corner] = { geomMm, trackedMm: null, slackMm: null, offsetMm: null, weight: null, state: 'untracked' };
    } else {
      const offsetMm = Number((tracked - geomMm).toFixed(1));
      const state = offsetMm < -10.0 ? 'skip' : (offsetMm > 8.0 ? 'slack' : 'taut');
      out[corner] = {
        geomMm,
        trackedMm: Number(tracked.toFixed(1)),
        slackMm: offsetMm,
        offsetMm,
        weight: robust && robust.weights[corner] != null ? Number(robust.weights[corner].toFixed(2)) : 1,
        state,
      };
    }
  }
  const result = { cableTension: out, robustPose: robust };
  if (key) {
    _tensionCacheKey = key;
    _tensionCacheVal = result;
  }
  return result;
}

function loadTapeBaseline() {
  try {
    if (!fs.existsSync(TAPE_BASELINE_PATH)) return null;
    const d = JSON.parse(fs.readFileSync(TAPE_BASELINE_PATH, 'utf8'));
    return (d && d.savedLengthsMm && typeof d.savedLengthsMm === 'object') ? d : null;
  } catch { return null; }
}

function atomicWriteJson(filePath, obj) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function persistSavedLengths(rigSnap = null, { reason = 'auto', updateBaseline = false } = {}) {
  try {
    const st = rigSnap || rig.status();
    const est = computeCalibratedLengthsFromOdometer((st && st.odometerMm) || {});
    const count = Object.keys(est).length;
    if (!count) return;
    const existing = fs.existsSync(SAVED_LENGTHS_PATH)
      ? JSON.parse(fs.readFileSync(SAVED_LENGTHS_PATH, 'utf8'))
      : {};
    // Protect full 8-cable calibration on disk from being overwritten by a partial/reset state
    const existingCount = existing.savedLengthsMm ? Object.keys(existing.savedLengthsMm).length : 0;
    if (existingCount === 8 && count < 8 && reason !== 'force') return;
    const nowIso = new Date().toISOString();
    const next = {
      ...existing,
      savedAt: nowIso,
      saveReason: reason,
      hookOffsetMm: locState.hookOffsetMm,
      savedLengthsMm: est,
      lastMeasuredState: { ...locState.lastMeasuredState },
      pairSpans: { ...locState.pairSpans },
      poseMm: st.poseMm,
      rotDeg: st.rotDeg,
    };
    atomicWriteJson(SAVED_LENGTHS_PATH, next);
    if (updateBaseline && count === 8) {
      atomicWriteJson(TAPE_BASELINE_PATH, {
        savedAt: nowIso,
        reason,
        hookOffsetMm: locState.hookOffsetMm,
        savedLengthsMm: est,
        poseMm: st.poseMm,
        rotDeg: st.rotDeg,
      });
    }
    try {
      fs.appendFileSync(
        LENGTH_HISTORY_PATH,
        JSON.stringify({ at: nowIso, reason, lengthsMm: est, poseMm: st.poseMm, rotDeg: st.rotDeg }) + '\n',
        'utf8'
      );
    } catch {}
  } catch {}
}

async function restoreSavedLengthsOnBoot() {
  try {
    let sourcePath = null;
    let d = null;
    for (const cand of [SAVED_LENGTHS_PATH, TAPE_BASELINE_PATH]) {
      if (!fs.existsSync(cand)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(cand, 'utf8'));
        const l = parsed && (parsed.savedLengthsMm || (parsed.localization && parsed.localization.estimatedLengthsMm));
        if (l && typeof l === 'object' && Object.keys(l).length > 0) {
          sourcePath = cand;
          d = parsed;
          break;
        }
      } catch {}
    }
    if (!d) return false;
    const lengths = d.savedLengthsMm || (d.localization && d.localization.estimatedLengthsMm) || null;
    if (!lengths || typeof lengths !== 'object' || !Object.keys(lengths).length) return false;
    if (Number.isFinite(Number(d.hookOffsetMm))) locState.hookOffsetMm = Number(d.hookOffsetMm);
    else if (d.localization && Number.isFinite(Number(d.localization.hookOffsetMm))) locState.hookOffsetMm = Number(d.localization.hookOffsetMm);
    const fresh = await rig.freshStatus().catch(() => rig.status());
    const odom = (fresh && fresh.odometerMm) || {};
    const gross = (fresh && fresh.grossTravelMm) || {};
    const savedOrigin = (d.lastMeasuredState && typeof d.lastMeasuredState === 'object') ? d.lastMeasuredState : null;
    for (const [corner, lenMm] of Object.entries(lengths)) {
      const n = Number(lenMm);
      if (!Number.isFinite(n)) continue;
      // L = hookOffsetMm - (curOdom - zeroOdom)  =>  zeroOdom = curOdom + L - hookOffsetMm
      locState.zeroOdometer[corner] = Number(((Number(odom[corner]) || 0) + n - locState.hookOffsetMm).toFixed(3));
      if (savedOrigin && savedOrigin[corner]) {
        locState.lastMeasuredState[corner] = {
          ...savedOrigin[corner],
          odometerMm: Number(odom[corner]) || 0,
          grossTravelMm: Number(gross[corner]) || 0,
        };
      } else {
        locState.lastMeasuredState[corner] = {
          at: d.savedAt || new Date().toISOString(),
          lengthMm: Number(n.toFixed(2)),
          odometerMm: Number(odom[corner]) || 0,
          grossTravelMm: Number(gross[corner]) || 0,
          poseMm: Array.isArray(d.poseMm) ? d.poseMm.slice() : [0, 0, 132.5],
          rotDeg: Array.isArray(d.rotDeg) ? d.rotDeg.slice() : [0, 0, 0],
        };
      }
    }
    if (d.pairSpans) locState.pairSpans = d.pairSpans;
    else if (d.localization && d.localization.calibrated && d.localization.calibrated.pairSpans) {
      locState.pairSpans = d.localization.calibrated.pairSpans;
    }
    if (Object.keys(locState.zeroOdometer).length === 8) {
      const cal = await rig.applyCalibratedLengths(lengths, { markHomed: true });
      locState.calibrated = { ...cal, restoredFromDisk: true, savedAt: d.savedAt || null, source: path.basename(sourcePath) };
      locState.lastAction = `Restored 8 saved cable lengths from ${path.basename(sourcePath)} (digital twin active).`;
      console.log(`[localize] restored 8 saved cable lengths from ${sourcePath} -> pose=${JSON.stringify(cal.pos)}`);
    }
    return true;
  } catch (e) {
    console.warn('[localize] restoreSavedLengthsOnBoot skipped:', e.message);
    return false;
  }
}

function getLocalizationStatus(rigSnap = null, phoneSnap = null) {
  const st = rigSnap || rig.status();
  const odom = (st && st.odometerMm) || {};
  const pairs = LOC_PAIRS.map((pair) => {
    const c0Done = locState.zeroOdometer[pair.corners[0]] != null;
    const c1Done = locState.zeroOdometer[pair.corners[1]] != null;
    const bothDone = c0Done && c1Done;
    const isActive = locState.active && locState.pairIndex === pair.id;
    let status = 'pending';
    if (isActive && !bothDone) status = 'active';
    else if (bothDone) status = isActive ? 'active_done' : 'done';
    else if (isActive) status = 'active';
    return {
      id: pair.id,
      label: pair.label,
      corners: pair.corners,
      done: [c0Done, c1Done],
      status,
      span: locState.pairSpans[pair.id] || null,
    };
  });
  const activePair = LOC_PAIRS[locState.pairIndex] || LOC_PAIRS[0];
  const activeCorner = activePair.corners[locState.sideIndex] || activePair.corners[0];
  const opposingCorner = activePair.corners[1 - locState.sideIndex] || activePair.corners[1];
  const doneCornersCount = Object.keys(locState.zeroOdometer).length;
  const donePairsCount = pairs.filter((p) => p.done[0] && p.done[1]).length;
  const estimatedLengthsMm = computeCalibratedLengthsFromOdometer(odom);
  const { cableTension, robustPose } = computeCableTensionState(st, phoneSnap, estimatedLengthsMm);
  const releasedSinceZeroMm = {};
  for (const [c, zOdom] of Object.entries(locState.zeroOdometer)) {
    releasedSinceZeroMm[c] = Number((zOdom - (Number(odom[c]) || 0)).toFixed(1));
  }
  const heldByCorner = {};
  const motorIdByCorner = {};
  for (const m of (st && st.motors) || []) {
    heldByCorner[m.pulley] = Boolean(m.held);
    motorIdByCorner[m.pulley] = m.id;
  }
  const freeCorners = Object.entries(heldByCorner).filter(([, h]) => !h).map(([c]) => c);
  const baseline = loadTapeBaseline();
  const baselineLengthsMm = baseline ? baseline.savedLengthsMm : null;
  const deltaFromBaselineMm = {};
  if (baselineLengthsMm) {
    for (const [c, baseVal] of Object.entries(baselineLengthsMm)) {
      if (estimatedLengthsMm[c] != null && Number.isFinite(Number(baseVal))) {
        deltaFromBaselineMm[c] = Number((Number(estimatedLengthsMm[c]) - Number(baseVal)).toFixed(1));
      }
    }
  }
  return {
    active: locState.active,
    pairIndex: locState.pairIndex,
    sideIndex: locState.sideIndex,
    activePairLabel: activePair.label,
    activeCorner,
    opposingCorner,
    pulling: locState.pulling,
    pullingCorner: locState.pullingCorner,
    pullMotors: locState.pulling ? locState.pullMotors.map((pm) => ({ ...pm })) : [],
    hookOffsetMm: locState.hookOffsetMm,
    feedMmS: locState.feedMmS,
    slackMm: locState.slackMm,
    doneCornersCount,
    donePairsCount,
    allDone: doneCornersCount === 8,
    pairs,
    heldByCorner,
    motorIdByCorner,
    freeCorners,
    zeroOdometer: { ...locState.zeroOdometer },
    odometerMm: odom,
    estimatedLengthsMm,
    baselineLengthsMm,
    deltaFromBaselineMm,
    releasedSinceZeroMm,
    cableTension,
    robustPose,
    calibrated: locState.calibrated,
    lastAction: locState.lastAction,
  };
}

function advanceLocalizationCursor() {
  const curPair = LOC_PAIRS[locState.pairIndex];
  if (curPair) {
    if (locState.zeroOdometer[curPair.corners[0]] == null) {
      locState.sideIndex = 0;
      return;
    }
    if (locState.zeroOdometer[curPair.corners[1]] == null) {
      locState.sideIndex = 1;
      return;
    }
  }
  for (const p of LOC_PAIRS) {
    for (let s = 0; s < 2; s++) {
      if (locState.zeroOdometer[p.corners[s]] == null) {
        locState.pairIndex = p.id;
        locState.sideIndex = s;
        return;
      }
    }
  }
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
      resolveDone(op);
    }
  })();
  return op;
}

// ---------------------------------- Motor Correction Logging & Error Estimation Model
function readCorrectionsLog() {
  try {
    if (!fs.existsSync(CORRECTIONS_LOG_PATH)) return [];
    const lines = fs.readFileSync(CORRECTIONS_LOG_PATH, 'utf8').split(/\r?\n/).filter((l) => l.trim());
    const out = [];
    for (const line of lines) {
      try { out.push(JSON.parse(line)); } catch {}
    }
    return out;
  } catch { return []; }
}

// Seed initial corrections from historical tape_edit entries in cable_length_history.jsonl once
// (filtering out cm-typed-into-mm typos where a valid 10x correction followed within 30s)
function seedCorrectionsFromHistoryIfEmpty() {
  if (fs.existsSync(CORRECTIONS_LOG_PATH)) return;
  if (!fs.existsSync(LENGTH_HISTORY_PATH)) return;
  try {
    const hist = fs.readFileSync(LENGTH_HISTORY_PATH, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
    if (!hist.length) return;
    const baseEntry = hist[0];
    const lastKnown = {};
    for (const c of CORNER_ENUM) {
      if (baseEntry.lengthsMm && baseEntry.lengthsMm[c] != null) {
        lastKnown[c] = {
          at: baseEntry.at,
          lengthMm: Number(baseEntry.lengthsMm[c]),
          poseMm: baseEntry.poseMm || [0, 0, 132.5],
          rotDeg: baseEntry.rotDeg || [0, 0, 0],
        };
      }
    }
    const seeded = [];
    for (let i = 1; i < hist.length; i++) {
      const cur = hist[i];
      const m = /^tape_edit:([A-Z_]+)$/.exec(String(cur.reason || ''));
      if (!m) continue;
      const corner = m[1];
      // Skip obvious cm-into-mm typo if next entry is same corner ~10x larger within 30s
      const nxt = hist[i + 1];
      if (nxt && nxt.reason === cur.reason) {
        const v1 = Number(cur.lengthsMm && cur.lengthsMm[corner]);
        const v2 = Number(nxt.lengthsMm && nxt.lengthsMm[corner]);
        const dtMs = Date.parse(nxt.at) - Date.parse(cur.at);
        if (dtMs >= 0 && dtMs < 45000 && v1 > 0 && v1 < 40 && Math.abs(v2 / v1 - 10) < 0.25) {
          continue;
        }
      }
      // Find last non-typo state right before this edit
      let prevIdx = i - 1;
      while (prevIdx > 0 && hist[prevIdx].reason === cur.reason) prevIdx--;
      const prev = hist[prevIdx];
      const prevTracked = Number(prev.lengthsMm && prev.lengthsMm[corner]);
      const measMm = Number(cur.lengthsMm && cur.lengthsMm[corner]);
      if (!Number.isFinite(prevTracked) || !Number.isFinite(measMm)) continue;
      const origin = lastKnown[corner] || { at: prev.at, lengthMm: prevTracked, poseMm: prev.poseMm, rotDeg: prev.rotDeg };
      const cmdDelta = Number((prevTracked - origin.lengthMm).toFixed(2));
      const actDelta = Number((measMm - origin.lengthMm).toFixed(2));
      const errMm = Number((measMm - prevTracked).toFixed(2));
      const ratio = Math.abs(cmdDelta) >= 8 ? Number((actDelta / cmdDelta).toFixed(4)) : null;
      const motor = Object.values(rig.motors || {}).find((x) => x.pulley === corner);
      seeded.push({
        at: cur.at,
        seededFromHistory: true,
        corner,
        motorId: motor ? motor.id : null,
        board: motor ? motor.board : null,
        mres: motor ? motor.mres : null,
        previousTrackedMm: Number(prevTracked.toFixed(2)),
        measuredMm: Number(measMm.toFixed(2)),
        measuredCm: Number((measMm / 10).toFixed(2)),
        errorMm: errMm,
        pulledFrom: {
          fromAt: origin.at,
          fromLengthMm: Number(origin.lengthMm.toFixed(2)),
          fromPoseMm: origin.poseMm,
          fromRotDeg: origin.rotDeg,
          toPoseMm: cur.poseMm,
          toRotDeg: cur.rotDeg,
          commandedDeltaMm: cmdDelta,
          actualDeltaMm: actDelta,
          grossTravelSinceLastMm: Math.abs(cmdDelta),
          spoolScaleRatio: ratio,
          impliedDrumRadiusMm: ratio != null ? Number((10.0 * ratio).toFixed(3)) : null,
        },
        poseShiftMm: (prev.poseMm && cur.poseMm)
          ? [0, 1, 2].map((k) => Number((cur.poseMm[k] - prev.poseMm[k]).toFixed(2)))
          : null,
      });
      lastKnown[corner] = { at: cur.at, lengthMm: measMm, poseMm: cur.poseMm, rotDeg: cur.rotDeg };
    }
    if (seeded.length) {
      fs.writeFileSync(CORRECTIONS_LOG_PATH, seeded.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
    }
  } catch {}
}

// Compute 6x8 Moore-Penrose pseudoinverse J+ of cable-length Jacobian dL/d[X,Y,Z,roll,pitch,yaw]
// Column i gives exact [dX, dY, dZ (mm), dRoll, dPitch, dYaw (deg)] per +1 mm length error on cable i.
function computeCablePoseSensitivity(pos, rot, cfg) {
  const pulleys = cfg.pulleys || {};
  const corners = Object.keys(pulleys);
  const eps = 1e-2;
  const baseState = [pos[0], pos[1], pos[2], rot[0], rot[1], rot[2]];
  const evalL = (s) => corners.map((c) => {
    const sp = pulleys[c];
    const rl = rotVecImu3D(s[3], s[4], s[5], sp.lug);
    return Math.hypot(sp.anchor[0] - (s[0] + rl[0]), sp.anchor[1] - (s[1] + rl[1]), sp.anchor[2] - (s[2] + rl[2]));
  });
  const L0 = evalL(baseState);
  // J is (m x 6)
  const J = Array.from({ length: corners.length }, () => new Array(6).fill(0));
  for (let j = 0; j < 6; j++) {
    const sp = baseState.slice();
    sp[j] += eps;
    const Lp = evalL(sp);
    for (let i = 0; i < corners.length; i++) J[i][j] = (Lp[i] - L0[i]) / eps;
  }
  // JTJ (6x6) + small ridge
  const JTJ = Array.from({ length: 6 }, () => new Array(6).fill(0));
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      let s = 0;
      for (let i = 0; i < corners.length; i++) s += J[i][r] * J[i][c];
      JTJ[r][c] = s + (r === c ? 1e-6 : 0);
    }
  }
  // Solve JTJ * col_i = J^T * e_i for each cable i
  const byCorner = {};
  for (let i = 0; i < corners.length; i++) {
    const rhs = [0, 1, 2, 3, 4, 5].map((r) => J[i][r]);
    const col = solveLinearNxN(JTJ, rhs) || [0, 0, 0, 0, 0, 0];
    byCorner[corners[i]] = col; // [dX/dL, dY/dL, dZ/dL, dRoll/dL, dPitch/dL, dYaw/dL]
  }
  return byCorner;
}

// Fit per-motor spool radius + constant hook/environment offset model & propagate to 6-DOF pose error
function estimateMotorCalibrationModel(rigSnap = null) {
  seedCorrectionsFromHistoryIfEmpty();
  const log = readCorrectionsLog();
  const st = rigSnap || rig.status();
  const cfg = (rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length)
    ? rig.kinCfg
    : loadKinematicsConfig();
  const nomRadiusMm = (cfg.spool && Number(cfg.spool.drumRadiusMm)) || 10.0;
  const kin = buildKinematicSummary(st);
  const sens = computeCablePoseSensitivity(kin.poseMm, kin.rotDeg, cfg);

  const byCornerLog = {};
  for (const c of CORNER_ENUM) byCornerLog[c] = [];
  for (const entry of log) {
    if (entry && entry.corner && byCornerLog[entry.corner]) byCornerLog[entry.corner].push(entry);
  }

  const perMotor = {};
  const totalPoseVec = [0, 0, 0, 0, 0, 0];
  let worstMotor = null;
  let worstImpactMm = -1;

  for (const m of (st.motors || []).slice().sort((a, b) => a.id - b.id)) {
    const c = m.pulley;
    const rows = byCornerLog[c] || [];
    const curResidMm = (kin.cables && kin.cables[c] && kin.cables[c].offsetMm != null)
      ? Number(kin.cables[c].offsetMm)
      : 0;

    // Regularized linear regression: errorMm ≈ alpha * commandedDeltaMm + biasMm
    // where alpha = (R_eff / R_nom) - 1 (spool scale error) and biasMm = hook/environment offset
    const regAlpha = 400; // prior weight on alpha=0 (equivalent to 20mm move at nominal radius)
    const regBias = 1.5;  // prior weight on bias=0
    let sXX = regAlpha, sX = 0, sN = regBias, sXY = 0, sY = 0;
    let absErrSum = 0;
    let signedErrSum = 0;
    let totalCmdTravelMm = 0;
    let totalGrossTravelMm = 0;

    for (const r of rows) {
      const cmd = Number(r.pulledFrom && r.pulledFrom.commandedDeltaMm) || 0;
      const err = Number(r.errorMm) || 0;
      const gross = Number(r.pulledFrom && r.pulledFrom.grossTravelSinceLastMm) || Math.abs(cmd);
      sXX += cmd * cmd;
      sX += cmd;
      sN += 1;
      sXY += cmd * err;
      sY += err;
      absErrSum += Math.abs(err);
      signedErrSum += err;
      totalCmdTravelMm += Math.abs(cmd);
      totalGrossTravelMm += gross;
    }

    const det = sXX * sN - sX * sX;
    let alpha = 0;
    let biasMm = 0;
    if (rows.length > 0 && Math.abs(det) > 1e-9) {
      alpha = clamp((sN * sXY - sX * sY) / det, -0.45, 0.45);
      biasMm = clamp((sXX * sY - sX * sXY) / det, -40, 40);
    }
    const spoolScaleFactor = Number((1 + alpha).toFixed(4));
    const estDrumRadiusMm = Number((nomRadiusMm * spoolScaleFactor).toFixed(3));
    const meanErrorMm = rows.length ? Number((signedErrSum / rows.length).toFixed(2)) : 0;
    const meanAbsErrorMm = rows.length ? Number((absErrSum / rows.length).toFixed(2)) : 0;
    const driftPer100mm = Number((alpha * 100).toFixed(2));

    // Propagate expected error (from logged corrections or current geometric residual) to 6-DOF pose
    const repErrMm = rows.length ? meanErrorMm : curResidMm;
    const sVec = sens[c] || [0, 0, 0, 0, 0, 0];
    const impact = sVec.map((v) => v * repErrMm);
    const impactPosNormMm = Number(Math.hypot(impact[0], impact[1], impact[2]).toFixed(2));
    for (let k = 0; k < 6; k++) totalPoseVec[k] += impact[k];
    if (impactPosNormMm > worstImpactMm) {
      worstImpactMm = impactPosNormMm;
      worstMotor = { motorId: m.id, corner: c, impactPosNormMm, repErrMm };
    }

    perMotor[c] = {
      motorId: m.id,
      board: m.board,
      mres: m.mres,
      samples: rows.length,
      nominalDrumRadiusMm: nomRadiusMm,
      estimatedDrumRadiusMm: estDrumRadiusMm,
      spoolScaleFactor,
      driftPer100mm,
      hookOffsetBiasMm: Number(biasMm.toFixed(2)),
      meanErrorMm,
      meanAbsErrorMm,
      currentResidualMm: Number(curResidMm.toFixed(2)),
      totalLoggedTravelMm: Number(totalGrossTravelMm.toFixed(1)),
      sensitivityPer10mm: {
        dXMm: Number((sVec[0] * 10).toFixed(2)),
        dYMm: Number((sVec[1] * 10).toFixed(2)),
        dZMm: Number((sVec[2] * 10).toFixed(2)),
        dRollDeg: Number((sVec[3] * 10).toFixed(2)),
        dPitchDeg: Number((sVec[4] * 10).toFixed(2)),
        dYawDeg: Number((sVec[5] * 10).toFixed(2)),
      },
      predictedPoseImpact: {
        dXMm: Number(impact[0].toFixed(2)),
        dYMm: Number(impact[1].toFixed(2)),
        dZMm: Number(impact[2].toFixed(2)),
        posNormMm: impactPosNormMm,
        dRollDeg: Number(impact[3].toFixed(2)),
        dPitchDeg: Number(impact[4].toFixed(2)),
        dYawDeg: Number(impact[5].toFixed(2)),
      },
      lastCorrection: rows.length ? rows[rows.length - 1] : null,
    };
  }

  const model = {
    updatedAt: new Date().toISOString(),
    totalCorrectionsLogged: log.length,
    evaluatedAtPose: { pos: kin.poseMm, rot: kin.rotDeg, inlierRmsMm: kin.inlierRmsMm },
    systemPositionError: {
      dXMm: Number(totalPoseVec[0].toFixed(2)),
      dYMm: Number(totalPoseVec[1].toFixed(2)),
      dZMm: Number(totalPoseVec[2].toFixed(2)),
      posNormMm: Number(Math.hypot(totalPoseVec[0], totalPoseVec[1], totalPoseVec[2]).toFixed(2)),
      dRollDeg: Number(totalPoseVec[3].toFixed(2)),
      dPitchDeg: Number(totalPoseVec[4].toFixed(2)),
      dYawDeg: Number(totalPoseVec[5].toFixed(2)),
      dominantMotor: worstMotor,
    },
    perMotor,
  };
  try { atomicWriteJson(ERROR_MODEL_PATH, model); } catch {}
  return model;
}

// ------------------------------ IMU vs. Kinematic Angle Mismatch & Error Correction
let _imuMismatchCacheKey = '';
let _imuMismatchCacheVal = null;

function computeImuAngleMismatch(rigSnap = null, phoneSnap = null, precomputedLoc = null) {
  const st = rigSnap || rig.status();
  const imuOnline = Boolean(phoneSnap && phoneSnap.online && phoneSnap.imu && phoneSnap.imu.rollDeg != null && phoneSnap.imu.pitchDeg != null);
  const spin = (phoneSnap && phoneSnap.imu && Array.isArray(phoneSnap.imu.spinDegS)) ? phoneSnap.imu.spinDegS : [0, 0, 0];
  const spinMagDegS = Number(Math.hypot(Number(spin[0]) || 0, Number(spin[1]) || 0, Number(spin[2]) || 0).toFixed(2));
  const isMoving = spinMagDegS > 6.0;

  if (!imuOnline) {
    const kin = precomputedLoc
      ? { rotDeg: (precomputedLoc.robustPose && precomputedLoc.robustPose.rot) || st.rotDeg }
      : buildKinematicSummary(st);
    return {
      online: false,
      isMoving: false,
      kinematicRotDeg: kin.rotDeg,
      imuRotDeg: null,
      mismatchDeg: null,
      perCableErrorMm: null,
      note: 'Phone IMU offline — open /phone and tap Start Camera + IMU to measure angle mismatch.',
    };
  }

  const odom = (st && st.odometerMm) || {};
  const estLengths = precomputedLoc ? precomputedLoc.estimatedLengthsMm : computeCalibratedLengthsFromOdometer(odom);
  const imuRoll = Number(phoneSnap.imu.rollDeg);
  const imuPitch = Number(phoneSnap.imu.pitchDeg);
  const cacheKey = `${lengthsFingerprint(estLengths)}@${Math.round(imuRoll * 5)},${Math.round(imuPitch * 5)}`;
  if (cacheKey === _imuMismatchCacheKey && _imuMismatchCacheVal) {
    return { ..._imuMismatchCacheVal, isMoving, spinMagDegS };
  }

  const kin = precomputedLoc && precomputedLoc.robustPose
    ? { poseMm: precomputedLoc.robustPose.pos, rotDeg: precomputedLoc.robustPose.rot }
    : buildKinematicSummary(st);
  const kinRoll = Number(kin.rotDeg[0] || 0);
  const kinPitch = Number(kin.rotDeg[1] || 0);
  const kinYaw = Number(kin.rotDeg[2] || 0);

  const rollMismatchDeg = Number((imuRoll - kinRoll).toFixed(2));
  const pitchMismatchDeg = Number((imuPitch - kinPitch).toFixed(2));
  const totalTiltMismatchDeg = Number(Math.hypot(rollMismatchDeg, pitchMismatchDeg).toFixed(2));

  const cfg = (rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length)
    ? rig.kinCfg
    : loadKinematicsConfig();
  const imuPose = solveRobustConsensusPose(
    cfg.pulleys, estLengths, kin.poseMm, imuRoll, imuPitch, kinYaw, true, true
  );

  const perCableErrorMm = {};
  const correctedLengthsMm = {};
  let maxAbsErrMm = 0;
  let worstCorner = null;

  if (imuPose) {
    for (const c of CORNER_ENUM) {
      const sp = cfg.pulleys[c];
      const rl = rotVecImu3D(imuPose.rot[0], imuPose.rot[1], imuPose.rot[2], sp.lug);
      const geomAtImu = Math.hypot(
        sp.anchor[0] - (imuPose.pos[0] + rl[0]),
        sp.anchor[1] - (imuPose.pos[1] + rl[1]),
        sp.anchor[2] - (imuPose.pos[2] + rl[2])
      );
      const tracked = estLengths[c] != null ? Number(estLengths[c]) : geomAtImu;
      const errMm = Number((geomAtImu - tracked).toFixed(2));
      perCableErrorMm[c] = errMm;
      correctedLengthsMm[c] = Number(geomAtImu.toFixed(2));
      if (Math.abs(errMm) > maxAbsErrMm) {
        maxAbsErrMm = Math.abs(errMm);
        worstCorner = c;
      }
    }
  }

  const out = {
    online: true,
    isMoving,
    spinMagDegS,
    kinematicPoseMm: kin.poseMm,
    kinematicRotDeg: [kinRoll, kinPitch, kinYaw],
    imuRotDeg: [Number(imuRoll.toFixed(2)), Number(imuPitch.toFixed(2)), kinYaw],
    mismatchDeg: {
      rollDeg: rollMismatchDeg,
      pitchDeg: pitchMismatchDeg,
      totalDeg: totalTiltMismatchDeg,
    },
    imuConstrainedPose: imuPose,
    perCableErrorMm,
    correctedLengthsMm,
    maxAbsCableErrMm: Number(maxAbsErrMm.toFixed(2)),
    worstCorner,
  };
  _imuMismatchCacheKey = cacheKey;
  _imuMismatchCacheVal = out;
  return out;
}

async function correctFromImuAngleMismatch(opts = {}, signal = null) {
  const apply = opts.apply !== false;
  const moveToOriginalAngle = Boolean(opts.moveToOriginalAngle);
  const minCableErrMm = clamp(Number(opts.minCableErrMm ?? 1.0), 0, 20);
  const speedMmS = clamp(Number(opts.speedMmS) || 15, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S);

  const phone = summarizePhone(await phoneSnapshot(true));
  const freshBefore = await rig.freshStatus().catch(() => rig.status());
  const mismatch = computeImuAngleMismatch(freshBefore, phone);
  if (!mismatch.online) {
    throw new Error(mismatch.note || 'Phone IMU offline');
  }
  if (!apply) {
    return { applied: false, mismatch };
  }
  if (mismatch.isMoving && !opts.forceWhileMoving) {
    throw new Error(`Phone cradle is currently moving (gyro ${mismatch.spinMagDegS}°/s) — wait until still before IMU angle correction`);
  }
  if (!mismatch.imuConstrainedPose || !mismatch.correctedLengthsMm) {
    throw new Error('Need calibrated cables to compute IMU-constrained error correction');
  }

  const odom = (freshBefore && freshBefore.odometerMm) || {};
  const gross = (freshBefore && freshBefore.grossTravelMm) || {};
  const estBefore = computeCalibratedLengthsFromOdometer(odom);
  const cfg = (rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length)
    ? rig.kinCfg
    : loadKinematicsConfig();
  const nomRadiusMm = (cfg.spool && Number(cfg.spool.drumRadiusMm)) || 10.0;
  const nowIso = new Date().toISOString();

  const adjustedCorners = [];
  const loggedCorrections = [];

  for (const c of CORNER_ENUM) {
    const errMm = Number(mismatch.perCableErrorMm[c] || 0);
    const newLenMm = Number(mismatch.correctedLengthsMm[c]);
    if (!Number.isFinite(newLenMm) || Math.abs(errMm) < minCableErrMm) continue;

    const prevTrackedMm = estBefore[c] != null ? Number(estBefore[c]) : null;
    const origin = locState.lastMeasuredState[c] || null;
    const fromLen = origin ? Number(origin.lengthMm) : prevTrackedMm;
    const cmdDeltaMm = (prevTrackedMm != null && fromLen != null) ? Number((prevTrackedMm - fromLen).toFixed(2)) : 0;
    const actDeltaMm = (fromLen != null) ? Number((newLenMm - fromLen).toFixed(2)) : 0;
    const grossDelta = origin
      ? Number(Math.max(0, (Number(gross[c]) || 0) - (Number(origin.grossTravelMm) || 0)).toFixed(2))
      : Math.abs(cmdDeltaMm);
    const ratio = Math.abs(cmdDeltaMm) >= 8 ? Number((actDeltaMm / cmdDeltaMm).toFixed(4)) : null;
    const mInfo = Object.values(rig.motors || {}).find((m) => m.pulley === c);

    locState.zeroOdometer[c] = Number(((Number(odom[c]) || 0) + newLenMm - locState.hookOffsetMm).toFixed(3));
    adjustedCorners.push({ corner: c, motorId: mInfo ? mInfo.id : null, errMm, newLenMm });

    const rec = {
      at: nowIso,
      source: 'imu_angle_correction',
      angleMismatchDeg: mismatch.mismatchDeg,
      corner: c,
      motorId: mInfo ? mInfo.id : null,
      board: mInfo ? mInfo.board : null,
      mres: mInfo ? mInfo.mres : null,
      previousTrackedMm: prevTrackedMm != null ? Number(prevTrackedMm.toFixed(2)) : null,
      measuredMm: Number(newLenMm.toFixed(2)),
      measuredCm: Number((newLenMm / 10).toFixed(2)),
      errorMm: errMm,
      pulledFrom: {
        fromAt: origin ? origin.at : null,
        fromLengthMm: fromLen != null ? Number(fromLen.toFixed(2)) : null,
        fromPoseMm: origin ? origin.poseMm : mismatch.kinematicPoseMm,
        fromRotDeg: origin ? origin.rotDeg : mismatch.kinematicRotDeg,
        toPoseMm: mismatch.imuConstrainedPose.pos,
        toRotDeg: mismatch.imuConstrainedPose.rot,
        commandedDeltaMm: cmdDeltaMm,
        actualDeltaMm: actDeltaMm,
        grossTravelSinceLastMm: grossDelta,
        spoolScaleRatio: ratio,
        impliedDrumRadiusMm: ratio != null ? Number((nomRadiusMm * ratio).toFixed(3)) : null,
      },
    };
    loggedCorrections.push(rec);
    locState.lastMeasuredState[c] = {
      at: nowIso,
      lengthMm: Number(newLenMm.toFixed(2)),
      odometerMm: Number(odom[c]) || 0,
      grossTravelMm: Number(gross[c]) || 0,
      poseMm: mismatch.imuConstrainedPose.pos.slice(),
      rotDeg: mismatch.imuConstrainedPose.rot.slice(),
    };
  }

  if (loggedCorrections.length) {
    try {
      seedCorrectionsFromHistoryIfEmpty();
      fs.appendFileSync(CORRECTIONS_LOG_PATH, loggedCorrections.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    } catch {}
  }

  if (Object.keys(locState.zeroOdometer).length === 8) {
    const updatedLengths = computeCalibratedLengthsFromOdometer(odom);
    const cal = await rig.applyCalibratedLengths(updatedLengths, { markHomed: true });
    locState.calibrated = { ...cal, hookOffsetMm: locState.hookOffsetMm, calibratedAt: nowIso };
  }

  let movedResult = null;
  if (moveToOriginalAngle) {
    needArmed();
    movedResult = await executeIkMove({
      xMm: mismatch.kinematicPoseMm[0],
      yMm: mismatch.kinematicPoseMm[1],
      zMm: mismatch.kinematicPoseMm[2],
      rollDeg: mismatch.kinematicRotDeg[0],
      pitchDeg: mismatch.kinematicRotDeg[1],
      yawDeg: mismatch.kinematicRotDeg[2],
      speedMmS,
    }, signal);
  }

  const finalSnap = await rig.freshStatus().catch(() => rig.status());
  persistSavedLengths(finalSnap, { reason: 'imu_angle_correction' });
  const errorModel = estimateMotorCalibrationModel(finalSnap);
  const afterPhone = summarizePhone(await phoneSnapshot(true));
  const afterMismatch = computeImuAngleMismatch(finalSnap, afterPhone);

  locState.lastAction =
    `IMU angle correction: ΔR ${mismatch.mismatchDeg.rollDeg >= 0 ? '+' : ''}${mismatch.mismatchDeg.rollDeg}° · ` +
    `ΔP ${mismatch.mismatchDeg.pitchDeg >= 0 ? '+' : ''}${mismatch.mismatchDeg.pitchDeg}° → adjusted ${adjustedCorners.length} cable(s)` +
    (movedResult ? ' & re-leveled motors' : '') + ' (logged).';

  return {
    ok: true,
    applied: true,
    beforeMismatch: mismatch,
    afterMismatch,
    adjustedCorners,
    movedToOriginalAngle: Boolean(movedResult),
    errorModel,
    localization: getLocalizationStatus(finalSnap, afterPhone),
  };
}

// ------------------------------- Guided Semi-Automated Corner-Pair Homing Calibration
const AUTOCAL_SEQUENCE = LOC_PAIRS.flatMap((pr) =>
  pr.corners.map((corner, sideIdx) => ({
    pairId: pr.id,
    pairLabel: pr.label,
    corner,
    opposingCorner: pr.corners[1 - sideIdx],
  }))
);

const autoCalState = {
  active: false,
  phase: 'idle',        // 'idle' | 'approaching' | 'touching' | 'centering' | 'done' | 'error'
  stepIndex: 0,
  runId: 0,
  standoffMm: 28,
  extraSlackMm: 15,     // >= 10 mm extra cable on all 7 other corners so none pull back!
  approachSpeedMmS: 30,
  touchSpeedMmS: 8,
  hookContactMm: 0,     // physical hook-to-lug length at contact (0 mm = touching eyelet)
  completed: [],        // [{ stepIndex, corner, motorId, prevTrackedMm, errMm, at }]
  message: 'Idle',
};

function getAutoCalPublicState() {
  const cur = AUTOCAL_SEQUENCE[autoCalState.stepIndex] || null;
  const motorByCorner = {};
  for (const m of Object.values(rig.motors || {})) motorByCorner[m.pulley] = m.id;
  return {
    active: autoCalState.active,
    phase: autoCalState.phase,
    stepIndex: autoCalState.stepIndex,
    totalSteps: AUTOCAL_SEQUENCE.length,
    currentCorner: cur ? cur.corner : null,
    currentMotorId: cur ? (motorByCorner[cur.corner] || null) : null,
    currentPairLabel: cur ? cur.pairLabel : null,
    opposingCorner: cur ? cur.opposingCorner : null,
    standoffMm: autoCalState.standoffMm,
    extraSlackMm: autoCalState.extraSlackMm,
    approachSpeedMmS: autoCalState.approachSpeedMmS,
    touchSpeedMmS: autoCalState.touchSpeedMmS,
    hookContactMm: autoCalState.hookContactMm,
    sequence: AUTOCAL_SEQUENCE.map((s, idx) => ({
      idx,
      pairId: s.pairId,
      pairLabel: s.pairLabel,
      corner: s.corner,
      motorId: motorByCorner[s.corner] || null,
      done: autoCalState.completed.some((c) => c.corner === s.corner),
      active: autoCalState.active && idx === autoCalState.stepIndex,
    })),
    completed: autoCalState.completed.slice(),
    message: autoCalState.message,
  };
}

function computeCornerApproachPose(corner, standoffMm = 28) {
  const cfg = (rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length)
    ? rig.kinCfg
    : loadKinematicsConfig();
  const sp = cfg.pulleys[corner];
  if (!sp) throw new Error(`Unknown corner ${corner}`);
  const center = [0, 0, 135];
  const dx = center[0] - sp.anchor[0];
  const dy = center[1] - sp.anchor[1];
  const dz = center[2] - sp.anchor[2];
  const dist = Math.hypot(dx, dy, dz) || 1;
  const lugWorld = [
    sp.anchor[0] + (dx / dist) * standoffMm,
    sp.anchor[1] + (dy / dist) * standoffMm,
    sp.anchor[2] + (dz / dist) * standoffMm,
  ];
  const pos = [
    Number((lugWorld[0] - sp.lug[0]).toFixed(2)),
    Number((lugWorld[1] - sp.lug[1]).toFixed(2)),
    Number((lugWorld[2] - sp.lug[2]).toFixed(2)),
  ];
  return { pos, rot: [0, 0, 0] };
}

async function runAutoCalStep(stepIndex, myRunId) {
  const step = AUTOCAL_SEQUENCE[stepIndex];
  if (!step || !autoCalState.active || autoCalState.runId !== myRunId) return;

  const mId = cornerToMotorId(step.corner);
  autoCalState.stepIndex = stepIndex;
  autoCalState.phase = 'approaching';
  autoCalState.message = `[${stepIndex + 1}/8 · ${step.pairLabel}] Approaching [M${mId}] ${step.corner} (+${(autoCalState.extraSlackMm / 10).toFixed(1)} cm slack on other 7 cables)…`;

  try {
    cancelOp();
    await sleep(60);
    if (!autoCalState.active || autoCalState.runId !== myRunId) return;

    await rig.holdAll(true);
    const fresh = await rig.freshStatus().catch(() => rig.status());
    const kin = buildKinematicSummary(fresh);
    const estLengths = computeCalibratedLengthsFromOdometer((fresh && fresh.odometerMm) || {});
    const approach = computeCornerApproachPose(step.corner, autoCalState.standoffMm);

    // Guarantee >= 10 mm extra slack on ALL 7 non-active cables so none cause extra pull
    const extraSlackByPulley = {};
    for (const c of CORNER_ENUM) {
      extraSlackByPulley[c] = c === step.corner ? 0 : Math.max(10, Number(autoCalState.extraSlackMm) || 15);
    }

    // Stage 1: Fast IK approach to ~standoffMm from hook with extra slack on other 7 cables
    const op1 = startOp('autocal_approach', (signal) =>
      rig.moveToIk({
        targetPos: approach.pos,
        targetRot: approach.rot,
        startPos: kin.poseMm,
        startRot: kin.rotDeg,
        startLengthsByPulley: estLengths,
        extraSlackByPulley,
        speedMmS: autoCalState.approachSpeedMmS,
      }, { signal })
    );
    await op1.done;
    if (!autoCalState.active || autoCalState.runId !== myRunId || op1.status === 'cancelled') return;
    if (op1.status === 'failed') {
      autoCalState.phase = 'error';
      autoCalState.message = `Approach error on ${step.corner}: ${op1.error}`;
      return;
    }

    // Stage 2: Gentle pull of active corner IN toward hook while other 7 cables pay OUT freely (zero tug!)
    const fresh2 = await rig.freshStatus().catch(() => rig.status());
    const est2 = computeCalibratedLengthsFromOdometer((fresh2 && fresh2.odometerMm) || {});
    const specs = [];
    specs.push({ motorId: mId, dir: 1, limitMm: 160, paused: false });
    for (const c of CORNER_ENUM) {
      if (c === step.corner) continue;
      const curL = Number(est2[c]) || 150;
      const cap = Math.max(0, 470 - curL);
      if (cap > 1) {
        specs.push({ motorId: cornerToMotorId(c), dir: -1, limitMm: Math.min(160, cap), paused: false });
      }
    }

    autoCalState.phase = 'touching';
    autoCalState.message = `[${stepIndex + 1}/8 · ${step.pairLabel}] Pulling [M${mId}] ${step.corner} gently (${autoCalState.touchSpeedMmS} mm/s) — PRESS ENTER when cradle touches hook!`;
    const op2 = startOp('autocal_touch', (signal) =>
      rig.liveLocalizeMove({ specs, feedMmS: autoCalState.touchSpeedMmS }, { signal })
    );
    await op2.done;
    if (!autoCalState.active || autoCalState.runId !== myRunId || op2.status === 'cancelled') return;
    autoCalState.message = `[${stepIndex + 1}/8] Touch travel limit reached on [M${mId}] ${step.corner} — jog with ${mId} or press ENTER when touching.`;
  } catch (e) {
    if (autoCalState.active && autoCalState.runId === myRunId) {
      autoCalState.phase = 'error';
      autoCalState.message = `Auto-cal error on ${step.corner}: ${e.message}`;
    }
  }
}

function planIkMove(params = {}, rigSnap = null) {
  const st = rigSnap || rig.status();
  const kin = buildKinematicSummary(st);
  const cfg = rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length
    ? rig.kinCfg
    : loadKinematicsConfig();

  const curPos = Array.isArray(kin.poseMm) && kin.poseMm.length === 3 ? kin.poseMm.slice() : [0, 0, 132.5];
  const curRot = Array.isArray(kin.rotDeg) && kin.rotDeg.length === 3 ? kin.rotDeg.slice() : [0, 0, 0];

  const targetPos = [
    params.xMm != null && params.xMm !== '' ? Number(params.xMm) : curPos[0],
    params.yMm != null && params.yMm !== '' ? Number(params.yMm) : curPos[1],
    params.zMm != null && params.zMm !== '' ? Number(params.zMm) : curPos[2],
  ];
  const targetRot = [
    params.rollDeg != null && params.rollDeg !== '' ? Number(params.rollDeg) : curRot[0],
    params.pitchDeg != null && params.pitchDeg !== '' ? Number(params.pitchDeg) : curRot[1],
    params.yawDeg != null && params.yawDeg !== '' ? Number(params.yawDeg) : curRot[2],
  ];
  if (targetPos.some((v) => !Number.isFinite(v)) || targetRot.some((v) => !Number.isFinite(v))) {
    throw new Error('Target X, Y, Z, Roll, Pitch, Yaw must be finite numbers');
  }
  const speedMmS = clamp(Number(params.speedMmS) || 18, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S);

  const ikStart = inverseKinematics({ pos: curPos, rot: curRot }, cfg);
  const ikTarget = inverseKinematics({ pos: targetPos, rot: targetRot }, cfg);
  const estLengths = computeCalibratedLengthsFromOdometer((st && st.odometerMm) || {});
  const spoolCircMm = 2 * Math.PI * ((cfg.spool && Number(cfg.spool.drumRadiusMm)) || 10.0);

  // No artificial frame/cable limits (user explicitly disabled safety rejections)
  const hardErrors = [];
  const warnings = [];

  const motors = (st.motors || []).slice().sort((a, b) => a.id - b.id);
  const commands = [];
  const targetLengthsMm = {};
  const currentLengthsMm = {};
  let maxCableDeltaMm = 0;

  for (const m of motors) {
    const c = m.pulley;
    const curMm = estLengths[c] != null ? Number(estLengths[c]) : Number(ikStart[c].lengthMm);
    const tgtMm = Number(ikTarget[c].lengthMm);
    const deltaMm = curMm - tgtMm; // + = reel IN (shorten), - = pay OUT (lengthen)
    const spm = ((m.fullSteps || 200) * (m.mres || 8)) / spoolCircMm;
    const deltaSteps = Math.round(deltaMm * spm);
    const revolutions = deltaMm / spoolCircMm;
    if (Math.abs(deltaMm) > maxCableDeltaMm) maxCableDeltaMm = Math.abs(deltaMm);
    targetLengthsMm[c] = Number(tgtMm.toFixed(2));
    currentLengthsMm[c] = Number(curMm.toFixed(2));
    commands.push({
      motorId: m.id,
      corner: c,
      mres: m.mres,
      reelDir: m.reelDir,
      currentMm: Number(curMm.toFixed(1)),
      targetMm: Number(tgtMm.toFixed(1)),
      deltaMm: Number(deltaMm.toFixed(1)),
      direction: deltaMm > 0.05 ? 'IN' : (deltaMm < -0.05 ? 'OUT' : 'HOLD'),
      deltaSteps,
      revolutions: Number(revolutions.toFixed(2)),
    });
  }

  const posDistMm = Math.hypot(targetPos[0] - curPos[0], targetPos[1] - curPos[1], targetPos[2] - curPos[2]);
  const rotDistDeg = Math.hypot(targetRot[0] - curRot[0], targetRot[1] - curRot[1], targetRot[2] - curRot[2]);
  const effDist = Math.max(posDistMm, maxCableDeltaMm, rotDistDeg * (speedMmS / 25));
  const estDurationSec = effDist < 0.05 ? 0 : (effDist / speedMmS + speedMmS / 100);

  return {
    ok: true,
    feasible: true,
    hardErrors,
    warnings,
    startPose: { pos: curPos.map((v) => Number(v.toFixed(2))), rot: curRot.map((v) => Number(v.toFixed(2))) },
    targetPose: { pos: targetPos.map((v) => Number(v.toFixed(2))), rot: targetRot.map((v) => Number(v.toFixed(2))) },
    speedMmS,
    posDistMm: Number(posDistMm.toFixed(1)),
    rotDistDeg: Number(rotDistDeg.toFixed(1)),
    maxCableDeltaMm: Number(maxCableDeltaMm.toFixed(1)),
    estDurationMs: Math.round(estDurationSec * 1000),
    currentLengthsMm,
    targetLengthsMm,
    commands,
  };
}

async function executeIkMove(params = {}, signal = null) {
  needArmed();
  const freshBefore = await rig.freshStatus().catch(() => rig.status());
  const plan = planIkMove(params, freshBefore);
  if (!plan.ok) {
    throw new Error(`Unsafe IK target: ${plan.hardErrors.join('; ')}`);
  }
  await rig.holdAll(true);
  const moved = await rig.moveToIk({
    targetPos: plan.targetPose.pos,
    targetRot: plan.targetPose.rot,
    startPos: plan.startPose.pos,
    startRot: plan.startPose.rot,
    startLengthsByPulley: plan.currentLengthsMm,
    speedMmS: plan.speedMmS,
  }, { signal });
  const freshAfter = await rig.freshStatus().catch(() => rig.status());
  if (Object.keys(locState.zeroOdometer).length === 8) {
    persistSavedLengths(freshAfter, { reason: 'ik_move' });
  }
  const afterLoc = getLocalizationStatus(freshAfter);
  locState.lastAction = `IK moved to X=${plan.targetPose.pos[0]} Y=${plan.targetPose.pos[1]} Z=${plan.targetPose.pos[2]} mm (R=${plan.targetPose.rot[0]}° P=${plan.targetPose.rot[1]}° Y=${plan.targetPose.rot[2]}°) in ${moved.durationMs} ms.`;
  return {
    ok: true,
    plan,
    moved,
    localization: afterLoc,
  };
}

function buildKinematicSummary(rigSnap) {
  const st = rigSnap || rig.status();
  const loc = getLocalizationStatus(st, null);
  const rob = loc.robustPose;
  const poseMm = (rob && Array.isArray(rob.pos)) ? rob.pos : st.poseMm;
  const rotDeg = (rob && Array.isArray(rob.rot)) ? rob.rot : st.rotDeg;
  return {
    source: 'kinematic_6dof',
    calibrated: Boolean(st.calibratedTwin && st.calibratedTwin.active),
    poseMm,
    rotDeg,
    inlierCount: rob ? rob.inlierCount : null,
    inlierRmsMm: rob ? rob.inlierRmsMm : (st.calibratedTwin ? st.calibratedTwin.rmsErrorMm : null),
    cables: loc.cableTension,
  };
}

async function waitForOpWithFeedback(op, beforeKin, extra = {}) {
  await op.done;
  const afterSnap = await rig.freshStatus().catch(() => rig.status());
  if (Object.keys(locState.zeroOdometer).length === 8) {
    persistSavedLengths(afterSnap, { reason: op.kind || 'ai_move' });
  }
  const afterKin = buildKinematicSummary(afterSnap);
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
    poseMm: afterKin.poseMm,
    rotDeg: afterKin.rotDeg,
    inlierRmsMm: afterKin.inlierRmsMm,
    before: beforeKin ? { poseMm: beforeKin.poseMm, rotDeg: beforeKin.rotDeg } : null,
    after: { poseMm: afterKin.poseMm, rotDeg: afterKin.rotDeg, inlierRmsMm: afterKin.inlierRmsMm },
    cables: afterKin.cables,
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

const BOTTOM_TENSION_ORDER = [
  'BOT_FL', 'BOT_BR',
  'BOT_FR', 'BOT_BL',
];

const BALANCED_TENSION_ORDER = [
  'BOT_FL', 'TOP_BR',
  'BOT_FR', 'TOP_BL',
  'BOT_BL', 'TOP_FR',
  'BOT_BR', 'TOP_FL',
];

function checkAborted(signal) {
  if (signal && signal.aborted) {
    const err = new Error('cancelled');
    err.aborted = true;
    throw err;
  }
}

async function readSettledPhone(settleMs = 140, signal = null) {
  if (!rig.sim && settleMs > 0) {
    await sleep(settleMs);
    checkAborted(signal);
  }
  const phone = summarizePhone(await phoneSnapshot(true));
  if (!rig.sim && phone.online && phone.imu && Array.isArray(phone.imu.spinDegS)) {
    const spin = Math.hypot(...phone.imu.spinDegS.map((v) => Number(v) || 0));
    if (spin >= 2.0) {
      await sleep(120);
      checkAborted(signal);
      return summarizePhone(await phoneSnapshot(true));
    }
  }
  return phone;
}

function extractPoseAndImuTruth(phone) {
  const pos = rig.pose.pos.slice();
  const cmdRot = rig.pose.rot.slice();
  const imuOnline = Boolean(phone && phone.online && phone.imu && phone.imu.rollDeg != null && phone.imu.pitchDeg != null);
  const simSynthesized = rig.sim && !imuOnline;
  const visionOk = Boolean(phone && phone.vision && phone.vision.ok && Number.isFinite(phone.vision.angleDeg));

  const rollDeg = imuOnline ? Number(phone.imu.rollDeg) : (simSynthesized ? Number(cmdRot[0]) : null);
  const pitchDeg = imuOnline ? Number(phone.imu.pitchDeg) : (simSynthesized ? Number(cmdRot[1]) : null);
  const imuYawDeg = (imuOnline && phone.imu.yawDeg != null) ? Number(phone.imu.yawDeg) : (simSynthesized ? Number(cmdRot[2]) : null);
  const visionYawDeg = visionOk ? Number(phone.vision.angleDeg) : null;

  let yawDeg = null;
  let yawSource = 'unavailable';
  if (visionOk) {
    yawDeg = visionYawDeg;
    yawSource = 'vision_rail_yaw';
  } else if (imuOnline || simSynthesized) {
    yawDeg = Number(cmdRot[2]);
    yawSource = simSynthesized ? 'sim_commanded' : 'commanded_with_imu_guard';
  }

  const gravity = imuOnline && Array.isArray(phone.imu.gravity) && phone.imu.gravity.every((v) => v != null)
    ? phone.imu.gravity.map(Number)
    : (simSynthesized ? gravityFromTiltDeg(cmdRot[0], cmdRot[1]) : null);

  return {
    pos: pos.map((v) => round2(v)),
    cmdRot: cmdRot.map((v) => round2(v)),
    imuOnline,
    simSynthesized,
    visionOk,
    rollDeg: rollDeg != null ? round2(rollDeg) : null,
    pitchDeg: pitchDeg != null ? round2(pitchDeg) : null,
    yawDeg: yawDeg != null ? round2(yawDeg) : null,
    yawSource,
    imuYawDeg: imuYawDeg != null ? round2(imuYawDeg) : null,
    visionYawDeg: visionYawDeg != null ? round2(visionYawDeg) : null,
    gravity,
  };
}

function verifyPoseAndImu(target, measured, { posToleranceMm = 2.0, angleToleranceDeg = 1.5, baselineImuYawDeg = null } = {}) {
  const reasons = [];
  if (!measured.imuOnline && !measured.simSynthesized) {
    reasons.push('Phone IMU is offline — cannot verify accelerometer roll/pitch/yaw in LIVE mode');
  }

  const posErrorMm = [0, 1, 2].map((i) => round2(measured.pos[i] - target.pos[i]));
  const maxPosErrorMm = round2(Math.max(...posErrorMm.map((v) => Math.abs(v))));
  if (maxPosErrorMm > posToleranceMm) {
    reasons.push(
      `Position mismatch (${maxPosErrorMm} mm > ${posToleranceMm} mm tol): ` +
      `measured [${measured.pos.join(', ')}] vs target [${target.pos.join(', ')}]`
    );
  }

  const rollErrorDeg = measured.rollDeg != null ? round2(measured.rollDeg - target.rot[0]) : null;
  const pitchErrorDeg = measured.pitchDeg != null ? round2(measured.pitchDeg - target.rot[1]) : null;
  const yawErrorDeg = measured.yawDeg != null ? round2(wrapDeg(measured.yawDeg - target.rot[2])) : null;

  if (rollErrorDeg == null || Math.abs(rollErrorDeg) > angleToleranceDeg) {
    reasons.push(`IMU roll mismatch (${rollErrorDeg} deg vs tol ±${angleToleranceDeg} deg; measured=${measured.rollDeg}, target=${target.rot[0]})`);
  }
  if (pitchErrorDeg == null || Math.abs(pitchErrorDeg) > angleToleranceDeg) {
    reasons.push(`IMU pitch mismatch (${pitchErrorDeg} deg vs tol ±${angleToleranceDeg} deg; measured=${measured.pitchDeg}, target=${target.rot[1]})`);
  }
  if (yawErrorDeg == null || Math.abs(yawErrorDeg) > angleToleranceDeg) {
    reasons.push(`Yaw mismatch (${yawErrorDeg} deg vs tol ±${angleToleranceDeg} deg via ${measured.yawSource}; measured=${measured.yawDeg}, target=${target.rot[2]})`);
  }

  let imuYawDriftDeg = null;
  if (baselineImuYawDeg != null && measured.imuYawDeg != null && !measured.visionOk) {
    imuYawDriftDeg = round2(wrapDeg(measured.imuYawDeg - baselineImuYawDeg));
    if (Math.abs(imuYawDriftDeg) > angleToleranceDeg) {
      reasons.push(`IMU yaw drifted ${imuYawDriftDeg} deg during tensioning (tol ±${angleToleranceDeg} deg)`);
    }
  }

  let gravityErrorMps2 = null;
  if (Array.isArray(target.gravity) && target.gravity.length === 3) {
    const gravTol = round2(Math.max(0.35, 9.81 * Math.sin((angleToleranceDeg * Math.PI) / 180) * 1.5));
    if (!Array.isArray(measured.gravity)) {
      reasons.push('Accelerometer gravity vector unavailable');
    } else {
      gravityErrorMps2 = round2(Math.hypot(
        measured.gravity[0] - target.gravity[0],
        measured.gravity[1] - target.gravity[1],
        measured.gravity[2] - target.gravity[2]
      ));
      if (gravityErrorMps2 > gravTol) {
        reasons.push(`Accelerometer gravity vector mismatch (${gravityErrorMps2} m/s^2 > ${gravTol} m/s^2 tol)`);
      }
    }
  }

  return {
    passed: reasons.length === 0,
    reasons,
    posErrorMm,
    maxPosErrorMm,
    rollErrorDeg,
    pitchErrorDeg,
    yawErrorDeg,
    yawSource: measured.yawSource,
    imuYawDriftDeg,
    gravityErrorMps2,
    expected: {
      xMm: target.pos[0], yMm: target.pos[1], zMm: target.pos[2],
      rollDeg: target.rot[0], pitchDeg: target.rot[1], yawDeg: target.rot[2],
      gravity: target.gravity || null,
    },
    measured: {
      xMm: measured.pos[0], yMm: measured.pos[1], zMm: measured.pos[2],
      rollDeg: measured.rollDeg, pitchDeg: measured.pitchDeg, yawDeg: measured.yawDeg,
      imuYawDeg: measured.imuYawDeg, visionYawDeg: measured.visionYawDeg,
      gravity: measured.gravity,
      imuOnline: measured.imuOnline,
      simSynthesized: measured.simSynthesized,
    },
  };
}

async function runTensionTheCables(a, signal) {
  const bounds = (rig.kinCfg && rig.kinCfg.bounds) || {
    xMin: -55, xMax: 55, yMin: -55, yMax: 55, zMin: 0, zMax: 270,
    rollMin: -25, rollMax: 25, pitchMin: -25, pitchMax: 25, yawMin: -30, yawMax: 30,
  };

  const initialPhone = await readSettledPhone(0, signal);
  const initialTruth = extractPoseAndImuTruth(initialPhone);

  const hasAccelTarget = a.accelX != null || a.accelY != null || a.accelZ != null;
  let gravityTarget = null;
  let derivedTilt = null;
  if (hasAccelTarget) {
    const gx = a.accelX != null ? Number(a.accelX) : (initialTruth.gravity ? initialTruth.gravity[0] : 0);
    const gy = a.accelY != null ? Number(a.accelY) : (initialTruth.gravity ? initialTruth.gravity[1] : 0);
    const gz = a.accelZ != null ? Number(a.accelZ) : (initialTruth.gravity ? initialTruth.gravity[2] : 9.81);
    if (![gx, gy, gz].every(Number.isFinite)) throw new Error('accelX/accelY/accelZ must be finite numbers');
    gravityTarget = [round2(gx), round2(gy), round2(gz)];
    derivedTilt = tiltFromGravityDeg(gx, gy, gz || 9.81);
  }

  const targetPos = [
    a.xMm != null ? Number(a.xMm) : initialTruth.pos[0],
    a.yMm != null ? Number(a.yMm) : initialTruth.pos[1],
    a.zMm != null ? Number(a.zMm) : initialTruth.pos[2],
  ];
  const targetRot = [
    a.rollDeg != null ? Number(a.rollDeg) : (derivedTilt ? round2(derivedTilt.rollDeg) : (initialTruth.rollDeg != null ? initialTruth.rollDeg : initialTruth.cmdRot[0])),
    a.pitchDeg != null ? Number(a.pitchDeg) : (derivedTilt ? round2(derivedTilt.pitchDeg) : (initialTruth.pitchDeg != null ? initialTruth.pitchDeg : initialTruth.cmdRot[1])),
    a.yawDeg != null ? Number(a.yawDeg) : (initialTruth.yawDeg != null ? initialTruth.yawDeg : initialTruth.cmdRot[2]),
  ];

  if (targetPos.some((v) => !Number.isFinite(v)) || targetRot.some((v) => !Number.isFinite(v))) {
    throw new Error('tension_the_cables target pose/orientation fields must be finite numbers');
  }

  const posToleranceMm = clamp(Number(a.posToleranceMm) || 2.0, 0.2, 50.0);
  const angleToleranceDeg = clamp(Number(a.angleToleranceDeg) || 1.2, 0.2, 45.0);
  const autoAlign = Boolean(a.autoAlign);
  const legacyStep = a.stepMm != null ? Number(a.stepMm) : null;
  const botStepMm = clamp(
    a.botStepMm != null ? Number(a.botStepMm) : (legacyStep != null ? legacyStep * 1.5 : 3.0),
    0.5, 10.0
  );
  const topStepMm = clamp(
    a.topStepMm != null ? Number(a.topStepMm) : (legacyStep != null ? legacyStep : 2.0),
    0.5, 8.0
  );
  const botPreloadMm = clamp(a.botPreloadMm != null ? Number(a.botPreloadMm) : 3.0, 0, 15.0);
  const topPreloadMm = clamp(a.topPreloadMm != null ? Number(a.topPreloadMm) : 2.0, 0, 15.0);
  const maxRounds = clamp(Math.round(Number(a.maxRounds) || 12), 1, 30);
  const maxPullPerCableMm = clamp(Number(a.maxPullPerCableMm) || 60.0, 5.0, 150.0);
  const feedMmS = clamp(Number(a.feedMmS) || 14, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);

  const target = {
    pos: targetPos.map((v) => round2(v)),
    rot: targetRot.map((v) => round2(v)),
    gravity: gravityTarget,
  };

  if (!initialTruth.imuOnline && !initialTruth.simSynthesized) {
    throw new Error('Phone IMU is offline — cannot sense cable tension in LIVE mode');
  }

  // Phase 1: Optional pre-move, then capture BEFORE reference photo & IMU snapshot
  let preCheck = verifyPoseAndImu(target, initialTruth, { posToleranceMm, angleToleranceDeg });
  let alignedBeforeTension = false;

  if (autoAlign && !preCheck.passed) {
    try {
      checkAborted(signal);
      await rig.moveTo(target.pos, target.rot, { speedMmS: 25, signal });
      const curPhone = await readSettledPhone(180, signal);
      const curTruth = extractPoseAndImuTruth(curPhone);
      preCheck = verifyPoseAndImu(target, curTruth, { posToleranceMm, angleToleranceDeg });
      alignedBeforeTension = true;
    } catch (e) {
      if (e && e.aborted) throw e;
    }
  }

  // Capture BEFORE reference camera frame so we can return to the EXACT same frame after tensioning
  let refJpeg = null;
  if (!rig.sim) {
    try { refJpeg = await fetchHubFrame(2500); } catch {}
    if (refJpeg && refJpeg.length < 200) refJpeg = null;
  }

  const refPhone = await readSettledPhone(0, signal);
  const refTruth = extractPoseAndImuTruth(refPhone);
  const baselineImuYawDeg = refTruth.imuYawDeg;
  // Lock hold-target roll/pitch to the BEFORE snapshot unless caller passed explicit roll/pitch targets
  const holdRollDeg = a.rollDeg != null ? target.rot[0] : (refTruth.rollDeg != null ? refTruth.rollDeg : target.rot[0]);
  const holdPitchDeg = a.pitchDeg != null ? target.rot[1] : (refTruth.pitchDeg != null ? refTruth.pitchDeg : target.rot[1]);

  // Phase 2: Lock all motors and tension bottom cables EVENLY (synchronized 4-cable pulls + lagging-side catch-up)
  checkAborted(signal);
  await rig.holdAll(true);

  const motorByCorner = {};
  for (const m of Object.values(rig.motors)) {
    if (m && m.pulley) motorByCorner[m.pulley] = m.id;
  }
  const activeCorners = BALANCED_TENSION_ORDER.filter((c) => motorByCorner[c] != null);
  const activeBottom = BOTTOM_TENSION_ORDER.filter((c) => motorByCorner[c] != null);
  const activeTop = activeCorners.filter((c) => c.startsWith('TOP_'));
  if (activeCorners.length === 0) {
    throw new Error('No motors mapped to pulley corners — cannot tension cables');
  }

  const cableState = {};
  for (const corner of activeCorners) {
    cableState[corner] = {
      motorId: motorByCorner[corner],
      corner,
      layer: corner.startsWith('BOT_') ? 'BOT' : 'TOP',
      taut: false,
      pulledMm: 0,
      probes: 0,
    };
  }

  async function reelCorners(corners, mmSigned, feed = feedMmS) {
    const moves = [];
    for (const c of corners) {
      const st = cableState[c];
      if (!st) continue;
      let amt = mmSigned;
      if (amt > 0) amt = Math.min(amt, maxPullPerCableMm - st.pulledMm);
      if (Math.abs(amt) < 0.05) continue;
      moves.push({ motorId: st.motorId, mmSigned: round2(amt), corner: c });
    }
    if (!moves.length) return 0;
    await rig.reelCables({
      moves: moves.map(({ motorId, mmSigned: ms }) => ({ motorId, mmSigned: ms })),
      feedMmS: feed,
    }, { signal });
    for (const mv of moves) {
      cableState[mv.corner].pulledMm = round2(cableState[mv.corner].pulledMm + mv.mmSigned);
      cableState[mv.corner].probes += 1;
    }
    return moves.length;
  }

  // Balance uneven bottom tension by pulling ONLY the lagging (still-slack) pair whenever roll/pitch drifts
  let balanceFixes = 0;
  let botEvenPasses = 0;
  let topEvenPasses = 0;
  let safetyStopped = null;

  async function balanceLayerByImu(layer, stepAmt) {
    if (rig.sim) return false;
    const ph = await readSettledPhone(160, signal);
    const tr = extractPoseAndImuTruth(ph);
    if (tr.rollDeg == null || tr.pitchDeg == null) return false;
    const pErr = tr.pitchDeg - holdPitchDeg; // <0 means back (+Y) pulled down -> front (-Y) is slack (for BOT)
    const rErr = tr.rollDeg - holdRollDeg;   // <0 means left (-X) pulled down -> right (+X) is slack (for BOT)
    const deadband = Math.max(1.0, angleToleranceDeg);
    let pair = null;
    if (Math.abs(pErr) >= Math.abs(rErr) && Math.abs(pErr) > deadband) {
      if (layer === 'BOT') {
        pair = pErr < 0 ? ['BOT_FL', 'BOT_FR'] : ['BOT_BL', 'BOT_BR'];
      } else {
        // For TOP cables, back pitched down (pErr < 0) means back top cables are slack
        pair = pErr < 0 ? ['TOP_BL', 'TOP_BR'] : ['TOP_FL', 'TOP_FR'];
      }
    } else if (Math.abs(rErr) > deadband) {
      if (layer === 'BOT') {
        pair = rErr < 0 ? ['BOT_FR', 'BOT_BR'] : ['BOT_FL', 'BOT_BL'];
      } else {
        pair = rErr < 0 ? ['TOP_FL', 'TOP_BL'] : ['TOP_FR', 'TOP_BR'];
      }
    }
    if (!pair) return false;

    const beforeErrMag = Math.hypot(pErr, rErr);
    const moved = await reelCorners(pair, stepAmt, Math.min(feedMmS, 12));
    if (!moved) return false;
    balanceFixes += 1;

    // Self-check: if pulling that pair somehow made tilt error WORSE (> +1.0 deg), undo it immediately
    const afterPh = await readSettledPhone(170, signal);
    const afterTr = extractPoseAndImuTruth(afterPh);
    if (afterTr.rollDeg != null && afterTr.pitchDeg != null) {
      const afterErrMag = Math.hypot(afterTr.pitchDeg - holdPitchDeg, afterTr.rollDeg - holdRollDeg);
      if (afterErrMag > beforeErrMag + 1.0) {
        await reelCorners(pair, -stepAmt, Math.min(feedMmS, 12));
        // Try the opposite pair instead!
        const opp = (layer === 'BOT' ? activeBottom : activeTop).filter((c) => !pair.includes(c));
        await reelCorners(opp, stepAmt, Math.min(feedMmS, 12));
      }
    }
    return true;
  }

  // Stage 2A: Even synchronized all-4-bottom tensioning with live tilt balance & camera scale check
  let botResistanceStreak = 0;
  for (let round = 1; round <= maxRounds && !safetyStopped; round++) {
    checkAborted(signal);
    const beforePh = await readSettledPhone(0, signal);
    const beforeT = extractPoseAndImuTruth(beforePh);

    const moved = await reelCorners(activeBottom, botStepMm);
    if (!moved) break;
    botEvenPasses = round;

    if (rig.sim) {
      for (const c of activeBottom) cableState[c].taut = true;
      break;
    }

    const afterPh = await readSettledPhone(180, signal);
    const afterT = extractPoseAndImuTruth(afterPh);
    const dRoll = (beforeT.rollDeg != null && afterT.rollDeg != null) ? (afterT.rollDeg - beforeT.rollDeg) : 0;
    const dPitch = (beforeT.pitchDeg != null && afterT.pitchDeg != null) ? (afterT.pitchDeg - beforeT.pitchDeg) : 0;
    const stepTiltDeg = Math.hypot(dRoll, dPitch);

    // If one side tightened first and tilted the cradle, immediately catch up the lagging bottom pair (up to 3 trims)
    let caughtUp = false;
    for (let b = 0; b < 3; b++) {
      const fixed = await balanceLayerByImu('BOT', botStepMm);
      if (!fixed) break;
      caughtUp = true;
    }

    // Check against BEFORE camera photo to see if the 4 bottom cables are now pulling the cradle down (even tension!)
    let frameDiff = null;
    if (refJpeg) {
      try {
        const curJpeg = await fetchHubFrame(2000);
        if (curJpeg && curJpeg.length > 200) frameDiff = await compareFramesFromJpegs(refJpeg, curJpeg);
      } catch {}
    }

    const pulledDownVisibly = Boolean(frameDiff && frameDiff.ok && (frameDiff.dScalePct >= 2.5 || frameDiff.shiftPx >= 10));
    const feltRealTension = stepTiltDeg >= 0.8 || caughtUp || pulledDownVisibly;
    if (feltRealTension) botResistanceStreak += 1;
    else botResistanceStreak = 0;

    if (pulledDownVisibly || botResistanceStreak >= 2) {
      for (const c of activeBottom) cableState[c].taut = true;
      break;
    }
  }

  // Stage 2B: Even synchronized all-4-top counter-tensioning (restores Z height & eliminates any top slack)
  for (let tRound = 1; tRound <= 4 && !safetyStopped; tRound++) {
    checkAborted(signal);
    const moved = await reelCorners(activeTop, topStepMm, Math.min(feedMmS, 12));
    if (!moved) break;
    topEvenPasses = tRound;
    if (rig.sim) {
      for (const c of activeTop) cableState[c].taut = true;
      break;
    }
    await balanceLayerByImu('TOP', topStepMm);

    let frameDiff = null;
    if (refJpeg) {
      try {
        const curJpeg = await fetchHubFrame(2000);
        if (curJpeg && curJpeg.length > 200) frameDiff = await compareFramesFromJpegs(refJpeg, curJpeg);
      } catch {}
    }
    if (!frameDiff || !frameDiff.ok || frameDiff.dScalePct <= 1.0) {
      for (const c of activeTop) cableState[c].taut = true;
      break;
    }
  }

  // Stage 2C: Simultaneous balanced preload squeeze (all 4 bottom + all 4 top evenly)
  let preloadApplied = { botMm: 0, topMm: 0 };
  if (!safetyStopped && botPreloadMm > 0 && activeBottom.length > 0) {
    checkAborted(signal);
    await reelCorners(activeBottom, botPreloadMm, Math.min(feedMmS, 10));
    preloadApplied.botMm = botPreloadMm;
    if (!rig.sim) await balanceLayerByImu('BOT', Math.min(2.0, botPreloadMm));
  }
  if (!safetyStopped && topPreloadMm > 0 && activeTop.length > 0) {
    checkAborted(signal);
    await reelCorners(activeTop, topPreloadMm, Math.min(feedMmS, 10));
    preloadApplied.topMm = topPreloadMm;
    if (!rig.sim) await balanceLayerByImu('TOP', Math.min(2.0, topPreloadMm));
  }

  // Re-anchor current cable lengths before visual frame restoration so moveTo starts from taut cables
  const midPhone = await readSettledPhone(rig.sim ? 0 : 150, signal);
  const midTruth = extractPoseAndImuTruth(midPhone);
  await rig.syncPose(target.pos, [
    midTruth.rollDeg != null ? midTruth.rollDeg : holdRollDeg,
    midTruth.pitchDeg != null ? midTruth.pitchDeg : holdPitchDeg,
    target.rot[2],
  ]);

  // Phase 3: Closed-loop return to the EXACT SAME camera frame (refJpeg) and IMU orientation
  let frameMatch = rig.sim
    ? { attempted: true, matched: true, simulated: true, dxPx: 0, dyPx: 0, shiftPx: 0, dAngleDeg: 0, dScalePct: 0, steps: 0 }
    : { attempted: false, matched: false, reason: refJpeg ? 'not run' : 'camera offline before tensioning' };
  let finalJpeg = null;
  let trimCount = 0;

  if (!rig.sim && !safetyStopped) {
    let signX = -1;
    let signY = 1;
    let signZ = 1; // dScalePct > 0 (closer) -> move +Z (up)
    let checkedX = false;
    let checkedY = false;
    let checkedZ = false;
    const matchHistory = [];

    for (let step = 1; step <= 6; step++) {
      checkAborted(signal);
      const curPh = await readSettledPhone(150, signal);
      const curTr = extractPoseAndImuTruth(curPh);

      let diff = null;
      if (refJpeg) {
        try {
          finalJpeg = await fetchHubFrame(2500);
          if (finalJpeg && finalJpeg.length > 200) {
            diff = await compareFramesFromJpegs(refJpeg, finalJpeg);
          }
        } catch {}
      }

      const rErr = holdRollDeg - (curTr.rollDeg ?? holdRollDeg);
      const pErr = holdPitchDeg - (curTr.pitchDeg ?? holdPitchDeg);
      const tiltOk = Math.abs(rErr) <= angleToleranceDeg && Math.abs(pErr) <= angleToleranceDeg;
      const yawOk = !diff || !diff.ok || Math.abs(diff.dAngleDeg) <= 1.0;
      const xyOk = !diff || !diff.ok || diff.shiftPx <= 6.0;
      const zOk = !diff || !diff.ok || Math.abs(diff.dScalePct) <= 2.5;

      if (diff && diff.ok) {
        matchHistory.push({ step, dxPx: diff.dxPx, dyPx: diff.dyPx, shiftPx: diff.shiftPx, dAngleDeg: diff.dAngleDeg, dScalePct: diff.dScalePct, rollErr: round2(rErr), pitchErr: round2(pErr) });
      }
      if (tiltOk && yawOk && xyOk && zOk) {
        frameMatch = {
          attempted: Boolean(refJpeg),
          matched: true,
          ...(diff && diff.ok ? diff : {}),
          rollErrDeg: round2(rErr),
          pitchErrDeg: round2(pErr),
          steps: step - 1,
          history: matchHistory,
        };
        break;
      }

      // 1. Restore yaw twist if beams rotated relative to BEFORE frame
      if (diff && diff.ok && Math.abs(diff.dAngleDeg) > 1.0) {
        await applyPureYawTwist(rig.pose.pos, rig.pose.rot, clamp(-diff.dAngleDeg * 0.8, -6, 6), signal);
        trimCount += 1;
      }

      // 2. Restore roll, pitch, XY shift, and Z scale smoothly
      const dxMm = (diff && diff.ok && Math.abs(diff.dxPx) > 4.0) ? clamp(signX * diff.dxPx * 0.25, -6, 6) : 0;
      const dyMm = (diff && diff.ok && Math.abs(diff.dyPx) > 4.0) ? clamp(signY * diff.dyPx * 0.25, -6, 6) : 0;
      const dzMm = (diff && diff.ok && Math.abs(diff.dScalePct) > 2.5) ? clamp(signZ * diff.dScalePct * 1.2, -8, 8) : 0;
      const dRoll = Math.abs(rErr) > angleToleranceDeg * 0.6 ? clamp(rErr * 0.7, -5, 5) : 0;
      const dPitch = Math.abs(pErr) > angleToleranceDeg * 0.6 ? clamp(pErr * 0.7, -5, 5) : 0;

      if (dxMm || dyMm || dzMm || dRoll || dPitch) {
        const nextPos = [
          clamp(rig.pose.pos[0] + dxMm, bounds.xMin, bounds.xMax),
          clamp(rig.pose.pos[1] + dyMm, bounds.yMin, bounds.yMax),
          clamp(rig.pose.pos[2] + dzMm, bounds.zMin, bounds.zMax),
        ];
        const nextRot = [
          clamp(rig.pose.rot[0] + dRoll, bounds.rollMin, bounds.rollMax),
          clamp(rig.pose.rot[1] + dPitch, bounds.pitchMin, bounds.pitchMax),
          rig.pose.rot[2],
        ];
        try {
          await rig.moveTo(nextPos, nextRot, { speedMmS: 20, signal });
          trimCount += 1;
        } catch (e) {
          if (e && e.aborted) throw e;
          // If pose is outside moveTo box, balance tilt using cables directly
          await balanceLayerByImu('BOT', 1.5);
          await balanceLayerByImu('TOP', 1.5);
        }

        // Auto-flip camera-to-robot XY/Z sign if first step moved further away from BEFORE frame
        if (refJpeg && diff && diff.ok && (dxMm || dyMm || dzMm)) {
          await sleep(180);
          try {
            const chkJpeg = await fetchHubFrame(2000);
            const chk = chkJpeg ? await compareFramesFromJpegs(refJpeg, chkJpeg) : null;
            if (chk && chk.ok) {
              if (!checkedX && Math.abs(dxMm) >= 1.0) {
                checkedX = true;
                if (Math.abs(chk.dxPx) > Math.abs(diff.dxPx) + 1.5) signX *= -1;
              }
              if (!checkedY && Math.abs(dyMm) >= 1.0) {
                checkedY = true;
                if (Math.abs(chk.dyPx) > Math.abs(diff.dyPx) + 1.5) signY *= -1;
              }
              if (!checkedZ && Math.abs(dzMm) >= 1.5) {
                checkedZ = true;
                if (Math.abs(chk.dScalePct) > Math.abs(diff.dScalePct) + 1.0) signZ *= -1;
              }
              finalJpeg = chkJpeg;
            }
          } catch {}
        }
      }

      if (step === 6) {
        const lastDiff = (refJpeg && finalJpeg) ? await compareFramesFromJpegs(refJpeg, finalJpeg) : diff;
        frameMatch = {
          attempted: Boolean(refJpeg),
          matched: Boolean(tiltOk && yawOk && xyOk && zOk),
          ...(lastDiff && lastDiff.ok ? lastDiff : {}),
          rollErrDeg: round2(rErr),
          pitchErrDeg: round2(pErr),
          steps: step,
          history: matchHistory,
        };
      }
    }
  }

  // Final telemetry & kinematic re-anchor at the restored pose
  const finalPhone = await readSettledPhone(rig.sim ? 0 : 120, signal);
  const finalTruth = extractPoseAndImuTruth(finalPhone);
  const postCheck = verifyPoseAndImu({ ...target, rot: [holdRollDeg, holdPitchDeg, target.rot[2]] }, finalTruth, { posToleranceMm, angleToleranceDeg, baselineImuYawDeg });

  const allTaut = activeCorners.every((c) => cableState[c].taut);
  const totalPulledMm = round2(activeCorners.reduce((s, c) => s + cableState[c].pulledMm, 0));

  let reanchored = false;
  if (!safetyStopped) {
    const anchorRot = [
      finalTruth.rollDeg != null ? finalTruth.rollDeg : holdRollDeg,
      finalTruth.pitchDeg != null ? finalTruth.pitchDeg : holdPitchDeg,
      target.rot[2],
    ];
    await rig.syncPose(target.pos, anchorRot);
    reanchored = true;
  }

  return {
    verified: Boolean(postCheck.passed && (!frameMatch.attempted || frameMatch.matched) && !safetyStopped),
    allTaut,
    reanchored,
    phase: safetyStopped ? 'safety_halted' : 'completed',
    alignedBeforeTension,
    simulated: Boolean(rig.sim),
    safetyStopped,
    target: { ...target, rot: [holdRollDeg, holdPitchDeg, target.rot[2]] },
    preCheck,
    postCheck,
    frameMatch,
    botEvenPasses,
    topEvenPasses,
    balanceFixes,
    preloadApplied,
    trimCount,
    totalPulledMm,
    cables: cableState,
    _jpegBase64: finalJpeg && finalJpeg.length > 200 ? finalJpeg.toString('base64') : null,
  };
}

function compareFramesFromJpegs(jpeg1, jpeg2, timeoutMs = 4500) {
  return new Promise((resolve) => {
    const py = spawn('python', [COMPARE_FRAMES_SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      try { py.kill(); } catch {}
      finish({ ok: false, reason: 'compare_frames timeout' });
    }, timeoutMs);
    py.stdout.setEncoding('utf8');
    py.stdout.on('data', (c) => { stdout += c; });
    py.on('error', (e) => finish({ ok: false, reason: e.message }));
    py.on('close', () => {
      try { finish(JSON.parse(stdout.trim())); }
      catch { finish({ ok: false, reason: 'invalid compare_frames output' }); }
    });
    try {
      const h1 = Buffer.alloc(4);
      h1.writeUInt32BE(jpeg1.length, 0);
      const h2 = Buffer.alloc(4);
      h2.writeUInt32BE(jpeg2.length, 0);
      py.stdin.write(Buffer.concat([h1, jpeg1, h2, jpeg2]));
      py.stdin.end();
    } catch (e) {
      finish({ ok: false, reason: e.message });
    }
  });
}

function measureBeamAngleFromJpeg(jpegBuf, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const py = spawn('python', [BEAM_ANGLE_SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      try { py.kill(); } catch {}
      finish({ ok: false, reason: 'beam angle timeout' });
    }, timeoutMs);
    py.stdout.setEncoding('utf8');
    py.stdout.on('data', (c) => { stdout += c; });
    py.on('error', (e) => finish({ ok: false, reason: e.message }));
    py.on('close', () => {
      try { finish(JSON.parse(stdout.trim())); }
      catch { finish({ ok: false, reason: 'invalid beam angle output' }); }
    });
    try {
      py.stdin.write(jpegBuf);
      py.stdin.end();
    } catch (e) {
      finish({ ok: false, reason: e.message });
    }
  });
}

async function applyPureYawTwist(pos, rot, dYawDeg, signal) {
  const kinCfg = loadKinematicsConfig();
  const ik0 = inverseKinematics({ pos, rot }, kinCfg);
  const ik1 = inverseKinematics({ pos, rot: [rot[0], rot[1], rot[2] + dYawDeg] }, kinCfg);
  const moves = [];
  for (const m of Object.values(rig.motors)) {
    if (!m || !m.pulley || !ik0[m.pulley] || !ik1[m.pulley]) continue;
    const mmSigned = round2(ik0[m.pulley].lengthMm - ik1[m.pulley].lengthMm);
    if (Math.abs(mmSigned) >= 0.05) moves.push({ motorId: m.id, mmSigned });
  }
  if (!moves.length) return { dYawDeg, moves: [] };
  await rig.reelCables({ moves, feedMmS: 12 }, { signal });
  return { dYawDeg, moves };
}

async function alignYawToBeams(pos, rot, { yawToleranceDeg = 0.8, maxYawIters = 6, signal = null } = {}) {
  if (rig.sim) {
    return {
      attempted: true,
      aligned: true,
      simulated: true,
      initialAngleDeg: 0,
      finalAngleDeg: 0,
      totalYawAppliedDeg: 0,
      iterations: 0,
      lastJpeg: null,
    };
  }

  let jpeg = null;
  try { jpeg = await fetchHubFrame(2500); } catch {}
  if (!jpeg || jpeg.length < 200) {
    return { attempted: false, aligned: false, reason: 'camera frame unavailable', lastJpeg: null };
  }

  let meas = await measureBeamAngleFromJpeg(jpeg);
  if (!meas.ok) {
    return { attempted: true, aligned: false, reason: meas.reason || 'beams not visible', lastJpeg: jpeg };
  }

  const initialAngleDeg = meas.angleDeg;
  let curAngle = meas.angleDeg;
  let curYaw = rot[2] || 0;
  let yawSign = -1;
  let signChecked = false;
  let totalYawAppliedDeg = 0;
  const history = [{ iter: 0, beamAngleDeg: curAngle, confidence: meas.confidence }];

  for (let iter = 1; iter <= maxYawIters; iter++) {
    checkAborted(signal);
    if (Math.abs(curAngle) <= yawToleranceDeg) {
      return {
        attempted: true,
        aligned: true,
        initialAngleDeg,
        finalAngleDeg: curAngle,
        totalYawAppliedDeg: round2(totalYawAppliedDeg),
        iterations: iter - 1,
        yawSignUsed: yawSign,
        confidence: meas.confidence,
        history,
        lastJpeg: jpeg,
      };
    }

    const stepYaw = round2(clamp(yawSign * curAngle * 0.85, -8.0, 8.0));
    if (Math.abs(stepYaw) < 0.25) break;

    await applyPureYawTwist(pos, [rot[0], rot[1], curYaw], stepYaw, signal);
    curYaw += stepYaw;
    totalYawAppliedDeg += stepYaw;

    await sleep(240);
    checkAborted(signal);
    try { jpeg = await fetchHubFrame(2500); } catch { break; }
    if (!jpeg || jpeg.length < 200) break;
    const nextMeas = await measureBeamAngleFromJpeg(jpeg);
    if (!nextMeas.ok) break;

    const prevAbs = Math.abs(curAngle);
    const nextAbs = Math.abs(nextMeas.angleDeg);

    if (!signChecked && nextAbs > prevAbs + 0.35) {
      yawSign *= -1;
      signChecked = true;
      const undoYaw = -stepYaw * 1.85;
      await applyPureYawTwist(pos, [rot[0], rot[1], curYaw], undoYaw, signal);
      curYaw += undoYaw;
      totalYawAppliedDeg += undoYaw;
      await sleep(240);
      checkAborted(signal);
      try { jpeg = await fetchHubFrame(2500); } catch { break; }
      const revMeas = jpeg ? await measureBeamAngleFromJpeg(jpeg) : { ok: false };
      if (revMeas.ok) {
        meas = revMeas;
        curAngle = revMeas.angleDeg;
        history.push({ iter, appliedYawDeg: round2(stepYaw + undoYaw), signFlipped: true, beamAngleDeg: curAngle, confidence: meas.confidence });
        continue;
      }
    }
    signChecked = true;
    meas = nextMeas;
    curAngle = nextMeas.angleDeg;
    history.push({ iter, appliedYawDeg: stepYaw, beamAngleDeg: curAngle, confidence: meas.confidence });
  }

  return {
    attempted: true,
    aligned: Math.abs(curAngle) <= yawToleranceDeg,
    initialAngleDeg,
    finalAngleDeg: curAngle,
    totalYawAppliedDeg: round2(totalYawAppliedDeg),
    iterations: history.length - 1,
    yawSignUsed: yawSign,
    confidence: meas.confidence,
    history,
    lastJpeg: jpeg,
  };
}

const HOMING_MARKER_PATH = path.join(__dirname, 'homing_marker.json');

function loadHomingMarker() {
  try {
    const data = JSON.parse(fs.readFileSync(HOMING_MARKER_PATH, 'utf8'));
    if (data && Array.isArray(data.markerPosMm) && data.markerPosMm.length === 3) return data;
  } catch {}
  return {
    name: 'circled_cross_beam3',
    description: 'Blue circled cross on 3rd bottom beam (+ rail) from front, centered on X and 12 cm from back rail outer edge (+190 - 120 = +70 mm)',
    frameReference: 'back_rail_outer_190mm',
    fromBackCm: 12,
    beamIndexFromFront: 3,
    markerPosMm: [0, 70, 0],
    cradleOffsetFromMarkerMm: [0, -52, 40],
  };
}

function saveHomingMarker(marker) {
  fs.writeFileSync(HOMING_MARKER_PATH, JSON.stringify(marker, null, 2) + '\n', 'utf8');
}

async function runHomingProcedure(a, signal) {
  const bounds = (rig.kinCfg && rig.kinCfg.bounds) || {
    xMin: -55, xMax: 55, yMin: -55, yMax: 55, zMin: 0, zMax: 270,
    rollMin: -25, rollMax: 25, pitchMin: -25, pitchMax: 25, yawMin: -30, yawMax: 30,
  };

  const saved = loadHomingMarker();
  const validRefs = new Set(['back_rail_outer_190mm', 'outer_560mm', 'inner_500mm']);
  const frameRef = validRefs.has(a.frameReference) ? a.frameReference : (validRefs.has(saved.frameReference) ? saved.frameReference : 'back_rail_outer_190mm');
  const halfBoxMm = frameRef === 'outer_560mm' ? 280 : (frameRef === 'inner_500mm' ? 250 : 190);

  const markerPosMm = saved.markerPosMm.slice();
  if (a.fromBackCm != null && Number.isFinite(Number(a.fromBackCm))) {
    markerPosMm[1] = round2(halfBoxMm - Number(a.fromBackCm) * 10);
  }
  if (a.markerXMm != null) markerPosMm[0] = Number(a.markerXMm);
  if (a.markerYMm != null) markerPosMm[1] = Number(a.markerYMm);
  if (a.markerZMm != null) markerPosMm[2] = Number(a.markerZMm);

  const offsetMm = (Array.isArray(saved.cradleOffsetFromMarkerMm) && saved.cradleOffsetFromMarkerMm.length === 3)
    ? saved.cradleOffsetFromMarkerMm.slice()
    : [0, -75, 40];
  if (a.offsetXMm != null) offsetMm[0] = Number(a.offsetXMm);
  if (a.offsetYMm != null) offsetMm[1] = Number(a.offsetYMm);
  if (a.offsetZMm != null) offsetMm[2] = Number(a.offsetZMm);

  if (markerPosMm.some((v) => !Number.isFinite(v)) || offsetMm.some((v) => !Number.isFinite(v))) {
    throw new Error('Marker coordinates and offsets must be finite numbers');
  }

  const directPoseSupplied = a.xMm != null || a.yMm != null || a.zMm != null;
  const knownPos = [
    a.xMm != null ? Number(a.xMm) : round2(markerPosMm[0] + offsetMm[0]),
    a.yMm != null ? Number(a.yMm) : round2(markerPosMm[1] + offsetMm[1]),
    a.zMm != null ? Number(a.zMm) : round2(markerPosMm[2] + offsetMm[2]),
  ];

  if (knownPos.some((v) => !Number.isFinite(v))) {
    throw new Error('homing_procedure requires finite physical X, Y, Z coordinates');
  }
  if (
    knownPos[0] < bounds.xMin || knownPos[0] > bounds.xMax ||
    knownPos[1] < bounds.yMin || knownPos[1] > bounds.yMax ||
    knownPos[2] < bounds.zMin || knownPos[2] > bounds.zMax
  ) {
    throw new Error(
      `Computed cradle home pose [${knownPos.join(', ')}] mm is outside allowed workspace bounds ` +
      `(X ${bounds.xMin}..${bounds.xMax}, Y ${bounds.yMin}..${bounds.yMax}, Z ${bounds.zMin}..${bounds.zMax}). ` +
      `Adjust xMm/yMm/zMm or cradle offset from marker [${markerPosMm.join(', ')}].`
    );
  }

  const phone = await readSettledPhone(0, signal);
  const truth = extractPoseAndImuTruth(phone);
  const useImuOrientation = a.useImuOrientation !== false;

  const knownRot = [
    a.rollDeg != null ? Number(a.rollDeg) : (useImuOrientation && truth.rollDeg != null ? truth.rollDeg : 0),
    a.pitchDeg != null ? Number(a.pitchDeg) : (useImuOrientation && truth.pitchDeg != null ? truth.pitchDeg : 0),
    a.yawDeg != null ? Number(a.yawDeg) : (useImuOrientation && truth.visionOk ? truth.visionYawDeg : 0),
  ].map((v) => round2(v));

  if (knownRot.some((v) => !Number.isFinite(v))) {
    throw new Error('homing_procedure orientation roll/pitch/yaw must be finite numbers');
  }

  // Step 1: Lock holding torque and anchor kinematics at the known physical landmark pose
  checkAborted(signal);
  await rig.holdAll(true);
  await rig.syncPose(knownPos, knownRot, { markHomed: true });

  // Step 2 (optional): Tension all 8 cables in place at this exact landmark pose
  let tensionResult = null;
  if (a.tensionFirst) {
    checkAborted(signal);
    tensionResult = await runTensionTheCables({
      xMm: knownPos[0],
      yMm: knownPos[1],
      zMm: knownPos[2],
      rollDeg: knownRot[0],
      pitchDeg: knownRot[1],
      yawDeg: knownRot[2],
      autoAlign: false,
    }, signal);
    await rig.syncPose(knownPos, knownRot, { markHomed: true });
  }

  // Step 2B: Active Z-axis twist (yaw) alignment so beams are perpendicular/horizontal in the downward camera
  const alignYaw = a.alignYaw !== false;
  const yawToleranceDeg = clamp(Number(a.yawToleranceDeg) || 0.8, 0.3, 5.0);
  const maxYawIters = clamp(Math.round(Number(a.maxYawIters) || 6), 1, 12);
  let yawAlignment = null;
  let alignedJpeg = null;
  if (alignYaw) {
    checkAborted(signal);
    const ya = await alignYawToBeams(knownPos, knownRot, { yawToleranceDeg, maxYawIters, signal });
    const { lastJpeg, ...cleanYa } = ya;
    yawAlignment = cleanYa;
    alignedJpeg = lastJpeg || null;
    if (ya.aligned) {
      knownRot[2] = 0;
    }
    await rig.syncPose(knownPos, knownRot, { markHomed: true });
  }

  // Step 3 (optional): Save updated marker/offset config for future sessions
  let markerSaved = false;
  if (a.saveMarker) {
    const updatedOffset = directPoseSupplied
      ? [round2(knownPos[0] - markerPosMm[0]), round2(knownPos[1] - markerPosMm[1]), round2(knownPos[2] - markerPosMm[2])]
      : offsetMm;
    saveHomingMarker({
      ...saved,
      frameReference: frameRef,
      fromBackCm: a.fromBackCm != null ? Number(a.fromBackCm) : round2((halfBoxMm - markerPosMm[1]) / 10),
      markerPosMm,
      cradleOffsetFromMarkerMm: updatedOffset,
      updatedAt: new Date().toISOString(),
    });
    markerSaved = true;
  }

  // Step 4: Capture fresh downward camera frame so Gemini can visually verify the marker & straightened beams
  let jpegBase64 = alignedJpeg && alignedJpeg.length > 200 ? alignedJpeg.toString('base64') : null;
  if (!jpegBase64 && phone && phone.camOnline) {
    try {
      const jpeg = await fetchHubFrame(2500);
      if (jpeg && jpeg.length > 200) jpegBase64 = jpeg.toString('base64');
    } catch {}
  }

  // Step 5 (optional): Smoothly maneuver to center home now that true location is known
  let movedToCenter = null;
  if (a.moveToCenterAfter) {
    checkAborted(signal);
    movedToCenter = await rig.moveTo(rig.homePos.slice(), [0, 0, 0], { speedMmS: 30, signal });
  }

  return {
    homed: true,
    reanchored: true,
    poseSource: directPoseSupplied ? 'explicit_xyz' : 'marker_plus_offset',
    orientationSource: (a.rollDeg != null || a.pitchDeg != null) ? 'explicit_angles' : (truth.imuOnline ? 'phone_imu' : (truth.simSynthesized ? 'sim_imu' : 'zero_default')),
    marker: {
      name: saved.name || 'circled_cross_beam3',
      frameReference: frameRef,
      markerPosMm,
      cradleOffsetFromMarkerMm: directPoseSupplied
        ? [round2(knownPos[0] - markerPosMm[0]), round2(knownPos[1] - markerPosMm[1]), round2(knownPos[2] - markerPosMm[2])]
        : offsetMm,
      saved: markerSaved,
    },
    anchoredPoseMm: knownPos,
    anchoredRotDeg: knownRot,
    tensionResult: tensionResult ? {
      verified: tensionResult.verified,
      allTaut: tensionResult.allTaut,
      totalPulledMm: tensionResult.totalPulledMm,
      preloadApplied: tensionResult.preloadApplied,
      phase: tensionResult.phase,
    } : null,
    yawAlignment,
    movedToCenter,
    currentPoseMm: rig.status().poseMm,
    currentRotDeg: rig.status().rotDeg,
    cameraFrameCaptured: Boolean(jpegBase64),
    _jpegBase64: jpegBase64,
  };
}

async function executeTool(name, a = {}) {
  switch (name) {
    case 'get_status': {
      const camMode = a.withCamera === false ? 'none' : (a.camera || 'auto');
      const phone = camMode === 'none' ? null : summarizePhone(await phoneSnapshot(true));
      const { jpegBase64, source } = camMode === 'none'
        ? { jpegBase64: null, source: 'none' }
        : await captureGeminiViewFrame(camMode, phone);
      const st = await rig.freshStatus().catch(() => rig.status());
      const kin = buildKinematicSummary(st);
      return {
        mode: rig.sim ? 'SIM' : 'LIVE',
        armed,
        kinematics: {
          source: kin.source,
          calibrated: kin.calibrated,
          poseMm: kin.poseMm,
          rotDeg: kin.rotDeg,
          inlierCount: kin.inlierCount,
          inlierRmsMm: kin.inlierRmsMm,
        },
        cables: kin.cables,
        motors: (st.motors || []).map((m) => ({
          id: m.id,
          board: m.board,
          port: m.port,
          ch: m.ch,
          pulley: m.pulley,
          uart: m.uart,
          mres: m.mres,
          held: m.held,
          lastHz: m.lastHz,
        })),
        camera: {
          role: 'optional_visual_guidance_only',
          phone: { online: Boolean(phone && phone.camOnline), fps: (phone && phone.camFps) || 0 },
          tablet: { online: Boolean(phone && phone.cam2Online), fps: (phone && phone.cam2Fps) || 0 },
          frameInjected: Boolean(jpegBase64),
          source,
        },
        _jpegBase64: jpegBase64,
      };
    }
    case 'reel_cables': {
      needArmed();
      const feedMmS = clamp(Number(a.feedMmS) || REEL_FEED_MM_S, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
      const beforeKin = buildKinematicSummary(rig.status());
      const rawMoves = Array.isArray(a.moves) ? a.moves : [];
      if (rawMoves.length) {
        const cleaned = [];
        for (const mv of rawMoves) {
          const motorId = resolveMotorByCornerOrId(mv && mv.motorId, mv && mv.corner);
          const amountMm = Number(mv && mv.amountMm) || 0;
          if (!Number.isFinite(amountMm)) throw new Error('amountMm must be finite');
          if (!motorId) {
            throw new Error(`Each move in reel_cables needs corner or motorId (got ${JSON.stringify(mv)})`);
          }
          if (amountMm !== 0) cleaned.push({ motorId, mmSigned: amountMm });
        }
        if (!cleaned.length) throw new Error('reel_cables needs at least one non-zero amountMm');
        const op = startOp('reel_cables', (signal) => rig.reelCables({ moves: cleaned, feedMmS }, { signal }));
        const fb = await waitForOpWithFeedback(op, beforeKin, { moves: cleaned, feedMmS });
        const { jpegBase64, source } = await captureGeminiViewFrame('auto');
        return { ...fb, cameraSource: source, frameInjected: Boolean(jpegBase64), _jpegBase64: jpegBase64 };
      }
      const allMm = Number(a.allMm);
      if (Number.isFinite(allMm) && allMm !== 0) {
        const op = startOp('reel_all', (signal) => rig.tighten({ motorId: null, amountMm: allMm, feedMmS }, { signal }));
        const fb = await waitForOpWithFeedback(op, beforeKin, { motorId: 'all', allMm, feedMmS });
        const { jpegBase64, source } = await captureGeminiViewFrame('auto');
        return { ...fb, cameraSource: source, frameInjected: Boolean(jpegBase64), _jpegBase64: jpegBase64 };
      }
      throw new Error('reel_cables requires either a non-empty moves array or a non-zero allMm');
    }
    case 'stop_all': {
      const cancelled = cancelOp();
      if (a.hold === false) {
        const frozen = rig.freeze(true);
        return { cancelledRunning: cancelled, held: false, ...frozen };
      }
      const frozen = rig.freeze(false);
      if (a.hold === true && armed) {
        await rig.holdAll(true);
      }
      return { cancelledRunning: cancelled, held: true, ...frozen };
    }
    case 'correct_imu_angle_mismatch': {
      return await correctFromImuAngleMismatch({
        apply: a.apply !== false,
        moveToOriginalAngle: Boolean(a.moveToOriginalAngle),
        minCableErrMm: a.minCableErrMm != null ? Number(a.minCableErrMm) : 1.0,
      });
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

// --------------------------------------------------- Model discovery (OpenAI Realtime + Gemini Live)
let modelsCache = { at: 0, liveModels: [], resolved: null };

async function listGeminiLiveModels(force = false) {
  if (!force && modelsCache.liveModels.length && Date.now() - modelsCache.at < 60000) {
    return modelsCache;
  }
  const discovered = [];
  const errors = [];

  const oaKey = getOpenAiApiKey();
  if (oaKey) {
    try {
      const res = await fetch(OPENAI_MODELS_ENDPOINT, {
        headers: { Authorization: `Bearer ${oaKey}` },
        signal: AbortSignal.timeout(8000),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json && Array.isArray(json.data)) {
        for (const m of json.data) {
          const id = String(m.id || '');
          if (/^gpt-realtime/i.test(id) && !/translate|whisper|transcribe/i.test(id)) {
            discovered.push(id);
          }
        }
      } else {
        errors.push(`OpenAI: ${(json && json.error && json.error.message) || `HTTP ${res.status}`}`);
      }
    } catch (e) {
      errors.push(`OpenAI: ${e.message}`);
    }
  }

  const gKey = getGeminiApiKey();
  if (gKey) {
    try {
      const res = await fetch(`${GEMINI_MODELS_ENDPOINT}?key=${encodeURIComponent(gKey)}&pageSize=100`, {
        signal: AbortSignal.timeout(8000),
      });
      const json = await res.json().catch(() => null);
      if (res.ok && json && Array.isArray(json.models)) {
        for (const m of json.models) {
          if (Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('bidiGenerateContent')) {
            const id = String(m.name || '').replace(/^models\//, '');
            if (id) discovered.push(id);
          }
        }
      } else {
        errors.push(`Gemini: ${(json && json.error && json.error.message) || `HTTP ${res.status}`}`);
      }
    } catch (e) {
      errors.push(`Gemini: ${e.message}`);
    }
  }

  const liveModels = [...new Set(discovered)];
  let resolved = null;
  for (const pref of PREFERRED_LIVE_MODELS) {
    if (liveModels.includes(pref)) { resolved = pref; break; }
  }
  if (!resolved && liveModels.length) resolved = liveModels[0];
  modelsCache = { at: Date.now(), liveModels, resolved, error: liveModels.length ? null : (errors.join('; ') || 'No API keys set') };
  return modelsCache;
}

async function resolveModelName(requested) {
  const req = String(requested || '').trim().replace(/^models\//, '');
  if (req && req.toLowerCase() !== 'auto') return req;
  if (DEFAULT_MODEL_ENV && DEFAULT_MODEL_ENV.toLowerCase() !== 'auto') {
    return DEFAULT_MODEL_ENV.replace(/^models\//, '');
  }
  const disc = await listGeminiLiveModels();
  return disc.resolved || (getOpenAiApiKey() ? 'gpt-realtime-2.1-mini' : 'gemini-4-live');
}

// --------------------------------------------------- Live WS Bridge (OpenAI Realtime + Gemini Live)
const liveState = {
  provider: 'openai-realtime',
  connected: false,
  model: null,
  voice: DEFAULT_VOICE,
  thinkingLevel: DEFAULT_THINKING_LEVEL,
  activeTool: null,
  lastToolAt: null,
  toolCount: 0,
  cost: createEmptyCostState(null),
};

let activeSession = null; // { clientWs, geminiWs, setupDone, model, cancelledIds, transcriptBuf, transcriptAt }

function closeActiveSession(reason = 'replaced') {
  if (!activeSession) return;
  const s = activeSession;
  s.manualClose = true;
  activeSession = null;
  if (s.videoTimer) { clearInterval(s.videoTimer); s.videoTimer = null; }
  if (s.reconnectTimer) { clearTimeout(s.reconnectTimer); s.reconnectTimer = null; }
  if (s.autoContinueTimer) { clearTimeout(s.autoContinueTimer); s.autoContinueTimer = null; }
  liveState.connected = false;
  liveState.activeTool = null;
  try { if (s.geminiWs && s.geminiWs.readyState <= 1) s.geminiWs.close(1000, reason); } catch {}
}

function startSessionVideoLoop(session) {
  if (session.videoTimer) clearInterval(session.videoTimer);
  let inFlight = false;
  session.videoTimer = setInterval(async () => {
    if (inFlight || activeSession !== session || !session.setupDone || session.inToolCall || session.geminiWs.readyState !== 1) return;
    inFlight = true;
    try {
      const { jpegBase64 } = await captureGeminiViewFrame('auto');
      if (jpegBase64 && activeSession === session && session.geminiWs.readyState === 1) {
        session.geminiWs.send(JSON.stringify({
          realtimeInput: {
            video: { mimeType: 'image/jpeg', data: jpegBase64 },
          },
        }));
      }
    } catch {}
    finally { inFlight = false; }
  }, 1100);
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
    const isResume = Boolean(opts.isResume);
    const resumeHandle = opts.resumeHandle || null;
    const resumptions = Number(opts.resumptions || 0);
    const consecutiveErrors = Number(opts.consecutiveErrors || 0);
    const useCompression = opts.useCompression !== false;
    const useResumption = opts.useResumption !== false;
    const initialSnap = await executeTool('get_status', { withCamera: false });

    const url = `${GEMINI_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
    console.log(`[gemini] ${isResume ? `resuming (#${resumptions})` : 'connecting'} model=${model} voice=${voice} thinking=${thinkingLevel} compression=${useCompression} resumption=${useResumption}${resumeHandle ? ' (with handle)' : ''}`);

    const geminiWs = new WebSocket(url);
    const session = {
      clientWs,
      geminiWs,
      setupDone: false,
      manualClose: false,
      inToolCall: false,
      pendingGoAway: false,
      model,
      voice,
      thinkingLevel,
      resumeHandle,
      resumable: false,
      resumptions,
      consecutiveErrors,
      useCompression,
      useResumption,
      reconnectTimer: null,
      videoTimer: null,
      autoContinueTimer: null,
      autoLoopActive: Boolean(opts.autoLoopActive),
      turnHadMotion: false,
      turnToolCount: 0,
      turnOutText: '',
      autoContinueCount: Number(opts.autoContinueCount || 0),
      cancelledIds: new Set(),
      transcriptBuf: '',
      transcriptAt: 0,
    };
    activeSession = session;
    liveState.model = model;
    liveState.voice = voice;
    liveState.thinkingLevel = thinkingLevel;
    if (!isResume) liveState.cost = createEmptyCostState(model);

    function cancelAutoContinue() {
      if (session.autoContinueTimer) {
        clearTimeout(session.autoContinueTimer);
        session.autoContinueTimer = null;
      }
    }

    function scheduleAutoContinue(reasonText = 'turn_complete', delayMs = 850) {
      if (activeSession !== session || session.manualClose || !session.setupDone) return;
      if (!session.autoLoopActive || session.inToolCall || session.geminiWs.readyState !== 1) return;
      if (!rig.sim && !armed) {
        session.autoLoopActive = false;
        return;
      }
      cancelAutoContinue();
      session.autoContinueTimer = setTimeout(async () => {
        session.autoContinueTimer = null;
        if (activeSession !== session || session.manualClose || !session.setupDone) return;
        if (!session.autoLoopActive || session.inToolCall || session.geminiWs.readyState !== 1) return;
        if (!rig.sim && !armed) {
          session.autoLoopActive = false;
          return;
        }
        try {
          const kin = buildKinematicSummary(rig.status());
          const { jpegBase64, source } = await captureGeminiViewFrame('auto');
          if (activeSession !== session || session.manualClose || session.inToolCall || session.geminiWs.readyState !== 1) return;
          if (jpegBase64) {
            session.geminiWs.send(JSON.stringify({
              realtimeInput: {
                video: { mimeType: 'image/jpeg', data: jpegBase64 },
              },
            }));
          }
          session.autoContinueCount += 1;
          const kinTxt = `pos=[${kin.poseMm.join(', ')}]mm rot=[R=${kin.rotDeg[0]}°, P=${kin.rotDeg[1]}°, Y=${kin.rotDeg[2]}°]`;
          const prompt = `[AUTO-CONTINUE #${session.autoContinueCount} (${reasonText})] Previous move completed. Kinematic 6-DOF pose: ${kinTxt}. Guidance camera: ${source}. Do NOT ask for permission or narrate progress — IMMEDIATELY call reel_cables for the next adjustment if the goal is not yet reached, OR call get_status({ camera: "none", goalComplete: true }) and report concisely if the goal is now fully finished.`;
          console.log(`[gemini] auto-continue #${session.autoContinueCount} (${reasonText}, ${kinTxt})`);
          session.geminiWs.send(JSON.stringify({
            clientContent: {
              turns: [{ role: 'user', parts: [{ text: prompt }] }],
              turnComplete: true,
            },
          }));
        } catch (e) {
          console.error('[gemini] auto-continue error:', e.message);
        }
      }, delayMs);
    }

    function triggerSeamlessResume(reasonText, delayMs = 250) {
      if (activeSession !== session || session.manualClose || clientWs.readyState !== 1) return;
      if (session.reconnectTimer) return;
      cancelAutoContinue();
      const savedHandle = session.resumeHandle;
      const savedAutoLoop = session.autoLoopActive;
      const savedAutoCount = session.autoContinueCount;
      const nextResumptions = session.resumptions + 1;
      const nextErrs = session.setupDone ? 0 : session.consecutiveErrors + 1;
      console.log(`[gemini] scheduling seamless resume in ${delayMs}ms (${reasonText})`);
      clientWs.sendJson({ type: 'reconnecting', reason: reasonText, resumptions: nextResumptions });
      session.reconnectTimer = setTimeout(() => {
        if (activeSession !== session || session.manualClose || clientWs.readyState !== 1) return;
        startGemini({
          model,
          voice,
          thinkingLevel,
          isResume: true,
          resumeHandle: savedHandle,
          resumptions: nextResumptions,
          consecutiveErrors: nextErrs,
          useCompression: session.useCompression,
          useResumption: session.useResumption,
          autoLoopActive: savedAutoLoop,
          autoContinueCount: savedAutoCount,
        }).catch((e) => {
          console.error('[gemini] seamless resume failed:', e.message);
          clientWs.sendJson({ type: 'closed', code: 1011, reason: `Resume failed: ${e.message}` });
        });
      }, delayMs);
    }

    geminiWs.addEventListener('open', () => {
      if (activeSession !== session) return;
      const textOnly = isTextOnlyLiveModel(model);
      const generationConfig = textOnly
        ? { responseModalities: ['TEXT'] }
        : {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: voice },
              },
            },
          };
      if (!textOnly && thinkingLevel !== 'OFF') {
        generationConfig.thinkingConfig = { thinkingLevel };
      }
      const setupObj = {
        model: `models/${model}`,
        generationConfig,
        systemInstruction: {
          parts: [{ text: buildSystemInstruction(initialSnap) }],
        },
        tools: [{ functionDeclarations: GEMINI_FUNCTION_DECLARATIONS }],
      };
      if (!textOnly) {
        setupObj.inputAudioTranscription = {};
        setupObj.outputAudioTranscription = {};
      }
      if (session.useCompression) {
        setupObj.contextWindowCompression = { slidingWindow: {} };
      }
      if (session.useResumption) {
        setupObj.sessionResumption = session.resumeHandle ? { handle: session.resumeHandle } : {};
      }
      geminiWs.send(JSON.stringify({ setup: setupObj }));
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

      if (msg.sessionResumptionUpdate) {
        const upd = msg.sessionResumptionUpdate;
        if (upd.newHandle) session.resumeHandle = String(upd.newHandle);
        if (typeof upd.resumable === 'boolean') session.resumable = upd.resumable;
        return;
      }

      if (msg.goAway) {
        const tl = msg.goAway.timeLeft || 'soon';
        console.log(`[gemini] goAway received (timeLeft=${tl}, inToolCall=${session.inToolCall})`);
        session.pendingGoAway = true;
        if (!session.inToolCall) {
          triggerSeamlessResume(`Rotating live connection (timeLeft=${tl})`, 300);
        }
        return;
      }

      if (msg.setupComplete) {
        session.setupDone = true;
        session.consecutiveErrors = 0;
        liveState.connected = true;
        startSessionVideoLoop(session);
        console.log(`[gemini] ${isResume ? `resumed (#${resumptions})` : 'setupComplete'} (${model}, thinking=${thinkingLevel})`);
        clientWs.sendJson({
          type: isResume ? 'resumed' : 'setup_complete',
          model,
          voice,
          thinkingLevel,
          tools: GEMINI_FUNCTION_DECLARATIONS.length,
          resumptions,
        });
        if (isResume && session.autoLoopActive) {
          scheduleAutoContinue('resumed_session', 700);
        }
        return;
      }

      if (msg.toolCallCancellation && Array.isArray(msg.toolCallCancellation.ids)) {
        for (const id of msg.toolCallCancellation.ids) session.cancelledIds.add(id);
        console.log('[gemini] toolCallCancellation:', msg.toolCallCancellation.ids.join(','));
        session.autoLoopActive = false;
        session.turnHadMotion = false;
        cancelAutoContinue();
        cancelOp();
        clientWs.sendJson({ type: 'tool_cancelled', ids: msg.toolCallCancellation.ids });
        return;
      }

      if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
        const calls = msg.toolCall.functionCalls;
        const responses = [];
        cancelAutoContinue();
        session.inToolCall = true;
        try {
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

            // Track autonomous continuation loop state
            session.turnToolCount += 1;
            if (name === 'stop_all' || (output && output.state === 'error')) {
              session.autoLoopActive = false;
              session.turnHadMotion = false;
            } else if (name === 'reel_cables') {
              if (pargs && pargs.goalComplete === true) {
                session.autoLoopActive = false;
                session.turnHadMotion = false;
              } else {
                session.autoLoopActive = true;
                session.turnHadMotion = true;
              }
            } else if (name === 'get_status' && pargs && pargs.goalComplete === true) {
              session.autoLoopActive = false;
              session.turnHadMotion = false;
            }

            if (session.cancelledIds.has(callId) || activeSession !== session || geminiWs.readyState !== 1) {
              continue;
            }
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
        } finally {
          session.inToolCall = false;
        }
        if (session.pendingGoAway && activeSession === session && !session.manualClose) {
          triggerSeamlessResume('Rotating live connection after tool completion', 400);
        }
        return;
      }

      // Top-level or nested transcriptions
      const inTx = msg.inputTranscription || (msg.serverContent && msg.serverContent.inputTranscription);
      if (inTx && inTx.text) {
        cancelAutoContinue();
        handleVoiceStopGuardrail(session, inTx.text);
        if (/\b(stop|halt|freeze|seis|pysäyt|lopeta)\b/i.test(inTx.text)) {
          session.autoLoopActive = false;
          session.turnHadMotion = false;
        }
        clientWs.sendJson({ type: 'transcript', role: 'user', text: inTx.text });
      }
      const outTx = msg.outputTranscription || (msg.serverContent && msg.serverContent.outputTranscription);
      if (outTx && outTx.text) {
        session.turnOutText = (session.turnOutText + ' ' + outTx.text).slice(-400);
        clientWs.sendJson({ type: 'transcript', role: 'assistant', text: outTx.text });
      }

      if (msg.usageMetadata) {
        accumulateGeminiUsage(liveState.cost, msg.usageMetadata, model);
        clientWs.sendJson({ type: 'cost_update', cost: liveState.cost });
      }

      if (msg.serverContent) {
        const sc = msg.serverContent;
        if (sc.interrupted) {
          cancelAutoContinue();
          session.turnOutText = '';
          session.turnToolCount = 0;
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
          const saidContinuing = session.turnToolCount > 0 &&
            /\b(proceed|continu|adjust|moving|tighten|loosen|next step|working on|re-?check|going to)\b/i.test(session.turnOutText) &&
            !/\b(all done|completely finished|goal complete|stopped)\b/i.test(session.turnOutText);
          if ((session.autoLoopActive && session.turnHadMotion) || saidContinuing) {
            session.autoLoopActive = true;
            session.turnHadMotion = false;
            session.turnToolCount = 0;
            session.turnOutText = '';
            scheduleAutoContinue('turn_complete', 900);
          } else {
            // Model finished a turn without moving motors -> goal is complete, stop looping
            session.autoLoopActive = false;
            session.turnHadMotion = false;
            session.turnToolCount = 0;
            session.turnOutText = '';
          }
        }
      }
    });

    geminiWs.addEventListener('error', (err) => {
      const m = (err && err.message) || 'Gemini WebSocket error';
      console.error('[gemini] error:', m);
      if (activeSession === session && !session.setupDone && session.consecutiveErrors >= 2) {
        clientWs.sendJson({ type: 'error', message: m });
      }
    });

    geminiWs.addEventListener('close', (ev) => {
      const reasonStr = String(ev.reason || '');
      console.log(`[gemini] closed code=${ev.code} reason=${reasonStr}`);
      if (activeSession !== session) return;
      cancelAutoContinue();
      if (session.videoTimer) { clearInterval(session.videoTimer); session.videoTimer = null; }
      liveState.connected = false;
      liveState.activeTool = null;

      if (session.manualClose || clientWs.readyState !== 1) {
        activeSession = null;
        return;
      }

      // If model rejected compression or resumption on setup, retry gracefully without the unsupported option
      if (!session.setupDone && (ev.code === 1007 || ev.code === 1008)) {
        if (/contextWindowCompression|slidingWindow/i.test(reasonStr) && session.useCompression) {
          session.useCompression = false;
          triggerSeamlessResume('Retrying without contextWindowCompression', 200);
          return;
        }
        if (/sessionResumption|handle/i.test(reasonStr) && session.useResumption) {
          session.resumeHandle = null;
          session.useResumption = false;
          triggerSeamlessResume('Retrying without sessionResumption', 200);
          return;
        }
      }

      // Auto-resume on normal server rotation / transient disconnects so long runs never stop
      const isFatalPolicy = (ev.code === 1008 || ev.code === 1007 || ev.code === 1003) && !session.setupDone;
      if (!isFatalPolicy && session.consecutiveErrors < 5) {
        const delayMs = session.setupDone ? 350 : 1200 * (session.consecutiveErrors + 1);
        triggerSeamlessResume(`Connection rotated (code ${ev.code}) — auto-resuming`, delayMs);
        return;
      }

      activeSession = null;
      clientWs.sendJson({
        type: 'closed',
        code: ev.code,
        reason: reasonStr || (ev.code === 1008 ? 'Model or policy rejected — check GEMINI_API_KEY and model selection.' : 'Session closed'),
      });
    });
  }

  async function startOpenAiRealtime(opts = {}) {
    const apiKey = getOpenAiApiKey();
    if (!apiKey) {
      clientWs.sendJson({
        type: 'error',
        message: 'OPENAI_API_KEY is missing. Put OPENAI_API_KEY=... in motor_cli/live_agent/.env and click ARM again.',
      });
      return;
    }

    closeActiveSession('restarting');
    const model = await resolveModelName(opts.model);
    const voice = normalizeOpenAiVoice(opts.voice || liveState.voice || 'alloy');
    const thinkingLevel = normalizeThinkingLevel(opts.thinkingLevel, liveState.thinkingLevel || DEFAULT_THINKING_LEVEL);
    const openAiEffortMap = { OFF: 'none', MINIMAL: 'minimal', LOW: 'low', MEDIUM: 'medium', HIGH: 'high' };
    const reasoningEffort = openAiEffortMap[thinkingLevel] || 'low';
    const isResume = Boolean(opts.isResume);
    const resumptions = Number(opts.resumptions || 0);
    const consecutiveErrors = Number(opts.consecutiveErrors || 0);
    const initialSnap = await executeTool('get_status', { withCamera: false });

    const wsUrl = `${OPENAI_REALTIME_WS_ENDPOINT}?model=${encodeURIComponent(model)}`;
    console.log(`[openai-rt] ${isResume ? `resuming (#${resumptions})` : 'connecting'} model=${model} voice=${voice} thinking=${thinkingLevel} (effort=${reasoningEffort})`);

    const openaiWs = new WebSocket(wsUrl, ['realtime', `openai-insecure-api-key.${apiKey}`]);
    const session = {
      provider: 'openai-realtime',
      clientWs,
      geminiWs: openaiWs, // alias so closeActiveSession cleanly closes it
      openaiWs,
      setupDone: false,
      manualClose: false,
      inToolCall: false,
      responseActive: false,
      needsResponseCreate: false,
      model,
      voice,
      thinkingLevel,
      reasoningEffort,
      resumptions,
      consecutiveErrors,
      reconnectTimer: null,
      videoTimer: null,
      autoContinueTimer: null,
      autoLoopActive: Boolean(opts.autoLoopActive),
      turnHadMotion: false,
      turnToolCount: 0,
      turnOutText: '',
      autoContinueCount: Number(opts.autoContinueCount || 0),
      pendingToolCalls: [],
      imageItemIds: [],
      imgSeq: 0,
      cancelledIds: new Set(),
      transcriptBuf: '',
      transcriptAt: 0,
      injectImage: null,
    };
    activeSession = session;
    liveState.provider = 'openai-realtime';
    liveState.model = model;
    liveState.voice = voice;
    liveState.thinkingLevel = thinkingLevel;
    if (!isResume) liveState.cost = createEmptyCostState(model);

    function cancelAutoContinue() {
      if (session.autoContinueTimer) {
        clearTimeout(session.autoContinueTimer);
        session.autoContinueTimer = null;
      }
    }

    function sendOa(payload) {
      if (activeSession !== session || session.manualClose || openaiWs.readyState !== 1) return false;
      openaiWs.send(JSON.stringify(payload));
      return true;
    }

    function injectImage(jpegBase64, captionText = null) {
      if (!jpegBase64 || activeSession !== session || openaiWs.readyState !== 1) return;
      const itemId = `cam_${Date.now().toString(36)}_${++session.imgSeq}`;
      const content = [];
      if (captionText) content.push({ type: 'input_text', text: captionText });
      content.push({ type: 'input_image', image_url: `data:image/jpeg;base64,${jpegBase64}` });
      sendOa({
        type: 'conversation.item.create',
        item: { id: itemId, type: 'message', role: 'user', content },
      });
      session.imageItemIds.push(itemId);
      while (session.imageItemIds.length > 2) {
        const oldId = session.imageItemIds.shift();
        sendOa({ type: 'conversation.item.delete', item_id: oldId });
      }
    }
    session.injectImage = injectImage;

    function startOpenAiVideoLoop() {
      if (session.videoTimer) clearInterval(session.videoTimer);
      let inFlight = false;
      session.videoTimer = setInterval(async () => {
        if (inFlight || activeSession !== session || !session.setupDone || session.inToolCall || session.responseActive || openaiWs.readyState !== 1) return;
        inFlight = true;
        try {
          const { jpegBase64 } = await captureGeminiViewFrame('auto');
          if (jpegBase64 && activeSession === session && !session.inToolCall && !session.responseActive && openaiWs.readyState === 1) {
            injectImage(jpegBase64);
          }
        } catch {}
        finally { inFlight = false; }
      }, 4500);
    }

    function scheduleAutoContinue(reasonText = 'response_done', delayMs = 900) {
      if (activeSession !== session || session.manualClose || !session.setupDone) return;
      if (!session.autoLoopActive || session.inToolCall || session.responseActive || openaiWs.readyState !== 1) return;
      if (!rig.sim && !armed) {
        session.autoLoopActive = false;
        return;
      }
      cancelAutoContinue();
      session.autoContinueTimer = setTimeout(async () => {
        session.autoContinueTimer = null;
        if (activeSession !== session || session.manualClose || !session.setupDone) return;
        if (!session.autoLoopActive || session.inToolCall || session.responseActive || openaiWs.readyState !== 1) return;
        if (!rig.sim && !armed) {
          session.autoLoopActive = false;
          return;
        }
        try {
          const kin = buildKinematicSummary(rig.status());
          const { jpegBase64, source } = await captureGeminiViewFrame('auto');
          if (activeSession !== session || session.manualClose || session.inToolCall || session.responseActive || openaiWs.readyState !== 1) return;
          session.autoContinueCount += 1;
          const kinTxt = `pos=[${kin.poseMm.join(', ')}]mm rot=[R=${kin.rotDeg[0]}°, P=${kin.rotDeg[1]}°, Y=${kin.rotDeg[2]}°]`;
          const prompt = `[AUTO-CONTINUE #${session.autoContinueCount} (${reasonText})] Previous move completed. Kinematic 6-DOF pose: ${kinTxt}. Guidance camera: ${source}. Do NOT ask for permission or narrate progress — IMMEDIATELY call reel_cables for the next adjustment if the goal is not yet reached, OR call get_status({ camera: "none", goalComplete: true }) and report concisely if the goal is fully finished.`;
          console.log(`[openai-rt] auto-continue #${session.autoContinueCount} (${reasonText}, ${kinTxt})`);
          if (jpegBase64) {
            injectImage(jpegBase64, prompt);
          } else {
            sendOa({
              type: 'conversation.item.create',
              item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt }] },
            });
          }
          sendOa({ type: 'response.create' });
        } catch (e) {
          console.error('[openai-rt] auto-continue error:', e.message);
        }
      }, delayMs);
    }

    async function drainToolQueue() {
      if (session.inToolCall || activeSession !== session) return;
      if (!session.pendingToolCalls.length) return;
      session.inToolCall = true;
      cancelAutoContinue();
      try {
        while (session.pendingToolCalls.length && activeSession === session && !session.manualClose && openaiWs.readyState === 1) {
          const tc = session.pendingToolCalls.shift();
          let pargs = {};
          try { pargs = tc.argsJson ? JSON.parse(tc.argsJson) : {}; } catch {}

          liveState.activeTool = tc.name;
          liveState.lastToolAt = new Date().toISOString();
          liveState.toolCount += 1;
          console.log(`[tool:openai] ${tc.name} ${JSON.stringify(pargs).slice(0, 220)}`);
          clientWs.sendJson({ type: 'tool_start', id: tc.callId, name: tc.name, args: pargs });

          const t0 = Date.now();
          const { output, jpegBase64 } = await callTool(tc.name, pargs);
          const ms = Date.now() - t0;
          console.log(`[tool:openai] ${tc.name} finished in ${ms} ms`);

          if (liveState.activeTool === tc.name) liveState.activeTool = null;
          clientWs.sendJson({ type: 'tool_done', id: tc.callId, name: tc.name, ms, output });

          session.turnToolCount += 1;
          if (tc.name === 'stop_all' || (output && output.state === 'error')) {
            session.autoLoopActive = false;
            session.turnHadMotion = false;
          } else if (tc.name === 'reel_cables') {
            if (pargs && pargs.goalComplete === true) {
              session.autoLoopActive = false;
              session.turnHadMotion = false;
            } else {
              session.autoLoopActive = true;
              session.turnHadMotion = true;
            }
          } else if (tc.name === 'get_status' && pargs && pargs.goalComplete === true) {
            session.autoLoopActive = false;
            session.turnHadMotion = false;
          }

          if (activeSession !== session || session.manualClose || openaiWs.readyState !== 1) break;
          sendOa({
            type: 'conversation.item.create',
            item: {
              type: 'function_call_output',
              call_id: tc.callId,
              output: JSON.stringify(output),
            },
          });
          if (jpegBase64) {
            injectImage(jpegBase64, `Fresh post-${tc.name} camera view (LEFT=phone downward, RIGHT=tablet external).`);
          }
          session.needsResponseCreate = true;
        }
      } finally {
        session.inToolCall = false;
      }
      if (session.needsResponseCreate && !session.responseActive && activeSession === session && !session.manualClose && openaiWs.readyState === 1) {
        session.needsResponseCreate = false;
        sendOa({ type: 'response.create' });
      }
    }

    openaiWs.addEventListener('message', async (ev) => {
      if (activeSession !== session) return;
      let rawText;
      if (typeof ev.data === 'string') rawText = ev.data;
      else if (ev.data instanceof ArrayBuffer) rawText = Buffer.from(ev.data).toString('utf8');
      else if (typeof ev.data?.text === 'function') rawText = await ev.data.text();
      else rawText = String(ev.data);

      let msg;
      try { msg = JSON.parse(rawText); } catch { return; }

      switch (msg.type) {
        case 'session.created': {
          sendOa({
            type: 'session.update',
            session: {
              type: 'realtime',
              instructions: buildSystemInstruction(initialSnap),
              output_modalities: ['audio'],
              reasoning: { effort: session.reasoningEffort },
              audio: {
                input: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  transcription: { model: 'gpt-4o-mini-transcribe' },
                  turn_detection: { type: 'server_vad', create_response: true, interrupt_response: true },
                },
                output: {
                  format: { type: 'audio/pcm', rate: 24000 },
                  voice,
                },
              },
              tools: getOpenAiTools(),
              tool_choice: 'auto',
            },
          });
          break;
        }
        case 'session.updated': {
          if (!session.setupDone) {
            session.setupDone = true;
            session.consecutiveErrors = 0;
            liveState.connected = true;
            console.log(`[openai-rt] ${isResume ? `resumed (#${resumptions})` : 'setupComplete'} (${model}, voice=${voice})`);
            captureGeminiViewFrame('auto').then(({ jpegBase64 }) => {
              if (jpegBase64 && activeSession === session) {
                injectImage(jpegBase64, 'Initial dual-camera view at session start (LEFT=phone downward, RIGHT=tablet external).');
              }
            }).catch(() => {});
            startOpenAiVideoLoop();
            clientWs.sendJson({
              type: isResume ? 'resumed' : 'setup_complete',
              provider: 'openai-realtime',
              model,
              voice,
              thinkingLevel: session.thinkingLevel,
              inputSampleRate: 24000,
              tools: GEMINI_FUNCTION_DECLARATIONS.length,
              resumptions,
            });
            if (isResume && session.autoLoopActive) {
              scheduleAutoContinue('resumed_session', 700);
            }
          }
          break;
        }
        case 'input_audio_buffer.speech_started': {
          cancelAutoContinue();
          session.turnOutText = '';
          session.turnToolCount = 0;
          clientWs.sendJson({ type: 'interrupted' });
          break;
        }
        case 'conversation.item.input_audio_transcription.completed': {
          const text = String(msg.transcript || '').trim();
          if (text) {
            cancelAutoContinue();
            handleVoiceStopGuardrail(session, text);
            if (/\b(stop|halt|freeze|seis|pysäyt|lopeta)\b/i.test(text)) {
              session.autoLoopActive = false;
              session.turnHadMotion = false;
            }
            clientWs.sendJson({ type: 'transcript', role: 'user', text });
          }
          break;
        }
        case 'response.created': {
          session.responseActive = true;
          break;
        }
        case 'response.output_audio.delta': {
          if (msg.delta) {
            const pcm = Buffer.from(msg.delta, 'base64');
            clientWs.sendBinary(pcm);
          }
          break;
        }
        case 'response.output_audio_transcript.delta': {
          if (msg.delta) {
            session.turnOutText = (session.turnOutText + msg.delta).slice(-400);
          }
          break;
        }
        case 'response.output_audio_transcript.done': {
          const text = String(msg.transcript || '').trim();
          if (text) {
            session.turnOutText = text.slice(-400);
            clientWs.sendJson({ type: 'transcript', role: 'assistant', text });
          }
          break;
        }
        case 'response.function_call_arguments.done': {
          session.pendingToolCalls.push({
            callId: msg.call_id,
            name: msg.name,
            argsJson: msg.arguments || '{}',
          });
          drainToolQueue();
          break;
        }
        case 'response.done': {
          session.responseActive = false;
          if (msg.response && msg.response.usage) {
            accumulateOpenAiUsage(liveState.cost, msg.response.usage, model);
            clientWs.sendJson({ type: 'cost_update', cost: liveState.cost });
          }
          const outItems = (msg.response && Array.isArray(msg.response.output)) ? msg.response.output : [];
          const hadFuncCallInResp = outItems.some((o) => o && o.type === 'function_call');
          if (msg.response && msg.response.status === 'failed') {
            const errMsg = msg.response.status_details?.error?.message || 'OpenAI response failed';
            console.error('[openai-rt] response failed:', errMsg);
            clientWs.sendJson({ type: 'transcript', role: 'assistant', text: `Error: ${errMsg}` });
          }
          if (session.inToolCall || session.pendingToolCalls.length) {
            session.needsResponseCreate = true;
            break;
          }
          if (session.needsResponseCreate) {
            session.needsResponseCreate = false;
            sendOa({ type: 'response.create' });
            break;
          }
          clientWs.sendJson({ type: 'turn_complete' });
          if (hadFuncCallInResp) break;
          const saidContinuing = session.turnToolCount > 0 &&
            /\b(proceed|continu|adjust|moving|tighten|loosen|next step|working on|re-?check|going to)\b/i.test(session.turnOutText) &&
            !/\b(all done|completely finished|goal complete|stopped)\b/i.test(session.turnOutText);
          if ((session.autoLoopActive && session.turnHadMotion) || saidContinuing) {
            session.autoLoopActive = true;
            session.turnHadMotion = false;
            session.turnToolCount = 0;
            session.turnOutText = '';
            scheduleAutoContinue('response_done', 900);
          } else {
            session.autoLoopActive = false;
            session.turnHadMotion = false;
            session.turnToolCount = 0;
            session.turnOutText = '';
          }
          break;
        }
        case 'error': {
          const errMsg = (msg.error && msg.error.message) || 'OpenAI Realtime error';
          console.error('[openai-rt] error:', errMsg);
          if (!/item_id|conversation_already_has_active_response/i.test(errMsg)) {
            clientWs.sendJson({ type: 'error', message: errMsg });
          }
          break;
        }
      }
    });

    openaiWs.addEventListener('error', (err) => {
      const m = (err && err.message) || 'OpenAI Realtime WebSocket error';
      console.error('[openai-rt] ws error:', m);
      if (activeSession === session && !session.setupDone && session.consecutiveErrors >= 2) {
        clientWs.sendJson({ type: 'error', message: m });
      }
    });

    openaiWs.addEventListener('close', (ev) => {
      const reasonStr = String(ev.reason || '');
      console.log(`[openai-rt] closed code=${ev.code} reason=${reasonStr}`);
      if (activeSession !== session) return;
      cancelAutoContinue();
      if (session.videoTimer) { clearInterval(session.videoTimer); session.videoTimer = null; }
      liveState.connected = false;
      liveState.activeTool = null;

      if (session.manualClose || clientWs.readyState !== 1) {
        activeSession = null;
        return;
      }

      const isFatalPolicy = (ev.code === 1008 || ev.code === 1007 || ev.code === 1003) && !session.setupDone;
      if (!isFatalPolicy && session.consecutiveErrors < 5) {
        const nextResumptions = session.resumptions + 1;
        const nextErrs = session.setupDone ? 0 : session.consecutiveErrors + 1;
        const savedAutoLoop = session.autoLoopActive;
        const savedAutoCount = session.autoContinueCount;
        const delayMs = session.setupDone ? 350 : 1200 * (session.consecutiveErrors + 1);
        clientWs.sendJson({ type: 'reconnecting', reason: `OpenAI Realtime rotated (code ${ev.code}) — auto-resuming`, resumptions: nextResumptions });
        session.reconnectTimer = setTimeout(() => {
          if (activeSession !== session || session.manualClose || clientWs.readyState !== 1) return;
          startOpenAiRealtime({
            model,
            voice,
            thinkingLevel: session.thinkingLevel,
            isResume: true,
            resumptions: nextResumptions,
            consecutiveErrors: nextErrs,
            autoLoopActive: savedAutoLoop,
            autoContinueCount: savedAutoCount,
          }).catch((e) => {
            clientWs.sendJson({ type: 'closed', code: 1011, reason: `Resume failed: ${e.message}` });
          });
        }, delayMs);
        return;
      }

      activeSession = null;
      clientWs.sendJson({
        type: 'closed',
        code: ev.code,
        reason: reasonStr || 'OpenAI Realtime session closed',
      });
    });
  }

  async function startLiveSession(opts = {}) {
    const model = await resolveModelName(opts.model);
    if (isOpenAiRealtimeModel(model)) {
      return startOpenAiRealtime({ ...opts, model });
    }
    liveState.provider = 'google-gemini-live';
    return startGemini({ ...opts, model });
  }

  clientWs.on('binary', (pcmBuf) => {
    if (!activeSession || activeSession.clientWs !== clientWs || !activeSession.setupDone) return;
    if (activeSession.geminiWs.readyState !== 1) return;
    if (activeSession.provider === 'openai-realtime') {
      activeSession.openaiWs.send(JSON.stringify({
        type: 'input_audio_buffer.append',
        audio: pcmBuf.toString('base64'),
      }));
      return;
    }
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
      startLiveSession(msg).catch((e) => {
        console.error(`[live] ${msg.type} failed:`, e.message);
        clientWs.sendJson({ type: 'error', message: e.message });
      });
    } else if (msg.type === 'stop_session') {
      closeActiveSession('user ended');
    } else if (msg.type === 'video_frame' && msg.data) {
      if (!activeSession || activeSession.clientWs !== clientWs || !activeSession.setupDone) return;
      if (activeSession.geminiWs.readyState !== 1) return;
      if (activeSession.provider === 'openai-realtime') {
        if (activeSession.injectImage) activeSession.injectImage(String(msg.data));
        return;
      }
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
      if (activeSession.provider === 'openai-realtime') {
        activeSession.openaiWs.send(JSON.stringify({
          type: 'conversation.item.create',
          item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: String(msg.text) }] },
        }));
        activeSession.openaiWs.send(JSON.stringify({ type: 'response.create' }));
        return;
      }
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

function proxyHubStream(req, res, upstreamPath = '/api/cam.mjpg') {
  const up = http.get(`${HUB_URL}${upstreamPath}`, (upRes) => {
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
        homingMarker: loadHomingMarker(),
        motors: Object.values(rig.motors).map((m) => ({ id: m.id, pulley: m.pulley })),
      });
    }
    if (p === '/api/health' && req.method === 'GET') {
      const hasKey = Boolean(getOpenAiApiKey() || getGeminiApiKey());
      return sendJson(res, {
        ok: true,
        provider: liveState.provider || 'openai-realtime',
        mode: rig.sim ? 'SIM' : 'LIVE',
        armed,
        hostPid: process.pid,
        workerPid: rig.workerPid,
        rigConnected: rig.connected,
        apiKey: hasKey,
        openaiKey: Boolean(getOpenAiApiKey()),
        geminiKey: Boolean(getGeminiApiKey()),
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
      const rigSnap = rig.status();
      const loc = getLocalizationStatus(rigSnap, phone);
      return sendJson(res, {
        rig: rigSnap,
        phone,
        armed,
        mode: rig.sim ? 'SIM' : 'LIVE',
        apiKey: Boolean(getGeminiApiKey()),
        live: liveState,
        localization: loc,
        tuner: getTunerStatus(rigSnap, phone, loc),
        imuMismatch: phone && phone.online ? computeImuAngleMismatch(rigSnap, phone, loc) : { online: false },
        autoCal: getAutoCalPublicState(),
        currentOp: publicOp(ops.get(currentOpId || '')),
      });
    }
    if (p === '/api/autocal/start' && req.method === 'POST') {
      needArmed();
      const body = await readBody(req);
      cancelOp();
      rig.setManualDirs({}, locState.feedMmS);
      await sleep(50);
      autoCalState.runId += 1;
      autoCalState.active = true;
      autoCalState.completed = [];
      autoCalState.standoffMm = clamp(Number(body.standoffMm) || 28, 12, 60);
      autoCalState.extraSlackMm = clamp(Number(body.extraSlackMm) || 15, 10, 40);
      autoCalState.approachSpeedMmS = clamp(Number(body.approachSpeedMmS) || 30, 10, 55);
      autoCalState.touchSpeedMmS = clamp(Number(body.touchSpeedMmS) || 8, 3, 20);
      autoCalState.hookContactMm = clamp(Number(body.hookContactMm ?? 0), 0, 25);
      const startIdx = clamp(Math.round(Number(body.startStepIndex) || 0), 0, AUTOCAL_SEQUENCE.length - 1);
      autoCalState.stepIndex = startIdx;
      const myRunId = autoCalState.runId;
      // Fire asynchronously so HTTP returns immediately while UI tracks live phases
      setImmediate(() => runAutoCalStep(startIdx, myRunId));
      return sendJson(res, { ok: true, autoCal: getAutoCalPublicState() });
    }
    if (p === '/api/autocal/ready' && req.method === 'POST') {
      if (!autoCalState.active) return sendJson(res, { error: 'Auto-calibration is not active' }, 400);
      const step = AUTOCAL_SEQUENCE[autoCalState.stepIndex];
      if (!step) return sendJson(res, { error: 'Invalid auto-cal step' }, 400);

      // Immediately freeze motion & capture exact hook-contact odometer
      autoCalState.runId += 1;
      const myRunId = autoCalState.runId;
      cancelOp();
      rig.setManualDirs({}, locState.feedMmS);
      await sleep(70);

      const fresh = await rig.freshStatus().catch(() => rig.status());
      const odom = (fresh && fresh.odometerMm) || {};
      const gross = (fresh && fresh.grossTravelMm) || {};
      const estBefore = computeCalibratedLengthsFromOdometer(odom);
      const prevTrackedMm = estBefore[step.corner] != null ? Number(estBefore[step.corner]) : null;
      const contactMm = Number(autoCalState.hookContactMm) || 0;
      const origin = locState.lastMeasuredState[step.corner] || null;
      const nowIso = new Date().toISOString();

      // Zero corner at exact hook contact (hookOffsetMm - (odom - zeroOdom) = contactMm)
      locState.zeroOdometer[step.corner] = Number(((Number(odom[step.corner]) || 0) + contactMm - locState.hookOffsetMm).toFixed(3));
      const errMm = prevTrackedMm != null ? Number((contactMm - prevTrackedMm).toFixed(2)) : 0;

      // Log into motor_corrections_log.jsonl with exact pulledFrom metadata!
      const cfg = (rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length)
        ? rig.kinCfg
        : loadKinematicsConfig();
      const nomRadiusMm = (cfg.spool && Number(cfg.spool.drumRadiusMm)) || 10.0;
      const mInfo = Object.values(rig.motors || {}).find((m) => m.pulley === step.corner);
      const fromLen = origin ? Number(origin.lengthMm) : prevTrackedMm;
      const cmdDeltaMm = (prevTrackedMm != null && fromLen != null) ? Number((prevTrackedMm - fromLen).toFixed(2)) : 0;
      const actDeltaMm = (fromLen != null) ? Number((contactMm - fromLen).toFixed(2)) : 0;
      const grossDelta = origin
        ? Number(Math.max(0, (Number(gross[step.corner]) || 0) - (Number(origin.grossTravelMm) || 0)).toFixed(2))
        : Math.abs(cmdDeltaMm);
      const ratio = Math.abs(cmdDeltaMm) >= 8 ? Number((actDeltaMm / cmdDeltaMm).toFixed(4)) : null;

      try {
        seedCorrectionsFromHistoryIfEmpty();
        fs.appendFileSync(CORRECTIONS_LOG_PATH, JSON.stringify({
          at: nowIso,
          source: 'auto_corner_cal',
          corner: step.corner,
          motorId: mInfo ? mInfo.id : null,
          board: mInfo ? mInfo.board : null,
          mres: mInfo ? mInfo.mres : null,
          previousTrackedMm: prevTrackedMm != null ? Number(prevTrackedMm.toFixed(2)) : null,
          measuredMm: contactMm,
          measuredCm: Number((contactMm / 10).toFixed(2)),
          errorMm: errMm,
          pulledFrom: {
            fromAt: origin ? origin.at : null,
            fromLengthMm: fromLen != null ? Number(fromLen.toFixed(2)) : null,
            fromPoseMm: origin ? origin.poseMm : null,
            fromRotDeg: origin ? origin.rotDeg : null,
            commandedDeltaMm: cmdDeltaMm,
            actualDeltaMm: actDeltaMm,
            grossTravelSinceLastMm: grossDelta,
            spoolScaleRatio: ratio,
            impliedDrumRadiusMm: ratio != null ? Number((nomRadiusMm * ratio).toFixed(3)) : null,
          },
        }) + '\n', 'utf8');
      } catch {}

      locState.lastMeasuredState[step.corner] = {
        at: nowIso,
        lengthMm: contactMm,
        odometerMm: Number(odom[step.corner]) || 0,
        grossTravelMm: Number(gross[step.corner]) || 0,
        poseMm: computeCornerApproachPose(step.corner, contactMm).pos,
        rotDeg: [0, 0, 0],
      };

      autoCalState.completed = autoCalState.completed.filter((c) => c.corner !== step.corner);
      autoCalState.completed.push({
        stepIndex: autoCalState.stepIndex,
        corner: step.corner,
        motorId: mInfo ? mInfo.id : null,
        prevTrackedMm,
        errMm,
        at: nowIso,
      });

      const updatedLengths = computeCalibratedLengthsFromOdometer(odom);
      if (Object.keys(locState.zeroOdometer).length === 8) {
        const cal = await rig.applyCalibratedLengths(updatedLengths, { markHomed: true });
        locState.calibrated = { ...cal, hookOffsetMm: locState.hookOffsetMm, calibratedAt: nowIso };
      }
      _tensionCacheKey = '';
      _imuMismatchCacheKey = '';
      const afterSnap = await rig.freshStatus().catch(() => fresh);
      persistSavedLengths(afterSnap, { reason: `autocal:${step.corner}` });
      estimateMotorCalibrationModel(afterSnap);

      const nextIdx = autoCalState.stepIndex + 1;
      if (nextIdx < AUTOCAL_SEQUENCE.length) {
        autoCalState.stepIndex = nextIdx;
        autoCalState.message = `✓ Zeroed ${step.corner} (err ${errMm >= 0 ? '+' : ''}${(errMm / 10).toFixed(1)} cm) — starting next corner…`;
        setTimeout(() => runAutoCalStep(nextIdx, myRunId), 260);
        return sendJson(res, { ok: true, done: false, markedCorner: step.corner, errMm, autoCal: getAutoCalPublicState() });
      }

      // All 8 corners calibrated! Smoothly return to calibrated Center (0, 0, 135, level)
      autoCalState.phase = 'centering';
      autoCalState.message = `✓ ALL 8 CORNERS ZEROED! Gliding smoothly to Center (0, 0, 135 mm)…`;
      setImmediate(async () => {
        try {
          if (!autoCalState.active || autoCalState.runId !== myRunId) return;
          const opC = startOp('autocal_center', (signal) =>
            executeIkMove({ xMm: 0, yMm: 0, zMm: 135, rollDeg: 0, pitchDeg: 0, yawDeg: 0, speedMmS: 24 }, signal)
          );
          await opC.done;
          if (autoCalState.runId !== myRunId) return;
          autoCalState.phase = 'done';
          autoCalState.active = false;
          autoCalState.message = '✓ Full 8-corner calibration complete — centered at (0, 0, 135 mm) & saved!';
        } catch (e) {
          if (autoCalState.runId === myRunId) {
            autoCalState.phase = 'done';
            autoCalState.active = false;
            autoCalState.message = `✓ All 8 corners zeroed (center move skipped: ${e.message})`;
          }
        }
      });
      return sendJson(res, { ok: true, done: true, markedCorner: step.corner, errMm, autoCal: getAutoCalPublicState() });
    }
    if (p === '/api/autocal/skip' && req.method === 'POST') {
      if (!autoCalState.active) return sendJson(res, { error: 'Auto-calibration is not active' }, 400);
      const body = await readBody(req).catch(() => ({}));
      autoCalState.runId += 1;
      const myRunId = autoCalState.runId;
      cancelOp();
      await sleep(60);
      const targetIdx = body.stepIndex != null
        ? clamp(Math.round(Number(body.stepIndex)), 0, AUTOCAL_SEQUENCE.length - 1)
        : autoCalState.stepIndex + 1;
      if (targetIdx >= AUTOCAL_SEQUENCE.length) {
        autoCalState.active = false;
        autoCalState.phase = 'done';
        autoCalState.message = 'Auto-calibration finished.';
        return sendJson(res, { ok: true, autoCal: getAutoCalPublicState() });
      }
      autoCalState.stepIndex = targetIdx;
      setImmediate(() => runAutoCalStep(targetIdx, myRunId));
      return sendJson(res, { ok: true, autoCal: getAutoCalPublicState() });
    }
    if (p === '/api/autocal/stop' && req.method === 'POST') {
      autoCalState.runId += 1;
      autoCalState.active = false;
      autoCalState.phase = 'idle';
      cancelOp();
      rig.setManualDirs({}, locState.feedMmS);
      autoCalState.message = 'Auto-calibration stopped (all 8 motors held, saved lengths kept).';
      return sendJson(res, { ok: true, autoCal: getAutoCalPublicState() });
    }
    if (p === '/api/calibration/imu-mismatch' && req.method === 'GET') {
      const phone = summarizePhone(await phoneSnapshot(true));
      const fresh = await rig.freshStatus().catch(() => rig.status());
      return sendJson(res, computeImuAngleMismatch(fresh, phone));
    }
    if (p === '/api/calibration/imu-correct' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const resObj = await correctFromImuAngleMismatch(body);
        return sendJson(res, resObj);
      } catch (e) {
        return sendJson(res, { error: e.message }, 400);
      }
    }
    if (p === '/api/tuner/set-ref' && req.method === 'POST') {
      const body = await readBody(req);
      let corner = body.corner ? normalizeCorner(body.corner) : null;
      if (!corner && body.motorId != null) {
        const m = Object.values(rig.motors || {}).find((x) => Number(x.id) === Number(body.motorId));
        if (m) corner = m.pulley;
      }
      if (!corner) return sendJson(res, { error: 'Select a motor/corner first' }, 400);
      const phone = summarizePhone(await phoneSnapshot(true));
      const hz = Number(body.hz != null ? body.hz : (phone && phone.audio && (phone.audio.pluckHz || phone.audio.liveHz)));
      if (!Number.isFinite(hz) || hz < 40 || hz > 2000) {
        return sendJson(res, { error: 'Pluck the reference cable first (need valid Hz reading from phone mic)' }, 400);
      }
      const fresh = await rig.freshStatus().catch(() => rig.status());
      const est = computeCalibratedLengthsFromOdometer((fresh && fresh.odometerMm) || {});
      const { cableTension } = computeCableTensionState(fresh, null, est);
      const lenMm = est[corner] != null ? Number(est[corner]) : (cableTension[corner] && cableTension[corner].geomMm);
      if (!Number.isFinite(lenMm) || lenMm < 15) {
        return sendJson(res, { error: `Reference cable ${corner} length (${lenMm} mm) is too short for acoustic reference` }, 400);
      }
      const mInfo = Object.values(rig.motors || {}).find((m) => m.pulley === corner);
      const kHzM = Number((hz * (lenMm / 1000)).toFixed(4));
      tunerState.ref = {
        corner,
        motorId: mInfo ? mInfo.id : null,
        refHz: Number(hz.toFixed(1)),
        refLengthMm: Number(lenMm.toFixed(1)),
        kHzM,
        setAt: new Date().toISOString(),
      };
      tunerState.tunedByCorner = {
        [corner]: {
          measuredHz: Number(hz.toFixed(1)),
          targetHz: Number(hz.toFixed(1)),
          lengthMm: Number(lenMm.toFixed(1)),
          diffPct: 0,
          isRef: true,
          tunedAt: tunerState.ref.setAt,
        },
      };
      saveTunerState();
      return sendJson(res, { ok: true, tuner: getTunerStatus(fresh, phone) });
    }
    if (p === '/api/tuner/record' && req.method === 'POST') {
      const body = await readBody(req);
      let corner = body.corner ? normalizeCorner(body.corner) : null;
      if (!corner && body.motorId != null) {
        const m = Object.values(rig.motors || {}).find((x) => Number(x.id) === Number(body.motorId));
        if (m) corner = m.pulley;
      }
      if (!corner) return sendJson(res, { error: 'Select a motor/corner first' }, 400);
      const phone = summarizePhone(await phoneSnapshot(true));
      const hz = Number(body.hz != null ? body.hz : (phone && phone.audio && (phone.audio.pluckHz || phone.audio.liveHz)));
      if (!Number.isFinite(hz) || hz < 40 || hz > 2000) {
        return sendJson(res, { error: 'Pluck the cable first to capture Hz' }, 400);
      }
      const fresh = await rig.freshStatus().catch(() => rig.status());
      const tBefore = getTunerStatus(fresh, phone);
      const targetHz = tBefore.targetHzByCorner[corner];
      const lenMm = tBefore.lengthMmByCorner[corner];
      const diffPct = (targetHz && targetHz > 0) ? Number((((hz - targetHz) / targetHz) * 100).toFixed(1)) : 0;
      const nowIso = new Date().toISOString();
      tunerState.tunedByCorner = tunerState.tunedByCorner || {};
      tunerState.tunedByCorner[corner] = {
        measuredHz: Number(hz.toFixed(1)),
        targetHz,
        lengthMm: lenMm,
        diffPct,
        tunedAt: nowIso,
      };
      saveTunerState();
      const mInfo = Object.values(rig.motors || {}).find((m) => m.pulley === corner);
      try {
        fs.appendFileSync(CORRECTIONS_LOG_PATH, JSON.stringify({
          at: nowIso,
          source: 'acoustic_tune',
          corner,
          motorId: mInfo ? mInfo.id : null,
          measuredHz: Number(hz.toFixed(1)),
          targetHz,
          lengthMm: lenMm,
          diffPct,
          kHzM: tunerState.ref ? tunerState.ref.kHzM : null,
        }) + '\n', 'utf8');
      } catch {}
      return sendJson(res, { ok: true, corner, measuredHz: Number(hz.toFixed(1)), targetHz, diffPct, tuner: getTunerStatus(fresh, phone) });
    }
    if (p === '/api/tuner/clear-ref' && req.method === 'POST') {
      tunerState = { ref: null, tunedByCorner: {} };
      saveTunerState();
      const phone = summarizePhone(await phoneSnapshot());
      return sendJson(res, { ok: true, tuner: getTunerStatus(rig.status(), phone) });
    }
    if (p === '/api/tmc/sg/read' && req.method === 'POST') {
      const body = await readBody(req);
      const out = await rig.readStallGuard({
        motorId: body.motorId != null ? Number(body.motorId) : null,
        resetPeak: Boolean(body.resetPeak),
      });
      return sendJson(res, { ok: true, ...out });
    }
    if (p === '/api/tmc/sg/reset' && req.method === 'POST') {
      const body = await readBody(req);
      const out = await rig.resetSgPeaks(body.motorId != null ? Number(body.motorId) : null);
      return sendJson(res, { ok: true, ...out });
    }
    if (p === '/api/ik/plan' && req.method === 'POST') {
      const body = await readBody(req);
      const fresh = await rig.freshStatus().catch(() => rig.status());
      const plan = planIkMove(body, fresh);
      return sendJson(res, plan);
    }
    if (p === '/api/ik/move' && req.method === 'POST') {
      needArmed();
      const body = await readBody(req);
      if (locState.pulling) {
        cancelOp();
        locState.pulling = false;
        locState.pullingCorner = null;
        locState.pullMotors = [];
        await sleep(60);
      }
      const op = startOp('ik_move', (signal) => executeIkMove(body, signal));
      await op.done;
      if (op.status !== 'completed') {
        return sendJson(res, { error: op.error || `IK move ${op.status}`, status: op.status }, 400);
      }
      return sendJson(res, op.result);
    }
    if (p === '/api/localize' && req.method === 'GET') {
      const phone = summarizePhone(await phoneSnapshot());
      return sendJson(res, getLocalizationStatus(null, phone));
    }
    if (p === '/api/localize/save' && req.method === 'POST') {
      const fresh = await rig.freshStatus().catch(() => rig.status());
      persistSavedLengths(fresh);
      return sendJson(res, { ok: true, path: SAVED_LENGTHS_PATH, localization: getLocalizationStatus(fresh) });
    }
    if (p === '/api/localize/restore' && req.method === 'POST') {
      const ok = await restoreSavedLengthsOnBoot();
      const fresh = await rig.freshStatus().catch(() => rig.status());
      const phone = summarizePhone(await phoneSnapshot());
      if (!ok) return sendJson(res, { error: 'No saved cable lengths found on disk' }, 404);
      return sendJson(res, { ok: true, localization: getLocalizationStatus(fresh, phone) });
    }
    if (p === '/api/calibration/model' && req.method === 'GET') {
      const fresh = await rig.freshStatus().catch(() => rig.status());
      return sendJson(res, estimateMotorCalibrationModel(fresh));
    }
    if (p === '/api/calibration/log' && req.method === 'GET') {
      seedCorrectionsFromHistoryIfEmpty();
      const log = readCorrectionsLog();
      return sendJson(res, { count: log.length, path: CORRECTIONS_LOG_PATH, entries: log.slice(-100) });
    }
    if (p === '/api/localize/snap-taut' && req.method === 'POST') {
      const body = await readBody(req);
      let corner = body.corner ? normalizeCorner(body.corner) : null;
      if (!corner && body.motorId != null) {
        const m = Object.values(rig.motors || {}).find((x) => Number(x.id) === Number(body.motorId));
        if (m) corner = m.pulley;
      }
      if (!corner) return sendJson(res, { error: 'Provide corner or motorId (1..8)' }, 400);

      const fresh = await rig.freshStatus().catch(() => rig.status());
      const odom = (fresh && fresh.odometerMm) || {};
      const estBefore = computeCalibratedLengthsFromOdometer(odom);
      const otherLengths = {};
      for (const [k, v] of Object.entries(estBefore)) {
        if (k !== corner && v != null) otherLengths[k] = Number(v);
      }
      if (Object.keys(otherLengths).length < 6) {
        return sendJson(res, { error: 'Need at least 6 other calibrated cables to solve exact leave-1-out taut length' }, 400);
      }
      const cfg = (rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length)
        ? rig.kinCfg
        : loadKinematicsConfig();
      const kinInit = buildKinematicSummary(fresh);
      const looPose = solveRobustConsensusPose(
        cfg.pulleys, otherLengths, kinInit.poseMm, kinInit.rotDeg[0], kinInit.rotDeg[1], kinInit.rotDeg[2], false
      );
      if (!looPose) return sendJson(res, { error: 'Leave-1-out 6-DOF pose failed to converge' }, 400);

      const spec = cfg.pulleys[corner];
      const rl = rotVecImu3D(looPose.rot[0], looPose.rot[1], looPose.rot[2], spec.lug);
      const exactTautMm = Number(Math.hypot(
        spec.anchor[0] - (looPose.pos[0] + rl[0]),
        spec.anchor[1] - (looPose.pos[1] + rl[1]),
        spec.anchor[2] - (looPose.pos[2] + rl[2])
      ).toFixed(2));

      // Apply exact taut length & log correction with pulledFrom + spool scale model
      const gross = (fresh && fresh.grossTravelMm) || {};
      const prevTrackedMm = estBefore[corner] != null ? Number(estBefore[corner]) : null;
      const origin = locState.lastMeasuredState[corner] || null;
      const nowIso = new Date().toISOString();

      locState.zeroOdometer[corner] = Number(((Number(odom[corner]) || 0) + exactTautMm - locState.hookOffsetMm).toFixed(3));
      try { await rig.holdMotors({ [cornerToMotorId(corner)]: true }); } catch {}
      if (Object.keys(locState.zeroOdometer).length === 8) {
        const lengthsByPulley = computeCalibratedLengthsFromOdometer(odom);
        const cal = await rig.applyCalibratedLengths(lengthsByPulley, { markHomed: true });
        locState.calibrated = { ...cal, hookOffsetMm: locState.hookOffsetMm, calibratedAt: nowIso };
      }
      const finalSnap = await rig.freshStatus().catch(() => fresh);
      const kinAfter = buildKinematicSummary(finalSnap);

      const nomRadiusMm = (cfg.spool && Number(cfg.spool.drumRadiusMm)) || 10.0;
      const mInfo = Object.values(rig.motors || {}).find((m) => m.pulley === corner);
      const fromLen = origin ? Number(origin.lengthMm) : prevTrackedMm;
      const cmdDeltaMm = (prevTrackedMm != null && fromLen != null) ? Number((prevTrackedMm - fromLen).toFixed(2)) : 0;
      const actDeltaMm = (fromLen != null) ? Number((exactTautMm - fromLen).toFixed(2)) : 0;
      const errMm = prevTrackedMm != null ? Number((exactTautMm - prevTrackedMm).toFixed(2)) : 0;
      const grossDelta = origin
        ? Number(Math.max(0, (Number(gross[corner]) || 0) - (Number(origin.grossTravelMm) || 0)).toFixed(2))
        : Math.abs(cmdDeltaMm);
      const ratio = Math.abs(cmdDeltaMm) >= 8 ? Number((actDeltaMm / cmdDeltaMm).toFixed(4)) : null;

      const correctionRecord = {
        at: nowIso,
        source: 'snap_taut_loo',
        looInlierCount: looPose.inlierCount,
        looInlierRmsMm: looPose.inlierRmsMm,
        corner,
        motorId: mInfo ? mInfo.id : null,
        board: mInfo ? mInfo.board : null,
        mres: mInfo ? mInfo.mres : null,
        previousTrackedMm: prevTrackedMm != null ? Number(prevTrackedMm.toFixed(2)) : null,
        measuredMm: exactTautMm,
        measuredCm: Number((exactTautMm / 10).toFixed(2)),
        errorMm: errMm,
        pulledFrom: {
          fromAt: origin ? origin.at : null,
          fromLengthMm: fromLen != null ? Number(fromLen.toFixed(2)) : null,
          fromPoseMm: origin ? origin.poseMm : kinInit.poseMm,
          fromRotDeg: origin ? origin.rotDeg : kinInit.rotDeg,
          toPoseMm: looPose.pos,
          toRotDeg: looPose.rot,
          commandedDeltaMm: cmdDeltaMm,
          actualDeltaMm: actDeltaMm,
          grossTravelSinceLastMm: grossDelta,
          spoolScaleRatio: ratio,
          impliedDrumRadiusMm: ratio != null ? Number((nomRadiusMm * ratio).toFixed(3)) : null,
        },
        poseShiftMm: [0, 1, 2].map((k) => Number((kinAfter.poseMm[k] - kinInit.poseMm[k]).toFixed(2))),
        rotShiftDeg: [0, 1, 2].map((k) => Number((kinAfter.rotDeg[k] - kinInit.rotDeg[k]).toFixed(2))),
      };
      try {
        seedCorrectionsFromHistoryIfEmpty();
        fs.appendFileSync(CORRECTIONS_LOG_PATH, JSON.stringify(correctionRecord) + '\n', 'utf8');
      } catch {}

      locState.lastMeasuredState[corner] = {
        at: nowIso,
        lengthMm: exactTautMm,
        odometerMm: Number(odom[corner]) || 0,
        grossTravelMm: Number(gross[corner]) || 0,
        poseMm: looPose.pos.slice(),
        rotDeg: looPose.rot.slice(),
      };

      const phone = summarizePhone(await phoneSnapshot());
      persistSavedLengths(finalSnap, { reason: `snap_taut:${corner}` });
      const errorModel = estimateMotorCalibrationModel(finalSnap);
      const errCmStr = `${errMm >= 0 ? '+' : ''}${(errMm / 10).toFixed(2)} cm`;
      const estR = errorModel.perMotor[corner] ? errorModel.perMotor[corner].estimatedDrumRadiusMm : nomRadiusMm;
      locState.lastAction = `✓ Registered [${mInfo ? mInfo.id : '?'}] ${corner} taut = ${(exactTautMm / 10).toFixed(1)} cm (slack/err ${errCmStr} · R_eff ${estR} mm · logged).`;
      return sendJson(res, {
        ok: true,
        corner,
        motorId: mInfo ? mInfo.id : null,
        lengthCm: Number((exactTautMm / 10).toFixed(2)),
        lengthMm: exactTautMm,
        looPose,
        correction: correctionRecord,
        errorModel,
        localization: getLocalizationStatus(finalSnap, phone),
      });
    }
    if (p === '/api/localize/set-length' && req.method === 'POST') {
      const body = await readBody(req);
      const corner = normalizeCorner(body.corner);
      const hasCm = body.lengthCm != null && body.lengthCm !== '';
      const lengthMm = hasCm ? Number(body.lengthCm) * 10 : Number(body.lengthMm);
      if (!corner) return sendJson(res, { error: 'Valid corner required' }, 400);
      if (!Number.isFinite(lengthMm) || lengthMm < 0 || lengthMm > 600) {
        return sendJson(res, { error: 'Length must be between 0 and 60 cm' }, 400);
      }
      const fresh = await rig.freshStatus().catch(() => rig.status());
      const odom = (fresh && fresh.odometerMm) || {};
      const gross = (fresh && fresh.grossTravelMm) || {};
      const kinBefore = buildKinematicSummary(fresh);
      const estBefore = computeCalibratedLengthsFromOdometer(odom);
      const prevTrackedMm = estBefore[corner] != null ? Number(estBefore[corner]) : null;
      const origin = locState.lastMeasuredState[corner] || null;
      const nowIso = new Date().toISOString();

      locState.zeroOdometer[corner] = Number(((Number(odom[corner]) || 0) + lengthMm - locState.hookOffsetMm).toFixed(3));
      try { await rig.holdMotors({ [cornerToMotorId(corner)]: true }); } catch {}
      if (Object.keys(locState.zeroOdometer).length === 8) {
        const lengthsByPulley = computeCalibratedLengthsFromOdometer(odom);
        const cal = await rig.applyCalibratedLengths(lengthsByPulley, { markHomed: true });
        locState.calibrated = { ...cal, hookOffsetMm: locState.hookOffsetMm, calibratedAt: nowIso };
      }
      const finalSnap = await rig.freshStatus().catch(() => fresh);
      const kinAfter = buildKinematicSummary(finalSnap);

      // Record complete calibration correction with exact "pulledFrom" origin & pose shift
      const cfg = (rig.kinCfg && rig.kinCfg.pulleys && Object.keys(rig.kinCfg.pulleys).length)
        ? rig.kinCfg
        : loadKinematicsConfig();
      const nomRadiusMm = (cfg.spool && Number(cfg.spool.drumRadiusMm)) || 10.0;
      const mInfo = Object.values(rig.motors || {}).find((m) => m.pulley === corner);
      const fromLen = origin ? Number(origin.lengthMm) : prevTrackedMm;
      const cmdDeltaMm = (prevTrackedMm != null && fromLen != null) ? Number((prevTrackedMm - fromLen).toFixed(2)) : 0;
      const actDeltaMm = (fromLen != null) ? Number((lengthMm - fromLen).toFixed(2)) : 0;
      const errMm = prevTrackedMm != null ? Number((lengthMm - prevTrackedMm).toFixed(2)) : 0;
      const grossDelta = origin
        ? Number(Math.max(0, (Number(gross[corner]) || 0) - (Number(origin.grossTravelMm) || 0)).toFixed(2))
        : Math.abs(cmdDeltaMm);
      const ratio = Math.abs(cmdDeltaMm) >= 8 ? Number((actDeltaMm / cmdDeltaMm).toFixed(4)) : null;

      const correctionRecord = {
        at: nowIso,
        corner,
        motorId: mInfo ? mInfo.id : null,
        board: mInfo ? mInfo.board : null,
        mres: mInfo ? mInfo.mres : null,
        previousTrackedMm: prevTrackedMm != null ? Number(prevTrackedMm.toFixed(2)) : null,
        measuredMm: Number(lengthMm.toFixed(2)),
        measuredCm: Number((lengthMm / 10).toFixed(2)),
        errorMm: errMm,
        pulledFrom: {
          fromAt: origin ? origin.at : null,
          fromLengthMm: fromLen != null ? Number(fromLen.toFixed(2)) : null,
          fromPoseMm: origin ? origin.poseMm : kinBefore.poseMm,
          fromRotDeg: origin ? origin.rotDeg : kinBefore.rotDeg,
          toPoseMm: kinAfter.poseMm,
          toRotDeg: kinAfter.rotDeg,
          commandedDeltaMm: cmdDeltaMm,
          actualDeltaMm: actDeltaMm,
          grossTravelSinceLastMm: grossDelta,
          spoolScaleRatio: ratio,
          impliedDrumRadiusMm: ratio != null ? Number((nomRadiusMm * ratio).toFixed(3)) : null,
        },
        poseShiftMm: [0, 1, 2].map((k) => Number((kinAfter.poseMm[k] - kinBefore.poseMm[k]).toFixed(2))),
        rotShiftDeg: [0, 1, 2].map((k) => Number((kinAfter.rotDeg[k] - kinBefore.rotDeg[k]).toFixed(2))),
      };
      try {
        seedCorrectionsFromHistoryIfEmpty();
        fs.appendFileSync(CORRECTIONS_LOG_PATH, JSON.stringify(correctionRecord) + '\n', 'utf8');
      } catch {}

      locState.lastMeasuredState[corner] = {
        at: nowIso,
        lengthMm: Number(lengthMm.toFixed(2)),
        odometerMm: Number(odom[corner]) || 0,
        grossTravelMm: Number(gross[corner]) || 0,
        poseMm: kinAfter.poseMm.slice(),
        rotDeg: kinAfter.rotDeg.slice(),
      };

      const phone = summarizePhone(await phoneSnapshot());
      persistSavedLengths(finalSnap, { reason: `tape_edit:${corner}` });
      const errorModel = estimateMotorCalibrationModel(finalSnap);
      const errCmStr = `${errMm >= 0 ? '+' : ''}${(errMm / 10).toFixed(2)} cm`;
      locState.lastAction = `Set ${corner} = ${(lengthMm / 10).toFixed(1)} cm (err ${errCmStr}, pulled ${cmdDeltaMm >= 0 ? '+' : ''}${(cmdDeltaMm / 10).toFixed(1)} cm) — logged.`;
      return sendJson(res, {
        ok: true,
        corner,
        lengthCm: Number((lengthMm / 10).toFixed(2)),
        lengthMm: Number(lengthMm.toFixed(1)),
        correction: correctionRecord,
        errorModel,
        localization: getLocalizationStatus(finalSnap, phone),
      });
    }
    if (p === '/api/localize/start' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.reset) {
        locState.zeroOdometer = {};
        locState.pairSpans = {};
        locState.calibrated = null;
        locState.pairIndex = 0;
        locState.sideIndex = 0;
      }
      if (Number.isFinite(Number(body.hookOffsetMm)) && Number(body.hookOffsetMm) >= 0) {
        locState.hookOffsetMm = clamp(Number(body.hookOffsetMm), 0, 80);
      }
      if (Number.isFinite(Number(body.feedMmS)) && Number(body.feedMmS) > 0) {
        locState.feedMmS = clamp(Number(body.feedMmS), REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
      }
      if (Number.isFinite(Number(body.slackMm)) && Number(body.slackMm) > 0) {
        locState.slackMm = clamp(Number(body.slackMm), 10, 150);
      }
      locState.active = true;
      advanceLocalizationCursor();
      if (armed) await applyLocalizationHoldPolicy();
      const fresh = await rig.freshStatus().catch(() => rig.status());
      const st = getLocalizationStatus(fresh);
      locState.lastAction = `Ready on ${st.activePairLabel} (${st.activeCorner}↔${st.opposingCorner}): ${st.freeCorners.length} unlocalized motors freewheeling (0 torque). Pull to ${st.activeCorner} & press Enter at hook.`;
      return sendJson(res, getLocalizationStatus(fresh));
    }
    if (p === '/api/localize/close' && req.method === 'POST') {
      if (locState.pulling) {
        cancelOp();
        locState.pulling = false;
        locState.pullingCorner = null;
      }
      locState.active = false;
      await rig.holdAll(true).catch(() => {});
      locState.lastAction = 'Localization panel closed — all 8 motors re-locked (holding torque ON)';
      const fresh = await rig.freshStatus().catch(() => rig.status());
      return sendJson(res, getLocalizationStatus(fresh));
    }
    if (p === '/api/localize/select' && req.method === 'POST') {
      const body = await readBody(req);
      if (locState.pulling) {
        cancelOp();
        locState.pulling = false;
        locState.pullingCorner = null;
      }
      if (body.pairIndex != null) {
        locState.pairIndex = clamp(Number(body.pairIndex) || 0, 0, LOC_PAIRS.length - 1);
      }
      if (body.sideIndex != null) {
        locState.sideIndex = Number(body.sideIndex) === 1 ? 1 : 0;
      } else {
        const pair = LOC_PAIRS[locState.pairIndex];
        locState.sideIndex = locState.zeroOdometer[pair.corners[0]] == null ? 0 : (locState.zeroOdometer[pair.corners[1]] == null ? 1 : 0);
      }
      if (armed) await applyLocalizationHoldPolicy();
      const fresh = await rig.freshStatus().catch(() => rig.status());
      const st = getLocalizationStatus(fresh);
      locState.lastAction = `Selected ${st.activePairLabel} -> ${st.activeCorner} (${st.freeCorners.length} unlocalized motors freewheeling)`;
      return sendJson(res, st);
    }
    if (p === '/api/localize/slack' && req.method === 'POST') {
      needArmed();
      const body = await readBody(req);
      const slackMm = clamp(Number(body.slackMm) || locState.slackMm || 100, 10, 220);
      const feedMmS = clamp(Number(body.feedMmS) || 18, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
      if (locState.pulling) {
        cancelOp();
        locState.pulling = false;
        locState.pullingCorner = null;
        await sleep(60);
      }
      const policy = await applyLocalizationHoldPolicy();
      const pair = LOC_PAIRS[locState.pairIndex];
      const moves = (policy.heldDoneCorners || []).map((c) => ({
        motorId: cornerToMotorId(c),
        mmSigned: -slackMm,
      }));
      if (moves.length) {
        const op = startOp('localize_slack', (signal) => rig.reelCables({ moves, feedMmS }, { signal }));
        await op.done;
        if (op.status === 'failed') return sendJson(res, { error: op.error || 'slack failed' }, 400);
      }
      const fresh = await rig.freshStatus();
      const freeTxt = policy.freeCorners.length ? `${policy.freeCorners.length} unlocalized FREE (0 torque)` : 'no unlocalized left';
      const doneTxt = moves.length ? `slacked ${moves.length} done cables by -${slackMm} mm (tracked)` : 'no done pairs to slack yet';
      locState.lastAction = `${pair.label}: ${freeTxt}; ${doneTxt}.`;
      return sendJson(res, { ok: true, freeCorners: policy.freeCorners, slackedDoneCount: moves.length, slackedMm: slackMm, localization: getLocalizationStatus(fresh) });
    }
    if (p === '/api/localize/pull' && req.method === 'POST') {
      needArmed();
      const body = await readBody(req);
      const pullSpeedMmS = clamp(Number(body.feedMmS) || locState.feedMmS || 20, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
      locState.feedMmS = pullSpeedMmS;
      const maxPullMm = clamp(Number(body.maxPullMm) || 420, 20, 600);
      const maxCableLenMm = 450; // Safe upper cap so no already-zeroed spool over-unspools and reverse-winds
      if (locState.pulling) {
        cancelOp();
        locState.pulling = false;
        locState.pullingCorner = null;
        locState.pullMotors = [];
        await sleep(60);
      }
      await applyLocalizationHoldPolicy();
      const fresh = await rig.freshStatus();
      const odom = fresh.odometerMm || {};
      const estLengths = computeCalibratedLengthsFromOdometer(odom);

      const pair = LOC_PAIRS[locState.pairIndex];
      const targetCorner = pair.corners[locState.sideIndex];
      const oppCorner = pair.corners[1 - locState.sideIndex];

      // Exact 1:1 speed: reeling (+1) and loosening (-1) turn at identical pullSpeedMmS,
      // and any individual spool (or reel/loose group) can be paused/resumed live mid-pull!
      const specs = [];
      const pullMotors = [];
      const targetId = cornerToMotorId(targetCorner);
      specs.push({ motorId: targetId, dir: 1, limitMm: maxPullMm, paused: false });
      pullMotors.push({ motorId: targetId, corner: targetCorner, role: 'reel', dir: 1, paused: false });

      const addLooseSpool = (corner, role) => {
        const isZeroed = locState.zeroOdometer[corner] != null;
        const mId = cornerToMotorId(corner);
        if (isZeroed) {
          const curLen = Number(estLengths[corner]) || 0;
          const cap = Number(Math.max(0, maxCableLenMm - curLen).toFixed(1));
          if (cap <= 0.5) return;
          specs.push({ motorId: mId, dir: -1, limitMm: Math.min(maxPullMm, cap), paused: false });
          pullMotors.push({ motorId: mId, corner, role, dir: -1, paused: false });
        } else {
          specs.push({ motorId: mId, dir: -1, limitMm: maxPullMm, paused: false });
          pullMotors.push({ motorId: mId, corner, role, dir: -1, paused: false });
        }
      };

      addLooseSpool(oppCorner, 'opposing');
      for (const p2 of LOC_PAIRS) {
        for (const c of p2.corners) {
          if (c === targetCorner || c === oppCorner) continue;
          if (locState.zeroOdometer[c] != null) {
            addLooseSpool(c, 'zeroed');
          }
        }
      }

      locState.pulling = true;
      locState.pullingCorner = targetCorner;
      locState.pullMotors = pullMotors;
      const looseNames = pullMotors.filter((m) => m.dir < 0).map((m) => m.corner).join(', ');
      locState.lastAction = `1:1 pull (${pullSpeedMmS} mm/s): IN +${targetCorner} | OUT -${looseNames}. Stop/resume any spool live (R=reel, L=loose) or press ENTER at hook!`;
      const op = startOp('localize_pull', (signal) => rig.liveLocalizeMove({ specs, feedMmS: pullSpeedMmS }, { signal }));
      op.done.finally(() => {
        if (locState.pullingCorner === targetCorner) {
          locState.pulling = false;
          locState.pullingCorner = null;
          locState.pullMotors = [];
        }
      });
      return sendJson(res, { ok: true, started: true, pullMotors, localization: getLocalizationStatus(fresh) });
    }
    if (p === '/api/localize/speed' && req.method === 'POST') {
      const body = await readBody(req);
      const v = Number(body.feedMmS);
      if (!Number.isFinite(v) || v <= 0) return sendJson(res, { error: 'feedMmS must be > 0' }, 400);
      locState.feedMmS = clamp(v, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
      rig.setLiveFeedMmS(locState.feedMmS);
      locState.lastAction = `Reeling speed set to ${locState.feedMmS} mm/s (applied live).`;
      return sendJson(res, { ok: true, feedMmS: locState.feedMmS, localization: getLocalizationStatus() });
    }
    if (p === '/api/localize/manual' && req.method === 'POST') {
      const body = await readBody(req);
      const dirsIn = body.dirs || {};
      const xyzIn = Array.isArray(body.xyzDir) && body.xyzDir.length === 3
        ? body.xyzDir.map((v) => clamp(Number(v) || 0, -1, 1))
        : [0, 0, 0];
      const anyMotor = Object.values(dirsIn).some((v) => Number(v) !== 0);
      const anyXyz = Math.hypot(xyzIn[0], xyzIn[1], xyzIn[2]) > 0.01;
      const anyActive = anyMotor || anyXyz;
      if (anyActive) {
        needArmed();
        if (locState.pulling) {
          cancelOp();
          locState.pulling = false;
          locState.pullingCorner = null;
          locState.pullMotors = [];
        }
      }
      const feedMmS = body.feedMmS != null
        ? clamp(Number(body.feedMmS), REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S)
        : locState.feedMmS;
      const cleanDirs = {};
      for (const [k, v] of Object.entries(dirsIn)) {
        const d = Number(v) > 0 ? 1 : (Number(v) < 0 ? -1 : 0);
        if (!d) continue;
        const num = Number(k);
        const mId = (Number.isInteger(num) && num >= 1 && num <= 8) ? num : cornerToMotorId(k);
        cleanDirs[mId] = d;
      }
      // Zero-latency startPose lookup from cached robust pose (never block keypress on solver!)
      let startPose = null;
      if (anyXyz) {
        const cachedRob = _tensionCacheVal && _tensionCacheVal.robustPose;
        if (cachedRob && Array.isArray(cachedRob.pos) && Array.isArray(cachedRob.rot)) {
          startPose = { pos: cachedRob.pos, rot: cachedRob.rot };
        } else {
          const stNow = rig.status();
          startPose = { pos: stNow.poseMm, rot: stNow.rotDeg };
        }
      }
      rig.setManualDirs(cleanDirs, feedMmS, anyXyz ? xyzIn : null, startPose);
      if (!anyActive && Object.keys(locState.zeroOdometer).length > 0) {
        setTimeout(() => rig.freshStatus().then((f) => persistSavedLengths(f, { reason: 'manual_drive' })).catch(() => {}), 260);
      }
      return sendJson(res, { ok: true, active: anyActive, dirs: cleanDirs, xyzDir: xyzIn, feedMmS });
    }
    if (p === '/api/localize/pause-motor' && req.method === 'POST') {
      const body = await readBody(req);
      if (!locState.pulling || !locState.pullMotors.length) {
        return sendJson(res, { error: 'No active localization pull running' }, 400);
      }
      const pauseMap = {};
      if (body.role === 'reel' || body.role === 'loose') {
        const wantDir = body.role === 'reel' ? 1 : -1;
        const matching = locState.pullMotors.filter((m) => m.dir === wantDir);
        const targetPaused = typeof body.paused === 'boolean'
          ? body.paused
          : matching.some((m) => !m.paused); // toggle: if any running -> pause all, else resume all
        for (const m of matching) {
          m.paused = targetPaused;
          pauseMap[m.motorId] = targetPaused;
        }
        locState.lastAction = `${targetPaused ? 'Stopped' : 'Resumed'} ${body.role === 'reel' ? 'reeling spool' : 'all loosening spools'} (odometer still tracking).`;
      } else if (body.corner) {
        const pm = locState.pullMotors.find((m) => m.corner === body.corner);
        if (!pm) return sendJson(res, { error: `Corner ${body.corner} is not active in this pull` }, 400);
        const nextPaused = typeof body.paused === 'boolean' ? body.paused : !pm.paused;
        pm.paused = nextPaused;
        pauseMap[pm.motorId] = nextPaused;
        locState.lastAction = `${nextPaused ? 'Stopped' : 'Resumed'} ${pm.corner} (${pm.dir > 0 ? 'IN' : 'OUT'}) while other spools continue.`;
      } else {
        return sendJson(res, { error: 'Provide corner or role ("reel" | "loose")' }, 400);
      }
      rig.setLiveMotorPause(pauseMap);
      return sendJson(res, { ok: true, pauseMap, localization: getLocalizationStatus() });
    }
    if (p === '/api/localize/jog' && req.method === 'POST') {
      needArmed();
      const body = await readBody(req);
      const amt = clamp(Number(body.amountMm) || 0, -40, 40);
      if (!amt) return sendJson(res, { error: 'amountMm non-zero required' }, 400);
      if (locState.pulling) {
        cancelOp();
        locState.pulling = false;
        locState.pullingCorner = null;
        await sleep(60);
      }
      await applyLocalizationHoldPolicy();
      const freshPre = await rig.freshStatus();
      const estLengths = computeCalibratedLengthsFromOdometer(freshPre.odometerMm || {});
      const pair = LOC_PAIRS[locState.pairIndex];
      const targetCorner = body.corner || pair.corners[locState.sideIndex];
      const oppCorner = pair.corners[0] === targetCorner ? pair.corners[1] : pair.corners[0];
      const moves = [{ motorId: cornerToMotorId(targetCorner), mmSigned: amt }];
      if (body.balanceOpposite !== false) {
        moves.push({ motorId: cornerToMotorId(oppCorner), mmSigned: -amt });
        // If jogging IN (+amt), also unroll all already-zeroed non-active cables in lockstep so none pull taut
        if (amt > 0) {
          for (const p2 of LOC_PAIRS) {
            for (const c of p2.corners) {
              if (c === targetCorner || c === oppCorner) continue;
              if (locState.zeroOdometer[c] != null && (Number(estLengths[c]) || 0) < 480) {
                moves.push({ motorId: cornerToMotorId(c), mmSigned: -amt });
              }
            }
          }
        }
      }
      const op = startOp('localize_jog', (signal) => rig.reelCables({ moves, feedMmS: 6 }, { signal }));
      await op.done;
      if (op.status === 'failed') return sendJson(res, { error: op.error || 'jog failed' }, 400);
      const fresh = await rig.freshStatus();
      persistSavedLengths(fresh, { reason: 'localize_jog' });
      locState.lastAction = `Jogged ${targetCorner} by ${amt > 0 ? '+' : ''}${amt} mm (synced unroll on held cables)`;
      return sendJson(res, { ok: true, localization: getLocalizationStatus(fresh) });
    }
    if (p === '/api/localize/stop' && req.method === 'POST') {
      cancelOp();
      locState.pulling = false;
      locState.pullingCorner = null;
      await sleep(50);
      const fresh = await rig.freshStatus().catch(() => rig.status());
      locState.lastAction = 'Paused pull — jog or press Enter to mark hook contact';
      return sendJson(res, { ok: true, localization: getLocalizationStatus(fresh) });
    }
    if (p === '/api/localize/mark' && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const wasPulling = locState.pulling;
      cancelOp();
      rig.setManualDirs({}, locState.feedMmS);
      locState.pulling = false;
      locState.pullingCorner = null;
      locState.pullMotors = [];
      await sleep(wasPulling ? 80 : 40);
      const fresh = await rig.freshStatus();
      const odom = fresh.odometerMm || {};

      // Allow clicking ANY specific corner/motor directly with the mouse, or default to activeCorner
      let markedCorner = body.corner ? normalizeCorner(body.corner) : null;
      let pair = LOC_PAIRS[locState.pairIndex];
      if (markedCorner) {
        const foundPair = LOC_PAIRS.find((pr) => pr.corners.includes(markedCorner));
        if (foundPair) {
          pair = foundPair;
          locState.pairIndex = foundPair.id;
          locState.sideIndex = foundPair.corners[0] === markedCorner ? 0 : 1;
        }
      } else {
        markedCorner = pair.corners[locState.sideIndex];
      }
      const oppCorner = pair.corners[0] === markedCorner ? pair.corners[1] : pair.corners[0];
      locState.zeroOdometer[markedCorner] = Number(odom[markedCorner]) || 0;

      // Immediately lock holding torque on the newly zeroed motor so its step count never slips!
      try {
        await rig.holdMotors({ [cornerToMotorId(markedCorner)]: true });
      } catch {}

      if (locState.zeroOdometer[pair.corners[0]] != null && locState.zeroOdometer[pair.corners[1]] != null) {
        const paidOutOpp = Number((locState.zeroOdometer[oppCorner] - (Number(odom[oppCorner]) || 0)).toFixed(1));
        const exp = pairExpectedDiagonalMm(pair.corners[0], pair.corners[1]);
        locState.pairSpans[pair.id] = {
          measuredTravelMm: paidOutOpp,
          ...(exp || {}),
          diffMm: exp ? Number((paidOutOpp - exp.expectedTravelMm).toFixed(1)) : null,
        };
      }

      const prevPairLabel = pair.label;
      advanceLocalizationCursor();

      if (Object.keys(locState.zeroOdometer).length === 8) {
        await rig.holdAll(true).catch(() => {});
        const lengthsByPulley = computeCalibratedLengthsFromOdometer(odom);
        const cal = await rig.applyCalibratedLengths(lengthsByPulley, { markHomed: true });
        locState.calibrated = {
          ...cal,
          hookOffsetMm: locState.hookOffsetMm,
          pairSpans: { ...locState.pairSpans },
          calibratedAt: new Date().toISOString(),
        };
        try {
          fs.writeFileSync(DIGITAL_TWIN_CAL_PATH, JSON.stringify(locState.calibrated, null, 2) + '\n', 'utf8');
        } catch {}
        locState.lastAction = `ALL 8 MOTORS ZEROED! Digital twin solved at X=${cal.pos[0]} Y=${cal.pos[1]} Z=${cal.pos[2]} mm (RMS ${cal.rmsErrorMm} mm).`;
        const finalSnap = await rig.freshStatus();
        persistSavedLengths(finalSnap);
        return sendJson(res, { ok: true, markedCorner, allDone: true, calibrated: locState.calibrated, localization: getLocalizationStatus(finalSnap) });
      }

      if (armed) await applyLocalizationHoldPolicy();
      const nextFresh = await rig.freshStatus().catch(() => fresh);
      persistSavedLengths(nextFresh);
      const nextSt = getLocalizationStatus(nextFresh);
      locState.lastAction = `Started counting ${markedCorner} (${prevPairLabel}, locked). Active pair: ${nextSt.activePairLabel} (↑↓ ${nextSt.activeCorner} · ←→ ${nextSt.opposingCorner}).`;
      return sendJson(res, { ok: true, markedCorner, allDone: false, localization: nextSt });
    }
    if (p === '/api/localize/home' && req.method === 'POST') {
      needArmed();
      if (Object.keys(locState.zeroOdometer).length < 8) {
        return sendJson(res, { error: 'Complete all 4 cable pairs first before returning to calibrated center.' }, 400);
      }
      const op = startOp('localize_go_home', (signal) => rig.moveTo(rig.homePos.slice(), [0, 0, 0], { speedMmS: 20, signal }));
      await op.done;
      if (op.status === 'failed') return sendJson(res, { error: op.error || 'go home failed' }, 400);
      const moved = op.result;
      const fresh = await rig.freshStatus();
      persistSavedLengths(fresh, { reason: 'localize_home' });
      locState.lastAction = `Returned to calibrated digital-twin center X=${moved.pos[0].toFixed(1)} Y=${moved.pos[1].toFixed(1)} Z=${moved.pos[2].toFixed(1)} mm.`;
      return sendJson(res, { ok: true, moved, localization: getLocalizationStatus(fresh) });
    }
    if (p === '/api/camera.mjpg') return proxyHubStream(req, res, '/api/cam.mjpg');
    if (p === '/api/ipad.mjpg') return proxyHubStream(req, res, '/api/cam2.mjpg');
    if (p === '/api/camera/frame.jpg') {
      try {
        const jpeg = await fetchSingleJpeg('/api/cam/frame.jpg', 2000).catch(() => fetchHubFrame(3500));
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
        return res.end(jpeg);
      } catch (e) {
        return sendJson(res, { error: e.message }, 503);
      }
    }
    if (p === '/api/ipad/frame.jpg') {
      try {
        const jpeg = await fetchSingleJpeg('/api/cam2/frame.jpg', 2000);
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
      if (armed && locState.active) {
        await applyLocalizationHoldPolicy().catch(() => {});
      }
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
  await restoreSavedLengthsOnBoot();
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
  try {
    const finalSnap = await rig.freshStatus().catch(() => rig.status());
    persistSavedLengths(finalSnap, { reason: 'shutdown' });
  } catch {}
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
