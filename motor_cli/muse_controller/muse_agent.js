'use strict';

// Single-Agent Direct Robot Controller powered solely by Meta Muse Ember 1.1 (OpenRouter).
// Receives live downward phone camera JPEG + live IMU + complete live TMC2209 motor driver
// telemetry (StallGuard4 tension, SG_RESULT, IRUN/IHOLD, MRES, StealthChop2, fault flags)
// and directly outputs motor commands (`reel_cables`, `move_pose_delta`, `probe_tension`, `hold_motors`, `done`).

const fs = require('node:fs');
const path = require('node:path');
const { loadKinematicsConfig, inverseKinematics, clamp } = require('../cdpr_kinematics');
const { MOTOR_SPECS } = require('../decision_leveler/decision_client');

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-6.2-sol';
const KIN_CFG = loadKinematicsConfig();

const ENV_SEARCH_PATHS = [
  path.join(__dirname, '.env'),
  path.resolve(__dirname, '..', 'dual_system_controller', '.env'),
];

function readEnvVar(names) {
  for (const p of ENV_SEARCH_PATHS) {
    try {
      const txt = fs.readFileSync(p, 'utf8');
      for (const line of txt.split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        for (const name of names) {
          const m = new RegExp(`^\\s*${name}\\s*=\\s*(.*)\\s*$`).exec(line);
          if (m) {
            const val = m[1].replace(/^["']|["']$/g, '').trim();
            if (val) return val;
          }
        }
      }
    } catch {}
  }
  return '';
}

function resolveOpenRouterKey(overrideKey = '') {
  return String(
    overrideKey ||
    process.env.OPENROUTER_API_KEY ||
    readEnvVar(['OPENROUTER_API_KEY']) ||
    ''
  ).trim();
}

function resolveOpenRouterModel(overrideModel = '') {
  return String(overrideModel || DEFAULT_MODEL).trim();
}

function tensionPctToTargetSg(pct) {
  const p = clamp(Number(pct ?? 50), 0, 100);
  // TMC2209 StallGuard4 is inverse to load: 0% (soft) = SG 200, 50% (snug) = SG 130, 100% (firm tight) = SG 60
  return Math.round(200 - (p / 100) * 140);
}

function sgToTensionPct(sg) {
  if (sg == null || !Number.isFinite(Number(sg)) || Number(sg) <= 0) return null;
  return clamp(Math.round(((200 - Number(sg)) / 140) * 100), 0, 100);
}

// Compute exact cable length delta (mm, + = reel IN, - = let OUT) for any 6-DOF pose/rotation change
// using the hardware-verified OnePlus 8 IMU sign convention (kinRoll = -imuRoll, kinPitch = +imuPitch).
function computePoseDeltaMovesMm(curPoseMm, curImuRoll, curImuPitch, deltaPoseMm, deltaRotImuDeg) {
  const curPos = (curPoseMm || [0, 0, 132.5]).map(Number);
  const dPos = (deltaPoseMm || [0, 0, 0]).map((v) => clamp(Number(v) || 0, -25, 25));
  const dRot = (deltaRotImuDeg || [0, 0, 0]).map((v) => clamp(Number(v) || 0, -15, 15));

  const tgtPos = [
    clamp(curPos[0] + dPos[0], -45, 45),
    clamp(curPos[1] + dPos[1], -45, 45),
    clamp(curPos[2] + dPos[2], 55, 215),
  ];
  const curRotKin = [-Number(curImuRoll || 0), Number(curImuPitch || 0), 0];
  const tgtRotKin = [-(Number(curImuRoll || 0) + dRot[0]), Number(curImuPitch || 0) + dRot[1], dRot[2]];

  const ikCur = inverseKinematics({ pos: curPos, rot: curRotKin }, KIN_CFG);
  const ikTgt = inverseKinematics({ pos: tgtPos, rot: tgtRotKin }, KIN_CFG);

  return MOTOR_SPECS.map((m) => ({
    motorId: m.id,
    corner: m.corner,
    mm: Number((ikCur[m.corner].lengthMm - ikTgt[m.corner].lengthMm).toFixed(2)),
  }));
}

function extractJsonObject(text) {
  const s = String(text || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const cand = fenced ? fenced[1].trim() : s;
  const first = cand.indexOf('{');
  const last = cand.lastIndexOf('}');
  if (first >= 0 && last > first) return JSON.parse(cand.slice(first, last + 1));
  return JSON.parse(cand);
}

function buildMessages({
  userGoal,
  poseMm,
  imu,
  motors,
  tensionSummary,
  targetTensionPct,
  maxStepMm,
  feedMmS,
  imageBase64,
  recentHistory = [],
  stepNum = 1,
}) {
  const targetSg = tensionPctToTargetSg(targetTensionPct);
  const levelHintMoves = computePoseDeltaMovesMm(
    poseMm,
    imu.roll,
    imu.pitch,
    [0, 0, 0],
    [-Number(imu.roll || 0), -Number(imu.pitch || 0), 0]
  );
  const hintMap = Object.fromEntries(levelHintMoves.map((x) => [x.motorId, x.mm]));

  const motorTable = (motors || []).map((m) => {
    const sg = m.sgResult != null && m.sgResult > 0 ? m.sgResult : null;
    const tPct = sgToTensionPct(sg);
    const tBiasMm = sg != null && Math.abs(sg - targetSg) > 10
      ? Number(clamp((sg - targetSg) * 0.032, -2.5, 2.5).toFixed(2))
      : 0;
    const faults = ['otpw', 'ot', 's2ga', 's2gb', 'ola', 'olb'].filter((f) => m[f]);
    return {
      motorId: m.id,
      corner: m.corner,
      layer: m.layer,
      uart: m.uart || 'UART_OK',
      mres: m.mres,
      irun: m.irun,
      ihold: m.ihold,
      stealth: m.stealth,
      held: m.held,
      sgResult: sg,
      tensionPct: tPct,
      tensionBiasMm: tBiasMm,
      levelToZeroHintMm: hintMap[m.id] ?? 0,
      odometerMm: m.odometerMm ?? 0,
      faults,
    };
  });

  const systemPrompt = [
    'You are OpenAI GPT-6.2 Sol, the DIRECT autonomous controller for an 8-cable CDPR (Cable-Driven Parallel Robot) holding a OnePlus 8 phone cradle.',
    'You directly read the live downward phone camera image, live IMU telemetry, and all 8 TMC2209 motor drivers (including live StallGuard4 tension sensors), and you directly issue motor commands each turn to achieve the user goal.',
    '',
    'CONTINUOUS NEVER-STOPPING OPTIMIZATION & IMPROVISATION MODE:',
    '- This loop NEVER terminates on its own — ONLY the human operator stops it. NEVER set `"done": true` to quit.',
    '- Continuously optimize and improvise: inspect recentHistory to see whether your previous moves actually improved IMU roll/pitch, crossmark centering, and 8-motor tension balance.',
    '- If a previous move did NOT improve error (or made tilt/tension worse), IMPROVISE a new strategy: change step sizes, lift higher (+Z) to widen camera view, probe tensions (`probe_tension`), move individual cables asymmetrically (`reel_cables`) to break symmetry/slack, or ease overly tight opposing cables.',
    '- Even once leveled & centered over the blue ring with crossmark at target tension, keep watching and gently micro-correcting any drift, tension imbalance, or external disturbance (`wait` only briefly when completely dialed in).',
    '1. LOCATE CROSSMARK FIRST: Inspect the attached downward camera image for the blue ring with a crossmark on the bottom beam.',
    '   * If the blue ring with the crossmark is NOT immediately visible (e.g. cradle is too low / narrow field of view or tilted away), FIRST reel the cradle HIGHER (+Z, e.g. `move_pose_delta` with `deltaPoseMm: [0, 0, +18]` and `deltaRotDeg: [-roll, -pitch, 0]`, or reel TOP motors M1,M4,M6,M8 IN while letting BOT motors M2,M3,M5,M7 OUT) AND level the phone flat (`roll → 0°, pitch → 0°`) until the camera widens its view and spots the blue ring with the crossmark (safe Z ceiling: 215 mm).',
    '2. LEVEL FLAT: Keep the phone flat facing straight down (`|rollDeg| <= 1.5°`, `|pitchDeg| <= 1.5°`, `gz ≈ +9.81`).',
    '3. CENTER ON CROSSMARK: Once visible and level, shift X/Y so the blue ring with crossmark is centered in the downward camera view.',
    '4. EQUALIZE TENSION: Keep all 8 cables evenly tensioned near the operator target tension slider.',
    '',
    'HARDWARE-VERIFIED GEOMETRY & SIGN CONVENTIONS (ALL 8 MOTORS HAVE IDENTICAL SETTINGS: 1/8 microstep, intpol=1, StealthChop2, IRUN=16, IHOLD=16, sgThresh=80):',
    '- Anchor box: X in [-112.5, +112.5] mm, Y in [-160, +160] mm, Z=0 (BOT hooks) to Z=270 (TOP hooks). Center: [0, 0, 132.5] mm.',
    '- Phone sits FLAT (screen UP, rear camera pointing straight DOWN -Z toward bottom beams and the blue ring with a cross).',
    '- Motor IDs (sign convention: positive `mm` = REEL IN / shorten / tighten cable; negative `mm` = LET OUT / lengthen / loosen cable):',
    '  * M1=TOP_BR (+X,+Y,TOP)  | M2=BOT_BR (+X,+Y,BOT)',
    '  * M3=BOT_BL (-X,+Y,BOT)  | M4=TOP_BL (-X,+Y,TOP)',
    '  * M5=BOT_FR (+X,-Y,BOT)  | M6=TOP_FR (+X,-Y,TOP)',
    '  * M7=BOT_FL (-X,-Y,BOT)  | M8=TOP_FL (-X,-Y,TOP)',
    '- HARDWARE-VERIFIED ONEPLUS 8 IMU SIGNS (CRITICAL — DO NOT INVERT):',
    '  * rollDeg < 0 (gx < 0) => RIGHT side (FR, BR) is HIGHER, LEFT side (FL, BL) is LOWER. To level toward 0°: LOWER RIGHT (M1-, M6-, M2+, M5+) and LIFT LEFT (M4+, M8+, M3-, M7-).',
    '  * rollDeg > 0 (gx > 0) => LEFT side (FL, BL) is HIGHER, RIGHT side (FR, BR) is LOWER. To level toward 0°: LIFT RIGHT (M1+, M6+, M2-, M5-) and LOWER LEFT (M4-, M8-, M3+, M7+).',
    '  * pitchDeg > 0 (gy > 0) => BACK side (BL, BR, camera end) is HIGHER, FRONT side (FL, FR) is LOWER. To level toward 0°: LOWER BACK (M1-, M4-, M2+, M3+) and LIFT FRONT (M6+, M8+, M5-, M7-).',
    '  * pitchDeg < 0 (gy < 0) => FRONT side (FL, FR) is HIGHER, BACK side (BL, BR) is LOWER.',
    '- HARDWARE-VERIFIED DOWNWARD CAMERA AXES (720x405 landscape frame, ~100 mm wide x ~58 mm tall):',
    '  * Blue ring with cross appearing RIGHT of image center -> shift cradle -X (decrease X). LEFT of center -> shift +X.',
    '  * Blue ring with cross appearing ABOVE image center -> shift cradle -Y (decrease Y). BELOW center -> shift +Y.',
    '- TMC2209 STALLGUARD4 TENSION SENSING:',
    '  * Lower SG_RESULT = TIGHTER cable; Higher SG_RESULT = LOOSER cable.',
    `  * Operator Target Tension = ${Math.round(targetTensionPct)}% (target SG ≈ ${targetSg}).`,
    '  * Each motor entry provides `levelToZeroHintMm` (exact mm to reach roll=0°, pitch=0°) AND `tensionBiasMm` (+ to tighten loose cable, - to ease overly tight cable toward the slider target).',
    '  * Combine leveling + centering + tension equalization cleanly: if all 8 cables are too tight (e.g. 95% vs 50% target), add a small uniform negative mm (let out) while leveling; if some cables are looser than others, pull looser cables slightly more IN so all 8 converge to equal tension!',
    '',
    'AVAILABLE COMMANDS (respond ONLY with valid compact JSON):',
    '1. `reel_cables` — directly run any subset (1..8) of motors by signed `mm` (+ reel IN, - let OUT):',
    '   { "thought": "...", "done": false, "action": { "type": "reel_cables", "moves": [{ "motorId": 1, "mm": -3.2 }, ...], "feedMmS": 28 } }',
    '2. `move_pose_delta` — smooth 8-cable IK delta in [dx, dy, dz] mm and IMU [dRoll, dPitch, dYaw] deg (with optional uniform `tensionTrimMm` added to all 8):',
    '   { "thought": "...", "done": false, "action": { "type": "move_pose_delta", "deltaPoseMm": [0, 0, 0], "deltaRotDeg": [-5, 3, 0], "tensionTrimMm": 0, "feedMmS": 28 } }',
    '3. `probe_tension` — zero-net-motion ±1.5 mm sniff across all 8 motors to refresh live StallGuard4 readings:',
    '   { "thought": "...", "done": false, "action": { "type": "probe_tension" } }',
    '4. `hold_motors` — lock or free specific motors or all 8:',
    '   { "thought": "...", "done": false, "action": { "type": "hold_motors", "all": true } }',
    '5. `wait` — brief pause to re-observe live camera/IMU when already dead-flat, centered on the crossmark, and tension-balanced (loop continues watching):',
    '   { "thought": "...", "done": false, "action": { "type": "wait" } }',
    '',
    `STEP LIMIT: Keep every individual motor move within [-${maxStepMm}, +${maxStepMm}] mm per turn (default feed ${feedMmS} mm/s). Always prefer ` +
    '`reel_cables` when equalizing individual motor tensions alongside leveling, or `move_pose_delta` for pure pose/camera shifts.',
  ].join('\n');

  const stateObj = {
    stepNum,
    userGoal,
    targetTensionPct: Math.round(targetTensionPct),
    targetSg,
    maxStepMm,
    defaultFeedMmS: feedMmS,
    poseMm: (poseMm || [0, 0, 132.5]).map((v) => Number(Number(v).toFixed(2))),
    imu: {
      rollDeg: Number((imu?.roll ?? 0).toFixed(2)),
      pitchDeg: Number((imu?.pitch ?? 0).toFixed(2)),
      yawDeg: Number((imu?.yaw ?? 0).toFixed(1)),
      gravity: [imu?.gx ?? 0, imu?.gy ?? 0, imu?.gz ?? 9.81],
      gyroDegS: [imu?.rx ?? 0, imu?.ry ?? 0, imu?.rz ?? 0],
    },
    tensionSummary,
    motors: motorTable,
    recentHistory: recentHistory.slice(-6).map((h) => ({
      step: h.step,
      actionType: h.actionType,
      summary: h.summary,
      beforeImu: h.beforeImu,
      afterImu: h.afterImu,
      afterAvgTensionPct: h.afterAvgTensionPct,
    })),
  };

  const textBody = JSON.stringify(stateObj, null, 2);
  const userContent = imageBase64
    ? [
        { type: 'text', text: textBody + '\n\nAttached: LIVE downward phone camera JPEG (screen UP, camera pointing straight down -Z).' },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
      ]
    : textBody;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
}

function sanitizeDecision(raw, maxStepMm = 5.0, defaultFeedMmS = 28) {
  const obj = (raw && typeof raw === 'object') ? raw : {};
  const thought = String(obj.thought || '').trim();
  const done = Boolean(obj.done) || obj.action?.type === 'done';
  const act = (obj.action && typeof obj.action === 'object') ? obj.action : { type: done ? 'done' : 'wait' };
  const type = done ? 'done' : String(act.type || 'wait').trim();
  const feedMmS = clamp(Number(act.feedMmS) || defaultFeedMmS, 6, 55);

  if (type === 'reel_cables') {
    const rawMoves = Array.isArray(act.moves) ? act.moves : [];
    const seen = new Set();
    const moves = [];
    for (const mv of rawMoves) {
      const id = Math.round(Number(mv.motorId ?? mv.id));
      const mm = Number(mv.mm ?? mv.mmSigned ?? 0);
      if (id < 1 || id > 8 || seen.has(id) || !Number.isFinite(mm)) continue;
      const clampedMm = Number(clamp(mm, -maxStepMm, maxStepMm).toFixed(2));
      if (Math.abs(clampedMm) >= 0.2) {
        seen.add(id);
        moves.push({ motorId: id, mm: clampedMm });
      }
    }
    return { thought, done: false, action: { type: 'reel_cables', moves, feedMmS } };
  }

  if (type === 'move_pose_delta') {
    const dp = Array.isArray(act.deltaPoseMm) && act.deltaPoseMm.length === 3
      ? act.deltaPoseMm.map((v) => clamp(Number(v) || 0, -20, 20))
      : [0, 0, 0];
    const dr = Array.isArray(act.deltaRotDeg) && act.deltaRotDeg.length === 3
      ? act.deltaRotDeg.map((v) => clamp(Number(v) || 0, -15, 15))
      : [0, 0, 0];
    const tensionTrimMm = clamp(Number(act.tensionTrimMm) || 0, -maxStepMm, maxStepMm);
    return { thought, done: false, action: { type: 'move_pose_delta', deltaPoseMm: dp, deltaRotDeg: dr, tensionTrimMm, feedMmS } };
  }

  if (type === 'probe_tension') {
    return { thought, done: false, action: { type: 'probe_tension' } };
  }

  if (type === 'hold_motors') {
    return {
      thought,
      done: false,
      action: {
        type: 'hold_motors',
        all: act.all !== undefined ? Boolean(act.all) : undefined,
        byMotor: (act.byMotor && typeof act.byMotor === 'object') ? act.byMotor : undefined,
      },
    };
  }

  return { thought, done, action: { type: done ? 'done' : 'wait' } };
}

async function callMuseEmberStep(params) {
  const apiKey = resolveOpenRouterKey(params.apiKey);
  let model = resolveOpenRouterModel(params.model);
  if (!apiKey) {
    const err = new Error('Missing OPENROUTER_API_KEY. Paste it in Settings (saved locally to gitignored .env).');
    err.code = 'missing_openrouter_key';
    throw err;
  }

  let effort = ['none', 'minimal', 'low', 'medium', 'high'].includes(String(params.reasoningEffort || '').toLowerCase())
    ? String(params.reasoningEffort).toLowerCase()
    : 'low';
  const tokenBudgetFor = (eff) => (eff === 'high' ? 16384 : eff === 'medium' ? 8192 : 4096);

  let includeImage = Boolean(params.imageBase64);
  let res, rawText, json, latencyMs, parsed;
  for (let attempt = 0; attempt < 3; attempt++) {
    const messages = buildMessages({ ...params, imageBase64: includeImage ? params.imageBase64 : null });
    const t0 = Date.now();
    res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://127.0.0.1:8795',
        'X-Title': 'CDPR Muse Ember 1.1 Direct Controller',
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: tokenBudgetFor(effort),
        response_format: { type: 'json_object' },
        reasoning: { effort },
        usage: { include: true },
      }),
      signal: params.signal ? AbortSignal.any([params.signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000),
    });
    latencyMs = Date.now() - t0;
    rawText = await res.text();
    json = null;
    try { json = JSON.parse(rawText); } catch {}
    if (!res.ok) {
      const msg = json?.error?.message || rawText.slice(0, 300) || `HTTP ${res.status}`;
      if (/:free$/i.test(model) && /unavailable for free/i.test(msg)) {
        model = model.replace(/:free$/i, '');
        continue;
      }
      if (includeImage && /image|vision|multimodal|content|invalid|support|media/i.test(msg)) {
        includeImage = false;
        continue;
      }
      const err = new Error(`OpenRouter (${model}): ${msg}`);
      err.status = res.status;
      throw err;
    }

    const choice0 = json?.choices?.[0];
    const content = choice0?.message?.content || '';
    const finish = choice0?.finish_reason || '';
    try {
      if (!content.trim()) throw new Error(`empty content (finish_reason=${finish || 'unknown'})`);
      parsed = extractJsonObject(content);
      break;
    } catch (parseErr) {
      if (attempt < 2) {
        // If thinking tokens exhausted max_tokens (finish_reason=length) or truncated JSON, step down effort and retry once
        if (finish === 'length' && effort === 'high') effort = 'medium';
        else if (finish === 'length' && effort === 'medium') effort = 'low';
        else if (effort === 'low' && finish === 'length') effort = 'minimal';
        continue;
      }
      throw new Error(`Model (${model}) returned invalid/truncated JSON (${parseErr.message}; finish=${finish}; len=${content.length})`);
    }
  }

  const decision = sanitizeDecision(parsed, params.maxStepMm || 5.0, params.feedMmS || 28);

  const u = json?.usage || {};
  const tokensIn = Number(u.prompt_tokens || 0);
  const tokensOut = Number(u.completion_tokens || 0);
  const totalTokens = Number(u.total_tokens || (tokensIn + tokensOut));
  const hasExact = typeof u.cost === 'number' && Number.isFinite(u.cost);
  const costUsd = hasExact ? u.cost : (tokensIn * 0.20 + tokensOut * 0.60) / 1e6;

  return {
    model,
    latencyMs,
    hasImage: includeImage,
    decision,
    costInfo: {
      usd: Number(costUsd.toFixed(6)),
      exact: hasExact,
      tokensIn,
      tokensOut,
      totalTokens,
      pricingNote: hasExact ? 'openrouter-exact' : 'est',
    },
  };
}

module.exports = {
  DEFAULT_MODEL,
  resolveOpenRouterKey,
  resolveOpenRouterModel,
  tensionPctToTargetSg,
  sgToTensionPct,
  computePoseDeltaMovesMm,
  callMuseEmberStep,
};
