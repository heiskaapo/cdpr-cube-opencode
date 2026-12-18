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

// 2. Symmetry at exact geometric center (halfway between BOT Z=0 and TOP Z=270)
const centerZ = (cfg.pulleys.BOT_FR.anchor[2] + cfg.pulleys.TOP_FR.anchor[2]) / 2;
const homePose = { pos: [0, 0, centerZ], rot: [0, 0, 0] };
const homeIk = inverseKinematics(homePose, cfg);
const refP = cfg.pulleys.TOP_FR;
const expectedHomeLen = Math.hypot(
  Math.abs(refP.anchor[0]) - Math.abs(refP.lug[0]),
  Math.abs(refP.anchor[1]) - Math.abs(refP.lug[1]),
  Math.abs(refP.anchor[2] - (homePose.pos[2] + refP.lug[2]))
);
for (const id of PULLEY_ORDER) {
  assert.ok(Math.abs(homeIk[id].lengthMm - expectedHomeLen) < 1e-6, `${id} expected ${expectedHomeLen}, got ${homeIk[id].lengthMm}`);
}
console.log(`[PASS] Home cable symmetry: all 8 cables = ${expectedHomeLen.toFixed(3)} mm (home Z=${homePose.pos[2]} mm)`);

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
const hz = homePose.pos[2];
const testPoses = [
  { pos: [0, 0, hz], rot: [0, 0, 0] },
  { pos: [60, -30, hz + 30], rot: [0, 0, 0] },
  { pos: [-70, 45, hz - 35], rot: [0, 0, 0] },
  { pos: [80, 50, hz + 50], rot: [5, -6, 10] },
  { pos: [-75, -45, hz - 50], rot: [-8, 7, -12] },
];
for (const tp of testPoses) {
  const ik = inverseKinematics(tp, cfg);
  const lens = {};
  for (const id of PULLEY_ORDER) lens[id] = ik[id].lengthMm;
  const fk = forwardKinematics(lens, cfg, { pos: homePose.pos.slice(), rot: [0, 0, 0] });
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
for (let x = -80; x <= 80; x += 40) {
  for (let y = -40; y <= 40; y += 20) {
    for (let z = cfg.bounds.zMin + 60; z <= cfg.bounds.zMax - 60; z += 37.5) {
      totalCount++;
      const chk = checkPoseFeasible({ pos: [x, y, z], rot: [0, 0, 0] }, cfg);
      if (chk.ok) feasibleCount++;
    }
  }
}
assert.ok(feasibleCount === totalCount, `Expected all ${totalCount} interior grid poses feasible, got ${feasibleCount}`);
const outOfBounds = checkPoseFeasible({ pos: [200, 0, hz], rot: [0, 0, 0] }, cfg);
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
  [80, 0, hz],
  [80, 50, hz + 50],
  [-70, 50, hz - 50],
  [-70, -40, hz + 20],
  [0, 0, hz],
];
let cur = homePose.pos.slice();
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
const finalSettle = sync.computeRatesForPose({ pos: homePose.pos.slice(), rot: [0, 0, 0] }, 0.04);
sync.integrateElapsed(0.04);
const estLens = sync.getEstimatedLengthsByPulley();
const fkFinal = forwardKinematics(estLens, cfg, { pos: homePose.pos.slice(), rot: [0, 0, 0] });
const returnDriftMm = Math.hypot(fkFinal.pos[0], fkFinal.pos[1], fkFinal.pos[2] - hz);
assert.ok(returnDriftMm < 0.1, `Expected < 0.1 mm return drift, got ${returnDriftMm.toFixed(4)} mm`);
console.log(`[PASS] Zero-drift StepSynchronizer 3D closed loop with jitter & mixed 1/8+1/32 MRES: return drift = ${returnDriftMm.toFixed(4)} mm`);

console.log('\nALL KINEMATICS TESTS PASSED.');
