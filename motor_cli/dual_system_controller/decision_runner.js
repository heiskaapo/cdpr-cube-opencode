'use strict';

// System 2 (Fast / High-Frequency Motor Decision Loop): Google Gemini Decisions 2 API.
// Evaluates the dynamic multiple-choice `decisionQuestions` authored by System 1 (Muse Ember)
// against live multimodal input (downward phone camera JPEG + live IMU + exact cable deltas)
// in a single prefill pass (0 output tokens) and selects which motors to run (`reel_in` / `let_out` / `hold`).

const {
  DECISIONS_ENDPOINT,
  DEFAULT_MODEL,
  MOTOR_SPECS,
  resolveApiKey,
  cornerHeightDeltaMm,
} = require('../decision_leveler/decision_client');
const { loadKinematicsConfig, inverseKinematics, clamp } = require('../cdpr_kinematics');

const KIN_CFG = loadKinematicsConfig();

// Compute exact per-motor desired reel-in delta (mm) from current pose/IMU to System 1's subgoal pose/rot.
// Positive `desiredReelInMm` => shorten cable (`reel_in`); negative => lengthen cable (`let_out`).
function computeSubgoalCableDeltas(curPoseMm, curRotDeg, targetPoseMm, targetRotDeg) {
  const ikCur = inverseKinematics({ pos: curPoseMm, rot: curRotDeg }, KIN_CFG);
  const ikTgt = inverseKinematics({ pos: targetPoseMm, rot: targetRotDeg }, KIN_CFG);
  const out = {};
  for (const m of MOTOR_SPECS) {
    const curL = ikCur[m.corner].lengthMm;
    const tgtL = ikTgt[m.corner].lengthMm;
    out[m.corner] = {
      motorId: m.id,
      curLenMm: Number(curL.toFixed(2)),
      targetLenMm: Number(tgtL.toFixed(2)),
      desiredReelInMm: Number((curL - tgtL).toFixed(2)), // + = reel_in, - = let_out
    };
  }
  return out;
}

function tensionPctToTargetSg(pct) {
  const p = clamp(Number(pct ?? 50), 0, 100);
  return Math.round(200 - (p / 100) * 140);
}

function sgToTensionPct(sg) {
  if (sg == null || !Number.isFinite(Number(sg)) || Number(sg) <= 0) return null;
  return clamp(Math.round(((200 - Number(sg)) / 140) * 100), 0, 100);
}

function buildFastDecisionInput(params) {
  const {
    plan,
    poseMm,
    imu,
    vision,
    imageBase64,
    imageMimeType = 'image/jpeg',
    recentTicks = [],
    sgByMotor = {},
    targetTensionPct = 50,
  } = params;
  const roll = Number(imu?.roll ?? 0);
  const pitch = Number(imu?.pitch ?? 0);
  const yaw = Number(imu?.yaw ?? 0);
  const gx = Number(imu?.gx ?? 0);
  const gy = Number(imu?.gy ?? 0);
  const gz = Number(imu?.gz ?? 9.81);
  const rx = Number(imu?.rx ?? 0);
  const ry = Number(imu?.ry ?? 0);
  const rz = Number(imu?.rz ?? 0);

  const curPose = poseMm || [0, 0, 132.5];
  // HARDWARE-VERIFIED IMU -> cdpr_kinematics.js sign conversion:
  //   Phone IMU rollDeg < 0 (gx < 0) means RIGHT side (+X: FR, BR) is HIGHER.
  //   cdpr_kinematics.js +rot[0] means RIGHT side (+X) is HIGHER -> kinRoll = -imu.roll!
  //   Phone IMU pitchDeg > 0 (gy > 0) means BACK side (+Y: BL, BR) is HIGHER -> kinPitch = +imu.pitch!
  const curRotKin = [-roll, pitch, 0];
  const tgtPose = plan.targetPoseMm || [0, 0, 132.5];
  const tgtRotImu = plan.targetRotDeg || [0, 0, 0];
  const tgtRotKin = [-(Number(tgtRotImu[0]) || 0), Number(tgtRotImu[1]) || 0, Number(tgtRotImu[2]) || 0];
  const deltas = computeSubgoalCableDeltas(curPose, curRotKin, tgtPose, tgtRotKin);
  const cornerZ = cornerHeightDeltaMm(-roll, pitch);

  const posErrMm = [
    Number((tgtPose[0] - curPose[0]).toFixed(2)),
    Number((tgtPose[1] - curPose[1]).toFixed(2)),
    Number((tgtPose[2] - curPose[2]).toFixed(2)),
  ];
  const rotErrDeg = [
    Number(((Number(tgtRotImu[0]) || 0) - roll).toFixed(2)),
    Number(((Number(tgtRotImu[1]) || 0) - pitch).toFixed(2)),
    Number(((Number(tgtRotImu[2]) || 0) - 0).toFixed(2)),
  ];

  const targetSg = tensionPctToTargetSg(targetTensionPct);
  const motorLines = MOTOR_SPECS.map((m) => {
    const d = deltas[m.corner];
    const sgRaw = sgByMotor[m.id] ?? sgByMotor[String(m.id)] ?? null;
    const hasSg = sgRaw != null && Number.isFinite(Number(sgRaw)) && Number(sgRaw) > 0;
    const sg = hasSg ? Math.round(Number(sgRaw)) : null;
    const measPct = sgToTensionPct(sg);
    // StallGuard4 tension equalization bias:
    //   sg > targetSg (LOOSE cable) -> positive bias (reel_in to tighten)
    //   sg < targetSg (TIGHT cable) -> negative bias (let_out to ease)
    const tensionBiasMm = hasSg && Math.abs(sg - targetSg) > 10
      ? Number(clamp((sg - targetSg) * 0.032, -2.2, 2.2).toFixed(2))
      : 0;
    const combinedReelInMm = Number((d.desiredReelInMm + tensionBiasMm).toFixed(2));
    d.sg = sg;
    d.tensionPct = measPct;
    d.tensionBiasMm = tensionBiasMm;
    d.combinedReelInMm = combinedReelInMm;

    const tensionTag = hasSg
      ? `tension=${measPct}% (SG=${sg} vs target ${Math.round(targetTensionPct)}%/SG=${targetSg}, ${sg > targetSg + 12 ? 'LOOSE' : sg < targetSg - 12 ? 'TIGHT' : 'OK'})`
      : 'tension=unprobed';
    const hint = combinedReelInMm > 0.5 ? 'wants reel_in' : combinedReelInMm < -0.5 ? 'wants let_out' : 'balanced -> hold';
    return `  M${m.id} (${m.corner}, ${m.layer}): level_delta=${d.desiredReelInMm >= 0 ? '+' : ''}${d.desiredReelInMm}mm | ${tensionTag} | combined_reel_in_mm=${combinedReelInMm >= 0 ? '+' : ''}${combinedReelInMm}mm (${hint})`;
  }).join('\n');

  const hist = recentTicks.slice(-3).map((t) =>
    `  tick#${t.tick}: roll=${t.rollDeg.toFixed(1)}° pitch=${t.pitchDeg.toFixed(1)}° pose=[${t.poseMm.join(',')}] moved=${t.movedSummary || 'none'}`
  ).join('\n');

  const textContext = [
    'CDPR SYSTEM 2 FAST MOTOR DECISION TICK (Google Gemini Decisions 2 evaluating Muse Ember multiple-choice questions).',
    `OBJECTIVE: Keep phone flat (camera facing straight DOWN -Z, roll->0°, pitch->0°), centered over the blue ring with cross, AND equalize all 8 cable tensions to target ${Math.round(targetTensionPct)}% (SG≈${targetSg}).`,
    `ACTIVE SUBGOAL (${plan.subgoalId}): ${plan.subgoalDescription}`,
    `TARGET POSE: [${tgtPose.join(', ')}] mm | TARGET IMU ROT: [roll=${tgtRotImu[0]}°, pitch=${tgtRotImu[1]}°, yaw=${tgtRotImu[2]}°]`,
    `CURRENT POSE: [${curPose.map((v) => Number(v).toFixed(1)).join(', ')}] mm`,
    `POSE ERROR (target - cur): [${posErrMm.join(', ')}] mm (norm=${Math.hypot(...posErrMm).toFixed(2)} mm)`,
    `IMU ROT ERROR (target - cur): [dRoll=${rotErrDeg[0]}°, dPitch=${rotErrDeg[1]}°]`,
    '',
    'LIVE IMU TELEMETRY (roll<0 => RIGHT higher; pitch>0 => BACK higher):',
    `  rollDeg=${roll.toFixed(2)}°, pitchDeg=${pitch.toFixed(2)}°, yawDeg=${yaw.toFixed(1)}°`,
    `  gravity=(${gx.toFixed(3)}, ${gy.toFixed(3)}, ${gz.toFixed(3)}) m/s^2 | gyro=(${rx.toFixed(2)}, ${ry.toFixed(2)}, ${rz.toFixed(2)}) deg/s`,
    `  PHYSICAL corner Z vs center (mm, + = HIGH, - = LOW): FL=${cornerZ.FL >= 0 ? '+' : ''}${cornerZ.FL}, FR=${cornerZ.FR >= 0 ? '+' : ''}${cornerZ.FR}, BL=${cornerZ.BL >= 0 ? '+' : ''}${cornerZ.BL}, BR=${cornerZ.BR >= 0 ? '+' : ''}${cornerZ.BR}`,
    vision && vision.ok
      ? `  downward CV tracker: angleDeg=${Number(vision.angleDeg || 0).toFixed(2)}, centerY=${Number(vision.centerY || 0.5).toFixed(3)}, crossOk=${Boolean(vision.cross?.ok)} crossXY=(${Number(vision.cross?.x ?? 0.5).toFixed(3)},${Number(vision.cross?.y ?? 0.5).toFixed(3)})`
      : '  downward camera: inspect attached JPEG image if present.',
    '',
    `PER-MOTOR LEVELING + STALLGUARD4 TENSION DELTAS (target ${Math.round(targetTensionPct)}% / SG=${targetSg}; +combined_reel_in_mm = reel_in, - = let_out, |val|<=0.5 = hold):`,
    motorLines,
    hist ? `\nRECENT TICKS:\n${hist}` : '',
  ].filter(Boolean).join('\n');

  const input = [{ type: 'text', text: textContext }];
  if (imageBase64 && params.includeImage !== false) {
    input.push({ type: 'image', data: imageBase64, mime_type: imageMimeType });
  }

  return {
    input,
    questions: plan.decisionQuestions,
    meta: { deltas, posErrMm, rotErrDeg, hasImage: Boolean(imageBase64 && params.includeImage !== false) },
  };
}

function parseSystem2Response(raw, { model, latencyMs, engine, meta, inputRatePer1MUsd = 0.15 }) {
  const answers = raw?.answers || {};
  const goalAns = answers.goal_reached || {};
  const tensionAns = answers.tension_balanced || {};
  const safeAns = answers.is_safe || {};
  const scaleAns = answers.step_scale || {};

  const motors = MOTOR_SPECS.map((m) => {
    const key = `motor_M${m.id}_${m.corner}`;
    const ans = answers[key] || {};
    const probs = ans.probabilities || {};
    const choice = ans.choice || 'hold';
    const choiceProb = Number(probs[choice] ?? ans.confidence ?? 0);
    const d = meta.deltas[m.corner] || {};
    return {
      id: m.id,
      corner: m.corner,
      layer: m.layer,
      label: m.label,
      choice,
      confidence: Number(ans.confidence ?? choiceProb ?? 0),
      choiceProb,
      desiredReelInMm: d.desiredReelInMm ?? 0,
      tensionBiasMm: d.tensionBiasMm ?? 0,
      combinedReelInMm: d.combinedReelInMm ?? d.desiredReelInMm ?? 0,
      sg: d.sg ?? null,
      tensionPct: d.tensionPct ?? null,
      probabilities: {
        reel_in: Number(probs.reel_in ?? 0),
        hold: Number(probs.hold ?? 0),
        let_out: Number(probs.let_out ?? 0),
      },
    };
  });

  const u = raw?.usage || {};
  const tokensIn = Number(u.total_input_tokens ?? u.prompt_token_count ?? u.total_tokens ?? 0);
  const tokensOut = Number(u.total_output_tokens ?? 0);
  const totalTokens = Number(u.total_tokens ?? (tokensIn + tokensOut));
  const isLocal = engine === 'local-fast-decision' || engine === 'mock-dry-run';
  const costUsd = isLocal ? 0 : (tokensIn * inputRatePer1MUsd) / 1e6;

  return {
    engine,
    model,
    latencyMs,
    hasImage: meta.hasImage,
    posErrMm: meta.posErrMm,
    rotErrDeg: meta.rotErrDeg,
    goalReached: {
      prob: Number(goalAns.noul ?? 0),
      confidence: Number(goalAns.confidence ?? 0),
    },
    tensionBalanced: {
      prob: Number(tensionAns.noul ?? 1),
      confidence: Number(tensionAns.confidence ?? 0),
    },
    isSafe: {
      prob: Number(safeAns.noul ?? 1),
      confidence: Number(safeAns.confidence ?? 0),
    },
    stepScale: {
      score: Number(scaleAns.score ?? 0),
      confidence: Number(scaleAns.confidence ?? 0),
    },
    motors,
    usage: raw?.usage || null,
    costInfo: {
      usd: Number(costUsd.toFixed(6)),
      exact: isLocal,
      tokensIn,
      tokensOut,
      totalTokens,
      pricingNote: isLocal ? 'local-free' : `est@$${inputRatePer1MUsd}/1M`,
    },
  };
}

async function callSystem2Decision2(params) {
  const apiKey = resolveApiKey(params.apiKey);
  if (!apiKey) {
    const err = new Error('Missing GEMINI_API_KEY for System 2 (Gemini Decisions 2 API).');
    err.code = 'missing_gemini_key';
    throw err;
  }
  const model = params.model || DEFAULT_MODEL;
  const { input, questions, meta } = buildFastDecisionInput(params);
  const t0 = Date.now();
  const res = await fetch(DECISIONS_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({ model, input, questions }),
    signal: params.signal
      ? AbortSignal.any([params.signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  });
  const latencyMs = Date.now() - t0;
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}

  if (!res.ok) {
    const apiMsg = json?.error?.message || text.slice(0, 300) || `HTTP ${res.status}`;
    const err = new Error(apiMsg);
    err.status = res.status;
    throw err;
  }

  return parseSystem2Response(json, {
    model,
    latencyMs,
    engine: 'gemini-decision-2',
    meta,
  });
}

// Local high-frequency System 2 decision engine (< 2 ms latency, $0/tick, zero RAM bloat).
// Evaluates System 1's active subgoal & multiple-choice motor contract directly against
// live IMU & exact 8-cable kinematics so the inner motor loop runs 5x-15x faster!
function evaluateLocalFastDecision(params) {
  const t0 = performance.now ? performance.now() : Date.now();
  const { meta } = buildFastDecisionInput({ ...params, includeImage: false });
  const plan = params.plan;
  const cp = plan.controlParams || {};
  const tolDeg = Number(cp.toleranceDeg ?? 1.5);
  const tolMm = Number(cp.toleranceMm ?? 4.0);
  const topOnly = Boolean(cp.topOnly);
  const gz = Number(params.imu?.gz ?? 9.81);

  const posErrNorm = Math.hypot(...meta.posErrMm);
  const maxRotErr = Math.max(Math.abs(meta.rotErrDeg[0]), Math.abs(meta.rotErrDeg[1]));
  const reached = posErrNorm <= tolMm && maxRotErr <= tolDeg;
  const safe = gz > 1.5;

  const goalProb = reached ? 0.96 : (posErrNorm <= tolMm * 1.4 && maxRotErr <= tolDeg * 1.4) ? 0.42 : 0.04;
  const safeProb = safe ? 0.99 : 0.2;
  const maxCableErr = Math.max(...Object.values(meta.deltas).map((d) => Math.abs(d.desiredReelInMm)));
  const rawScore = reached ? 0.0 : clamp(maxCableErr / 3.5, 0.55, 3.0);

  const answers = {
    goal_reached: { type: 'noul', noul: Number(goalProb.toFixed(3)), confidence: 0.96 },
    is_safe: { type: 'noul', noul: Number(safeProb.toFixed(3)), confidence: 0.98 },
    step_scale: { type: 'score', score: Number(rawScore.toFixed(2)), confidence: 0.95 },
  };

  for (const m of MOTOR_SPECS) {
    const dMm = meta.deltas[m.corner].desiredReelInMm;
    let choice = 'hold';
    let probs = { reel_in: 0.03, hold: 0.94, let_out: 0.03 };

    if (!reached && !(topOnly && m.layer === 'BOT') && Math.abs(dMm) > 0.45) {
      const pWin = clamp(0.72 + Math.min(0.26, Math.abs(dMm) / 8), 0.72, 0.98);
      const pHold = Math.max(0.01, (1 - pWin) * 0.8);
      const pOpp = Math.max(0.01, 1 - pWin - pHold);
      if (dMm > 0) {
        choice = 'reel_in';
        probs = { reel_in: Number(pWin.toFixed(3)), hold: Number(pHold.toFixed(3)), let_out: Number(pOpp.toFixed(3)) };
      } else {
        choice = 'let_out';
        probs = { reel_in: Number(pOpp.toFixed(3)), hold: Number(pHold.toFixed(3)), let_out: Number(pWin.toFixed(3)) };
      }
    }
    answers[`motor_M${m.id}_${m.corner}`] = {
      type: 'choice',
      choice,
      probabilities: probs,
      confidence: Number(probs[choice].toFixed(3)),
    };
  }

  const dtMs = Math.max(1, Math.round((performance.now ? performance.now() : Date.now()) - t0));
  return parseSystem2Response(
    { answers, usage: { total_tokens: 0, total_input_tokens: 0, total_output_tokens: 0 } },
    {
      model: 'local-fast-decision',
      latencyMs: dtMs,
      engine: 'local-fast-decision',
      meta,
    }
  );
}

const evaluateMockSystem2 = evaluateLocalFastDecision;

module.exports = {
  tensionPctToTargetSg,
  sgToTensionPct,
  computeSubgoalCableDeltas,
  buildFastDecisionInput,
  callSystem2Decision2,
  evaluateLocalFastDecision,
  evaluateMockSystem2,
};
