'use strict';

// Google Gemini Decisions API client (`gemini-decision-2`) for closed-loop CDPR leveling.
// Endpoint: POST https://generativelanguage.googleapis.com/v1beta/decisions
// Evaluates a shared multimodal input (downward cradle camera JPEG + IMU telemetry)
// against parallel typed questions (noul / choice / score) in a single prefill pass
// with 0 output tokens.

const fs = require('node:fs');
const path = require('node:path');

const DECISIONS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/decisions';
const DEFAULT_MODEL = 'gemini-decision-2';

const CORNER_META = {
  TOP_FL: { layer: 'TOP', xSign: -1, ySign: -1, label: 'Top Front-Left' },
  TOP_FR: { layer: 'TOP', xSign: +1, ySign: -1, label: 'Top Front-Right' },
  TOP_BR: { layer: 'TOP', xSign: +1, ySign: +1, label: 'Top Back-Right' },
  TOP_BL: { layer: 'TOP', xSign: -1, ySign: +1, label: 'Top Back-Left' },
  BOT_FL: { layer: 'BOT', xSign: -1, ySign: -1, label: 'Bottom Front-Left' },
  BOT_FR: { layer: 'BOT', xSign: +1, ySign: -1, label: 'Bottom Front-Right' },
  BOT_BR: { layer: 'BOT', xSign: +1, ySign: +1, label: 'Bottom Back-Right' },
  BOT_BL: { layer: 'BOT', xSign: -1, ySign: +1, label: 'Bottom Back-Left' },
};

const FALLBACK_MOTOR_SPECS = [
  { id: 1, corner: 'TOP_BR', ...CORNER_META.TOP_BR },
  { id: 2, corner: 'BOT_BR', ...CORNER_META.BOT_BR },
  { id: 3, corner: 'BOT_BL', ...CORNER_META.BOT_BL },
  { id: 4, corner: 'TOP_BL', ...CORNER_META.TOP_BL },
  { id: 5, corner: 'BOT_FL', ...CORNER_META.BOT_FL },
  { id: 6, corner: 'TOP_FL', ...CORNER_META.TOP_FL },
  { id: 7, corner: 'TOP_FR', ...CORNER_META.TOP_FR },
  { id: 8, corner: 'BOT_FR', ...CORNER_META.BOT_FR },
];

function loadMotorSpecsFromBoardsJson() {
  try {
    const cfgPath = path.resolve(__dirname, '..', 'boards.json');
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const list = [];
    for (const b of raw.boards || []) {
      const bNum = Number(b.board);
      for (const m of b.motors || []) {
        const ch = Number(m.ch);
        const id = (bNum - 1) * 2 + ch;
        const corner = String(m.corner || '').toUpperCase();
        const meta = CORNER_META[corner] || { layer: corner.startsWith('TOP') ? 'TOP' : 'BOT', xSign: 0, ySign: 0, label: corner };
        list.push({ id, corner, ...meta });
      }
    }
    if (list.length === 8) {
      list.sort((a, b) => a.id - b.id);
      return list;
    }
  } catch {}
  return FALLBACK_MOTOR_SPECS.map((m) => ({ ...m }));
}

const MOTOR_SPECS = loadMotorSpecsFromBoardsJson();

const ENV_PATHS = [
  path.join(__dirname, '.env'),
  path.resolve(__dirname, '..', 'live_agent', '.env'),
];

function readKeyFromEnvFiles() {
  for (const p of ENV_PATHS) {
    try {
      const txt = fs.readFileSync(p, 'utf8');
      for (const line of txt.split(/\r?\n/)) {
        const m = /^\s*(GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*(.*)\s*$/.exec(line);
        if (!m || line.trim().startsWith('#')) continue;
        const val = m[2].replace(/^["']|["']$/g, '').trim();
        if (val) return val;
      }
    } catch {}
  }
  return '';
}

function resolveApiKey(overrideKey = '') {
  return String(
    overrideKey ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    readKeyFromEnvFiles() ||
    ''
  ).trim();
}

// Exact match to live_agent/server.js rotVecImu3D & cdpr_kinematics.js:
// R = Rz(+yaw) * Rx(+pitch) * Ry(-roll)
//   rollDeg  > 0 => Right (+X: FR, BR) is HIGHER, Left (-X: FL, BL) is LOWER
//   pitchDeg > 0 => Back  (+Y: BL, BR) is HIGHER, Front (-Y: FL, FR) is LOWER
function cornerHeightDeltaMm(rollDeg, pitchDeg, halfXMm = 46, halfYMm = 95) {
  const r = (Number(rollDeg) || 0) * Math.PI / 180;
  const p = (Number(pitchDeg) || 0) * Math.PI / 180;
  const sinR = Math.sin(r);
  const cosR = Math.cos(r);
  const sinP = Math.sin(p);
  const cosP = Math.cos(p);
  const calc = (x, y) => {
    const z1 = x * sinR;
    return y * sinP + z1 * cosP;
  };
  return {
    FL: Number(calc(-halfXMm, -halfYMm).toFixed(2)),
    FR: Number(calc(+halfXMm, -halfYMm).toFixed(2)),
    BL: Number(calc(-halfXMm, +halfYMm).toFixed(2)),
    BR: Number(calc(+halfXMm, +halfYMm).toFixed(2)),
  };
}

function buildDecisionPayload({
  imu,
  vision,
  imageBase64,
  imageMimeType = 'image/jpeg',
  toleranceDeg = 1.5,
  topOnly = false,
  recentHistory = [],
  model = DEFAULT_MODEL,
}) {
  const roll = Number(imu?.roll ?? imu?.rollDeg ?? 0);
  const pitch = Number(imu?.pitch ?? imu?.pitchDeg ?? 0);
  const yaw = Number(imu?.yaw ?? imu?.alpha ?? 0);
  const gx = Number(imu?.gx ?? 0);
  const gy = Number(imu?.gy ?? 0);
  const gz = Number(imu?.gz ?? 9.81);
  const rx = Number(imu?.rx ?? 0);
  const ry = Number(imu?.ry ?? 0);
  const rz = Number(imu?.rz ?? 0);
  const dz = cornerHeightDeltaMm(roll, pitch);

  const histSummary = recentHistory.slice(-3).map((h, idx) =>
    `  tick-${recentHistory.slice(-3).length - idx}: roll=${h.rollDeg.toFixed(2)}deg pitch=${h.pitchDeg.toFixed(2)}deg moved=${h.movedSummary || 'none'}`
  ).join('\n');

  const textContext = [
    'CDPR 8-CABLE CRADLE LEVELING CONTROLLER (OnePlus 8 phone flat in cradle, screen UP, rear camera pointing straight DOWN -Z).',
    'PHYSICAL GEOMETRY & SIGN CONVENTION:',
    '- Corners (operator view): FL=front-left (-X,-Y), FR=front-right (+X,-Y), BL=back-left (-X,+Y), BR=back-right (+X,+Y).',
    '- Each corner has a TOP cable (pulls corner UP when reeling IN) and a BOT cable (pulls corner DOWN when reeling IN).',
    '- IMU tilt convention (verified on hardware):',
    '  * rollDeg > 0 means RIGHT side (FR, BR) is HIGHER and LEFT side (FL, BL) is LOWER.',
    '  * rollDeg < 0 means LEFT side (FL, BL) is HIGHER and RIGHT side (FR, BR) is LOWER.',
    '  * pitchDeg > 0 means BACK end (BL, BR, camera side) is HIGHER and FRONT end (FL, FR, charging port side) is LOWER.',
    '  * pitchDeg < 0 means FRONT end (FL, FR) is HIGHER and BACK end (BL, BR) is LOWER.',
    '- Goal: make rollDeg -> 0 deg and pitchDeg -> 0 deg (target tolerance: +/-' + toleranceDeg.toFixed(1) + ' deg) without unnecessary motion.',
    '- Rule for choosing each motor:',
    '  * If a corner is LOWER than level (corner_z_mm < -1.0): TOP motor -> reel_in (lift), BOT motor -> let_out (give slack) or hold.',
    '  * If a corner is HIGHER than level (corner_z_mm > +1.0): TOP motor -> let_out (lower), BOT motor -> reel_in (pull down) or hold.',
    '  * If a corner is already near level (|corner_z_mm| <= 1.0) or cradle is within tolerance: choose hold (do not run).',
    topOnly ? '- MODE: TOP-4 ONLY — always choose "hold" for all BOT_* motors (M2, M3, M5, M7).' : '- MODE: ALL-8 CABLES — coordinate TOP and BOT cables smoothly.',
    '',
    'LIVE IMU TELEMETRY:',
    `  rollDeg = ${roll.toFixed(2)} deg`,
    `  pitchDeg = ${pitch.toFixed(2)} deg`,
    `  yawDeg = ${yaw.toFixed(2)} deg`,
    `  gravity = (${gx.toFixed(3)}, ${gy.toFixed(3)}, ${gz.toFixed(3)}) m/s^2`,
    `  gyroRate = (${rx.toFixed(2)}, ${ry.toFixed(2)}, ${rz.toFixed(2)}) deg/s`,
    `  computed corner Z offsets vs center (mm): FL=${dz.FL >= 0 ? '+' : ''}${dz.FL}, FR=${dz.FR >= 0 ? '+' : ''}${dz.FR}, BL=${dz.BL >= 0 ? '+' : ''}${dz.BL}, BR=${dz.BR >= 0 ? '+' : ''}${dz.BR}`,
    vision && vision.ok
      ? `  downward CV rail tracker: angleDeg=${Number(vision.angleDeg || 0).toFixed(2)}, centerY=${Number(vision.centerY || 0.5).toFixed(3)}, widthPx=${Math.round(vision.widthPx || 0)}`
      : '  downward CV rail tracker: inspect the attached downward phone photo directly.',
    histSummary ? `RECENT TICKS:\n${histSummary}` : '',
  ].filter(Boolean).join('\n');

  const input = [{ type: 'text', text: textContext }];
  if (imageBase64) {
    input.push({
      type: 'image',
      data: imageBase64,
      mime_type: imageMimeType,
    });
  }

  const questions = {
    is_level: {
      type: 'noul',
      instructions: `Based on the IMU roll/pitch telemetry and downward phone camera image, is the cradle currently level within +/-${toleranceDeg.toFixed(1)} degrees on both roll and pitch?`,
    },
    is_safe: {
      type: 'noul',
      instructions: 'Based on the IMU gravity vector (gz positive, not flipped/falling, low violent gyro spin) and downward camera image (not severely jammed or colliding), is it safe to execute a small leveling motor pulse right now?',
    },
    step_scale: {
      type: 'score',
      instructions: 'Rate how large the corrective cable pulse should be right now to level the cradle smoothly without overshoot.',
      criteria: [
        '0 = already level or unsafe, do not move (0 mm)',
        '1 = tiny fine trim needed (tilt ~1.5 to 3 deg)',
        '2 = medium leveling correction needed (tilt ~3 to 7 deg)',
        '3 = coarse leveling correction needed (tilt > 7 deg)',
      ],
    },
  };

  for (const m of MOTOR_SPECS) {
    const cornerKey = m.corner.slice(4); // FL, FR, BL, BR
    const zVal = dz[cornerKey];
    const isTop = m.layer === 'TOP';
    const disabledNote = (!isTop && topOnly)
      ? ' NOTE: TOP-4 ONLY mode is active so this BOT motor MUST choose "hold".'
      : '';

    questions[`motor_M${m.id}_${m.corner}`] = {
      type: 'choice',
      instructions:
        `Decide whether to run Motor M${m.id} (${m.corner}, ${m.label}) on this leveling tick. ` +
        `This corner's current vertical offset is ${zVal >= 0 ? '+' : ''}${zVal} mm (${zVal < -1 ? 'LOW' : zVal > 1 ? 'HIGH' : 'NEAR LEVEL'}). ` +
        (isTop
          ? `Because this is a TOP cable, reel_in LIFTS ${cornerKey} UP, let_out LOWERS ${cornerKey} DOWN, and hold leaves it stopped.`
          : `Because this is a BOT cable, reel_in PULLS ${cornerKey} DOWN, let_out RELEASES ${cornerKey} UP, and hold leaves it stopped.`) +
        disabledNote,
      criteria: {
        reel_in: isTop
          ? `Run M${m.id} (${m.corner}) reeling IN to lift the LOW ${cornerKey} corner upward toward level.`
          : `Run M${m.id} (${m.corner}) reeling IN to pull the HIGH ${cornerKey} corner downward toward level.`,
        hold: `Do NOT run M${m.id} (${m.corner}) on this tick (already near level, unsafe, or disabled in TOP-4 mode).`,
        let_out: isTop
          ? `Run M${m.id} (${m.corner}) letting OUT to lower the HIGH ${cornerKey} corner downward toward level.`
          : `Run M${m.id} (${m.corner}) letting OUT to release the LOW ${cornerKey} corner upward toward level.`,
      },
    };
  }

  return { model, input, questions, meta: { cornerDeltaMm: dz, hasImage: Boolean(imageBase64) } };
}

function parseDecisionResponse(raw, { model, latencyMs, engine, cornerDeltaMm, hasImage }) {
  const answers = raw?.answers || {};
  const isLevelAns = answers.is_level || {};
  const isSafeAns = answers.is_safe || {};
  const stepScaleAns = answers.step_scale || {};

  const motors = MOTOR_SPECS.map((m) => {
    const key = `motor_M${m.id}_${m.corner}`;
    const ans = answers[key] || {};
    const probs = ans.probabilities || {};
    const choice = ans.choice || 'hold';
    const choiceProb = Number(probs[choice] ?? ans.confidence ?? 0);
    return {
      id: m.id,
      corner: m.corner,
      layer: m.layer,
      label: m.label,
      choice,
      confidence: Number(ans.confidence ?? choiceProb ?? 0),
      choiceProb,
      probabilities: {
        reel_in: Number(probs.reel_in ?? 0),
        hold: Number(probs.hold ?? 0),
        let_out: Number(probs.let_out ?? 0),
      },
    };
  });

  return {
    engine,
    model,
    latencyMs,
    hasImage,
    cornerDeltaMm,
    isLevel: {
      prob: Number(isLevelAns.noul ?? 0),
      confidence: Number(isLevelAns.confidence ?? 0),
    },
    isSafe: {
      prob: Number(isSafeAns.noul ?? 1),
      confidence: Number(isSafeAns.confidence ?? 0),
    },
    stepScale: {
      score: Number(stepScaleAns.score ?? 0),
      confidence: Number(stepScaleAns.confidence ?? 0),
      probabilities: stepScaleAns.probabilities || {},
    },
    motors,
    usage: raw?.usage || null,
  };
}

async function callGeminiDecision2(params) {
  const apiKey = resolveApiKey(params.apiKey);
  if (!apiKey) {
    const err = new Error('Missing GEMINI_API_KEY. Paste a key in Settings or set it in motor_cli/live_agent/.env.');
    err.code = 'missing_key';
    throw err;
  }

  const { model, input, questions, meta } = buildDecisionPayload(params);
  const t0 = Date.now();
  const res = await fetch(DECISIONS_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({ model, input, questions }),
    signal: params.signal || AbortSignal.timeout(12000),
  });
  const latencyMs = Date.now() - t0;
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}

  if (!res.ok) {
    const apiMsg = json?.error?.message || text.slice(0, 300) || `HTTP ${res.status}`;
    const err = new Error(apiMsg);
    err.status = res.status;
    err.code = json?.error?.code || `http_${res.status}`;
    throw err;
  }

  return parseDecisionResponse(json, {
    model,
    latencyMs,
    engine: 'gemini-decision-2',
    cornerDeltaMm: meta.cornerDeltaMm,
    hasImage: meta.hasImage,
  });
}

// Explicit offline / dry-run simulator returning the EXACT v1beta/decisions schema
// so the full leveling loop, UI, and motor control can be verified without spending credits.
function evaluateMockDecision2(params) {
  const t0 = Date.now();
  const roll = Number(params.imu?.roll ?? params.imu?.rollDeg ?? 0);
  const pitch = Number(params.imu?.pitch ?? params.imu?.pitchDeg ?? 0);
  const gz = Number(params.imu?.gz ?? 9.81);
  const tol = Number(params.toleranceDeg ?? 1.5);
  const topOnly = Boolean(params.topOnly);
  const dz = cornerHeightDeltaMm(roll, pitch);

  const maxTilt = Math.max(Math.abs(roll), Math.abs(pitch));
  const levelProb = maxTilt <= tol ? 0.96 : maxTilt <= tol * 1.5 ? 0.35 : 0.03;
  const safeProb = (gz > 2.0 && maxTilt < 45) ? 0.98 : 0.05;
  const rawScore = maxTilt <= tol ? 0.1 : Math.min(3.0, (maxTilt / 3.2));

  const answers = {
    is_level: { type: 'noul', noul: Number(levelProb.toFixed(3)), confidence: 0.94 },
    is_safe: { type: 'noul', noul: Number(safeProb.toFixed(3)), confidence: 0.96 },
    step_scale: {
      type: 'score',
      score: Number(rawScore.toFixed(2)),
      confidence: 0.91,
      probabilities: {
        '0': rawScore < 0.5 ? 0.9 : 0.05,
        '1': rawScore >= 0.5 && rawScore < 1.5 ? 0.85 : 0.1,
        '2': rawScore >= 1.5 && rawScore < 2.5 ? 0.82 : 0.1,
        '3': rawScore >= 2.5 ? 0.88 : 0.05,
      },
    },
  };

  for (const m of MOTOR_SPECS) {
    const cornerKey = m.corner.slice(4);
    const zVal = dz[cornerKey];
    let choice = 'hold';
    let probs = { reel_in: 0.04, hold: 0.92, let_out: 0.04 };

    if (safeProb >= 0.5 && maxTilt > tol && !(topOnly && m.layer === 'BOT')) {
      const deadMm = Math.max(0.8, tol * 0.75);
      if (Math.abs(zVal) > deadMm) {
        const liftNeeded = zVal < 0;
        const wantReelIn = m.layer === 'TOP' ? liftNeeded : !liftNeeded;
        const pWin = Math.min(0.97, 0.65 + Math.min(0.32, Math.abs(zVal) / 14));
        const pHold = Math.max(0.02, (1 - pWin) * 0.8);
        const pOpp = Math.max(0.01, 1 - pWin - pHold);
        if (wantReelIn) {
          choice = 'reel_in';
          probs = { reel_in: Number(pWin.toFixed(3)), hold: Number(pHold.toFixed(3)), let_out: Number(pOpp.toFixed(3)) };
        } else {
          choice = 'let_out';
          probs = { reel_in: Number(pOpp.toFixed(3)), hold: Number(pHold.toFixed(3)), let_out: Number(pWin.toFixed(3)) };
        }
      }
    }
    answers[`motor_M${m.id}_${m.corner}`] = {
      type: 'choice',
      choice,
      probabilities: probs,
      confidence: Number(probs[choice].toFixed(3)),
    };
  }

  return parseDecisionResponse(
    {
      answers,
      usage: { total_tokens: 0, total_input_tokens: 0, total_output_tokens: 0 },
    },
    {
      model: `${DEFAULT_MODEL} (mock-dry-run)`,
      latencyMs: Math.max(1, Date.now() - t0),
      engine: 'mock-dry-run',
      cornerDeltaMm: dz,
      hasImage: Boolean(params.imageBase64),
    }
  );
}

module.exports = {
  DECISIONS_ENDPOINT,
  DEFAULT_MODEL,
  MOTOR_SPECS,
  resolveApiKey,
  cornerHeightDeltaMm,
  buildDecisionPayload,
  parseDecisionResponse,
  callGeminiDecision2,
  evaluateMockDecision2,
};
