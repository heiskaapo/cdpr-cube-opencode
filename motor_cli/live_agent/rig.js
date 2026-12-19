'use strict';

// Rig: the single direct owner of the 4 XIAO boards / 8 TMC2209 motors.
// No layers between the Live tools and the serial protocol except the
// proven 25 Hz IK loop from kinematics_cli.js (StepSynchronizer +
// checkPoseFeasible from cdpr_kinematics.js).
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
const LOOP_MS = 40; // 25 Hz control loop, same as kinematics_cli.js
const DT = LOOP_MS / 1000;
const MAX_RATE_HZ = 36000;
const DEFAULT_FULL_STEPS = 200;

// Constant-feed reel-in for tighten_cable: cables are pulled at a steady
// feed (mm/s of cable) instead of one open-loop burst per call. The 25 Hz
// loop in reelMotorsMm re-issues the signed Hz every tick, integrating the
// true elapsed time, with a short accel/brake ramp so start/stop are not
// jerks.
const REEL_FEED_MM_S = 4; // default constant pull rate
const REEL_FEED_MIN_MM_S = 0.5;
const REEL_FEED_MAX_MM_S = 8;
const REEL_ACCEL_MM_S2 = 25; // ramp to/from cruise feed
const REEL_SINGLE_MAX_MM = 20; // one cable, one continuous pull
const REEL_ALL_MAX_MM = 5; // per cable when all 8 reel together

const DEFAULT_PULLEY_BY_MOTOR = [
  null,
  'TOP_FR', 'BOT_FR',
  'TOP_BR', 'BOT_BR',
  'TOP_BL', 'BOT_BL',
  'TOP_FL', 'BOT_FL',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abortedError = () => Object.assign(new Error('cancelled'), { aborted: true });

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
    this.sim = opts.sim !== false; // default SIM: never open COM ports unless --live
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
      // Open sequentially, non-unique-serial boards first, rotate on failure
      // (same proven order as kinematics_cli.js — Windows usbser quirk).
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
        // Rebind motor.board.client references after recreate.
        for (const m of Object.values(this.motors)) m.board.client = this.boards.find((x) => x.index === m.board.index).client;
        if (round === 3) throw new Error(`Cannot open ${failed.port} on ${failed.port}. Check USB (cdpr-motor-bringup skill).`);
        openOrder = [failed, ...openOrder.filter((x) => x !== failed)];
        await sleep(800);
      }

      await Promise.all(this.boards.map(async (b) => {
        await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 3000);
        const scan = await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 3500);
        const evt = { type: 'rx', line: scan };
        if (b.client.onLine) b.client.onLine(evt.line);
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

  async moveTo(targetPos, targetRot, { speedMmS = 30, signal = null } = {}) {
    if (!this.connected) throw new Error('Rig not connected');
    const rotGoal = (targetRot || this.pose.rot).slice();
    const check = checkPoseFeasible({ pos: targetPos.slice(), rot: rotGoal }, this.kinCfg);
    if (!check.ok) throw new Error(`Pose rejected: ${check.reason}`);

    this.abortFlag = false;
    const p0 = this.pose.pos.slice();
    const r0 = this.pose.rot.slice();
    const dist = Math.hypot(targetPos[0] - p0[0], targetPos[1] - p0[1], targetPos[2] - p0[2]);
    const rotDist = Math.hypot(rotGoal[0] - r0[0], rotGoal[1] - r0[1], rotGoal[2] - r0[2]);
    const durationMs = clamp(Math.round(Math.max(dist / Math.max(5, speedMmS), rotDist / 8) * 1000 * 1.3), 240, 30000);
    const steps = Math.max(4, Math.round(durationMs / LOOP_MS));
    let prevNs = process.hrtime.bigint();
    let aborted = false;

    try {
      for (let k = 1; k <= steps; k++) {
        if (this.abortFlag || (signal && signal.aborted)) { aborted = true; break; }
        const nowNs = process.hrtime.bigint();
        this.sync.integrateElapsed(Math.max(0.001, Number(nowNs - prevNs) / 1e9));
        prevNs = nowNs;
        const u = 0.5 - 0.5 * Math.cos((Math.PI * k) / steps);
        const nextPos = [0, 1, 2].map((i) => p0[i] + (targetPos[i] - p0[i]) * u);
        const nextRot = [0, 1, 2].map((i) => r0[i] + (rotGoal[i] - r0[i]) * u);
        this.pose = { pos: nextPos, rot: nextRot };
        const res = this.sync.computeRatesForPose({ pos: nextPos, rot: nextRot }, DT);
        this.sendBoardSpeeds(res.hzByMotor);
        await sleep(LOOP_MS);
      }
      if (!aborted) {
        // Final settle tick (same as kinematics_cli moveSmoothTo).
        this.sync.integrateElapsed(DT);
        const settle = this.sync.computeRatesForPose({ pos: this.pose.pos, rot: this.pose.rot }, DT);
        if (settle.anyNonZero) {
          this.sendBoardSpeeds(settle.hzByMotor);
          await sleep(LOOP_MS);
          this.sync.integrateElapsed(DT);
        }
        this.pose = { pos: targetPos.slice(), rot: rotGoal.slice() };
      }
    } finally {
      this.sync.zeroRates();
      this.sendBoardSpeeds({});
    }
    if (aborted) throw abortedError();
    return { pos: this.pose.pos.slice(), rot: this.pose.rot.slice() };
  }

  async jog(deltaPos, deltaRot, opts = {}) {
    const targetPos = this.pose.pos.map((v, i) => v + (deltaPos[i] || 0));
    const targetRot = this.pose.rot.map((v, i) => v + ((deltaRot && deltaRot[i]) || 0));
    return this.moveTo(targetPos, targetRot, opts);
  }

  // Constant-feed reel: mmSigned > 0 reels IN (tightens), < 0 reels OUT.
  // Unlike the old open-loop burst (one SET, blind sleep, hard stop — and
  // per-motor bursts for "all"), this holds a steady feed rate in mm/s of
  // cable on every 25 Hz tick until the integrated step count reaches the
  // target, then decelerates to a clean stop. Hz is derived per motor from
  // feed * stepsPerMm, so the 1/32 board-2 motor and the 1/8 motors all
  // pull cable at the same mm/s. Tracked steps/trim come from the distance
  // actually integrated, so an abort mid-pull keeps the books true.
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
        spm: this.sync.stepsPerMm(motorId), sign: mmSigned >= 0 ? 1 : -1,
      });
    }
    if (!targets.length) return { feedMmS: feed, actualMmByMotor: {} };

    this.abortFlag = false;
    this.sync.zeroRates();
    const startSteps = {};
    const speedMmS = {}; // magnitude of last commanded feed, per motor
    for (const t of targets) {
      startSteps[t.motorId] = this.sync.trackedSteps[t.motorId] || 0;
      speedMmS[t.motorId] = 0;
    }
    const maxAbsMm = Math.max(...targets.map((t) => Math.abs(t.mmSigned)));
    const maxTicks = Math.ceil((maxAbsMm / feed + feed / REEL_ACCEL_MM_S2 + 2) / DT) + 100;
    let prevNs = process.hrtime.bigint();
    let aborted = false;
    try {
      for (let tick = 0; tick < maxTicks; tick++) {
        const nowNs = process.hrtime.bigint();
        this.sync.integrateElapsed(Math.max(0.001, Number(nowNs - prevNs) / 1e9));
        prevNs = nowNs;
        if (this.abortFlag || (signal && signal.aborted)) { aborted = true; break; }

        const hzByMotor = {};
        let allDone = true;
        for (const t of targets) {
          const movedMm = ((this.sync.trackedSteps[t.motorId] || 0) - startSteps[t.motorId]) / t.spm;
          // Signed distance still to pull in the reel direction. <= 0 means
          // this tick (or timer jitter) carried the motor just past the
          // target — stop there instead of pulling away from the target.
          const remainingMm = (t.mmSigned - movedMm) * t.sign;
          if (remainingMm * t.spm < 0.5) { this.sync.lastCmdHz[t.motorId] = 0; continue; }
          allDone = false;
          const brakeMmS = Math.sqrt(2 * REEL_ACCEL_MM_S2 * remainingMm);
          const desiredMmS = Math.min(feed, brakeMmS, remainingMm / DT);
          const loMmS = Math.max(0, speedMmS[t.motorId] - REEL_ACCEL_MM_S2 * DT);
          const hiMmS = speedMmS[t.motorId] + REEL_ACCEL_MM_S2 * DT;
          const cmdMmS = clamp(desiredMmS, loMmS, hiMmS);
          const hzMag = Math.max(1, Math.round(cmdMmS * t.spm));
          const signedHz = t.sign * hzMag * t.motor.reelDir;
          hzByMotor[t.motorId] = signedHz;
          this.sync.lastCmdHz[t.motorId] = signedHz;
          speedMmS[t.motorId] = hzMag / t.spm;
        }
        if (allDone) break;
        this.sendBoardSpeeds(hzByMotor);
        await sleep(LOOP_MS);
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
    return { feedMmS: feed, actualMmByMotor };
  }

  async nudgeMotorMm(motorId, mmSigned, { signal = null, feedMmS = REEL_FEED_MM_S } = {}) {
    const m = this.motors[motorId];
    if (!m) throw new Error(`Motor ${motorId} not present`);
    if (!Number.isFinite(mmSigned) || mmSigned === 0) return 0;
    const r = await this.reelMotorsMm(
      [{ motorId: Number(motorId), mmSigned }], { signal, feedMmS });
    return r.actualMmByMotor[Number(motorId)] || 0;
  }

  async tighten({ motorId = null, amountMm = 2, feedMmS = REEL_FEED_MM_S } = {}, { signal = null } = {}) {
    const requestedFeed = Number(feedMmS);
    const feed = clamp(
      Number.isFinite(requestedFeed) && requestedFeed > 0 ? requestedFeed : REEL_FEED_MM_S,
      REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S);
    if (motorId !== null && motorId !== undefined && motorId !== '' && motorId !== 'all') {
      const id = Number(motorId);
      const amt = clamp(Number(amountMm) || 0, -REEL_SINGLE_MAX_MM, REEL_SINGLE_MAX_MM);
      if (amt === 0) throw new Error('amountMm must be non-zero');
      const actualMm = await this.nudgeMotorMm(id, amt, { signal, feedMmS: feed });
      return { motorId: id, amountMm: amt, actualMm, feedMmS: feed, trimmedMm: this.trimmedMm[id] || 0 };
    }
    const per = clamp(Number(amountMm) || 0, -REEL_ALL_MAX_MM, REEL_ALL_MAX_MM);
    if (per === 0) throw new Error('amountMm must be non-zero');
    const moves = Object.keys(this.motors).map(Number).sort((a, b) => a - b)
      .map((id) => ({ motorId: id, mmSigned: per }));
    const r = await this.reelMotorsMm(moves, { signal, feedMmS: feed });
    return {
      motorId: 'all', amountMm: per, feedMmS: feed,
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

    // Re-apply board & per-motor settings (corner/pulley, reelDir, fullSteps, fixedMres)
    // onto live motor objects without dropping USB serial connections.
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
  Rig, sleep, clamp, LOOP_MS,
  REEL_FEED_MM_S, REEL_FEED_MIN_MM_S, REEL_FEED_MAX_MM_S,
};
