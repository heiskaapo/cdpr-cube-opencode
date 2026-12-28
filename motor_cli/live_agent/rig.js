'use strict';

// Rig (Gemini Live fork): single direct owner of the 4 XIAO boards / 8 TMC2209 motors.
// Upgraded over live_agent/rig.js with:
//   - True trapezoidal velocity profiles (smooth accel -> steady cruise -> smooth decel)
//     for both 6-DOF pose moves (moveTo) and single/multi-cable reeling (reelMotorsMm).
//   - Drift-compensated control loop using measured actualDt for step-rate computation
//     so Windows 15.6 ms timer quantization never causes velocity surging/pulsing.
//   - Faster, responsive default speeds & cable reel feeds within safe hardware limits.
// Board identity ALWAYS via ../xiao_boards.js (see cdpr-motor-bringup skill).

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  detectXiaoDevices,
  resolveBoardNum,
  motorIdsForBoard,
  motorIdFor,
  missingBoardsMessage,
} = require('../xiao_boards');
const {
  loadKinematicsConfig,
  checkPoseFeasible,
  inverseKinematics,
  forwardKinematics,
  transformLug,
  StepSynchronizer,
  getTuning,
  clamp,
} = require('../cdpr_kinematics');

const BRIDGE_SCRIPT = path.join(__dirname, '..', 'serial-bridge.ps1');
const BOARDS_CONFIG = path.join(__dirname, '..', 'boards.json');

// 20 ms target tick (~31 ms actual on default Windows timer; actual measured dt is
// tracked dynamically so step rates match real elapsed time without surging).
const LOOP_MS = 20;
const MAX_RATE_HZ = 36000;
const DEFAULT_FULL_STEPS = 200;

// Pose motion defaults (trapezoidal accel -> cruise -> decel)
const MOVE_DEFAULT_SPEED_MM_S = 40;
const MOVE_MIN_SPEED_MM_S = 5;
const MOVE_MAX_SPEED_MM_S = 80;
const MOVE_ACCEL_MM_S2 = 140;
const MOVE_ROT_SPEED_DEG_S = 25;

// Cable reel defaults (trapezoidal accel -> steady cruise -> decel; no per-call mm cap)
const REEL_FEED_MM_S = 18;
const REEL_FEED_MIN_MM_S = 2;
const REEL_FEED_MAX_MM_S = 65;
const REEL_ACCEL_MM_S2 = 120;

const DEFAULT_PULLEY_BY_MOTOR = [
  null,
  'TOP_FR', 'BOT_FR',
  'TOP_BR', 'BOT_BR',
  'TOP_BL', 'BOT_BL',
  'TOP_FL', 'BOT_FL',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abortedError = () => Object.assign(new Error('cancelled'), { aborted: true });

// Compute a normalized trapezoidal progress curve s(t) in [0, 1] for distance D > 0,
// max speed vMax > 0, acceleration a > 0.
// Guarantees smooth linear ramp-up -> steady constant-speed cruise -> smooth linear ramp-down.
// If D is too short to reach vMax, gracefully degrades to a triangular ramp-up/ramp-down.
function buildTrapezoidProfile(distance, vMax, accel) {
  const D = Math.max(1e-6, distance);
  const v = Math.max(1e-3, vMax);
  const a = Math.max(1e-3, accel);
  let tRamp = v / a;
  let dRamp = 0.5 * a * tRamp * tRamp;
  let vPeak = v;
  let tCruise = 0;

  if (2 * dRamp >= D) {
    // Triangular profile (no flat cruise because distance is short)
    tRamp = Math.sqrt(D / a);
    vPeak = a * tRamp;
    dRamp = 0.5 * D;
    tCruise = 0;
  } else {
    tCruise = (D - 2 * dRamp) / vPeak;
  }
  const totalSec = 2 * tRamp + tCruise;

  function sampleFrac(tSec) {
    if (tSec <= 0) return 0;
    if (tSec >= totalSec) return 1;
    let dist;
    if (tSec < tRamp) {
      dist = 0.5 * a * tSec * tSec;
    } else if (tSec < tRamp + tCruise) {
      dist = dRamp + vPeak * (tSec - tRamp);
    } else {
      const tRem = totalSec - tSec;
      dist = D - 0.5 * a * tRem * tRem;
    }
    return clamp(dist / D, 0, 1);
  }

  return { totalSec, tRamp, tCruise, vPeak, sampleFrac };
}

function loadBoardConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(BOARDS_CONFIG, 'utf8'));
    if (Array.isArray(cfg?.boards)) return cfg;
  } catch {}
  return { boards: [] };
}

class XiaoClient {
  constructor(port) {
    this.port = port;
    this.proc = null;
    this.buf = '';
    this.open = false;
    this.closed = false;
    this.waiters = [];
    this.onLine = null;
    this.onError = null;
  }

  connect(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.closeNow();
        reject(new Error(`Timed out opening ${this.port}.`));
      }, timeoutMs);

      this.proc = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', BRIDGE_SCRIPT, '-Port', this.port],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      this.proc.stdout.setEncoding('utf8');
      this.proc.stdout.on('data', (chunk) => {
        this.buf += chunk;
        let nl;
        while ((nl = this.buf.indexOf('\n')) >= 0) {
          const raw = this.buf.slice(0, nl).trim();
          this.buf = this.buf.slice(nl + 1);
          if (!raw) continue;
          let evt;
          try { evt = JSON.parse(raw); } catch { continue; }
          if (evt.type === 'open') {
            this.open = true;
            clearTimeout(timer);
            resolve();
          } else if (evt.type === 'rx') {
            for (let i = 0; i < this.waiters.length; i++) {
              const w = this.waiters[i];
              if (w.pred(evt.line)) {
                this.waiters.splice(i, 1);
                clearTimeout(w.timer);
                w.resolve(evt.line);
                break;
              }
            }
            if (this.onLine) this.onLine(evt.line);
          } else if (evt.type === 'error') {
            clearTimeout(timer);
            const err = new Error(`${this.port}: ${evt.message || 'Serial error'}`);
            if (!this.open) reject(err);
            else if (this.onError) this.onError(err);
          } else if (evt.type === 'closed') {
            this.closed = true;
          }
        }
      });
    });
  }

  send(cmd) {
    if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(`${cmd}\n`);
  }

  command(cmd, pred, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for ${cmd}`));
      }, timeoutMs);
      this.waiters.push(entry);
      this.send(cmd);
    });
  }

  waitFor(pred, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for event`));
      }, timeoutMs);
      this.waiters.push(entry);
    });
  }

  cancelWaiters(reason = 'cancelled') {
    while (this.waiters.length) {
      const w = this.waiters.shift();
      clearTimeout(w.timer);
      w.reject(new Error(reason));
    }
  }

  async close() {
    if (this.closed || !this.proc) return;
    this.cancelWaiters('closing');
    try { this.send('__CLOSE__'); this.proc.stdin.end(); } catch {}
    await new Promise((r) => {
      const t = setTimeout(() => { try { this.proc.kill(); } catch {} r(); }, 400);
      this.proc.once('exit', () => { clearTimeout(t); r(); });
    });
  }

  closeNow() {
    if (!this.proc) return;
    this.cancelWaiters('closing');
    try { this.send('__CLOSE_NOW__'); } catch {}
    this.proc.kill();
  }
}

class MockClient {
  constructor(port) {
    this.port = port;
    this.open = true;
    this.closed = false;
  }
  async connect() {}
  send() {}
  async command() { return 'OK'; }
  cancelWaiters() {}
  async close() { this.closed = true; }
  closeNow() { this.closed = true; }
}

class Rig {
  constructor(opts = {}) {
    this.sim = opts.sim !== false;
    this.kinCfg = loadKinematicsConfig();
    this.boardConfig = loadBoardConfig();
    const t = getTuning(this.kinCfg);
    this.homePos = [this.kinCfg.homePos[0], this.kinCfg.homePos[1], t.startZMm];
    this.homeRot = (this.kinCfg.homeRotDeg || [0, 0, 0]).slice();
    this.pose = { pos: this.homePos.slice(), rot: this.homeRot.slice() };
    this.homed = false;
    this.connected = false;
    this.boards = [];
    this.motors = {};
    this.sync = null;
    this.abortFlag = false;
    this.trimmedMm = {};
    // Monotonic per-pulley cable odometer (mm reeled IN +, paid OUT -); never reset by sync/home
    this.odometerMm = {};
    this.grossTravelMm = {};
    this.calibratedTwin = { active: false, rmsErrorMm: null, calibratedAt: null };
    // Live per-motor pause flags & live adjustable feed speed for interactive localization pulls
    this.livePausedMotors = {};
    this.liveFeedMmS = 20;
    // Live multi-key manual drive state (Arrows+Space/Ctrl IK XYZ + 1..8 / Shift+1..8 individual motors)
    this.manualDirs = {};       // motorId -> -1 | 0 | 1
    this.manualSpeeds = {};     // motorId -> current signed mm/s
    this.manualXyzDir = [0, 0, 0];
    this.manualXyzVel = [0, 0, 0];
    this._ikHoldAnchor = null;
    this.manualLastAt = 0;
    this.manualLoopRunning = false;
    // Exponentially smoothed measured tick interval (seconds) so command lookahead
    // matches actual OS timer period on Windows instead of overshooting/surging.
    this.estTickSec = 0.032;
  }

  _poseWithinPhysicalFrame(pos, rot) {
    const cfg = this.kinCfg;
    const hx = (cfg.endEffector && cfg.endEffector.halfXMm) || 46;
    const hy = (cfg.endEffector && cfg.endEffector.halfYMm) || 95;
    const hz = (cfg.endEffector && cfg.endEffector.halfZMm) || 8;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const wc = transformLug(pos, rot, [sx * hx, sy * hy, sz * hz]);
          if (Math.abs(wc[0]) > 116 || Math.abs(wc[1]) > 163 || wc[2] < 2 || wc[2] > 269) return false;
        }
      }
    }
    const ik = inverseKinematics({ pos, rot }, cfg);
    for (const c of Object.values(ik)) {
      if (c.lengthMm < 6) return false;
    }
    return true;
  }

  setManualDirs(dirByMotorId, feedMmS = null, xyzDir = null, startPose = null) {
    if (!this.connected || !this.sync) return { active: false };
    if (feedMmS != null && Number.isFinite(Number(feedMmS)) && Number(feedMmS) > 0) {
      this.liveFeedMmS = clamp(Number(feedMmS), REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
    }
    const next = {};
    let anyMotor = false;
    for (const id of Object.keys(this.motors).map(Number)) {
      const raw = Number(dirByMotorId && dirByMotorId[id]) || 0;
      const d = raw > 0 ? 1 : (raw < 0 ? -1 : 0);
      next[id] = d;
      if (d !== 0) anyMotor = true;
    }
    let dx = 0, dy = 0, dz = 0;
    if (Array.isArray(xyzDir) && xyzDir.length === 3) {
      dx = clamp(Number(xyzDir[0]) || 0, -1, 1);
      dy = clamp(Number(xyzDir[1]) || 0, -1, 1);
      dz = clamp(Number(xyzDir[2]) || 0, -1, 1);
      const mag = Math.hypot(dx, dy, dz);
      if (mag > 1) { dx /= mag; dy /= mag; dz /= mag; }
    }
    const anyXyz = Math.hypot(dx, dy, dz) > 0.01;
    // Sync initial IK anchor pose from robust consensus pose when starting a new XYZ press
    if (anyXyz && !this._ikHoldAnchor && startPose && Array.isArray(startPose.pos) && Array.isArray(startPose.rot)) {
      this.pose = { pos: startPose.pos.map(Number), rot: startPose.rot.map(Number) };
    }
    if (anyMotor) this._ikHoldAnchor = null;
    this.manualDirs = next;
    this.manualXyzDir = [dx, dy, dz];
    this.manualLastAt = Date.now();
    const anyActive = anyMotor || anyXyz;
    if (anyActive) {
      this.abortFlag = false;
      if (!this.manualLoopRunning) this._runManualLoop();
    }
    return { active: anyActive, feedMmS: this.liveFeedMmS, dirs: next, xyzDir: [dx, dy, dz] };
  }

  async _runManualLoop() {
    if (this.manualLoopRunning || !this.connected || !this.sync) return;
    this.manualLoopRunning = true;
    let prevNs = process.hrtime.bigint();
    try {
      while (true) {
        const nowNs = process.hrtime.bigint();
        const actualDt = Math.max(0.001, Number(nowNs - prevNs) / 1e9);
        if (actualDt >= 0.01 && actualDt <= 0.12) {
          this.estTickSec = this.estTickSec * 0.7 + actualDt * 0.3;
        }
        this._integrateOdometer(actualDt);
        prevNs = nowNs;

        const timedOut = (Date.now() - this.manualLastAt) > 480;
        const feed = clamp(this.liveFeedMmS || 18, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
        const accel = 180;
        const dtStep = Math.min(actualDt, 0.08);
        const maxDv = accel * dtStep;
        const lookaheadDt = clamp(this.estTickSec, 0.02, 0.06);
        const ids = Object.keys(this.motors).map(Number);

        // 1. Update smooth XYZ velocity vector for continuous nonlinear IK motion
        const wantXyz = (this.abortFlag || timedOut) ? [0, 0, 0] : this.manualXyzDir;
        let xyzMoving = false;
        for (let a = 0; a < 3; a++) {
          const tgt = wantXyz[a] * feed;
          let cur = this.manualXyzVel[a] || 0;
          if (cur < tgt) cur = Math.min(tgt, cur + maxDv);
          else if (cur > tgt) cur = Math.max(tgt, cur - maxDv * 1.8);
          if (Math.abs(cur) < 0.15 && tgt === 0) cur = 0;
          this.manualXyzVel[a] = cur;
          if (cur !== 0 || tgt !== 0) xyzMoving = true;
        }

        const hzByMotor = {};
        let anyActive = false;

        if (xyzMoving) {
          if (!this._ikHoldAnchor) {
            const p0 = this.pose.pos.slice();
            const r0 = this.pose.rot.slice();
            const stepsStart = {};
            for (const id of ids) stepsStart[id] = this.sync.trackedSteps[id] || 0;
            this._ikHoldAnchor = {
              pos: p0,
              rot: r0,
              ikStart: inverseKinematics({ pos: p0, rot: r0 }, this.kinCfg),
              stepsStart,
            };
          }
          // Advance freely along commanded XYZ axes (no artificial frame/cable limits)
          const curP = this._ikHoldAnchor.pos.slice();
          const rot = this._ikHoldAnchor.rot;
          for (let a = 0; a < 3; a++) {
            curP[a] += this.manualXyzVel[a] * dtStep;
          }
          this._ikHoldAnchor.pos = curP;
          this.pose.pos = curP.slice();

          const ikNow = inverseKinematics({ pos: curP, rot }, this.kinCfg);
          let maxRatio = 1.0;
          const rawIkHz = {};
          for (const id of ids) {
            const m = this.motors[id];
            const spm = this.sync.stepsPerMm(id);
            const desiredReelInMm = this._ikHoldAnchor.ikStart[m.pulley].lengthMm - ikNow[m.pulley].lengthMm;
            const targetSteps = this._ikHoldAnchor.stepsStart[id] + desiredReelInMm * spm;
            const deltaSteps = targetSteps - (this.sync.trackedSteps[id] || 0);
            const hz = deltaSteps / lookaheadDt;
            rawIkHz[id] = hz;
            if (Math.abs(hz) > MAX_RATE_HZ) maxRatio = Math.max(maxRatio, Math.abs(hz) / MAX_RATE_HZ);
          }
          for (const id of ids) {
            const m = this.motors[id];
            const scaled = rawIkHz[id] / maxRatio;
            const hz = Math.abs(scaled * lookaheadDt) < 0.75
              ? 0
              : clamp(Math.round(scaled) * m.reelDir, -MAX_RATE_HZ, MAX_RATE_HZ);
            hzByMotor[id] = hz;
            this.sync.lastCmdHz[id] = hz;
            if (hz !== 0) anyActive = true;
          }
          anyActive = true;
        } else {
          this._ikHoldAnchor = null;
        }

        // 2. Individual motor key overrides (1..8 IN, Shift+1..8 OUT)
        for (const id of ids) {
          const m = this.motors[id];
          const dir = (this.abortFlag || timedOut) ? 0 : (this.manualDirs[id] || 0);
          const targetSpd = dir * feed;
          let cur = this.manualSpeeds[id] || 0;
          if (cur < targetSpd) cur = Math.min(targetSpd, cur + maxDv);
          else if (cur > targetSpd) cur = Math.max(targetSpd, cur - maxDv * 1.6);
          if (Math.abs(cur) < 0.1 && targetSpd === 0) cur = 0;
          this.manualSpeeds[id] = cur;

          if (cur !== 0 || dir !== 0) {
            const spm = this.sync.stepsPerMm(id);
            const hz = cur !== 0
              ? clamp(Math.round(cur * spm) * m.reelDir, -MAX_RATE_HZ, MAX_RATE_HZ)
              : 0;
            hzByMotor[id] = hz;
            this.sync.lastCmdHz[id] = hz;
            anyActive = true;
          } else if (!xyzMoving) {
            hzByMotor[id] = 0;
            this.sync.lastCmdHz[id] = 0;
          }
        }

        this.sendBoardSpeeds(hzByMotor);
        if (!anyActive) break;
        await sleep(LOOP_MS);
      }
    } finally {
      this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - prevNs) / 1e9));
      this.manualSpeeds = {};
      this.manualDirs = {};
      this.manualXyzDir = [0, 0, 0];
      this.manualXyzVel = [0, 0, 0];
      this._ikHoldAnchor = null;
      this.sync.zeroRates();
      this.sendBoardSpeeds({});
      this.manualLoopRunning = false;
      if (this.calibratedTwin && this.calibratedTwin.active) {
        try {
          const curLengths = this.sync.getEstimatedLengthsByPulley();
          const fk = forwardKinematics(curLengths, this.kinCfg, this.pose, 25);
          if (fk && Number.isFinite(fk.rmsErrorMm)) {
            this.pose = { pos: fk.pos.slice(), rot: fk.rot.slice() };
            this.calibratedTwin.rmsErrorMm = Number(fk.rmsErrorMm.toFixed(2));
          }
        } catch {}
      }
    }
  }

  setLiveMotorPause(pauseMap) {
    for (const [idStr, paused] of Object.entries(pauseMap || {})) {
      const id = Number(idStr);
      if (Number.isInteger(id)) this.livePausedMotors[id] = Boolean(paused);
    }
    return { pausedByMotor: { ...this.livePausedMotors } };
  }

  setLiveFeedMmS(feedMmS) {
    const v = Number(feedMmS);
    if (Number.isFinite(v) && v > 0) {
      this.liveFeedMmS = clamp(v, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
    }
    return { feedMmS: this.liveFeedMmS };
  }

  _integrateOdometer(actualDtSec) {
    if (!this.sync || !Number.isFinite(actualDtSec) || actualDtSec <= 0) return;
    const dt = clamp(actualDtSec, 0, 0.25);
    for (const id of Object.keys(this.motors).map(Number)) {
      const m = this.motors[id];
      const cmdHz = this.sync.lastCmdHz[id] || 0;
      if (!cmdHz) continue;
      const spm = this.sync.stepsPerMm(id);
      const dMm = (cmdHz * m.reelDir * dt) / spm;
      this.odometerMm[m.pulley] = (this.odometerMm[m.pulley] || 0) + dMm;
      this.grossTravelMm[m.pulley] = (this.grossTravelMm[m.pulley] || 0) + Math.abs(dMm);
    }
    this.sync.integrateElapsed(dt);
  }

  async connect() {
    let devices;
    if (this.sim) {
      const src = this.boardConfig.boards.length
        ? this.boardConfig.boards
        : [1, 2, 3, 4].map((b) => ({ board: b, fallbackPort: `SIM${b}`, motors: [] }));
      devices = src.map((b) => ({
        port: `SIM${b.board}`, serial: b.serial || '', boardNum: Number(b.board), cfgEntry: b,
      }));
    } else {
      devices = detectXiaoDevices(this.boardConfig.boards);
      if (devices.length < 4) {
        throw new Error(
          `Refusing live connect with ${devices.length}/4 boards. ${missingBoardsMessage(devices, this.boardConfig.boards) || ''} ` +
          'Fix USB first (see .agents/skills/cdpr-motor-bringup/SKILL.md).'
        );
      }
    }

    this.boards = devices.map((d, bi) => {
      const boardNum = resolveBoardNum(d, bi, devices);
      return {
        index: boardNum,
        port: d.port,
        serial: d.serial || '',
        cfgEntry: d.cfgEntry || null,
        client: this.sim ? new MockClient(d.port) : new XiaoClient(d.port),
        motorIds: motorIdsForBoard(boardNum),
      };
    });

    const applyTmcTelemetry = (m, d) => {
      if (!m || !d) return;
      if (typeof d.connected === 'boolean') m.online = d.connected;
      if (d.connected) {
        if (d.mres && !m.fixedMres) m.mres = d.mres;
        if (d.irun != null) m.irun = d.irun;
        if (d.ihold != null) m.ihold = d.ihold;
        if (typeof d.intpol === 'boolean') m.intpol = d.intpol;
        if (d.version != null) m.version = d.version;
        if (typeof d.otpw === 'boolean') m.otpw = d.otpw;
        if (typeof d.ot === 'boolean') m.ot = d.ot;
        if (typeof d.s2ga === 'boolean') m.s2ga = d.s2ga;
        if (typeof d.s2gb === 'boolean') m.s2gb = d.s2gb;
        if (typeof d.ola === 'boolean') m.ola = d.ola;
        if (typeof d.olb === 'boolean') m.olb = d.olb;
        if (typeof d.sg_result === 'number' && Number.isFinite(d.sg_result)) {
          const v = clamp(Math.round(d.sg_result), 0, 510);
          // TMC2209 SG_RESULT is ONLY valid while actively stepping (back-EMF present).
          // At standstill (standstill=true or TSTEP>=100000), SG_RESULT drops to bogus noise (0..50).
          const isStandstill = Boolean(d.standstill) || (typeof d.tstep === 'number' && d.tstep >= 100000);
          if (!isStandstill && v > 0) {
            m.sgResult = v;
            if (m.sgMin === null || v < m.sgMin) m.sgMin = v;
            if (m.sgMax === null || v > m.sgMax) m.sgMax = v;
            m.sgUpdatedAt = Date.now();
          }
        }
        if (typeof d.tstep === 'number') m.tstep = d.tstep;
        if (typeof d.cs_actual === 'number') m.csActual = d.cs_actual;
        if (typeof d.stealth === 'boolean') m.stealth = d.stealth;
        if (typeof d.standstill === 'boolean') m.standstill = d.standstill;
        if (typeof d.spread === 'boolean') m.spread = d.spread;
        if (typeof d.ms1 === 'number') m.ms1 = d.ms1;
        if (typeof d.ms2 === 'number') m.ms2 = d.ms2;
        if (typeof d.enn === 'number') m.enn = d.enn;
        if (typeof d.running === 'boolean') m.running = d.running;
        if (typeof d.rate === 'number') m.fwRate = d.rate;
      } else if (d.connected === false) {
        m.mres = m.fixedMres || (d.motor === 2 ? 32 : 8);
      }
      if (typeof d.hold === 'boolean') m.held = d.hold;
    };

    for (const b of this.boards) {
      b.client.onLine = (line) => {
        try {
          if (line.startsWith('TMC_SCAN ')) {
            const list = JSON.parse(line.slice(9));
            for (const d of list) {
              if (d.motor === 1 || d.motor === 2) {
                applyTmcTelemetry(this.motors[motorIdFor(b.index, d.motor)], d);
              }
            }
          } else if (line.startsWith('TMC_OK ')) {
            const d = JSON.parse(line.slice(7));
            if (d.motor === 1 || d.motor === 2) {
              applyTmcTelemetry(this.motors[motorIdFor(b.index, d.motor)], d);
            }
          } else if (line.startsWith('TMC_READ ')) {
            const d = JSON.parse(line.slice(9));
            if (d.motor === 1 || d.motor === 2) {
              applyTmcTelemetry(this.motors[motorIdFor(b.index, d.motor)], d);
            }
          } else if (line.startsWith('SG ')) {
            const parts = line.trim().split(/\s+/);
            const chNum = Number(parts[1]);
            const sgVal = Number(parts[2]);
            if ((chNum === 1 || chNum === 2) && Number.isFinite(sgVal)) {
              const m = this.motors[motorIdFor(b.index, chNum)];
              if (m) applyTmcTelemetry(m, { connected: true, sg_result: sgVal });
            }
          }
        } catch {}
      };
    }

    for (const b of this.boards) {
      for (const ch of [1, 2]) {
        const id = motorIdFor(b.index, ch);
        const mCfg = Array.isArray(b.cfgEntry?.motors)
          ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch) : null;
        const fixedMres = mCfg && mCfg.fixedMres ? Number(mCfg.fixedMres) : null;
        const pulley = (mCfg && mCfg.corner && this.kinCfg.pulleys[mCfg.corner])
          ? mCfg.corner : DEFAULT_PULLEY_BY_MOTOR[id];
        this.motors[id] = {
          id,
          board: b,
          ch,
          cfg: mCfg,
          pulley,
          online: this.sim ? (mCfg ? mCfg.sgThresh !== null : true) : false,
          mres: fixedMres || 8,
          fixedMres,
          fullSteps: (mCfg && Number(mCfg.fullSteps)) || DEFAULT_FULL_STEPS,
          reelDir: (mCfg && Number(mCfg.reelDir) === -1) ? -1 : 1,
          held: this.sim,
          lastHz: 0,
          irun: null,
          sgResult: null,
          sgMin: null,
          sgMax: null,
          tstep: null,
          csActual: null,
          stealth: null,
          standstill: null,
          sgUpdatedAt: null,
        };
      }
    }

    if (!this.sim) {
      let openOrder = this.boards.slice().sort((a, b) => Number(/&/.test(b.serial)) - Number(/&/.test(a.serial)));
      for (let round = 1; round <= 3; round++) {
        let failed = null;
        let lastErr = '';
        for (const b of openOrder) {
          try { await b.client.connect(12000); await sleep(250); } catch (e) { failed = b; lastErr = e.message; break; }
        }
        if (!failed) break;
        for (const b of this.boards) {
          const handler = b.client.onLine;
          await b.client.close();
          b.client = new XiaoClient(b.port);
          b.client.onLine = handler;
          b.boardRef = b.client;
        }
        for (const m of Object.values(this.motors)) m.board.client = this.boards.find((x) => x.index === m.board.index).client;
        if (round === 3) throw new Error(`Cannot open ${failed.port} (${lastErr}). Check USB (cdpr-motor-bringup skill).`);
        openOrder = [failed, ...openOrder.filter((x) => x !== failed)];
        await sleep(800);
      }

      for (const b of this.boards) {
        await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 4000);
        const scan = await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 7000);
        if (b.client.onLine) b.client.onLine(scan);
        for (const id of b.motorIds) {
          const m = this.motors[id];
          if (m.online) {
            // Enforce identical TMC2209 driver settings across ALL 8 motors (StealthChop2, 1/8, intpol=1, IRUN=16, IHOLD=16)
            try { await b.client.command(`TMC_MODE ${m.ch} stealth`, (l) => l.startsWith('TMC_OK '), 2500); } catch {}
            try { await b.client.command(`TMC_MRES ${m.ch} 8`, (l) => l.startsWith('TMC_OK '), 2500); } catch {}
            try { await b.client.command(`TMC_INTPOL ${m.ch} 1`, (l) => l.startsWith('TMC_OK '), 2500); } catch {}
            try { await b.client.command(`TMC_CURRENT ${m.ch} 16 16 20`, (l) => l.startsWith('TMC_OK '), 2500); } catch {}
          }
          try { await b.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 2500); m.held = true; } catch {}
        }
        const postScan = await b.client.command('TMC_SCAN', (l) => l.startsWith('TMC_SCAN '), 4000).catch(() => null);
        if (postScan && b.client.onLine) b.client.onLine(postScan);
        await sleep(100);
      }
    }

    this.sync = new StepSynchronizer(this.kinCfg, this.motors, MAX_RATE_HZ);
    this.sync.resetHome({ pos: this.pose.pos.slice(), rot: this.pose.rot.slice() });
    for (const m of Object.values(this.motors)) {
      if (this.odometerMm[m.pulley] == null) this.odometerMm[m.pulley] = 0;
    }
    this.connected = true;
    return this;
  }

  sendBoardSpeeds(hzByMotor) {
    for (const b of this.boards) {
      const [id1, id2] = b.motorIds;
      const h1 = hzByMotor[id1] || 0;
      const h2 = hzByMotor[id2] || 0;
      if (this.motors[id1]) this.motors[id1].lastHz = h1;
      if (this.motors[id2]) this.motors[id2].lastHz = h2;
      if (!this.sim) b.client.send(`SET ${h1} ${h2}`);
    }
  }

  stopMotion() {
    this.abortFlag = true;
    this.manualDirs = {};
    this.manualSpeeds = {};
    if (this.sync) this.sync.zeroRates();
    this.sendBoardSpeeds({});
  }

  // Smooth continuous trapezoidal pose motion: ramp-up -> steady cruise -> ramp-down.
  // Evaluates the analytical profile at real wall-clock elapsed time (t + lookaheadDt)
  // so OS timer jitter never causes velocity oscillation or pulsing.
  async moveTo(targetPos, targetRot, { speedMmS = MOVE_DEFAULT_SPEED_MM_S, signal = null } = {}) {
    if (!this.connected) throw new Error('Rig not connected');
    const rotGoal = (targetRot || this.pose.rot).slice();

    this.abortFlag = false;
    const p0 = this.pose.pos.slice();
    const r0 = this.pose.rot.slice();
    const dist = Math.hypot(targetPos[0] - p0[0], targetPos[1] - p0[1], targetPos[2] - p0[2]);
    const rotDist = Math.hypot(rotGoal[0] - r0[0], rotGoal[1] - r0[1], rotGoal[2] - r0[2]);
    const speed = clamp(Number(speedMmS) || MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S);

    // Equivalent path metric combining translation (mm) and rotation (scaled by speed / rotSpeed).
    const rotEquivMm = rotDist * (speed / MOVE_ROT_SPEED_DEG_S);
    const effDist = Math.max(dist, rotEquivMm);
    if (effDist < 0.05) {
      this.pose = { pos: targetPos.slice(), rot: rotGoal.slice() };
      return { pos: this.pose.pos.slice(), rot: this.pose.rot.slice(), durationMs: 0, profile: 'noop' };
    }

    const profile = buildTrapezoidProfile(effDist, speed, MOVE_ACCEL_MM_S2);
    const t0Ns = process.hrtime.bigint();
    let prevNs = t0Ns;
    let aborted = false;

    try {
      while (true) {
        if (this.abortFlag || (signal && signal.aborted)) { aborted = true; break; }
        const nowNs = process.hrtime.bigint();
        const actualDt = Math.max(0.001, Number(nowNs - prevNs) / 1e9);
        if (prevNs !== t0Ns && actualDt >= 0.01 && actualDt <= 0.12) {
          this.estTickSec = this.estTickSec * 0.7 + actualDt * 0.3;
        }
        this._integrateOdometer(actualDt);
        prevNs = nowNs;

        const elapsedSec = Number(nowNs - t0Ns) / 1e9;
        const lookaheadDt = clamp(this.estTickSec, 0.018, 0.065);
        const tNext = Math.min(profile.totalSec, elapsedSec + lookaheadDt);
        const dtTarget = Math.max(0.012, tNext - elapsedSec);

        const u = profile.sampleFrac(tNext);
        const nextPos = [0, 1, 2].map((i) => p0[i] + (targetPos[i] - p0[i]) * u);
        const nextRot = [0, 1, 2].map((i) => r0[i] + (rotGoal[i] - r0[i]) * u);
        this.pose = { pos: nextPos, rot: nextRot };

        const res = this.sync.computeRatesForPose({ pos: nextPos, rot: nextRot }, dtTarget);
        this.sendBoardSpeeds(res.hzByMotor);

        if (elapsedSec >= profile.totalSec) break;
        const remMs = (profile.totalSec - elapsedSec) * 1000;
        await sleep(Math.min(LOOP_MS, Math.max(8, Math.round(remMs))));
      }

      if (!aborted) {
        const settleStartNs = process.hrtime.bigint();
        const dtSettle = Math.max(0.001, Number(settleStartNs - prevNs) / 1e9);
        this._integrateOdometer(dtSettle);
        const settleDt = clamp(this.estTickSec, 0.02, 0.05);
        const settle = this.sync.computeRatesForPose({ pos: targetPos, rot: rotGoal }, settleDt);
        if (settle.anyNonZero) {
          this.sendBoardSpeeds(settle.hzByMotor);
          await sleep(LOOP_MS);
          this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - settleStartNs) / 1e9));
        }
        this.pose = { pos: targetPos.slice(), rot: rotGoal.slice() };
      } else {
        this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - prevNs) / 1e9));
      }
    } finally {
      this.sync.zeroRates();
      this.sendBoardSpeeds({});
    }
    if (aborted) throw abortedError();
    return {
      pos: this.pose.pos.slice(),
      rot: this.pose.rot.slice(),
      durationMs: Math.round(profile.totalSec * 1000),
      cruiseMmS: Number(profile.vPeak.toFixed(1)),
      rampMs: Math.round(profile.tRamp * 1000),
    };
  }

  // Smooth nonlinear Inverse-Kinematics trajectory from current tracked cable lengths to a
  // target 6-DOF pose [X,Y,Z], [roll,pitch,yaw]. Uses exact residual blending:
  //   L_cmd(u) = L_geom(p(u), r(u)) + (1 - u) * (L_start - L_geom(p0, r0))
  // so t=0 starts with zero velocity jump, mid-path follows exact nonlinear 3D IK curves
  // (preventing slack/over-tension), and t=1 lands on the exact target IK cable lengths.
  async moveToIk({
    targetPos,
    targetRot = [0, 0, 0],
    startPos = null,
    startRot = null,
    startLengthsByPulley = null,
    extraSlackByPulley = null,
    speedMmS = 18,
    signal = null,
  }) {
    if (!this.connected || !this.sync) throw new Error('Rig not connected');
    const p0 = (Array.isArray(startPos) && startPos.length === 3 ? startPos : this.pose.pos).map(Number);
    const r0 = (Array.isArray(startRot) && startRot.length === 3 ? startRot : this.pose.rot).map(Number);
    const p1 = targetPos.map(Number);
    const r1 = targetRot.map(Number);

    const ikStart = inverseKinematics({ pos: p0, rot: r0 }, this.kinCfg);
    const ikGoal = inverseKinematics({ pos: p1, rot: r1 }, this.kinCfg);
    const ids = Object.keys(this.motors).map(Number);

    const curEst = this.sync.getEstimatedLengthsByPulley();
    const startLenById = {};
    const residById = {};
    const slackById = {};
    const startStepsById = {};
    let maxCableDeltaMm = 0;

    for (const id of ids) {
      const m = this.motors[id];
      const l0 = (startLengthsByPulley && Number.isFinite(Number(startLengthsByPulley[m.pulley])))
        ? Number(startLengthsByPulley[m.pulley])
        : (Number.isFinite(curEst[m.pulley]) ? curEst[m.pulley] : ikStart[m.pulley].lengthMm);
      const extraSlack = (extraSlackByPulley && Number.isFinite(Number(extraSlackByPulley[m.pulley])))
        ? Number(extraSlackByPulley[m.pulley])
        : 0;
      startLenById[id] = l0;
      residById[id] = l0 - ikStart[m.pulley].lengthMm;
      slackById[id] = extraSlack;
      startStepsById[id] = this.sync.trackedSteps[id] || 0;
      const totalDelta = Math.abs(l0 - (ikGoal[m.pulley].lengthMm + extraSlack));
      if (totalDelta > maxCableDeltaMm) maxCableDeltaMm = totalDelta;
    }

    const posDist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    const rotDist = Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2]);
    const speed = clamp(Number(speedMmS) || 18, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S);
    const effDist = Math.max(posDist, maxCableDeltaMm, rotDist * (speed / MOVE_ROT_SPEED_DEG_S));

    if (effDist < 0.05) {
      this.pose = { pos: p1.slice(), rot: r1.slice() };
      return {
        pos: this.pose.pos.slice(),
        rot: this.pose.rot.slice(),
        durationMs: 0,
        cruiseMmS: 0,
        actualMmByMotor: {},
        targetLengthsByPulley: Object.fromEntries(ids.map((id) => [this.motors[id].pulley, Number((ikGoal[this.motors[id].pulley].lengthMm + slackById[id]).toFixed(2))])),
      };
    }

    const profile = buildTrapezoidProfile(effDist, speed, Math.min(MOVE_ACCEL_MM_S2, 100));
    this.abortFlag = false;
    this.sync.zeroRates();
    const t0Ns = process.hrtime.bigint();
    let prevNs = t0Ns;
    let aborted = false;

    const sendForU = (u, dtTarget) => {
      const nextPos = [0, 1, 2].map((i) => p0[i] + (p1[i] - p0[i]) * u);
      const nextRot = [0, 1, 2].map((i) => r0[i] + (r1[i] - r0[i]) * u);
      this.pose = { pos: nextPos, rot: nextRot };
      const ik = inverseKinematics({ pos: nextPos, rot: nextRot }, this.kinCfg);
      // Ramp extra slack in early (first 1/3 of travel) so non-active cables NEVER bind mid-path!
      const slackRamp = Math.min(1, u * 3);
      const rawReelHz = {};
      let maxRatio = 1.0;
      for (const id of ids) {
        const m = this.motors[id];
        const spm = this.sync.stepsPerMm(id);
        const targetLen = ik[m.pulley].lengthMm + (1 - u) * residById[id] + slackRamp * slackById[id];
        const desiredReelInMm = startLenById[id] - targetLen;
        const targetSteps = startStepsById[id] + desiredReelInMm * spm;
        const deltaSteps = targetSteps - (this.sync.trackedSteps[id] || 0);
        const hz = deltaSteps / dtTarget;
        rawReelHz[id] = hz;
        if (Math.abs(hz) > MAX_RATE_HZ) maxRatio = Math.max(maxRatio, Math.abs(hz) / MAX_RATE_HZ);
      }
      const hzByMotor = {};
      let anyNonZero = false;
      for (const id of ids) {
        const m = this.motors[id];
        const scaled = rawReelHz[id] / maxRatio;
        const signedHz = Math.abs(scaled * dtTarget) < 0.75 ? 0 : Math.round(scaled) * m.reelDir;
        hzByMotor[id] = clamp(signedHz, -MAX_RATE_HZ, MAX_RATE_HZ);
        this.sync.lastCmdHz[id] = hzByMotor[id];
        if (hzByMotor[id] !== 0) anyNonZero = true;
      }
      this.sendBoardSpeeds(hzByMotor);
      return anyNonZero;
    };

    try {
      while (true) {
        if (this.abortFlag || (signal && signal.aborted)) { aborted = true; break; }
        const nowNs = process.hrtime.bigint();
        const actualDt = Math.max(0.001, Number(nowNs - prevNs) / 1e9);
        if (prevNs !== t0Ns && actualDt >= 0.01 && actualDt <= 0.12) {
          this.estTickSec = this.estTickSec * 0.7 + actualDt * 0.3;
        }
        this._integrateOdometer(actualDt);
        prevNs = nowNs;

        const elapsedSec = Number(nowNs - t0Ns) / 1e9;
        const lookaheadDt = clamp(this.estTickSec, 0.018, 0.065);
        const tNext = Math.min(profile.totalSec, elapsedSec + lookaheadDt);
        const dtTarget = Math.max(0.012, tNext - elapsedSec);
        const u = profile.sampleFrac(tNext);
        sendForU(u, dtTarget);

        if (elapsedSec >= profile.totalSec) break;
        const remMs = (profile.totalSec - elapsedSec) * 1000;
        await sleep(Math.min(LOOP_MS, Math.max(8, Math.round(remMs))));
      }

      if (!aborted) {
        const settleStartNs = process.hrtime.bigint();
        this._integrateOdometer(Math.max(0.001, Number(settleStartNs - prevNs) / 1e9));
        const any = sendForU(1, clamp(this.estTickSec, 0.02, 0.05));
        if (any) {
          await sleep(LOOP_MS);
          this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - settleStartNs) / 1e9));
        }
        this.pose = { pos: p1.slice(), rot: r1.slice() };
      } else {
        this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - prevNs) / 1e9));
      }
    } finally {
      this.sync.zeroRates();
      this.sendBoardSpeeds({});
    }

    const actualMmByMotor = {};
    for (const id of ids) {
      const spm = this.sync.stepsPerMm(id);
      actualMmByMotor[id] = Number((((this.sync.trackedSteps[id] || 0) - startStepsById[id]) / spm).toFixed(2));
    }
    if (aborted) throw abortedError();
    return {
      pos: this.pose.pos.map((v) => Number(v.toFixed(2))),
      rot: this.pose.rot.map((v) => Number(v.toFixed(2))),
      durationMs: Math.round(profile.totalSec * 1000),
      cruiseMmS: Number(profile.vPeak.toFixed(1)),
      rampMs: Math.round(profile.tRamp * 1000),
      actualMmByMotor,
      targetLengthsByPulley: Object.fromEntries(ids.map((id) => [this.motors[id].pulley, Number(ikGoal[this.motors[id].pulley].lengthMm.toFixed(2))])),
    };
  }

  async jog(deltaPos, deltaRot, opts = {}) {
    const targetPos = this.pose.pos.map((v, i) => v + (deltaPos[i] || 0));
    const targetRot = this.pose.rot.map((v, i) => v + ((deltaRot && deltaRot[i]) || 0));
    return this.moveTo(targetPos, targetRot, opts);
  }

  // Smooth continuous trapezoidal cable reel for 1..8 motors simultaneously.
  // All selected motors share a synchronized ramp-up -> steady cruise -> ramp-down
  // timeline based on real elapsed time, scaled by each motor's steps/mm (so 1/32
  // Board-2 M4 moves at the exact same mm/s as the 1/8 motors).
  async reelMotorsMm(moves, { signal = null, feedMmS = REEL_FEED_MM_S, sampleSg = false } = {}) {
    if (!this.connected || !this.sync) throw new Error('Rig not connected');
    const requestedFeed = Number(feedMmS);
    const feed = clamp(
      Number.isFinite(requestedFeed) && requestedFeed > 0 ? requestedFeed : REEL_FEED_MM_S,
      REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
    const targets = [];
    for (const mv of moves || []) {
      const motorId = Number(mv.motorId);
      const mmSigned = Number(mv.mmSigned);
      const m = this.motors[motorId];
      if (!m) throw new Error(`Motor ${motorId} not present`);
      if (!Number.isFinite(mmSigned) || mmSigned === 0) continue;
      const capRaw = mv.capAbsMm != null ? Number(mv.capAbsMm) : null;
      const capAbsMm = (capRaw != null && Number.isFinite(capRaw) && capRaw >= 0) ? capRaw : null;
      targets.push({
        motorId, mmSigned, capAbsMm, motor: m,
        spm: this.sync.stepsPerMm(motorId),
      });
    }
    if (!targets.length) return { feedMmS: feed, actualMmByMotor: {}, durationMs: 0 };

    const maxAbsMm = Math.max(...targets.map((t) => Math.abs(t.mmSigned)));
    const profile = buildTrapezoidProfile(maxAbsMm, feed, REEL_ACCEL_MM_S2);

    this.abortFlag = false;
    this.sync.zeroRates();
    const startSteps = {};
    for (const t of targets) {
      startSteps[t.motorId] = this.sync.trackedSteps[t.motorId] || 0;
    }

    const t0Ns = process.hrtime.bigint();
    let prevNs = t0Ns;
    let aborted = false;
    let sgSampled = false;

    try {
      while (true) {
        if (this.abortFlag || (signal && signal.aborted)) { aborted = true; break; }
        const nowNs = process.hrtime.bigint();
        const actualDt = Math.max(0.001, Number(nowNs - prevNs) / 1e9);
        if (prevNs !== t0Ns && actualDt >= 0.01 && actualDt <= 0.12) {
          this.estTickSec = this.estTickSec * 0.7 + actualDt * 0.3;
        }
        this._integrateOdometer(actualDt);
        prevNs = nowNs;

        const elapsedSec = Number(nowNs - t0Ns) / 1e9;
        const lookaheadDt = clamp(this.estTickSec, 0.018, 0.065);
        const tNext = Math.min(profile.totalSec, elapsedSec + lookaheadDt);
        const dtTarget = Math.max(0.012, tNext - elapsedSec);
        const u = profile.sampleFrac(tNext);

        const hzByMotor = {};
        let anyNonZero = false;
        for (const t of targets) {
          const rawDispMm = t.mmSigned * u;
          const dispMm = t.capAbsMm != null
            ? Math.sign(rawDispMm) * Math.min(Math.abs(rawDispMm), t.capAbsMm)
            : rawDispMm;
          const targetSteps = startSteps[t.motorId] + dispMm * t.spm;
          const deltaSteps = targetSteps - (this.sync.trackedSteps[t.motorId] || 0);
          if (Math.abs(deltaSteps) < 0.5 && elapsedSec >= profile.totalSec) {
            this.sync.lastCmdHz[t.motorId] = 0;
            continue;
          }
          const rawHz = deltaSteps / dtTarget;
          const hz = clamp(Math.round(rawHz) * t.motor.reelDir, -MAX_RATE_HZ, MAX_RATE_HZ);
          hzByMotor[t.motorId] = hz;
          this.sync.lastCmdHz[t.motorId] = hz;
          if (hz !== 0) anyNonZero = true;
        }

        if (elapsedSec >= profile.totalSec && !anyNonZero) break;
        this.sendBoardSpeeds(hzByMotor);
        // Mid-cruise live StallGuard4 sampling while motors are actively stepping (0 ms blocking overhead!)
        if (sampleSg && !sgSampled && anyNonZero && u >= 0.35) {
          sgSampled = true;
          if (this.sim) {
            for (const t of targets) {
              const m = t.motor;
              const prevSg = Number.isFinite(m.sgResult) && m.sgResult > 0 ? m.sgResult : 145;
              const nextSg = clamp(Math.round(prevSg - t.mmSigned * 6 + (Math.random() - 0.5) * 6), 45, 220);
              m.sgResult = nextSg;
              m.sgUpdatedAt = Date.now();
            }
          } else {
            const activeBoards = new Set(targets.map((t) => t.motor.board));
            for (const b of activeBoards) {
              try { b.client.send('TMC_SCAN'); } catch {}
            }
          }
        }
        if (elapsedSec >= profile.totalSec) {
          await sleep(LOOP_MS);
          this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - prevNs) / 1e9));
          break;
        }
        const remMs = (profile.totalSec - elapsedSec) * 1000;
        await sleep(Math.min(LOOP_MS, Math.max(8, Math.round(remMs))));
      }
    } finally {
      if (aborted) {
        this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - prevNs) / 1e9));
      }
      this.sync.zeroRates();
      this.sendBoardSpeeds({});
      if (sampleSg && sgSampled && !this.sim) {
        await sleep(22);
      }
    }

    const sgByMotor = {};
    for (const m of Object.values(this.motors)) {
      sgByMotor[m.id] = m.sgResult ?? null;
    }

    const actualMmByMotor = {};
    for (const t of targets) {
      const actualMm = ((this.sync.trackedSteps[t.motorId] || 0) - startSteps[t.motorId]) / t.spm;
      actualMmByMotor[t.motorId] = Number(actualMm.toFixed(3));
      this.trimmedMm[t.motorId] = (this.trimmedMm[t.motorId] || 0) + actualMm;
    }
    if (this.calibratedTwin && this.calibratedTwin.active) {
      try {
        const curLengths = this.sync.getEstimatedLengthsByPulley();
        const fk = forwardKinematics(curLengths, this.kinCfg, this.pose, 25);
        if (fk && Number.isFinite(fk.rmsErrorMm)) {
          this.pose = { pos: fk.pos.slice(), rot: fk.rot.slice() };
          this.calibratedTwin.rmsErrorMm = Number(fk.rmsErrorMm.toFixed(2));
        }
      } catch {}
    }
    if (aborted) throw abortedError();
    return {
      feedMmS: feed,
      cruiseMmS: Number(profile.vPeak.toFixed(1)),
      rampMs: Math.round(profile.tRamp * 1000),
      durationMs: Math.round(profile.totalSec * 1000),
      actualMmByMotor,
      sgByMotor,
    };
  }

  // Interactive 1:1 synchronized localization pull where reeling (+1) and loosening (-1)
  // spools turn at the exact same speed, any individual spool can be paused/resumed live
  // without stopping the others or causing catch-up jumps, and every microstep physically
  // emitted is integrated into odometerMm for exact 3D digital-twin bookkeeping.
  async liveLocalizeMove(specs, { signal = null, feedMmS = 20 } = {}) {
    if (!this.connected || !this.sync) throw new Error('Rig not connected');
    this.liveFeedMmS = clamp(Number(feedMmS) || 20, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
    const items = [];
    this.livePausedMotors = {};
    for (const sp of specs || []) {
      const motorId = Number(sp.motorId);
      const dir = Number(sp.dir) >= 0 ? 1 : -1;
      const limitMm = Math.max(0, Number(sp.limitMm) || 0);
      const m = this.motors[motorId];
      if (!m) throw new Error(`Motor ${motorId} not present`);
      if (limitMm <= 0.1) continue;
      this.livePausedMotors[motorId] = Boolean(sp.paused);
      items.push({
        motorId,
        dir,
        limitMm,
        motor: m,
        spm: this.sync.stepsPerMm(motorId),
        curSpeedMmS: 0,
        startOdomMm: this.odometerMm[m.pulley] || 0,
      });
    }
    if (!items.length) return { feedMmS: feed, actualMmByMotor: {} };

    this.abortFlag = false;
    this.sync.zeroRates();
    const startSteps = {};
    for (const it of items) startSteps[it.motorId] = this.sync.trackedSteps[it.motorId] || 0;

    let prevNs = process.hrtime.bigint();
    let aborted = false;

    try {
      while (true) {
        if (this.abortFlag || (signal && signal.aborted)) { aborted = true; break; }
        const nowNs = process.hrtime.bigint();
        const actualDt = Math.max(0.001, Number(nowNs - prevNs) / 1e9);
        this._integrateOdometer(actualDt);
        prevNs = nowNs;

        const hzByMotor = {};
        let anyUnfinished = false;
        let anyMoving = false;
        const maxDv = REEL_ACCEL_MM_S2 * Math.min(actualDt, 0.08);

        const feed = clamp(this.liveFeedMmS || 20, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
        for (const it of items) {
          const movedAbsMm = Math.abs((this.odometerMm[it.motor.pulley] || 0) - it.startOdomMm);
          const remMm = Math.max(0, it.limitMm - movedAbsMm);
          const paused = Boolean(this.livePausedMotors[it.motorId]);
          const done = remMm <= 0.15;
          if (!done) anyUnfinished = true;

          // Smooth ramp up/down + soft stop near limit
          let targetSpeed = 0;
          if (!paused && !done) {
            const stopRampSpeed = Math.sqrt(2 * REEL_ACCEL_MM_S2 * remMm);
            targetSpeed = Math.min(feed, stopRampSpeed);
          }
          if (it.curSpeedMmS < targetSpeed) {
            it.curSpeedMmS = Math.min(targetSpeed, it.curSpeedMmS + maxDv);
          } else if (it.curSpeedMmS > targetSpeed) {
            it.curSpeedMmS = Math.max(targetSpeed, it.curSpeedMmS - maxDv * 1.8);
          }
          if (it.curSpeedMmS < 0.05 && targetSpeed === 0) it.curSpeedMmS = 0;

          const hz = it.curSpeedMmS > 0
            ? clamp(Math.round(it.dir * it.curSpeedMmS * it.spm) * it.motor.reelDir, -MAX_RATE_HZ, MAX_RATE_HZ)
            : 0;
          hzByMotor[it.motorId] = hz;
          this.sync.lastCmdHz[it.motorId] = hz;
          if (hz !== 0) anyMoving = true;
        }

        this.sendBoardSpeeds(hzByMotor);
        if (!anyUnfinished && !anyMoving) break;
        await sleep(LOOP_MS);
      }
    } finally {
      this._integrateOdometer(Math.max(0.001, Number(process.hrtime.bigint() - prevNs) / 1e9));
      this.sync.zeroRates();
      this.sendBoardSpeeds({});
      this.livePausedMotors = {};
    }

    const actualMmByMotor = {};
    for (const it of items) {
      const actualMm = ((this.sync.trackedSteps[it.motorId] || 0) - startSteps[it.motorId]) / it.spm;
      actualMmByMotor[it.motorId] = Number(actualMm.toFixed(3));
      this.trimmedMm[it.motorId] = (this.trimmedMm[it.motorId] || 0) + actualMm;
    }
    if (aborted) throw abortedError();
    return { feedMmS: this.liveFeedMmS, actualMmByMotor };
  }

  async nudgeMotorMm(motorId, mmSigned, { signal = null, feedMmS = REEL_FEED_MM_S } = {}) {
    const m = this.motors[motorId];
    if (!m) throw new Error(`Motor ${motorId} not present`);
    if (!Number.isFinite(mmSigned) || mmSigned === 0) return 0;
    const r = await this.reelMotorsMm(
      [{ motorId: Number(motorId), mmSigned }], { signal, feedMmS });
    return r.actualMmByMotor[Number(motorId)] || 0;
  }

  async tighten({ motorId = null, amountMm = 3, feedMmS = REEL_FEED_MM_S } = {}, { signal = null } = {}) {
    const requestedFeed = Number(feedMmS);
    const feed = clamp(
      Number.isFinite(requestedFeed) && requestedFeed > 0 ? requestedFeed : REEL_FEED_MM_S,
      REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
    if (motorId !== null && motorId !== undefined && motorId !== '' && motorId !== 'all') {
      const id = Number(motorId);
      const amt = Number(amountMm) || 0;
      if (!Number.isFinite(amt) || amt === 0) throw new Error('amountMm must be finite and non-zero');
      const r = await this.reelMotorsMm([{ motorId: id, mmSigned: amt }], { signal, feedMmS: feed });
      const actualMm = r.actualMmByMotor[id] || 0;
      return {
        motorId: id, amountMm: amt, actualMm, feedMmS: feed,
        durationMs: r.durationMs, cruiseMmS: r.cruiseMmS, trimmedMm: this.trimmedMm[id] || 0,
      };
    }
    const per = Number(amountMm) || 0;
    if (!Number.isFinite(per) || per === 0) throw new Error('amountMm must be finite and non-zero');
    const moves = Object.keys(this.motors).map(Number).sort((a, b) => a - b)
      .map((id) => ({ motorId: id, mmSigned: per }));
    const r = await this.reelMotorsMm(moves, { signal, feedMmS: feed });
    return {
      motorId: 'all', amountMm: per, feedMmS: feed,
      durationMs: r.durationMs, cruiseMmS: r.cruiseMmS,
      actualMmByMotor: r.actualMmByMotor, motors: moves.map((mv) => mv.motorId),
    };
  }

  async holdAll(on) {
    for (const id of Object.keys(this.motors).map(Number)) {
      const m = this.motors[id];
      if (!this.sim) {
        try { await m.board.client.command(`TMC_HOLD ${m.ch} ${on ? 'on' : 'off'}`, (l) => l.startsWith('TMC_OK '), 2000); } catch {}
      }
      m.held = Boolean(on);
    }
    return { held: Boolean(on) };
  }

  // Per-motor holding torque control (EN pin HIGH = 0 torque / freewheel, LOW = held).
  // Works on ALL 4 boards including Board 2 (STEP/DIR without UART).
  async holdMotors(holdByMotorId) {
    const entries = Object.entries(holdByMotorId || {});
    for (const [idStr, on] of entries) {
      const id = Number(idStr);
      const m = this.motors[id];
      if (!m) continue;
      const want = Boolean(on);
      if (!this.sim) {
        try {
          await m.board.client.command(`TMC_HOLD ${m.ch} ${want ? 'on' : 'off'}`, (l) => l.startsWith('TMC_OK '), 2000);
        } catch {}
      }
      m.held = want;
    }
    const heldByMotor = {};
    for (const id of Object.keys(this.motors).map(Number).sort((a, b) => a - b)) {
      heldByMotor[id] = Boolean(this.motors[id].held);
    }
    return { heldByMotor };
  }

  zeroHome() {
    this.sync.resetHome({ pos: this.pose.pos.slice(), rot: this.pose.rot.slice() });
    this.trimmedMm = {};
    this.homed = true;
    return { pos: this.pose.pos.slice(), rot: this.pose.rot.slice() };
  }

  // Re-anchor StepSynchronizer at a verified pose using the current physical cable lengths
  // so subsequent kinematic moves start from the freshly tensioned/homed state without snap-back.
  syncPoseAtCurrentCables(pos = null, rot = null, { markHomed = false } = {}) {
    if (!this.connected || !this.sync) throw new Error('Rig not connected');
    const nextPos = Array.isArray(pos) && pos.length === 3 ? pos.map(Number) : this.pose.pos.slice();
    const nextRot = Array.isArray(rot) && rot.length === 3 ? rot.map(Number) : this.pose.rot.slice();
    if (nextPos.some((v) => !Number.isFinite(v)) || nextRot.some((v) => !Number.isFinite(v))) {
      throw new Error('syncPoseAtCurrentCables requires finite pos and rot');
    }
    this.pose = { pos: nextPos, rot: nextRot };
    this.sync.resetHome({ pos: nextPos.slice(), rot: nextRot.slice() });
    this.trimmedMm = {};
    if (markHomed) this.homed = true;
    return {
      reanchored: true,
      homed: this.homed,
      pos: this.pose.pos.slice(),
      rot: this.pose.rot.slice(),
    };
  }

  // Apply 8 physically measured cable lengths (e.g. from opposing-corner hook localization)
  // to build a calibrated 6-DOF digital twin via forward kinematics and re-anchor StepSynchronizer.
  applyCalibratedLengths(lengthsByPulley, { markHomed = true } = {}) {
    if (!this.connected || !this.sync) throw new Error('Rig not connected');
    if (!lengthsByPulley || typeof lengthsByPulley !== 'object') {
      throw new Error('lengthsByPulley object required');
    }
    const cleanLengths = {};
    for (const m of Object.values(this.motors)) {
      const v = Number(lengthsByPulley[m.pulley]);
      if (!Number.isFinite(v) || v < 0) {
        throw new Error(`Invalid calibrated length for ${m.pulley}: ${lengthsByPulley[m.pulley]}`);
      }
      cleanLengths[m.pulley] = v;
    }
    const fk = forwardKinematics(cleanLengths, this.kinCfg, this.pose, 40);
    this.pose = { pos: fk.pos.slice(), rot: fk.rot.slice() };
    this.sync.homePose = { pos: fk.pos.slice(), rot: fk.rot.slice() };
    for (const id of Object.keys(this.motors).map(Number)) {
      const m = this.motors[id];
      this.sync.homeLengths[id] = cleanLengths[m.pulley];
      this.sync.trackedSteps[id] = 0;
      this.sync.lastCmdHz[id] = 0;
    }
    this.trimmedMm = {};
    if (markHomed) this.homed = true;
    this.calibratedTwin = {
      active: true,
      rmsErrorMm: Number(fk.rmsErrorMm.toFixed(2)),
      calibratedAt: new Date().toISOString(),
    };
    return {
      calibrated: true,
      homed: this.homed,
      pos: this.pose.pos.map((v) => Number(v.toFixed(2))),
      rot: this.pose.rot.map((v) => Number(v.toFixed(2))),
      rmsErrorMm: Number(fk.rmsErrorMm.toFixed(2)),
      lengthsByPulley: cleanLengths,
    };
  }

  async goHome(opts = {}) {
    const r = await this.moveTo(this.homePos.slice(), this.homeRot.slice(), opts);
    this.zeroHome();
    return r;
  }

  freeze(release = false) {
    this.stopMotion();
    if (release) {
      for (const b of this.boards) if (!this.sim) b.client.send('STOP');
      for (const m of Object.values(this.motors)) m.held = false;
    }
    return { frozen: true, released: Boolean(release), pos: this.pose.pos.slice(), rot: this.pose.rot.slice() };
  }

  status() {
    const check = this.connected ? checkPoseFeasible({ pos: this.pose.pos, rot: this.pose.rot }, this.kinCfg) : null;
    const lengths = this.sync && this.connected ? this.sync.getEstimatedLengthsByPulley() : {};
    return {
      mode: this.sim ? 'SIM' : 'LIVE',
      connected: this.connected,
      homed: this.homed,
      chassisYawDeg: Number(this.boardConfig && this.boardConfig.chassisYawDeg) || 0,
      poseMm: this.pose.pos.map((v) => Number(v.toFixed(2))),
      rotDeg: this.pose.rot.map((v) => Number(v.toFixed(2))),
      homeMm: this.homePos,
      bounds: this.kinCfg.bounds,
      feasible: check ? check.ok : false,
      feasibleReason: check ? check.reason || '' : 'not connected',
      tensionsN: check && check.wrench ? {
        min: check.wrench.minTension, max: check.wrench.maxTension,
        byPulley: check.wrench.tensionsByPulley || null,
      } : null,
      trimmedMm: { ...this.trimmedMm },
      odometerMm: Object.fromEntries(
        Object.entries(this.odometerMm).map(([k, v]) => [k, Number(Number(v).toFixed(3))])
      ),
      grossTravelMm: Object.fromEntries(
        Object.entries(this.grossTravelMm).map(([k, v]) => [k, Number(Number(v).toFixed(2))])
      ),
      calibratedTwin: { ...this.calibratedTwin },
      boards: this.boards.map((b) => ({
        board: b.index, port: b.port, motors: b.motorIds,
      })),
      motors: Object.keys(this.motors).map(Number).sort((a, c) => a - c).map((id) => {
        const m = this.motors[id];
        return {
          id, board: m.board.index, port: m.board.port, ch: m.ch, pulley: m.pulley,
          uart: m.online ? 'UART_OK' : 'STEP/DIR',
          mres: m.mres, reelDir: m.reelDir, held: m.held, lastHz: m.lastHz || 0,
          cableMm: lengths[m.pulley] ? Number(lengths[m.pulley].toFixed(1)) : null,
          irun: m.irun ?? 16,
          ihold: m.ihold ?? 16,
          intpol: m.intpol ?? true,
          version: m.version ?? null,
          sgResult: m.sgResult,
          sgMin: m.sgMin,
          sgMax: m.sgMax,
          tstep: m.tstep,
          csActual: m.csActual,
          stealth: m.stealth,
          spread: Boolean(m.spread),
          standstill: m.standstill,
          running: Boolean(m.running),
          fwRate: m.fwRate ?? 0,
          ms1: m.ms1 ?? null,
          ms2: m.ms2 ?? null,
          enn: m.enn ?? null,
          otpw: Boolean(m.otpw),
          ot: Boolean(m.ot),
          s2ga: Boolean(m.s2ga),
          s2gb: Boolean(m.s2gb),
          ola: Boolean(m.ola),
          olb: Boolean(m.olb),
          sgUpdatedAt: m.sgUpdatedAt,
        };
      }),
    };
  }

  resetSgPeaks(motorId = null) {
    for (const m of Object.values(this.motors)) {
      if (motorId != null && Number(m.id) !== Number(motorId)) continue;
      m.sgMin = m.sgResult;
      m.sgMax = m.sgResult;
    }
    return this.status().motors;
  }

  // Exact-step hardware zero-drift micro-wiggle tension sensing on all 4 boards in parallel.
  // Sends hardware MOVE 0 +N <hz> then MOVE 0 -N <hz> so every single motor executes
  // EXACTLY +N then -N microsteps (0.000 net drift!) and samples TMC_SCAN mid-move on
  // each motor's REEL-IN half for crisp, high-frequency (~5-7 Hz) moving StallGuard4 tension.
  async microWiggleSense({ steps = 12, rateHz = 600 } = {}) {
    if (!this.connected) throw new Error('Rig not connected');
    const nSteps = clamp(Math.round(Number(steps) || 12), 6, 40);
    const hz = clamp(Math.round(Number(rateHz) || 600), 200, 2000);

    if (this.sim) {
      await sleep(70);
      const sgByMotor = {};
      const now = Date.now();
      for (const m of Object.values(this.motors)) {
        const prev = Number.isFinite(m.sgResult) && m.sgResult > 0 ? m.sgResult : (85 + ((m.id * 11) % 35));
        m.sgResult = clamp(Math.round(prev + (Math.random() - 0.5) * 4), 25, 180);
        if (m.sgMin === null || m.sgResult < m.sgMin) m.sgMin = m.sgResult;
        if (m.sgMax === null || m.sgResult > m.sgMax) m.sgMax = m.sgResult;
        m.standstill = false;
        m.tstep = 12000;
        m.sgUpdatedAt = now;
        sgByMotor[m.id] = m.sgResult;
      }
      return { sim: true, steps: nSteps, sgByMotor };
    }

    // Ensure HOLD is active on all channels once so MOVE preserves holding torque
    for (const m of Object.values(this.motors)) {
      if (!m.held) {
        try {
          await m.board.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 1200);
          m.held = true;
        } catch {}
      }
    }

    // Estimate exact move half-duration so mid-move TMC_SCAN lands squarely while stepping!
    // Firmware MOVE ramps from 150 Hz + 6*edgeSteps, averaging ~175 Hz for small N.
    const estMoveMs = Math.max(40, Math.round((nSteps / 170) * 1000));
    const midDelayMs = clamp(Math.round(estMoveMs * 0.42), 18, 45);
    const sgByMotor = {};
    const now = Date.now();

    const runHalf = async (signedSteps) => {
      const dirSign = signedSteps > 0 ? 1 : -1;
      await Promise.all(this.boards.map(async (b) => {
        try {
          // Wait for IDLE after MOVE 0 <signedSteps> <hz>, firing TMC_SCAN right at midpoint
          const idleP = b.client.waitFor((l) => l === 'IDLE' || l.startsWith('ERR '), Math.max(800, estMoveMs + 400));
          b.client.send(`MOVE 0 ${signedSteps} ${hz}`);
          await sleep(midDelayMs);
          const scanLine = await b.client.command('TMC_SCAN', (l) => l.startsWith('TMC_SCAN '), 600).catch(() => null);
          await idleP.catch(() => {});
          if (scanLine && scanLine.startsWith('TMC_SCAN ')) {
            const list = JSON.parse(scanLine.slice(9));
            for (const d of list) {
              if (d.motor !== 1 && d.motor !== 2) continue;
              const id = motorIdFor(b.index, d.motor);
              const m = this.motors[id];
              if (!m || !d.connected) continue;
              // Record SG specifically on this motor's REEL-IN stroke (dirSign === m.reelDir),
              // or fallback if sgResult has never been sampled yet.
              const isReelInHalf = dirSign === m.reelDir;
              const moving = !d.standstill && !(typeof d.tstep === 'number' && d.tstep >= 100000);
              if (typeof d.cs_actual === 'number') m.csActual = d.cs_actual;
              if (typeof d.tstep === 'number') m.tstep = d.tstep;
              if (typeof d.standstill === 'boolean') m.standstill = d.standstill;
              if (typeof d.otpw === 'boolean') m.otpw = d.otpw;
              if (typeof d.ot === 'boolean') m.ot = d.ot;
              if (typeof d.s2ga === 'boolean') m.s2ga = d.s2ga;
              if (typeof d.s2gb === 'boolean') m.s2gb = d.s2gb;
              if (typeof d.ola === 'boolean') m.ola = d.ola;
              if (typeof d.olb === 'boolean') m.olb = d.olb;
              if (moving && typeof d.sg_result === 'number' && d.sg_result > 0 && (isReelInHalf || m.sgResult == null)) {
                const v = clamp(Math.round(d.sg_result), 0, 510);
                m.sgResult = v;
                if (m.sgMin === null || v < m.sgMin) m.sgMin = v;
                if (m.sgMax === null || v > m.sgMax) m.sgMax = v;
                m.sgUpdatedAt = now;
                sgByMotor[id] = v;
              }
            }
          }
        } catch {}
      }));
    };

    // Exact +N then exact -N hardware microsteps on every board -> 0 net step drift!
    await runHalf(+nSteps);
    await runHalf(-nSteps);

    for (const m of Object.values(this.motors)) {
      if (sgByMotor[m.id] == null && m.sgResult != null) sgByMotor[m.id] = m.sgResult;
    }
    return { sim: false, steps: nSteps, sgByMotor };
  }

  async readStallGuard({ motorId = null, resetPeak = false } = {}) {
    if (!this.connected) throw new Error('Rig not connected');
    if (resetPeak) this.resetSgPeaks(motorId);

    if (this.sim) {
      let tensions = {};
      try {
        const check = checkPoseFeasible(this.kinCfg, { pos: this.pose.pos, rot: this.pose.rot });
        tensions = (check && check.wrench && check.wrench.tensionsByPulley) || {};
      } catch {}
      const now = Date.now();
      for (const m of Object.values(this.motors)) {
        if (motorId != null && Number(m.id) !== Number(motorId)) continue;
        if (!m.online) continue;
        const moving = Math.abs(m.lastHz || 0) > 10;
        const tN = Number(tensions[m.pulley] ?? 1.2);
        const simSg = clamp(Math.round((moving ? 310 : 0) - tN * 18 + (moving ? (Math.random() - 0.5) * 8 : 0)), 0, 510);
        m.sgResult = moving ? simSg : (m.sgResult ?? 0);
        if (moving) {
          if (m.sgMin === null || simSg < m.sgMin) m.sgMin = simSg;
          if (m.sgMax === null || simSg > m.sgMax) m.sgMax = simSg;
        }
        m.standstill = !moving;
        m.stealth = true;
        m.csActual = m.irun ?? 16;
        m.sgUpdatedAt = now;
      }
      return { sim: true, motors: this.status().motors };
    }

    if (motorId != null) {
      const m = this.motors[Number(motorId)];
      if (m && m.online) {
        try {
          const resp = await m.board.client.command(`TMC_READ ${m.ch}`, (l) => l.startsWith('TMC_READ '), 1200);
          if (m.board.client.onLine) m.board.client.onLine(resp);
        } catch {}
      }
      return { sim: false, motors: this.status().motors };
    }

    // Read all UART-online boards in parallel; skip STEP/DIR-only boards (e.g. Board 2) immediately.
    const uartBoards = this.boards.filter((b) => b.motorIds.some((id) => this.motors[id] && this.motors[id].online));
    await Promise.all(uartBoards.map(async (b) => {
      try {
        const resp = await b.client.command('TMC_SCAN', (l) => l.startsWith('TMC_SCAN '), 1500);
        if (b.client.onLine) b.client.onLine(resp);
      } catch {}
    }));
    return { sim: false, motors: this.status().motors };
  }

  reloadConfig() {
    delete require.cache[require.resolve('../cdpr_kinematics')];
    const kin = require('../cdpr_kinematics');
    this.kinCfg = kin.loadKinematicsConfig();
    this.boardConfig = loadBoardConfig();
    const t = kin.getTuning(this.kinCfg);
    this.homePos = [this.kinCfg.homePos[0], this.kinCfg.homePos[1], t.startZMm];
    this.homeRot = (this.kinCfg.homeRotDeg || [0, 0, 0]).slice();

    for (const b of this.boards) {
      const bCfg = (this.boardConfig.boards || []).find((x) => Number(x.board) === Number(b.index));
      if (bCfg) b.cfgEntry = bCfg;
      for (const ch of [1, 2]) {
        const id = motorIdFor(b.index, ch);
        const m = this.motors[id];
        if (!m) continue;
        const mCfg = Array.isArray(b.cfgEntry?.motors)
          ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch) : null;
        m.cfg = mCfg;
        const fixedMres = mCfg && mCfg.fixedMres ? Number(mCfg.fixedMres) : null;
        m.fixedMres = fixedMres;
        if (fixedMres) m.mres = fixedMres;
        m.fullSteps = (mCfg && Number(mCfg.fullSteps)) || DEFAULT_FULL_STEPS;
        m.reelDir = (mCfg && Number(mCfg.reelDir) === -1) ? -1 : 1;
        if (mCfg && mCfg.corner && this.kinCfg.pulleys[mCfg.corner]) {
          m.pulley = mCfg.corner;
        }
      }
    }

    if (this.connected) {
      this.sync = new kin.StepSynchronizer(this.kinCfg, this.motors, MAX_RATE_HZ);
      this.sync.resetHome({ pos: this.pose.pos.slice(), rot: this.pose.rot.slice() });
    }
    return {
      reloaded: true,
      homeMm: this.homePos,
      bounds: this.kinCfg.bounds,
      motors: Object.keys(this.motors).map(Number).sort((a, c) => a - c).map((id) => ({
        id,
        pulley: this.motors[id].pulley,
        reelDir: this.motors[id].reelDir,
        mres: this.motors[id].mres,
      })),
    };
  }

  async close() {
    try { this.stopMotion(); } catch {}
    await Promise.all(this.boards.map((b) => (this.sim ? b.client.close() : b.client.close().catch(() => {}))));
    this.connected = false;
  }
}

module.exports = {
  Rig, sleep, clamp, LOOP_MS, buildTrapezoidProfile,
  MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S,
  REEL_FEED_MM_S, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S,
};
