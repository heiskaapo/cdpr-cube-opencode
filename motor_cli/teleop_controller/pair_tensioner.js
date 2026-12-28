'use strict';

// Pair-by-Pair Automatic Hook-Collision Cable Tensioning Engine
// Pulls one opposing line pair at a time (1<->5, 2<->6, 3<->7, 4<->8), learns each
// cable's live free-travel StallGuard4 baseline (both raw SG and 0-100 tension), and
// automatically stops the instant tension jumps / SG drops when colliding with the hook.

const { MOTOR_SPECS } = require('../decision_leveler/decision_client');
const { clamp, sgToTensionPct, tensionPctToTargetSg } = require('./teleop_control');

const PAIR_SETS = {
  diagonal: [
    { index: 1, name: 'Pair 1 (M1 TOP_BR ↔ M5 BOT_FL)', aCorner: 'TOP_BR', bCorner: 'BOT_FL' },
    { index: 2, name: 'Pair 2 (M2 BOT_BR ↔ M6 TOP_FL)', aCorner: 'BOT_BR', bCorner: 'TOP_FL' },
    { index: 3, name: 'Pair 3 (M3 BOT_BL ↔ M7 TOP_FR)', aCorner: 'BOT_BL', bCorner: 'TOP_FR' },
    { index: 4, name: 'Pair 4 (M4 TOP_BL ↔ M8 BOT_FR)', aCorner: 'TOP_BL', bCorner: 'BOT_FR' },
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

// Dual-signal adaptive hook-collision detector (raw SG_RESULT drop + 0-100 tension jump).
// Learns each cable's true free-travel baseline during warmup so it never false-triggers
// on step 1, yet stops instantaneously when colliding with a hook at ANY baseline load!
class HookJumpDetector {
  constructor(opts = {}) {
    this.jumpThreshold = clamp(Number(opts.jumpThreshold ?? 18), 6, 45);
    this.sgDropRatio = clamp(Number(opts.sgDropRatio ?? 0.32), 0.15, 0.65);
    this.stallSg = clamp(Number(opts.stallSg ?? 14), 4, 35);
    this.warmupSamples = clamp(Number(opts.warmupSamples ?? 3), 2, 5);
    this.samples = [];
    this.baseline = null;
    this.baselineSg = null;
    this.consecJump = 0;
    this.consecStall = 0;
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
        deltaT: 0, stepJump: 0, sgDropPct: 0, tension: null, sg: sgVal,
      };
    }

    // Always initialize baselines on first valid sample so baseline is NEVER null
    if (this.baseline == null) this.baseline = t;
    if (this.baselineSg == null && sgVal != null) this.baselineSg = sgVal;

    // Immediate hard mechanical stall protection (SG <= 6 = completely stalled into hook)
    if (sgVal != null && sgVal <= 6) {
      return {
        hit: true,
        reason: `hard_stall (SG=${sgVal}, T=${t})`,
        baseline: Number(this.baseline.toFixed(1)),
        baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
        deltaT: Number((t - this.baseline).toFixed(1)),
        stepJump: prev?.tension != null ? Number((t - prev.tension).toFixed(1)) : 0,
        sgDropPct: this.baselineSg ? Math.round(((this.baselineSg - sgVal) / this.baselineSg) * 100) : 100,
        tension: t,
        sg: sgVal,
      };
    }

    const valid = this.samples.filter((s) => s.tension != null);
    if (valid.length <= this.warmupSamples) {
      // Check for an abrupt huge jump even inside warmup (e.g., already 5 mm from hook!)
      const warmDelta = valid.length >= 2 ? (t - this.baseline) : 0;
      const warmSgDrop = (valid.length >= 2 && this.baselineSg && sgVal != null)
        ? (this.baselineSg - sgVal) / this.baselineSg
        : 0;
      if (valid.length >= 2 && (warmDelta >= this.jumpThreshold + 10 || warmSgDrop >= this.sgDropRatio + 0.14)) {
        return {
          hit: true,
          reason: `early_hook_jump (T ${Math.round(this.baseline)}→${t}, SG ${Math.round(this.baselineSg || 0)}→${sgVal ?? '—'})`,
          baseline: Number(this.baseline.toFixed(1)),
          baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
          deltaT: Number(warmDelta.toFixed(1)),
          stepJump: prev?.tension != null ? Number((t - prev.tension).toFixed(1)) : 0,
          sgDropPct: Math.round(warmSgDrop * 100),
          tension: t,
          sg: sgVal,
        };
      }
      // Update warmup baseline cleanly
      this.baseline = valid.reduce((a, s) => a + s.tension, 0) / valid.length;
      const sgList = valid.filter((s) => s.sg != null);
      if (sgList.length) this.baselineSg = sgList.reduce((a, s) => a + s.sg, 0) / sgList.length;

      if (sgVal != null && sgVal <= this.stallSg) {
        this.consecStall += 1;
        if (this.consecStall >= 2) {
          return {
            hit: true,
            reason: `at_hook_start (SG=${sgVal}, T=${t})`,
            baseline: Number(this.baseline.toFixed(1)),
            baselineSg: Math.round(this.baselineSg || sgVal),
            deltaT: Number((t - this.baseline).toFixed(1)),
            stepJump: 0,
            sgDropPct: 0,
            tension: t,
            sg: sgVal,
          };
        }
      }
      return {
        hit: false, reason: 'warmup',
        baseline: Number(this.baseline.toFixed(1)),
        baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
        deltaT: 0, stepJump: 0, sgDropPct: 0, tension: t, sg: sgVal,
      };
    }

    const deltaT = t - this.baseline;
    const stepJump = prev?.tension != null ? (t - prev.tension) : 0;
    const sgDropFrac = (this.baselineSg && sgVal != null && this.baselineSg > 10)
      ? (this.baselineSg - sgVal) / this.baselineSg
      : 0;
    const sgDropPct = Math.round(sgDropFrac * 100);

    // 1. Instant sharp hook collision (big single-step jump or large drop from baseline)
    const sharpTensionJump = deltaT >= this.jumpThreshold + 8 || (stepJump >= this.jumpThreshold && deltaT >= this.jumpThreshold * 0.75);
    const sharpSgDrop = sgDropFrac >= this.sgDropRatio + 0.13;
    if (sharpTensionJump || sharpSgDrop) {
      return {
        hit: true,
        reason: `hook_jump (T ${Math.round(this.baseline)}→${t} +${Math.round(deltaT)}, SG ${Math.round(this.baselineSg || 0)}→${sgVal ?? '—'} -${sgDropPct}%)`,
        baseline: Number(this.baseline.toFixed(1)),
        baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
        deltaT: Number(deltaT.toFixed(1)),
        stepJump: Number(stepJump.toFixed(1)),
        sgDropPct,
        tension: t,
        sg: sgVal,
      };
    }

    // 2. Confirmed 2-step hook contact (moderate jump or SG drop sustained across 2 steps)
    if (deltaT >= this.jumpThreshold || sgDropFrac >= this.sgDropRatio) {
      this.consecJump += 1;
      if (this.consecJump >= 2) {
        return {
          hit: true,
          reason: `confirmed_hook (T ${Math.round(this.baseline)}→${t} +${Math.round(deltaT)}, SG -${sgDropPct}%)`,
          baseline: Number(this.baseline.toFixed(1)),
          baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
          deltaT: Number(deltaT.toFixed(1)),
          stepJump: Number(stepJump.toFixed(1)),
          sgDropPct,
          tension: t,
          sg: sgVal,
        };
      }
    } else {
      this.consecJump = 0;
      // Gently track free-travel baseline only when clearly NOT spiking
      if (deltaT < this.jumpThreshold * 0.45 && sgDropFrac < this.sgDropRatio * 0.45) {
        this.baseline = this.baseline * 0.85 + t * 0.15;
        if (sgVal != null && this.baselineSg != null) {
          this.baselineSg = this.baselineSg * 0.85 + sgVal * 0.15;
        }
      }
    }

    // 3. Sustained low-SG stall protection
    if (sgVal != null && sgVal <= this.stallSg) {
      this.consecStall += 1;
      if (this.consecStall >= 2) {
        return {
          hit: true,
          reason: `stall_limit (SG=${sgVal}, T=${t})`,
          baseline: Number(this.baseline.toFixed(1)),
          baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
          deltaT: Number(deltaT.toFixed(1)),
          stepJump: Number(stepJump.toFixed(1)),
          sgDropPct,
          tension: t,
          sg: sgVal,
        };
      }
    } else {
      this.consecStall = 0;
    }

    return {
      hit: false, reason: null,
      baseline: Number(this.baseline.toFixed(1)),
      baselineSg: this.baselineSg != null ? Math.round(this.baselineSg) : sgVal,
      deltaT: Number(deltaT.toFixed(1)),
      stepJump: Number(stepJump.toFixed(1)),
      sgDropPct,
      tension: t,
      sg: sgVal,
    };
  }
}

function createInitialPairState() {
  return {
    running: false,
    stopMode: 'auto',        // 'auto' (automatic hook-collision stop!) | 'manual' (user presses Enter)
    mode: 'diagonal',        // 'diagonal' (1<->5, 2<->6, 3<->7, 4<->8) | 'corner'
    otherMotors: 'release',  // 'release' (freewheel other 6) | 'hold' (keep other 6 locked)
    jumpThreshold: 18,       // +ΔT on 0-100 scale
    sgDropRatio: 0.32,       // 32% raw SG_RESULT drop from learned free-travel baseline
    stepMm: 4.0,             // Clean 4mm cruise step so mid-move TMC_SCAN lands in steady velocity
    feedMmS: 28,             // Strong back-EMF speed for crisp StallGuard4 signal
    backoffMm: 3.0,          // Gentle backoff right after hook contact
    maxTravelMm: 360,        // Generous travel limit
    centerAfterPair: true,   // Move pair to midpoint & tension both after both hooks hit
    activePairIndex: null,
    activePairName: '',
    activeMotorId: null,
    activeCorner: null,
    partnerMotorId: null,
    phase: 'IDLE',           // IDLE | PULL_A | PULL_B | CENTER_PAIR | TENSION_PAIR | DONE | STOPPED | ERROR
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

async function pullCableToHook({
  rig,
  mode,
  pullId,
  pullCorner,
  partnerId,
  payOutPartner,
  opts,
  pairState,
  isUserStopRequested,
  clearUserStop,
  onProgress,
  onLog,
  signal,
}) {
  const manualStop = (opts.stopMode || 'auto') === 'manual';
  const stepMm = clamp(Number(opts.stepMm ?? 4.0), 1.5, 8.0);
  const feedMmS = clamp(Number(opts.feedMmS ?? 28), 14, 45);
  const maxTravelMm = clamp(Number(opts.maxTravelMm ?? 360), 20, 800);
  const backoffMm = clamp(Number(opts.backoffMm ?? 3.0), 0, 12);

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

  // Realistic SIM hook collision distance & free-travel SG so SIM faithfully models real hardware
  const simHookDistMm = 28 + ((pullId * 9) % 24);
  const simBaseSg = 135 + ((pullId * 11) % 35); // realistic free-travel SG (135..170 => T ~24..40)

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
        reason: 'user_stop', at: new Date().toISOString(),
      };
      break;
    }

    stepIdx += 1;
    const moves = [{ motorId: pullId, mmSigned: +stepMm }];
    if (payOutPartner && partnerId) moves.push({ motorId: partnerId, mmSigned: -stepMm });

    const res = await rig.reelCables({ moves, feedMmS, sampleSg: true }, { signal });
    traveled += stepMm;

    let sg = res?.sgByMotor?.[pullId] ?? res?.sgByMotor?.[String(pullId)] ?? null;
    if (mode === 'SIM') {
      const over = traveled - simHookDistMm;
      if (over < 0) {
        sg = Math.round(clamp(simBaseSg + Math.sin(stepIdx * 0.8) * 5 - (traveled / simHookDistMm) * 8, 90, 200));
      } else {
        // Sharp StallGuard4 drop upon colliding with pulley hook!
        sg = Math.round(clamp(simBaseSg * 0.38 - over * 4, 14, 70));
      }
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
    pairState.trace.push({
      mm: Number(traveled.toFixed(1)),
      tension: check.tension,
      baseline: check.baseline,
      sg: check.sg,
    });
    if (pairState.trace.length > 90) pairState.trace.shift();

    if (check.hit && !pairState.jumpNoticed) {
      pairState.jumpNoticed = true;
      pairState.jumpNoticeInfo = {
        baselineT: check.baseline, peakT: check.tension,
        deltaT: check.deltaT, sgDropPct: check.sgDropPct,
        travelMm: Number(traveled.toFixed(1)), reason: check.reason,
      };
      if (manualStop && onLog) {
        onLog('warn', `Jump noticed on M${pullId} ${pullCorner}: ${check.reason} — press Enter to stop.`);
      }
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
        reason: 'user_stop', at: new Date().toISOString(),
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

  if (backoffMm > 0 && !signal?.aborted) {
    const backMoves = [{ motorId: pullId, mmSigned: -backoffMm }];
    if (payOutPartner && partnerId) backMoves.push({ motorId: partnerId, mmSigned: +backoffMm * 0.5 });
    await rig.reelCables({ moves: backMoves, feedMmS, sampleSg: false }, { signal });
    traveled = Math.max(0, traveled - backoffMm);
    hitResult.travelMm = Number(traveled.toFixed(1));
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
  targetTensionPct = 50,
  pairState,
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
  pairState.stopMode = (opts.stopMode === 'auto' || opts.stopMode === 'manual') ? opts.stopMode : (pairState.stopMode || 'auto');
  pairState.mode = opts.mode || pairState.mode || 'diagonal';
  pairState.otherMotors = opts.otherMotors || pairState.otherMotors || 'release';
  pairState.jumpThreshold = clamp(Number(opts.jumpThreshold ?? pairState.jumpThreshold ?? 18), 6, 45);
  pairState.sgDropRatio = clamp(Number(opts.sgDropRatio ?? pairState.sgDropRatio ?? 0.32), 0.15, 0.65);
  pairState.stepMm = clamp(Number(opts.stepMm ?? pairState.stepMm ?? 4.0), 1.5, 8.0);
  pairState.feedMmS = clamp(Number(opts.feedMmS ?? pairState.feedMmS ?? 28), 14, 45);
  pairState.backoffMm = clamp(Number(opts.backoffMm ?? pairState.backoffMm ?? 3.0), 0, 12);
  pairState.maxTravelMm = clamp(Number(opts.maxTravelMm ?? pairState.maxTravelMm ?? 360), 20, 800);
  pairState.centerAfterPair = opts.centerAfterPair !== undefined ? Boolean(opts.centerAfterPair) : pairState.centerAfterPair;

  const log = (lvl, msg) => { if (onLog) onLog(lvl, msg); };
  const notify = (extra = {}) => { if (onProgress) onProgress(extra); };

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

      const holdMap = {};
      for (const m of MOTOR_SPECS) {
        holdMap[m.id] = pairState.otherMotors === 'hold' ? true : (m.id === pair.aId || m.id === pair.bId);
      }
      await rig.holdMotors(holdMap);
      log('info', `Starting ${pair.name} [stop=${pairState.stopMode.toUpperCase()}, other 6=${pairState.otherMotors}]`);
      notify();

      pairState.phase = 'PULL_A';
      notify();
      const hitA = await pullCableToHook({
        rig, mode, pullId: pair.aId, pullCorner: pair.aCorner,
        partnerId: pair.bId, payOutPartner: true,
        opts: pairState, pairState, isUserStopRequested, clearUserStop,
        onProgress: notify, onLog: log, signal,
      });
      pairState.pairResults[pair.index].aHit = hitA;
      log(hitA.hit ? 'ok' : 'warn',
        hitA.hit
          ? `AUTO HOOK STOP M${pair.aId} ${pair.aCorner} [${hitA.reason}] @ ${hitA.travelMm} mm`
          : `M${pair.aId} ${pair.aCorner} ended: ${hitA.reason}`
      );
      notify();

      pairState.phase = 'PULL_B';
      notify();
      const hitB = await pullCableToHook({
        rig, mode, pullId: pair.bId, pullCorner: pair.bCorner,
        partnerId: pair.aId, payOutPartner: true,
        opts: pairState, pairState, isUserStopRequested, clearUserStop,
        onProgress: notify, onLog: log, signal,
      });
      pairState.pairResults[pair.index].bHit = hitB;
      const spanMm = Number(hitB.travelMm.toFixed(1));
      pairState.pairResults[pair.index].spanMm = spanMm;
      log(hitB.hit ? 'ok' : 'warn',
        hitB.hit
          ? `AUTO HOOK STOP M${pair.bId} ${pair.bCorner} [${hitB.reason}] · span=${spanMm} mm`
          : `M${pair.bId} ${pair.bCorner} ended: ${hitB.reason}`
      );
      notify();

      if (pairState.centerAfterPair && spanMm > 4) {
        pairState.phase = 'CENTER_PAIR';
        notify();
        const halfSpan = spanMm / 2;
        const chunks = Math.max(1, Math.ceil(halfSpan / 8));
        const dChunk = halfSpan / chunks;
        for (let c = 0; c < chunks; c++) {
          if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
          const mv = [
            { motorId: pair.aId, mmSigned: +dChunk },
            { motorId: pair.bId, mmSigned: -dChunk },
          ];
          const rC = await rig.reelCables({ moves: mv, feedMmS: Math.min(34, pairState.feedMmS + 6), sampleSg: true }, { signal });
          notify({ sgPatch: rC?.sgByMotor, activeMoves: mv });
        }

        pairState.phase = 'TENSION_PAIR';
        if (clearUserStop) clearUserStop();
        notify();
        let lastTA = 0, lastTB = 0;
        for (let k = 0; k < 8; k++) {
          if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
          if (isUserStopRequested && isUserStopRequested()) { if (clearUserStop) clearUserStop(); break; }
          const mv = [
            { motorId: pair.aId, mmSigned: lastTA < targetTensionPct ? +1.5 : 0 },
            { motorId: pair.bId, mmSigned: lastTB < targetTensionPct ? +1.5 : 0 },
          ].filter((x) => x.mmSigned !== 0);
          if (!mv.length) break;
          const rT = await rig.reelCables({ moves: mv, feedMmS: pairState.feedMmS, sampleSg: true }, { signal });
          let sgA = rT?.sgByMotor?.[pair.aId] ?? rT?.sgByMotor?.[String(pair.aId)];
          let sgB = rT?.sgByMotor?.[pair.bId] ?? rT?.sgByMotor?.[String(pair.bId)];
          if (mode === 'SIM') {
            lastTA = Math.min(targetTensionPct, 28 + (k + 1) * 9);
            lastTB = Math.min(targetTensionPct, 28 + (k + 1) * 9);
            sgA = tensionPctToTargetSg(lastTA);
            sgB = tensionPctToTargetSg(lastTB);
          } else {
            if (sgA != null) lastTA = sgToTensionPct(sgA) ?? lastTA;
            if (sgB != null) lastTB = sgToTensionPct(sgB) ?? lastTB;
          }
          notify({ sgPatch: { ...(sgA ? { [pair.aId]: sgA } : {}), ...(sgB ? { [pair.bId]: sgB } : {}) }, activeMoves: mv });
          if (lastTA >= targetTensionPct - 4 && lastTB >= targetTensionPct - 4) break;
        }
        log('ok', `${pair.name} centered (${(spanMm / 2).toFixed(1)} mm) & tensioned -> M${pair.aId}=${lastTA}, M${pair.bId}=${lastTB}`);
      }

      pairState.pairResults[pair.index].done = true;
      notify();
    }

    await rig.holdAll(true);
    pairState.phase = 'DONE';
    log('ok', `Pair hook-collision tensioning complete (${selected.length} pair${selected.length > 1 ? 's' : ''}, all 8 holding).`);
  } catch (err) {
    if (err.aborted || signal?.aborted) {
      pairState.phase = 'STOPPED';
      log('warn', 'Pair tensioning stopped.');
    } else {
      pairState.phase = 'ERROR';
      log('error', `Pair tensioning failed: ${err.message}`);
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
  HookJumpDetector,
  createInitialPairState,
  pullCableToHook,
  runPairTensionSequence,
};
