'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { MOTOR_LABELS } = require('./motors');

const CONFIG_PATH = path.join(__dirname, 'robot_config.json');
const VALID_RAILS = ['+X', '-Y', '+Y', '-X'];

function railNormal(rail) {
  if (rail === '+X') return { nx: -1, ny: 0 }; // on right inner rail, facing inward (-X)
  if (rail === '-X') return { nx: 1, ny: 0 };  // on left inner rail, facing inward (+X)
  if (rail === '+Y') return { nx: 0, ny: -1 }; // on front inner rail, facing inward (-Y)
  if (rail === '-Y') return { nx: 0, ny: 1 };  // on back inner rail, facing inward (+Y)
  return { nx: 0, ny: 0 };
}

function defaultRobotConfig() {
  const widthMm = 500;
  const depthMm = 500;
  const heightMm = 450;
  const inwardOffsetMm = 0;
  const halfW = widthMm / 2 - inwardOffsetMm;
  const halfD = depthMm / 2 - inwardOffsetMm;

  return {
    frame: { widthMm, depthMm, heightMm, inwardOffsetMm },
    spoolDrumMm: 20.0,
    maxLinearSpeedMmS: 25,
    maxMotorRpm: 30,
    homePosMm: { x: 0, y: 0, z: 220 },
    pulleys: [
      { motor: 1, label: MOTOR_LABELS[0], rail: '+X', x: halfW, y: 0, z: heightMm, windSign: 1 },
      { motor: 2, label: MOTOR_LABELS[1], rail: '-Y', x: 0, y: -halfD, z: heightMm, windSign: 1 },
      { motor: 3, label: MOTOR_LABELS[2], rail: '+Y', x: 0, y: halfD, z: heightMm, windSign: 1 },
      { motor: 4, label: MOTOR_LABELS[3], rail: '-X', x: -halfW, y: 0, z: heightMm, windSign: 1 },
    ],
  };
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function snapPointToCageEdge(wx, wy, frame, preferredRail = null) {
  const halfW = (frame?.widthMm || 500) / 2;
  const halfD = (frame?.depthMm || 500) / 2;
  const clamp = (v, lim) => Math.round(Math.max(-lim, Math.min(lim, v)));
  const cx = clamp(wx, halfW);
  const cy = clamp(wy, halfD);
  const candidates = [
    { rail: '+X', x: Math.round(halfW), y: cy, dist: Math.abs(wx - halfW) },
    { rail: '-X', x: Math.round(-halfW), y: cy, dist: Math.abs(wx + halfW) },
    { rail: '+Y', x: cx, y: Math.round(halfD), dist: Math.abs(wy - halfD) },
    { rail: '-Y', x: cx, y: Math.round(-halfD), dist: Math.abs(wy + halfD) },
  ];
  if (preferredRail && VALID_RAILS.includes(preferredRail)) {
    const exact = candidates.find((c) => c.rail === preferredRail);
    if (exact && exact.dist < 1e-6) return { rail: exact.rail, x: exact.x, y: exact.y };
  }
  candidates.sort((a, b) => a.dist - b.dist);
  return { rail: candidates[0].rail, x: candidates[0].x, y: candidates[0].y };
}

function sanitizeConfig(raw, current = defaultRobotConfig()) {
  const base = current || defaultRobotConfig();
  const frame = {
    widthMm: clampNum(raw?.frame?.widthMm, 100, 5000, base.frame.widthMm),
    depthMm: clampNum(raw?.frame?.depthMm, 100, 5000, base.frame.depthMm),
    heightMm: clampNum(raw?.frame?.heightMm, 100, 5000, base.frame.heightMm),
    inwardOffsetMm: 0,
  };
  const spoolDrumMm = clampNum(raw?.spoolDrumMm, 5, 200, base.spoolDrumMm);
  const maxLinearSpeedMmS = clampNum(raw?.maxLinearSpeedMmS, 1, 300, base.maxLinearSpeedMmS);
  const maxMotorRpm = clampNum(raw?.maxMotorRpm, 1, 150, base.maxMotorRpm);
  const homePosMm = {
    x: clampNum(raw?.homePosMm?.x, -2500, 2500, base.homePosMm.x),
    y: clampNum(raw?.homePosMm?.y, -2500, 2500, base.homePosMm.y),
    z: clampNum(raw?.homePosMm?.z, 0, 5000, base.homePosMm.z),
  };

  const incomingPulleys = Array.isArray(raw?.pulleys) ? raw.pulleys : base.pulleys;
  const pulleys = [0, 1, 2, 3].map((i) => {
    const src = incomingPulleys[i] || base.pulleys[i];
    const fb = base.pulleys[i];
    const rail = VALID_RAILS.includes(src?.rail) ? src.rail : (fb.rail || VALID_RAILS[i]);
    const rawLabel = typeof src?.label === 'string' ? src.label.trim() : '';
    const label = rawLabel ? rawLabel.slice(0, 32) : (fb.label || MOTOR_LABELS[i]);
    const rawX = clampNum(src?.x, -2500, 2500, fb.x);
    const rawY = clampNum(src?.y, -2500, 2500, fb.y);
    const snapped = snapPointToCageEdge(rawX, rawY, frame, rail);
    return {
      motor: i + 1,
      label,
      rail: snapped.rail,
      x: snapped.x,
      y: snapped.y,
      z: clampNum(src?.z, 0, 5000, frame.heightMm),
      windSign: Number(src?.windSign) === -1 ? -1 : 1,
    };
  });

  return {
    frame,
    spoolDrumMm,
    maxLinearSpeedMmS,
    maxMotorRpm,
    homePosMm,
    pulleys,
  };
}

/**
 * Compute cable lengths [L1, L2, L3, L4] in mm from a platform position to each pulley hook.
 */
function computeCableLengths(config, posMm) {
  const pos = posMm || config.homePosMm;
  return config.pulleys.map((p) => {
    const dx = pos.x - p.x;
    const dy = pos.y - p.y;
    const dz = pos.z - (p.z ?? config.frame.heightMm);
    return Math.hypot(dx, dy, dz);
  });
}

/**
 * Estimate 3D phone position (mm) inside the cage from 4 cable lengths via damped Gauss-Newton.
 */
function estimatePoseFromLengths(config, lengthsMm, seedPosMm = null) {
  const halfW = Math.max(40, (config.frame?.widthMm || 500) / 2 - 20);
  const halfD = Math.max(40, (config.frame?.depthMm || 500) / 2 - 20);
  const maxZ = Math.max(40, (config.frame?.heightMm || 450) - 15);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  const seed = seedPosMm || config.homePosMm;
  let x = clamp(Number(seed.x) || 0, -halfW, halfW);
  let y = clamp(Number(seed.y) || 0, -halfD, halfD);
  let z = clamp(Number(seed.z) || 220, 15, maxZ);

  for (let iter = 0; iter < 14; iter++) {
    let gx = 0;
    let gy = 0;
    let gz = 0;
    for (let i = 0; i < 4; i++) {
      const p = config.pulleys[i];
      const targetL = Math.max(10, Number(lengthsMm[i]) || 0);
      const rx = x - p.x;
      const ry = y - p.y;
      const rz = z - (p.z ?? config.frame.heightMm);
      const dist = Math.hypot(rx, ry, rz) || 1;
      const err = dist - targetL;
      gx += (err * rx) / dist;
      gy += (err * ry) / dist;
      gz += (err * rz) / dist;
    }
    x = clamp(x - 0.55 * gx, -halfW, halfW);
    y = clamp(y - 0.55 * gy, -halfD, halfD);
    z = clamp(z - 0.55 * gz, 15, maxZ);
  }

  return {
    x: Number(x.toFixed(1)),
    y: Number(y.toFixed(1)),
    z: Number(z.toFixed(1)),
  };
}

/**
 * Compute per-motor spool RPMs [m1, m2, m3, m4] for a Cartesian velocity direction
 * using the configured upper-rail hook (X, Y, Z) coordinates, while enforcing both
 * maxLinearSpeedMmS and maxMotorRpm proportionally.
 */
function computeCartesianRpms(config, dirVec, speedFraction = 1.0, posOverride = null) {
  const dx = Number(dirVec?.x) || 0;
  const dy = Number(dirVec?.y) || 0;
  const dz = Number(dirVec?.z) || 0;
  const mag = Math.hypot(dx, dy, dz);
  if (mag < 1e-6) return [0, 0, 0, 0];

  const frac = Math.max(0, Math.min(1, Number(speedFraction) || 0));
  const speedMmS = config.maxLinearSpeedMmS * frac;
  const vx = (dx / mag) * speedMmS;
  const vy = (dy / mag) * speedMmS;
  const vz = (dz / mag) * speedMmS;

  const mmPerRev = Math.PI * config.spoolDrumMm;
  const pos = posOverride || config.homePosMm;

  const rawRpms = config.pulleys.map((p) => {
    const rx = pos.x - p.x;
    const ry = pos.y - p.y;
    const rz = pos.z - (p.z ?? config.frame.heightMm);
    const len = Math.hypot(rx, ry, rz);
    if (len < 1e-3) return 0;
    const dL = (rx * vx + ry * vy + rz * vz) / len;
    const rpm = (p.windSign * -dL * 60) / mmPerRev;
    return rpm;
  });

  const peak = Math.max(...rawRpms.map((r) => Math.abs(r)), 0);
  const scale = peak > config.maxMotorRpm && peak > 0 ? config.maxMotorRpm / peak : 1;

  return rawRpms.map((r) => Number((r * scale).toFixed(2)));
}

class RobotConfigStore {
  constructor(filePath = CONFIG_PATH) {
    this.filePath = filePath;
    this.config = this.#load();
  }

  #load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        return sanitizeConfig(parsed, defaultRobotConfig());
      }
    } catch {}
    return defaultRobotConfig();
  }

  get() {
    return this.config;
  }

  update(patch) {
    this.config = sanitizeConfig(patch, this.config);
    try {
      fs.writeFileSync(this.filePath, JSON.stringify(this.config, null, 2));
    } catch {}
    return this.config;
  }
}

module.exports = {
  CONFIG_PATH,
  VALID_RAILS,
  railNormal,
  defaultRobotConfig,
  sanitizeConfig,
  computeCableLengths,
  estimatePoseFromLengths,
  computeCartesianRpms,
  RobotConfigStore,
};
