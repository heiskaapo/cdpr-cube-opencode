'use strict';

/**
 * Shared Sensor Fusion, Expanding-Box Geometry & Online Reeling-Model Learner
 * (Pure Node.js, zero external dependencies — strictly gyro + accel + camera CV,
 *  NO motor StallGuard/tension feedback used.)
 */

const { clamp, checkPoseFeasible } = require('./cdpr_kinematics');

function median(arr) {
  if (!arr || arr.length === 0) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function mean(arr) {
  if (!arr || arr.length === 0) return 0;
  let sum = 0;
  for (const v of arr) sum += v;
  return sum / arr.length;
}

function readSensorSnapshot(snap) {
  if (!snap) {
    return {
      imuOk: false, imuSeq: 0,
      roll: 0, pitch: 0, yaw: 0,
      ax: 0, ay: 0, az: 0, gx: 0, gy: 0, gz: 9.81,
      visOk: false, visSeq: 0,
      angleDeg: 0, centerY: 0.5, topEdgeY: 0.4, botEdgeY: 0.6,
      widthPx: 0, taperPx: 0, confidence: 0,
      crossOk: false, crossX: 0.5, crossY: 0.5,
    };
  }
  const r = snap.rails;
  const v = r ? {
    ok: snap.camOnline && r.pair && Date.now()-snap.frameAt<500,
    visSeq:snap.frameSeq, angleDeg:r.yaw, centerY:r.centerY/r.h,
    topEdgeY:r.a?.y/r.h, botEdgeY:r.b?.y/r.h, widthPx:r.widthPx,
    cross:r.cross && {ok:true,x:r.cross.x/r.w,y:r.cross.y/r.h},
  } : snap.vision || {};
  const c = v.cross || {};
  const l = snap.latest || {};
  return {
    imuOk: Boolean(snap.online),
    imuSeq: Number(snap.imuSeq) || 0,
    roll: Number(l.roll) || 0,
    pitch: Number(l.pitch) || 0,
    yaw: Number(l.alpha) || 0,
    ax: Number(l.ax) || 0,
    ay: Number(l.ay) || 0,
    az: Number(l.az) || 0,
    gx: Number(l.gx) || 0,
    gy: Number(l.gy) || 0,
    gz: Number(l.gz) || 9.81,
    visOk: Boolean(v.ok),
    visSeq: Number(v.visSeq) || 0,
    angleDeg: Number(v.angleDeg) || 0,
    centerY: Number(v.centerY) || 0.5,
    topEdgeY: Number(v.topEdgeY) || 0.4,
    botEdgeY: Number(v.botEdgeY) || 0.6,
    widthPx: Number(v.widthPx) || 0,
    taperPx: Number(v.taperPx) || 0,
    confidence: Number(v.confidence) || 0,
    crossOk: Boolean(c.ok),
    crossX: Number(c.x) || 0.5,
    crossY: Number(c.y) || 0.5,
  };
}

// Average multiple sensor snapshots into one low-noise reading
function averageSnapshots(snaps) {
  if (!snaps || snaps.length === 0) return readSensorSnapshot(null);
  const imuSnaps = snaps.filter((s) => s.imuOk);
  const visSnaps = snaps.filter((s) => s.visOk);
  const crossSnaps = snaps.filter((s) => s.visOk && s.crossOk);
  const avgField = (list, key, fallback) => list.length ? mean(list.map((x) => x[key])) : fallback;
  return {
    imuOk: imuSnaps.length > 0,
    imuSeq: snaps[snaps.length - 1].imuSeq || 0,
    roll: avgField(imuSnaps, 'roll', 0),
    pitch: avgField(imuSnaps, 'pitch', 0),
    yaw: avgField(imuSnaps, 'yaw', 0),
    ax: avgField(imuSnaps, 'ax', 0),
    ay: avgField(imuSnaps, 'ay', 0),
    az: avgField(imuSnaps, 'az', 0),
    gx: avgField(imuSnaps, 'gx', 0),
    gy: avgField(imuSnaps, 'gy', 0),
    gz: avgField(imuSnaps, 'gz', 9.81),
    visOk: visSnaps.length > 0,
    visSeq: snaps[snaps.length - 1].visSeq || 0,
    angleDeg: avgField(visSnaps, 'angleDeg', 0),
    centerY: avgField(visSnaps, 'centerY', 0.5),
    topEdgeY: avgField(visSnaps, 'topEdgeY', 0.4),
    botEdgeY: avgField(visSnaps, 'botEdgeY', 0.6),
    widthPx: avgField(visSnaps, 'widthPx', 0),
    taperPx: avgField(visSnaps, 'taperPx', 0),
    confidence: avgField(visSnaps, 'confidence', 0),
    crossOk: crossSnaps.length > 0,
    crossX: avgField(crossSnaps, 'crossX', 0.5),
    crossY: avgField(crossSnaps, 'crossY', 0.5),
  };
}

// Signed reaction vector per mm of cable pull (for empirical Jacobian learning)
function sensorDelta(before, after, probeMm = 1.0) {
  const s = probeMm > 0 ? (1.0 / probeMm) : 1.0;
  return {
    dRoll: Number(((after.roll - before.roll) * s).toFixed(4)),
    dPitch: Number(((after.pitch - before.pitch) * s).toFixed(4)),
    dAcc: Number((Math.hypot(after.ax - before.ax, after.ay - before.ay, after.az - before.az) * s).toFixed(4)),
    dAngle: Number(((after.angleDeg - before.angleDeg) * s).toFixed(4)),
    dCenterY: Number(((after.centerY - before.centerY) * 100 * s).toFixed(4)), // %/mm
    dCrossX: Number(((before.crossOk && after.crossOk ? (after.crossX - before.crossX) : 0) * 100 * s).toFixed(4)),
  };
}

// Scalar physical response magnitude (strictly gyro + accel + camera beam/`+` mark)
function reactionScore(before, after) {
  let score = 0;
  if (before.imuOk && after.imuOk) {
    score += Math.abs(after.roll - before.roll) * 1.4;
    score += Math.abs(after.pitch - before.pitch) * 1.4;
    score += Math.hypot(after.ax - before.ax, after.ay - before.ay, after.az - before.az) * 0.5;
  }
  if (before.visOk && after.visOk) {
    score += Math.abs(after.angleDeg - before.angleDeg) * 1.2;
    score += Math.abs(after.centerY - before.centerY) * 90.0;
    if (before.crossOk && after.crossOk) {
      score += Math.abs(after.crossX - before.crossX) * 60.0;
    }
  }
  return Number(score.toFixed(3));
}

// Gray-code 8-corner loop (minimizes travel between consecutive corners!)
function getBoxCorners(center, dx, dy, dz) {
  const hx = dx / 2, hy = dy / 2, hz = dz / 2;
  const [cx, cy, cz] = center;
  const signs = [
    [-1, -1, -1], [+1, -1, -1], [+1, +1, -1], [-1, +1, -1],
    [-1, +1, +1], [+1, +1, +1], [+1, -1, +1], [-1, -1, +1],
  ];
  return signs.map(([sx, sy, sz], i) => ({
    idx: i,
    label: `${sz < 0 ? 'B' : 'T'}${sy < 0 ? 'F' : 'B'}${sx < 0 ? 'L' : 'R'}`,
    signs: [sx, sy, sz],
    pos: [
      Number((cx + sx * hx).toFixed(2)),
      Number((cy + sy * hy).toFixed(2)),
      Number((cz + sz * hz).toFixed(2)),
    ],
  }));
}

function boxAllCornersFeasible(center, dx, dy, dz, kinCfg, marginMm = 2.0) {
  // Check all 8 corners with a small safety cushion inside the hard wrench/clearance limits
  const corners = getBoxCorners(center, dx + marginMm * 2, dy + marginMm * 2, dz + marginMm * 2);
  return corners.every((c) => checkPoseFeasible({ pos: c.pos, rot: [0, 0, 0] }, kinCfg).ok);
}

// Generates the full expanding-box sequence for a given pass:
//   - Starts at `startMm + offset` in X, Y, Z where offset cycles cleanly through 1 mm increments
//     (+0.1 cm from each side = +2 mm full dimension per pass) so every mm of workspace is covered!
//   - Literally grows by +stepMm (+10 mm = +1 cm) in width, length, AND height each box;
//     when one axis hits the hook-bounded cradle limit, the remaining feasible axes keep growing
//     until the ENTIRE biggest physically feasible box is filled!
function buildPassBoxSequence(center, kinCfg, startMm = 20.0, stepMm = 10.0, passIdx = 1, startIncMm = 1.0) {
  // Offset per side cycles cleanly: 0, +1, +2, +3, +4 mm (covering 20,22,24,26,28 then 21,23,25,27,29 etc.)
  const stepCycle = Math.max(1, Math.round(stepMm / startIncMm));
  const rawOffset = (passIdx - 1) % stepCycle;
  const sideOffsetMm = rawOffset * startIncMm;
  const initDim = startMm + sideOffsetMm * 2; // +0.1 cm on BOTH sides = +0.2 cm full dimension

  let dx = initDim;
  let dy = initDim;
  let dz = initDim;
  const boxes = [];

  if (!boxAllCornersFeasible(center, dx, dy, dz, kinCfg)) {
    return boxes;
  }
  boxes.push({ dx, dy, dz, corners: getBoxCorners(center, dx, dy, dz) });

  for (let guard = 0; guard < 40; guard++) {
    const canX = boxAllCornersFeasible(center, dx + stepMm, dy, dz, kinCfg);
    const canY = boxAllCornersFeasible(center, dx, dy + stepMm, dz, kinCfg);
    const canZ = boxAllCornersFeasible(center, dx, dy, dz + stepMm, kinCfg);
    if (!canX && !canY && !canZ) break;

    const tryX = canX ? dx + stepMm : dx;
    const tryY = canY ? dy + stepMm : dy;
    const tryZ = canZ ? dz + stepMm : dz;
    if (boxAllCornersFeasible(center, tryX, tryY, tryZ, kinCfg)) {
      dx = tryX; dy = tryY; dz = tryZ;
    } else if (canZ && boxAllCornersFeasible(center, dx, dy, dz + stepMm, kinCfg)) {
      dz += stepMm;
    } else if (canX && boxAllCornersFeasible(center, dx + stepMm, dy, dz, kinCfg)) {
      dx += stepMm;
    } else if (canY && boxAllCornersFeasible(center, dx, dy + stepMm, dz, kinCfg)) {
      dy += stepMm;
    } else {
      break;
    }
    boxes.push({ dx, dy, dz, corners: getBoxCorners(center, dx, dy, dz) });
  }
  return boxes;
}

// Tiny 4x4 Gauss-Jordan linear solver for ridge-regularized least squares
function solve4x4(A, b) {
  const n = 4;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
    }
    if (Math.abs(M[piv][col]) < 1e-10) return [0, 0, 0, 0];
    if (piv !== col) { const tmp = M[col]; M[col] = M[piv]; M[piv] = tmp; }
    const d = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= f * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

// Online ridge-regression learner: fits how cable looseness varies with 3D pose (|X|, |Y|, Z-center)
// and outputs concrete spool-reeling corrections (extra mm to reel IN per 100 mm of travel!)
class ReelingModelLearner {
  constructor(motorIds, center, pulleysByMotor) {
    this.motorIds = motorIds.slice().sort((a, b) => a - b);
    this.center = center.slice();
    this.pulleysByMotor = { ...pulleysByMotor };
    this.totalCorners = 0;
    this.history = []; // compact timeline snapshots for plotting how learned reeling evolved
    // Sufficient statistics for 4-feature ridge regression per motor:
    //   phi = [1, |x|/100, |y|/100, (z - cz)/100]
    //   target y = slackMmEstimate (>0 means cable acted looser -> reel IN more!)
    this.perMotor = {};
    for (const id of this.motorIds) {
      this.perMotor[id] = {
        id,
        pulley: this.pulleysByMotor[id],
        samples: 0,
        slackCount: 0,
        tightCount: 0,
        tautCount: 0,
        scoreSum: 0,
        avgScore: 0,
        jacobianSum: { dRoll: 0, dPitch: 0, dAcc: 0, dAngle: 0, dCenterY: 0, dCrossX: 0 },
        avgJacobian: { dRoll: 0, dPitch: 0, dAcc: 0, dAngle: 0, dCenterY: 0, dCrossX: 0 },
        // Normal equation accumulators X^T X and X^T y
        xtx: Array.from({ length: 4 }, () => [0, 0, 0, 0]),
        xty: [0, 0, 0, 0],
        // Fitted reeling model: biasMm + corrX*|x|/100 + corrY*|y|/100 + corrZ*(z-cz)/100
        biasMm: 0,
        corrXPer100Mm: 0,
        corrYPer100Mm: 0,
        corrZPer100Mm: 0,
        totalReelingDeltaAtTopMm: 0,
        totalReelingDeltaAtBotMm: 0,
        suggestedTrimMm: 0,
        rmsError: 0,
      };
    }
    this.axisStats = {
      zLow: { n: 0, slackRate: 0, slackSum: 0 },
      zMid: { n: 0, slackRate: 0, slackSum: 0 },
      zHigh: { n: 0, slackRate: 0, slackSum: 0 },
      xLeft: { n: 0, slackRate: 0, slackSum: 0 },
      xRight: { n: 0, slackRate: 0, slackSum: 0 },
      yFront: { n: 0, slackRate: 0, slackSum: 0 },
      yBack: { n: 0, slackRate: 0, slackSum: 0 },
    };
  }

  observeCorner(pos, motorObs, medScore, passIdx, boxIdx) {
    this.totalCorners++;
    const phi = [
      1.0,
      Math.abs(pos[0] - this.center[0]) / 100.0,
      Math.abs(pos[1] - this.center[1]) / 100.0,
      (pos[2] - this.center[2]) / 100.0,
    ];

    let cornerSlackTotal = 0;
    for (const id of this.motorIds) {
      const obs = motorObs[id];
      if (!obs) continue;
      const st = this.perMotor[id];
      st.samples++;
      st.scoreSum += obs.probeScore;
      st.avgScore = Number((st.scoreSum / st.samples).toFixed(3));

      if (obs.delta) {
        for (const k of Object.keys(st.jacobianSum)) {
          st.jacobianSum[k] += obs.delta[k] || 0;
          st.avgJacobian[k] = Number((st.jacobianSum[k] / st.samples).toFixed(4));
        }
      }

      if (obs.looseness === 'slack') st.slackCount++;
      else if (obs.looseness === 'tight') st.tightCount++;
      else if (obs.looseness === 'taut') st.tautCount++;

      // Continuous looseness target in estimated mm (>0 = loose -> reel IN more, <0 = tight -> ease slightly)
      let yMm = 0;
      if (medScore > 0.05) {
        const ratio = obs.probeScore / medScore;
        // Map reaction deficit into bounded mm adjustment: ratio 0.3 -> +2.1mm, ratio 1.0 -> 0mm, ratio 1.7 -> -1.5mm
        yMm = clamp((1.0 - ratio) * 3.0, -2.5, 4.0);
        if (obs.looseness === 'slack') cornerSlackTotal++;
      }

      // Update ridge normal equations (X^T X, X^T y)
      for (let i = 0; i < 4; i++) {
        st.xty[i] += phi[i] * yMm;
        for (let j = 0; j < 4; j++) st.xtx[i][j] += phi[i] * phi[j];
      }
      st.rmsError = Number((st.rmsError * 0.9 + Math.abs(yMm) * 0.1).toFixed(3));
    }

    const frac = cornerSlackTotal / this.motorIds.length;
    const addBucket = (b) => { b.n++; b.slackSum += frac; b.slackRate = Number((b.slackSum / b.n).toFixed(3)); };
    if (pos[2] < this.center[2] - 25) addBucket(this.axisStats.zLow);
    else if (pos[2] > this.center[2] + 25) addBucket(this.axisStats.zHigh);
    else addBucket(this.axisStats.zMid);
    if (pos[0] < this.center[0] - 10) addBucket(this.axisStats.xLeft);
    else if (pos[0] > this.center[0] + 10) addBucket(this.axisStats.xRight);
    if (pos[1] < this.center[1] - 10) addBucket(this.axisStats.yFront);
    else if (pos[1] > this.center[1] + 10) addBucket(this.axisStats.yBack);

    // Refit coefficients whenever we have enough observations
    if (this.totalCorners >= 4) this.refit();
  }

  refit(lambda = 0.8) {
    for (const id of this.motorIds) {
      const st = this.perMotor[id];
      const A = st.xtx.map((row, i) => row.map((v, j) => v + (i === j ? lambda : 0)));
      const w = solve4x4(A, st.xty);
      st.biasMm = Number(clamp(w[0], -6, 8).toFixed(2));
      st.corrXPer100Mm = Number(clamp(w[1], -15, 20).toFixed(2));
      st.corrYPer100Mm = Number(clamp(w[2], -15, 20).toFixed(2));
      st.corrZPer100Mm = Number(clamp(w[3], -20, 25).toFixed(2));
      st.suggestedTrimMm = Number(clamp(st.biasMm, 0, 12).toFixed(2));
      st.totalReelingDeltaAtTopMm = Number((st.biasMm + st.corrZPer100Mm * 0.9).toFixed(2));
      st.totalReelingDeltaAtBotMm = Number((st.biasMm - st.corrZPer100Mm * 0.9).toFixed(2));
    }
  }

  predictCorrectionMm(motorId, pos) {
    const st = this.perMotor[motorId];
    if (!st || st.samples < 8) return 0;
    const dx = Math.abs(pos[0] - this.center[0]) / 100.0;
    const dy = Math.abs(pos[1] - this.center[1]) / 100.0;
    const dz = (pos[2] - this.center[2]) / 100.0;
    return clamp(st.biasMm + st.corrXPer100Mm * dx + st.corrYPer100Mm * dy + st.corrZPer100Mm * dz, -4.0, 6.0);
  }

  recordHistorySnapshot(passIdx, boxIdx, boxDimsMm) {
    const avgCorrZTop = mean(this.motorIds.filter((id) => String(this.pulleysByMotor[id]).startsWith('TOP_')).map((id) => this.perMotor[id].corrZPer100Mm));
    const avgCorrZBot = mean(this.motorIds.filter((id) => String(this.pulleysByMotor[id]).startsWith('BOT_')).map((id) => this.perMotor[id].corrZPer100Mm));
    const avgBias = mean(this.motorIds.map((id) => this.perMotor[id].biasMm));
    this.history.push({
      ts: new Date().toISOString(),
      passIdx,
      boxIdx,
      boxDimsMm: boxDimsMm.slice(),
      corners: this.totalCorners,
      avgBiasMm: Number(avgBias.toFixed(2)),
      avgCorrZTop: Number(avgCorrZTop.toFixed(2)),
      avgCorrZBot: Number(avgCorrZBot.toFixed(2)),
      perMotorCorrZ: Object.fromEntries(this.motorIds.map((id) => [id, this.perMotor[id].corrZPer100Mm])),
      perMotorBias: Object.fromEntries(this.motorIds.map((id) => [id, this.perMotor[id].biasMm])),
    });
    if (this.history.length > 200) this.history.shift();
  }

  exportSummary(passIdx, boxesCompleted, extra = {}) {
    const cleanMotors = {};
    for (const id of this.motorIds) {
      const s = this.perMotor[id];
      cleanMotors[id] = {
        id: s.id,
        pulley: s.pulley,
        samples: s.samples,
        slackCount: s.slackCount,
        tightCount: s.tightCount,
        tautCount: s.tautCount,
        avgScore: s.avgScore,
        biasMm: s.biasMm,
        corrXPer100Mm: s.corrXPer100Mm,
        corrYPer100Mm: s.corrYPer100Mm,
        corrZPer100Mm: s.corrZPer100Mm,
        totalReelingDeltaAtTopMm: s.totalReelingDeltaAtTopMm,
        totalReelingDeltaAtBotMm: s.totalReelingDeltaAtBotMm,
        suggestedTrimMm: s.suggestedTrimMm,
        rmsError: s.rmsError,
        avgJacobian: s.avgJacobian,
      };
    }
    return {
      updatedAt: new Date().toISOString(),
      passCount: passIdx,
      boxesCompleted,
      cornersVisited: this.totalCorners,
      perMotor: cleanMotors,
      axisStats: this.axisStats,
      history: this.history,
      ...extra,
    };
  }
}

module.exports = {
  median,
  mean,
  readSensorSnapshot,
  averageSnapshots,
  sensorDelta,
  reactionScore,
  getBoxCorners,
  boxAllCornersFeasible,
  buildPassBoxSequence,
  ReelingModelLearner,
};
