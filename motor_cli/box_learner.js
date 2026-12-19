'use strict';

/**
 * CDPR Endless Expanding-Box Gyro + Visual Learner (`cdpr-learn`)
 *
 * Connects to the persistent phone hub (`http://127.0.0.1:8789`) — NEVER drops
 * your phone camera or gyroscope connection!
 *
 * Key upgrades:
 *   - Uses `sensor_math.js`:
 *       * Exact +10 mm (+1 cm) per-axis box growth across the FULL hook-bounded
 *         envelope (continues Z up to ~190 mm after X/Y hit ~90 mm!)
 *       * After completing the largest feasible box, shifts starting box +1 mm
 *         (+0.1 cm) per side (+2 mm full span) endlessly until stopped
 *       * Multi-sample fresh-sequence burst averaging (`imuSeq` / `visSeq`)
 *       * Signed empirical Jacobian (`dRoll, dPitch, dAcc, dAngle, dCenterY, dCrossX`)
 *       * Online 4-feature ridge-regression reeling correction learner per motor
 *   - Purely gyroscope + accelerometer + camera beam/`+` mark feedback
 *     (ZERO motor StallGuard/tension feedback used!)
 *   - Live ANSI HUD with Space=Pause, L=Apply Learned Corr, D=Open /learn Charts, Q=Quit
 *   - Safe auto-pause if live phone sensor stream drops
 *   - Streams `activeBox` & live progress to 3D viewer and `/learn` dashboard
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const {
  clamp,
  loadKinematicsConfig,
  inverseKinematics,
  StepSynchronizer,
} = require('./cdpr_kinematics');
const {
  median,
  readSensorSnapshot,
  averageSnapshots,
  sensorDelta,
  reactionScore,
  buildPassBoxSequence,
  ReelingModelLearner,
} = require('./sensor_math');

const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const BOARDS_CONFIG = path.join(__dirname, 'boards.json');
const DATA_LOG_PATH = path.join(__dirname, 'learning_data.jsonl');
const SUMMARY_PATH = path.join(__dirname, 'learning_summary.json');
const MAX_RATE_HZ = 36000;
const LOOP_MS = 40;
const DT = LOOP_MS / 1000;

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m',
};

function parseArgs(argv) {
  const opts = {
    hub: process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789',
    sim: false,
    maxBoxes: 0,      // 0 = endless!
    probeMm: 1.5,     // gentle gyro+vision micro-probe
    startMm: 20.0,    // starting box full size (2 cm)
    stepMm: 10.0,     // +1 cm per box in width, length, height
    startIncMm: 1.0,  // +0.1 cm (+1 mm) per side after each full pass
    settleMs: 220,
    applyCorr: false, // live learned compensation (toggle with L key)
    fresh: false,     // ignore existing learning_data.jsonl log
    help: false,
  };
  for (const a of argv) {
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--sim' || a === '--dry-run') opts.sim = true;
    else if (a === '--apply-corr') opts.applyCorr = true;
    else if (a === '--fresh') opts.fresh = true;
    else if (a.startsWith('--hub=')) opts.hub = a.slice(6).replace(/\/+$/, '');
    else if (a.startsWith('--max-boxes=')) opts.maxBoxes = Math.max(0, Number(a.slice(12)) || 0);
    else if (a.startsWith('--probe-mm=')) opts.probeMm = clamp(Number(a.slice(11)) || 1.5, 0.5, 4.0);
    else if (a.startsWith('--start-mm=')) opts.startMm = clamp(Number(a.slice(11)) || 20, 10, 60);
    else if (a.startsWith('--step-mm=')) opts.stepMm = clamp(Number(a.slice(10)) || 10, 2, 30);
    else if (a.startsWith('--settle-ms=')) opts.settleMs = clamp(Number(a.slice(12)) || 220, 80, 1000);
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const padR = (s, n) => { const str = String(s); return str.length >= n ? str.slice(0, n) : str + ' '.repeat(n - str.length); };
const padL = (s, n) => { const str = String(s); return str.length >= n ? str.slice(0, n) : ' '.repeat(n - str.length) + str; };
const fmtS = (v, d = 2) => (v >= 0 ? '+' : '') + Number(v || 0).toFixed(d);

async function fetchJson(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1200);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function postJson(url, data) {
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).catch(() => {});
}

// Capture a low-noise sensor reading averaged across `samples` fresh hub polls
async function captureSensorBurst(hubUrl, minAfterSeq = null, samples = 3, gapMs = 45, simFn = null) {
  if (simFn) return simFn();
  const collected = [];
  const deadline = Date.now() + Math.max(450, samples * gapMs * 3);
  while (collected.length < samples && Date.now() < deadline) {
    const raw = await fetchJson(`${hubUrl}/api/status`);
    if (raw) {
      const s = readSensorSnapshot(raw);
      const isFresh = minAfterSeq === null
        || (s.imuOk && s.imuSeq > minAfterSeq.imuSeq)
        || (s.visOk && s.visSeq > minAfterSeq.visSeq);
      if (isFresh || collected.length === 0) {
        collected.push(s);
      }
    }
    if (collected.length < samples) await sleep(gapMs);
  }
  return averageSnapshots(collected);
}

function detectXiaoDevices(boardMap) {
  const ps =
    '$p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass=\'Ports\' AND Present=True" | ' +
    'Select-Object @{N=\'Name\';E={$_.Name}},@{N=\'Id\';E={$_.DeviceID}}; ' +
    'if ($p) { $p | ConvertTo-Json -Compress } else { \'[]\' }';
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  const parsed = JSON.parse(raw.trim() || '[]');
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const seen = new Set();
  const found = [];
  for (const d of list) {
    const m = /\b(COM[1-9]\d*)\b/i.exec(d?.Name || '');
    const id = String(d?.Id || '');
    if (m && /VID_2E8A&PID_(000A|8042|010A|800A|810A)/i.test(id)) {
      const port = m[1].toUpperCase();
      if (seen.has(port)) continue;
      seen.add(port);
      const serial = id.split('\\').pop().toUpperCase();
      const entry =
        boardMap.find((e) => e.serial && e.serial.toUpperCase() === serial) ||
        boardMap.find((e) => e.fallbackPort && e.fallbackPort.toUpperCase() === port);
      found.push({ port, serial, boardNum: entry ? Number(entry.board) : null, cfgEntry: entry || null });
    }
  }
  found.sort((a, b) => (a.boardNum ?? 999) - (b.boardNum ?? 999) || Number(a.port.slice(3)) - Number(b.port.slice(3)));
  return found;
}

class XiaoClient {
  constructor(port) {
    this.port = port; this.proc = null; this.buf = ''; this.open = false; this.closed = false; this.waiters = []; this.onLine = null;
  }
  connect(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.closeNow(); reject(new Error(`Timed out opening ${this.port}.`)); }, timeoutMs);
      this.proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', BRIDGE_SCRIPT, '-Port', this.port], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc.stdout.setEncoding('utf8');
      this.proc.stdout.on('data', (chunk) => {
        this.buf += chunk;
        let nl;
        while ((nl = this.buf.indexOf('\n')) >= 0) {
          const raw = this.buf.slice(0, nl).trim();
          this.buf = this.buf.slice(nl + 1);
          if (!raw) continue;
          let evt; try { evt = JSON.parse(raw); } catch { continue; }
          if (evt.type === 'open') { this.open = true; clearTimeout(timer); resolve(); }
          else if (evt.type === 'rx') {
            for (let i = 0; i < this.waiters.length; i++) {
              if (this.waiters[i].pred(evt.line)) {
                const w = this.waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(evt.line); break;
              }
            }
            if (this.onLine) this.onLine(evt.line);
          } else if (evt.type === 'error') { clearTimeout(timer); if (!this.open) reject(new Error(`${this.port}: ${evt.message}`)); }
          else if (evt.type === 'closed') this.closed = true;
        }
      });
    });
  }
  send(cmd) { if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(`${cmd}\n`); }
  command(cmd, pred, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry); if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for ${cmd}`));
      }, timeoutMs);
      this.waiters.push(entry); this.send(cmd);
    });
  }
  async close() {
    if (this.closed || !this.proc) return;
    try { this.send('__CLOSE__'); this.proc.stdin.end(); } catch {}
    await new Promise((r) => { const t = setTimeout(() => { try { this.proc.kill(); } catch {} r(); }, 400); this.proc.once('exit', () => { clearTimeout(t); r(); }); });
  }
  closeNow() { if (!this.proc) return; try { this.send('__CLOSE_NOW__'); } catch {} try { this.proc.kill(); } catch {} }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const checkOnly=process.argv.includes('--check');
  const {read,tension}=require('./auto_calibrate');
  const trial=process.argv.includes('--tension-first');
  if(trial) opts.maxBoxes=1;
  async function observe() {
    const s=await fetchJson(opts.hub+'/api/status');
    const r=read(s);
    if(!r.pair || !r.widthPx || !Number.isFinite(r.gap) || !Number.isFinite(r.centerY))
      throw Error('Need two visible rails for tension feedback');
    return r;
  }
  if (opts.help) {
    console.log('Usage: cdpr-learn [--check] [--tension-first] [--sim] [--hub=http://127.0.0.1:8789] [--max-boxes=N] [--probe-mm=1.5] [--apply-corr] [--fresh]');
    console.log('');
    console.log('Endless expanding-box learner (gyro + accel + camera beam/+ mark ONLY; NO motor tension feedback).');
    console.log('Controls: Space=Pause/Resume  L=Apply Learned Corr  H=Center  D=Open /learn Charts  X=E-Stop  Q=Quit');
    return;
  }

  const kinCfg = loadKinematicsConfig();
  const boardConfig = JSON.parse(fs.readFileSync(BOARDS_CONFIG, 'utf8'));
  const center = [0, 0, (kinCfg.pulleys.BOT_FR.anchor[2] + kinCfg.pulleys.TOP_FR.anchor[2]) / 2];

  let boards = [];
  const motors = {};
  if (opts.sim) {
    boards = boardConfig.boards.map((b, bi) => ({
      index: Number(b.board || bi + 1), port: `SIM${bi + 1}`, serial: b.serial || `SIM${bi + 1}`,
      cfgEntry: b, client: { send() {}, close: async () => {}, closeNow() {} }, motorIds: [bi * 2 + 1, bi * 2 + 2],
    }));
  } else {
    const devices = detectXiaoDevices(boardConfig.boards);
    const faults=[];
    for(const d of devices) console.log(d.port,'->',d.boardNum ?? 'UNASSIGNED');
    for(const b of boardConfig.boards) {
      if(devices.filter(d=>d.boardNum===b.board).length!==1) faults.push('Verify board '+b.board+' USB mapping');
    }
    if(devices.length!==4 || devices.some(d=>!d.cfgEntry)) faults.push('Require four mapped boards');
    if(trial || checkOnly) {
      try { await observe(); } catch(e) {faults.push(e.message);}
    }
    if(faults.length) throw Error(faults.join(' / '));
    if(checkOnly) { console.log('Board and sensor check passed. No motor commands sent.'); return; }
    if (devices.length === 0) {
      throw new Error('No Seeed XIAO RP2040 boards found on USB (or COM ports busy). Run with --sim to test without hardware.');
    }
    boards = devices.map((d, bi) => ({
      index: d.boardNum ?? (bi + 1), port: d.port, serial: d.serial, cfgEntry: d.cfgEntry,
      client: new XiaoClient(d.port), motorIds: [bi * 2 + 1, bi * 2 + 2],
    }));
  }

  const pulleysByMotor = {};
  for (let bi = 0; bi < boards.length; bi++) {
    const b = boards[bi];
    for (let ch = 1; ch <= 2; ch++) {
      const id = bi * 2 + ch;
      const mCfg = Array.isArray(b.cfgEntry?.motors) ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch) : null;
      const pulley = mCfg?.corner || 'TOP_FR';
      pulleysByMotor[id] = pulley;
      motors[id] = {
        id, board: b, ch, cfg: mCfg,
        mres: (mCfg && mCfg.fixedMres) ? Number(mCfg.fixedMres) : 8,
        fullSteps: (mCfg && Number(mCfg.fullSteps)) || 200,
        reelDir: (mCfg && Number(mCfg.reelDir) === -1) ? -1 : 1,
        pulley,
        lastHz: 0,
      };
    }
  }

  const motorIds = Object.keys(motors).map(Number).sort((a, b) => a - b);

  if (!opts.sim) {
    if(new Set(Object.values(pulleysByMotor)).size!==8 || motorIds.some(id=>!motors[id].cfg?.dirVerified))
      throw Error('Verify all eight cable assignments and reel directions');
    // Open serial ports strictly sequentially (non-unique serial boards like COM14 first!)
    const openOrder = boards.slice().sort((a, b) => Number(/&/.test(b.serial)) - Number(/&/.test(a.serial)));
    for (const b of openOrder) await b.client.connect();
    await Promise.all(boards.map(async (b) => {
      for (let a = 1; a <= 4; a++) {
        try { await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 2000); break; } catch { await sleep(300); }
      }
      await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 3500);
      for (const id of b.motorIds) {
        await b.client.command(`TMC_HOLD ${motors[id].ch} on`, (l) => l.startsWith('TMC_OK '), 2000);
      }
    }));
  }

  const sync = new StepSynchronizer(kinCfg, motors, MAX_RATE_HZ);
  const learner = new ReelingModelLearner(motorIds, center, pulleysByMotor);
  let curPos = center.slice();
  sync.resetHome({ pos: curPos, rot: [0, 0, 0] });

  if (opts.fresh) {
    try { if (fs.existsSync(DATA_LOG_PATH)) fs.unlinkSync(DATA_LOG_PATH); } catch {}
    try { if (fs.existsSync(SUMMARY_PATH)) fs.unlinkSync(SUMMARY_PATH); } catch {}
  } else if (fs.existsSync(DATA_LOG_PATH)) {
    // Resume online regression model seamlessly from previously recorded corners!
    try {
      const lines = fs.readFileSync(DATA_LOG_PATH, 'utf8').trim().split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          const rec = JSON.parse(line);
          const scores = motorIds.map((id) => rec.motors?.[id]?.probeScore || 0).filter((v) => v > 0.01);
          const med = median(scores);
          learner.observeCorner(rec.posMm || center, rec.motors || {}, med, rec.passIdx || 1, rec.boxIdx || 1);
        } catch {}
      }
    } catch {}
  }

  const ui = {
    paused: false,
    stopping: false,
    estopped: false,
    applyCorr: opts.applyCorr,
    passIdx: 0,
    boxIdx: 0,
    totalBoxes: 0,
    boxDims: [0, 0, 0],
    cornerLabel: 'INIT',
    activeBox: null,
    lastMotorObs: {},
    status: opts.sim ? 'Simulation active' : 'Waiting for first corner...',
  };

  const sendSpeeds = (hzByMotor) => {
    for (const b of boards) {
      const [id1, id2] = b.motorIds;
      const h1 = hzByMotor[id1] || 0, h2 = hzByMotor[id2] || 0;
      motors[id1].lastHz = h1; motors[id2].lastHz = h2;
      if (!opts.sim && !ui.estopped) b.client.send(`SET ${h1} ${h2}`);
    }
  };

  const pushViewer = (calPatch = null) => {
    if(opts.sim) return;
    postJson(`${opts.hub}/api/robot`, {
      pos: curPos.slice(),
      bounds: kinCfg.bounds,
      pulleys: kinCfg.pulleys,
      activeBox: ui.activeBox,
      motors: motorIds.map((id) => ({ id, pulley: motors[id].pulley, hz: motors[id].lastHz || 0, held: !ui.estopped })),
    });
    if (calPatch) postJson(`${opts.hub}/api/calibration`, calPatch);
  };

  const renderHud = () => {
    if (!process.stdout.isTTY) return;
    const out = ['\x1b[H'];
    const modeTag = ui.stopping ? `${C.red}STOPPING${C.reset}`
      : (ui.paused ? `${C.yellow}PAUSED${C.reset}` : `${C.green}RUNNING${C.reset}`);
    const corrTag = ui.applyCorr ? `${C.green}ON (live clamp ±2.5mm)${C.reset}` : `${C.dim}OFF (learn-only)${C.reset}`;
    out.push(`${C.bold}CDPR ENDLESS EXPANDING-BOX LEARNER${C.reset}  [${opts.sim ? C.yellow + 'SIM' + C.reset : C.green + 'LIVE' + C.reset}]  [${modeTag}]  Learned Corr: ${corrTag}`);
    out.push(`${C.dim}${'─'.repeat(92)}${C.reset}`);
    out.push(
      `Pass ${C.cyan}${ui.passIdx}${C.reset}  ·  Box #${C.cyan}${ui.boxIdx}${C.reset} ` +
      `(${C.bold}${ui.boxDims.map((v) => v.toFixed(0)).join('×')} mm${C.reset})  ·  ` +
      `Corner ${C.yellow}${ui.cornerLabel}${C.reset}  ·  ` +
      `Total ${C.green}${learner.totalCorners}${C.reset} pts  ·  ` +
      `Pos [${curPos.map((v) => v.toFixed(1)).join(', ')}] mm`
    );
    out.push('');
    out.push(`${C.bold}Motor  Pulley   Score   Bias(mm)  CorrX    CorrY    CorrZ    Slack#  State${C.reset}`);
    for (const id of motorIds) {
      const st = learner.perMotor[id];
      const obs = ui.lastMotorObs[id] || {};
      const stateTxt = obs.looseness === 'slack' ? `${C.yellow}SLACK${C.reset}`
        : (obs.looseness === 'tight' ? `${C.red}TIGHT${C.reset}`
        : (obs.looseness === 'taut' ? `${C.green}TAUT${C.reset}` : `${C.dim}---${C.reset}`));
      out.push(
        `${padR('M' + id, 5)}  ${C.bold}${padR(st.pulley, 7)}${C.reset}  ${padL(st.avgScore.toFixed(2), 6)}  ` +
        `${padL(fmtS(st.biasMm, 2), 8)}  ${padL(fmtS(st.corrXPer100Mm, 1), 7)}  ` +
        `${padL(fmtS(st.corrYPer100Mm, 1), 7)}  ${padL(fmtS(st.corrZPer100Mm, 1), 7)}  ` +
        `${padL(st.slackCount, 6)}  ${stateTxt}`
      );
    }
    const ax = learner.axisStats;
    out.push(`${C.dim}${'─'.repeat(92)}${C.reset}`);
    out.push(`Slack rate by zone:  Z-lo=${(ax.zLow.slackRate * 100).toFixed(0)}%  Z-mid=${(ax.zMid.slackRate * 100).toFixed(0)}%  Z-hi=${(ax.zHigh.slackRate * 100).toFixed(0)}%  │  X-L=${(ax.xLeft.slackRate * 100).toFixed(0)}% X-R=${(ax.xRight.slackRate * 100).toFixed(0)}%  │  Y-F=${(ax.yFront.slackRate * 100).toFixed(0)}% Y-B=${(ax.yBack.slackRate * 100).toFixed(0)}%`);
    out.push(`${C.bold}Keys:${C.reset}  ${C.cyan}Space${C.reset}=Pause/Resume  ${C.cyan}L${C.reset}=Toggle Learned Corr  ${C.cyan}D${C.reset}=Open /learn Charts  ${C.cyan}H${C.reset}=Center  ${C.cyan}X${C.reset}=E-Stop  ${C.cyan}Q${C.reset}=Quit`);
    out.push(`${C.yellow}Status:${C.reset} ${ui.status}`);
    process.stdout.write(out.map((l) => l + '\x1b[K').join('\n') + '\x1b[J');
  };

  const waitWhilePaused = async () => {
    while (ui.paused && !ui.stopping && !ui.estopped) {
      sendSpeeds({});
      await sleep(120);
    }
  };

  const moveSmoothTo = async (targetPos, durationMs = 600) => {
    const steps = Math.max(4, Math.round(durationMs / LOOP_MS));
    const p0 = curPos.slice();
    let prevNs = process.hrtime.bigint();
    for (let k = 1; k <= steps && !ui.stopping && !ui.estopped; k++) {
      if (ui.paused) {
        await waitWhilePaused();
        prevNs = process.hrtime.bigint();
      }
      const nowNs = process.hrtime.bigint();
      sync.integrateElapsed(Number(nowNs - prevNs) / 1e9);
      prevNs = nowNs;
      const u = 0.5 - 0.5 * Math.cos((Math.PI * k) / steps);
      curPos = [
        p0[0] + (targetPos[0] - p0[0]) * u,
        p0[1] + (targetPos[1] - p0[1]) * u,
        p0[2] + (targetPos[2] - p0[2]) * u,
      ];
      // Temporarily add gentle learned per-motor reeling bias when L toggle is ON
      const res = sync.computeRatesForPose({ pos: curPos, rot: [0, 0, 0] }, DT);
      if (ui.applyCorr && learner.totalCorners >= 16) {
        for (const id of motorIds) {
          const corrMm = clamp(learner.predictCorrectionMm(id, curPos), -2.5, 2.5);
          const m = motors[id];
          const extraHz = Math.round(((corrMm * sync.stepsPerMm(id)) / Math.max(0.2, durationMs / 1000)) * 0.25) * m.reelDir;
          res.hzByMotor[id] = clamp((res.hzByMotor[id] || 0) + extraHz, -MAX_RATE_HZ, MAX_RATE_HZ);
        }
      }
      sendSpeeds(res.hzByMotor);
      pushViewer();
      await sleep(opts.sim ? 4 : LOOP_MS);
    }
    sync.zeroRates();
    sendSpeeds({});
  };

  const nudgeMotorMm = async (m, mmSigned) => {
    if (opts.sim || ui.estopped) return;
    const spm = sync.stepsPerMm(m.id);
    const steps = Math.round(Math.abs(mmSigned) * spm);
    const durationMs = clamp(Math.round(Math.abs(mmSigned) * 70), 120, 420);
    const hz = clamp(Math.round(steps / (durationMs / 1000)), 180, 14000) * (mmSigned >= 0 ? 1 : -1) * m.reelDir;
    m.board.client.send(`SET ${m.ch === 1 ? hz : 0} ${m.ch === 2 ? hz : 0}`);
    await sleep(durationMs);
    m.board.client.send('SET 0 0');
  };

  const shutdown = async () => {
    ui.stopping = true;
    sendSpeeds({});
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.pause();
      process.stdout.write('\x1b[?25h\n');
    }
    if (!opts.sim) {
      await Promise.all(boards.map(async (b) => { try { b.client.send('STOP'); await b.client.close(); } catch {} }));
    }
  };

  process.on('SIGINT', async () => { await shutdown(); process.exit(0); });
  process.on('SIGTERM', async () => { await shutdown(); process.exit(0); });

  if (process.stdin.isTTY) {
    process.stdout.write('\x1b[2J\x1b[H\x1b[?25l');
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      if (key === '\u0003' || key.toLowerCase() === 'q') {
        ui.stopping = true;
        ui.status = 'Finishing cleanly & returning to center...';
        renderHud();
      } else if (key === ' ') {
        ui.paused = !ui.paused;
        ui.status = ui.paused ? 'PAUSED — all 8 motors locked.' : 'Resumed learning.';
        renderHud();
      } else if (key.toLowerCase() === 'l') {
        ui.applyCorr = !ui.applyCorr;
        ui.status = ui.applyCorr ? 'Live learned reeling compensation ENABLED (clamped ±2.5mm).' : 'Switched to learn-only mode.';
        renderHud();
      } else if (key.toLowerCase() === 'd') {
        const url = `${opts.hub}/learn`;
        try { spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch {}
        ui.status = `Opened dashboard: ${url}`;
        renderHud();
      } else if (key.toLowerCase() === 'x') {
        ui.estopped = true;
        ui.stopping = true;
        for (const b of boards) { if (!opts.sim) b.client.send('STOP'); }
        ui.status = 'E-STOP — all motors RELEASED.';
        renderHud();
      } else if (key.toLowerCase() === 'h') {
        ui.paused = false;
        ui.status = 'Will re-center on next box tick.';
        renderHud();
      }
    });
  }

  // Simulated realistic physics generator (for --sim verification — models Z-up top cable looseness!)
  const makeSimSensor = (pos, probeMotorId = null) => {
    const zNorm = (pos[2] - center[2]) / 100.0;
    const isTop = probeMotorId ? String(motors[probeMotorId].pulley).startsWith('TOP_') : false;
    // Simulate realistic slackening of TOP cables near Z+ (and slight M4 slackness bias)
    const slackFactor = probeMotorId
      ? (probeMotorId === 4 ? 0.35 : (isTop && zNorm > 0.3 ? 0.52 : 1.0))
      : 1.0;
    const kick = probeMotorId ? (1.25 * slackFactor) : 0;
    return {
      imuOk: true, imuSeq: Date.now(),
      roll: (pos[0] * 0.02) + kick * (probeMotorId % 2 ? 1 : -1),
      pitch: (zNorm * 1.1) + kick * 0.45,
      yaw: 0, ax: 0, ay: 0, az: 9.81, gx: 0, gy: 0, gz: 9.81,
      visOk: true, visSeq: Date.now(),
      angleDeg: (pos[0] * 0.015) + kick * 0.35,
      centerY: 0.50 - zNorm * 0.14,
      topEdgeY: 0.40, botEdgeY: 0.60,
      widthPx: 128 + zNorm * 6,
      taperPx: pos[1] * 0.04,
      confidence: 1.0,
      crossOk: true, crossX: 0.50 - pos[0] * 0.004, crossY: 0.50,
    };
  };

  if (!process.stdout.isTTY) {
    console.log(`CDPR Endless Expanding-Box Learner started (${opts.sim ? 'SIM' : 'LIVE'})`);
    console.log(`  Hub: ${opts.hub} | Center: [${center.join(', ')}] mm | Dashboard: ${opts.hub}/learn`);
  }

  let tensionLog=[];
  if(trial && !opts.sim) {
    // Relative trial only. A fixed starting pose is not an absolute position measurement.
    const check=()=>{ if(ui.stopping || ui.estopped || ui.paused) throw Error('Tension trial interrupted'); };
    try {
      await tension(motorIds,async(id,round)=>{
        check();
        const a=await observe();
        check();
        if(a.spin>=2) throw Error('Wait for a stationary cradle');
        const m=motors[id],hz=Math.round(sync.stepsPerMm(id)*2.5)*m.reelDir;
        if(!Number.isFinite(hz) || !hz || Math.abs(hz)>14000) throw Error('Invalid reel rate');
        const start=Date.now();
        try {
          m.board.client.send('LIVE '+(m.ch===1?hz+' 0':'0 '+hz));
          await sleep(200);
        } finally { sendSpeeds({}); }
        check();
        await sleep(300);
        const b=await observe();
        check();
        if(b.at<=start+200 || b.imu<=start+200) throw Error('Missing post-pull samples');
        const plateau=Math.hypot(b.centerY-a.centerY,b.gap-a.gap)<b.w*.003 &&
          Math.max(Math.abs(b.roll-a.roll),Math.abs(b.pitch-a.pitch),Math.abs(b.yaw-a.yaw))<.18;
        const evidence=plateau && b.spin<2 && b.snapAt>=start && b.snapAt<=start+300;
        const entry={id,round,start,plateau,evidence,before:a,after:b};
        tensionLog.push(entry);
        fs.appendFileSync(path.join(__dirname,'tension_trials.jsonl'),JSON.stringify(entry)+'\n');
        return evidence;
      });
      check();
      await observe();
      check();
    } catch(e) {
      sendSpeeds({});
      await shutdown();
      throw e;
    }
  }
  const homeIk = inverseKinematics({ pos: center, rot: [0, 0, 0] }, kinCfg);

  outer:
  while (!ui.stopping && !ui.estopped) {
    ui.passIdx++;
    const boxes = buildPassBoxSequence(center, kinCfg, opts.startMm, opts.stepMm, ui.passIdx, opts.startIncMm);
    if (boxes.length === 0) {
      ui.status = 'No feasible boxes found for current kinematics bounds.';
      renderHud();
      break;
    }

    for (let bi = 0; bi < boxes.length; bi++) {
      if (ui.stopping || ui.estopped) break outer;
      const box = boxes[bi];
      ui.boxIdx = bi + 1;
      ui.totalBoxes++;
      ui.boxDims = [box.dx, box.dy, box.dz];

      if (!process.stdout.isTTY) {
        console.log(`[Pass ${ui.passIdx} · Box ${ui.boxIdx}/${boxes.length}] ${box.dx} × ${box.dy} × ${box.dz} mm (8 corners)`);
      }

      for (const c of box.corners) {
        if (ui.stopping || ui.estopped) break outer;
        await waitWhilePaused();

        ui.cornerLabel = c.label;
        ui.activeBox = { center, dimsMm: [box.dx, box.dy, box.dz], cornerIdx: c.idx, cornerLabel: c.label, passIdx: ui.passIdx, boxIdx: ui.boxIdx };
        ui.status = `Moving to ${c.label} [${c.pos.map((v) => v.toFixed(0)).join(', ')}] mm`;
        renderHud();

        if(trial && !opts.sim) {
          try { await observe(); } catch(e) { await shutdown(); throw e; }
        }
        await moveSmoothTo(c.pos, opts.sim ? 12 : 620);
        await sleep(opts.sim ? 2 : opts.settleMs);

        // Safety gate in LIVE mode: auto-pause if phone stream drops
        let baseSnap = await captureSensorBurst(opts.hub, null, opts.sim ? 1 : 3, 45, opts.sim ? () => makeSimSensor(c.pos, null) : null);
        if (!opts.sim && !baseSnap.imuOk && !baseSnap.visOk) {
          ui.paused = true;
          ui.status = 'Phone stream lost — auto-paused safely (holding torque). Press Space when back.';
          renderHud();
          await waitWhilePaused();
          baseSnap = await captureSensorBurst(opts.hub, null, 3, 45);
        }

        const ik = inverseKinematics({ pos: c.pos, rot: [0, 0, 0] }, kinCfg);
        const motorObs = {};
        const scores = [];

        for (const id of motorIds) {
          if (ui.stopping || ui.estopped) break outer;
          await waitWhilePaused();
          const m = motors[id];
          const b0 = opts.sim ? makeSimSensor(c.pos, null) : await captureSensorBurst(opts.hub, null, 2, 35);
          await nudgeMotorMm(m, +opts.probeMm);
          await sleep(opts.sim ? 1 : 120);
          const b1 = opts.sim
            ? makeSimSensor(c.pos, id)
            : await captureSensorBurst(opts.hub, { imuSeq: b0.imuSeq, visSeq: b0.visSeq }, 3, 40);
          await nudgeMotorMm(m, -opts.probeMm);

          const score = reactionScore(b0, b1);
          const delta = sensorDelta(b0, b1, opts.probeMm);
          scores.push(score);
          motorObs[id] = {
            pulley: m.pulley,
            targetLenMm: Number(ik[m.pulley].lengthMm.toFixed(2)),
            dLenMm: Number((ik[m.pulley].lengthMm - homeIk[m.pulley].lengthMm).toFixed(2)),
            probeScore: score,
            delta,
            looseness: 'unknown',
          };
        }

        const med = median(scores.filter((s) => s > 0.01));
        for (const id of motorIds) {
          const mo = motorObs[id];
          if (med > 0.08) {
            if (mo.probeScore < med * 0.55) mo.looseness = 'slack';
            else if (mo.probeScore > med * 1.45) mo.looseness = 'tight';
            else mo.looseness = 'taut';
          } else {
            mo.looseness = 'no-sensor';
          }
        }
        ui.lastMotorObs = motorObs;

        // Update real online ridge-regression reeling model
        learner.observeCorner(c.pos, motorObs, med, ui.passIdx, ui.boxIdx);

        const record = {
          ts: new Date().toISOString(),
          passIdx: ui.passIdx,
          boxIdx: ui.boxIdx,
          boxDimsMm: [box.dx, box.dy, box.dz],
          cornerIdx: c.idx,
          cornerLabel: c.label,
          posMm: c.pos.slice(),
          ...(trial ? {reference:'nominal center, unmeasured',tensionPulls:tensionLog.length,
            relativeMm:c.pos.map((v,i)=>v-center[i])} : {}),
          gyro: { roll: Number(baseSnap.roll.toFixed(2)), pitch: Number(baseSnap.pitch.toFixed(2)), yaw: Number(baseSnap.yaw.toFixed(1)) },
          accel: { ax: Number(baseSnap.ax.toFixed(2)), ay: Number(baseSnap.ay.toFixed(2)), az: Number(baseSnap.az.toFixed(2)) },
          vision: {
            ok: baseSnap.visOk,
            angleDeg: Number(baseSnap.angleDeg.toFixed(2)),
            centerY: Number(baseSnap.centerY.toFixed(4)),
            widthPx: Number(baseSnap.widthPx.toFixed(1)),
            taperPx: Number(baseSnap.taperPx.toFixed(2)),
            crossX: baseSnap.crossOk ? Number(baseSnap.crossX.toFixed(4)) : null,
          },
          motors: motorObs,
          appliedCorr: ui.applyCorr,
        };
        fs.appendFileSync(DATA_LOG_PATH, JSON.stringify(record) + '\n', 'utf8');

        const calMotors = {};
        for (const id of motorIds) {
          calMotors[id] = {
            id, pulley: motors[id].pulley,
            probeScore: motorObs[id].probeScore,
            trimmedMm: learner.perMotor[id].biasMm,
            status: motorObs[id].looseness === 'slack' ? 'slack' : (motorObs[id].looseness === 'tight' ? 'weak' : 'taut'),
          };
        }
        pushViewer({
          phase: 'learning',
          progress: Math.round(((c.idx + 1) / 8) * 100),
          message: `Pass ${ui.passIdx} · ${box.dx}×${box.dy}×${box.dz}mm · ${c.label} (${learner.totalCorners} pts)`,
          motors: calMotors,
        });
        renderHud();
      }

      // Record reeling evolution history & persist summary after every box
      learner.recordHistorySnapshot(ui.passIdx, ui.boxIdx, [box.dx, box.dy, box.dz]);
      const summary = learner.exportSummary(ui.passIdx, ui.totalBoxes, {
        currentBoxMm: [box.dx, box.dy, box.dz],
        dataFile: path.basename(DATA_LOG_PATH),
      });
      fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');

      if (opts.maxBoxes > 0 && ui.totalBoxes >= opts.maxBoxes) {
        ui.status = `Reached --max-boxes=${opts.maxBoxes}. Returning to center & saving.`;
        break outer;
      }
    }
  }

  ui.activeBox = null;
  if (!ui.estopped) await moveSmoothTo(center, opts.sim ? 12 : 600);
  await shutdown();
  console.log(`Done. Visited ${learner.totalCorners} corners across ${ui.totalBoxes} boxes (saved to ${SUMMARY_PATH}).`);
}

main().catch((err) => {
  if (process.stdout.isTTY) process.stdout.write('\x1b[?25h\n');
  console.error('Error:', err.message);
  process.exit(1);
});
