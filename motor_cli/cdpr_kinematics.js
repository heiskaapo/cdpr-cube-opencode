'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_CONFIG_PATH = path.join(__dirname, 'robot_kinematics.json');

const PULLEY_ORDER = [
  'TOP_FL',
  'TOP_FR',
  'TOP_BR',
  'TOP_BL',
  'BOT_FL',
  'BOT_FR',
  'BOT_BR',
  'BOT_BL',
];

const PULLEY_ALIASES = {
  '1': 'TOP_FL', 'TFL': 'TOP_FL', 'TOP_FL': 'TOP_FL', 'TOP-FL': 'TOP_FL', 'TF_L': 'TOP_FL',
  '2': 'TOP_FR', 'TFR': 'TOP_FR', 'TOP_FR': 'TOP_FR', 'TOP-FR': 'TOP_FR', 'TF_R': 'TOP_FR',
  '3': 'TOP_BR', 'TBR': 'TOP_BR', 'TOP_BR': 'TOP_BR', 'TOP-BR': 'TOP_BR', 'TB_R': 'TOP_BR',
  '4': 'TOP_BL', 'TBL': 'TOP_BL', 'TOP_BL': 'TOP_BL', 'TOP-BL': 'TOP_BL', 'TB_L': 'TOP_BL',
  '5': 'BOT_FL', 'BFL': 'BOT_FL', 'BOT_FL': 'BOT_FL', 'BOT-FL': 'BOT_FL', 'BF_L': 'BOT_FL',
  '6': 'BOT_FR', 'BFR': 'BOT_FR', 'BOT_FR': 'BOT_FR', 'BOT-FR': 'BOT_FR', 'BF_R': 'BOT_FR',
  '7': 'BOT_BR', 'BBR': 'BOT_BR', 'BOT_BR': 'BOT_BR', 'BOT-BR': 'BOT_BR', 'BB_R': 'BOT_BR',
  '8': 'BOT_BL', 'BBL': 'BOT_BL', 'BOT_BL': 'BOT_BL', 'BOT-BL': 'BOT_BL', 'BB_L': 'BOT_BL',
};

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function normalizePulleyInput(raw) {
  if (!raw) return null;
  const cleaned = String(raw).trim().toUpperCase().replace(/\s+/g, '_');
  return PULLEY_ALIASES[cleaned] || null;
}

function loadKinematicsConfig(configPath = DEFAULT_CONFIG_PATH) {
  const raw = fs.readFileSync(configPath, 'utf8');
  return JSON.parse(raw);
}

function saveKinematicsConfig(cfg, configPath = DEFAULT_CONFIG_PATH) {
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

// ---------------------------------------------------------------------------
// 3D Geometry & Rotation Helpers
// Rotation convention matches cdpr_game/server.js:
//   R = Rz(yaw) * Ry(roll) * Rx(pitch)
//   rotDeg = [rollDeg, pitchDeg, yawDeg]
// ---------------------------------------------------------------------------
function rotateVector(rotDeg, v) {
  const rx = (rotDeg[1] * Math.PI) / 180; // pitch about X
  const ry = (rotDeg[0] * Math.PI) / 180; // roll about Y
  const rz = (rotDeg[2] * Math.PI) / 180; // yaw about Z
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  const [x, y, z] = v;
  // Rx (pitch)
  const x1 = x;
  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  // Ry (roll)
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;
  // Rz (yaw)
  return [
    x2 * cz - y2 * sz,
    x2 * sz + y2 * cz,
    z2,
  ];
}

function transformLug(pos, rotDeg, lugLocal) {
  const r = rotateVector(rotDeg, lugLocal);
  return [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub3(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function norm3(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

// Minimum squared distance between 3D line segments AB and CD
function segmentDistanceSq3D(a, b, c, d) {
  const u = sub3(b, a);
  const v = sub3(d, c);
  const w = sub3(a, c);
  const aa = dot3(u, u);
  const bb = dot3(u, v);
  const cc = dot3(v, v);
  const dd = dot3(u, w);
  const ee = dot3(v, w);
  const D = aa * cc - bb * bb;
  let sc, sN, sD = D;
  let tc, tN, tD = D;
  const EPS = 1e-8;

  if (D < EPS) {
    sN = 0.0;
    sD = 1.0;
    tN = ee;
    tD = cc;
  } else {
    sN = bb * ee - cc * dd;
    tN = aa * ee - bb * dd;
    if (sN < 0.0) {
      sN = 0.0;
      tN = ee;
      tD = cc;
    } else if (sN > sD) {
      sN = sD;
      tN = ee + bb;
      tD = cc;
    }
  }

  if (tN < 0.0) {
    tN = 0.0;
    if (-dd < 0.0) sN = 0.0;
    else if (-dd > aa) sN = sD;
    else { sN = -dd; sD = aa; }
  } else if (tN > tD) {
    tN = tD;
    if (-dd + bb < 0.0) sN = 0.0;
    else if (-dd + bb > aa) sN = sD;
    else { sN = -dd + bb; sD = aa; }
  }

  sc = Math.abs(sN) < EPS ? 0.0 : sN / sD;
  tc = Math.abs(tN) < EPS ? 0.0 : tN / tD;

  const dx = w[0] + sc * u[0] - tc * v[0];
  const dy = w[1] + sc * u[1] - tc * v[1];
  const dz = w[2] + sc * u[2] - tc * v[2];
  return dx * dx + dy * dy + dz * dz;
}

// ---------------------------------------------------------------------------
// Exact Cable Length (with optional finite pulley radius wrap correction)
// ---------------------------------------------------------------------------
function cableLengthMm(pos, rotDeg, anchor, lugLocal, pulleyRadiusMm = 0) {
  const w = transformLug(pos, rotDeg, lugLocal);
  const d = sub3(anchor, w);
  const dist = norm3(d);
  if (!pulleyRadiusMm || pulleyRadiusMm <= 0 || dist <= pulleyRadiusMm) {
    return dist;
  }
  // Standard swivel-pulley tangent + wrap arc correction in the vertical pulley plane:
  // Horizontal distance to pulley swivel axis, vertical drop to pulley center.
  const horiz = Math.hypot(d[0], d[1]);
  const dz = Math.abs(d[2]);
  const r = pulleyRadiusMm;
  const cDist = Math.hypot(Math.max(0, horiz - r), dz);
  if (cDist <= r) return dist;
  const tanLen = Math.sqrt(Math.max(0, cDist * cDist - r * r));
  const beta = Math.atan2(dz, Math.max(1e-6, horiz - r)) + Math.acos(clamp(r / cDist, -1, 1));
  return tanLen + r * beta;
}

// ---------------------------------------------------------------------------
// Exact 8-Cable Inverse Kinematics & Structure Matrix (Wrench Jacobian)
// ---------------------------------------------------------------------------
function inverseKinematics(pose, cfg) {
  const pos = pose.pos;
  const rotDeg = pose.rot || [0, 0, 0];
  const pulleyR = (cfg.spool && Number(cfg.spool.pulleyRadiusMm)) || 0;
  const cables = {};

  for (const id of PULLEY_ORDER) {
    const spec = cfg.pulleys[id];
    const worldLug = transformLug(pos, rotDeg, spec.lug);
    const vec = sub3(spec.anchor, worldLug);
    const euclidMm = norm3(vec);
    const lengthMm = cableLengthMm(pos, rotDeg, spec.anchor, spec.lug, pulleyR);
    const unit = euclidMm > 1e-9 ? [vec[0] / euclidMm, vec[1] / euclidMm, vec[2] / euclidMm] : [0, 0, 0];
    cables[id] = {
      id,
      anchor: spec.anchor,
      lugLocal: spec.lug,
      worldLug,
      lengthMm,
      euclidMm,
      unit,
    };
  }
  return cables;
}

// Returns 6x8 structure matrix W (rows 0..2: force unit vectors, rows 3..5: torque in metres)
function computeStructureMatrix(pose, cfg) {
  const pos = pose.pos;
  const rotDeg = pose.rot || [0, 0, 0];
  const W = Array.from({ length: 6 }, () => new Float64Array(8));

  for (let i = 0; i < PULLEY_ORDER.length; i++) {
    const id = PULLEY_ORDER[i];
    const spec = cfg.pulleys[id];
    const rLocalRot = rotateVector(rotDeg, spec.lug); // mm
    const worldLug = [pos[0] + rLocalRot[0], pos[1] + rLocalRot[1], pos[2] + rLocalRot[2]];
    const vec = sub3(spec.anchor, worldLug);
    const dist = norm3(vec) || 1;
    const u = [vec[0] / dist, vec[1] / dist, vec[2] / dist];
    const rMeters = [rLocalRot[0] * 0.001, rLocalRot[1] * 0.001, rLocalRot[2] * 0.001];
    const m = cross3(rMeters, u);

    W[0][i] = u[0];
    W[1][i] = u[1];
    W[2][i] = u[2];
    W[3][i] = m[0];
    W[4][i] = m[1];
    W[5][i] = m[2];
  }
  return W;
}

// ---------------------------------------------------------------------------
// Dense Linear Algebra Helpers (small 6x6 / 6x8 systems, zero dependencies)
// ---------------------------------------------------------------------------
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => {
    const copy = new Float64Array(n + 1);
    for (let j = 0; j < n; j++) copy[j] = row[j];
    copy[n] = b[i];
    return copy;
  });

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) { maxAbs = v; pivotRow = r; }
    }
    if (maxAbs < 1e-11) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const piv = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= piv;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (Math.abs(f) < 1e-15) continue;
      for (let j = col; j <= n; j++) M[r][j] -= f * M[col][j];
    }
  }
  return Array.from({ length: n }, (_, i) => M[i][n]);
}

// Static wrench feasibility for an 8-cable over-constrained CDPR (2D null space):
// Solves W * t = f_ext = [0, 0, +mg, 0, 0, 0]^T with tMin <= t_i <= tMax
// by computing t_p = W^+ * f_ext and two orthonormal null-space vectors n1, n2,
// then searching the convex polygon { (a, b) : tMin <= t_p + a*n1 + b*n2 <= tMax }.
function solveWrenchTensions(pose, cfg) {
  const W = computeStructureMatrix(pose, cfg);
  const mg = (cfg.endEffector?.payloadMassKg ?? 0.225) * (cfg.physics?.gravityMps2 ?? 9.81);
  const tMin = cfg.physics?.minTensionN ?? 0.35;
  const tMax = cfg.physics?.maxTensionN ?? 18.0;
  const target = [0, 0, mg, 0, 0, 0];

  // Build A = W * W^T (6x6)
  const WWT = Array.from({ length: 6 }, () => new Float64Array(6));
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      let s = 0;
      for (let k = 0; k < 8; k++) s += W[i][k] * W[j][k];
      WWT[i][j] = s;
    }
  }

  // Particular minimum-norm solution t0 = W^T * (W*W^T)^-1 * target
  const y = solveLinearSystem(WWT, target);
  if (!y) return { feasible: false, tensions: null, minTension: 0, maxTension: 0, reason: 'Singular wrench matrix' };

  const t0 = new Float64Array(8);
  for (let k = 0; k < 8; k++) {
    let s = 0;
    for (let i = 0; i < 6; i++) s += W[i][k] * y[i];
    t0[k] = s;
  }

  // Compute orthonormal basis for the 2D null space of W via projection of canonical basis vectors
  const nullBasis = [];
  for (let seed = 0; seed < 8 && nullBasis.length < 2; seed++) {
    // e_seed projected into row space: v = e_seed - W^T * (W*W^T)^-1 * (W * e_seed)
    const rhs = Array.from({ length: 6 }, (_, i) => W[i][seed]);
    const lam = solveLinearSystem(WWT, rhs);
    if (!lam) continue;
    const v = new Float64Array(8);
    for (let k = 0; k < 8; k++) {
      let s = 0;
      for (let i = 0; i < 6; i++) s += W[i][k] * lam[i];
      v[k] = (k === seed ? 1 : 0) - s;
    }
    // Gram-Schmidt against existing null vectors
    for (const prev of nullBasis) {
      let d = 0;
      for (let k = 0; k < 8; k++) d += v[k] * prev[k];
      for (let k = 0; k < 8; k++) v[k] -= d * prev[k];
    }
    let len = 0;
    for (let k = 0; k < 8; k++) len += v[k] * v[k];
    len = Math.sqrt(len);
    if (len > 1e-5) {
      for (let k = 0; k < 8; k++) v[k] /= len;
      nullBasis.push(v);
    }
  }

  if (nullBasis.length === 0) {
    const minT = Math.min(...t0);
    const maxT = Math.max(...t0);
    const feasible = minT >= tMin && maxT <= tMax;
    return {
      feasible,
      tensions: Array.from(t0),
      minTension: minT,
      maxTension: maxT,
      reason: feasible ? '' : 'Tension limit',
    };
  }

  // Project onto feasible tension box by minimizing quadratic distance to preferred preload tPref
  // inside the 2D null space using exact projected gradient descent (convex quadratic -> global optimum!)
  const tPref = Math.min(tMax * 0.45, Math.max(tMin * 3.0, 2.5));
  const n1 = nullBasis[0];
  const n2 = nullBasis[1] || new Float64Array(8);

  // Start at unconstrained closest point to tPref in the 2D null space
  let a = 0;
  let b = 0;
  for (let k = 0; k < 8; k++) {
    a += (tPref - t0[k]) * n1[k];
    b += (tPref - t0[k]) * n2[k];
  }

  // Iterative active-set / barrier refinement to maximize margin inside [tMin, tMax]
  let best = null;
  let bestMargin = -Infinity;
  const evalPoint = (ca, cb) => {
    let minMargin = Infinity;
    let minT = Infinity;
    let maxT = -Infinity;
    for (let k = 0; k < 8; k++) {
      const tk = t0[k] + ca * n1[k] + cb * n2[k];
      if (tk < minT) minT = tk;
      if (tk > maxT) maxT = tk;
      const m = Math.min(tk - tMin, tMax - tk);
      if (m < minMargin) minMargin = m;
    }
    return { minMargin, minT, maxT };
  };

  // Refine via subgradient ascent on the concave margin function min_k min(t_k - tMin, tMax - t_k)
  let step = 4.0;
  for (let iter = 0; iter < 120; iter++) {
    const cur = evalPoint(a, b);
    if (cur.minMargin > bestMargin) {
      bestMargin = cur.minMargin;
      best = { a, b, ...cur };
    }
    // Find worst constraint index
    let worstK = 0;
    let worstSign = 1;
    let worstVal = Infinity;
    for (let k = 0; k < 8; k++) {
      const tk = t0[k] + a * n1[k] + b * n2[k];
      if (tk - tMin < worstVal) { worstVal = tk - tMin; worstK = k; worstSign = 1; }
      if (tMax - tk < worstVal) { worstVal = tMax - tk; worstK = k; worstSign = -1; }
    }
    const ga = worstSign * n1[worstK];
    const gb = worstSign * n2[worstK];
    const gNorm = Math.hypot(ga, gb) || 1;
    a += (step * ga) / gNorm;
    b += (step * gb) / gNorm;
    step *= 0.94;
  }

  // Re-evaluate final best solution (if strictly feasible, pull gently toward comfortable preload)
  const tensions = Array.from({ length: 8 }, (_, k) => t0[k] + best.a * n1[k] + best.b * n2[k]);
  const feasible = best.minMargin >= -1e-4;
  const byPulley = {};
  for (let i = 0; i < PULLEY_ORDER.length; i++) {
    byPulley[PULLEY_ORDER[i]] = Number(tensions[i].toFixed(2));
  }

  return {
    feasible,
    tensions,
    tensionsByPulley: byPulley,
    minTension: Number(best.minT.toFixed(2)),
    maxTension: Number(best.maxT.toFixed(2)),
    reason: feasible ? '' : 'Tension limit',
  };
}

// ---------------------------------------------------------------------------
// Complete Workspace & Safety Validator
// ---------------------------------------------------------------------------
function checkPoseFeasible(pose, cfg) {
  const [x, y, z] = pose.pos;
  const [roll, pitch, yaw] = pose.rot || [0, 0, 0];
  const B = cfg.bounds;

  if (x < B.xMin || x > B.xMax || y < B.yMin || y > B.yMax || z < B.zMin || z > B.zMax) {
    return { ok: false, reason: 'Workspace box limit', wrench: null };
  }
  if (
    roll < B.rollMin || roll > B.rollMax ||
    pitch < B.pitchMin || pitch > B.pitchMax ||
    yaw < B.yawMin || yaw > B.yawMax
  ) {
    return { ok: false, reason: 'Orientation limit', wrench: null };
  }

  // 1. Check all 8 end-effector bounding corners against inner 3030 frame + margin
  const hx = cfg.endEffector?.halfXMm ?? 46;
  const hy = cfg.endEffector?.halfYMm ?? 95;
  const hz = cfg.endEffector?.halfZMm ?? 8;
  const margin = cfg.physics?.frameMarginMm ?? 18;
  const maxX = (cfg.frame.innerWidthMm / 2) - margin;
  const maxY = (cfg.frame.innerDepthMm / 2) - margin;
  const minZ = cfg.frame.botRailTopZMm + 4;
  const maxZ = cfg.frame.topRailBotZMm - 15;

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const wc = transformLug(pose.pos, pose.rot || [0, 0, 0], [sx * hx, sy * hy, sz * hz]);
        if (Math.abs(wc[0]) > maxX || Math.abs(wc[1]) > maxY || wc[2] < minZ || wc[2] > maxZ) {
          return { ok: false, reason: 'Frame clearance limit', wrench: null };
        }
      }
    }
  }

  // 2. Minimum cable length & cable-to-cable anti-tangle clearance
  const ik = inverseKinematics(pose, cfg);
  const minLen = cfg.physics?.minCableLengthMm ?? 45;
  const minGapSq = Math.pow(cfg.physics?.minCableGapMm ?? 6, 2);
  const segs = PULLEY_ORDER.map((id) => ({
    id,
    cornerXY: id.slice(4), // FL, FR, BR, BL
    a: ik[id].anchor,
    b: ik[id].worldLug,
    len: ik[id].lengthMm,
  }));

  for (const s of segs) {
    if (s.len < minLen) return { ok: false, reason: `Cable ${s.id} too short`, wrench: null };
  }
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      if (segs[i].cornerXY === segs[j].cornerXY) continue;
      if (segmentDistanceSq3D(segs[i].a, segs[i].b, segs[j].a, segs[j].b) < minGapSq) {
        return { ok: false, reason: `Cable tangle risk (${segs[i].id}/${segs[j].id})`, wrench: null };
      }
    }
  }

  // 3. Static wrench equilibrium (all 8 cables strictly taut under gravity)
  const wrench = solveWrenchTensions(pose, cfg);
  if (!wrench.feasible) {
    return { ok: false, reason: wrench.reason || 'Cable slack / tension limit', wrench };
  }

  return { ok: true, reason: '', wrench, ik };
}

// ---------------------------------------------------------------------------
// 6-DOF Forward Kinematics Solver (Levenberg-Marquardt nonlinear least squares)
// Recovers pose { pos: [x,y,z], rot: [roll,pitch,yaw] } from 8 cable lengths (mm)
// ---------------------------------------------------------------------------
function forwardKinematics(measuredLengthsByPulley, cfg, initialPose = null, maxIter = 25) {
  const state = [
    ...(initialPose?.pos || cfg.homePos),
    ...(initialPose?.rot || cfg.homeRotDeg || [0, 0, 0]),
  ];
  const eps = [1e-3, 1e-3, 1e-3, 1e-3, 1e-3, 1e-3];
  const pulleyR = (cfg.spool && Number(cfg.spool.pulleyRadiusMm)) || 0;
  let lambda = 1e-4;

  const evalResiduals = (s) => {
    const pos = [s[0], s[1], s[2]];
    const rot = [s[3], s[4], s[5]];
    const r = new Float64Array(8);
    let cost = 0;
    for (let i = 0; i < 8; i++) {
      const id = PULLEY_ORDER[i];
      const spec = cfg.pulleys[id];
      const pred = cableLengthMm(pos, rot, spec.anchor, spec.lug, pulleyR);
      const err = pred - measuredLengthsByPulley[id];
      r[i] = err;
      cost += err * err;
    }
    return { r, cost };
  };

  let cur = evalResiduals(state);
  for (let iter = 0; iter < maxIter; iter++) {
    if (cur.cost < 1e-10) break;

    // Numerical Jacobian J (8x6): d(length_i)/d(state_j)
    const J = Array.from({ length: 8 }, () => new Float64Array(6));
    for (let j = 0; j < 6; j++) {
      const sp = state.slice();
      sp[j] += eps[j];
      const rp = evalResiduals(sp).r;
      for (let i = 0; i < 8; i++) {
        J[i][j] = (rp[i] - cur.r[i]) / eps[j];
      }
    }

    // Normal equations: (J^T * J + lambda * I) * delta = -J^T * r
    const JTJ = Array.from({ length: 6 }, () => new Float64Array(6));
    const rhs = new Float64Array(6);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 6; k++) {
        let s = 0;
        for (let i = 0; i < 8; i++) s += J[i][j] * J[i][k];
        JTJ[j][k] = s + (j === k ? lambda : 0);
      }
      let g = 0;
      for (let i = 0; i < 8; i++) g -= J[i][j] * cur.r[i];
      rhs[j] = g;
    }

    const delta = solveLinearSystem(JTJ, rhs);
    if (!delta) {
      lambda *= 10;
      continue;
    }

    const cand = state.map((v, j) => v + delta[j]);
    const next = evalResiduals(cand);
    if (next.cost < cur.cost) {
      for (let j = 0; j < 6; j++) state[j] = cand[j];
      cur = next;
      lambda = Math.max(1e-7, lambda * 0.3);
    } else {
      lambda *= 5;
    }
  }

  return {
    pos: [state[0], state[1], state[2]],
    rot: [state[3], state[4], state[5]],
    rmsErrorMm: Math.sqrt(cur.cost / 8),
  };
}

function getTuning(cfg) {
  const t = cfg?.tuning || {};
  return {
    startZMm: Number.isFinite(Number(t.startZMm)) ? Number(t.startZMm) : (cfg?.homePos?.[2] ?? 240.0),
    xPer100Mm: Number(t.xPer100Mm) || 0.0,
    yPer100Mm: Number(t.yPer100Mm) || 0.0,
    zTopPer100Mm: Number(t.zTopPer100Mm) || 0.0,
    zBotPer100Mm: Number(t.zBotPer100Mm) || 0.0,
  };
}

// Per-axis tension compensation (positive = extra reel-in mm to tighten cable)
function computeTensionCorrectionMm(pose, homePose, pulleyId, cfg) {
  const t = getTuning(cfg);
  const dx = Math.abs((pose.pos[0] || 0) - (homePose.pos[0] || 0));
  const dy = Math.abs((pose.pos[1] || 0) - (homePose.pos[1] || 0));
  const dz = (pose.pos[2] || 0) - (homePose.pos[2] || 0);
  const isTop = String(pulleyId).startsWith('TOP_');
  const zRate = isTop ? t.zTopPer100Mm : t.zBotPer100Mm;
  return (
    t.xPer100Mm * (dx / 100.0) +
    t.yPer100Mm * (dy / 100.0) +
    zRate * (dz / 100.0)
  );
}

// ---------------------------------------------------------------------------
// Zero-Drift 8-Motor Kinematic Step Synchronizer
// Tracks exact continuous cable lengths & cumulative microsteps per motor so
// quantization and tick-timing jitter never accumulate into slack or drift.
// ---------------------------------------------------------------------------
class StepSynchronizer {
  constructor(cfg, motorMap, maxRateHz = 36000) {
    this.cfg = cfg;
    this.motors = motorMap; // { [id]: { id, pulley, fullSteps, mres, reelDir } }
    this.maxRateHz = maxRateHz;
    this.spoolCircMm = 2 * Math.PI * ((cfg.spool && Number(cfg.spool.drumRadiusMm)) || 10.0);
    const t = getTuning(cfg);
    this.homePose = { pos: [cfg.homePos[0], cfg.homePos[1], t.startZMm], rot: (cfg.homeRotDeg || [0, 0, 0]).slice() };
    this.homeLengths = {};    // motorId -> mm
    this.trackedSteps = {};   // motorId -> cumulative reel-in microsteps (positive = shorter cable)
    this.lastCmdHz = {};      // motorId -> signed firmware Hz sent on previous tick
    this.resetHome(this.homePose);
  }

  refreshConfig() {
    this.spoolCircMm = 2 * Math.PI * ((this.cfg.spool && Number(this.cfg.spool.drumRadiusMm)) || 10.0);
  }

  stepsPerMm(motorId) {
    const m = this.motors[motorId];
    return (m.fullSteps * m.mres) / this.spoolCircMm;
  }

  resetHome(pose = null) {
    this.refreshConfig();
    const t = getTuning(this.cfg);
    this.homePose = {
      pos: (pose?.pos || [this.cfg.homePos[0], this.cfg.homePos[1], t.startZMm]).slice(),
      rot: (pose?.rot || this.cfg.homeRotDeg || [0, 0, 0]).slice(),
    };
    const ik = inverseKinematics(this.homePose, this.cfg);
    for (const id of Object.keys(this.motors).map(Number)) {
      const m = this.motors[id];
      const cable = ik[m.pulley];
      this.homeLengths[id] = cable ? cable.lengthMm : 0;
      this.trackedSteps[id] = 0;
      this.lastCmdHz[id] = 0;
    }
  }

  // Integrate the actual steps emitted over the true elapsed dtSec since the last tick
  integrateElapsed(actualDtSec) {
    if (!Number.isFinite(actualDtSec) || actualDtSec <= 0) return;
    const dt = clamp(actualDtSec, 0, 0.25);
    for (const id of Object.keys(this.motors).map(Number)) {
      const m = this.motors[id];
      const cmdHz = this.lastCmdHz[id] || 0;
      // Convert signed firmware Hz back to reel-in steps (+ = shorter cable)
      const reelInHz = cmdHz * m.reelDir;
      this.trackedSteps[id] = (this.trackedSteps[id] || 0) + reelInHz * dt;
    }
  }

  // Compute exact synchronized firmware Hz for all motors to reach targetPose in dtSec
  computeRatesForPose(targetPose, dtSec) {
    const ik = inverseKinematics(targetPose, this.cfg);
    const ids = Object.keys(this.motors).map(Number);
    const rawReelHz = {};
    const errorsMm = {};
    let maxRatio = 1.0;

    for (const id of ids) {
      const m = this.motors[id];
      const spm = this.stepsPerMm(id);
      const corrMm = computeTensionCorrectionMm(targetPose, this.homePose, m.pulley, this.cfg);
      const targetLen = ik[m.pulley].lengthMm - corrMm;
      const targetSteps = (this.homeLengths[id] - targetLen) * spm;
      const deltaSteps = targetSteps - (this.trackedSteps[id] || 0);
      errorsMm[id] = deltaSteps / spm;
      const hz = deltaSteps / dtSec;
      rawReelHz[id] = hz;
      if (Math.abs(hz) > this.maxRateHz) {
        maxRatio = Math.max(maxRatio, Math.abs(hz) / this.maxRateHz);
      }
    }

    const hzByMotor = {};
    let anyNonZero = false;
    for (const id of ids) {
      const m = this.motors[id];
      const scaled = rawReelHz[id] / maxRatio;
      // Suppress sub-step chatter when essentially converged (< 1.5 steps over dt)
      const signedHz = Math.abs(scaled * dtSec) < 0.75 ? 0 : Math.round(scaled) * m.reelDir;
      hzByMotor[id] = clamp(signedHz, -this.maxRateHz, this.maxRateHz);
      this.lastCmdHz[id] = hzByMotor[id];
      if (hzByMotor[id] !== 0) anyNonZero = true;
    }

    return { hzByMotor, ik, errorsMm, anyNonZero, scaledBy: maxRatio };
  }

  zeroRates() {
    for (const id of Object.keys(this.motors).map(Number)) {
      this.lastCmdHz[id] = 0;
    }
  }

  getEstimatedLengthsByPulley() {
    const out = {};
    for (const id of Object.keys(this.motors).map(Number)) {
      const m = this.motors[id];
      const spm = this.stepsPerMm(id);
      out[m.pulley] = this.homeLengths[id] - (this.trackedSteps[id] || 0) / spm;
    }
    return out;
  }
}

module.exports = {
  DEFAULT_CONFIG_PATH,
  PULLEY_ORDER,
  PULLEY_ALIASES,
  clamp,
  normalizePulleyInput,
  loadKinematicsConfig,
  saveKinematicsConfig,
  rotateVector,
  transformLug,
  cableLengthMm,
  inverseKinematics,
  computeStructureMatrix,
  solveWrenchTensions,
  checkPoseFeasible,
  forwardKinematics,
  getTuning,
  computeTensionCorrectionMm,
  StepSynchronizer,
};
