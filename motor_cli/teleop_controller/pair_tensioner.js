'use strict';

// Center-Start 1cm-Slack Kinematic Hook Calibration & Cable Roll-Out Bookkeeping Engine
// Assumes the cradle starts at the geometric center of the box [0, 0, 132.5] mm and leveled [0, 0, 0].
// Goes one opposing pair at a time (1<->5, 2<->6, 3<->7, 4<->8):
//   1. Gives exactly `looseSlackMm` (default 10 mm = 1 cm) of loose cable on the other 7 spools
//      so the reeling-in motor never fights the other motors (and spools never bird's-nest!).
//   2. Moves smoothly along exact 3D inverse-kinematics paths (Center -> Hook A -> Hook B -> Center)
//      keeping the other 7 cables at exactly `ik(pos) + 10 mm` slack at every step.
//   3. Operator presses ENTER when each cable hits its hook -> immediately marks 0.0 mm and starts
//      exact roll-out bookkeeping so the robot's 3D position can be computed precisely via 6-DOF FK.
//   4. Never runs independently — only runs when explicitly started by the user.

const { MOTOR_SPECS } = require('../decision_leveler/decision_client');
const { loadKinematicsConfig, inverseKinematics } = require('../cdpr_kinematics');
const { clamp, sgToTensionPct } = require('./teleop_control');

const KIN_CFG = loadKinematicsConfig();

const PAIR_SETS = {
  diagonal: [
    { index: 1, name: 'Pair 1 (1 ↔ 5 · TOP_BR ↔ BOT_FL)', aCorner: 'TOP_BR', bCorner: 'BOT_FL' },
    { index: 2, name: 'Pair 2 (2 ↔ 6 · BOT_BR ↔ TOP_FL)', aCorner: 'BOT_BR', bCorner: 'TOP_FL' },
    { index: 3, name: 'Pair 3 (3 ↔ 7 · BOT_BL ↔ TOP_FR)', aCorner: 'BOT_BL', bCorner: 'TOP_FR' },
    { index: 4, name: 'Pair 4 (4 ↔ 8 · TOP_BL ↔ BOT_FR)', aCorner: 'TOP_BL', bCorner: 'BOT_FR' },
  ],
  corner: [
    { index: 1, name: 'Pair 1 BR (TOP_BR ↔ BOT_BR)', aCorner: 'TOP_BR', bCorner: 'BOT_BR' },
    { index: 2, name: 'Pair 2 BL (TOP_BL ↔ BOT_BL)', aCorner: 'TOP_BL', bCorner: 'BOT_BL' },
    { index: 3, name: 'Pair 3 FL (TOP_FL ↔ BOT_FL)', aCorner: 'TOP_FL', bCorner: 'BOT_FL' },
    { index: 4, name: 'Pair 4 FR (TOP_FR ↔ BOT_FR)', aCorner: 'TOP_FR', bCorner: 'BOT_FR' },
  ],
};

function motorByCorner(corner) {
  return MOTOR_SPECS.find((m) => m.corner === corner);
}

function getPairs(mode = 'diagonal') {
  const list = PAIR_SETS[mode === 'corner' ? 'corner' : 'diagonal'];
  return list.map((p) => {
    const mA = motorByCorner(p.aCorner);
    const mB = motorByCorner(p.bCorner);
    return { ...p, aId: mA.id, bId: mB.id };
  });
}

// Exact cradle center position [x, y, z] when `corner`'s lug touches `corner`'s hook (leveled rot=[0,0,0])
function hookCradlePosMm(corner) {
  const sp = KIN_CFG.pulleys?.[corner];
  if (!sp) return (KIN_CFG.homePos || [0, 0, 132.5]).slice();
  return [
    sp.anchor[0] - sp.lug[0],
    sp.anchor[1] - sp.lug[1],
    sp.anchor[2] - sp.lug[2],
  ];
}

// Optional StallGuard4 jump observer (displays live jump hints while operator decides when to press Enter)
class HookJumpDetector {
  constructor(opts = {}) {
    this.jumpThreshold = clamp(Number(opts.jumpThreshold ?? 18), 6, 45);
    this.sgDropRatio = clamp(Number(opts.sgDropRatio ?? 0.32), 0.15, 0.65);
    this.warmupSamples = clamp(Number(opts.warmupSamples ?? 3), 2, 5);
    this.samples = [];
    this.baseline = null;
    this.baselineSg = null;
    this.consecJump = 0;
  }

  push({ step, mm, sg, tension }) {
    const sgVal = (sg != null && Number.isFinite(Number(sg)) && Number(sg) > 0) ? Math.round(Number(sg)) : null;
    const t = tension != null ? clamp(Number(tension), 0, 100) : sgToTensionPct(sgVal);
    const prev = this.samples.length ? this.samples[this.samples.length - 1] : null;
    this.samples.push({ step, mm: Number(mm.toFixed(1)), sg: sgVal, tension: t });
    if (this.samples.length > 140) this.samples.shift();

    if (t == null) {
      return {
        hit: false, reason: null,
        baseline: this.baseline != null ? Number(this.baseline.toFixed(1)) : null,
        baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : null,
        deltaT: 0, sgDropPct: 0, tension: null, sg: sgVal,
      };
    }

    if (this.baseline == null) this.baseline = t;
    if (this.baselineSg == null && sgVal != null) this.baselineSg = sgVal;

    const valid = this.samples.filter((s) => s.tension != null);
    if (valid.length <= this.warmupSamples) {
      this.baseline = valid.reduce((a, s) => a + s.tension, 0) / valid.length;
      const sgList = valid.filter((s) => s.sg != null);
      if (sgList.length) this.baselineSg = sgList.reduce((a, s) => a + s.sg, 0) / sgList.length;
      return {
        hit: false, reason: 'warmup',
        baseline: Number(this.baseline.toFixed(1)),
        baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
        deltaT: 0, sgDropPct: 0, tension: t, sg: sgVal,
      };
    }

    const deltaT = t - this.baseline;
    const stepJump = prev?.tension != null ? (t - prev.tension) : 0;
    const sgDropFrac = (this.baselineSg && sgVal != null && this.baselineSg > 10)
      ? (this.baselineSg - sgVal) / this.baselineSg
      : 0;
    const sgDropPct = Math.round(sgDropFrac * 100);

    const sharp = deltaT >= this.jumpThreshold + 8 || (stepJump >= this.jumpThreshold && deltaT >= this.jumpThreshold * 0.75) || sgDropFrac >= this.sgDropRatio + 0.13;
    if (sharp) {
      return {
        hit: true,
        reason: `jump (T ${Math.round(this.baseline)}→${t} +${Math.round(deltaT)}, SG -${sgDropPct}%)`,
        baseline: Number(this.baseline.toFixed(1)),
        baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
        deltaT: Number(deltaT.toFixed(1)), sgDropPct, tension: t, sg: sgVal,
      };
    }

    if (deltaT >= this.jumpThreshold || sgDropFrac >= this.sgDropRatio) {
      this.consecJump += 1;
      if (this.consecJump >= 2) {
        return {
          hit: true,
          reason: `jump (T ${Math.round(this.baseline)}→${t} +${Math.round(deltaT)}, SG -${sgDropPct}%)`,
          baseline: Number(this.baseline.toFixed(1)),
          baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
          deltaT: Number(deltaT.toFixed(1)), sgDropPct, tension: t, sg: sgVal,
        };
      }
    } else {
      this.consecJump = 0;
      if (deltaT < this.jumpThreshold * 0.45 && sgDropFrac < this.sgDropRatio * 0.45) {
        this.baseline = this.baseline * 0.85 + t * 0.15;
        if (sgVal != null && this.baselineSg != null) this.baselineSg = this.baselineSg * 0.85 + sgVal * 0.15;
      }
    }

    return {
      hit: false, reason: null,
      baseline: Number(this.baseline.toFixed(1)),
      baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
      deltaT: Number(deltaT.toFixed(1)), sgDropPct, tension: t, sg: sgVal,
    };
  }
}

function createInitialPairState() {
  return {
    running: false,
    stopMode: 'manual',      // 'manual' (YOU press Enter when cable hits hook!) | 'auto'
    mode: 'diagonal',        // 'diagonal' (1<->5, 2<->6, 3<->7, 4<->8) | 'corner'
    looseSlackMm: 10.0,      // Exact 1 cm (10 mm) loose cable provided on all other 7 spools!
    stepMm: 3.0,             // Smooth coordinated IK step size (mm along pulling cable)
    feedMmS: 24,             // Smooth steady pull speed
    extraCreepMaxMm: 140,    // Extra creep past nominal 0 mm if physical hook is slightly further
    returnToCenter: true,    // Smoothly return cradle to center [0, 0, 132.5] after each pair
    activePairIndex: null,
    activePairName: '',
    activeMotorId: null,
    activeCorner: null,
    partnerMotorId: null,
    phase: 'IDLE',           // IDLE | SLACK_1CM | PULL_A | PULL_B | RETURN_CENTER | DONE | STOPPED | ERROR
    baselineT: null,
    baselineSg: null,
    currentT: null,
    currentSg: null,
    deltaT: 0,
    sgDropPct: 0,
    jumpNoticed: false,
    jumpNoticeInfo: null,
    travelMm: 0,
    lastHit: null,
    trace: [],
    pairResults: {},
    motorHits: {},
  };
}

// Helper: execute one coordinated 8-motor move to reach desired target lengths `targetLenById`
// from our current tracked lengths `estLenById`, updating `estLenById` from exact actual motion.
async function stepAllMotorsToTargetLengths({
  rig,
  estLenById,
  targetLenById,
  feedMmS,
  sampleSg = false,
  maxChunkMm = 6.0,
  onProgress,
  signal,
}) {
  const totalMoves = [];
  for (const m of MOTOR_SPECS) {
    const cur = estLenById[m.id];
    const tgt = targetLenById[m.id];
    if (!Number.isFinite(cur) || !Number.isFinite(tgt)) continue;
    // Positive mmSigned = reel IN (shorten cable from cur -> tgt)
    const reelIn = cur - tgt;
    if (Math.abs(reelIn) >= 0.05) {
      totalMoves.push({ motorId: m.id, mmSigned: reelIn });
    }
  }
  if (!totalMoves.length) return { sgByMotor: null, actualMmByMotor: {} };

  const maxAbs = Math.max(...totalMoves.map((mv) => Math.abs(mv.mmSigned)));
  const chunks = Math.max(1, Math.ceil(maxAbs / maxChunkMm));
  let lastSg = null;
  const totalActual = {};

  for (let c = 0; c < chunks; c++) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    const stepMoves = totalMoves.map((mv) => ({
      motorId: mv.motorId,
      mmSigned: Number((mv.mmSigned / chunks).toFixed(3)),
    }));
    const res = await rig.reelCables({
      moves: stepMoves,
      feedMmS,
      sampleSg: sampleSg && c === chunks - 1,
    }, { signal });

    for (const sm of stepMoves) {
      const act = res?.actualMmByMotor?.[sm.motorId] ?? sm.mmSigned;
      estLenById[sm.motorId] = Math.max(0, estLenById[sm.motorId] - act);
      totalActual[sm.motorId] = (totalActual[sm.motorId] || 0) + act;
    }
    if (res?.sgByMotor) lastSg = res.sgByMotor;
    if (onProgress) onProgress({ sgPatch: res?.sgByMotor || null, activeMoves: stepMoves });
  }
  return { sgByMotor: lastSg, actualMmByMotor: totalActual };
}

// Smoothly pull `pullId` (`pullCorner`) all the way from `startPos` to its hook `hookCradlePosMm(pullCorner)`
// while keeping ALL OTHER 7 CABLES at exactly `ik(pos) + looseSlackMm` (10 mm = 1 cm loose!).
// Stops the instant the user presses Enter (or auto jump if stopMode === 'auto'), marks 0.0 mm!
async function kinematicPullToHook({
  rig,
  mode,
  pullId,
  pullCorner,
  partnerId,
  startPos,
  estLenById,
  opts,
  pairState,
  isUserStopRequested,
  clearUserStop,
  onHookZeroed,
  onProgress,
  signal,
}) {
  const manualStop = (opts.stopMode || 'manual') === 'manual';
  const slackMm = clamp(Number(opts.looseSlackMm ?? 10.0), 2, 40);
  const stepMm = clamp(Number(opts.stepMm ?? 3.0), 1.0, 6.0);
  const feedMmS = clamp(Number(opts.feedMmS ?? 24), 10, 42);
  const extraCreepMaxMm = clamp(Number(opts.extraCreepMaxMm ?? 140), 20, 350);

  if (clearUserStop) clearUserStop();

  const detector = new HookJumpDetector({ jumpThreshold: 18, sgDropRatio: 0.32, warmupSamples: 3 });

  pairState.activeMotorId = pullId;
  pairState.activeCorner = pullCorner;
  pairState.partnerMotorId = partnerId;
  pairState.baselineT = null;
  pairState.baselineSg = null;
  pairState.currentT = null;
  pairState.currentSg = null;
  pairState.deltaT = 0;
  pairState.sgDropPct = 0;
  pairState.jumpNoticed = false;
  pairState.jumpNoticeInfo = null;
  pairState.travelMm = 0;
  pairState.trace = [];

  // Phase 0: Adjust slack cleanly at `startPos` -> pulling cable has 0 mm slack, other 7 have exact `slackMm` (10 mm = 1 cm)!
  const ikStart = inverseKinematics({ pos: startPos, rot: [0, 0, 0] }, KIN_CFG);
  const initTargets = {};
  for (const m of MOTOR_SPECS) {
    initTargets[m.id] = ikStart[m.corner].lengthMm + (m.id === pullId ? 0 : slackMm);
  }
  await stepAllMotorsToTargetLengths({
    rig, estLenById, targetLenById: initTargets, feedMmS, sampleSg: false, maxChunkMm: 6.0, onProgress, signal,
  });

  // Compute straight 3D path from `startPos` -> `targetPos` (where pullCorner's lug touches pullCorner's hook!)
  const targetPos = hookCradlePosMm(pullCorner);
  const pathDist = Math.hypot(targetPos[0] - startPos[0], targetPos[1] - startPos[1], targetPos[2] - startPos[2]);
  const nNominalSteps = Math.max(1, Math.ceil(pathDist / stepMm));

  // Unit pull vector (from startPos toward targetPos) for smooth creep if physical hook is slightly beyond nominal 0
  const ux = pathDist > 1e-3 ? (targetPos[0] - startPos[0]) / pathDist : 0;
  const uy = pathDist > 1e-3 ? (targetPos[1] - startPos[1]) / pathDist : 0;
  const uz = pathDist > 1e-3 ? (targetPos[2] - startPos[2]) / pathDist : 0;

  let curPos = startPos.slice();
  let traveled = 0;
  let stepIdx = 0;
  let peakT = 0;
  let hitResult = null;

  const simHitAtDist = Math.max(12, pathDist - 6 + ((pullId * 3) % 12));

  const recordStepTelemetry = (sg, moveDist) => {
    traveled += moveDist;
    let useSg = sg;
    if (mode === 'SIM') {
      const over = traveled - simHitAtDist;
      useSg = over < 0
        ? Math.round(clamp(95 + Math.sin(stepIdx * 0.7) * 4, 50, 150))
        : Math.round(clamp(32 - over * 3, 10, 45));
    }
    const tension = sgToTensionPct(useSg);
    const check = detector.push({ step: stepIdx, mm: traveled, sg: useSg, tension });
    if (check.tension != null && check.tension > peakT) peakT = check.tension;
    pairState.baselineT = check.baseline;
    pairState.baselineSg = check.baselineSg;
    pairState.currentT = check.tension;
    pairState.currentSg = check.sg;
    pairState.deltaT = check.deltaT;
    pairState.sgDropPct = check.sgDropPct;
    pairState.travelMm = Number(traveled.toFixed(1));
    pairState.trace.push({ mm: Number(traveled.toFixed(1)), tension: check.tension, baseline: check.baseline, sg: check.sg });
    if (pairState.trace.length > 90) pairState.trace.shift();
    if (check.hit && !pairState.jumpNoticed) {
      pairState.jumpNoticed = true;
      pairState.jumpNoticeInfo = {
        baselineT: check.baseline, peakT: check.tension,
        deltaT: check.deltaT, sgDropPct: check.sgDropPct,
        travelMm: Number(traveled.toFixed(1)), reason: check.reason,
      };
    }
    return { check, useSg };
  };

  const makeUserHit = () => ({
    hit: true, stoppedBy: 'user', motorId: pullId, corner: pullCorner,
    baselineT: pairState.baselineT, peakT: Math.max(peakT, pairState.currentT ?? 0),
    deltaT: pairState.jumpNoticeInfo?.deltaT ?? pairState.deltaT,
    travelMm: Number(traveled.toFixed(1)),
    reason: 'user_enter', at: new Date().toISOString(),
  });

  // 1. Nominal exact-IK path from `startPos` -> `targetPos` (keeping all other 7 cables at exact `ik(pos) + 10 mm`!)
  for (let s = 1; s <= nNominalSteps; s++) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = makeUserHit();
      break;
    }

    stepIdx += 1;
    const u = s / nNominalSteps;
    const nextPos = [
      startPos[0] + (targetPos[0] - startPos[0]) * u,
      startPos[1] + (targetPos[1] - startPos[1]) * u,
      startPos[2] + (targetPos[2] - startPos[2]) * u,
    ];
    const ikNext = inverseKinematics({ pos: nextPos, rot: [0, 0, 0] }, KIN_CFG);
    const tgtLen = {};
    for (const m of MOTOR_SPECS) {
      tgtLen[m.id] = ikNext[m.corner].lengthMm + (m.id === pullId ? 0 : slackMm);
    }

    const r = await stepAllMotorsToTargetLengths({
      rig, estLenById, targetLenById: tgtLen, feedMmS, sampleSg: true, maxChunkMm: stepMm + 2, onProgress, signal,
    });
    curPos = nextPos;

    const sg = r.sgByMotor?.[pullId] ?? r.sgByMotor?.[String(pullId)] ?? null;
    const { check } = recordStepTelemetry(sg, pathDist / nNominalSteps);
    if (onProgress) onProgress({ sgPatch: sg ? { [pullId]: sg } : null });

    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = makeUserHit();
      break;
    }
    if (!manualStop && check.hit) {
      hitResult = {
        hit: true, stoppedBy: 'auto', motorId: pullId, corner: pullCorner,
        baselineT: check.baseline, peakT: check.tension, deltaT: check.deltaT,
        travelMm: Number(traveled.toFixed(1)), reason: check.reason, at: new Date().toISOString(),
      };
      break;
    }
  }

  // 2. If physical hook wasn't reached yet at nominal `targetPos`, continue gentle creep until YOU press Enter!
  let creeped = 0;
  const creepStep = Math.min(2.5, stepMm);
  while (!hitResult && creeped < extraCreepMaxMm) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = makeUserHit();
      break;
    }

    stepIdx += 1;
    // Project creep along pull direction so cables lengthening toward anchor_T pay out smoothly (never tightening!)
    const ikAtHook = inverseKinematics({ pos: targetPos, rot: [0, 0, 0] }, KIN_CFG);
    const moves = [{ motorId: pullId, mmSigned: +creepStep }];
    for (const m of MOTOR_SPECS) {
      if (m.id === pullId) continue;
      const uVec = ikAtHook[m.corner].unit; // unit vector from lug toward anchor_m
      // Moving cradle along (ux, uy, uz) lengthens cable m by -(uVec . uPull) * creepStep
      const dot = uVec[0] * ux + uVec[1] * uy + uVec[2] * uz;
      const needOut = dot < 0 ? Math.abs(dot) * creepStep : 0;
      if (needOut > 0.15) {
        moves.push({ motorId: m.id, mmSigned: -Number(needOut.toFixed(2)) });
      }
    }

    const res = await rig.reelCables({ moves, feedMmS: Math.max(16, feedMmS - 4), sampleSg: true }, { signal });
    for (const mv of moves) {
      const act = res?.actualMmByMotor?.[mv.motorId] ?? mv.mmSigned;
      estLenById[mv.motorId] = Math.max(0, estLenById[mv.motorId] - act);
    }
    creeped += creepStep;

    const sg = res?.sgByMotor?.[pullId] ?? res?.sgByMotor?.[String(pullId)] ?? null;
    const { check } = recordStepTelemetry(sg, creepStep);
    if (onProgress) onProgress({ sgPatch: res?.sgByMotor || null, activeMoves: moves });

    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = makeUserHit();
      break;
    }
    if (!manualStop && check.hit) {
      hitResult = {
        hit: true, stoppedBy: 'auto', motorId: pullId, corner: pullCorner,
        baselineT: check.baseline, peakT: check.tension, deltaT: check.deltaT,
        travelMm: Number(traveled.toFixed(1)), reason: check.reason, at: new Date().toISOString(),
      };
      break;
    }
  }

  if (!hitResult) {
    hitResult = {
      hit: false, stoppedBy: 'limit', motorId: pullId, corner: pullCorner,
      baselineT: pairState.baselineT, peakT: Math.max(peakT, pairState.currentT ?? 0),
      deltaT: pairState.deltaT, travelMm: Number(traveled.toFixed(1)),
      reason: 'max_creep_limit', at: new Date().toISOString(),
    };
  }

  // EXACT ZERO MARKING AT HOOK: unrolled distance from hook = 0.0 mm!
  if (hitResult.hit) {
    estLenById[pullId] = 0.0;
    if (onHookZeroed) await onHookZeroed(pullId, pullCorner, hitResult);
  }

  pairState.lastHit = hitResult;
  pairState.motorHits[pullId] = hitResult;
  // Return exact hook cradle position as our new anchor for the next kinematic segment
  return { hitResult, endPos: hitResult.hit ? targetPos.slice() : curPos.slice() };
}

// Run the center-start 1cm-slack pair calibration for 1 selected pair or all 4 pairs
async function runPairTensionSequence({
  rig,
  mode,
  pairIndices = [1, 2, 3, 4],
  opts = {},
  pairState,
  getBookedMotor,
  onHookZeroed,
  isUserStopRequested,
  clearUserStop,
  onProgress,
  onLog,
  signal,
}) {
  const allPairs = getPairs(opts.mode || pairState.mode || 'diagonal');
  const selected = allPairs.filter((p) => pairIndices.includes(p.index));
  if (!selected.length) throw new Error('No valid line pairs selected');

  pairState.running = true;
  pairState.stopMode = (opts.stopMode === 'auto' || opts.stopMode === 'manual') ? opts.stopMode : (pairState.stopMode || 'manual');
  pairState.mode = opts.mode || pairState.mode || 'diagonal';
  pairState.looseSlackMm = clamp(Number(opts.looseSlackMm ?? pairState.looseSlackMm ?? 10.0), 2, 40);
  pairState.stepMm = clamp(Number(opts.stepMm ?? pairState.stepMm ?? 3.0), 1.0, 6.0);
  pairState.feedMmS = clamp(Number(opts.feedMmS ?? pairState.feedMmS ?? 24), 10, 42);
  pairState.returnToCenter = opts.returnToCenter !== undefined ? Boolean(opts.returnToCenter) : pairState.returnToCenter;

  const log = (lvl, msg) => { if (onLog) onLog(lvl, msg); };
  const notify = (extra = {}) => { if (onProgress) onProgress(extra); };

  const centerPos = (KIN_CFG.homePos || [0, 0, 132.5]).slice();
  const ikCenter = inverseKinematics({ pos: centerPos, rot: [0, 0, 0] }, KIN_CFG);

  // Initialize tracked lengths: use exact booked `rolledOutMm` for any already-zeroed cable,
  // and exact center IK length `ikCenter[corner].lengthMm` for unzeroed cables (cradle starts centered & leveled!)
  const estLenById = {};
  for (const m of MOTOR_SPECS) {
    const bm = getBookedMotor ? getBookedMotor(m.id) : null;
    estLenById[m.id] = (bm && bm.zeroed && bm.rolledOutMm != null)
      ? bm.rolledOutMm
      : ikCenter[m.corner].lengthMm;
  }

  let curPos = centerPos.slice();

  try {
    await rig.holdAll(true);

    for (const pair of selected) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });

      pairState.activePairIndex = pair.index;
      pairState.activePairName = pair.name;
      pairState.pairResults[pair.index] = {
        name: pair.name, aId: pair.aId, bId: pair.bId,
        aCorner: pair.aCorner, bCorner: pair.bCorner,
        aHit: null, bHit: null, spanMm: 0, done: false,
      };

      log('info', `Starting ${pair.name} from centered cradle — giving ${pairState.looseSlackMm} mm (1 cm) slack on other 7 spools; press ENTER when M${pair.aId} ${pair.aCorner} hits its hook!`);

      // 1. Center -> Hook A (with exact 10 mm slack on other 7 cables!)
      pairState.phase = 'PULL_A';
      notify();
      const resA = await kinematicPullToHook({
        rig, mode,
        pullId: pair.aId, pullCorner: pair.aCorner, partnerId: pair.bId,
        startPos: curPos, estLenById,
        opts: pairState, pairState, isUserStopRequested, clearUserStop,
        onHookZeroed, onProgress: notify, signal,
      });
      pairState.pairResults[pair.index].aHit = resA.hitResult;
      curPos = resA.endPos;
      log('ok', `ZEROED M${pair.aId} ${pair.aCorner} = 0.0 mm at hook! Moving to partner M${pair.bId} ${pair.bCorner} with ${pairState.looseSlackMm} mm slack on other 7 — press ENTER at its hook!`);
      notify();

      // 2. Hook A -> Hook B (all other 7 cables — including newly-zeroed M_A — stay exactly 10 mm loose!)
      pairState.phase = 'PULL_B';
      notify();
      const resB = await kinematicPullToHook({
        rig, mode,
        pullId: pair.bId, pullCorner: pair.bCorner, partnerId: pair.aId,
        startPos: curPos, estLenById,
        opts: pairState, pairState, isUserStopRequested, clearUserStop,
        onHookZeroed, onProgress: notify, signal,
      });
      pairState.pairResults[pair.index].bHit = resB.hitResult;
      curPos = resB.endPos;
      const bA = getBookedMotor ? getBookedMotor(pair.aId) : null;
      const spanMm = Number((bA?.rolledOutMm ?? resB.hitResult.travelMm).toFixed(1));
      pairState.pairResults[pair.index].spanMm = spanMm;
      log('ok', `ZEROED M${pair.bId} ${pair.bCorner} = 0.0 mm at hook! (M${pair.aId} unrolled ${spanMm} mm)`);
      notify();

      // 3. Smoothly return cradle from Hook B -> Center [0, 0, 132.5] (taking up the 1 cm slack cleanly!)
      if (pairState.returnToCenter) {
        pairState.phase = 'RETURN_CENTER';
        notify();
        const distBack = Math.hypot(centerPos[0] - curPos[0], centerPos[1] - curPos[1], centerPos[2] - curPos[2]);
        const nBack = Math.max(1, Math.ceil(distBack / 8));
        const isLastPair = pair === selected[selected.length - 1];
        for (let s = 1; s <= nBack; s++) {
          if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
          const u = s / nBack;
          const pNext = [
            curPos[0] + (centerPos[0] - curPos[0]) * u,
            curPos[1] + (centerPos[1] - curPos[1]) * u,
            curPos[2] + (centerPos[2] - curPos[2]) * u,
          ];
          const ikNext = inverseKinematics({ pos: pNext, rot: [0, 0, 0] }, KIN_CFG);
          // Smoothly taper off the 1 cm slack on the final steps back to Center!
          const remSlack = isLastPair ? pairState.looseSlackMm * (1 - u) : pairState.looseSlackMm * (1 - u * 0.5);
          const tgtLen = {};
          for (const m of MOTOR_SPECS) {
            tgtLen[m.id] = ikNext[m.corner].lengthMm + remSlack;
          }
          await stepAllMotorsToTargetLengths({
            rig, estLenById, targetLenById: tgtLen,
            feedMmS: Math.min(34, pairState.feedMmS + 6),
            sampleSg: false, maxChunkMm: 10, onProgress: notify, signal,
          });
        }
        curPos = centerPos.slice();
        const bAEnd = getBookedMotor ? getBookedMotor(pair.aId) : null;
        const bBEnd = getBookedMotor ? getBookedMotor(pair.bId) : null;
        log('ok', `${pair.name} returned to center! Booked lengths: M${pair.aId}=${bAEnd?.rolledOutMm?.toFixed(1) ?? '—'}mm, M${pair.bId}=${bBEnd?.rolledOutMm?.toFixed(1) ?? '—'}mm`);
      }

      pairState.pairResults[pair.index].done = true;
      notify();
    }

    await rig.holdAll(true);
    pairState.phase = 'DONE';
    log('ok', `Center-start calibration complete (${selected.length} pair${selected.length > 1 ? 's' : ''}, cradle returned to center).`);
  } catch (err) {
    if (err.aborted || signal?.aborted) {
      pairState.phase = 'STOPPED';
      log('warn', 'Calibration stopped.');
    } else {
      pairState.phase = 'ERROR';
      log('error', `Calibration failed: ${err.message}`);
    }
    try { await rig.holdAll(true); } catch {}
  } finally {
    pairState.running = false;
    pairState.activeMotorId = null;
    pairState.activeCorner = null;
    pairState.partnerMotorId = null;
    pairState.jumpNoticed = false;
    notify();
  }
}

module.exports = {
  PAIR_SETS,
  getPairs,
  hookCradlePosMm,
  HookJumpDetector,
  createInitialPairState,
  kinematicPullToHook,
  runPairTensionSequence,
};
