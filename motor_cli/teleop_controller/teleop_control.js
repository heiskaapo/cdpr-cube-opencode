'use strict';

// Algorithmic CDPR Remote Operation, Arbitrary-Angle Auto-Leveling & Active Tensioning Engine
// Zero LLM latency: pure 6-DOF inverse kinematics + gravity-vector attitude PD +
// 8-cable structure-matrix null-space StallGuard4 tension equalization.

const {
  PULLEY_ORDER,
  inverseKinematics,
  computeStructureMatrix,
} = require('../cdpr_kinematics');
const { MOTOR_SPECS } = require('../decision_leveler/decision_client');

// Per-motor adaptive TMC2209 StallGuard4 scaling (calibrated for 15V PSU):
// Each motor's slack (0%) baseline `sgSlack` tracks its real free-spin moving SG_RESULT,
// and tight (100%) sits at ~15% of sgSlack (or SG_TIGHT_FLOOR).
const SG_SOFT = 120;         // Default fallback slack SG before per-motor auto-learning
const SG_TIGHT = 12;         // Default tight / hook-collision SG floor

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function tensionPctToTargetSg(pct, sgSlack = SG_SOFT) {
  const p = clamp(Number(pct) || 50, 0, 100);
  const soft = Math.max(30, Number(sgSlack) || SG_SOFT);
  const tight = Math.max(8, Math.min(soft - 15, Math.round(soft * 0.15)));
  return Math.round(soft - (p / 100) * (soft - tight));
}

function sgToTensionPct(sg, sgSlack = null) {
  if (sg == null || !Number.isFinite(Number(sg)) || Number(sg) <= 0) return null;
  const soft = Math.max(30, Number(sgSlack) || SG_SOFT);
  const tight = Math.max(8, Math.min(soft - 15, Math.round(soft * 0.15)));
  const pct = ((soft - Number(sg)) / (soft - tight)) * 100;
  return Math.round(clamp(pct, 0, 100));
}

// Compute robust roll/pitch (deg) from IMU, falling back to full-range atan2 gravity vector
// so leveling works reliably at ANY tilt angle (even > 45 deg or inverted).
// Hardware-verified OnePlus 8 sign convention:
//   imu.roll < 0 (gx < 0) => RIGHT side (FR, BR) is HIGHER => kinRoll = -imu.roll
//   imu.pitch > 0 (gy > 0) => BACK side (BL, BR) is HIGHER => kinPitch = +imu.pitch
function extractImuAttitude(imu) {
  const gx = Number(imu?.gx);
  const gy = Number(imu?.gy);
  const gz = Number(imu?.gz);
  const gNorm = Math.hypot(gx || 0, gy || 0, gz || 0);

  let rollDeg = Number(imu?.roll);
  let pitchDeg = Number(imu?.pitch);

  // Use raw 3D gravity vector whenever valid (handles arbitrary large tilt angles cleanly)
  if (Number.isFinite(gNorm) && gNorm > 2.0) {
    const gRoll = Math.atan2(gx, Math.abs(gz) < 0.05 && gz < 0 ? -0.05 : gz) * 180 / Math.PI;
    const gPitch = Math.atan2(gy, Math.hypot(gx, gz)) * 180 / Math.PI;
    if (!Number.isFinite(rollDeg) || Math.abs(gRoll) > 35 || gz < 0) {
      rollDeg = gRoll;
    }
    if (!Number.isFinite(pitchDeg) || Math.abs(gPitch) > 35 || gz < 0) {
      pitchDeg = gPitch;
    }
  }

  rollDeg = Number.isFinite(rollDeg) ? rollDeg : 0;
  pitchDeg = Number.isFinite(pitchDeg) ? pitchDeg : 0;

  const tiltMagDeg = Math.hypot(rollDeg, pitchDeg);
  return {
    imuRollDeg: Number(rollDeg.toFixed(2)),
    imuPitchDeg: Number(pitchDeg.toFixed(2)),
    kinRollDeg: Number((-rollDeg).toFixed(2)),
    kinPitchDeg: Number((pitchDeg).toFixed(2)),
    tiltMagDeg: Number(tiltMagDeg.toFixed(2)),
    rx: Number(imu?.rx) || 0,
    ry: Number(imu?.ry) || 0,
    rz: Number(imu?.rz) || 0,
    inverted: Number.isFinite(gz) && gz < 0,
  };
}

// Normalize angle to [-180, 180]
function wrapDeg(deg) {
  let a = Number(deg) || 0;
  while (a > 180) a -= 360;
  while (a < -180) a += 360;
  return a;
}

// Compute arbitrary-angle PD leveling rotation step in KINEMATICS coordinates [dKinRoll, dKinPitch].
// Works regardless of the cradle's current roll, pitch, or yaw orientation.
function computeLevelStepDeg({
  imu,
  targetImuRollDeg = 0,
  targetImuPitchDeg = 0,
  kp = 0.55,
  kd = 0.035,
  maxStepDeg = 4.5,
  deadbandDeg = 0.7,
}) {
  const att = extractImuAttitude(imu);
  const targetKinRoll = -Number(targetImuRollDeg || 0);
  const targetKinPitch = Number(targetImuPitchDeg || 0);

  // Error in kinematics frame: positive eKinRoll means we need +dKinRoll to reach target
  const eKinRoll = targetKinRoll - att.kinRollDeg;
  const eKinPitch = targetKinPitch - att.kinPitchDeg;
  const errMag = Math.hypot(eKinRoll, eKinPitch);

  if (errMag <= deadbandDeg) {
    return {
      isLevel: true,
      errMagDeg: Number(errMag.toFixed(2)),
      eImuRollDeg: Number((targetImuRollDeg - att.imuRollDeg).toFixed(2)),
      eImuPitchDeg: Number((targetImuPitchDeg - att.imuPitchDeg).toFixed(2)),
      dKinRollDeg: 0,
      dKinPitchDeg: 0,
      att,
    };
  }

  // Adaptive gain: slightly faster for large angles (> 10 deg), gentle near 0
  const adaptiveKp = errMag > 12 ? kp * 1.15 : (errMag < 3 ? kp * 0.85 : kp);
  // Gyro damping (rx/ry in deg/s on OnePlus 8 — gently damp fast swings)
  let dKinRoll = eKinRoll * adaptiveKp + att.ry * kd;
  let dKinPitch = eKinPitch * adaptiveKp - att.rx * kd;

  // Preserve exact error direction while clamping step size
  const stepMag = Math.hypot(dKinRoll, dKinPitch);
  if (stepMag > maxStepDeg) {
    const s = maxStepDeg / stepMag;
    dKinRoll *= s;
    dKinPitch *= s;
  }

  return {
    isLevel: false,
    errMagDeg: Number(errMag.toFixed(2)),
    eImuRollDeg: Number((targetImuRollDeg - att.imuRollDeg).toFixed(2)),
    eImuPitchDeg: Number((targetImuPitchDeg - att.imuPitchDeg).toFixed(2)),
    dKinRollDeg: Number(dKinRoll.toFixed(3)),
    dKinPitchDeg: Number(dKinPitch.toFixed(3)),
    att,
  };
}

// Compute 2 orthonormal null-space basis vectors of the 6x8 structure matrix W (W * n = 0)
// via Gram-Schmidt orthogonalization against the 6 rows of W.
// Any combination of [n1, n2] adjusts cable tension internally with ZERO net force/torque on cradle!
function computeStructureNullSpace(W) {
  // Orthonormalize the 6 rows of W in R^8
  const rowBasis = [];
  for (let r = 0; r < 6; r++) {
    const v = Float64Array.from(W[r]);
    for (const b of rowBasis) {
      let dot = 0;
      for (let i = 0; i < 8; i++) dot += v[i] * b[i];
      for (let i = 0; i < 8; i++) v[i] -= dot * b[i];
    }
    let norm = 0;
    for (let i = 0; i < 8; i++) norm += v[i] * v[i];
    norm = Math.sqrt(norm);
    if (norm > 1e-8) {
      for (let i = 0; i < 8; i++) v[i] /= norm;
      rowBasis.push(v);
    }
  }

  // Extract 2 orthonormal vectors orthogonal to rowBasis (prefer symmetric all-tighten seed first)
  const seeds = [
    [1, 1, 1, 1, 1, 1, 1, 1],
    [1, -1, 1, -1, -1, 1, -1, 1],
    [1, 1, -1, -1, 1, 1, -1, -1],
    [1, -1, -1, 1, 1, -1, -1, 1],
    [1, 0, 0, 0, 0, 0, 0, 0],
    [0, 1, 0, 0, 0, 0, 0, 0],
  ];
  const nullBasis = [];
  for (const s of seeds) {
    if (nullBasis.length >= 2) break;
    const v = Float64Array.from(s);
    for (const b of rowBasis) {
      let dot = 0;
      for (let i = 0; i < 8; i++) dot += v[i] * b[i];
      for (let i = 0; i < 8; i++) v[i] -= dot * b[i];
    }
    for (const n of nullBasis) {
      let dot = 0;
      for (let i = 0; i < 8; i++) dot += v[i] * n[i];
      for (let i = 0; i < 8; i++) v[i] -= dot * n[i];
    }
    let norm = 0;
    for (let i = 0; i < 8; i++) norm += v[i] * v[i];
    norm = Math.sqrt(norm);
    if (norm > 1e-6) {
      for (let i = 0; i < 8; i++) v[i] /= norm;
      nullBasis.push(v);
    }
  }
  return nullBasis;
}

// Compute active algorithmic StallGuard4 tension trim (mm signed, + = reel IN / tighten)
// Uses exact pose-dependent 2D null-space projection (zero pose disturbance!) blended with
// bounded individual slack/over-tight rescue trim.
function computeActiveTensionTrimMm({
  pose,
  kinCfg,
  motors,
  targetTensionPct = 50,
  tensionGain = 0.045,
  deadbandPct = 8,
  maxTrimMm = 1.6,
  nullSpaceBlend = 0.65,
}) {
  const rawErrMm = new Float64Array(8);
  let activeCount = 0;
  let maxErrPct = 0;

  // Map PULLEY_ORDER (TOP_FL..BOT_BL) to the actual motor matching that corner
  for (let i = 0; i < 8; i++) {
    const pulley = PULLEY_ORDER[i];
    const m = motors.find((x) => x.corner === pulley)
      || motors.find((x) => x.pulley === pulley)
      || motors.find((x) => x.id === i + 1);
    if (!m || m.tensionPct == null || !Number.isFinite(Number(m.tensionPct))) {
      rawErrMm[i] = 0;
      continue;
    }
    const errPct = Number(targetTensionPct) - Number(m.tensionPct); // + => too slack => reel IN
    if (Math.abs(errPct) > maxErrPct) maxErrPct = Math.abs(errPct);
    if (Math.abs(errPct) <= deadbandPct) {
      rawErrMm[i] = 0;
      continue;
    }
    activeCount += 1;
    const effErr = errPct > 0 ? (errPct - deadbandPct) : (errPct + deadbandPct);
    rawErrMm[i] = clamp(effErr * tensionGain, -maxTrimMm, maxTrimMm);
  }

  if (activeCount === 0) {
    return {
      byMotorId: Object.fromEntries(MOTOR_SPECS.map((m) => [m.id, 0])),
      activeCount: 0,
      maxErrPct: Math.round(maxErrPct),
      nullSpaceNorm: 0,
    };
  }

  // Project raw tension trim onto the exact 2D null space at the current 3D pose & orientation
  const W = computeStructureMatrix(pose, kinCfg);
  const nullBasis = computeStructureNullSpace(W);
  const nullProj = new Float64Array(8);
  for (const n of nullBasis) {
    let dot = 0;
    for (let i = 0; i < 8; i++) dot += rawErrMm[i] * n[i];
    for (let i = 0; i < 8; i++) nullProj[i] += dot * n[i];
  }

  let nullNorm = 0;
  const byMotorId = {};
  for (let i = 0; i < 8; i++) {
    nullNorm += nullProj[i] * nullProj[i];
    const pulley = PULLEY_ORDER[i];
    const spec = MOTOR_SPECS.find((x) => x.corner === pulley);
    const motorId = spec ? spec.id : (i + 1);
    // Blend pose-preserving null-space preload with bounded per-cable slack/over-tight rescue
    const blended = nullSpaceBlend * nullProj[i] + (1 - nullSpaceBlend) * rawErrMm[i];
    const mm = clamp(blended, -maxTrimMm, maxTrimMm);
    byMotorId[motorId] = Math.abs(mm) >= 0.08 ? Number(mm.toFixed(3)) : 0;
  }

  return {
    byMotorId,
    activeCount,
    maxErrPct: Math.round(maxErrPct),
    nullSpaceNorm: Number(Math.sqrt(nullNorm).toFixed(3)),
  };
}

// Compute exact 8-motor cable deltas (mm signed, + = reel IN / shorten cable) for a 6-DOF step
// evaluated at the ACTUAL current 3D pose & orientation (arbitrary roll, pitch, yaw!).
// Optionally transforms XY commands into the cradle's current yaw frame ('cradle') or world box ('box').
function computeTeleopStepMovesMm({
  curPosMm,
  curKinRotDeg, // [kinRollDeg, kinPitchDeg, yawDeg]
  deltaPosMm = [0, 0, 0],
  deltaKinRotDeg = [0, 0, 0],
  xyFrame = 'box', // 'box' | 'cradle'
  kinCfg,
  tensionTrimByMotorId = null,
  maxCableStepMm = 6.5,
}) {
  let [dx, dy, dz] = deltaPosMm.map((v) => Number(v) || 0);
  const [dRoll, dPitch, dYaw] = deltaKinRotDeg.map((v) => Number(v) || 0);

  // If driving in cradle-aligned XY frame, rotate horizontal command by current yaw angle
  if (xyFrame === 'cradle' && (dx !== 0 || dy !== 0)) {
    const yawRad = ((Number(curKinRotDeg[2]) || 0) * Math.PI) / 180;
    const c = Math.cos(yawRad);
    const s = Math.sin(yawRad);
    const rx = dx * c - dy * s;
    const ry = dx * s + dy * c;
    dx = rx;
    dy = ry;
  }

  const p0 = [
    Number(curPosMm[0]) || 0,
    Number(curPosMm[1]) || 0,
    Number(curPosMm[2]) || 132.5,
  ];
  const r0 = [
    Number(curKinRotDeg[0]) || 0,
    Number(curKinRotDeg[1]) || 0,
    Number(curKinRotDeg[2]) || 0,
  ];

  // Clamp workspace softly inside safe physical box bounds while allowing wide rotation
  const b = kinCfg.bounds || {};
  const p1 = [
    clamp(p0[0] + dx, (b.xMin ?? -55) - 25, (b.xMax ?? 55) + 25),
    clamp(p0[1] + dy, (b.yMin ?? -55) - 25, (b.yMax ?? 55) + 25),
    clamp(p0[2] + dz, 25, 245),
  ];
  const r1 = [
    clamp(r0[0] + dRoll, -65, 65),
    clamp(r0[1] + dPitch, -65, 65),
    clamp(r0[2] + dYaw, -75, 75),
  ];

  const ik0 = inverseKinematics({ pos: p0, rot: r0 }, kinCfg);
  const ik1 = inverseKinematics({ pos: p1, rot: r1 }, kinCfg);

  const rawMoves = MOTOR_SPECS.map((spec) => {
    const l0 = ik0[spec.corner].lengthMm;
    const l1 = ik1[spec.corner].lengthMm;
    // Shortening cable => positive reel-IN mm
    const ikMm = l0 - l1;
    const trimMm = tensionTrimByMotorId ? (Number(tensionTrimByMotorId[spec.id]) || 0) : 0;
    return {
      motorId: spec.id,
      corner: spec.corner,
      ikMm,
      trimMm,
      mmSigned: ikMm + trimMm,
    };
  });

  // Scale proportionally if any cable exceeds per-tick cap (preserves exact 6-DOF direction!)
  let peak = 0;
  for (const mv of rawMoves) peak = Math.max(peak, Math.abs(mv.mmSigned));
  const scale = peak > maxCableStepMm ? (maxCableStepMm / peak) : 1.0;

  const moves = rawMoves.map((mv) => ({
    motorId: mv.motorId,
    corner: mv.corner,
    ikMm: Number((mv.ikMm * scale).toFixed(3)),
    trimMm: Number((mv.trimMm * scale).toFixed(3)),
    mmSigned: Number((mv.mmSigned * scale).toFixed(3)),
  }));

  const nextPosMm = [
    Number((p0[0] + (p1[0] - p0[0]) * scale).toFixed(2)),
    Number((p0[1] + (p1[1] - p0[1]) * scale).toFixed(2)),
    Number((p0[2] + (p1[2] - p0[2]) * scale).toFixed(2)),
  ];
  const nextKinRotDeg = [
    Number((r0[0] + (r1[0] - r0[0]) * scale).toFixed(2)),
    Number((r0[1] + (r1[1] - r0[1]) * scale).toFixed(2)),
    Number((r0[2] + (r1[2] - r0[2]) * scale).toFixed(2)),
  ];

  return {
    moves,
    nextPosMm,
    nextKinRotDeg,
    scale: Number(scale.toFixed(3)),
    anyMotion: moves.some((m) => Math.abs(m.mmSigned) >= 0.08),
  };
}

module.exports = {
  clamp,
  wrapDeg,
  tensionPctToTargetSg,
  sgToTensionPct,
  extractImuAttitude,
  computeLevelStepDeg,
  computeStructureNullSpace,
  computeActiveTensionTrimMm,
  computeTeleopStepMovesMm,
};
