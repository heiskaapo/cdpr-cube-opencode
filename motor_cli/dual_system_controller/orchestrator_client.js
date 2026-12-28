'use strict';

// System 1 (Slow / Long-Horizon Orchestrator): Meta Muse Ember 1.1 via OpenRouter.
// Plans multi-step robot strategy from the user's goal + starting tensioned-center IMU/pose
// and dynamically authors the exact Google Gemini Decisions 2 API multiple-choice `questions`
// dictionary that System 2 runs in its high-frequency motor control loop.

const fs = require('node:fs');
const path = require('node:path');
const { MOTOR_SPECS } = require('../decision_leveler/decision_client');
const { clamp } = require('../cdpr_kinematics');

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_OPENROUTER_MODEL = process.env.OPENROUTER_DEFAULT_MODEL || 'meta/muse-ember-1.1';

const LOCAL_ENV_PATH = path.join(__dirname, '.env');

function readEnvVarFromFile(filePath, names) {
  try {
    const txt = fs.readFileSync(filePath, 'utf8');
    for (const line of txt.split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith('#')) continue;
      for (const name of names) {
        const re = new RegExp(`^\\s*${name}\\s*=\\s*(.*)\\s*$`);
        const m = re.exec(line);
        if (m) {
          const val = m[1].replace(/^["']|["']$/g, '').trim();
          if (val) return val;
        }
      }
    }
  } catch {}
  return '';
}

function resolveOpenRouterKey(overrideKey = '') {
  return String(
    overrideKey ||
    process.env.OPENROUTER_API_KEY ||
    readEnvVarFromFile(LOCAL_ENV_PATH, ['OPENROUTER_API_KEY']) ||
    ''
  ).trim();
}

function resolveOpenRouterModel(overrideModel = '') {
  return String(
    overrideModel ||
    process.env.OPENROUTER_DEFAULT_MODEL ||
    readEnvVarFromFile(LOCAL_ENV_PATH, ['OPENROUTER_DEFAULT_MODEL']) ||
    DEFAULT_OPENROUTER_MODEL
  ).trim();
}

function tensionPctToTargetSg(pct) {
  const p = clamp(Number(pct ?? 50), 0, 100);
  // TMC2209 StallGuard4 is inverse to load: 0% (soft/loose) = SG 200, 50% (snug) = SG 130, 100% (firm tight) = SG 60
  return Math.round(200 - (p / 100) * 140);
}

// Build clean default Decisions 2 questions tailored to any 6-DOF subgoal (targetPos, targetRot) + target cable tension
function buildSubgoalDecisionQuestions({
  subgoalDescription,
  targetPoseMm = [0, 0, 132.5],
  targetRotDeg = [0, 0, 0],
  toleranceDeg = 1.5,
  toleranceMm = 4.0,
  targetTensionPct = 50,
  topOnly = false,
}) {
  const [tx, ty, tz] = targetPoseMm.map((v) => Number(v) || 0);
  const [tr, tp, tyw] = targetRotDeg.map((v) => Number(v) || 0);
  const targetSg = tensionPctToTargetSg(targetTensionPct);

  const questions = {
    goal_reached: {
      type: 'noul',
      instructions:
        `Subgoal: "${subgoalDescription}". Target pose=[${tx.toFixed(1)}, ${ty.toFixed(1)}, ${tz.toFixed(1)}] mm (tol ±${toleranceMm.toFixed(1)} mm), ` +
        `target rot=[roll=${tr.toFixed(1)}°, pitch=${tp.toFixed(1)}°, yaw=${tyw.toFixed(1)}°] (tol ±${toleranceDeg.toFixed(1)}°), ` +
        `target cable tension=${Math.round(targetTensionPct)}% (SG≈${targetSg}, equal across all 8 motors within ±15%). ` +
        `Is this subgoal currently reached with balanced cable tension?`,
    },
    tension_balanced: {
      type: 'noul',
      instructions:
        `Inspect the live StallGuard4 tension readings for all 8 motors vs target ${Math.round(targetTensionPct)}% (SG≈${targetSg}; remember lower SG = tighter). ` +
        `Are all 8 cables reasonably equalized near the target tension (spread <= 20% and no cable slack)?`,
    },
    step_scale: {
      type: 'score',
      instructions: 'Rate how large the corrective motor step should be on this tick to level and equalize cable tensions quickly without overshoot.',
      criteria: [
        '0 = subgoal reached and tensions balanced, do not move (0 mm)',
        '1 = tiny fine trim needed (tilt < 2.5 deg and small tension difference)',
        '2 = medium corrective step needed (tilt 2.5 to 7 deg or moderate tension mismatch)',
        '3 = coarse brisk step needed (tilt > 7 deg or large slack/tension mismatch)',
      ],
    },
  };

  for (const m of MOTOR_SPECS) {
    const isTop = m.layer === 'TOP';
    const disabledNote = (!isTop && topOnly)
      ? ' TOP-4 ONLY mode is active: you MUST choose "hold" for this BOT motor.'
      : '';
    questions[`motor_M${m.id}_${m.corner}`] = {
      type: 'choice',
      instructions:
        `For subgoal "${subgoalDescription}" + target tension ${Math.round(targetTensionPct)}% (SG≈${targetSg}), inspect Motor M${m.id} (${m.corner}, ${m.label}) ` +
        `telemetry: its kinematic leveling delta (desired_reel_in_mm), live StallGuard4 tension (liveTension% / SG), and combined_reel_in_mm. ` +
        `Equalize tension across all 8 motors while leveling: loose cables (tension < target, SG > ${targetSg}) favor reel_in; overly tight cables (tension > target, SG < ${targetSg}) favor let_out.` +
        disabledNote,
      criteria: {
        reel_in: `Run M${m.id} (${m.corner}) reeling IN (shortening/tightening cable) because combined_reel_in_mm > +0.5 mm (needs lift/pull or is looser than target ${Math.round(targetTensionPct)}%).`,
        hold: `Do NOT run M${m.id} (${m.corner}) on this tick (within deadband, subgoal reached and tension matched, or disabled).`,
        let_out: `Run M${m.id} (${m.corner}) letting OUT (lengthening/loosening cable) because combined_reel_in_mm < -0.5 mm (needs lowering/release or is tighter than target ${Math.round(targetTensionPct)}%).`,
      },
    };
  }

  return questions;
}

function extractJsonObject(text) {
  const s = String(text || '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const candidate = fenced ? fenced[1].trim() : s;
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first >= 0 && last > first) {
    return JSON.parse(candidate.slice(first, last + 1));
  }
  return JSON.parse(candidate);
}

// Validate & strictly enforce Google Gemini Decisions 2 API question schema so System 2 never faults.
function validateAndRepairPlan(rawPlan, fallbackCenter = [0, 0, 132.5], targetTensionPct = 50) {
  const p = (rawPlan && typeof rawPlan === 'object') ? rawPlan : {};
  const targetPoseMm = Array.isArray(p.targetPoseMm) && p.targetPoseMm.length === 3
    ? [
        clamp(Number(p.targetPoseMm[0]) || 0, -45, 45),
        clamp(Number(p.targetPoseMm[1]) || 0, -45, 45),
        clamp(Number(p.targetPoseMm[2]) || fallbackCenter[2], 55, 215),
      ]
    : fallbackCenter.slice();
  const targetRotDeg = Array.isArray(p.targetRotDeg) && p.targetRotDeg.length === 3
    ? [
        clamp(Number(p.targetRotDeg[0]) || 0, -18, 18),
        clamp(Number(p.targetRotDeg[1]) || 0, -18, 18),
        clamp(Number(p.targetRotDeg[2]) || 0, -20, 20),
      ]
    : [0, 0, 0];

  const cp = (p.controlParams && typeof p.controlParams === 'object') ? p.controlParams : {};
  const controlParams = {
    maxStepMm: clamp(Number(cp.maxStepMm) || 4.5, 0.6, 8.0),
    toleranceDeg: clamp(Number(cp.toleranceDeg) || 1.5, 0.5, 5.0),
    toleranceMm: clamp(Number(cp.toleranceMm) || 4.0, 1.5, 15.0),
    maxTicksBeforeReplan: clamp(Math.round(Number(cp.maxTicksBeforeReplan) || 14), 4, 25),
    topOnly: Boolean(cp.topOnly),
  };

  const subgoalDescription = String(p.subgoalDescription || 'Center, level, and equalize cable tensions').trim();
  const defaults = buildSubgoalDecisionQuestions({
    subgoalDescription,
    targetPoseMm,
    targetRotDeg,
    toleranceDeg: controlParams.toleranceDeg,
    toleranceMm: controlParams.toleranceMm,
    targetTensionPct,
    topOnly: controlParams.topOnly,
  });

  const rawQ = (p.decisionQuestions && typeof p.decisionQuestions === 'object') ? p.decisionQuestions : {};
  const cleanQ = {};

  // 1. goal_reached (noul)
  cleanQ.goal_reached = (rawQ.goal_reached && rawQ.goal_reached.type === 'noul' && typeof rawQ.goal_reached.instructions === 'string' && rawQ.goal_reached.instructions.length > 10)
    ? { type: 'noul', instructions: rawQ.goal_reached.instructions.slice(0, 600) }
    : defaults.goal_reached;

  // 2. tension_balanced (noul)
  cleanQ.tension_balanced = (rawQ.tension_balanced && rawQ.tension_balanced.type === 'noul' && typeof rawQ.tension_balanced.instructions === 'string' && rawQ.tension_balanced.instructions.length > 10)
    ? { type: 'noul', instructions: rawQ.tension_balanced.instructions.slice(0, 600) }
    : defaults.tension_balanced;

  // 3. step_scale (score with array criteria)
  cleanQ.step_scale = (
    rawQ.step_scale &&
    rawQ.step_scale.type === 'score' &&
    typeof rawQ.step_scale.instructions === 'string' &&
    Array.isArray(rawQ.step_scale.criteria) &&
    rawQ.step_scale.criteria.length >= 2
  )
    ? {
        type: 'score',
        instructions: rawQ.step_scale.instructions.slice(0, 600),
        criteria: rawQ.step_scale.criteria.slice(0, 5).map((s) => String(s).slice(0, 200)),
      }
    : defaults.step_scale;

  // 4. All 8 motor choice questions (exact keys + exact choices reel_in | hold | let_out)
  let customMotorQuestions = 0;
  for (const m of MOTOR_SPECS) {
    const key = `motor_M${m.id}_${m.corner}`;
    const q = rawQ[key];
    const hasCriteria = q && q.type === 'choice' && q.criteria &&
      typeof q.criteria.reel_in === 'string' &&
      typeof q.criteria.hold === 'string' &&
      typeof q.criteria.let_out === 'string' &&
      typeof q.instructions === 'string' && q.instructions.length > 8;
    if (hasCriteria) {
      cleanQ[key] = {
        type: 'choice',
        instructions: q.instructions.slice(0, 500),
        criteria: {
          reel_in: q.criteria.reel_in.slice(0, 240),
          hold: q.criteria.hold.slice(0, 240),
          let_out: q.criteria.let_out.slice(0, 240),
        },
      };
      customMotorQuestions++;
    } else {
      cleanQ[key] = defaults[key];
    }
  }

  return {
    taskComplete: Boolean(p.taskComplete),
    planSummary: String(p.planSummary || subgoalDescription).trim(),
    subgoalId: String(p.subgoalId || `subgoal_${Date.now()}`).trim(),
    subgoalDescription,
    targetPoseMm,
    targetRotDeg,
    controlParams,
    decisionQuestions: cleanQ,
    questionStats: {
      totalQuestions: Object.keys(cleanQ).length,
      authoredByMuseEmber: customMotorQuestions,
    },
  };
}

function buildMuseEmberMessages({
  userGoal,
  startAnchor,
  poseMm,
  imu,
  cableLengthsMm,
  tensionSummary = null,
  targetTensionPct = 50,
  imageBase64 = null,
  previousPlan,
  completedSubgoals = [],
  recentTicks = [],
  replanReason = 'initial_plan',
}) {
  const systemPrompt = [
    'You are SYSTEM 1 (Long-Horizon Orchestrator: Meta Muse Ember) for an 8-cable CDPR (Cable-Driven Parallel Robot) holding a phone cradle.',
    'You NEVER command raw step pulses directly. Instead, you think long-horizon to decompose the user goal into safe sequential subgoals, AND you author the exact multiple-choice question sheet (`decisionQuestions`) for SYSTEM 2 (Google Gemini Decisions 2 API), which runs a high-frequency closed loop choosing which of the 8 motors run (`reel_in`, `hold`, or `let_out`) on each tick.',
    '',
    'ROBOT GEOMETRY & SIGN CONVENTIONS (Z-up, mm, deg — HARDWARE VERIFIED ON ONEPLUS 8):',
    '- Anchor box: X in [-112.5, +112.5], Y in [-160, +160], Z=0 (BOT hooks) to Z=270 (TOP hooks).',
    '- Safe workspace center: [0, 0, 132.5] mm. Safe travel bounds: X in [-45, +45], Y in [-45, +45], Z in [60, 210], roll/pitch in [-15, +15] deg.',
    '- Phone is mounted FLAT (screen UP, rear camera pointing straight DOWN -Z toward the bottom rails and blue ring with cross).',
    '- Primary objective for leveling/centering: keep the phone flat facing straight DOWN (rollDeg -> 0°, pitchDeg -> 0°, gz ≈ +9.81) AND center the downward camera view directly over the blue ring with a cross on the bottom beam.',
    '- HARDWARE-VERIFIED IMU SIGN CONVENTION (CRITICAL — DO NOT INVERT):',
    '  * rollDeg < 0 (gx < 0) => RIGHT side (+X: FR, BR) is HIGHER, LEFT side (-X: FL, BL) is LOWER. To level: LOWER RIGHT (M1 TOP_BR let_out, M6 TOP_FR let_out, M2 BOT_BR reel_in, M5 BOT_FR reel_in) and LIFT LEFT (M4 TOP_BL reel_in, M8 TOP_FL reel_in, M3 BOT_BL let_out, M7 BOT_FL let_out).',
    '  * rollDeg > 0 (gx > 0) => LEFT side (-X: FL, BL) is HIGHER, RIGHT side (+X: FR, BR) is LOWER. To level: LOWER LEFT and LIFT RIGHT.',
    '  * pitchDeg > 0 (gy > 0) => BACK side (+Y: BL, BR, camera end) is HIGHER, FRONT side (-Y: FL, FR, charging-port end) is LOWER. To level: LOWER BACK (M1/M4 let_out, M2/M3 reel_in) and LIFT FRONT (M6/M8 reel_in, M5/M7 let_out).',
    '  * pitchDeg < 0 (gy < 0) => FRONT side (-Y: FL, FR) is HIGHER, BACK side (+Y: BL, BR) is LOWER.',
    '- HARDWARE-VERIFIED Downward camera image axes (720x405 landscape frame, ~100 mm wide x ~58 mm tall, aluminum rail = 30 mm wide, screen UP, camera pointing -Z):',
    '  * Blue ring with cross appearing RIGHT of image center -> DECREASE X (shift cradle -X); LEFT of center -> INCREASE X (shift cradle +X).',
    '  * Blue ring with cross appearing ABOVE image center (TOP) -> DECREASE Y (shift cradle -Y); BELOW center (BOTTOM) -> INCREASE Y (shift cradle +Y).',
    '  * Scale reference: moving +10 mm in X shifts the ring ~20% RIGHT in the image; moving -10 mm in Y shifts the ring ~10% DOWN in the image. Always keep targetPoseMm within [-45, +45] mm.',
    '  * ALWAYS level roll & pitch to within +/-2° FIRST before shifting X/Y to center the blue ring with cross! Once |rollDeg|<=2°, |pitchDeg|<=2°, and the blue ring with cross is centered (within ~15% of image center), set "taskComplete": true.',
    '- Use brisk maxStepMm (3.5 to 5.5 mm) — System 2 tapers steps automatically as error shrinks, so leveling finishes fast with zero overshoot. Set maxTicksBeforeReplan to 12..16.',
    '- 8 Motors (strict keys):',
    '  * motor_M1_TOP_BR (+X,+Y,TOP), motor_M2_BOT_BR (+X,+Y,BOT)',
    '  * motor_M3_BOT_BL (-X,+Y,BOT), motor_M4_TOP_BL (-X,+Y,TOP)',
    '  * motor_M5_BOT_FR (+X,-Y,BOT), motor_M6_TOP_FR (+X,-Y,TOP)',
    '  * motor_M7_BOT_FL (-X,-Y,BOT), motor_M8_TOP_FL (-X,-Y,TOP)',
    '- TMC2209 STALLGUARD4 TENSION EQUALIZATION (ALL 8 MOTORS HAVE LIVE UART TENSION SENSING):',
    '  * Lower SG_RESULT = HIGHER cable tension; Higher SG_RESULT = LOOSER cable.',
    `  * Operator Target Tension Slider = ${Math.round(targetTensionPct)}% (target SG ≈ ${tensionPctToTargetSg(targetTensionPct)}).`,
    '  * Every motor choice question you author for System 2 MUST weigh BOTH leveling/pose (desired_reel_in_mm) AND equalizing cable tension toward the operator target (combined_reel_in_mm): pull loose cables IN, ease overly tight cables OUT, so all 8 cables finish equally taut at the target tension.',
    '- For each motor, System 2 will receive live IMU, live StallGuard4 tension %, desired_reel_in_mm, and combined_reel_in_mm (+ means reel_in, - means let_out).',
    '',
    'REQUIRED JSON OUTPUT FORMAT (respond with ONLY compact valid JSON; keep each instruction & criterion concise, 1 short sentence):',
    '{',
    '  "taskComplete": false,',
    '  "planSummary": "Brief overall multi-step plan",',
    '  "subgoalId": "phase_1_...",',
    '  "subgoalDescription": "Clear single-step objective for System 2 right now",',
    '  "targetPoseMm": [0, 0, 132.5],',
    '  "targetRotDeg": [0, 0, 0],',
    '  "controlParams": { "maxStepMm": 4.5, "toleranceDeg": 1.5, "toleranceMm": 4.0, "maxTicksBeforeReplan": 14, "topOnly": false },',
    '  "decisionQuestions": {',
    '    "goal_reached": { "type": "noul", "instructions": "..." },',
    '    "tension_balanced": { "type": "noul", "instructions": "..." },',
    '    "step_scale": { "type": "score", "instructions": "...", "criteria": ["0 = ...", "1 = ...", "2 = ...", "3 = ..."] },',
    '    "motor_M1_TOP_BR": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } },',
    '    "motor_M2_BOT_BR": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } },',
    '    "motor_M3_BOT_BL": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } },',
    '    "motor_M4_TOP_BL": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } },',
    '    "motor_M5_BOT_FR": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } },',
    '    "motor_M6_TOP_FR": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } },',
    '    "motor_M7_BOT_FL": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } },',
    '    "motor_M8_TOP_FL": { "type": "choice", "instructions": "...", "criteria": { "reel_in": "...", "hold": "...", "let_out": "..." } }',
    '  }',
    '}',
    'Set "taskComplete": true ONLY when all phases of the user goal are already satisfied by the current pose & IMU state.',
  ].join('\n');

  const userPayload = {
    userGoal,
    replanReason,
    startAnchor: startAnchor || { marked: false, poseMm: [0, 0, 132.5], startImu: null },
    currentState: {
      poseMm: poseMm || [0, 0, 132.5],
      imu: {
        rollDeg: Number(imu?.roll ?? 0),
        pitchDeg: Number(imu?.pitch ?? 0),
        yawDeg: Number(imu?.yaw ?? 0),
        gz: Number(imu?.gz ?? 9.81),
      },
      cableLengthsMm: cableLengthsMm || {},
      targetTensionPct: Math.round(targetTensionPct),
      targetSg: tensionPctToTargetSg(targetTensionPct),
      tensionSummary: tensionSummary || null,
    },
    completedSubgoals,
    previousSubgoal: previousPlan
      ? {
          subgoalId: previousPlan.subgoalId,
          subgoalDescription: previousPlan.subgoalDescription,
          targetPoseMm: previousPlan.targetPoseMm,
          targetRotDeg: previousPlan.targetRotDeg,
        }
      : null,
    recentSystem2Ticks: recentTicks.slice(-6).map((t) => ({
      tick: t.tick,
      rollDeg: t.rollDeg,
      pitchDeg: t.pitchDeg,
      poseMm: t.poseMm,
      goalReachedProb: t.goalReachedProb,
      moved: t.movedSummary,
    })),
  };

  const textBody = JSON.stringify(userPayload, null, 2);
  const userContent = imageBase64
    ? [
        { type: 'text', text: textBody + '\n\nAttached: live downward phone camera frame (look for the blue ring with cross to center it after leveling flat).' },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
      ]
    : textBody;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userContent },
  ];
}

async function callMuseEmberOrchestrator(params) {
  const apiKey = resolveOpenRouterKey(params.apiKey);
  let model = resolveOpenRouterModel(params.model);
  if (!apiKey) {
    const err = new Error('Missing OPENROUTER_API_KEY. Set it in Settings or provision via openrouter-ai skill.');
    err.code = 'missing_openrouter_key';
    throw err;
  }

  let includeImage = Boolean(params.imageBase64);
  let res, rawText, json, latencyMs;
  for (let attempt = 0; attempt < 3; attempt++) {
    const messages = buildMuseEmberMessages({ ...params, imageBase64: includeImage ? params.imageBase64 : null });
    const t0 = Date.now();
    res = await fetch(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'http://127.0.0.1:8794',
        'X-Title': 'CDPR Dual-System Controller',
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.2,
        max_tokens: 6000,
        response_format: { type: 'json_object' },
        reasoning: { effort: 'low' },
        usage: { include: true },
      }),
      signal: params.signal
        ? AbortSignal.any([params.signal, AbortSignal.timeout(45000)])
        : AbortSignal.timeout(45000),
    });
    latencyMs = Date.now() - t0;
    rawText = await res.text();
    json = null;
    try { json = JSON.parse(rawText); } catch {}
    if (res.ok) break;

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

  const content = json?.choices?.[0]?.message?.content || '';
  const parsed = extractJsonObject(content);
  const plan = validateAndRepairPlan(parsed, params.startAnchor?.poseMm || [0, 0, 132.5], params.targetTensionPct ?? 50);
  const u = json?.usage || {};
  const promptTokens = Number(u.prompt_tokens || 0);
  const completionTokens = Number(u.completion_tokens || 0);
  const totalTokens = Number(u.total_tokens || (promptTokens + completionTokens));
  const isFreeModel = /:free$/i.test(model);
  const hasExactCost = typeof u.cost === 'number' && Number.isFinite(u.cost);
  // OpenRouter returns exact USD in usage.cost when usage.include=true; fallback est for paid muse-ember
  const costUsd = hasExactCost
    ? u.cost
    : (isFreeModel ? 0 : (promptTokens * 0.20 + completionTokens * 0.60) / 1e6);

  return {
    engine: 'muse-ember-openrouter',
    model,
    latencyMs,
    usage: json?.usage || null,
    costInfo: {
      usd: Number(costUsd.toFixed(6)),
      exact: hasExactCost || isFreeModel,
      tokensIn: promptTokens,
      tokensOut: completionTokens,
      totalTokens,
      pricingNote: hasExactCost ? 'openrouter-exact' : (isFreeModel ? 'free-tier' : 'est'),
    },
    plan,
  };
}

// Offline deterministic multi-phase planner mimicking Muse Ember so the full
// System 1 -> System 2 pipeline can be verified end-to-end without API keys.
function runMockMuseEmberOrchestrator(params) {
  const t0 = Date.now();
  const goal = String(params.userGoal || 'Level the cradle flat and hold center').toLowerCase();
  const done = new Set((params.completedSubgoals || []).map((s) => s.subgoalId));
  const pose = params.poseMm || [0, 0, 132.5];
  const roll = Number(params.imu?.roll ?? 0);
  const pitch = Number(params.imu?.pitch ?? 0);

  // Parse simple multi-step goals into sequential subgoals
  const phases = [];
  if (goal.includes('square')) {
    phases.push(
      { id: 'phase_1_level', desc: 'Level cradle flat at center before square', pos: [0, 0, 132.5], rot: [0, 0, 0] },
      { id: 'phase_2_right', desc: 'Move +20 mm Right (+X) while staying level', pos: [20, 0, 132.5], rot: [0, 0, 0] },
      { id: 'phase_3_back', desc: 'Move +20 mm Back (+Y) while staying level', pos: [20, 20, 132.5], rot: [0, 0, 0] },
      { id: 'phase_4_center', desc: 'Return to center [0, 0, 132.5] flat & level', pos: [0, 0, 132.5], rot: [0, 0, 0] }
    );
  } else if (goal.includes('tilt') && (goal.includes('return') || goal.includes('then'))) {
    const degMatch = /([+-]?\d+)\s*(?:deg|°)/.exec(goal);
    const deg = clamp(degMatch ? Number(degMatch[1]) : 8, -12, 12);
    const isPitch = goal.includes('pitch');
    phases.push(
      { id: 'phase_1_tilt', desc: `Tilt cradle to ${isPitch ? `pitch ${deg}°` : `roll ${deg}°`} at center`, pos: [0, 0, 132.5], rot: isPitch ? [0, deg, 0] : [deg, 0, 0] },
      { id: 'phase_2_return_flat', desc: 'Return cradle back to flat level [0°, 0°] at center', pos: [0, 0, 132.5], rot: [0, 0, 0] }
    );
  } else if (goal.includes('right') || goal.includes('left') || goal.includes('up') || goal.includes('lift') || goal.includes('down')) {
    const mmMatch = /(\d+)\s*mm/.exec(goal);
    const dist = clamp(mmMatch ? Number(mmMatch[1]) : 25, 8, 40);
    const tx = goal.includes('right') ? dist : goal.includes('left') ? -dist : 0;
    const tz = (goal.includes('up') || goal.includes('lift')) ? 132.5 + dist : goal.includes('down') ? 132.5 - dist : 132.5;
    phases.push(
      { id: 'phase_1_level', desc: 'First level cradle flat at center', pos: [0, 0, 132.5], rot: [0, 0, 0] },
      { id: 'phase_2_move', desc: `Move to [${tx}, 0, ${tz}] mm while keeping level`, pos: [tx, 0, tz], rot: [0, 0, 0] }
    );
  } else {
    phases.push(
      { id: 'phase_1_level_center', desc: 'Level cradle flat (roll→0°, pitch→0°) at center [0, 0, 132.5] mm', pos: [0, 0, 132.5], rot: [0, 0, 0] }
    );
  }

  const next = phases.find((ph) => !done.has(ph.id));
  if (!next) {
    const last = phases[phases.length - 1];
    const plan = validateAndRepairPlan({
      taskComplete: true,
      planSummary: `All ${phases.length} phase(s) completed for goal: "${params.userGoal}". Holding steady.`,
      subgoalId: 'task_complete',
      subgoalDescription: 'Goal achieved — hold all 8 motors steady.',
      targetPoseMm: last.pos,
      targetRotDeg: last.rot,
      controlParams: { maxStepMm: 2.0, toleranceDeg: 1.5, toleranceMm: 4.0, maxTicksBeforeReplan: 6, topOnly: false },
    });
    return {
      engine: 'muse-ember-sim',
      model: `${DEFAULT_OPENROUTER_MODEL} (sim)`,
      latencyMs: Math.max(2, Date.now() - t0),
      usage: null,
      costInfo: { usd: 0, exact: true, tokensIn: 0, tokensOut: 0, totalTokens: 0, pricingNote: 'sim' },
      plan,
    };
  }

  // Check if this final single phase is already met before launching
  const posErr = Math.hypot(next.pos[0] - pose[0], next.pos[1] - pose[1], next.pos[2] - pose[2]);
  const rotErr = Math.max(Math.abs(next.rot[0] - roll), Math.abs(next.rot[1] - pitch));
  const alreadyDone = phases.length === 1 && posErr <= 4.0 && rotErr <= 1.5 && params.replanReason === 'subgoal_reached';

  const plan = validateAndRepairPlan({
    taskComplete: alreadyDone,
    planSummary: `Planned ${phases.length} phase(s): ${phases.map((x, i) => `(${i + 1}) ${x.desc}`).join(' → ')}`,
    subgoalId: next.id,
    subgoalDescription: next.desc,
    targetPoseMm: next.pos,
    targetRotDeg: next.rot,
    controlParams: { maxStepMm: 3.5, toleranceDeg: 1.5, toleranceMm: 4.0, maxTicksBeforeReplan: 6, topOnly: false },
    decisionQuestions: buildSubgoalDecisionQuestions({
      subgoalDescription: next.desc,
      targetPoseMm: next.pos,
      targetRotDeg: next.rot,
      toleranceDeg: 1.5,
      toleranceMm: 4.0,
      topOnly: false,
    }),
  });

  return {
    engine: 'muse-ember-sim',
    model: `${DEFAULT_OPENROUTER_MODEL} (sim)`,
    latencyMs: Math.max(2, Date.now() - t0),
    usage: null,
    costInfo: { usd: 0, exact: true, tokensIn: 0, tokensOut: 0, totalTokens: 0, pricingNote: 'sim' },
    plan,
  };
}

module.exports = {
  OPENROUTER_URL,
  DEFAULT_OPENROUTER_MODEL,
  resolveOpenRouterKey,
  resolveOpenRouterModel,
  buildSubgoalDecisionQuestions,
  validateAndRepairPlan,
  callMuseEmberOrchestrator,
  runMockMuseEmberOrchestrator,
};
