'use strict';

const assert = require('node:assert/strict');
const {
  PULLEY_ORDER,
  normalizePulleyInput,
  loadKinematicsConfig,
  inverseKinematics,
  computeStructureMatrix,
  solveWrenchTensions,
  checkPoseFeasible,
  forwardKinematics,
  StepSynchronizer,
} = require('./cdpr_kinematics');

const cfg = loadKinematicsConfig();

// 1. Pulley alias parsing
assert.equal(normalizePulleyInput('1'), 'TOP_FL');
assert.equal(normalizePulleyInput('tfl'), 'TOP_FL');
assert.equal(normalizePulleyInput('top-fr'), 'TOP_FR');
assert.equal(normalizePulleyInput('8'), 'BOT_BL');
assert.equal(normalizePulleyInput('bot bl'), 'BOT_BL');
assert.equal(normalizePulleyInput('invalid'), null);
console.log('[PASS] Pulley input normalization');

// 2. Symmetry at exact geometric center (0, 0, 240)
const homePose = { pos: [0, 0, 240], rot: [0, 0, 0] };
const homeIk = inverseKinematics(homePose, cfg);
const expectedHomeLen = Math.hypot(216 - 46, 265 - 95, 445.5 - 245); // sqrt(170^2 + 170^2 + 200.5^2)
for (const id of PULLEY_ORDER) {
  assert.ok(Math.abs(homeIk[id].lengthMm - expectedHomeLen) < 1e-6, `${id} expected ${expectedHomeLen}, got ${homeIk[id].lengthMm}`);
}
console.log(`[PASS] Home cable symmetry: all 8 cables = ${expectedHomeLen.toFixed(3)} mm`);

// 3. Exact static wrench equilibrium W * t = [0, 0, mg, 0, 0, 0]^T
const homeWrench = solveWrenchTensions(homePose, cfg);
assert.ok(homeWrench.feasible, 'Home pose must be wrench-feasible');
const W = computeStructureMatrix(homePose, cfg);
const mg = cfg.endEffector.payloadMassKg * cfg.physics.gravityMps2;
const expectedF = [0, 0, mg, 0, 0, 0];
for (let row = 0; row < 6; row++) {
  let sum = 0;
  for (let col = 0; col < 8; col++) sum += W[row][col] * homeWrench.tensions[col];
  assert.ok(Math.abs(sum - expectedF[row]) < 1e-5, `Wrench row ${row}: got ${sum}, expected ${expectedF[row]}`);
}
console.log(`[PASS] Static wrench equilibrium at Home (min=${homeWrench.minTension} N, max=${homeWrench.maxTension} N)`);

// 4. IK -> FK round-trip across 3D positions & orientations
const testPoses = [
  { pos: [0, 0, 240], rot: [0, 0, 0] },
  { pos: [60, -40, 280], rot: [0, 0, 0] },
  { pos: [-80, 75, 190], rot: [0, 0, 0] },
  { pos: [100, 90, 340], rot: [5, -6, 10] },
  { pos: [-95, -85, 140], rot: [-8, 7, -12] },
];
for (const tp of testPoses) {
  const ik = inverseKinematics(tp, cfg);
  const lens = {};
  for (const id of PULLEY_ORDER) lens[id] = ik[id].lengthMm;
  const fk = forwardKinematics(lens, cfg, { pos: [0, 0, 240], rot: [0, 0, 0] });
  assert.ok(fk.rmsErrorMm < 1e-3, `FK RMS error too high: ${fk.rmsErrorMm}`);
  for (let a = 0; a < 3; a++) {
    assert.ok(Math.abs(fk.pos[a] - tp.pos[a]) < 1e-2, `FK pos mismatch axis ${a}`);
    assert.ok(Math.abs(fk.rot[a] - tp.rot[a]) < 1e-2, `FK rot mismatch axis ${a}`);
  }
}
console.log(`[PASS] 6-DOF IK <-> FK round-trip across ${testPoses.length} poses (< 0.001 mm RMS)`);

// 5. Workspace feasibility sweep across X/Y/Z grid
let feasibleCount = 0;
let totalCount = 0;
for (let x = -110; x <= 110; x += 55) {
  for (let y = -100; y <= 100; y += 50) {
    for (let z = 120; z <= 360; z += 60) {
      totalCount++;
      const chk = checkPoseFeasible({ pos: [x, y, z], rot: [0, 0, 0] }, cfg);
      if (chk.ok) feasibleCount++;
    }
  }
}
assert.ok(feasibleCount === totalCount, `Expected all ${totalCount} interior grid poses feasible, got ${feasibleCount}`);
const outOfBounds = checkPoseFeasible({ pos: [200, 0, 240], rot: [0, 0, 0] }, cfg);
assert.equal(outOfBounds.ok, false, 'Out-of-bounds pose must be rejected');
console.log(`[PASS] Workspace feasibility sweep: ${feasibleCount}/${totalCount} interior poses taut & collision-free`);

// 6. Zero-drift StepSynchronizer simulation under jittery Windows tick timing (32..56 ms)
const mockMotors = {};
const pulleys = ['TOP_FR', 'BOT_FR', 'TOP_BR', 'BOT_BR', 'TOP_BL', 'BOT_BL', 'TOP_FL', 'BOT_FL'];
const mresArr = [8, 8, 8, 32, 8, 8, 8, 8]; // includes mixed 1/32 motor like Board 2 ch2!
const dirs = [1, -1, 1, -1, -1, 1, 1, 1];
for (let i = 0; i < 8; i++) {
  mockMotors[i + 1] = { id: i + 1, pulley: pulleys[i], fullSteps: 200, mres: mresArr[i], reelDir: dirs[i] };
}
const sync = new StepSynchronizer(cfg, mockMotors, 36000);
const waypoints = [
  [80, 0, 240],
  [80, 70, 310],
  [-70, 70, 170],
  [-70, -60, 260],
  [0, 0, 240],
];
let cur = [0, 0, 240];
let seed = 42;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
for (const wp of waypoints) {
  const start = cur.slice();
  const steps = 25;
  for (let k = 1; k <= steps; k++) {
    const jitterDt = 0.032 + rand() * 0.024;
    sync.integrateElapsed(jitterDt);
    const u = k / steps;
    cur = [start[0] + (wp[0] - start[0]) * u, start[1] + (wp[1] - start[1]) * u, start[2] + (wp[2] - start[2]) * u];
    sync.computeRatesForPose({ pos: cur, rot: [0, 0, 0] }, 0.04);
  }
}
// Final settling tick back at home
sync.integrateElapsed(0.04);
const finalSettle = sync.computeRatesForPose({ pos: [0, 0, 240], rot: [0, 0, 0] }, 0.04);
sync.integrateElapsed(0.04);
const estLens = sync.getEstimatedLengthsByPulley();
const fkFinal = forwardKinematics(estLens, cfg, { pos: [0, 0, 240], rot: [0, 0, 0] });
const returnDriftMm = Math.hypot(fkFinal.pos[0], fkFinal.pos[1], fkFinal.pos[2] - 240);
assert.ok(returnDriftMm < 0.1, `Expected < 0.1 mm return drift, got ${returnDriftMm.toFixed(4)} mm`);
console.log(`[PASS] Zero-drift StepSynchronizer 3D closed loop with jitter & mixed 1/8+1/32 MRES: return drift = ${returnDriftMm.toFixed(4)} mm`);

console.log('\nALL KINEMATICS TESTS PASSED.');
