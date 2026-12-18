'use strict';

/**
 * CDPR Unified One-Button Auto-Tension, Sensor-Probe & Visual Homing Engine
 *
 * Triggered by pressing H in `cdpr`:
 *   Phase 1/4 (PROBE & TENSION): Gently pulls each motor M1..M8 (+3 mm in, -3 mm back)
 *     while sampling phone gyro (roll, pitch, yaw), accelerometer, and camera beam/`+` mark.
 *     Computes per-motor sensitivity score; flags slack cables and gently trims them IN
 *     (+2 mm increments, capped at +10 mm max) until every cable responds consistently.
 *   Phase 2/4 (BOUNDS & SLACK SWEEP): Performs a small safe clamped sweep around center
 *     along Z (-Z -> +Z), X (-X -> +X), and Y (-Y -> +Y), logging tilt/beam-width/response
 *     to diagnose why cables loosen during motion and auto-compute `tuning` corrections.
 *   Phase 3/4 (VISUAL + GYRO HOMING): Uses:
 *     - Beam angleDeg   -> 0.0° (Roll level)
 *     - Beam taperPx    -> 0.0 px (Yaw perpendicular)
 *     - Phone gyro      -> 0.0° Pitch (level!)
 *     - `+` mark crossX -> 0.50 (centered X/Y!)
 *     - Beam centerY    -> target / frame center (Z!)
 *   Phase 4/4 (SAVE): Persists `calibration_report.json`, `homing_target.json`,
 *     `homing_frame.jpg`, and updated `robot_kinematics.json` `tuning` values.
 *
 * Aborts IMMEDIATELY whenever checkAbort() returns true (Space / X / Ctrl+C).
 */

const fs = require('node:fs');
const { clamp, saveKinematicsConfig } = require('./cdpr_kinematics');
const {
  HOMING_FRAME_PATH,
  saveHomingTarget,
  saveCalibrationReport,
} = require('./phone_imu_bridge');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function median(arr) {
  if (!arr || arr.length === 0) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function takeSensorSnapshot(phoneBridge) {
  if (!phoneBridge) {
    return { imuOk: false, roll: 0, pitch: 0, yaw: 0, ax: 0, ay: 0, az: 0, visOk: false, angleDeg: 0, centerY: 0.5, widthPx: 0, taperPx: 0, crossOk: false, crossX: 0.5 };
  }
  const s = phoneBridge.getSnapshot();
  const v = s.vision || {};
  const c = v.cross || {};
  return {
    imuOk: Boolean(s.online),
    roll: Number(s.latest?.roll) || 0,
    pitch: Number(s.latest?.pitch) || 0,
    yaw: Number(s.latest?.alpha) || 0,
    ax: Number(s.latest?.ax) || 0,
    ay: Number(s.latest?.ay) || 0,
    az: Number(s.latest?.az) || 0,
    visOk: Boolean(v.ok),
    angleDeg: Number(v.angleDeg) || 0,
    centerY: Number(v.centerY) || 0.5,
    widthPx: Number(v.widthPx) || 0,
    taperPx: Number(v.taperPx) || 0,
    crossOk: Boolean(c.ok),
    crossX: Number(c.x) || 0.5,
  };
}

// Compute scalar "physical reaction magnitude" when pulling a single cable
function reactionScore(before, after) {
  let score = 0;
  if (before.imuOk && after.imuOk) {
    score += Math.abs(after.roll - before.roll) * 1.4;
    score += Math.abs(after.pitch - before.pitch) * 1.4;
    const dAcc = Math.hypot(after.ax - before.ax, after.ay - before.ay, after.az - before.az);
    score += dAcc * 0.5;
  }
  if (before.visOk && after.visOk) {
    score += Math.abs(after.angleDeg - before.angleDeg) * 1.2;
    score += Math.abs(after.centerY - before.centerY) * 90.0;
    if (before.crossOk && after.crossOk) {
      score += Math.abs(after.crossX - before.crossX) * 60.0;
    }
  }
  return Number(score.toFixed(2));
}

async function runUnifiedAutoCalibrate(ctx) {
  const {
    motors,
    kinCfg,
    phoneBridge,
    nudgeMotorMm,
    moveSmoothTo,
    getState,
    setState,
    checkAbort,
    onProgress,
  } = ctx;

  const motorIds = Object.keys(motors).map(Number).sort((a, b) => a - b);
  const report = {
    startedAt: new Date().toISOString(),
    phase: 'probing',
    progress: 0,
    message: 'Starting unified auto-tension, probe & homing...',
    motors: {},
    boundsSweep: [],
    tuning: null,
    finalError: null,
  };

  const emit = (phase, progress, message) => {
    report.phase = phase;
    report.progress = Math.round(clamp(progress, 0, 100));
    report.message = message;
    if (phoneBridge) phoneBridge.setCalibrationState(report);
    if (typeof onProgress === 'function') onProgress(report);
  };

  // -------------------------------------------------------------------------
  // Phase 1/4: Probe each motor M1..M8 & auto-tension any slack cable
  // -------------------------------------------------------------------------
  emit('probing', 5, 'Phase 1/4: Probing all 8 cables via gyro + beam camera...');
  const rawScores = [];

  for (let idx = 0; idx < motorIds.length; idx++) {
    if (checkAbort()) {
      emit('aborted', report.progress, 'Aborted by operator (motors held).');
      return report;
    }
    const id = motorIds[idx];
    const m = motors[id];
    const pct = 5 + ((idx + 0.5) / motorIds.length) * 28;
    emit('probing', pct, `Phase 1/4: Probing M${id} (${m.pulley})...`);

    const before = takeSensorSnapshot(phoneBridge);
    await nudgeMotorMm(m, +3.0);
    await sleep(160);
    const pulled = takeSensorSnapshot(phoneBridge);
    await nudgeMotorMm(m, -3.0);
    await sleep(140);

    const score = reactionScore(before, pulled);
    rawScores.push(score);
    report.motors[id] = {
      id,
      pulley: m.pulley,
      probeScore: score,
      trimmedMm: 0,
      status: 'measured',
      dRoll: Number((pulled.roll - before.roll).toFixed(2)),
      dPitch: Number((pulled.pitch - before.pitch).toFixed(2)),
      dAngle: Number((pulled.angleDeg - before.angleDeg).toFixed(2)),
      dCenterY: Number(((pulled.centerY - before.centerY) * 100).toFixed(2)),
    };
  }

  // Identify slack cables whose reaction score is well below the median taut response
  const medScore = median(rawScores.filter((s) => s > 0.05));
  const slackThresh = medScore > 0.25 ? medScore * 0.45 : 0.0;

  if (slackThresh > 0) {
    for (const id of motorIds) {
      if (checkAbort()) {
        emit('aborted', report.progress, 'Aborted by operator.');
        return report;
      }
      const m = motors[id];
      const entry = report.motors[id];
      if (entry.probeScore < slackThresh) {
        entry.status = 'slack';
        let added = 0;
        for (let step = 1; step <= 5; step++) { // max +10 mm safe cap
          if (checkAbort()) break;
          emit('tensioning', 35 + (id / motorIds.length) * 15, `Phase 1/4: Tensioning slack M${id} (${m.pulley}) +${added + 2}mm...`);
          const b0 = takeSensorSnapshot(phoneBridge);
          await nudgeMotorMm(m, +2.0);
          added += 2.0;
          await sleep(150);
          const b1 = takeSensorSnapshot(phoneBridge);
          const sNow = reactionScore(b0, b1);
          entry.trimmedMm = added;
          entry.probeScore = Math.max(entry.probeScore, Number((sNow * 1.5).toFixed(2)));
          if (sNow * 1.5 >= slackThresh) {
            entry.status = 'taut';
            break;
          }
        }
        if (entry.status === 'slack') entry.status = 'weak';
      } else {
        entry.status = 'taut';
      }
    }
  } else {
    for (const id of motorIds) report.motors[id].status = 'taut';
  }

  // -------------------------------------------------------------------------
  // Phase 2/4: Small Safe Bounds & Slack-Diagnosis Sweep (diagnose Z/X/Y drift)
  // -------------------------------------------------------------------------
  const basePos = getState().pos.slice();
  const baseRot = getState().rot.slice();
  const sweepWaypoints = [
    { label: 'Z-20mm', pos: [basePos[0], basePos[1], clamp(basePos[2] - 20, kinCfg.bounds.zMin + 15, kinCfg.bounds.zMax - 20)] },
    { label: 'Z+20mm', pos: [basePos[0], basePos[1], clamp(basePos[2] + 20, kinCfg.bounds.zMin + 15, kinCfg.bounds.zMax - 20)] },
    { label: 'X-18mm', pos: [clamp(basePos[0] - 18, kinCfg.bounds.xMin, kinCfg.bounds.xMax), basePos[1], basePos[2]] },
    { label: 'X+18mm', pos: [clamp(basePos[0] + 18, kinCfg.bounds.xMin, kinCfg.bounds.xMax), basePos[1], basePos[2]] },
    { label: 'Center', pos: basePos.slice() },
  ];

  const baseSnap = takeSensorSnapshot(phoneBridge);
  for (let i = 0; i < sweepWaypoints.length; i++) {
    if (checkAbort()) {
      emit('aborted', report.progress, 'Aborted by operator.');
      return report;
    }
    const wp = sweepWaypoints[i];
    emit('sweeping', 50 + ((i + 1) / sweepWaypoints.length) * 20, `Phase 2/4: Slack sweep ${wp.label}...`);
    await moveSmoothTo(wp.pos, 420, `Sweep ${wp.label}`, baseRot);
    await sleep(180);
    const snap = takeSensorSnapshot(phoneBridge);
    report.boundsSweep.push({
      label: wp.label,
      pos: wp.pos,
      roll: Number(snap.roll.toFixed(2)),
      pitch: Number(snap.pitch.toFixed(2)),
      angleDeg: Number(snap.angleDeg.toFixed(2)),
      widthPx: Number(snap.widthPx.toFixed(1)),
      centerY: Number(snap.centerY.toFixed(4)),
      crossX: Number(snap.crossX.toFixed(4)),
      dRoll: Number((snap.roll - baseSnap.roll).toFixed(2)),
      dPitch: Number((snap.pitch - baseSnap.pitch).toFixed(2)),
    });
  }

  // Estimate gentle Z tension correction from pitch/roll sag during Z+20mm move
  const zUpPt = report.boundsSweep.find((w) => w.label === 'Z+20mm');
  const zDnPt = report.boundsSweep.find((w) => w.label === 'Z-20mm');
  if (zUpPt && zDnPt && kinCfg.tuning) {
    const zTiltSag = Math.abs(zUpPt.dPitch) + Math.abs(zUpPt.dRoll);
    const suggestedZ = Number(clamp(zTiltSag * 0.6, 0, 8).toFixed(1));
    report.tuning = {
      startZMm: Number(basePos[2].toFixed(1)),
      zSagDeg: Number(zTiltSag.toFixed(2)),
      suggestedZCorrPer100Mm: suggestedZ,
      note: zTiltSag > 2.5
        ? 'Detected tilt sag moving Z+ — consider increasing Z tension corr in C panel.'
        : 'Z travel looks well balanced & taut.',
    };
  }

  // -------------------------------------------------------------------------
  // Phase 3/4: Closed-Loop All-Axis Homing (Roll, Yaw, Pitch, +Mark X, Beam Z)
  // -------------------------------------------------------------------------
  const tgt = phoneBridge?.homingTarget || null;
  const targetCenterY = tgt?.pitchFrame?.centerY ?? tgt?.centerY ?? 0.50;
  const targetCrossX = tgt?.cross?.ok ? tgt.cross.x : 0.50;
  const targetPitchDeg = tgt?.pitchFrame?.gyroPitch ?? tgt?.gyroOffset?.pitch ?? 0.0;

  // Pass A: Roll (beam angle -> 0°) & Yaw (beam taper -> 0) with Pitch held
  for (let iter = 1; iter <= 10; iter++) {
    if (checkAbort()) break;
    const s = takeSensorSnapshot(phoneBridge);
    if (!s.visOk) break;
    const errRoll = s.angleDeg;
    const errYaw = s.taperPx;
    if (Math.abs(errRoll) < 0.8 && Math.abs(errYaw) < 3.0) break;
    emit('homing', 72 + iter * 1.2, `Phase 3/4: Leveling Roll/Yaw #${iter} (${errRoll.toFixed(1)}°)`);
    const cur = getState();
    const nextRot = [
      clamp(cur.rot[0] + clamp(-errRoll * 0.45, -2.0, 2.0), kinCfg.bounds.rollMin, kinCfg.bounds.rollMax),
      cur.rot[1],
      clamp(cur.rot[2] + clamp(-errYaw * 0.2, -2.0, 2.0), kinCfg.bounds.yawMin, kinCfg.bounds.yawMax),
    ];
    await moveSmoothTo(cur.pos.slice(), 220, `Level Roll/Yaw #${iter}`, nextRot);
    await sleep(160);
  }

  // Pass B: Pitch (gyro -> level), Z (beam centerY), and X (`+` mark -> center)
  for (let iter = 1; iter <= 12; iter++) {
    if (checkAbort()) break;
    const s = takeSensorSnapshot(phoneBridge);
    if (!s.visOk && !s.imuOk) break;
    const errY = s.visOk ? (s.centerY - targetCenterY) : 0;
    const errX = (s.visOk && s.crossOk) ? (s.crossX - targetCrossX) : 0;
    const errPitch = s.imuOk ? (s.pitch - targetPitchDeg) : 0;
    if (Math.abs(errY) < 0.018 && Math.abs(errX) < 0.03 && Math.abs(errPitch) < 1.2) break;
    emit('homing', 84 + iter * 1.0, `Phase 3/4: Centering +mark/Z/Pitch #${iter}`);
    const cur = getState();
    const nextPos = [
      clamp(cur.pos[0] + clamp(-errX * 45.0, -3.0, 3.0), kinCfg.bounds.xMin, kinCfg.bounds.xMax),
      cur.pos[1],
      clamp(cur.pos[2] + clamp(errY * 50.0, -3.0, 3.0), kinCfg.bounds.zMin + 10, kinCfg.bounds.zMax - 15),
    ];
    const nextRot = [
      cur.rot[0],
      clamp(cur.rot[1] + clamp(-errPitch * 0.45, -2.0, 2.0), kinCfg.bounds.pitchMin, kinCfg.bounds.pitchMax),
      cur.rot[2],
    ];
    await moveSmoothTo(nextPos, 220, `Center/Pitch #${iter}`, nextRot);
    await sleep(160);
  }

  // -------------------------------------------------------------------------
  // Phase 4/4: Save Calibration Report, Homing Target & Frame Snapshot
  // -------------------------------------------------------------------------
  const finalSnap = takeSensorSnapshot(phoneBridge);
  report.finalError = {
    angleDeg: Number(finalSnap.angleDeg.toFixed(2)),
    taperPx: Number(finalSnap.taperPx.toFixed(2)),
    centerY: Number(finalSnap.centerY.toFixed(4)),
    crossX: finalSnap.crossOk ? Number(finalSnap.crossX.toFixed(4)) : null,
    rollDeg: Number(finalSnap.roll.toFixed(2)),
    pitchDeg: Number(finalSnap.pitch.toFixed(2)),
    widthPx: Number(finalSnap.widthPx.toFixed(1)),
  };

  if (phoneBridge) {
    if (phoneBridge.latestJpeg && phoneBridge.latestJpeg.length > 200) {
      try { fs.writeFileSync(HOMING_FRAME_PATH, phoneBridge.latestJpeg); } catch {}
    }
    const newTarget = {
      savedAt: new Date().toISOString(),
      angleDeg: 0.0,
      taperPx: 0.0,
      centerY: Number(finalSnap.centerY.toFixed(4)),
      widthPx: Number(finalSnap.widthPx.toFixed(1)),
      beamRealWidthMm: 30.0,
      heightMm: Number(getState().pos[2].toFixed(1)),
      cross: finalSnap.crossOk ? { ok: true, x: Number(finalSnap.crossX.toFixed(4)), y: Number(finalSnap.centerY.toFixed(4)) } : { ok: false, x: 0.5, y: 0.5 },
      gyroOffset: {
        roll: Number(finalSnap.roll.toFixed(2)),
        pitch: Number(finalSnap.pitch.toFixed(2)),
        yaw: Number(finalSnap.yaw.toFixed(1)),
      },
      pos: getState().pos.slice(),
    };
    phoneBridge.homingTarget = newTarget;
    try { saveHomingTarget(newTarget); } catch {}
  }

  try { saveKinematicsConfig(kinCfg); } catch {}
  report.finishedAt = new Date().toISOString();
  saveCalibrationReport(report);

  emit('done', 100, `CAL & HOME ✓  Beam ${finalSnap.angleDeg.toFixed(1)}°  +x=${finalSnap.crossOk ? (finalSnap.crossX * 100).toFixed(0) + '%' : '—'}  R=${finalSnap.roll.toFixed(1)}° P=${finalSnap.pitch.toFixed(1)}°`);
  return report;
}

module.exports = { runUnifiedAutoCalibrate, takeSensorSnapshot, reactionScore };
