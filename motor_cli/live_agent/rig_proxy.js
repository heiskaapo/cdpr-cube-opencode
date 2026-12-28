'use strict';

// IPC Proxy for the isolated operational worker (rig_worker.js).

const path = require('node:path');
const { fork } = require('node:child_process');

const WORKER_SCRIPT = path.join(__dirname, 'rig_worker.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

class RigProxy {
  constructor(opts = {}) {
    this.sim = opts.sim !== false;
    this.child = null;
    this.workerPid = null;
    this.connected = false;
    this.restarting = false;
    this.lastError = null;
    this.reqSeq = 0;
    this.pending = new Map();
    this.lastStatus = {
      mode: this.sim ? 'SIM' : 'LIVE',
      connected: false,
      restarting: false,
      workerPid: null,
      homed: false,
      chassisYawDeg: 0,
      poseMm: [0, 0, 132.5],
      rotDeg: [0, 0, 0],
      homeMm: [0, 0, 132.5],
      bounds: { xMin: -55, xMax: 55, yMin: -55, yMax: 55, zMin: 0, zMax: 270, rollMin: -25, rollMax: 25, pitchMin: -25, pitchMax: 25, yawMin: -30, yawMax: 30 },
      feasible: false,
      feasibleReason: 'starting worker',
      tensionsN: null,
      trimmedMm: {},
      boards: [],
      motors: [],
    };
    this.kinCfg = {
      frame: {},
      endEffector: { halfXMm: 46, halfYMm: 95, halfZMm: 8 },
      pulleys: {},
      bounds: this.lastStatus.bounds,
    };
  }

  get pose() {
    return {
      pos: (this.lastStatus.poseMm || [0, 0, 132.5]).slice(),
      rot: (this.lastStatus.rotDeg || [0, 0, 0]).slice(),
    };
  }

  get homePos() {
    return (this.lastStatus.homeMm || [0, 0, 132.5]).slice();
  }

  get boardConfig() {
    return { chassisYawDeg: Number(this.lastStatus.chassisYawDeg) || 0 };
  }

  get motors() {
    const out = {};
    for (const m of this.lastStatus.motors || []) out[m.id] = m;
    return out;
  }

  _rejectAll(reason) {
    for (const [id, p] of this.pending.entries()) {
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(new Error(reason));
    }
  }

  async connect(timeoutMs = 28000) {
    if (this.child && this.connected) return this;
    await this._killChild();
    this.lastError = null;

    return new Promise((resolve, reject) => {
      const child = fork(WORKER_SCRIPT, [this.sim ? '--sim' : '--live'], {
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      });
      this.child = child;
      this.workerPid = child.pid;
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.lastError = 'Timed out starting operational rig worker';
        try { child.kill(); } catch {}
        reject(new Error(this.lastError));
      }, timeoutMs);

      child.on('message', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'ready') {
          this.connected = true;
          this.restarting = false;
          this.workerPid = msg.pid || child.pid;
          if (msg.status) this.lastStatus = msg.status;
          if (msg.geometry) this.kinCfg = msg.geometry;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(this);
          }
        } else if (msg.type === 'status' && msg.status) {
          this.lastStatus = msg.status;
        } else if (msg.type === 'fatal') {
          this.lastError = msg.error || 'Operational rig worker failed';
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(this.lastError));
          }
        } else if (msg.type === 'res') {
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          clearTimeout(entry.timer);
          this.pending.delete(msg.id);
          if (msg.ok) entry.resolve(msg.result);
          else {
            const err = new Error(msg.error || 'worker call failed');
            if (msg.aborted) err.aborted = true;
            entry.reject(err);
          }
        }
      });

      child.on('exit', (code, signal) => {
        if (this.child === child) {
          this.child = null;
          this.connected = false;
        }
        this._rejectAll(`Operational worker exited (code=${code}, signal=${signal || 'none'})`);
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(this.lastError || `Operational worker exited early (code=${code})`));
        }
      });
    });
  }

  _call(method, params = {}, { timeoutMs = 45000, signal = null } = {}) {
    if (!this.child || !this.connected) {
      return Promise.reject(new Error(this.restarting ? 'Operational worker is restarting — retry in a few seconds' : 'Operational rig worker is not connected'));
    }
    const id = ++this.reqSeq;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        try { if (this.child && this.child.connected) this.child.send({ type: 'freeze_now', release: false }); } catch {}
      };
      if (signal) {
        if (signal.aborted) {
          const err = new Error('cancelled');
          err.aborted = true;
          return reject(err);
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(new Error(`Timeout calling worker.${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        timer,
        resolve: (v) => { if (signal) signal.removeEventListener('abort', onAbort); resolve(v); },
        reject: (e) => { if (signal) signal.removeEventListener('abort', onAbort); reject(e); },
      });
      this.child.send({ type: 'req', id, method, params });
    });
  }

  async _killChild() {
    const child = this.child;
    if (!child) return;
    this.connected = false;
    this._rejectAll('worker shutting down');
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (this.child === child) this.child = null;
        resolve();
      };
      const t = setTimeout(() => {
        try { child.kill(); } catch {}
        setTimeout(finish, 400);
      }, 2500);
      child.once('exit', () => { clearTimeout(t); finish(); });
      try {
        if (child.connected) child.send({ type: 'shutdown' });
        else child.kill();
      } catch {
        try { child.kill(); } catch {}
      }
    });
  }

  async restart(reason = 'operational code updated') {
    const oldWorkerPid = this.workerPid;
    this.restarting = true;
    this.connected = false;
    await this._killChild();
    await sleep(300);
    await this.connect();
    return {
      restartedWorker: true,
      oldWorkerPid,
      newWorkerPid: this.workerPid,
      mode: this.sim ? 'SIM' : 'LIVE',
      motors: (this.lastStatus.motors || []).map((m) => ({ id: m.id, pulley: m.pulley, mres: m.mres, held: m.held })),
    };
  }

  async moveTo(pos, rot, opts = {}) {
    return this._call('moveTo', { pos, rot, speedMmS: opts.speedMmS }, { signal: opts.signal });
  }

  async moveToIk(params = {}, opts = {}) {
    return this._call('moveToIk', params, { timeoutMs: 180000, signal: opts.signal });
  }

  async tighten(params = {}, opts = {}) {
    return this._call('tighten', params, { timeoutMs: 180000, signal: opts.signal });
  }

  async reelCables(params = {}, opts = {}) {
    return this._call('reelCables', params, { timeoutMs: 180000, signal: opts.signal });
  }

  async liveLocalizeMove(params = {}, opts = {}) {
    return this._call('liveLocalizeMove', params, { timeoutMs: 300000, signal: opts.signal });
  }

  setLiveMotorPause(pauseMap) {
    try { if (this.child && this.child.connected) this.child.send({ type: 'set_live_pause', pauseMap: pauseMap || {} }); } catch {}
  }

  setLiveFeedMmS(feedMmS) {
    try { if (this.child && this.child.connected) this.child.send({ type: 'set_live_speed', feedMmS: Number(feedMmS) }); } catch {}
  }

  setManualDirs(dirs, feedMmS = null, xyzDir = null, startPose = null) {
    try { if (this.child && this.child.connected) this.child.send({ type: 'manual_dirs', dirs: dirs || {}, feedMmS, xyzDir, startPose }); } catch {}
  }

  async goHome(opts = {}) {
    return this._call('goHome', { speedMmS: opts.speedMmS }, { signal: opts.signal });
  }

  async zeroHome() {
    return this._call('zeroHome');
  }

  async syncPose(pos, rot, opts = {}) {
    return this._call('syncPose', { pos, rot, markHomed: Boolean(opts.markHomed) });
  }

  async applyCalibratedLengths(lengthsByPulley, opts = {}) {
    return this._call('applyCalibratedLengths', { lengthsByPulley, markHomed: opts.markHomed !== false });
  }

  async holdAll(on) {
    return this._call('holdAll', { on: Boolean(on) });
  }

  async holdMotors(holdByMotorId) {
    return this._call('holdMotors', { holdByMotorId: holdByMotorId || {} });
  }

  async readStallGuard(opts = {}) {
    return this._call('readStallGuard', {
      motorId: opts.motorId ?? null,
      resetPeak: Boolean(opts.resetPeak),
    }, { timeoutMs: 8000 });
  }

  async microWiggleSense(opts = {}) {
    return this._call('microWiggleSense', {
      steps: opts.steps ?? 12,
      rateHz: opts.rateHz ?? 600,
    }, { timeoutMs: 6000 });
  }

  async resetSgPeaks(motorId = null) {
    return this._call('resetSgPeaks', { motorId });
  }

  async reloadConfig() {
    const res = await this._call('reloadConfig');
    try { this.kinCfg = await this._call('geometry'); } catch {}
    try { this.lastStatus = await this._call('status'); } catch {}
    return res;
  }

  stopMotion() {
    try { if (this.child && this.child.connected) this.child.send({ type: 'freeze_now', release: false }); } catch {}
  }

  freeze(release = false) {
    try { if (this.child && this.child.connected) this.child.send({ type: 'freeze_now', release: Boolean(release) }); } catch {}
    return { frozen: true, released: Boolean(release), pos: this.pose.pos, rot: this.pose.rot };
  }

  status() {
    return {
      ...this.lastStatus,
      connected: this.connected,
      restarting: this.restarting,
      workerPid: this.workerPid,
    };
  }

  async freshStatus() {
    const st = await this._call('status');
    this.lastStatus = st;
    return this.status();
  }

  async close() {
    await this._killChild();
  }
}

module.exports = { RigProxy, sleep, clamp };
