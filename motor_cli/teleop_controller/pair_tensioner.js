'use strict';

// Pair-by-Pair User-Confirmed Hook-Zeroing & Cable Roll-Out Bookkeeping Engine
// Runs ONLY when explicitly started by the operator (never independently):
//   - Goes one opposing pair at a time: 1<->5, 2<->6, 3<->7, 4<->8
//   - Operator presses Enter (or clicks "Hit Hook!") when each cable reaches its hook
//   - Marks that cable at 0.0 mm the exact moment Enter is pressed and starts exact
//     roll-out bookkeeping (every mm paid out / reeled in afterward is tracked)
//   - Already-zeroed cables stay HELD and are paid out under stepper control to generous
//     clearance so they NEVER slip and NEVER restrict the next pair!

const { MOTOR_SPECS } = require('../decision_leveler/decision_client');
const { loadKinematicsConfig, inverseKinematics } = require('../cdpr_kinematics');
const { clamp, sgToTensionPct, tensionPctToTargetSg } = require('./teleop_control');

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

// Compute EXACT worst-case clearance length (mm) for an already-zeroed cable `otherCorner`
// when `targetCorner`'s lug is pulled all the way to `targetCorner`'s hook inside the 3030 cube.
// Uses the true 3D hook positions + cradle lug geometry bounded to the physical cube interior,
// plus generous slack margin, so an already-zeroed HELD cable can NEVER restrict pulling
// any other cable all the way into its hook — while keeping 100% exact step bookkeeping!
function computeSafeClearanceMm(otherCorner, targetCorner, slackMarginMm = 65) {
  const spO = KIN_CFG.pulleys?.[otherCorner];
  const spT = KIN_CFG.pulleys?.[targetCorner];
  if (!spO || !spT) return 450;

  // Cube interior bounding box derived from all 8 hook anchors
  const anchors = Object.values(KIN_CFG.pulleys || {}).map((p) => p.anchor);
  const xMin = Math.min(...anchors.map((a) => a[0]));
  const xMax = Math.max(...anchors.map((a) => a[0]));
  const yMin = Math.min(...anchors.map((a) => a[1]));
  const yMax = Math.max(...anchors.map((a) => a[1]));
  const zMin = Math.min(...anchors.map((a) => a[2]));
  const zMax = Math.max(...anchors.map((a) => a[2]));

  // Relative vector between lug_O and lug_T on the rigid cradle
  const relLug = [
    spO.lug[0] - spT.lug[0],
    spO.lug[1] - spT.lug[1],
    spO.lug[2] - spT.lug[2],
  ];
  const dLug = Math.hypot(relLug[0], relLug[1], relLug[2]);

  // 1. Exact upright cradle with lug_T == anchor_T
  const lugOUp = [
    spT.anchor[0] + relLug[0],
    spT.anchor[1] + relLug[1],
    spT.anchor[2] + relLug[2],
  ];
  let maxDist = Math.hypot(
    spO.anchor[0] - lugOUp[0],
    spO.anchor[1] - lugOUp[1],
    spO.anchor[2] - lugOUp[2]
  );

  // 2. Worst-case arbitrary 3D cradle swing/tilt/hang while lug_T is pinned at anchor_T:
  //    lug_O lies on the sphere of radius dLug around anchor_T, clipped to the physical cube interior!
  const stepAng = Math.PI / 6; // 30 deg azimuth & elevation sphere sample
  for (let phi = -Math.PI / 2; phi <= Math.PI / 2 + 1e-6; phi += stepAng) {
    const cp = Math.cos(phi), sp = Math.sin(phi);
    for (let th = 0; th < Math.PI * 2 - 1e-6; th += stepAng) {
      const lx = clamp(spT.anchor[0] + dLug * cp * Math.cos(th), xMin, xMax);
      const ly = clamp(spT.anchor[1] + dLug * cp * Math.sin(th), yMin, yMax);
      const lz = clamp(spT.anchor[2] + dLug * sp, zMin, zMax);
      const d = Math.hypot(spO.anchor[0] - lx, spO.anchor[1] - ly, spO.anchor[2] - lz);
      if (d > maxDist) maxDist = d;
    }
  }

  // 3. Also guarantee at least full anchor-to-anchor distance + slackMargin (never clipped below cube diagonal!)
  const dAnchors = Math.hypot(
    spO.anchor[0] - spT.anchor[0],
    spO.anchor[1] - spT.anchor[1],
    spO.anchor[2] - spT.anchor[2]
  );
  maxDist = Math.max(maxDist, dAnchors);

  // No artificial 420 mm ceiling that would choke the 475 mm cube diagonal!
  return Math.round(clamp(maxDist + slackMarginMm, 260, 620));
}

// Optional StallGuard4 jump observer (notices & displays jumps without stopping in manual mode)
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
    stopMode: 'manual',      // 'manual' (YOU press Enter when it hits hook!) | 'auto'
    mode: 'diagonal',        // 'diagonal' (1<->5, 2<->6, 3<->7, 4<->8) | 'corner'
    otherMotors: 'smart',    // 'smart' (already-zeroed stay HELD + paid out to clearance; unzeroed freewheel!) | 'release' | 'hold'
    jumpThreshold: 18,
    sgDropRatio: 0.32,
    stepMm: 3.0,             // Smooth steady pull step so stopping with Enter is super accurate
    feedMmS: 24,             // Comfortable speed for watching the cradle approach the hook
    backoffMm: 3.0,          // Gentle backoff right after marking 0.0 mm at hook (booked as +3.0 mm!)
    preSlackMm: 70,          // Active initial slack paid out on unzeroed cables before pulling so nothing starts taut!
    maxUnzeroedPayoutMm: 260,// Safe cap per unzeroed cable so spools never bird's-nest
    maxTravelMm: 650,        // High cap so it never cuts off prematurely while you watch
    centerAfterPair: true,   // After both hooks in a pair are marked, move pair back to midpoint
    activePairIndex: null,
    activePairName: '',
    activeMotorId: null,
    activeCorner: null,
    partnerMotorId: null,
    phase: 'IDLE',           // IDLE | CLEARANCE | PULL_A | PULL_B | CENTER_PAIR | DONE | STOPPED | ERROR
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

// Smoothly pay out any ALREADY-ZEROED non-pair cables to exact cube-geometry clearance while
// keeping them HELD (so their booked cable length stays 100% accurate and never restricts pulling!).
async function ensureZeroedClearance({
  rig,
  pair,
  targetCorner,
  getBookedMotor,
  feedMmS,
  onProgress,
  onLog,
  signal,
}) {
  const payoutMoves = [];
  const details = [];
  for (const m of MOTOR_SPECS) {
    if (m.id === pair.aId || m.id === pair.bId) continue;
    const bm = getBookedMotor ? getBookedMotor(m.id) : null;
    if (!bm || !bm.zeroed || bm.rolledOutMm == null) continue;
    const neededMm = computeSafeClearanceMm(m.corner, targetCorner, 65);
    const extraOut = neededMm - bm.rolledOutMm;
    if (extraOut > 4) {
      payoutMoves.push({ motorId: m.id, mmSigned: -Number(extraOut.toFixed(1)) });
      details.push(`M${m.id} ${m.corner}→${neededMm}mm (+${Math.round(extraOut)}mm)`);
    }
  }
  if (!payoutMoves.length) return;

  if (onLog) {
    onLog('info', `Giving cube clearance for ${targetCorner}: ${details.join(', ')}`);
  }
  const maxAbs = Math.max(...payoutMoves.map((mv) => Math.abs(mv.mmSigned)));
  const chunks = Math.max(1, Math.ceil(maxAbs / 14));
  for (let c = 0; c < chunks; c++) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    const stepMoves = payoutMoves.map((mv) => ({
      motorId: mv.motorId,
      mmSigned: Number((mv.mmSigned / chunks).toFixed(3)),
    }));
    await rig.reelCables({ moves: stepMoves, feedMmS: Math.min(38, feedMmS + 12), sampleSg: false }, { signal });
    if (onProgress) onProgress({ activeMoves: stepMoves });
  }
}

// Actively pre-pay out slack on ALL UNZEROED non-pulling cables before pulling a cable to its hook
// so cables that started taut at center immediately go loose (zero NEMA17 cogging/friction drag!).
async function preSlackUnzeroedCables({
  rig,
  pullId,
  getBookedMotor,
  unzeroedPaidOut,
  preSlackMm = 70,
  maxUnzeroedPayoutMm = 260,
  feedMmS = 28,
  onProgress,
  onLog,
  signal,
}) {
  const moves = [];
  for (const m of MOTOR_SPECS) {
    if (m.id === pullId) continue;
    const bm = getBookedMotor ? getBookedMotor(m.id) : null;
    if (bm && bm.zeroed) continue; // Already-zeroed cables are handled by exact cube clearance!
    const paid = unzeroedPaidOut[m.id] || 0;
    const need = Math.min(preSlackMm - paid, maxUnzeroedPayoutMm - paid);
    if (need > 4) {
      moves.push({ motorId: m.id, mmSigned: -Number(need.toFixed(1)) });
    }
  }
  if (!moves.length) return;

  if (onLog) {
    onLog('info', `Actively giving ${preSlackMm} mm initial slack to ${moves.length} unzeroed cable(s) so nothing fights M${pullId}...`);
  }
  const maxAbs = Math.max(...moves.map((mv) => Math.abs(mv.mmSigned)));
  const chunks = Math.max(1, Math.ceil(maxAbs / 14));
  for (let c = 0; c < chunks; c++) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    const stepMoves = moves.map((mv) => ({
      motorId: mv.motorId,
      mmSigned: Number((mv.mmSigned / chunks).toFixed(3)),
    }));
    await rig.reelCables({ moves: stepMoves, feedMmS: Math.min(38, feedMmS + 10), sampleSg: false }, { signal });
    for (const sm of stepMoves) {
      unzeroedPaidOut[sm.motorId] = (unzeroedPaidOut[sm.motorId] || 0) + Math.abs(sm.mmSigned);
    }
    if (onProgress) onProgress({ activeMoves: stepMoves });
  }
}

async function pullCableToHook({
  rig,
  mode,
  pullId,
  pullCorner,
  partnerId,
  payOutPartner,
  getBookedMotor,
  unzeroedPaidOut,
  opts,
  pairState,
  isUserStopRequested,
  clearUserStop,
  onHookZeroed,
  onProgress,
  onLog,
  signal,
}) {
  const manualStop = (opts.stopMode || 'manual') === 'manual';
  const stepMm = clamp(Number(opts.stepMm ?? 3.0), 1.0, 8.0);
  const feedMmS = clamp(Number(opts.feedMmS ?? 24), 10, 45);
  const maxTravelMm = clamp(Number(opts.maxTravelMm ?? 650), 20, 900);
  const backoffMm = clamp(Number(opts.backoffMm ?? 3.0), 0, 12);
  const maxUnz = clamp(Number(opts.maxUnzeroedPayoutMm ?? 260), 80, 480);

  if (clearUserStop) clearUserStop();

  const detector = new HookJumpDetector({
    jumpThreshold: opts.jumpThreshold,
    sgDropRatio: opts.sgDropRatio ?? 0.32,
    warmupSamples: 3,
  });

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

  const simHookDistMm = 28 + ((pullId * 9) % 24);
  const simBaseSg = 95 + ((pullId * 9) % 30);

  let traveled = 0;
  let stepIdx = 0;
  let hitResult = null;
  let peakT = 0;

  while (traveled < maxTravelMm) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = {
        hit: true, stoppedBy: 'user', motorId: pullId, corner: pullCorner,
        baselineT: pairState.baselineT, peakT: Math.max(peakT, pairState.currentT ?? 0),
        deltaT: pairState.jumpNoticeInfo?.deltaT ?? pairState.deltaT,
        travelMm: Number(traveled.toFixed(1)),
        reason: 'user_enter', at: new Date().toISOString(),
      };
      break;
    }

    stepIdx += 1;
    const moves = [{ motorId: pullId, mmSigned: +stepMm }];
    // 1. Pay out partner cable 1.15x faster (fully booked if zeroed, counted in budget if unzeroed)
    if (payOutPartner && partnerId) {
      moves.push({ motorId: partnerId, mmSigned: -Number((stepMm * 1.15).toFixed(2)) });
    }
    // 2. Actively co-pay out ALL OTHER UNZEROED cables simultaneously (up to safe budget)
    //    so NEMA17 detent torque / spool friction NEVER restricts pulling toward the hook!
    if (opts.otherMotors !== 'hold' && unzeroedPaidOut) {
      for (const m of MOTOR_SPECS) {
        if (m.id === pullId || m.id === partnerId) continue;
        const bm = getBookedMotor ? getBookedMotor(m.id) : null;
        if (bm && bm.zeroed) continue; // Already-zeroed cables already got exact cube clearance!
        const paid = unzeroedPaidOut[m.id] || 0;
        if (paid < maxUnz) {
          const coMm = Number(Math.min(stepMm * 1.1, maxUnz - paid).toFixed(2));
          if (coMm > 0.1) {
            moves.push({ motorId: m.id, mmSigned: -coMm });
            unzeroedPaidOut[m.id] = paid + coMm;
          }
        }
      }
    }

    const res = await rig.reelCables({ moves, feedMmS, sampleSg: true }, { signal });
    const actualPull = Math.abs(Number(res?.actualMmByMotor?.[pullId] ?? stepMm));
    traveled += actualPull;

    let sg = res?.sgByMotor?.[pullId] ?? res?.sgByMotor?.[String(pullId)] ?? null;
    if (mode === 'SIM') {
      const over = traveled - simHookDistMm;
      sg = over < 0
        ? Math.round(clamp(simBaseSg + Math.sin(stepIdx * 0.8) * 4, 50, 180))
        : Math.round(clamp(simBaseSg * 0.35 - over * 3, 10, 50));
    }
    const tension = sgToTensionPct(sg);

    const check = detector.push({ step: stepIdx, mm: traveled, sg, tension });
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

    const sgPatch = sg != null ? { [pullId]: sg } : null;
    if (onProgress) onProgress({ sgPatch, activeMoves: moves });

    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = {
        hit: true, stoppedBy: 'user', motorId: pullId, corner: pullCorner,
        baselineT: check.baseline, peakT: Math.max(peakT, check.tension ?? 0),
        deltaT: pairState.jumpNoticeInfo?.deltaT ?? check.deltaT,
        travelMm: Number(traveled.toFixed(1)), sgResult: sg,
        reason: 'user_enter', at: new Date().toISOString(),
      };
      break;
    }

    if (!manualStop && check.hit) {
      hitResult = {
        hit: true, stoppedBy: 'auto', motorId: pullId, corner: pullCorner,
        baselineT: check.baseline, peakT: check.tension,
        deltaT: check.deltaT, sgDropPct: check.sgDropPct,
        travelMm: Number(traveled.toFixed(1)), sgResult: sg,
        reason: check.reason, at: new Date().toISOString(),
      };
      break;
    }
  }

  if (!hitResult) {
    hitResult = {
      hit: false, stoppedBy: 'limit', motorId: pullId, corner: pullCorner,
      baselineT: pairState.baselineT, peakT: Math.max(peakT, pairState.currentT ?? 0),
      deltaT: pairState.deltaT, travelMm: Number(traveled.toFixed(1)),
      reason: `max_travel (${maxTravelMm} mm)`, at: new Date().toISOString(),
    };
  }

  // BOOKKEEPING STARTS RIGHT HERE AT THE EXACT HOOK CONTACT POINT (0.0 mm rolled out)!
  if (hitResult.hit && onHookZeroed) {
    await onHookZeroed(pullId, pullCorner, hitResult);
  }

  // Gentle backoff right after marking 0.0 mm -> immediately booked as +backoffMm rolled out!
  if (backoffMm > 0 && !signal?.aborted) {
    const backMoves = [{ motorId: pullId, mmSigned: -backoffMm }];
    if (payOutPartner && partnerId) backMoves.push({ motorId: partnerId, mmSigned: +backoffMm * 0.5 });
    await rig.reelCables({ moves: backMoves, feedMmS, sampleSg: false }, { signal });
    if (onProgress) onProgress({ activeMoves: backMoves });
  }

  pairState.lastHit = hitResult;
  pairState.motorHits[pullId] = hitResult;
  return hitResult;
}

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
  pairState.otherMotors = opts.otherMotors || pairState.otherMotors || 'smart';
  pairState.jumpThreshold = clamp(Number(opts.jumpThreshold ?? pairState.jumpThreshold ?? 18), 6, 45);
  pairState.sgDropRatio = clamp(Number(opts.sgDropRatio ?? pairState.sgDropRatio ?? 0.32), 0.15, 0.65);
  pairState.stepMm = clamp(Number(opts.stepMm ?? pairState.stepMm ?? 3.0), 1.0, 8.0);
  pairState.feedMmS = clamp(Number(opts.feedMmS ?? pairState.feedMmS ?? 24), 10, 45);
  pairState.backoffMm = clamp(Number(opts.backoffMm ?? pairState.backoffMm ?? 3.0), 0, 12);
  pairState.maxTravelMm = clamp(Number(opts.maxTravelMm ?? pairState.maxTravelMm ?? 650), 20, 900);
  pairState.centerAfterPair = opts.centerAfterPair !== undefined ? Boolean(opts.centerAfterPair) : pairState.centerAfterPair;

  const log = (lvl, msg) => { if (onLog) onLog(lvl, msg); };
  const notify = (extra = {}) => { if (onProgress) onProgress(extra); };
  const unzeroedPaidOut = {};

  try {
    for (const pair of selected) {
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });

      pairState.activePairIndex = pair.index;
      pairState.activePairName = pair.name;
      pairState.pairResults[pair.index] = {
        name: pair.name, aId: pair.aId, bId: pair.bId,
        aCorner: pair.aCorner, bCorner: pair.bCorner,
        aHit: null, bHit: null, spanMm: 0, done: false,
      };

      // Keep all motors energized during active slack payout & co-payout so every motor
      // actively unspools slack instead of fighting with passive NEMA17 detent torque!
      await rig.holdAll(true);
      log('info', `Starting ${pair.name} — giving slack to other cables, then press ENTER when M${pair.aId} ${pair.aCorner} hits its hook!`);
      notify();

      // 0a. Pay out already-zeroed cables to exact cube clearance + pre-slack unzeroed cables!
      if (pairState.otherMotors !== 'hold') {
        pairState.phase = 'CLEARANCE';
        notify();
        await ensureZeroedClearance({
          rig, pair, targetCorner: pair.aCorner, getBookedMotor,
          feedMmS: pairState.feedMmS, onProgress: notify, onLog: log, signal,
        });
        await preSlackUnzeroedCables({
          rig, pullId: pair.aId, getBookedMotor, unzeroedPaidOut,
          preSlackMm: pairState.preSlackMm, maxUnzeroedPayoutMm: pairState.maxUnzeroedPayoutMm,
          feedMmS: pairState.feedMmS, onProgress: notify, onLog: log, signal,
        });
      }

      // 1. Pull Cable A until YOU press Enter (marks M_A = 0.0 mm and starts bookkeeping!)
      pairState.phase = 'PULL_A';
      notify();
      const hitA = await pullCableToHook({
        rig, mode, pullId: pair.aId, pullCorner: pair.aCorner,
        partnerId: pair.bId, payOutPartner: true,
        getBookedMotor, unzeroedPaidOut,
        opts: pairState, pairState, isUserStopRequested, clearUserStop,
        onHookZeroed, onProgress: notify, onLog: log, signal,
      });
      pairState.pairResults[pair.index].aHit = hitA;
      log('ok', `ZEROED M${pair.aId} ${pair.aCorner} = 0.0 mm at hook! Now pulling partner M${pair.bId} ${pair.bCorner} — press ENTER at its hook!`);
      notify();

      // 0b. Pay out already-zeroed non-pair cables to exact cube clearance for Hook B + pre-slack unzeroed!
      if (pairState.otherMotors !== 'hold') {
        pairState.phase = 'CLEARANCE';
        notify();
        await ensureZeroedClearance({
          rig, pair, targetCorner: pair.bCorner, getBookedMotor,
          feedMmS: pairState.feedMmS, onProgress: notify, onLog: log, signal,
        });
        await preSlackUnzeroedCables({
          rig, pullId: pair.bId, getBookedMotor, unzeroedPaidOut,
          preSlackMm: pairState.preSlackMm, maxUnzeroedPayoutMm: pairState.maxUnzeroedPayoutMm,
          feedMmS: pairState.feedMmS, onProgress: notify, onLog: log, signal,
        });
      }

      // 2. Pull Cable B until YOU press Enter (Cable A pays out and counts exact rolled-out mm!)
      pairState.phase = 'PULL_B';
      notify();
      const hitB = await pullCableToHook({
        rig, mode, pullId: pair.bId, pullCorner: pair.bCorner,
        partnerId: pair.aId, payOutPartner: true,
        getBookedMotor, unzeroedPaidOut,
        opts: pairState, pairState, isUserStopRequested, clearUserStop,
        onHookZeroed, onProgress: notify, onLog: log, signal,
      });
      pairState.pairResults[pair.index].bHit = hitB;
      const aBookNow = getBookedMotor ? getBookedMotor(pair.aId) : null;
      const spanMm = Number((aBookNow?.rolledOutMm ?? hitB.travelMm).toFixed(1));
      pairState.pairResults[pair.index].spanMm = spanMm;
      log('ok', `ZEROED M${pair.bId} ${pair.bCorner} = 0.0 mm at hook! Measured pair span = ${spanMm} mm (M${pair.aId} rolled out ${aBookNow?.rolledOutMm?.toFixed(1) ?? '—'} mm).`);
      notify();

      // 3. Move pair smoothly back to midpoint (keeping both booked lengths 100% exact!)
      if (pairState.centerAfterPair && spanMm > 6) {
        pairState.phase = 'CENTER_PAIR';
        notify();
        const halfSpan = Math.max(0, (spanMm / 2) - pairState.backoffMm);
        const chunks = Math.max(1, Math.ceil(halfSpan / 10));
        const dChunk = halfSpan / chunks;
        for (let c = 0; c < chunks; c++) {
          if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
          const mv = [
            { motorId: pair.aId, mmSigned: +dChunk },
            { motorId: pair.bId, mmSigned: -dChunk },
          ];
          const rC = await rig.reelCables({ moves: mv, feedMmS: Math.min(34, pairState.feedMmS + 8), sampleSg: true }, { signal });
          notify({ sgPatch: rC?.sgByMotor, activeMoves: mv });
        }
        const bA = getBookedMotor ? getBookedMotor(pair.aId) : null;
        const bB = getBookedMotor ? getBookedMotor(pair.bId) : null;
        log('ok', `${pair.name} centered! Booked lengths: M${pair.aId}=${bA?.rolledOutMm?.toFixed(1) ?? '—'}mm, M${pair.bId}=${bB?.rolledOutMm?.toFixed(1) ?? '—'}mm`);
      }

      pairState.pairResults[pair.index].done = true;
      notify();
    }

    await rig.holdAll(true);
    pairState.phase = 'DONE';
    log('ok', `Pair zeroing complete (${selected.length} pair${selected.length > 1 ? 's' : ''}).`);
  } catch (err) {
    if (err.aborted || signal?.aborted) {
      pairState.phase = 'STOPPED';
      log('warn', 'Pair zeroing stopped.');
    } else {
      pairState.phase = 'ERROR';
      log('error', `Pair zeroing failed: ${err.message}`);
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
  computeSafeClearanceMm,
  HookJumpDetector,
  createInitialPairState,
  pullCableToHook,
  runPairTensionSequence,
};
