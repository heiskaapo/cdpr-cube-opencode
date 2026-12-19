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

// Cable reel defaults (trapezoidal accel -> steady cruise -> decel)
const REEL_FEED_MM_S = 12;
const REEL_FEED_MIN_MM_S = 1;
const REEL_FEED_MAX_MM_S = 30;
const REEL_ACCEL_MM_S2 = 50;
const REEL_SINGLE_MAX_MM = 40;
const REEL_ALL_MAX_MM = 15;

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
    // Exponentially smoothed measured tick interval (seconds) so command lookahead
    // matches actual OS timer period on Windows instead of overshooting/surging.
    this.estTickSec = 0.032;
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

    for (const b of this.boards) {
      b.client.onLine = (line) => {
        try {
          if (line.startsWith('TMC_SCAN ')) {
            const list = JSON.parse(line.slice(9));
            for (const d of list) {
              if (d.motor === 1 || d.motor === 2) {
                const m = this.motors[motorIdFor(b.index, d.motor)];
                if (!m) continue;
                m.online = Boolean(d.connected);
                if (d.connected) { m.mres = d.mres || 8; m.irun = d.irun; }
                else m.mres = m.fixedMres || (d.motor === 2 ? 32 : 8);
              }
            }
          } else if (line.startsWith('TMC_OK ')) {
            const d = JSON.parse(line.slice(7));
            const m = this.motors[motorIdFor(b.index, d.motor)];
            if (m && d.motor >= 1 && d.motor <= 2) {
              if (d.connected) {
                m.online = true;
                if (d.mres && !m.fixedMres) m.mres = d.mres;
                if (d.irun) m.irun = d.irun;
              }
              if (typeof d.hold === 'boolean') m.held = d.hold;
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
        };
      }
    }

    if (!this.sim) {
      let openOrder = this.boards.slice().sort((a, b) => Number(/&/.test(b.serial)) - Number(/&/.test(a.serial)));
      for (let round = 1; round <= 3; round++) {
        let failed = null;
        for (const b of openOrder) {
          try { await b.client.connect(); } catch { failed = b; break; }
        }
        if (!failed) break;
        for (const b of this.boards) {
          const handler = b.client.onLine;
          b.client.closeNow();
          b.client = new XiaoClient(b.port);
          b.client.onLine = handler;
          b.boardRef = b.client;
        }
        for (const m of Object.values(this.motors)) m.board.client = this.boards.find((x) => x.index === m.board.index).client;
        if (round === 3) throw new Error(`Cannot open ${failed.port}. Check USB (cdpr-motor-bringup skill).`);
        openOrder = [failed, ...openOrder.filter((x) => x !== failed)];
        await sleep(800);
      }

      await Promise.all(this.boards.map(async (b) => {
        await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 3000);
        const scan = await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 3500);
        if (b.client.onLine) b.client.onLine(scan);
        for (const id of b.motorIds) {
          const m = this.motors[id];
          if (m.online) {
            try { await b.client.command(`TMC_CURRENT ${m.ch} 16 16 20`, (l) => l.startsWith('TMC_OK '), 2000); } catch {}
          }
          try { await b.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 2000); m.held = true; } catch {}
        }
      }));
    }

    this.sync = new StepSynchronizer(this.kinCfg, this.motors, MAX_RATE_HZ);
    this.sync.resetHome({ pos: this.pose.pos.slice(), rot: this.pose.rot.slice() });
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
    if (this.sync) this.sync.zeroRates();
    this.sendBoardSpeeds({});
  }

  // Smooth continuous trapezoidal pose motion: ramp-up -> steady cruise -> ramp-down.
  // Evaluates the analytical profile at real wall-clock elapsed time (t + lookaheadDt)
  // so OS timer jitter never causes velocity oscillation or pulsing.
  async moveTo(targetPos, targetRot, { speedMmS = MOVE_DEFAULT_SPEED_MM_S, signal = null } = {}) {
    if (!this.connected) throw new Error('Rig not connected');
    const rotGoal = (targetRot || this.pose.rot).slice();
    const check = checkPoseFeasible({ pos: targetPos.slice(), rot: rotGoal }, this.kinCfg);
    if (!check.ok) throw new Error(`Pose rejected: ${check.reason}`);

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
        this.sync.integrateElapsed(actualDt);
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
        this.sync.integrateElapsed(dtSettle);
        const settleDt = clamp(this.estTickSec, 0.02, 0.05);
        const settle = this.sync.computeRatesForPose({ pos: targetPos, rot: rotGoal }, settleDt);
        if (settle.anyNonZero) {
          this.sendBoardSpeeds(settle.hzByMotor);
          await sleep(LOOP_MS);
          this.sync.integrateElapsed(Math.max(0.001, Number(process.hrtime.bigint() - settleStartNs) / 1e9));
        }
        this.pose = { pos: targetPos.slice(), rot: rotGoal.slice() };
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

  async jog(deltaPos, deltaRot, opts = {}) {
    const targetPos = this.pose.pos.map((v, i) => v + (deltaPos[i] || 0));
    const targetRot = this.pose.rot.map((v, i) => v + ((deltaRot && deltaRot[i]) || 0));
    return this.moveTo(targetPos, targetRot, opts);
  }

  // Smooth continuous trapezoidal cable reel for 1..8 motors simultaneously.
  // All selected motors share a synchronized ramp-up -> steady cruise -> ramp-down
  // timeline based on real elapsed time, scaled by each motor's steps/mm (so 1/32
  // Board-2 M4 moves at the exact same mm/s as the 1/8 motors).
  async reelMotorsMm(moves, { signal = null, feedMmS = REEL_FEED_MM_S } = {}) {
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
      targets.push({
        motorId, mmSigned, motor: m,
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

    try {
      while (true) {
        if (this.abortFlag || (signal && signal.aborted)) { aborted = true; break; }
        const nowNs = process.hrtime.bigint();
        const actualDt = Math.max(0.001, Number(nowNs - prevNs) / 1e9);
        if (prevNs !== t0Ns && actualDt >= 0.01 && actualDt <= 0.12) {
          this.estTickSec = this.estTickSec * 0.7 + actualDt * 0.3;
        }
        this.sync.integrateElapsed(actualDt);
        prevNs = nowNs;

        const elapsedSec = Number(nowNs - t0Ns) / 1e9;
        const lookaheadDt = clamp(this.estTickSec, 0.018, 0.065);
        const tNext = Math.min(profile.totalSec, elapsedSec + lookaheadDt);
        const dtTarget = Math.max(0.012, tNext - elapsedSec);
        const u = profile.sampleFrac(tNext);

        const hzByMotor = {};
        let anyNonZero = false;
        for (const t of targets) {
          const targetSteps = startSteps[t.motorId] + t.mmSigned * u * t.spm;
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
        if (elapsedSec >= profile.totalSec) {
          await sleep(LOOP_MS);
          this.sync.integrateElapsed(Math.max(0.001, Number(process.hrtime.bigint() - prevNs) / 1e9));
          break;
        }
        const remMs = (profile.totalSec - elapsedSec) * 1000;
        await sleep(Math.min(LOOP_MS, Math.max(8, Math.round(remMs))));
      }
    } finally {
      this.sync.zeroRates();
      this.sendBoardSpeeds({});
    }

    const actualMmByMotor = {};
    for (const t of targets) {
      const actualMm = ((this.sync.trackedSteps[t.motorId] || 0) - startSteps[t.motorId]) / t.spm;
      actualMmByMotor[t.motorId] = Number(actualMm.toFixed(3));
      this.trimmedMm[t.motorId] = (this.trimmedMm[t.motorId] || 0) + actualMm;
    }
    if (aborted) throw abortedError();
    return {
      feedMmS: feed,
      cruiseMmS: Number(profile.vPeak.toFixed(1)),
      rampMs: Math.round(profile.tRamp * 1000),
      durationMs: Math.round(profile.totalSec * 1000),
      actualMmByMotor,
    };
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
      const amt = clamp(Number(amountMm) || 0, -REEL_SINGLE_MAX_MM, REEL_SINGLE_MAX_MM);
      if (amt === 0) throw new Error('amountMm must be non-zero');
      const r = await this.reelMotorsMm([{ motorId: id, mmSigned: amt }], { signal, feedMmS: feed });
      const actualMm = r.actualMmByMotor[id] || 0;
      return {
        motorId: id, amountMm: amt, actualMm, feedMmS: feed,
        durationMs: r.durationMs, cruiseMmS: r.cruiseMmS, trimmedMm: this.trimmedMm[id] || 0,
      };
    }
    const per = clamp(Number(amountMm) || 0, -REEL_ALL_MAX_MM, REEL_ALL_MAX_MM);
    if (per === 0) throw new Error('amountMm must be non-zero');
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

  zeroHome() {
    this.sync.resetHome({ pos: this.pose.pos.slice(), rot: this.pose.rot.slice() });
    this.trimmedMm = {};
    this.homed = true;
    return { pos: this.pose.pos.slice(), rot: this.pose.rot.slice() };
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
        };
      }),
    };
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
  REEL_SINGLE_MAX_MM, REEL_ALL_MAX_MM,
};
