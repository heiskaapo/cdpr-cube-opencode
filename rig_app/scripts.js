'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');

const { MOTOR_LABELS } = require('./motors');
const { analyzeCameraOrientation, loadOpenRouterConfig } = require('./openrouter');

const PROFILE_PATH = path.join(__dirname, 'calibration_profile.json');

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Script aborted'));
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(t);
      reject(new Error('Script aborted'));
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function stats(values) {
  if (!values.length) return { mean: 0, std: 0, min: 0, max: 0 };
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return {
    mean: Number(mean.toFixed(4)),
    std: Number(Math.sqrt(variance).toFixed(4)),
    min: Number(Math.min(...values).toFixed(4)),
    max: Number(Math.max(...values).toFixed(4)),
  };
}

function wrapDeg180(deg) {
  let d = ((Number(deg) || 0) + 180) % 360;
  if (d < 0) d += 360;
  return d - 180;
}

/**
 * Compute zero-mean cable-winding differential RPMs for pure Z-plane leveling
 * (pitch & roll) and Z-axis yaw alignment (parallel to Y axis) without intended
 * X-Y translation or Z lift, respecting each pulley's windSign.
 */
function computePureTiltRpms(pitchCmd, rollCmd, map, pulleys, gain, maxRpm, yawCmd = 0, yawGain = 0) {
  const signs = [0, 1, 2, 3].map((i) => {
    const pSign = pulleys?.[i]?.windSign;
    if (pSign === -1 || pSign === 1) return pSign;
    const mSign = map?.[i]?.windSign;
    return mSign === -1 ? -1 : 1;
  });

  // Convert motor-RPM sensitivities into cable-winding sensitivities u_i = windSign_i * rpm_i
  const gP = [0, 1, 2, 3].map((i) => (Number(map?.[i]?.dPitch) || 0) * signs[i]);
  const gR = [0, 1, 2, 3].map((i) => (Number(map?.[i]?.dRoll) || 0) * signs[i]);

  // Yaw twist mode around Z-axis from corner pulley quadrants sign(x * y)
  const rawYawMode = [0, 1, 2, 3].map((i) => {
    const px = Number(pulleys?.[i]?.x) || 0;
    const py = Number(pulleys?.[i]?.y) || 0;
    return Math.abs(px * py) > 10 ? Math.sign(px * py) : 0;
  });
  const hasCornerYaw = rawYawMode.some((v) => v !== 0);
  const gY = hasCornerYaw ? rawYawMode : [1, -1, -1, 1];

  // Remove mean in winding space so pitch/roll/yaw modes have zero net Z cable change
  const meanP = gP.reduce((a, b) => a + b, 0) / 4;
  const meanR = gR.reduce((a, b) => a + b, 0) / 4;
  const meanY = gY.reduce((a, b) => a + b, 0) / 4;
  const pMode = gP.map((v) => v - meanP);
  const rMode = gR.map((v) => v - meanR);
  const yMode = gY.map((v) => v - meanY);

  // Normalize mode magnitudes so gain is consistent regardless of probe amplitude
  const normP = Math.max(1e-6, Math.max(...pMode.map((v) => Math.abs(v))));
  const normR = Math.max(1e-6, Math.max(...rMode.map((v) => Math.abs(v))));
  const normY = Math.max(1e-6, Math.max(...yMode.map((v) => Math.abs(v))));

  const u = [0, 1, 2, 3].map(
    (i) =>
      -(pitchCmd * (pMode[i] / normP) + rollCmd * (rMode[i] / normR)) * gain -
      yawCmd * (yMode[i] / normY) * yawGain
  );
  const uMean = u.reduce((a, b) => a + b, 0) / 4;
  const uBalanced = u.map((v) => v - uMean);

  // Map back from winding rate u_i to motor RPM via windSign_i
  const rawRpms = uBalanced.map((val, i) => val * signs[i]);
  const peak = Math.max(...rawRpms.map((v) => Math.abs(v)), 0);
  const scale = peak > maxRpm && peak > 0 ? maxRpm / peak : 1;
  return rawRpms.map((v) => Number((v * scale).toFixed(2)));
}

const BUILTIN_SCRIPTS = [
  {
    id: 'ai_align',
    name: 'AI Level Z & Align X-Y',
    description: 'Uses on-demand camera snapshots for cage heading and recent IMU data for Z-plane leveling. Start in the AI popup to follow the session.',
    params: { analyzeOnly: true },
  },
  {
    id: 'wire_tightness',
    name: 'Wire Tightness & Vision XY Align',
    description: 'Pulses each motor to detect loose wires via IMU, then uses OpenRouter vision AI on the live camera image to orient the phone in the X-Y plane while keeping it leveled in Z.',
    params: {
      rpm: 6,
      pulseMs: 450,
      settleMs: 250,
      minTiltDeg: 0.4,
      minAccelDelta: 0.12,
      visionAlign: true,
    },
  },
  {
    id: 'home_phone',
    name: 'Auto-Level Z-Plane & Align Y-Axis',
    description: 'Levels the phone flat in Z (0° pitch, 0° roll) and aligns its yaw parallel to the Y axis (0° yaw) using balanced differential winding with no intended X-Y or Z translation.',
    params: {
      targetPitchDeg: 0,
      targetRollDeg: 0,
      targetYawDeg: 0,
      alignYaw: true,
      toleranceDeg: 1.5,
      yawToleranceDeg: 3.0,
      settleHoldMs: 400,
      gainRpmPerDeg: 0.65,
      yawGainRpmPerDeg: 0.35,
      maxRpm: 5,
      maxDurationMs: 15000,
      autoFlipOnDiverge: true,
    },
  },
  {
    id: 'imu_baseline',
    name: 'IMU Baseline & Zero',
    description: 'Samples rig-phone orientation & acceleration for 2s, measures noise floor, and sets zero-tilt reference.',
    params: { sampleMs: 2000 },
  },
  {
    id: 'motor_imu_probe',
    name: 'Auto-Map Motors ↔ IMU',
    description: 'Pulses each motor (M1–M4) gently while watching rig-phone IMU response to map motor-to-tilt influence.',
    params: { rpm: 12, pulseMs: 450, settleMs: 400 },
  },
  {
    id: 'auto_level',
    name: 'Auto-Level Trim',
    description: 'Uses live rig-phone pitch & roll + calibration map to gently trim motors toward level.',
    params: { toleranceDeg: 1.5, maxDurationMs: 8000, gainRpmPerDeg: 0.8, maxRpm: 15 },
  },
  {
    id: 'custom_sequence',
    name: 'Custom JSON Script',
    description: 'Runs a custom sequence of motor, wait, IMU-zero, and tilt-gate steps.',
    params: {
      steps: [
        { op: 'zero_imu' },
        { op: 'set_motors', rpms: [10, 10, 10, 10], durationMs: 600 },
        { op: 'wait', ms: 400 },
        { op: 'set_motors', rpms: [-10, -10, -10, -10], durationMs: 600 },
        { op: 'stop' },
      ],
    },
  },
];

class ScriptRunner extends EventEmitter {
  constructor(motors, opts = {}) {
    super();
    this.motors = motors;
    this.configStore = opts.configStore ?? null;
    this.captureFrame = opts.captureFrame ?? (() => { throw new Error('Camera snapshot transport is unavailable.'); });
    this.openRouterConfigPath = opts.openRouterConfigPath;
    this.visionAnalyzer = opts.visionAnalyzer ?? analyzeCameraOrientation;
    this.aiSession = null;
    this.profilePath = opts.profilePath ?? PROFILE_PATH;
    this.imu = null;
    this.imuZero = { alpha: 0, beta: 0, gamma: 0 };
    this.accelZero = { pitch: 0, roll: 0 };
    this.fusedTilt = { pitch: 0, roll: 0, yaw: 0 };
    this.imuHistory = [];
    this.running = false;
    this.activeScriptId = null;
    this.abortController = null;
    this.profile = this.#loadProfile();
  }

  #loadProfile() {
    try {
      if (fs.existsSync(this.profilePath)) {
        return JSON.parse(fs.readFileSync(this.profilePath, 'utf8'));
      }
    } catch {}
    return {
      updatedAt: null,
      imuZero: { alpha: 0, beta: 0, gamma: 0 },
      motorMap: [
        { motor: 1, label: 'oikea', dPitch: 0, dRoll: 1 },
        { motor: 2, label: 'takana', dPitch: -1, dRoll: 0 },
        { motor: 3, label: 'edessä', dPitch: 1, dRoll: 0 },
        { motor: 4, label: 'vasemmalla', dPitch: 0, dRoll: -1 },
      ],
      noise: null,
    };
  }

  #saveProfile() {
    try {
      fs.writeFileSync(this.profilePath, JSON.stringify(this.profile, null, 2));
    } catch {}
  }

  updateImu(sample) {
    const now = Date.now();
    const prevTs = this.imu?.ts || now;
    const dt = Math.max(0.005, Math.min(0.2, ( (Number(sample.ts) || now) - prevTs) / 1000));
    const normalized = {
      ts: Number(sample.ts) || now,
      receivedAt: now,
      alpha: Number(sample.alpha) || 0,
      beta: Number(sample.beta) || 0,
      gamma: Number(sample.gamma) || 0,
      ax: Number(sample.ax) || 0,
      ay: Number(sample.ay) || 0,
      az: Number(sample.az) || 0,
      gx: sample.gyroAvailable === false ? 0 : Number(sample.gx) || 0,
      gy: sample.gyroAvailable === false ? 0 : Number(sample.gy) || 0,
      gz: sample.gyroAvailable === false ? 0 : Number(sample.gz) || 0,
      gyroAvailable: sample.gyroAvailable ?? [sample.gx, sample.gy, sample.gz].every(Number.isFinite),
    };

    const accelMag = Math.hypot(normalized.ax, normalized.ay, normalized.az);
    normalized.accelMag = Number(accelMag.toFixed(3));

    const hasOrient = sample.orientationAvailable !== false && [sample.beta, sample.gamma].every(Number.isFinite) &&
      (sample.orientationAvailable === true || normalized.alpha !== 0 || normalized.beta !== 0 || normalized.gamma !== 0 ||
        this.imu?.sensorSource === 'orientation');
    normalized.orientationAvailable = hasOrient;

    let accelPitch = 0;
    let accelRoll = 0;
    const hasGravity = sample.gravityAvailable !== false && accelMag > 1.0;
    normalized.gravityAvailable = hasGravity;
    if (hasGravity) {
      accelPitch = (Math.atan2(normalized.ay, normalized.az) * 180) / Math.PI;
      accelRoll = (Math.atan2(-normalized.ax, Math.hypot(normalized.ay, normalized.az)) * 180) / Math.PI;
    }

    if (hasOrient) {
      normalized.pitch = Number((normalized.beta - this.imuZero.beta).toFixed(2));
      normalized.roll = Number((normalized.gamma - this.imuZero.gamma).toFixed(2));
      let yaw = (normalized.alpha - this.imuZero.alpha) % 360;
      if (yaw > 180) yaw -= 360;
      if (yaw < -180) yaw += 360;
      normalized.yaw = Number(yaw.toFixed(2));
      normalized.sensorSource = 'orientation';
      this.fusedTilt = { pitch: normalized.pitch, roll: normalized.roll, yaw: normalized.yaw };
    } else if (hasGravity) {
      // Complementary fusion of gyroscope integration + gravity accelerometer tilt
      const gp = this.fusedTilt.pitch + normalized.gx * dt;
      const gr = this.fusedTilt.roll + normalized.gy * dt;
      const yaw = (this.fusedTilt.yaw + normalized.gz * dt) % 360;
      const pTarget = accelPitch - this.accelZero.pitch;
      const rTarget = accelRoll - this.accelZero.roll;
      const hasPrev = this.imu !== null;
      this.fusedTilt.pitch = hasPrev ? 0.85 * gp + 0.15 * pTarget : pTarget;
      this.fusedTilt.roll = hasPrev ? 0.85 * gr + 0.15 * rTarget : rTarget;
      this.fusedTilt.yaw = yaw;
      normalized.pitch = Number(this.fusedTilt.pitch.toFixed(2));
      normalized.roll = Number(this.fusedTilt.roll.toFixed(2));
      normalized.yaw = Number(this.fusedTilt.yaw.toFixed(2));
      normalized.sensorSource = 'accel+gyro';
    } else {
      normalized.pitch = 0;
      normalized.roll = 0;
      normalized.yaw = 0;
      normalized.sensorSource = 'idle';
    }

    this.imu = normalized;
    this.imuHistory.push(normalized);
    if (this.imuHistory.length > 300) this.imuHistory.shift();
    return normalized;
  }

  resetImuStream() {
    this.imu = null;
    this.imuHistory = [];
    this.fusedTilt = { pitch: 0, roll: 0, yaw: 0 };
  }

  zeroImu() {
    if (!this.imu) throw new Error('No rig-phone IMU data received yet.');
    this.imuZero = {
      alpha: this.imu.alpha,
      beta: this.imu.beta,
      gamma: this.imu.gamma,
    };
    const mag = Math.hypot(this.imu.ax, this.imu.ay, this.imu.az);
    if (this.imu.gravityAvailable && mag > 1.0) {
      this.accelZero = {
        pitch: (Math.atan2(this.imu.ay, this.imu.az) * 180) / Math.PI,
        roll: (Math.atan2(-this.imu.ax, Math.hypot(this.imu.ay, this.imu.az)) * 180) / Math.PI,
      };
    }
    this.fusedTilt = { pitch: 0, roll: 0, yaw: 0 };
    this.profile.imuZero = { ...this.imuZero };
    this.profile.updatedAt = new Date().toISOString();
    this.#saveProfile();
    this.updateImu(this.imu);
    this.#log('IMU zero reference updated.');
    return this.imuZero;
  }

  getState() {
    return {
      running: this.running,
      activeScriptId: this.activeScriptId,
      scripts: BUILTIN_SCRIPTS,
      imuZero: this.imuZero,
      profile: this.profile,
      imuFresh: Boolean(this.imu && Date.now() - this.imu.receivedAt < 2500),
    };
  }

  abort() {
    if (this.abortController) {
      this.abortController.abort();
      if (!this.readOnlyRun) this.motors.stopAll();
      this.#log('Script aborted.');
    }
  }

  async run(scriptId, params = {}) {
    if (this.running) throw new Error(`Script "${this.activeScriptId}" is already running.`);
    const def = BUILTIN_SCRIPTS.find((s) => s.id === scriptId);
    if (!def) throw new Error(`Unknown script: ${scriptId}`);

    this.running = true;
    this.activeScriptId = scriptId;
    this.readOnlyRun = scriptId === 'ai_align' && params.analyzeOnly !== false;
    const useVision = scriptId === 'ai_align' || (scriptId === 'wire_tightness' && params.visionAlign !== false);
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    this.emit('state', this.getState());
    this.#log(`Starting script: ${def.name}`);

    try {
      let config;
      if (useVision) {
        config = loadOpenRouterConfig(this.openRouterConfigPath);
        this.aiSession = {
          id: randomUUID(), status: 'running', model: config.model,
          requests: 0, pricedRequests: 0, costUsd: 0, startedAt: Date.now(), events: [],
        };
        this.#aiEvent('Session', this.readOnlyRun ? 'Analysis only: no motor movement.' : 'Alignment with bounded motor corrections.');
        if (!config.apiKey && this.visionAnalyzer === analyzeCameraOrientation) {
          throw new Error('OpenRouter key not configured. Save a key in the AI popup.');
        }
      }
      let result;
      if (scriptId === 'wire_tightness') {
        result = await this.#runWireTightness({ ...def.params, ...params }, signal, config);
      } else if (scriptId === 'ai_align') {
        result = await this.#runVisionAlignment({ analyzeOnly: this.readOnlyRun }, signal, config);
      } else if (scriptId === 'home_phone') {
        result = await this.#runHomePhone({ ...def.params, ...params }, signal);
      } else if (scriptId === 'imu_baseline') {
        result = await this.#runBaseline({ ...def.params, ...params }, signal);
      } else if (scriptId === 'motor_imu_probe') {
        result = await this.#runMotorProbe({ ...def.params, ...params }, signal);
      } else if (scriptId === 'auto_level') {
        result = await this.#runAutoLevel({ ...def.params, ...params }, signal);
      } else if (scriptId === 'custom_sequence') {
        result = await this.#runCustom({ ...def.params, ...params }, signal);
      }
      if (useVision) {
        const outcome = scriptId === 'wire_tightness' ? result.vision : result;
        this.aiSession.status = outcome.aligned ? 'aligned' : 'not aligned';
        this.#aiEvent('Result', outcome.message);
      }
      this.#log(`Completed script: ${def.name}`);
      this.emit('done', { scriptId, ok: true, result });
      return result;
    } catch (err) {
      if (useVision) {
        this.aiSession.status = signal.aborted ? 'cancelled' : 'failed';
        this.#aiEvent('Result', signal.aborted ? 'Session cancelled.' : err.message);
      }
      this.#log(`Script error: ${err.message}`, 'err');
      this.emit('done', { scriptId, ok: false, error: err.message });
      throw err;
    } finally {
      if (!this.readOnlyRun) this.motors.stopAll();
      this.running = false;
      this.activeScriptId = null;
      this.abortController = null;
      this.readOnlyRun = false;
      this.emit('state', this.getState());
    }
  }

  #aiEvent(label, text) {
    this.aiSession.events.push({ label, text, ts: Date.now() });
    this.emit('ai_session', this.aiSession);
  }

  #requireImu() {
    if (!this.imu || Date.now() - this.imu.receivedAt > 2500) {
      throw new Error('Rig-phone IMU stream is not active. Start streaming on the rig phone first.');
    }
  }

  #requireMotors() {
    if (!this.motors.connected) {
      throw new Error('Motors are not connected. Connect the 2 XIAO boards (or Mock mode) first.');
    }
  }

  #log(message, level = 'sys') {
    this.emit('log', { ts: Date.now(), level, message });
  }

  async #collectImuWindow(ms, signal) {
    const start = Date.now();
    const samples = [];
    while (Date.now() - start < ms) {
      this.#requireImu();
      samples.push({ ...this.imu });
      await sleep(40, signal);
    }
    return samples;
  }

  async #runBaseline(params, signal) {
    this.#requireImu();
    const sampleMs = Math.max(500, Math.min(10000, Number(params.sampleMs) || 2000));
    this.#log(`Sampling rig-phone IMU for ${sampleMs} ms (keep rig still)...`);
    const samples = await this.#collectImuWindow(sampleMs, signal);

    const betaStats = stats(samples.map((s) => s.beta));
    const gammaStats = stats(samples.map((s) => s.gamma));
    const alphaStats = stats(samples.map((s) => s.alpha));
    const accelStats = stats(samples.map((s) => s.accelMag));

    this.imuZero = {
      alpha: alphaStats.mean,
      beta: betaStats.mean,
      gamma: gammaStats.mean,
    };
    this.profile.imuZero = { ...this.imuZero };
    this.profile.noise = {
      sampleCount: samples.length,
      betaStd: betaStats.std,
      gammaStd: gammaStats.std,
      accelMagMean: accelStats.mean,
      accelMagStd: accelStats.std,
    };
    this.profile.updatedAt = new Date().toISOString();
    this.#saveProfile();
    this.updateImu(this.imu);

    this.#log(
      `Baseline saved: zero=(β ${betaStats.mean}°, γ ${gammaStats.mean}°), noise std=(${betaStats.std}°, ${gammaStats.std}°), |a|=${accelStats.mean} m/s²`
    );
    return this.profile;
  }

  async #runMotorProbe(params, signal) {
    this.#requireImu();
    this.#requireMotors();
    const rpm = Math.max(3, Math.min(40, Number(params.rpm) || 12));
    const pulseMs = Math.max(150, Math.min(2000, Number(params.pulseMs) || 450));
    const settleMs = Math.max(150, Math.min(2000, Number(params.settleMs) || 400));

    const results = [];
    for (let m = 0; m < 4; m++) {
      const label = MOTOR_LABELS[m] || `M${m + 1}`;
      const before = { pitch: this.imu.pitch, roll: this.imu.roll, accelMag: this.imu.accelMag };
      this.#log(`Probing M${m + 1} (${label}) at +${rpm} RPM for ${pulseMs} ms...`);
      const targets = [0, 0, 0, 0];
      targets[m] = rpm;
      this.motors.setAllTargetsRpm(targets);

      let peakAccel = before.accelMag;
      const t0 = Date.now();
      while (Date.now() - t0 < pulseMs) {
        this.#requireImu();
        peakAccel = Math.max(peakAccel, this.imu.accelMag);
        await sleep(40, signal);
      }
      this.motors.stopAll();
      await sleep(settleMs, signal);
      this.#requireImu();

      const dPitch = Number((this.imu.pitch - before.pitch).toFixed(3));
      const dRoll = Number((this.imu.roll - before.roll).toFixed(3));
      const dAccel = Number((peakAccel - before.accelMag).toFixed(3));
      results.push({ motor: m + 1, label, dPitch, dRoll, peakDeltaAccel: dAccel });
      this.#log(`M${m + 1} (${label}) response: Δpitch=${dPitch}°, Δroll=${dRoll}°, peak Δ|a|=${dAccel}`);
    }

    this.profile.motorMap = results;
    this.profile.updatedAt = new Date().toISOString();
    this.#saveProfile();
    return results;
  }

  #measureAbsoluteTilt(imu = this.imu) {
    const { beta, gamma, yaw, ax, ay, az } = imu;
    const yawDeg = wrapDeg180(yaw);
    // Prefer DeviceOrientation (beta/gamma); fall back to gravity accel vector if orientation is absent.
    if (imu.orientationAvailable) {
      return { pitchDeg: Number(beta.toFixed(2)), rollDeg: Number(gamma.toFixed(2)), yawDeg };
    }
    const mag = Math.hypot(ax, ay, az);
    if (imu.gravityAvailable && mag > 1.0) {
      const pitchDeg = (Math.atan2(ay, az) * 180) / Math.PI;
      const rollDeg = (Math.atan2(-ax, Math.hypot(ay, az)) * 180) / Math.PI;
      return { pitchDeg: Number(pitchDeg.toFixed(2)), rollDeg: Number(rollDeg.toFixed(2)), yawDeg };
    }
    return { pitchDeg: beta, rollDeg: gamma, yawDeg };
  }

  async #runWireTightness(params, signal, config) {
    this.#requireImu();
    this.#requireMotors();
    const rpm = Math.max(2, Math.min(25, Number(params.rpm) || 6));
    const pulseMs = Math.max(150, Math.min(1500, Number(params.pulseMs) || 450));
    const settleMs = Math.max(100, Math.min(1500, Number(params.settleMs) || 250));
    const minTiltDeg = Math.max(0.05, Number(params.minTiltDeg) || 0.4);
    const minAccelDelta = Math.max(0.02, Number(params.minAccelDelta) || 0.12);

    const results = [];
    if (config) this.#aiEvent('Precheck', 'Checking cable response before vision alignment.');
    this.#log(`Starting Wire Tightness Homing (${rpm} RPM, ${pulseMs} ms per wire)...`);

    for (let m = 0; m < 4; m++) {
      const label = this.configStore?.get()?.pulleys?.[m]?.label || MOTOR_LABELS[m] || `M${m + 1}`;
      const before = {
        pitch: this.imu.pitch,
        roll: this.imu.roll,
        yaw: this.imu.yaw,
        accelMag: this.imu.accelMag,
      };
      const targets = [0, 0, 0, 0];
      targets[m] = rpm;
      this.motors.setAllTargetsRpm(targets);

      let peakAccelDelta = 0;
      const t0 = Date.now();
      while (Date.now() - t0 < pulseMs) {
        this.#requireImu();
        peakAccelDelta = Math.max(peakAccelDelta, Math.abs(this.imu.accelMag - before.accelMag));
        await sleep(35, signal);
      }
      this.motors.stopAll();
      await sleep(settleMs, signal);
      this.#requireImu();

      const tiltDelta = Math.hypot(this.imu.pitch - before.pitch, this.imu.roll - before.roll);
      const yawDelta = Math.abs(wrapDeg180(this.imu.yaw - before.yaw));
      const tight = tiltDelta >= minTiltDeg || yawDelta >= minTiltDeg || peakAccelDelta >= minAccelDelta;
      results.push({
        motor: m + 1,
        label,
        tight,
        tiltDelta: Number(tiltDelta.toFixed(2)),
        yawDelta: Number(yawDelta.toFixed(2)),
        peakAccelDelta: Number(peakAccelDelta.toFixed(3)),
      });
      this.#log(
        `M${m + 1} (${label}): ${tight ? 'TIGHT' : 'LOOSE / NO IMU RESPONSE'} (Δtilt=${tiltDelta.toFixed(2)}°, Δ|a|=${peakAccelDelta.toFixed(3)})`,
        tight ? 'sys' : 'err'
      );
    }

    const loose = results.filter((r) => !r.tight).map((r) => `M${r.motor} (${r.label})`);
    this.#log(
      loose.length ? `Loose wires detected: ${loose.join(', ')}` : 'All 4 wires are tight and responsive.',
      loose.length ? 'err' : 'sys'
    );

    let vision = { ran: false, aligned: false, steps: [], message: 'Vision alignment was disabled.' };
    if (config) {
      vision = loose.length
        ? { ...vision, message: `Vision alignment not started: no adequate IMU response from ${loose.join(', ')}. Check the cables before retrying.` }
        : await this.#runVisionAlignment({}, signal, config);
    }

    return { allTight: loose.length === 0, loose, results, vision };
  }

  #requireVisionPose() {
    const sample = this.imu;
    if (!sample || Date.now() - sample.receivedAt > 600 || sample.sensorSource === 'idle') {
      throw new Error('No fresh orientation or gravity data. Start the rig-phone stream and grant motion sensor permission.');
    }
    return this.#measureAbsoluteTilt(sample);
  }

  async #runVisionAlignment({ analyzeOnly }, signal, config) {
    if (!analyzeOnly) this.#requireMotors();
    if (!this.motors.stopped) throw new Error('Stop other motor movement before starting AI alignment.');
    this.#requireVisionPose();
    if (!analyzeOnly) {
      const signs = [0, 1, 2, 3].map((i) => this.configStore?.get()?.pulleys?.[i]?.windSign === -1 ? -1 : 1);
      const mode = (axis) => {
        const values = signs.map((sign, i) => (Number(this.profile.motorMap?.[i]?.[axis]) || 0) * sign);
        const mean = values.reduce((sum, n) => sum + n, 0) / values.length;
        return values.map((n) => n - mean);
      };
      const p = mode('dPitch');
      const r = mode('dRoll');
      const pMag = Math.hypot(...p);
      const rMag = Math.hypot(...r);
      const dot = p.reduce((sum, n, i) => sum + n * r[i], 0);
      if (pMag < 0.15 || rMag < 0.15 || Math.abs(dot) > 0.97 * pMag * rMag) {
        throw new Error('Motor calibration has no independent pitch and roll response. Run Auto-Map Motors ↔ IMU with a supported payload and live motion data before using Align with motors. Analyze only still works.');
      }
    }
    const maxChecks = analyzeOnly ? 1 : 5;
    const pitchRollTolerance = 1.5;
    const yawTolerance = 3;
    const steps = [];
    let priorCorrection = null;
    const done = (aligned, message) => ({ ran: steps.length > 0, aligned, steps, message });
    const tilt = (pose) => Math.max(Math.abs(pose.pitchDeg), Math.abs(pose.rollDeg));
    const poseShift = (a, b) => Math.max(Math.abs(a.pitchDeg - b.pitchDeg), Math.abs(a.rollDeg - b.rollDeg),
      Math.abs(wrapDeg180(a.yawDeg - b.yawDeg)));
    const moving = (sample) => sample.gyroAvailable && Math.hypot(sample.gx, sample.gy, sample.gz) > 6;

    for (let step = 1; step <= maxChecks; step++) {
      this.#aiEvent('Capture', `Check ${step}/${maxChecks}: letting the phone settle, then requesting a fresh camera screenshot and IMU window.`);
      const settleStart = Date.now();
      await sleep(500, signal);
      const beforeFrame = this.#requireVisionPose();
      const { jpeg, receivedAt } = await this.captureFrame(signal);
      signal.throwIfAborted();
      const pose = this.#requireVisionPose();
      const window = this.imuHistory.filter((s) => s.receivedAt >= Math.max(settleStart, receivedAt - 1000) &&
        s.receivedAt <= receivedAt && s.sensorSource !== 'idle');
      if (window.length < 3) throw new Error('Not enough fresh IMU samples. Keep the phone page open and streaming.');
      if (moving(this.imu) || poseShift(beforeFrame, pose) > 2 || window.slice(-3).some((s) => moving(s) || poseShift(pose, this.#measureAbsoluteTilt(s)) > 2)) {
        return done(false, 'The phone was still moving during capture. Let it settle and retry.');
      }
      const samples = window.filter((_, i) => i % Math.ceil(window.length / 24) === 0 || i === window.length - 1).map((s) => {
        const p = this.#measureAbsoluteTilt(s);
        return [s.receivedAt - receivedAt, p.pitchDeg, p.rollDeg, p.yawDeg,
          ...(s.gyroAvailable ? [s.gx, s.gy, s.gz] : [null, null, null]),
          ...(s.gravityAvailable ? [s.ax, s.ay, s.az] : [null, null, null])];
      });
      this.aiSession.requests++;
      this.#aiEvent('Sent to OpenRouter', `JPEG + ${samples.length} IMU samples (${window.at(-1).receivedAt - window[0].receivedAt} ms). ` +
        `Pitch ${pose.pitchDeg}°, roll ${pose.rollDeg}°, relative yaw ${pose.yawDeg}°.` +
        (samples.some((s) => s[4] !== null) ? '' : ' Gyroscope unavailable; using orientation/gravity.'));
      this.#aiEvent('Waiting for model', `${config.model} is assessing cage heading. Motors remain stopped.`);
      const analysis = await this.visionAnalyzer(jpeg, this.imu, { signal, config, pose, samples, onUsage: ({ cost }) => {
        if (Number.isFinite(cost) && cost >= 0) {
          this.aiSession.costUsd += cost;
          this.aiSession.pricedRequests++;
        }
      } });
      signal.throwIfAborted();
      if (!Number.isFinite(analysis.yawAdjustDeg) || Math.abs(analysis.yawAdjustDeg) > 45 ||
          !Number.isFinite(analysis.confidence) || analysis.confidence < 0 || analysis.confidence > 1) {
        throw new Error('Invalid vision estimate; no correction applied.');
      }
      steps.push(analysis);
      this.#aiEvent('Model output', `${analysis.model || config.model}: yaw correction ${analysis.yawAdjustDeg}° ` +
        `(${Math.round(analysis.confidence * 100)}% confidence). ${analysis.reason || ''}`);

      const current = this.#requireVisionPose();
      if (!this.motors.stopped || moving(this.imu) || poseShift(pose, current) > 2) {
        return done(false, 'The phone moved while the model was analyzing. The estimate was discarded.');
      }
      const level = tilt(current) <= pitchRollTolerance;
      const reliableYaw = analysis.confidence >= 0.65;
      const yawAligned = reliableYaw && Math.abs(analysis.yawAdjustDeg) <= yawTolerance;
      if (level && yawAligned) return done(true, 'Z-plane is level and camera heading is aligned to the cage within tolerance.');
      if (analyzeOnly) return done(false, `${level ? 'Z-plane level' : 'Z-plane needs correction'}; ` +
        `${yawAligned ? 'X-Y heading aligned' : reliableYaw ? 'X-Y heading needs correction' : 'X-Y heading uncertain'}. No movement requested.`);
      if (level && !reliableYaw) return done(false, 'Z-plane is level, but cage heading is uncertain. Aim the camera at visible cage rails or a known reference.');
      if (priorCorrection && (tilt(current) > Math.max(tilt(priorCorrection.pose) + 3, 5) ||
          (priorCorrection.yaw !== null && reliableYaw && Math.abs(analysis.yawAdjustDeg) > priorCorrection.yaw + 5))) {
        return done(false, 'Alignment worsened after a correction. Check the motor mapping, cable routing, and camera reference.');
      }
      if (step === maxChecks) break;
      if (tilt(current) > 20) return done(false, 'Phone tilt exceeds the 20° correction limit. Level the mount manually before retrying.');

      // Level first. Only issue a yaw correction once the IMU confirms level.
      // The tilt controller takes an error, so negate the model's desired rotation.
      const yawCorrection = level && reliableYaw ? analysis.yawAdjustDeg : 0;
      this.#requireMotors();
      this.#aiEvent('Correction', level ? 'Applying a short yaw correction, then rechecking.' : 'Applying a short Z-plane correction before checking yaw again.');
      priorCorrection = { pose: current, yaw: level ? Math.abs(yawCorrection) : null };
      const pulseEnd = Date.now() + 350;
      try {
        while (Date.now() < pulseEnd) {
          signal.throwIfAborted();
          this.#requireMotors();
          const live = this.#requireVisionPose();
          if (tilt(live) > 20) throw new Error('Safety stop: phone tilt exceeded 20° during the correction.');
          const yawDelta = wrapDeg180(live.yawDeg - current.yawDeg);
          const remainingYaw = yawCorrection - yawDelta;
          if (!level && tilt(live) <= pitchRollTolerance) break;
          if (level) {
            if (tilt(live) > pitchRollTolerance + 2) break;
            if (yawDelta * Math.sign(yawCorrection) < -2) return done(false, 'IMU yaw moved opposite the expected direction. Check the yaw motor mapping.');
            if (remainingYaw * Math.sign(yawCorrection) <= 1) break;
          }
          const rpms = computePureTiltRpms(
            level || Math.abs(live.pitchDeg) <= pitchRollTolerance / 2 ? 0 : live.pitchDeg,
            level || Math.abs(live.rollDeg) <= pitchRollTolerance / 2 ? 0 : live.rollDeg,
            this.profile.motorMap, this.configStore?.get()?.pulleys, 0.65, Math.min(5, this.motors.maxRpmLimit),
            level ? -remainingYaw : 0, 0.35);
          if (!rpms.some((v) => v !== 0)) return done(false, 'No correction is available with the current motor mapping.');
          this.motors.setAllTargetsRpm(rpms);
          await sleep(Math.min(50, Math.max(0, pulseEnd - Date.now())), signal);
        }
      } finally {
        this.motors.stopAll();
      }
    }
    return done(false, 'Reached the session limit without confirming both Z-plane level and X-Y alignment.');
  }

  async #runHomePhone(params, signal) {
    this.#requireImu();
    this.#requireMotors();

    const targetPitch = Number(params.targetPitchDeg) || 0;
    const targetRoll = Number(params.targetRollDeg) || 0;
    const targetYaw = Number(params.targetYawDeg) || 0;
    const alignYaw = params.alignYaw !== false;
    const toleranceDeg = Math.max(0.3, Math.min(10, Number(params.toleranceDeg) || 1.5));
    const yawToleranceDeg = Math.max(0.5, Math.min(20, Number(params.yawToleranceDeg) || 3.0));
    const settleHoldMs = Math.max(100, Math.min(3000, Number(params.settleHoldMs) || 400));
    const gain = Math.max(0.1, Math.min(5, Number(params.gainRpmPerDeg) || 0.65));
    const yawGain = Math.max(0.05, Math.min(3, Number(params.yawGainRpmPerDeg) || 0.35));
    const scriptMaxRpm = Math.max(1, Math.min(150, Number(params.maxRpm) || 20));
    const maxDurationMs = Math.max(1000, Math.min(60000, Number(params.maxDurationMs) || 15000));
    const autoFlip = params.autoFlipOnDiverge !== false;

    const map = this.profile.motorMap || [
      { motor: 1, label: 'oikea-takana', dPitch: -1, dRoll: 1 },
      { motor: 2, label: 'oikea-edessä', dPitch: 1, dRoll: 1 },
      { motor: 3, label: 'vasen-takana', dPitch: -1, dRoll: -1 },
      { motor: 4, label: 'vasen-edessä', dPitch: 1, dRoll: -1 },
    ];

    let pitchPolarity = 1;
    let rollPolarity = 1;
    let yawPolarity = 1;
    let pitchFlipped = false;
    let rollFlipped = false;
    let yawFlipped = false;

    const initial = this.#measureAbsoluteTilt();
    let bestPitchAbs = Math.abs(initial.pitchDeg - targetPitch);
    let bestRollAbs = Math.abs(initial.rollDeg - targetRoll);
    let bestYawAbs = Math.abs(wrapDeg180(initial.yawDeg - targetYaw));
    let inBandSince = null;

    this.#log(
      `Homing phone (target P=${targetPitch}° R=${targetRoll}° Y=${targetYaw}°, start ${initial.pitchDeg}°/${initial.rollDeg}°/${initial.yawDeg.toFixed(1)}°)...`
    );

    const start = Date.now();
    while (Date.now() - start < maxDurationMs) {
      this.#requireImu();
      const { pitchDeg, rollDeg, yawDeg } = this.#measureAbsoluteTilt();
      const pitchErr = pitchDeg - targetPitch;
      const rollErr = rollDeg - targetRoll;
      const yawErr = alignYaw ? wrapDeg180(yawDeg - targetYaw) : 0;
      const absPitch = Math.abs(pitchErr);
      const absRoll = Math.abs(rollErr);
      const absYaw = Math.abs(yawErr);

      if (absPitch < bestPitchAbs) bestPitchAbs = absPitch;
      if (absRoll < bestRollAbs) bestRollAbs = absRoll;
      if (absYaw < bestYawAbs) bestYawAbs = absYaw;

      // Divergence guard: if an axis tilts/twists significantly worse, flip polarity once or abort.
      if (autoFlip && absPitch > bestPitchAbs + 4.5 && absPitch > toleranceDeg * 2) {
        if (!pitchFlipped) {
          pitchPolarity *= -1;
          pitchFlipped = true;
          bestPitchAbs = absPitch;
          this.#log(`Pitch diverged (${pitchErr.toFixed(1)}°) — auto-inverting pitch trim direction.`);
        } else {
          this.motors.stopAll();
          throw new Error(`Safety stop: pitch kept diverging (${pitchErr.toFixed(1)}°). Check cable/motor mapping.`);
        }
      }
      if (autoFlip && absRoll > bestRollAbs + 4.5 && absRoll > toleranceDeg * 2) {
        if (!rollFlipped) {
          rollPolarity *= -1;
          rollFlipped = true;
          bestRollAbs = absRoll;
          this.#log(`Roll diverged (${rollErr.toFixed(1)}°) — auto-inverting roll trim direction.`);
        } else {
          this.motors.stopAll();
          throw new Error(`Safety stop: roll kept diverging (${rollErr.toFixed(1)}°). Check cable/motor mapping.`);
        }
      }
      if (alignYaw && autoFlip && absYaw > bestYawAbs + 6.0 && absYaw > yawToleranceDeg * 2) {
        if (!yawFlipped) {
          yawPolarity *= -1;
          yawFlipped = true;
          bestYawAbs = absYaw;
          this.#log(`Yaw diverged (${yawErr.toFixed(1)}°) — auto-inverting yaw alignment direction.`);
        } else {
          this.motors.stopAll();
          throw new Error(`Safety stop: yaw kept diverging (${yawErr.toFixed(1)}°). Check cable/motor mapping.`);
        }
      }

      if (absPitch <= toleranceDeg && absRoll <= toleranceDeg && (!alignYaw || absYaw <= yawToleranceDeg)) {
        this.motors.stopAll();
        if (inBandSince === null) inBandSince = Date.now();
        if (Date.now() - inBandSince >= settleHoldMs) {
          this.#log(
            `Phone homed & aligned: pitch=${pitchDeg.toFixed(1)}°, roll=${rollDeg.toFixed(1)}°, yaw=${yawDeg.toFixed(1)}°.`
          );
          return {
            homed: true,
            pitchDeg: Number(pitchDeg.toFixed(2)),
            rollDeg: Number(rollDeg.toFixed(2)),
            yawDeg: Number(yawDeg.toFixed(2)),
            elapsedMs: Date.now() - start,
          };
        }
        await sleep(60, signal);
        continue;
      }

      inBandSince = null;
      const liveCap = Math.min(scriptMaxRpm, this.motors.maxRpmLimit || scriptMaxRpm);
      const pCmd = absPitch <= toleranceDeg * 0.5 ? 0 : pitchErr * pitchPolarity;
      const rCmd = absRoll <= toleranceDeg * 0.5 ? 0 : rollErr * rollPolarity;
      const yCmd = !alignYaw || absYaw <= yawToleranceDeg * 0.5 ? 0 : yawErr * yawPolarity;
      const pulleys = this.configStore?.get()?.pulleys;
      const rpms = computePureTiltRpms(pCmd, rCmd, map, pulleys, gain, liveCap, yCmd, yawGain);

      this.motors.setAllTargetsRpm(rpms);
      await sleep(75, signal);
    }

    this.motors.stopAll();
    const endTilt = this.#measureAbsoluteTilt();
    this.#log(
      `Auto-home timed out after ${maxDurationMs} ms (pitch=${endTilt.pitchDeg.toFixed(1)}°, roll=${endTilt.rollDeg.toFixed(1)}°, yaw=${endTilt.yawDeg.toFixed(1)}°).`,
      'err'
    );
    return {
      homed: false,
      pitchDeg: endTilt.pitchDeg,
      rollDeg: endTilt.rollDeg,
      yawDeg: endTilt.yawDeg,
      elapsedMs: maxDurationMs,
    };
  }

  async #runAutoLevel(params, signal) {
    this.#requireImu();
    this.#requireMotors();
    const toleranceDeg = Math.max(0.3, Math.min(10, Number(params.toleranceDeg) || 1.5));
    const maxDurationMs = Math.max(1000, Math.min(20000, Number(params.maxDurationMs) || 8000));
    const gain = Math.max(0.1, Math.min(5, Number(params.gainRpmPerDeg) || 0.8));
    const maxRpm = Math.max(3, Math.min(40, Number(params.maxRpm) || 15));

    const map = this.profile.motorMap || [
      { motor: 1, label: 'oikea', dPitch: 0, dRoll: 1 },
      { motor: 2, label: 'takana', dPitch: -1, dRoll: 0 },
      { motor: 3, label: 'edessä', dPitch: 1, dRoll: 0 },
      { motor: 4, label: 'vasemmalla', dPitch: 0, dRoll: -1 },
    ];

    const start = Date.now();
    while (Date.now() - start < maxDurationMs) {
      this.#requireImu();
      const { pitch, roll } = this.imu;
      if (Math.abs(pitch) <= toleranceDeg && Math.abs(roll) <= toleranceDeg) {
        this.motors.stopAll();
        this.#log(`Level achieved: pitch=${pitch}°, roll=${roll}° (within ±${toleranceDeg}°).`);
        return { leveled: true, pitch, roll, elapsedMs: Date.now() - start };
      }

      const liveCap = Math.min(maxRpm, this.motors.maxRpmLimit || maxRpm);
      const pulleys = this.configStore?.get()?.pulleys;
      const rpms = computePureTiltRpms(pitch, roll, map, pulleys, gain, liveCap);

      this.motors.setAllTargetsRpm(rpms);
      await sleep(80, signal);
    }

    this.motors.stopAll();
    this.#log(`Auto-level timed out after ${maxDurationMs} ms (pitch=${this.imu.pitch}°, roll=${this.imu.roll}°).`, 'err');
    return { leveled: false, pitch: this.imu.pitch, roll: this.imu.roll, elapsedMs: maxDurationMs };
  }

  async #runCustom(params, signal) {
    const steps = Array.isArray(params.steps) ? params.steps : [];
    if (!steps.length) throw new Error('Custom script has no steps.');

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!step || typeof step !== 'object') continue;
      this.#log(`Step ${i + 1}/${steps.length}: ${step.op}`);

      if (step.op === 'zero_imu') {
        this.zeroImu();
      } else if (step.op === 'set_motors') {
        this.#requireMotors();
        const rpms = Array.isArray(step.rpms) ? step.rpms : [0, 0, 0, 0];
        this.motors.setAllTargetsRpm(rpms);
        if (step.durationMs > 0) {
          await sleep(Number(step.durationMs), signal);
          this.motors.stopAll();
        }
      } else if (step.op === 'wait') {
        await sleep(Math.max(10, Number(step.ms) || 250), signal);
      } else if (step.op === 'wait_for_tilt') {
        this.#requireImu();
        const axis = step.axis === 'roll' ? 'roll' : 'pitch';
        const absMax = Number(step.absMaxDeg) || 2.0;
        const timeoutMs = Math.max(200, Number(step.timeoutMs) || 5000);
        const t0 = Date.now();
        while (Date.now() - t0 < timeoutMs) {
          this.#requireImu();
          if (Math.abs(this.imu[axis]) <= absMax) break;
          await sleep(50, signal);
        }
      } else if (step.op === 'stop') {
        this.motors.stopAll();
      } else {
        throw new Error(`Unsupported step op: ${step.op}`);
      }
    }
    return { stepsExecuted: steps.length };
  }
}

module.exports = {
  BUILTIN_SCRIPTS,
  ScriptRunner,
  computePureTiltRpms,
};
