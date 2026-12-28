'use strict';

// Pair-by-Pair Hook-Collision Cable Tensioning Engine
// Pulls one line pair at a time, continuously tracking each cable's 0-100 StallGuard4
// tension baseline and detecting the sudden tension jump when the lug collides with its hook.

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
    return {
      ...p,
      aId: mA.id,
      bId: mB.id,
    };
  });
}

// Adaptive tension-jump detector (0-100 tension scale)
// Learns free-travel baseline during the first 2-3 steps, then detects sharp or confirmed
// positive jumps in tension when the lug collides with its pulley hook.
class HookJumpDetector {
  constructor(opts = {}) {
    this.jumpThreshold = clamp(Number(opts.jumpThreshold ?? 20), 6, 50);
    this.hardCeiling = clamp(Number(opts.hardCeiling ?? 84), 55, 98);
    this.warmupSamples = clamp(Number(opts.warmupSamples ?? 2), 1, 5);
    this.samples = [];      // { step, mm, sg, tension }
    this.baseline = null;
    this.consecJump = 0;
    this.consecCeil = 0;
  }

  push({ step, mm, sg, tension }) {
    const t = tension == null ? null : clamp(Number(tension), 0, 100);
    const prev = this.samples.length ? this.samples[this.samples.length - 1] : null;
    this.samples.push({ step, mm: Number(mm.toFixed(1)), sg, tension: t });
    if (this.samples.length > 140) this.samples.shift();

    if (t == null) {
      return { hit: false, reason: null, baseline: this.baseline, deltaT: 0, stepJump: 0, tension: null };
    }

    // Always ensure baseline is initialized even if initial samples start high
    if (this.baseline == null) {
      this.baseline = t;
    }

    // Immediate hard safety ceiling (already jammed into hook)
    if (t >= Math.min(96, this.hardCeiling + 10)) {
      const base = this.baseline;
      return {
        hit: true,
        reason: `hard_ceiling (${t}/100)`,
        baseline: Number(base.toFixed(1)),
        deltaT: Number((t - base).toFixed(1)),
        stepJump: prev?.tension != null ? Number((t - prev.tension).toFixed(1)) : 0,
        tension: t,
      };
    }

    const validSamples = this.samples.filter((s) => s.tension != null);
    if (validSamples.length <= this.warmupSamples) {
      const sum = validSamples.reduce((a, s) => a + s.tension, 0);
      this.baseline = sum / validSamples.length;
      if (t >= this.hardCeiling) this.consecCeil += 1;
      if (this.consecCeil >= 2) {
        return {
          hit: true,
          reason: `hook_at_start (${t}/100)`,
          baseline: Number(this.baseline.toFixed(1)),
          deltaT: Number((t - this.baseline).toFixed(1)),
          stepJump: 0,
          tension: t,
        };
      }
      return {
        hit: false,
        reason: 'warmup',
        baseline: Number(this.baseline.toFixed(1)),
        deltaT: 0,
        stepJump: 0,
        tension: t,
      };
    }

    const deltaT = t - this.baseline;
    const stepJump = prev?.tension != null ? (t - prev.tension) : 0;

    // Sharp instant collision spike (big jump in a single step or well above threshold)
    if (deltaT >= this.jumpThreshold + 8 || (stepJump >= this.jumpThreshold && deltaT >= this.jumpThreshold * 0.75)) {
      return {
        hit: true,
        reason: `tension_jump (+${Math.round(deltaT)} from base ${Math.round(this.baseline)})`,
        baseline: Number(this.baseline.toFixed(1)),
        deltaT: Number(deltaT.toFixed(1)),
        stepJump: Number(stepJump.toFixed(1)),
        tension: t,
      };
    }

    // Confirmed 2-step sustained jump above threshold
    if (deltaT >= this.jumpThreshold) {
      this.consecJump += 1;
      if (this.consecJump >= 2) {
        return {
          hit: true,
          reason: `confirmed_jump (+${Math.round(deltaT)} from base ${Math.round(this.baseline)})`,
          baseline: Number(this.baseline.toFixed(1)),
          deltaT: Number(deltaT.toFixed(1)),
          stepJump: Number(stepJump.toFixed(1)),
          tension: t,
        };
      }
    } else {
      this.consecJump = 0;
      // Gently track baseline only during smooth free travel (ignore dips/spikes)
      if (deltaT < this.jumpThreshold * 0.5) {
        this.baseline = this.baseline * 0.82 + t * 0.18;
      }
    }

    // Hard ceiling confirmed across 2 steps
    if (t >= this.hardCeiling) {
      this.consecCeil += 1;
      if (this.consecCeil >= 2) {
        return {
          hit: true,
          reason: `ceiling (${t}/100)`,
          baseline: Number(this.baseline.toFixed(1)),
          deltaT: Number(deltaT.toFixed(1)),
          stepJump: Number(stepJump.toFixed(1)),
          tension: t,
        };
      }
    } else {
      this.consecCeil = 0;
    }

    return {
      hit: false,
      reason: null,
      baseline: Number(this.baseline.toFixed(1)),
      deltaT: Number(deltaT.toFixed(1)),
      stepJump: Number(stepJump.toFixed(1)),
      tension: t,
    };
  }
}

// Create initial UI-friendly state snapshot for pair tensioning
function createInitialPairState() {
  return {
    running: false,
    stopMode: 'manual',      // 'manual' (user presses Enter / Mark Hook) | 'auto' (auto-stop on tension jump)
    mode: 'diagonal',        // 'diagonal' | 'corner'
    otherMotors: 'release',  // 'release' (freewheel other 6) | 'hold' (keep other 6 locked)
    jumpThreshold: 20,       // +ΔT on 0-100 scale to notice/flag hook collision
    hardCeiling: 84,         // Absolute 0-100 ceiling (auto mode only)
    stepMm: 2.5,             // Pull increment per sample step
    feedMmS: 28,             // Steady pull speed with strong TMC2209 StallGuard4 back-EMF range
    backoffMm: 3.0,          // Gentle backoff right after hook contact
    maxTravelMm: 600,        // Generous travel cap in manual-stop mode
    centerAfterPair: true,   // Move pair to midpoint & tension both after both hooks hit
    activePairIndex: null,   // 1..4
    activePairName: '',
    activeMotorId: null,
    activeCorner: null,
    partnerMotorId: null,
    phase: 'IDLE',           // IDLE | PULL_A | PULL_B | CENTER_PAIR | TENSION_PAIR | DONE | STOPPED | ERROR
    baselineT: null,
    currentT: null,
    deltaT: 0,
    jumpNoticed: false,      // True as soon as StallGuard4 notices a hook-collision tension jump
    jumpNoticeInfo: null,    // { baselineT, peakT, deltaT, travelMm, reason }
    travelMm: 0,
    lastHit: null,           // { motorId, corner, baselineT, peakT, deltaT, travelMm, reason, at }
    trace: [],               // Live recent tension samples [{ mm, tension, baseline }] for sparkline
    pairResults: {},         // pairIndex -> { aHit, bHit, spanMm, done }
    motorHits: {},           // motorId -> { hit, baselineT, peakT, deltaT, travelMm, reason }
  };
}

// Execute a single cable pull: tracks live tension jump and stops either when the user
// commands stop (stopMode === 'manual') OR automatically on jump (stopMode === 'auto').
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
  const manualStop = (opts.stopMode || 'manual') === 'manual';
  const stepMm = clamp(Number(opts.stepMm ?? 2.5), 0.8, 6.0);
  const feedMmS = clamp(Number(opts.feedMmS ?? 28), 8, 45);
  const maxTravelMm = clamp(Number(opts.maxTravelMm ?? (manualStop ? 600 : 160)), 15, 800);
  const backoffMm = clamp(Number(opts.backoffMm ?? 3.0), 0, 12);

  if (clearUserStop) clearUserStop();

  const detector = new HookJumpDetector({
    jumpThreshold: opts.jumpThreshold,
    hardCeiling: opts.hardCeiling,
    warmupSamples: 2,
  });

  pairState.activeMotorId = pullId;
  pairState.activeCorner = pullCorner;
  pairState.partnerMotorId = partnerId;
  pairState.baselineT = null;
  pairState.currentT = null;
  pairState.deltaT = 0;
  pairState.jumpNoticed = false;
  pairState.jumpNoticeInfo = null;
  pairState.travelMm = 0;
  pairState.trace = [];

  // Realistic SIM hook distance so SIM mode demonstrates the exact jump behavior
  const simHookDistMm = 28 + ((pullId * 11) % 24);
  const simBaseT = 22 + ((pullId * 5) % 10);

  let traveled = 0;
  let stepIdx = 0;
  let hitResult = null;
  let peakT = 0;

  while (traveled < maxTravelMm) {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = {
        hit: true,
        stoppedBy: 'user',
        motorId: pullId,
        corner: pullCorner,
        baselineT: pairState.baselineT,
        peakT: Math.max(peakT, pairState.currentT ?? 0),
        deltaT: pairState.jumpNoticeInfo?.deltaT ?? pairState.deltaT,
        travelMm: Number(traveled.toFixed(1)),
        reason: pairState.jumpNoticed
          ? `user_stop (jump noticed +${Math.round(pairState.jumpNoticeInfo?.deltaT ?? pairState.deltaT)})`
          : 'user_stop',
        at: new Date().toISOString(),
      };
      break;
    }

    stepIdx += 1;

    const moves = [{ motorId: pullId, mmSigned: +stepMm }];
    if (payOutPartner && partnerId) {
      moves.push({ motorId: partnerId, mmSigned: -stepMm });
    }

    const res = await rig.reelCables({ moves, feedMmS, sampleSg: true }, { signal });
    traveled += stepMm;

    let sg = res?.sgByMotor?.[pullId] ?? res?.sgByMotor?.[String(pullId)] ?? null;
    let tension = sgToTensionPct(sg);

    if (mode === 'SIM') {
      const over = traveled - simHookDistMm;
      if (over < 0) {
        tension = Math.round(clamp(simBaseT + Math.sin(stepIdx * 0.7) * 2.5 + (traveled / simHookDistMm) * 4, 10, 45));
      } else {
        tension = Math.round(clamp(simBaseT + 38 + over * 7, 58, 98));
      }
      sg = tensionPctToTargetSg(tension);
    }

    const check = detector.push({ step: stepIdx, mm: traveled, sg, tension });
    if (check.tension != null && check.tension > peakT) peakT = check.tension;
    pairState.baselineT = check.baseline;
    pairState.currentT = check.tension;
    pairState.deltaT = check.deltaT;
    pairState.travelMm = Number(traveled.toFixed(1));
    pairState.trace.push({
      mm: Number(traveled.toFixed(1)),
      tension: check.tension,
      baseline: check.baseline,
    });
    if (pairState.trace.length > 90) pairState.trace.shift();

    // Always notice & flag when tension jumps (even in manual-stop mode!)
    if (check.hit && !pairState.jumpNoticed) {
      pairState.jumpNoticed = true;
      pairState.jumpNoticeInfo = {
        baselineT: check.baseline,
        peakT: check.tension,
        deltaT: check.deltaT,
        travelMm: Number(traveled.toFixed(1)),
        reason: check.reason,
      };
      if (manualStop && onLog) {
        onLog('warn', `Tension JUMP noticed on M${pullId} ${pullCorner}: ${check.baseline} → ${check.tension} (+${check.deltaT}) @ ${traveled.toFixed(1)} mm — press Enter / "Hook Hit" when ready to stop!`);
      }
    }

    const sgPatch = sg != null ? { [pullId]: sg } : null;
    if (onProgress) onProgress({ sgPatch, activeMoves: moves });

    // Check if user requested stop right after this step
    if (isUserStopRequested && isUserStopRequested()) {
      if (clearUserStop) clearUserStop();
      hitResult = {
        hit: true,
        stoppedBy: 'user',
        motorId: pullId,
        corner: pullCorner,
        baselineT: check.baseline,
        peakT: Math.max(peakT, check.tension ?? 0),
        deltaT: pairState.jumpNoticeInfo?.deltaT ?? check.deltaT,
        travelMm: Number(traveled.toFixed(1)),
        sgResult: sg,
        reason: pairState.jumpNoticed
          ? `user_stop (jump noticed +${Math.round(pairState.jumpNoticeInfo?.deltaT ?? check.deltaT)})`
          : 'user_stop',
        at: new Date().toISOString(),
      };
      break;
    }

    // In auto mode, stop automatically when tension jump triggers
    if (!manualStop && check.hit) {
      hitResult = {
        hit: true,
        stoppedBy: 'auto',
        motorId: pullId,
        corner: pullCorner,
        baselineT: check.baseline,
        peakT: check.tension,
        deltaT: check.deltaT,
        travelMm: Number(traveled.toFixed(1)),
        sgResult: sg,
        reason: check.reason,
        at: new Date().toISOString(),
      };
      break;
    }
  }

  if (!hitResult) {
    hitResult = {
      hit: false,
      stoppedBy: 'limit',
      motorId: pullId,
      corner: pullCorner,
      baselineT: pairState.baselineT,
      peakT: Math.max(peakT, pairState.currentT ?? 0),
      deltaT: pairState.deltaT,
      travelMm: Number(traveled.toFixed(1)),
      reason: `max_travel (${maxTravelMm} mm)`,
      at: new Date().toISOString(),
    };
  }

  // Relieve hook contact pressure right away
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

// Run the pair-by-pair hook-collision tensioning procedure for 1 pair or all 4 pairs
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
  pairState.stopMode = (opts.stopMode === 'auto' || opts.stopMode === 'manual') ? opts.stopMode : (pairState.stopMode || 'manual');
  pairState.mode = opts.mode || pairState.mode || 'diagonal';
  pairState.otherMotors = opts.otherMotors || pairState.otherMotors || 'release';
  pairState.jumpThreshold = clamp(Number(opts.jumpThreshold ?? pairState.jumpThreshold ?? 20), 6, 50);
  pairState.hardCeiling = clamp(Number(opts.hardCeiling ?? pairState.hardCeiling ?? 84), 55, 98);
  pairState.stepMm = clamp(Number(opts.stepMm ?? pairState.stepMm ?? 2.5), 0.8, 6.0);
  pairState.feedMmS = clamp(Number(opts.feedMmS ?? pairState.feedMmS ?? 28), 8, 45);
  pairState.backoffMm = clamp(Number(opts.backoffMm ?? pairState.backoffMm ?? 3.0), 0, 12);
  pairState.maxTravelMm = clamp(Number(opts.maxTravelMm ?? (pairState.stopMode === 'manual' ? 600 : 160)), 15, 800);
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

      // Energize ONLY this pair (or keep all 8 held if user chose 'hold')
      const holdMap = {};
      for (const m of MOTOR_SPECS) {
        holdMap[m.id] = pairState.otherMotors === 'hold' ? true : (m.id === pair.aId || m.id === pair.bId);
      }
      await rig.holdMotors(holdMap);
      log('info', `Starting ${pair.name} (M${pair.aId} ↔ M${pair.bId}, stop=${pairState.stopMode.toUpperCase()}, other 6: ${pairState.otherMotors}) — ${pairState.stopMode === 'manual' ? 'press Enter / "Hook Hit" to stop each cable!' : `auto-stop jump ≥ +${pairState.jumpThreshold}`}`);
      notify();

      // 1. Pull Cable A until user says stop (or auto jump)
      pairState.phase = 'PULL_A';
      notify();
      const hitA = await pullCableToHook({
        rig, mode,
        pullId: pair.aId, pullCorner: pair.aCorner,
        partnerId: pair.bId, payOutPartner: true,
        opts: pairState, pairState,
        isUserStopRequested, clearUserStop,
        onProgress: notify, onLog: log, signal,
      });
      pairState.pairResults[pair.index].aHit = hitA;
      log(
        hitA.hit ? 'ok' : 'warn',
        hitA.hit
          ? `HOOK MARKED on M${pair.aId} ${pair.aCorner} [${hitA.reason}] · base=${hitA.baselineT ?? '—'} peak=${hitA.peakT ?? '—'} (+${hitA.deltaT ?? 0}) @ ${hitA.travelMm} mm`
          : `M${pair.aId} ${pair.aCorner} reached ${hitA.reason} (T=${hitA.peakT ?? '—'})`
      );
      notify();

      // 2. Pull Cable B until user says stop (or auto jump)
      pairState.phase = 'PULL_B';
      notify();
      const hitB = await pullCableToHook({
        rig, mode,
        pullId: pair.bId, pullCorner: pair.bCorner,
        partnerId: pair.aId, payOutPartner: true,
        opts: pairState, pairState,
        isUserStopRequested, clearUserStop,
        onProgress: notify, onLog: log, signal,
      });
      pairState.pairResults[pair.index].bHit = hitB;
      const spanMm = Number(hitB.travelMm.toFixed(1));
      pairState.pairResults[pair.index].spanMm = spanMm;
      log(
        hitB.hit ? 'ok' : 'warn',
        hitB.hit
          ? `HOOK MARKED on M${pair.bId} ${pair.bCorner} [${hitB.reason}] · pair span = ${spanMm} mm`
          : `M${pair.bId} ${pair.bCorner} reached ${hitB.reason} (span=${spanMm} mm)`
      );
      notify();

      // 3. Move pair back to midpoint & symmetrically tension both cables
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
          const rC = await rig.reelCables({ moves: mv, feedMmS: Math.min(30, pairState.feedMmS + 6), sampleSg: true }, { signal });
          notify({ sgPatch: rC?.sgByMotor, activeMoves: mv });
        }

        // Symmetric preload pull — stops when targetTensionPct reached OR when user presses Enter
        pairState.phase = 'TENSION_PAIR';
        if (clearUserStop) clearUserStop();
        notify();
        let lastTA = 0, lastTB = 0;
        for (let k = 0; k < 10; k++) {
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
            lastTA = Math.min(targetTensionPct, 25 + (k + 1) * 9);
            lastTB = Math.min(targetTensionPct, 25 + (k + 1) * 9);
            sgA = tensionPctToTargetSg(lastTA);
            sgB = tensionPctToTargetSg(lastTB);
          } else {
            if (sgA != null) lastTA = sgToTensionPct(sgA) ?? lastTA;
            if (sgB != null) lastTB = sgToTensionPct(sgB) ?? lastTB;
          }
          notify({ sgPatch: { ...(sgA ? { [pair.aId]: sgA } : {}), ...(sgB ? { [pair.bId]: sgB } : {}) }, activeMoves: mv });
          if (lastTA >= targetTensionPct - 4 && lastTB >= targetTensionPct - 4) break;
        }
        log('ok', `${pair.name} centered (midpoint ${(spanMm / 2).toFixed(1)} mm) & tensioned -> M${pair.aId}=${lastTA}%, M${pair.bId}=${lastTB}%`);
      }

      pairState.pairResults[pair.index].done = true;
      notify();
    }

    await rig.holdAll(true);
    pairState.phase = 'DONE';
    log('ok', `Pair tensioning finished (${selected.length} pair${selected.length > 1 ? 's' : ''} complete, all 8 motors holding).`);
  } catch (err) {
    if (err.aborted || signal?.aborted) {
      pairState.phase = 'STOPPED';
      log('warn', 'Pair tensioning aborted.');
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
