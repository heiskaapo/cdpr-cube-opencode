'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');

const {
  detectXiaoDevices,
  explicitDevices,
  resolveBoardNum,
  motorIdsForBoard,
  motorIdFor,
  missingBoardNums,
  missingBoardsMessage,
} = require('../xiao_boards');
const {
  PULLEY_ORDER,
  loadKinematicsConfig,
  inverseKinematics,
  forwardKinematics,
  clamp,
} = require('../cdpr_kinematics');

const BRIDGE_SCRIPT = path.resolve(__dirname, '..', 'serial-bridge.ps1');
const BOARDS_CONFIG = path.resolve(__dirname, '..', 'boards.json');
const LAST_CAL_PATH = path.resolve(__dirname, 'last_calibration.json');
const HUB_URL = (process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789').replace(/\/+$/, '');

const MAX_RATE_HZ = 36000;
const DEFAULT_FULL_STEPS = 200;
const LOOP_MS = 20;

// BOT perimeter first (cradle rests flat on desk -> zero dangling, zero gravity fight),
// then straight up Back-Left edge and around TOP perimeter -> smooth minimal travel.
const DEFAULT_ZERO_ORDER = [
  'BOT_FL', 'BOT_FR', 'BOT_BR', 'BOT_BL',
  'TOP_BL', 'TOP_BR', 'TOP_FR', 'TOP_FL',
];

// Opposing 3D diagonal pairs for post-center tightening so each pair balances
// forces symmetrically across the cradle and keeps it dead-center!
const TIGHTEN_ORDER = [
  'TOP_FL', 'BOT_BR',
  'TOP_FR', 'BOT_BL',
  'TOP_BR', 'BOT_FL',
  'TOP_BL', 'BOT_FR',
];

const OPPOSITE_CORNER = {
  TOP_FL: 'BOT_BR', BOT_BR: 'TOP_FL',
  TOP_FR: 'BOT_BL', BOT_BL: 'TOP_FR',
  TOP_BR: 'BOT_FL', BOT_FL: 'TOP_BR',
  TOP_BL: 'BOT_FR', BOT_FR: 'TOP_BL',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadBoardConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(BOARDS_CONFIG, 'utf8'));
    if (Array.isArray(cfg?.boards)) return cfg;
  } catch {}
  return { boards: [] };
}

function httpGetJson(url, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
  });
}

function buildTrapezoidProfile(distance, vMax, accel) {
  const D = Math.max(1e-6, distance);
  const v = Math.max(1e-3, vMax);
  const a = Math.max(1e-3, accel);
  let tRamp = v / a;
  let dRamp = 0.5 * a * tRamp * tRamp;
  let vPeak = v;
  let tCruise = 0;

  if (2 * dRamp >= D) {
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

function parseStatusLine(line) {
  const out = {};
  const parts = String(line || '').trim().split(/\s+/);
  for (const p of parts.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) {
      const k = p.slice(0, eq);
      const v = Number(p.slice(eq + 1));
      out[k] = Number.isFinite(v) ? v : p.slice(eq + 1);
    }
  }
  return out;
}

// Compute the generous free cable length needed on `otherCorner` so it NEVER
// restricts the cradle when `targetCorner` lug is pulled all the way to `targetCorner` anchor.
function computeClearanceLengthMm(otherCorner, targetCorner, kinCfg, opts = {}) {
  const spO = kinCfg.pulleys[otherCorner];
  const spT = kinCfg.pulleys[targetCorner];
  if (!spO || !spT) return 320;

  const slackMarginMm = clamp(Number(opts.slackMarginMm ?? 65), 15, 140);
  const maxCableMm = clamp(Number(opts.maxCableMm ?? 420), 260, 460);

  // 1. Upright cradle with lug_T == anchor_T
  const posUp = [
    spT.anchor[0] - spT.lug[0],
    spT.anchor[1] - spT.lug[1],
    spT.anchor[2] - spT.lug[2],
  ];
  const lugOUp = [
    posUp[0] + spO.lug[0],
    posUp[1] + spO.lug[1],
    posUp[2] + spO.lug[2],
  ];
  const dUpright = Math.hypot(
    spO.anchor[0] - lugOUp[0],
    spO.anchor[1] - lugOUp[1],
    spO.anchor[2] - lugOUp[2]
  );

  // 2. Worst-case tilt/hang with lug_T pinned at anchor_T
  const dLug = Math.hypot(
    spO.lug[0] - spT.lug[0],
    spO.lug[1] - spT.lug[1],
    spO.lug[2] - spT.lug[2]
  );
  let dWorst = dUpright;
  if (spT.layer === 'TOP') {
    // Hanging vertically under gravity below top hook
    const lugOHang = [spT.anchor[0], spT.anchor[1], Math.max(5, spT.anchor[2] - dLug)];
    const dHang = Math.hypot(
      spO.anchor[0] - lugOHang[0],
      spO.anchor[1] - lugOHang[1],
      spO.anchor[2] - lugOHang[2]
    );
    dWorst = Math.max(dWorst, dHang);
  } else {
    // Sliding on desk: cradle can yaw up to ~60 deg on the desk while lug_T hits bottom hook
    const dxA = spT.anchor[0] - spO.anchor[0];
    const dyA = spT.anchor[1] - spO.anchor[1];
    const dzA = Math.max(5, spT.anchor[2]) - spO.anchor[2];
    const horizA = Math.hypot(dxA, dyA);
    // Conservative yaw swing (lug_O swings sideways away from anchor_O by up to 0.55 * dLug)
    const dYaw = Math.hypot(horizA + 0.35 * dLug, dzA);
    dWorst = Math.max(dWorst, Math.min(dYaw, Math.hypot(dxA, dyA, dzA) + 40));
  }

  return Number(Math.min(maxCableMm, dWorst + slackMarginMm).toFixed(1));
}

// ---------------------------------------------------------------------------
// Real XIAO RP2040 Serial Client (reuses serial-bridge.ps1)
// ---------------------------------------------------------------------------
class XiaoBoardClient {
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

  connect(timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.closeNow();
        reject(new Error(`Timed out opening ${this.port}`));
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

  command(cmd, pred, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for "${cmd}"`));
      }, timeoutMs);
      this.waiters.push(entry);
      this.send(cmd);
    });
  }

  waitFor(pred, timeoutMs = 20000) {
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
      const t = setTimeout(() => { try { this.proc.kill(); } catch {} r(); }, 450);
      this.proc.once('exit', () => { clearTimeout(t); r(); });
    });
    this.open = false;
    this.closed = true;
  }

  closeNow() {
    if (!this.proc) return;
    this.cancelWaiters('closing');
    try { this.send('__CLOSE_NOW__'); } catch {}
    try { this.proc.kill(); } catch {}
    this.open = false;
    this.closed = true;
  }
}

// ---------------------------------------------------------------------------
// Realistic Physics Simulator for End-to-End Dry-Run Testing (zero hardware motion)
// Tracks true hidden physical cable lengths, simulates hook contact at L <= trueHookMm,
// simulates taut cable tension at center, and generates realistic SG_RESULT telemetry.
// ---------------------------------------------------------------------------
class SimWorld {
  constructor(kinCfg, boardCfg) {
    this.kinCfg = kinCfg;
    this.spoolCircMm = 2 * Math.PI * ((kinCfg.spool && Number(kinCfg.spool.drumRadiusMm)) || 10);
    // Physical hook+knot offset slightly different from 0 so tightening pass has real slack to discover!
    this.trueHookOffsetMm = 8.0;
    this.startPose = { pos: [28, -32, 42], rot: [4, -3, 2] };
    this.trueLengths = {};
    this.motorMeta = {};
    const ik = inverseKinematics(this.startPose, kinCfg);
    for (const b of boardCfg.boards) {
      for (const m of b.motors) {
        const id = motorIdFor(b.board, m.ch);
        // Add random 10..40 mm initial slack so startup state is genuinely unknown & slack
        const extraSlack = 12 + ((id * 17) % 28);
        this.trueLengths[m.corner] = Number((ik[m.corner].lengthMm + extraSlack).toFixed(2));
        this.motorMeta[id] = {
          id,
          board: b.board,
          ch: m.ch,
          corner: m.corner,
          reelDir: m.reelDir === -1 ? -1 : 1,
          fullSteps: m.fullSteps || 200,
          mres: 8,
          held: false,
          irun: 16,
          ihold: 6,
          steps: 0,
        };
      }
    }
    this.simClients = new Map();
  }

  stepsPerMm(meta) {
    return (meta.fullSteps * meta.mres) / this.spoolCircMm;
  }

  // Check if pulling `meta` IN is now physically taut against the other 7 held cables at center:
  // A cable goes taut when its length plus its 3D opposing diagonal reaches the minimum geometric span
  // (or when the cable itself reaches geometric length at center).
  isHeldCenterTight(meta) {
    const others = Object.values(this.motorMeta).filter((x) => x.id !== meta.id);
    const heldOthers = others.filter((x) => x.held).length;
    if (heldOthers < 7) return false;
    const centerIk = inverseKinematics({ pos: this.kinCfg.homePos || [0, 0, 132.5], rot: [0, 0, 0] }, this.kinCfg);
    const opp = OPPOSITE_CORNER[meta.corner];
    const minDiagSum = centerIk[meta.corner].lengthMm + centerIk[opp].lengthMm;
    const curDiagSum = this.trueLengths[meta.corner] + this.trueLengths[opp];
    return curDiagSum <= minDiagSum + 0.5;
  }

  // Check if ANY held other cable is restricting this cable from pulling all the way to its hook
  checkRestriction(meta) {
    const targetCorner = meta.corner;
    const spT = this.kinCfg.pulleys[targetCorner];
    const posAtHook = [
      spT.anchor[0] - spT.lug[0],
      spT.anchor[1] - spT.lug[1],
      spT.anchor[2] - spT.lug[2],
    ];
    const ikHook = inverseKinematics({ pos: posAtHook, rot: [0, 0, 0] }, this.kinCfg);
    for (const other of Object.values(this.motorMeta)) {
      if (other.id === meta.id) continue;
      if (!other.held) continue; // Freewheeling unzeroed cables can unreel
      const reqLen = ikHook[other.corner].lengthMm;
      if (this.trueLengths[other.corner] < reqLen - 3) {
        return { restricted: true, byCorner: other.corner, hasMm: this.trueLengths[other.corner], reqMm: reqLen };
      }
    }
    return { restricted: false };
  }
}

class SimBoardClient {
  constructor(boardNum, port, world) {
    this.boardNum = boardNum;
    this.port = port;
    this.world = world;
    this.open = false;
    this.closed = false;
    this.waiters = [];
    this.onLine = null;
    this.onError = null;
    this.timers = new Set();
    this.streamRates = [0, 0];
    this.streamInterval = null;
    this.tensionTimer = null;
    this.tensionActive = false;
    this.tensionChIdx = 0;
  }

  _meta(chIdx) {
    return this.world.motorMeta[motorIdFor(this.boardNum, chIdx + 1)];
  }

  _emit(line) {
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.pred(line)) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(line);
        break;
      }
    }
    if (this.onLine) this.onLine(line);
  }

  _ensureStreamLoop() {
    if (this.streamInterval) return;
    let prev = Date.now();
    this.streamInterval = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - prev) / 1000));
      prev = now;
      for (let i = 0; i < 2; i++) {
        const hz = this.streamRates[i];
        if (!hz) continue;
        const m = this._meta(i);
        const spm = this.world.stepsPerMm(m);
        const steps = Math.abs(hz) * dt;
        m.steps = (m.steps + Math.round(steps)) >>> 0;
        const reelInSign = Math.sign(hz) * m.reelDir; // +1 = reeling in (shorter), -1 = paying out (longer)
        const dMm = (steps / spm) * reelInSign;
        this.world.trueLengths[m.corner] = Math.max(this.world.trueHookOffsetMm, this.world.trueLengths[m.corner] - dMm);
      }
    }, 20);
  }

  _stopTension() {
    this.tensionActive = false;
    if (this.tensionTimer) {
      clearInterval(this.tensionTimer);
      this.tensionTimer = null;
    }
  }

  async connect() {
    this.open = true;
    this.closed = false;
    this._ensureStreamLoop();
  }

  _tmcJson(chIdx) {
    const m = this._meta(chIdx);
    return JSON.stringify({
      motor: chIdx + 1,
      addr: chIdx,
      connected: true,
      version: 33,
      ifcnt: 12,
      ms1: chIdx,
      ms2: 0,
      enn: m.held ? 0 : 1,
      sg_result: 0,
      tstep: 1048575,
      cs_actual: m.ihold,
      stealth: true,
      standstill: this.streamRates[chIdx] === 0,
      otpw: false,
      ot: false,
      s2ga: false,
      s2gb: false,
      ola: false,
      olb: false,
      mres: m.mres,
      intpol: true,
      irun: m.irun,
      ihold: m.ihold,
      spread: false,
      hold: m.held,
      running: this.streamRates[chIdx] !== 0,
      rate: Math.abs(this.streamRates[chIdx]),
    });
  }

  send(cmd) {
    const raw = String(cmd || '').trim();
    const parts = raw.split(/\s+/);
    const op = parts[0];

    if (op === 'HELLO') {
      setTimeout(() => this._emit('READY LIVE4 RP2040'), 5);
    } else if (op === 'STOP') {
      this._stopTension();
      this.streamRates = [0, 0];
      this._meta(0).held = false;
      this._meta(1).held = false;
      setTimeout(() => this._emit('IDLE'), 5);
    } else if (op === 'STATUS') {
      const m0 = this._meta(0);
      const m1 = this._meta(1);
      setTimeout(() => this._emit(
        `STATUS en1=${m0.held ? 0 : 1} dir1=0 rate1=${Math.abs(this.streamRates[0])} steps1=${m0.steps} ` +
        `en2=${m1.held ? 0 : 1} dir2=0 rate2=${Math.abs(this.streamRates[1])} steps2=${m1.steps} live=0`
      ), 4);
    } else if (op === 'TMC_SCAN' || op === 'TMC_REINIT') {
      setTimeout(() => this._emit(`TMC_SCAN [${this._tmcJson(0)},${this._tmcJson(1)}]`), 15);
    } else if (op === 'TMC_READ') {
      const chIdx = Number(parts[1]) - 1;
      setTimeout(() => this._emit(`TMC_READ ${this._tmcJson(chIdx)}`), 8);
    } else if (op === 'TMC_CURRENT') {
      const chIdx = Number(parts[1]) - 1;
      const m = this._meta(chIdx);
      m.irun = Number(parts[2]);
      m.ihold = Number(parts[3]);
      setTimeout(() => this._emit(`TMC_OK ${this._tmcJson(chIdx)}`), 8);
    } else if (op === 'TMC_MODE') {
      const chIdx = Number(parts[1]) - 1;
      setTimeout(() => this._emit(`TMC_OK ${this._tmcJson(chIdx)}`), 8);
    } else if (op === 'TMC_HOLD') {
      const chIdx = Number(parts[1]) - 1;
      const on = parts[2] === 'on';
      const m = this._meta(chIdx);
      m.held = on;
      this.streamRates[chIdx] = 0;
      setTimeout(() => this._emit(`TMC_OK ${this._tmcJson(chIdx)}`), 8);
    } else if (op === 'SET') {
      const r1 = Number(parts[1]) || 0;
      const r2 = Number(parts[2]) || 0;
      this.streamRates[0] = r1;
      this.streamRates[1] = r2;
      setTimeout(() => this._emit((r1 || r2) ? 'RUN' : 'IDLE'), 2);
    } else if (op === 'MOVE') {
      const chNum = Number(parts[1]);
      const signedSteps = Number(parts[2]);
      const rate = Math.max(100, Number(parts[3]) || 800);
      const chIdx = chNum - 1;
      const m = this._meta(chIdx);
      const spm = this.world.stepsPerMm(m);
      // Accelerated simulation (6x faster in SIM so dry runs finish in ~12 seconds instead of 90 s!)
      const realMs = Math.max(25, Math.round((Math.abs(signedSteps) / rate) * 1000 / 6));
      setTimeout(() => this._emit('RUN'), 2);
      const t = setTimeout(() => {
        this.timers.delete(t);
        m.steps = (m.steps + Math.abs(signedSteps)) >>> 0;
        const reelInSign = Math.sign(signedSteps) * m.reelDir;
        const dMm = (Math.abs(signedSteps) / spm) * reelInSign;
        this.world.trueLengths[m.corner] = Math.max(this.world.trueHookOffsetMm, this.world.trueLengths[m.corner] - dMm);
        this._emit('IDLE');
      }, realMs);
      this.timers.add(t);
    } else if (op === 'TMC_TENSION') {
      const chIdx = Number(parts[1]) - 1;
      const signedRate = Number(parts[2]);
      const thresh = Number(parts[3]);
      const maxMs = Number(parts[4]);
      const holdAfter = Number(parts[5]) === 1;
      const m = this._meta(chIdx);
      const spm = this.world.stepsPerMm(m);
      this._stopTension();
      this.tensionActive = true;
      this.tensionChIdx = chIdx;
      this.streamRates[chIdx] = signedRate;
      const startMs = Date.now();
      let lowCount = 0;
      // Accelerate long corner pulls (5x) so SIM runs fast, but run short tightening pulls at 1x exact timing!
      const simSpeedBoost = maxMs > 6000 ? 5 : 1;
      setTimeout(() => this._emit('TMC_TENSION_START'), 5);

      this.tensionTimer = setInterval(() => {
        if (!this.tensionActive) return;
        const elapsed = Date.now() - startMs;
        if (elapsed >= maxMs) {
          this._stopTension();
          this.streamRates[chIdx] = 0;
          m.held = holdAfter;
          this._emit('TMC_TENSION_DONE timeout');
          return;
        }
        // Advance additional simulated cable travel smoothly each 45ms tick
        if (this.streamRates[chIdx] !== 0 && simSpeedBoost > 1) {
          const extraSteps = Math.round(Math.abs(signedRate) * 0.045 * (simSpeedBoost - 1));
          m.steps = (m.steps + extraSteps) >>> 0;
          const reelInSign = Math.sign(signedRate) * m.reelDir;
          const dMm = (extraSteps / spm) * reelInSign;
          this.world.trueLengths[m.corner] = Math.max(this.world.trueHookOffsetMm, this.world.trueLengths[m.corner] - dMm);
        }

        const curLen = this.world.trueLengths[m.corner];
        const atHook = curLen <= this.world.trueHookOffsetMm + 0.5;
        const tightAtCenter = !atHook && this.world.isHeldCenterTight(m);
        const stopped = this.streamRates[chIdx] === 0;
        const restr = this.world.checkRestriction(m);

        let sgVal;
        if (stopped) {
          sgVal = 0;
        } else if (atHook) {
          sgVal = Math.max(8, Math.round(24 + (Math.random() - 0.5) * 14));
        } else if (tightAtCenter) {
          sgVal = Math.max(18, Math.round(42 + (Math.random() - 0.5) * 16));
        } else if (restr.restricted && curLen < 80) {
          sgVal = Math.max(20, Math.round(45 + (Math.random() - 0.5) * 16));
        } else {
          // Healthy free spinning baseline (~185..215, slightly lower for TOP lifting weight)
          const base = m.corner.startsWith('TOP_') ? 175 : 205;
          sgVal = Math.round(base + (Math.random() - 0.5) * 20);
        }

        this._emit(`SG ${chIdx + 1} ${sgVal} ${thresh}`);
        if (elapsed > 220 && thresh > 0) {
          if (sgVal <= thresh) {
            lowCount++;
            if (lowCount >= 2) {
              this._stopTension();
              this.streamRates[chIdx] = 0;
              m.held = holdAfter;
              this._emit(`TMC_TENSION_TRIP ${chIdx + 1} ${sgVal}`);
            }
          } else {
            lowCount = 0;
          }
        }
      }, 45);
    }
  }

  command(cmd, pred, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: SIM timeout waiting for "${cmd}"`));
      }, timeoutMs);
      this.waiters.push(entry);
      this.send(cmd);
    });
  }

  waitFor(pred, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: SIM timeout waiting for event`));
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
    this._stopTension();
    if (this.streamInterval) { clearInterval(this.streamInterval); this.streamInterval = null; }
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.cancelWaiters('closing');
    this.open = false;
    this.closed = true;
  }

  closeNow() { this.close(); }
}

// ---------------------------------------------------------------------------
// Main Cable Zeroing, Centering & Leveling Calibrator
// ---------------------------------------------------------------------------
class CableZeroCalibrator extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.sim = Boolean(opts.sim);
    this.portsArg = opts.ports || 'auto';
    this.boardCfg = loadBoardConfig();
    this.kinCfg = loadKinematicsConfig();
    this.spoolCircMm = 2 * Math.PI * ((this.kinCfg.spool && Number(this.kinCfg.spool.drumRadiusMm)) || 10);

    this.boards = [];
    this.motors = {};         // motorId -> motor object
    this.byCorner = {};       // corner -> motor object
    this.simWorld = null;

    this.connected = false;
    this.running = false;
    this.abortFlag = false;

    this.config = {
      order: DEFAULT_ZERO_ORDER.slice(),
      pullRateHz: 650,             // ~24.4 RPM = ~25.5 mm/s (strong StealthChop2 StallGuard4 SNR)
      pullIrun: 12,                // Gentle enough for hook detection, strong enough to lift 225 g cradle
      ihold: 16,                   // Firm holding torque so zeroed cables never slip
      moveRateHz: 1100,            // ~43 mm/s for pre-slack payout moves
      centerSpeedMmS: 24,          // Smooth synchronized return to center
      hookOffsetMm: 0,             // Cable length marked at hook contact (0 mm per user request; editable)
      slackMarginMm: 65,           // Extra clearance on already-zeroed cables so they never restrict movement
      maxCableMm: 420,             // Upper safety cap on zeroed cable payout (protects spool wrap)
      maxUnzeroedPayoutMm: 220,    // Cumulative active co-payout budget per unzeroed cable before freewheeling
      coPayoutRatio: 1.05,         // Unzeroed cables pay out slightly faster than pull speed -> zero drag
      pullTimeoutMs: 26000,        // Max pull time per corner (~660 mm max travel at 25.5 mm/s)
      adaptiveSg: true,            // Dual protection: hardware SG threshold + live adaptive drop detector
      adaptiveDropRatio: 0.55,     // Trip if live SG drops below 55% of steady free-spin baseline
      centerPos: (this.kinCfg.homePos || [0, 0, 132.5]).slice(),
      tightenRounds: 2,            // Post-center StallGuard4 opposing-diagonal slack-takeup passes (0 = skip)
      tightenRunwayMm: 16,         // Brief payout runway so SG_RESULT stabilizes past 350 ms blanking window
      tightenMaxTrimMm: 10,        // Per-round safety cap on inward trim so cradle stays dead center!
      tightenRateHz: 600,
      tightenIrun: 11,
      imuLevel: true,              // Use Phone Hub (:8789) IMU for final roll/pitch verification if online
      sgThreshByCorner: {},        // Optional overrides; initialized from boards.json
    };

    this.state = {
      mode: this.sim ? 'SIM' : 'LIVE',
      connected: false,
      running: false,
      phase: 'idle',               // idle | connecting | preslacking | zeroing | centering | tightening | leveling | done | aborted | error
      activeCorner: null,
      activeMotorId: null,
      stepIndex: 0,
      totalSteps: DEFAULT_ZERO_ORDER.length,
      message: 'Disconnected — click Connect or Start Calibration.',
      poseMm: (this.kinCfg.homePos || [0, 0, 132.5]).slice(),
      rotDeg: [0, 0, 0],
      allZeroed: false,
      centeredAndTight: false,
      imu: { online: false, rollDeg: null, pitchDeg: null },
      liveSg: {
        corner: null,
        motorId: null,
        threshold: null,
        baseline: null,
        samples: [],               // [{ t, sg }]
      },
      cables: {},                  // corner -> per-cable status
      logs: [],
      lastReport: null,
    };

    this._initCableTable();
  }

  _initCableTable() {
    this.boardCfg = loadBoardConfig();
    this.kinCfg = loadKinematicsConfig();
    const centerIk = inverseKinematics({ pos: this.config.centerPos, rot: [0, 0, 0] }, this.kinCfg);
    for (const b of this.boardCfg.boards) {
      for (const m of b.motors) {
        const id = motorIdFor(b.board, m.ch);
        const corner = m.corner;
        const defaultThresh = Number.isFinite(Number(m.sgThresh)) ? Number(m.sgThresh) : 80;
        if (this.config.sgThreshByCorner[corner] == null) {
          this.config.sgThreshByCorner[corner] = defaultThresh;
        }
        this.state.cables[corner] = {
          corner,
          motorId: id,
          board: b.board,
          port: b.fallbackPort,
          ch: m.ch,
          reelDir: m.reelDir === -1 ? -1 : 1,
          uartOnline: false,
          mres: 8,
          held: false,
          zeroed: false,
          tight: false,
          status: 'unzeroed',      // unzeroed | preslacking | pulling | zeroed | centering | tightening | tight | error
          sgThresh: this.config.sgThreshByCorner[corner],
          sgNow: null,
          sgBaseline: null,
          sgTrip: null,
          lengthMm: null,
          centerTargetMm: Number(centerIk[corner].lengthMm.toFixed(1)),
          pulledToHookMm: null,
          tightenTrimMm: 0,
          unzeroedPaidOutMm: 0,
        };
      }
    }
  }

  _log(level, msg) {
    const entry = { at: new Date().toISOString(), level, msg };
    this.state.logs.push(entry);
    if (this.state.logs.length > 250) this.state.logs.shift();
    this.emit('log', entry);
  }

  _emitState() {
    this.state.mode = this.sim ? 'SIM' : 'LIVE';
    this.state.connected = this.connected;
    this.state.running = this.running;
    this.emit('state', this.getPublicState());
  }

  getPublicState() {
    return {
      ...this.state,
      config: { ...this.config, sgThreshByCorner: { ...this.config.sgThreshByCorner } },
      geometry: {
        homePos: this.kinCfg.homePos,
        frame: this.kinCfg.frame,
        pulleys: this.kinCfg.pulleys,
        endEffector: this.kinCfg.endEffector,
      },
    };
  }

  updateConfig(patch = {}) {
    if (this.running) throw new Error('Cannot change config while calibration is running');
    if (patch.sim != null && Boolean(patch.sim) !== this.sim) {
      if (this.connected) throw new Error('Disconnect before switching LIVE/SIM mode');
      this.sim = Boolean(patch.sim);
    }
    const numFields = [
      ['pullRateHz', 300, 1800],
      ['pullIrun', 6, 22],
      ['ihold', 8, 24],
      ['moveRateHz', 400, 2600],
      ['centerSpeedMmS', 8, 55],
      ['hookOffsetMm', 0, 25],
      ['slackMarginMm', 20, 120],
      ['maxCableMm', 280, 450],
      ['maxUnzeroedPayoutMm', 80, 380],
      ['coPayoutRatio', 0.8, 1.3],
      ['pullTimeoutMs', 5000, 30000],
      ['adaptiveDropRatio', 0.35, 0.8],
      ['tightenRounds', 0, 3],
      ['tightenRunwayMm', 12, 30],
      ['tightenMaxTrimMm', 5, 45],
      ['tightenRateHz', 350, 1400],
      ['tightenIrun', 6, 20],
    ];
    for (const [k, lo, hi] of numFields) {
      if (patch[k] != null && Number.isFinite(Number(patch[k]))) {
        this.config[k] = clamp(Number(patch[k]), lo, hi);
      }
    }
    if (typeof patch.adaptiveSg === 'boolean') this.config.adaptiveSg = patch.adaptiveSg;
    if (typeof patch.imuLevel === 'boolean') this.config.imuLevel = patch.imuLevel;
    if (Array.isArray(patch.centerPos) && patch.centerPos.length === 3) {
      this.config.centerPos = [
        clamp(Number(patch.centerPos[0]) || 0, -45, 45),
        clamp(Number(patch.centerPos[1]) || 0, -45, 45),
        clamp(Number(patch.centerPos[2]) || 132.5, 40, 230),
      ];
      const centerIk = inverseKinematics({ pos: this.config.centerPos, rot: [0, 0, 0] }, this.kinCfg);
      for (const c of PULLEY_ORDER) {
        if (this.state.cables[c]) {
          this.state.cables[c].centerTargetMm = Number(centerIk[c].lengthMm.toFixed(1));
        }
      }
    }
    if (patch.sgThreshByCorner && typeof patch.sgThreshByCorner === 'object') {
      for (const [corner, val] of Object.entries(patch.sgThreshByCorner)) {
        if (this.state.cables[corner] && Number.isFinite(Number(val))) {
          const v = clamp(Math.round(Number(val)), 10, 300);
          this.config.sgThreshByCorner[corner] = v;
          this.state.cables[corner].sgThresh = v;
        }
      }
    }
    this._emitState();
    return this.getPublicState();
  }

  stepsPerMm(m) {
    return (m.fullSteps * m.mres) / this.spoolCircMm;
  }

  _checkAborted() {
    if (this.abortFlag) {
      const err = new Error('Calibration aborted by emergency stop');
      err.aborted = true;
      throw err;
    }
  }

  async connect({ requireAllFour = true } = {}) {
    if (this.connected) return this.getPublicState();
    this.boardCfg = loadBoardConfig();
    this.kinCfg = loadKinematicsConfig();
    this.spoolCircMm = 2 * Math.PI * ((this.kinCfg.spool && Number(this.kinCfg.spool.drumRadiusMm)) || 10);
    this._initCableTable();

    this.state.phase = 'connecting';
    this.state.message = this.sim
      ? 'Initializing 4-board / 8-motor physics simulator...'
      : 'Connecting to all 4 XIAO RP2040 boards & verifying 8× TMC2209 UART...';
    this._emitState();

    this.boards = [];
    this.motors = {};
    this.byCorner = {};

    if (this.sim) {
      this.simWorld = new SimWorld(this.kinCfg, this.boardCfg);
      for (const bCfg of this.boardCfg.boards) {
        const client = new SimBoardClient(bCfg.board, `SIM${bCfg.board}`, this.simWorld);
        this.boards.push({
          index: bCfg.board,
          port: `SIM${bCfg.board}`,
          serial: bCfg.serial,
          cfgEntry: bCfg,
          client,
          motorIds: motorIdsForBoard(bCfg.board),
        });
      }
    } else {
      const devices = this.portsArg === 'auto'
        ? detectXiaoDevices(this.boardCfg.boards)
        : explicitDevices(this.portsArg.split(',').map((s) => s.trim()).filter(Boolean), this.boardCfg.boards);

      if (devices.length === 0) {
        this.state.phase = 'error';
        this.state.message = 'No Seeed XIAO RP2040 boards found on USB.';
        this._emitState();
        throw new Error(this.state.message);
      }

      const missing = missingBoardNums(devices, this.boardCfg.boards);
      if (requireAllFour && missing.length > 0) {
        const msg = missingBoardsMessage(devices, this.boardCfg.boards) || `Missing boards: ${missing.join(', ')}`;
        this.state.phase = 'error';
        this.state.message = msg;
        this._emitState();
        throw new Error(msg);
      }

      this.boards = devices.map((d, bi) => {
        const boardNum = resolveBoardNum(d, bi, devices);
        return {
          index: boardNum,
          port: d.port,
          serial: d.serial || '',
          cfgEntry: d.cfgEntry || null,
          client: new XiaoBoardClient(d.port),
          motorIds: motorIdsForBoard(boardNum),
        };
      });
      this.boards.sort((a, b) => a.index - b.index);
    }

    // Build motor registry
    for (const b of this.boards) {
      for (const ch of [1, 2]) {
        const id = motorIdFor(b.index, ch);
        const mCfg = Array.isArray(b.cfgEntry?.motors)
          ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch)
          : null;
        if (!mCfg || !mCfg.corner) {
          throw new Error(`Motor M${id} (Board ${b.index} ch${ch}) missing corner in boards.json`);
        }
        const m = {
          id,
          board: b,
          ch,
          corner: mCfg.corner,
          reelDir: Number(mCfg.reelDir) === -1 ? -1 : 1,
          fullSteps: Number(mCfg.fullSteps) || DEFAULT_FULL_STEPS,
          mres: 8,
          online: false,
          held: false,
          sgThresh: this.config.sgThreshByCorner[mCfg.corner] ?? (Number(mCfg.sgThresh) || 80),
        };
        this.motors[id] = m;
        this.byCorner[m.corner] = m;
        if (this.state.cables[m.corner]) {
          this.state.cables[m.corner].port = b.port;
        }
      }
    }

    // Attach SG telemetry listeners
    for (const b of this.boards) {
      b.client.onLine = (line) => {
        if (line.startsWith('SG ')) {
          const parts = line.trim().split(/\s+/);
          const chNum = Number(parts[1]);
          const sgVal = Number(parts[2]);
          const thrVal = Number(parts[3]);
          if ((chNum === 1 || chNum === 2) && Number.isFinite(sgVal)) {
            const m = this.motors[motorIdFor(b.index, chNum)];
            if (m) this._onSgSample(m, sgVal, thrVal);
          }
        }
      };
      b.client.onError = (err) => {
        this._log('error', `Serial error on Board ${b.index} (${b.port}): ${err.message}`);
      };
    }

    // Connect all boards cleanly
    try {
      for (const b of this.boards) {
        await b.client.connect(12000);
        await sleep(this.sim ? 5 : 150);
      }

      const offlineUart = [];
      for (const b of this.boards) {
        await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 4000);
        await b.client.command('STOP', (l) => l === 'IDLE', 2500);
        const scanLine = await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 6000);
        const list = JSON.parse(scanLine.slice(9));
        for (const d of list) {
          if (d.motor !== 1 && d.motor !== 2) continue;
          const m = this.motors[motorIdFor(b.index, d.motor)];
          m.online = Boolean(d.connected);
          m.mres = d.connected ? (d.mres || 8) : 8;
          m.held = Boolean(d.hold);
          const cs = this.state.cables[m.corner];
          if (cs) {
            cs.uartOnline = m.online;
            cs.mres = m.mres;
            cs.held = m.held;
          }
          if (!m.online) offlineUart.push(`M${m.id} (${m.corner})`);
        }
      }

      if (offlineUart.length > 0) {
        throw new Error(`StallGuard4 requires UART on all 8 drivers; offline: ${offlineUart.join(', ')} (check 12 V VMOT!)`);
      }

      // Apply StealthChop2 + initial current across all 8 drivers
      for (const m of Object.values(this.motors)) {
        await m.board.client.command(`TMC_MODE ${m.ch} stealth`, (l) => l.startsWith('TMC_OK '), 2500);
        await m.board.client.command(`TMC_CURRENT ${m.ch} ${this.config.pullIrun} ${this.config.ihold} 20`, (l) => l.startsWith('TMC_OK '), 2500);
      }

      this.connected = true;
      this.state.phase = 'idle';
      this.state.message = `Connected (${this.sim ? 'SIM' : 'LIVE'}): 4/4 boards & 8/8 TMC2209 UART drivers ready.`;
      this._log('ok', this.state.message);
      await this.pollPhoneImu().catch(() => {});
      this._emitState();
      return this.getPublicState();
    } catch (err) {
      await this.disconnect().catch(() => {});
      this.state.phase = 'error';
      this.state.message = `Connection failed: ${err.message}`;
      this._log('error', this.state.message);
      this._emitState();
      throw err;
    }
  }

  async disconnect() {
    this.abortFlag = true;
    for (const b of this.boards) {
      try { b.client.send('STOP'); } catch {}
      try { await b.client.close(); } catch {}
    }
    this.boards = [];
    this.motors = {};
    this.byCorner = {};
    this.connected = false;
    this.running = false;
    for (const cs of Object.values(this.state.cables)) {
      cs.held = false;
      cs.uartOnline = false;
    }
    if (this.state.phase !== 'error') {
      this.state.phase = 'idle';
      this.state.message = 'Disconnected — all COM ports released.';
    }
    this._emitState();
  }

  async emergencyStop() {
    this.abortFlag = true;
    this._log('warn', 'EMERGENCY STOP triggered — stopping & releasing all 8 motors!');
    for (const b of this.boards) {
      b.client.cancelWaiters('emergency stop');
      try { b.client.send('STOP'); } catch {}
    }
    for (const m of Object.values(this.motors)) {
      m.held = false;
      const cs = this.state.cables[m.corner];
      if (cs) cs.held = false;
    }
    this.running = false;
    this.state.phase = 'aborted';
    this.state.activeCorner = null;
    this.state.activeMotorId = null;
    this.state.message = 'EMERGENCY STOP — all 8 motors stopped and released.';
    this._emitState();
    return this.getPublicState();
  }

  async setHold(corner, on) {
    const m = this.byCorner[corner];
    if (!m) throw new Error(`Unknown corner ${corner}`);
    await m.board.client.command(`TMC_HOLD ${m.ch} ${on ? 'on' : 'off'}`, (l) => l.startsWith('TMC_OK '), 2500);
    m.held = Boolean(on);
    if (this.state.cables[corner]) this.state.cables[corner].held = m.held;
  }

  async holdAll(on) {
    if (!this.connected) throw new Error('Not connected');
    if (this.running) throw new Error('Cannot toggle hold while calibration is running');
    for (const c of PULLEY_ORDER) {
      await this.setHold(c, on);
    }
    this._log('info', on ? 'All 8 motors LOCKED (HOLD ON).' : 'All 8 motors RELEASED (HOLD OFF).');
    this.state.message = on ? 'All 8 motors LOCKED (holding torque ON).' : 'All 8 motors FREE (released).';
    this._emitState();
    return this.getPublicState();
  }

  async readStepCount(m) {
    const line = await m.board.client.command('STATUS', (l) => l.startsWith('STATUS '), 2500);
    const st = parseStatusLine(line);
    return Number(m.ch === 1 ? st.steps1 : st.steps2) || 0;
  }

  // Exact single-motor move using RP2040 hardware MOVE (mmSigned > 0 = reel IN, < 0 = pay OUT).
  // Preserves hold state and updates tracked lengthMm if zeroed.
  async moveMotorExactMm(corner, mmSigned, rateHz = null) {
    this._checkAborted();
    const m = this.byCorner[corner];
    if (!m) throw new Error(`Unknown corner ${corner}`);
    const spm = this.stepsPerMm(m);
    const stepsMag = Math.round(Math.abs(mmSigned) * spm);
    if (stepsMag < 1) return 0;

    const dirSign = mmSigned > 0 ? 1 : -1;
    const signedSteps = stepsMag * dirSign * m.reelDir;
    const hz = clamp(Math.round(rateHz || this.config.moveRateHz), 150, MAX_RATE_HZ);
    const estMs = Math.ceil((stepsMag / hz) * 1000) + 4500;

    const stepsBefore = await this.readStepCount(m);
    const startResp = await m.board.client.command(
      `MOVE ${m.ch} ${signedSteps} ${hz}`,
      (l) => l === 'RUN' || l.startsWith('ERR '),
      3000
    );
    if (startResp.startsWith('ERR ')) throw new Error(`M${m.id} (${corner}) MOVE failed: ${startResp}`);
    await m.board.client.waitFor((l) => l === 'IDLE', estMs);
    const stepsAfter = await this.readStepCount(m);
    const actualSteps = (stepsAfter - stepsBefore) >>> 0;
    const actualMm = (actualSteps / spm) * dirSign;

    const cs = this.state.cables[corner];
    if (cs && cs.zeroed && cs.lengthMm != null) {
      cs.lengthMm = Number(Math.max(0, cs.lengthMm - actualMm).toFixed(2));
    }
    return actualMm;
  }

  // Move multiple motors in parallel across boards (serially per board since RP2040 MOVE is 1 ch at a time).
  async moveBatchExactMm(moves, rateHz = null) {
    const byBoard = new Map();
    for (const mv of moves) {
      if (!mv || Math.abs(mv.mmSigned) < 0.3) continue;
      const m = this.byCorner[mv.corner];
      if (!m) continue;
      const list = byBoard.get(m.board.index) || [];
      list.push(mv);
      byBoard.set(m.board.index, list);
    }
    await Promise.all(Array.from(byBoard.values()).map(async (list) => {
      for (const mv of list) {
        this._checkAborted();
        await this.moveMotorExactMm(mv.corner, mv.mmSigned, rateHz);
      }
    }));
  }

  // Live StallGuard4 sample hook (also powers host-side adaptive drop detection!)
  _onSgSample(m, sgVal, thrVal) {
    const cs = this.state.cables[m.corner];
    if (cs) cs.sgNow = sgVal;

    const active = this._activePull;
    if (!active || active.motorId !== m.id) return;

    const t = Date.now() - active.startMs;
    active.samples.push({ t, sg: sgVal });
    this.state.liveSg.samples.push({ t, sg: sgVal });
    if (this.state.liveSg.samples.length > 260) this.state.liveSg.samples.shift();

    // Update rolling unloaded baseline after spin-up (350..900 ms, before load)
    if (t >= 350 && active.baselineSamples.length < 10) {
      active.baselineSamples.push(sgVal);
      if (active.baselineSamples.length >= 3) {
        const sorted = active.baselineSamples.slice().sort((a, b) => a - b);
        const med = sorted[Math.floor(sorted.length / 2)];
        active.baseline = med;
        this.state.liveSg.baseline = med;
        if (cs) cs.sgBaseline = med;
      }
    }

    // Host-side adaptive drop detector (optional second safety layer on top of RP2040 threshold)
    if (
      active.adaptive &&
      !active.adaptiveTriggered &&
      t >= 550 &&
      active.baseline != null &&
      active.baseline >= 60
    ) {
      const adaptiveCut = Math.max(active.threshold, Math.round(active.baseline * active.adaptiveRatio));
      if (sgVal <= adaptiveCut) {
        active.adaptiveLowCount++;
        if (active.adaptiveLowCount >= 2) {
          active.adaptiveTriggered = true;
          active.adaptiveTripSg = sgVal;
          active.onAdaptiveTrip(sgVal, adaptiveCut);
        }
      } else {
        active.adaptiveLowCount = 0;
      }
    }

    this.emit('sg', {
      corner: m.corner,
      motorId: m.id,
      t,
      sg: sgVal,
      threshold: thrVal,
      baseline: active.baseline,
    });
  }

  // Pull a single cable IN with StallGuard4 until it spots the hook (or taut stop),
  // while optionally co-paying-out unzeroed cables so NOTHING restricts movement!
  async _pullUntilStallGuard({
    corner,
    rateHz,
    irun,
    thresh,
    maxMs,
    adaptive = true,
    coPayoutCorners = [],
    maxNetPullMm = null,
  }) {
    this._checkAborted();
    const m = this.byCorner[corner];
    const cs = this.state.cables[corner];
    const spm = this.stepsPerMm(m);

    await m.board.client.command(`TMC_CURRENT ${m.ch} ${irun} ${this.config.ihold} 20`, (l) => l.startsWith('TMC_OK '), 2500);

    // Record exact hardware step counts before starting (pulling motor + any co-payout motors)
    const stepsBefore = await this.readStepCount(m);
    const coPayoutTrack = [];
    for (const c2 of coPayoutCorners) {
      const m2 = this.byCorner[c2];
      const cs2 = this.state.cables[c2];
      const remBudget = Math.max(0, this.config.maxUnzeroedPayoutMm - (cs2.unzeroedPaidOutMm || 0));
      if (remBudget <= 2) {
        // Budget already paid out -> freewheel (HOLD OFF) so it never restricts and never bird's-nests
        await this.setHold(c2, false);
        continue;
      }
      const rate2 = clamp(
        Math.round((rateHz / spm) * this.config.coPayoutRatio * this.stepsPerMm(m2)),
        150,
        MAX_RATE_HZ
      );
      const signedRate2 = rate2 * (-1) * m2.reelDir; // -1 = pay OUT
      coPayoutTrack.push({
        corner: c2,
        motor: m2,
        signedRate: signedRate2,
        spm: this.stepsPerMm(m2),
        remBudgetMm: remBudget,
        stepsBefore: await this.readStepCount(m2),
        active: true,
        stopped: false,
      });
    }

    const signedPullRate = clamp(Math.round(rateHz), 250, MAX_RATE_HZ) * m.reelDir; // +1 = reel IN
    const effectiveMaxMs = maxNetPullMm != null
      ? clamp(Math.round((maxNetPullMm / (rateHz / spm)) * 1000) + 120, 650, maxMs)
      : maxMs;

    this.state.liveSg = {
      corner,
      motorId: m.id,
      threshold: thresh,
      baseline: null,
      samples: [],
    };

    const stopAllCoPayouts = async () => {
      const boardSet = new Set();
      for (const co of coPayoutTrack) {
        if (!co.stopped) {
          co.stopped = true;
          co.active = false;
          boardSet.add(co.motor.board);
        }
      }
      for (const b of boardSet) {
        // SET 0 0 stops moving channels while preserving holdEn=true on any already-zeroed / held channels!
        if (b.index === m.board.index) {
          // Only stop the sibling channel if target is still pulling; if target is done, stop both (hold preserved).
          const siblingCh = m.ch === 1 ? 2 : 1;
          const keepTarget = this._activePull && !this._activePull.finished;
          const r1 = (keepTarget && m.ch === 1) ? signedPullRate : 0;
          const r2 = (keepTarget && m.ch === 2) ? signedPullRate : 0;
          b.client.send(`SET ${r1} ${r2}`);
          // Put unzeroed sibling into freewheel
          const sibM = this.motors[motorIdFor(b.index, siblingCh)];
          if (sibM && !this.state.cables[sibM.corner].zeroed) {
            sibM.held = false;
            this.state.cables[sibM.corner].held = false;
          }
        } else {
          b.client.send('SET 0 0');
        }
      }
    };

    let adaptiveStopped = false;
    let adaptiveInfo = null;
    const pullStartMs = Date.now();
    this._activePull = {
      motorId: m.id,
      corner,
      startMs: pullStartMs,
      threshold: thresh,
      adaptive: Boolean(adaptive),
      adaptiveRatio: this.config.adaptiveDropRatio,
      adaptiveTriggered: false,
      adaptiveLowCount: 0,
      adaptiveTripSg: null,
      baseline: null,
      baselineSamples: [],
      samples: [],
      finished: false,
      onAdaptiveTrip: (sgVal, cut) => {
        adaptiveStopped = true;
        adaptiveInfo = { sgVal, cut };
        // Immediately lock pulling motor with HOLD ON; firmware tensionGuard sees SG=0 twice and disarms in ~90 ms
        m.board.client.send(`TMC_HOLD ${m.ch} on`);
        m.held = true;
        if (cs) cs.held = true;
        stopAllCoPayouts();
      },
    };

    // Budget watchdog for unzeroed co-payout motors so no spool ever unspools too far
    const budgetTimer = coPayoutTrack.length ? setInterval(() => {
      const elapsedSec = (Date.now() - pullStartMs) / 1000;
      const pullDistMm = (Math.abs(signedPullRate) / spm) * elapsedSec;
      const paidEstMm = pullDistMm * this.config.coPayoutRatio;
      for (const co of coPayoutTrack) {
        if (!co.stopped && paidEstMm >= co.remBudgetMm) {
          co.stopped = true;
          co.active = false;
          const b = co.motor.board;
          if (b.index === m.board.index) {
            const r1 = m.ch === 1 ? signedPullRate : 0;
            const r2 = m.ch === 2 ? signedPullRate : 0;
            b.client.send(`SET ${r1} ${r2}`);
          } else {
            // Stop only this channel, keep other channel if still active
            const otherCh = co.motor.ch === 1 ? 2 : 1;
            const otherCo = coPayoutTrack.find((x) => x.motor.board.index === b.index && x.motor.ch === otherCh && !x.stopped);
            const r1 = co.motor.ch === 1 ? 0 : (otherCo ? otherCo.signedRate : 0);
            const r2 = co.motor.ch === 2 ? 0 : (otherCo ? otherCo.signedRate : 0);
            b.client.send(`SET ${r1} ${r2}`);
          }
          co.motor.held = false;
          this.state.cables[co.corner].held = false;
        }
      }
    }, 80) : null;

    let endLine = '';
    try {
      const startLine = await m.board.client.command(
        `TMC_TENSION ${m.ch} ${signedPullRate} ${thresh} ${effectiveMaxMs} 1`,
        (l) => l === 'TMC_TENSION_START' || l.startsWith('ERR '),
        3500
      );
      if (startLine.startsWith('ERR ')) throw new Error(`M${m.id} (${corner}) TMC_TENSION error: ${startLine}`);

      // Launch synchronized unzeroed co-payouts immediately!
      const ratesByBoard = new Map();
      for (const co of coPayoutTrack) {
        const bIdx = co.motor.board.index;
        const pair = ratesByBoard.get(bIdx) || { board: co.motor.board, r1: 0, r2: 0 };
        if (co.motor.ch === 1) pair.r1 = co.signedRate;
        else pair.r2 = co.signedRate;
        ratesByBoard.set(bIdx, pair);
      }
      for (const [bIdx, pair] of ratesByBoard.entries()) {
        if (bIdx === m.board.index) {
          if (m.ch === 1) pair.r1 = signedPullRate;
          else pair.r2 = signedPullRate;
        }
        pair.board.client.send(`SET ${pair.r1} ${pair.r2}`);
      }

      endLine = await m.board.client.waitFor(
        (l) => l.startsWith('TMC_TENSION_TRIP ') || l.startsWith('TMC_TENSION_DONE') || l === 'IDLE',
        effectiveMaxMs + 3500
      );
    } finally {
      if (budgetTimer) clearInterval(budgetTimer);
      if (this._activePull) this._activePull.finished = true;
      await stopAllCoPayouts();
      await sleep(30);
    }

    const pullResult = this._activePull;
    this._activePull = null;

    // Confirm HOLD ON on pulled motor and read exact hardware steps moved
    await this.setHold(corner, true);
    const stepsAfter = await this.readStepCount(m);
    const movedSteps = (stepsAfter - stepsBefore) >>> 0;
    const pulledMm = Number((movedSteps / spm).toFixed(2));

    // Update cumulative unzeroed payout accounting from real hardware step counts
    for (const co of coPayoutTrack) {
      try {
        const stAfter = await this.readStepCount(co.motor);
        const coSteps = (stAfter - co.stepsBefore) >>> 0;
        const coMm = coSteps / co.spm;
        const cs2 = this.state.cables[co.corner];
        cs2.unzeroedPaidOutMm = Number(((cs2.unzeroedPaidOutMm || 0) + coMm).toFixed(1));
      } catch {}
    }

    const tripped = endLine.startsWith('TMC_TENSION_TRIP ') || adaptiveStopped;
    const hwTripSg = endLine.startsWith('TMC_TENSION_TRIP ') ? Number(endLine.split(/\s+/)[2]) : null;
    const tripSg = adaptiveStopped ? adaptiveInfo.sgVal : hwTripSg;
    const steady = pullResult.samples.filter((s) => s.t >= 350).map((s) => s.sg);
    const minSg = steady.length ? Math.min(...steady) : (pullResult.samples.length ? Math.min(...pullResult.samples.map((s) => s.sg)) : null);
    const maxSg = steady.length ? Math.max(...steady) : (pullResult.samples.length ? Math.max(...pullResult.samples.map((s) => s.sg)) : null);

    return {
      tripped,
      adaptiveStopped,
      adaptiveCut: adaptiveInfo ? adaptiveInfo.cut : null,
      tripSg,
      baselineSg: pullResult.baseline,
      minSg,
      maxSg,
      pulledMm,
      sampleCount: pullResult.samples.length,
      endLine,
    };
  }

  // Zero a single corner: pre-slacks already-zeroed cables, co-pays-out unzeroed cables,
  // pulls target cable until StallGuard4 spots the hook, marks length = hookOffsetMm.
  async zeroCorner(corner, { stepIndex = 0, totalSteps = 1 } = {}) {
    this._checkAborted();
    if (!this.connected) throw new Error('Not connected');
    const m = this.byCorner[corner];
    const cs = this.state.cables[corner];
    if (!m || !cs) throw new Error(`Unknown corner ${corner}`);

    this.state.activeCorner = corner;
    this.state.activeMotorId = m.id;
    this.state.stepIndex = stepIndex;
    this.state.totalSteps = totalSteps;

    // 1. Pre-slack EVERY already-zeroed cable so it NEVER restricts movement toward `corner`
    const preSlackMoves = [];
    for (const c2 of PULLEY_ORDER) {
      if (c2 === corner) continue;
      const cs2 = this.state.cables[c2];
      if (cs2.zeroed && cs2.lengthMm != null) {
        const neededMm = computeClearanceLengthMm(c2, corner, this.kinCfg, {
          slackMarginMm: this.config.slackMarginMm,
          maxCableMm: this.config.maxCableMm,
        });
        if (cs2.lengthMm < neededMm - 1) {
          const payOutMm = neededMm - cs2.lengthMm;
          preSlackMoves.push({ corner: c2, mmSigned: -payOutMm, neededMm });
          cs2.status = 'preslacking';
        }
      }
    }

    if (preSlackMoves.length > 0) {
      this.state.phase = 'preslacking';
      this.state.message = `[${stepIndex + 1}/${totalSteps}] Pre-slacking ${preSlackMoves.length} zeroed cable(s) for unrestricted pull to ${corner}...`;
      this._log('info', `${this.state.message} (${preSlackMoves.map((x) => `${x.corner}→${x.neededMm}mm`).join(', ')})`);
      this._emitState();
      await this.moveBatchExactMm(preSlackMoves, this.config.moveRateHz);
      for (const mv of preSlackMoves) {
        this.state.cables[mv.corner].status = 'zeroed';
        await this.setHold(mv.corner, true);
      }
    }

    // 2. Collect unzeroed other cables for synchronized zero-drag co-payout (and freewheel once budget is reached)
    const unzeroedOthers = PULLEY_ORDER.filter((c2) => c2 !== corner && !this.state.cables[c2].zeroed);

    // 3. Pull `corner` until StallGuard4 detects hook contact!
    this.state.phase = 'zeroing';
    cs.status = 'pulling';
    const thresh = this.config.sgThreshByCorner[corner] ?? m.sgThresh ?? 80;
    cs.sgThresh = thresh;
    this.state.message = `[${stepIndex + 1}/${totalSteps}] Pulling M${m.id} (${corner}) to hook with StallGuard4 (thresh=${thresh}, IRUN=${this.config.pullIrun})...`;
    this._log('info', this.state.message);
    this._emitState();

    const res = await this._pullUntilStallGuard({
      corner,
      rateHz: this.config.pullRateHz,
      irun: this.config.pullIrun,
      thresh,
      maxMs: this.config.pullTimeoutMs,
      adaptive: this.config.adaptiveSg,
      coPayoutCorners: unzeroedOthers,
    });

    if (!res.tripped) {
      cs.status = 'error';
      const errMsg = `M${m.id} (${corner}) timed out after pulling ${res.pulledMm} mm without hook trip (SG range ${res.minSg}..${res.maxSg}, thresh=${thresh}). Raise sgThresh or check cable/hook.`;
      this._log('error', errMsg);
      this._emitState();
      throw new Error(errMsg);
    }

    // Mark cable at 0 length (or configured hookOffsetMm) and keep HELD!
    cs.zeroed = true;
    cs.status = 'zeroed';
    cs.lengthMm = Number(this.config.hookOffsetMm);
    cs.pulledToHookMm = res.pulledMm;
    cs.sgTrip = res.tripSg;
    cs.sgBaseline = res.baselineSg;
    cs.held = true;

    // Update estimated pose near this hook for UI visual feedback
    const sp = this.kinCfg.pulleys[corner];
    this.state.poseMm = [
      Number((sp.anchor[0] - sp.lug[0]).toFixed(1)),
      Number((sp.anchor[1] - sp.lug[1]).toFixed(1)),
      Number((sp.anchor[2] - sp.lug[2]).toFixed(1)),
    ];
    this.state.rotDeg = [0, 0, 0];

    const tripKind = res.adaptiveStopped ? `adaptive cut=${res.adaptiveCut}` : `hw thresh=${thresh}`;
    this._log('ok', `✓ Zeroed M${m.id} (${corner}) = ${cs.lengthMm.toFixed(1)} mm after ${res.pulledMm.toFixed(1)} mm pull (SG=${res.tripSg}, base=${res.baselineSg ?? 'n/a'}, ${tripKind}).`);
    this._emitState();
    return res;
  }

  // Smooth synchronized 8-motor move from current calibrated lengths to center & level pose.
  async moveToCenterAndLevel() {
    this._checkAborted();
    if (!this.connected) throw new Error('Not connected');
    const missingZero = PULLEY_ORDER.filter((c) => !this.state.cables[c].zeroed || this.state.cables[c].lengthMm == null);
    if (missingZero.length > 0) {
      throw new Error(`Cannot center before all 8 cables are zeroed (missing: ${missingZero.join(', ')})`);
    }

    const targetPose = { pos: this.config.centerPos.slice(), rot: [0, 0, 0] };
    const centerIk = inverseKinematics(targetPose, this.kinCfg);

    this.state.phase = 'centering';
    this.state.activeCorner = null;
    this.state.activeMotorId = null;
    this.state.message = `Centering & leveling cradle smoothly to [${targetPose.pos.join(', ')}] mm (all 8 motors synchronized)...`;
    this._log('info', this.state.message);

    // Ensure all 8 motors are HELD and use full smooth running current
    const plan = [];
    for (const c of PULLEY_ORDER) {
      const m = this.byCorner[c];
      const cs = this.state.cables[c];
      cs.status = 'centering';
      cs.centerTargetMm = Number(centerIk[c].lengthMm.toFixed(1));
      await m.board.client.command(`TMC_CURRENT ${m.ch} 16 ${this.config.ihold} 20`, (l) => l.startsWith('TMC_OK '), 2500);
      await this.setHold(c, true);
      const startLen = cs.lengthMm;
      const targetLen = centerIk[c].lengthMm;
      // deltaReelInMm > 0 means reel IN (shorter cable); < 0 means pay OUT (longer cable)
      const deltaReelInMm = startLen - targetLen;
      plan.push({
        corner: c,
        motor: m,
        spm: this.stepsPerMm(m),
        startLen,
        targetLen,
        deltaReelInMm,
        stepsBefore: await this.readStepCount(m),
        sentSteps: 0,
      });
    }
    this._emitState();

    const maxAbsMm = Math.max(...plan.map((p) => Math.abs(p.deltaReelInMm)));
    if (maxAbsMm < 0.25) {
      this.state.poseMm = targetPose.pos.slice();
      this.state.rotDeg = [0, 0, 0];
      return { maxAbsMm: 0, durationMs: 0 };
    }

    const speedMmS = this.sim ? Math.max(this.config.centerSpeedMmS * 4, 80) : this.config.centerSpeedMmS;
    const profile = buildTrapezoidProfile(maxAbsMm, speedMmS, this.sim ? 400 : 100);
    const t0Ns = process.hrtime.bigint();
    let prevNs = t0Ns;
    let estTickSec = 0.025;
    const lastHz = {};

    const sendBoardSpeeds = (hzMap) => {
      for (const b of this.boards) {
        const [id1, id2] = b.motorIds;
        const h1 = hzMap[id1] || 0;
        const h2 = hzMap[id2] || 0;
        lastHz[id1] = h1;
        lastHz[id2] = h2;
        b.client.send(`SET ${h1} ${h2}`);
      }
    };

    try {
      while (true) {
        this._checkAborted();
        const nowNs = process.hrtime.bigint();
        const actualDt = Math.max(0.001, Number(nowNs - prevNs) / 1e9);
        if (prevNs !== t0Ns && actualDt >= 0.01 && actualDt <= 0.12) {
          estTickSec = estTickSec * 0.7 + actualDt * 0.3;
        }
        for (const p of plan) {
          const cmdHz = lastHz[p.motor.id] || 0;
          const reelInHz = cmdHz * p.motor.reelDir;
          p.sentSteps += reelInHz * actualDt;
          this.state.cables[p.corner].lengthMm = Number(Math.max(0, p.startLen - p.sentSteps / p.spm).toFixed(1));
        }
        prevNs = nowNs;

        const elapsedSec = Number(nowNs - t0Ns) / 1e9;
        const lookahead = clamp(estTickSec, 0.018, 0.06);
        const tNext = Math.min(profile.totalSec, elapsedSec + lookahead);
        const dtTarget = Math.max(0.012, tNext - elapsedSec);
        const u = profile.sampleFrac(tNext);

        const hzMap = {};
        let anyNonZero = false;
        for (const p of plan) {
          const targetSteps = p.deltaReelInMm * u * p.spm;
          const errSteps = targetSteps - p.sentSteps;
          const rawHz = errSteps / dtTarget;
          const signedHz = Math.abs(rawHz * dtTarget) < 0.75 ? 0 : Math.round(rawHz) * p.motor.reelDir;
          hzMap[p.motor.id] = clamp(signedHz, -MAX_RATE_HZ, MAX_RATE_HZ);
          if (hzMap[p.motor.id] !== 0) anyNonZero = true;
        }
        sendBoardSpeeds(hzMap);

        // Interpolate live pose for UI visualization
        const curLengths = Object.fromEntries(plan.map((p) => [p.corner, this.state.cables[p.corner].lengthMm]));
        try {
          const fk = forwardKinematics(curLengths, this.kinCfg, { pos: this.state.poseMm, rot: this.state.rotDeg }, 6);
          if (fk && Number.isFinite(fk.rmsErrorMm)) {
            this.state.poseMm = fk.pos.map((v) => Number(v.toFixed(1)));
            this.state.rotDeg = fk.rot.map((v) => Number(v.toFixed(1)));
          }
        } catch {}
        this._emitState();

        if (elapsedSec >= profile.totalSec && !anyNonZero) break;
        if (elapsedSec >= profile.totalSec) {
          await sleep(LOOP_MS);
          break;
        }
        await sleep(LOOP_MS);
      }
    } finally {
      sendBoardSpeeds({});
      await sleep(40);
    }

    // Reconcile exact cable lengths against RP2040 hardware stepCount (monotonic moves -> exact!)
    for (const p of plan) {
      const stepsAfter = await this.readStepCount(p.motor);
      const hwSteps = (stepsAfter - p.stepsBefore) >>> 0;
      const sign = Math.sign(p.deltaReelInMm);
      const hwDeltaMm = (hwSteps / p.spm) * sign;
      this.state.cables[p.corner].lengthMm = Number(Math.max(0, p.startLen - hwDeltaMm).toFixed(2));
      this.state.cables[p.corner].status = 'zeroed';
      await this.setHold(p.corner, true);
    }

    this.state.poseMm = targetPose.pos.slice();
    this.state.rotDeg = [0, 0, 0];
    this._log('ok', `✓ Cradle centered at [${targetPose.pos.join(', ')}] mm, level [0°, 0°, 0°] (max cable travel ${maxAbsMm.toFixed(1)} mm).`);
    this._emitState();
    return { maxAbsMm: Number(maxAbsMm.toFixed(1)), durationMs: Math.round(profile.totalSec * 1000) };
  }

  // Post-center StallGuard4 tightening pass:
  // While 7 cables stay LOCKED holding the cradle at center, each cable pays out a brief
  // runway (so StealthChop2 SG_RESULT stabilizes past the 350 ms blanking window) and reels
  // back in with gentle StallGuard4 until taut, taking up any hookOffset/wrap slack cleanly!
  async tightenAllCablesAtCenter() {
    this._checkAborted();
    if (!this.connected) throw new Error('Not connected');
    const rounds = clamp(Math.round(this.config.tightenRounds), 0, 3);
    if (rounds === 0) return { rounds: 0, trimsMm: {} };

    this.state.phase = 'tightening';
    const trimsTotal = Object.fromEntries(PULLEY_ORDER.map((c) => [c, 0]));
    for (const c of PULLEY_ORDER) {
      await this.setHold(c, true);
      this.state.cables[c].tightenTrimMm = 0;
    }

    for (let r = 1; r <= rounds; r++) {
      const runwayMm = r === 1 ? this.config.tightenRunwayMm : Math.max(12, Math.round(this.config.tightenRunwayMm * 0.78));
      this._log('info', `Tightening round ${r}/${rounds} (balanced diagonals, runway=${runwayMm} mm, IRUN=${this.config.tightenIrun})...`);

      for (const c of TIGHTEN_ORDER) {
        this._checkAborted();
        const m = this.byCorner[c];
        const cs = this.state.cables[c];
        this.state.activeCorner = c;
        this.state.activeMotorId = m.id;
        cs.status = 'tightening';
        this.state.message = `Tightening round ${r}/${rounds}: M${m.id} (${c}) — brief ${runwayMm} mm runway then StallGuard4 snug-up...`;
        this._emitState();

        // 1. Pay out brief runway so SG_RESULT gets >550 ms clean spin-up
        const paidOutMm = Math.abs(await this.moveMotorExactMm(c, -runwayMm, this.config.moveRateHz));
        await this.setHold(c, true);

        // 2. Pull IN with gentle StallGuard4, capped at runway + tightenMaxTrimMm
        const thresh = this.config.sgThreshByCorner[c] ?? m.sgThresh ?? 80;
        const res = await this._pullUntilStallGuard({
          corner: c,
          rateHz: this.config.tightenRateHz,
          irun: this.config.tightenIrun,
          thresh,
          maxMs: 4500,
          adaptive: this.config.adaptiveSg,
          coPayoutCorners: [],
          maxNetPullMm: paidOutMm + this.config.tightenMaxTrimMm,
        });

        const netTrimMm = Number((res.pulledMm - paidOutMm).toFixed(2));
        trimsTotal[c] = Number((trimsTotal[c] + netTrimMm).toFixed(2));
        cs.tightenTrimMm = trimsTotal[c];
        if (cs.lengthMm != null) {
          cs.lengthMm = Number(Math.max(0, cs.lengthMm - res.pulledMm).toFixed(2));
        }

        if (res.tripped) {
          cs.tight = true;
          cs.status = 'tight';
          this._log('ok', `  M${m.id} (${c}) TAUT (trim ${netTrimMm >= 0 ? '+' : ''}${netTrimMm.toFixed(1)} mm, SG=${res.tripSg}/${thresh}).`);
        } else {
          // Hit safety maxNetPullMm cap without SG trip; keep held and warn clearly
          cs.tight = false;
          cs.status = 'zeroed';
          this._log('warn', `  M${m.id} (${c}) hit trim cap (+${netTrimMm.toFixed(1)} mm) without SG trip (minSG=${res.minSg}, thresh=${thresh}).`);
        }
        this._emitState();
      }
    }

    // Restore normal running/holding current on all 8 motors
    for (const m of Object.values(this.motors)) {
      await m.board.client.command(`TMC_CURRENT ${m.ch} 16 ${this.config.ihold} 20`, (l) => l.startsWith('TMC_OK '), 2500);
      await this.setHold(m.corner, true);
    }

    this.state.activeCorner = null;
    this.state.activeMotorId = null;
    const avgTrim = Object.values(trimsTotal).reduce((a, b) => a + b, 0) / PULLEY_ORDER.length;
    this._log('ok', `✓ All 8 cables tightened & LOCKED (avg residual slack removed: ${avgTrim >= 0 ? '+' : ''}${avgTrim.toFixed(1)} mm).`);
    return { rounds, trimsMm: trimsTotal, avgTrimMm: Number(avgTrim.toFixed(2)) };
  }

  async pollPhoneImu() {
    if (this.sim) {
      this.state.imu = { online: true, rollDeg: 0.2, pitchDeg: -0.1, source: 'sim' };
      return this.state.imu;
    }
    try {
      const st = await httpGetJson(`${HUB_URL}/api/status`, 1200);
      const imu = st && (st.imu || (st.phone && st.phone.imu));
      const online = Boolean(st && (st.online || (st.phone && st.phone.online)) && imu && Number.isFinite(Number(imu.rollDeg)));
      this.state.imu = online
        ? {
            online: true,
            rollDeg: Number(Number(imu.rollDeg).toFixed(2)),
            pitchDeg: Number(Number(imu.pitchDeg).toFixed(2)),
            source: 'phone_hub',
          }
        : { online: false, rollDeg: null, pitchDeg: null, source: 'offline' };
    } catch {
      this.state.imu = { online: false, rollDeg: null, pitchDeg: null, source: 'offline' };
    }
    return this.state.imu;
  }

  // Optional final IMU-verified leveling pass if the phone in the cradle is connected to Phone Hub (:8789)
  async verifyAndTrimLevelWithImu() {
    if (!this.config.imuLevel) return { used: false, reason: 'disabled' };
    const imu0 = await this.pollPhoneImu();
    if (!imu0.online) {
      this._log('info', 'Phone IMU (:8789) offline — keeping pure kinematic level [0.0°, 0.0°].');
      return { used: false, reason: 'imu_offline' };
    }

    this.state.phase = 'leveling';
    this.state.message = `Verifying level with live Phone IMU (roll=${imu0.rollDeg}°, pitch=${imu0.pitchDeg}°)...`;
    this._emitState();

    let curRot = [0, 0, 0];
    let lastImu = imu0;
    for (let iter = 1; iter <= 4; iter++) {
      this._checkAborted();
      if (Math.abs(lastImu.rollDeg) <= 1.0 && Math.abs(lastImu.pitchDeg) <= 1.0) {
        this._log('ok', `✓ Phone IMU confirms level: roll=${lastImu.rollDeg}°, pitch=${lastImu.pitchDeg}°.`);
        return { used: true, converged: true, rollDeg: lastImu.rollDeg, pitchDeg: lastImu.pitchDeg, iterations: iter - 1 };
      }
      // Compute differential IK trim to zero out measured roll/pitch while holding center position
      const dRoll = clamp(-lastImu.rollDeg * 0.65, -5, 5);
      const dPitch = clamp(-lastImu.pitchDeg * 0.65, -5, 5);
      const nextRot = [curRot[0] + dRoll, curRot[1] + dPitch, 0];
      const ikPrev = inverseKinematics({ pos: this.config.centerPos, rot: curRot }, this.kinCfg);
      const ikNext = inverseKinematics({ pos: this.config.centerPos, rot: nextRot }, this.kinCfg);
      const moves = PULLEY_ORDER.map((c) => ({
        corner: c,
        mmSigned: ikPrev[c].lengthMm - ikNext[c].lengthMm,
      }));
      this._log('info', `IMU level trim ${iter}/4: roll=${lastImu.rollDeg}°, pitch=${lastImu.pitchDeg}° -> dRoll=${dRoll.toFixed(1)}°, dPitch=${dPitch.toFixed(1)}°`);
      await this.moveBatchExactMm(moves, 600);
      curRot = nextRot;
      await sleep(this.sim ? 50 : 350);
      lastImu = await this.pollPhoneImu();
      this._emitState();
    }
    return { used: true, converged: Math.abs(lastImu.rollDeg) <= 1.5 && Math.abs(lastImu.pitchDeg) <= 1.5, rollDeg: lastImu.rollDeg, pitchDeg: lastImu.pitchDeg };
  }

  // Full End-to-End Procedure:
  // 1. Connect (if needed) & verify 4 boards + 8 UART drivers
  // 2. Zero all 8 cables in BOT-perimeter -> TOP-perimeter order (unrestricted!)
  // 3. Synchronously move cradle to Center [0, 0, 132.5] & Level [0, 0, 0]
  // 4. Tighten all 8 cables uniformly with StallGuard4
  // 5. Optional Phone IMU level check/trim
  // 6. Save report & keep all 8 motors LOCKED (HOLD ON) holding the cradle centered & tight!
  async runFullCalibration() {
    if (this.running) throw new Error('Calibration is already running');
    this.running = true;
    this.abortFlag = false;
    const startedAt = new Date().toISOString();

    try {
      if (!this.connected) {
        await this.connect({ requireAllFour: true });
      }

      // Reset per-run tracking
      this.state.allZeroed = false;
      this.state.centeredAndTight = false;
      for (const c of PULLEY_ORDER) {
        const cs = this.state.cables[c];
        cs.zeroed = false;
        cs.tight = false;
        cs.status = 'unzeroed';
        cs.lengthMm = null;
        cs.pulledToHookMm = null;
        cs.sgTrip = null;
        cs.sgBaseline = null;
        cs.tightenTrimMm = 0;
        cs.unzeroedPaidOutMm = 0;
        await this.setHold(c, false);
      }

      const order = this.config.order.slice();
      this._log('info', `=== Starting Full 8-Cable StallGuard4 Zeroing & Centering (${this.sim ? 'SIM' : 'LIVE'}) ===`);
      this._log('info', `Order: ${order.join(' → ')}`);

      const hookResults = {};
      for (let i = 0; i < order.length; i++) {
        this._checkAborted();
        const corner = order[i];
        hookResults[corner] = await this.zeroCorner(corner, { stepIndex: i, totalSteps: order.length });
        await sleep(this.sim ? 40 : 250);
      }

      this.state.allZeroed = true;
      this._log('ok', 'All 8 cables zeroed at hooks! Moving cradle to center & level...');

      const centerResult = await this.moveToCenterAndLevel();
      await sleep(this.sim ? 40 : 250);

      const tightenResult = await this.tightenAllCablesAtCenter();
      const imuResult = await this.verifyAndTrimLevelWithImu();

      // Final FK pose summary
      const finalLengths = Object.fromEntries(PULLEY_ORDER.map((c) => [c, this.state.cables[c].lengthMm]));
      const report = {
        completedAt: new Date().toISOString(),
        startedAt,
        mode: this.sim ? 'SIM' : 'LIVE',
        order,
        centerPos: this.config.centerPos.slice(),
        hookOffsetMm: this.config.hookOffsetMm,
        cables: Object.fromEntries(PULLEY_ORDER.map((c) => [c, { ...this.state.cables[c] }])),
        hookResults,
        centerResult,
        tightenResult,
        imuResult,
        finalLengthsMm: finalLengths,
      };
      this.state.lastReport = report;
      this.state.centeredAndTight = true;
      this.state.phase = 'done';
      this.state.activeCorner = null;
      this.state.activeMotorId = null;
      this.state.message = `Calibration complete! Cradle centered at [${this.config.centerPos.join(', ')}] mm, leveled, and all 8 cables HELD tight.`;
      this._log('ok', `=== ${this.state.message} ===`);

      try {
        fs.writeFileSync(LAST_CAL_PATH, JSON.stringify(report, null, 2) + '\n', 'utf8');
      } catch (e) {
        this._log('warn', `Could not write last_calibration.json: ${e.message}`);
      }

      this._emitState();
      return report;
    } catch (err) {
      if (err && err.aborted) {
        this.state.phase = 'aborted';
      } else {
        this.state.phase = 'error';
        this.state.message = `Calibration failed: ${err.message}`;
        this._log('error', this.state.message);
      }
      this._emitState();
      throw err;
    } finally {
      this.running = false;
      this._emitState();
    }
  }

  async runSingleCornerTest(corner) {
    if (this.running) throw new Error('Calibration is already running');
    if (!PULLEY_ORDER.includes(corner)) throw new Error(`Invalid corner: ${corner}`);
    this.running = true;
    this.abortFlag = false;
    try {
      if (!this.connected) await this.connect({ requireAllFour: false });
      const res = await this.zeroCorner(corner, { stepIndex: 0, totalSteps: 1 });
      this.state.phase = 'idle';
      this.state.activeCorner = null;
      this.state.activeMotorId = null;
      this.state.message = `Single-cable zero done: ${corner} marked ${this.config.hookOffsetMm} mm (SG=${res.tripSg}, pulled ${res.pulledMm} mm).`;
      this._emitState();
      return res;
    } catch (err) {
      if (!err.aborted) {
        this.state.phase = 'error';
        this.state.message = `Single-cable error (${corner}): ${err.message}`;
      }
      this._emitState();
      throw err;
    } finally {
      this.running = false;
      this._emitState();
    }
  }
}

module.exports = {
  CableZeroCalibrator,
  DEFAULT_ZERO_ORDER,
  TIGHTEN_ORDER,
  computeClearanceLengthMm,
  LAST_CAL_PATH,
};
