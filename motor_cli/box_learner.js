'use strict';

/**
 * CDPR Endless Expanding-Box Gyro + Visual Learner (`cdpr-learn`)
 *
 * Connects to the persistent phone hub (`http://127.0.0.1:8789`) — NEVER drops
 * your phone camera or gyroscope connection!
 *
 * Behavior (exact expanding-box protocol):
 *   - Uses the phone cradle geometric center as the tracking point.
 *   - Same aspect ratio as the real robot hook-bounded workspace.
 *   - Visits and stops at all 8 corners of each box.
 *   - Grows the box by +10 mm (+1 cm) in width, length, and height each step.
 *   - After finishing the largest physically feasible box, increases the starting
 *     box size by +1 mm (+0.1 cm) on each side and repeats +10 mm steps endlessly
 *     until stopped (Q / Ctrl+C).
 *   - At every corner, records ONLY phone gyroscope, accelerometer, and camera beam
 *     measurements (NO motor StallGuard/tension data) to classify each cable's
 *     looseness / tightness and learn improved spool-reeling corrections.
 *
 * Output files (append-only, easy to plot or visualize later):
 *   - motor_cli/learning_data.jsonl   (1 JSON line per visited corner)
 *   - motor_cli/learning_summary.json (running statistics & suggested corrections)
 *
 * Usage:
 *   cdpr-learn [--sim] [--hub=http://127.0.0.1:8789] [--max-boxes=N] [--probe-mm=1.5]
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const {
  clamp,
  loadKinematicsConfig,
  inverseKinematics,
  checkPoseFeasible,
  StepSynchronizer,
} = require('./cdpr_kinematics');

const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const BOARDS_CONFIG = path.join(__dirname, 'boards.json');
const DATA_LOG_PATH = path.join(__dirname, 'learning_data.jsonl');
const SUMMARY_PATH = path.join(__dirname, 'learning_summary.json');
const MAX_RATE_HZ = 36000;
const LOOP_MS = 40;
const DT = LOOP_MS / 1000;

function parseArgs(argv) {
  const opts = {
    hub: process.env.CDPR_HUB_URL || 'http://127.0.0.1:8789',
    sim: false,
    maxBoxes: 0,      // 0 = endless!
    probeMm: 1.5,     // gentle gyro+vision micro-probe
    startMm: 20.0,    // initial box side length (2 cm)
    stepMm: 10.0,     // +1 cm per box in X, Y, Z
    startIncMm: 1.0,  // +0.1 cm (+1 mm) per side on starting box after each full pass
    settleMs: 220,
    help: false,
  };
  for (const a of argv) {
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--sim' || a === '--dry-run') opts.sim = true;
    else if (a.startsWith('--hub=')) opts.hub = a.slice(6).replace(/\/+$/, '');
    else if (a.startsWith('--max-boxes=')) opts.maxBoxes = Math.max(0, Number(a.slice(12)) || 0);
    else if (a.startsWith('--probe-mm=')) opts.probeMm = clamp(Number(a.slice(11)) || 1.5, 0.5, 4.0);
    else if (a.startsWith('--start-mm=')) opts.startMm = clamp(Number(a.slice(11)) || 20, 10, 60);
    else if (a.startsWith('--step-mm=')) opts.stepMm = clamp(Number(a.slice(10)) || 10, 2, 30);
    else if (a.startsWith('--settle-ms=')) opts.settleMs = clamp(Number(a.slice(12)) || 220, 80, 1000);
  }
  return opts;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function fetchJson(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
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
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  }).catch(() => {});
}

// Compute the 8 corners of a box centered at cradle geometric center `center`
// with full dimensions `[dx, dy, dz]` (mm)
function getBoxCorners(center, dx, dy, dz) {
  const hx = dx / 2, hy = dy / 2, hz = dz / 2;
  const [cx, cy, cz] = center;
  // Ordered cleanly to minimize travel between consecutive corners (Gray-code loop)
  const signs = [
    [-1, -1, -1], [+1, -1, -1], [+1, +1, -1], [-1, +1, -1],
    [-1, +1, +1], [+1, +1, +1], [+1, -1, +1], [-1, -1, +1],
  ];
  return signs.map(([sx, sy, sz], i) => ({
    idx: i,
    label: `${sz < 0 ? 'B' : 'T'}${sy < 0 ? 'F' : 'B'}${sx < 0 ? 'L' : 'R'}`,
    pos: [cx + sx * hx, cy + sy * hy, cz + sz * hz],
  }));
}

function boxAllCornersFeasible(center, dx, dy, dz, kinCfg) {
  const corners = getBoxCorners(center, dx, dy, dz);
  return corners.every((c) => checkPoseFeasible({ pos: c.pos, rot: [0, 0, 0] }, kinCfg).ok);
}

// Compute scalar gyro+vision response magnitude (NO motor StallGuard/tension data!)
function sensorReactionScore(before, after) {
  let score = 0;
  if (before.imuOk && after.imuOk) {
    score += Math.abs(after.roll - before.roll) * 1.4;
    score += Math.abs(after.pitch - before.pitch) * 1.4;
    score += Math.hypot(after.ax - before.ax, after.ay - before.ay, after.az - before.az) * 0.5;
  }
  if (before.visOk && after.visOk) {
    score += Math.abs(after.angleDeg - before.angleDeg) * 1.2;
    score += Math.abs(after.centerY - before.centerY) * 90.0;
    if (before.crossOk && after.crossOk) {
      score += Math.abs(after.crossX - before.crossX) * 60.0;
    }
  }
  return Number(score.toFixed(3));
}

function readSensor(snap) {
  if (!snap) {
    return { imuOk: false, roll: 0, pitch: 0, yaw: 0, ax: 0, ay: 0, az: 0, visOk: false, angleDeg: 0, centerY: 0.5, widthPx: 0, taperPx: 0, crossOk: false, crossX: 0.5 };
  }
  const v = snap.vision || {};
  const c = v.cross || {};
  return {
    imuOk: Boolean(snap.online),
    roll: Number(snap.latest?.roll) || 0,
    pitch: Number(snap.latest?.pitch) || 0,
    yaw: Number(snap.latest?.alpha) || 0,
    ax: Number(snap.latest?.ax) || 0,
    ay: Number(snap.latest?.ay) || 0,
    az: Number(snap.latest?.az) || 0,
    visOk: Boolean(v.ok),
    angleDeg: Number(v.angleDeg) || 0,
    centerY: Number(v.centerY) || 0.5,
    widthPx: Number(v.widthPx) || 0,
    taperPx: Number(v.taperPx) || 0,
    crossOk: Boolean(c.ok),
    crossX: Number(c.x) || 0.5,
  };
}

function detectXiaoDevices(boardMap) {
  const ps =
    '$p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass=\'Ports\' AND Present=True" | ' +
    'Select-Object @{N=\'Name\';E={$_.Name}},@{N=\'Id\';E={$_.DeviceID}}; ' +
    'if ($p) { $p | ConvertTo-Json -Compress } else { \'[]\' }';
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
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
  if (opts.help) {
    console.log('Usage: cdpr-learn [--sim] [--hub=http://127.0.0.1:8789] [--max-boxes=N] [--probe-mm=1.5]');
    console.log('Endless expanding-box learner using ONLY phone gyroscope + visual beam data.');
    console.log('Saves every corner to motor_cli/learning_data.jsonl & learning_summary.json.');
    return;
  }

  const kinCfg = loadKinematicsConfig();
  const boardConfig = JSON.parse(fs.readFileSync(BOARDS_CONFIG, 'utf8'));
  const center = [0, 0, (kinCfg.pulleys.BOT_FR.anchor[2] + kinCfg.pulleys.TOP_FR.anchor[2]) / 2]; // exact cradle geometric center

  // Connect to hardware (sequential COM14-first opener!) unless --sim
  let boards = [];
  const motors = {};
  if (opts.sim) {
    boards = boardConfig.boards.map((b, bi) => ({
      index: Number(b.board || bi + 1),
      port: `SIM${bi + 1}`,
      serial: b.serial || `SIM${bi + 1}`,
      cfgEntry: b,
      client: { send() {}, close: async () => {}, closeNow() {} },
      motorIds: [bi * 2 + 1, bi * 2 + 2],
    }));
  } else {
    const devices = detectXiaoDevices(boardConfig.boards);
    if (devices.length === 0) throw new Error('No Seeed XIAO RP2040 boards found. Close `cdpr` first so COM ports are free, or run with --sim.');
    boards = devices.map((d, bi) => ({
      index: d.boardNum ?? (bi + 1), port: d.port, serial: d.serial, cfgEntry: d.cfgEntry,
      client: new XiaoClient(d.port), motorIds: [bi * 2 + 1, bi * 2 + 2],
    }));
  }

  for (let bi = 0; bi < boards.length; bi++) {
    const b = boards[bi];
    for (let ch = 1; ch <= 2; ch++) {
      const id = bi * 2 + ch;
      const mCfg = Array.isArray(b.cfgEntry?.motors) ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch) : null;
      motors[id] = {
        id, board: b, ch, cfg: mCfg,
        mres: (mCfg && mCfg.fixedMres) ? Number(mCfg.fixedMres) : 8,
        fullSteps: (mCfg && Number(mCfg.fullSteps)) || 200,
        reelDir: (mCfg && Number(mCfg.reelDir) === -1) ? -1 : 1,
        pulley: mCfg?.corner || 'TOP_FR',
        lastHz: 0,
      };
    }
  }

  if (!opts.sim) {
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
  const motorIds = Object.keys(motors).map(Number).sort((a, b) => a - b);
  let curPos = center.slice();
  sync.resetHome({ pos: curPos, rot: [0, 0, 0] });

  const sendSpeeds = (hzByMotor) => {
    for (const b of boards) {
      const [id1, id2] = b.motorIds;
      const h1 = hzByMotor[id1] || 0, h2 = hzByMotor[id2] || 0;
      motors[id1].lastHz = h1; motors[id2].lastHz = h2;
      if (!opts.sim) b.client.send(`SET ${h1} ${h2}`);
    }
  };

  const pushViewerState = (calPatch) => {
    postJson(`${opts.hub}/api/robot`, {
      pos: curPos.slice(),
      bounds: kinCfg.bounds,
      pulleys: kinCfg.pulleys,
      motors: motorIds.map((id) => ({ id, pulley: motors[id].pulley, hz: motors[id].lastHz || 0, held: true })),
    });
    if (calPatch) postJson(`${opts.hub}/api/calibration`, calPatch);
  };

  const moveSmoothTo = async (targetPos, durationMs = 550) => {
    const steps = Math.max(4, Math.round(durationMs / LOOP_MS));
    const p0 = curPos.slice();
    let prevNs = process.hrtime.bigint();
    for (let k = 1; k <= steps && !stopping; k++) {
      const nowNs = process.hrtime.bigint();
      sync.integrateElapsed(Number(nowNs - prevNs) / 1e9);
      prevNs = nowNs;
      const u = 0.5 - 0.5 * Math.cos((Math.PI * k) / steps);
      curPos = [p0[0] + (targetPos[0] - p0[0]) * u, p0[1] + (targetPos[1] - p0[1]) * u, p0[2] + (targetPos[2] - p0[2]) * u];
      const res = sync.computeRatesForPose({ pos: curPos, rot: [0, 0, 0] }, DT);
      sendSpeeds(res.hzByMotor);
      pushViewerState();
      await sleep(opts.sim ? 5 : LOOP_MS);
    }
    sync.zeroRates();
    sendSpeeds({});
  };

  const nudgeMotorMm = async (m, mmSigned) => {
    if (opts.sim) return;
    const spm = sync.stepsPerMm(m.id);
    const steps = Math.round(Math.abs(mmSigned) * spm);
    const durationMs = clamp(Math.round(Math.abs(mmSigned) * 70), 120, 450);
    const hz = clamp(Math.round(steps / (durationMs / 1000)), 180, 14000) * (mmSigned >= 0 ? 1 : -1) * m.reelDir;
    m.board.client.send(`SET ${m.ch === 1 ? hz : 0} ${m.ch === 2 ? hz : 0}`);
    await sleep(durationMs);
    m.board.client.send('SET 0 0');
  };

  // Running summary statistics for learned looseness per motor
  const stats = {
    startedAt: new Date().toISOString(),
    passCount: 0,
    boxesCompleted: 0,
    cornersVisited: 0,
    perMotor: Object.fromEntries(motorIds.map((id) => [id, { id, pulley: motors[id].pulley, samples: 0, slackCount: 0, scoreSum: 0, avgScore: 0, suggestedTrimMm: 0 }])),
    dataFile: path.basename(DATA_LOG_PATH),
  };

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    sendSpeeds({});
    if (!opts.sim) {
      await Promise.all(boards.map(async (b) => { try { b.client.send('STOP'); await b.client.close(); } catch {} }));
    }
  };
  process.on('SIGINT', async () => { await shutdown(); process.exit(0); });
  process.on('SIGTERM', async () => { await shutdown(); process.exit(0); });

  console.log(`CDPR Endless Expanding-Box Learner started (${opts.sim ? 'SIM' : 'LIVE'})`);
  console.log(`  Hub:     ${opts.hub}`);
  console.log(`  Center:  [${center.join(', ')}] mm (phone cradle geometric center)`);
  console.log(`  Logging: ${DATA_LOG_PATH}`);
  console.log(`  Rule:    +${opts.stepMm}mm/box each axis -> after max box, start box +${opts.startIncMm}mm/side -> repeat forever`);

  let passIdx = 0;
  let totalBoxes = 0;
  // Base aspect ratio follows the real hook-bounded workspace (X: 225, Y: 320, Z: 270)
  const maxRef = 225;
  const ratio = [1.0, 320 / maxRef, 270 / maxRef];

  outer:
  while (!stopping) {
    passIdx++;
    // Each full pass shifts the starting box +0.1 cm (+1 mm) per side (+2 mm full dimension)
    let boxSize = opts.startMm + (passIdx - 1) * (opts.startIncMm * 2);
    let boxIdx = 0;

    // Wrap gently if starting size itself exceeds the max feasible box
    if (!boxAllCornersFeasible(center, boxSize * ratio[0], boxSize * ratio[1], boxSize * ratio[2], kinCfg)) {
      boxSize = opts.startMm;
    }

    while (!stopping) {
      const dx = Number((boxSize * ratio[0]).toFixed(1));
      const dy = Number((boxSize * ratio[1]).toFixed(1));
      const dz = Number((boxSize * ratio[2]).toFixed(1));
      if (!boxAllCornersFeasible(center, dx, dy, dz, kinCfg)) {
        break; // Reached biggest physically feasible box -> advance starting box +1mm/side!
      }

      boxIdx++;
      totalBoxes++;
      const corners = getBoxCorners(center, dx, dy, dz);
      console.log(`\n[Pass ${passIdx} · Box #${boxIdx}] Size ${dx} × ${dy} × ${dz} mm (8 corners)`);

      for (const c of corners) {
        if (stopping) break outer;
        await moveSmoothTo(c.pos, opts.sim ? 20 : 650);
        await sleep(opts.sim ? 5 : opts.settleMs);

        const baseSnap = readSensor(await fetchJson(`${opts.hub}/api/status`));
        const ik = inverseKinematics({ pos: c.pos, rot: [0, 0, 0] }, kinCfg);
        const homeIk = inverseKinematics({ pos: center, rot: [0, 0, 0] }, kinCfg);

        const motorObs = {};
        const scores = [];
        for (const id of motorIds) {
          if (stopping) break outer;
          const m = motors[id];
          const b0 = opts.sim ? baseSnap : readSensor(await fetchJson(`${opts.hub}/api/status`));
          await nudgeMotorMm(m, +opts.probeMm);
          await sleep(opts.sim ? 2 : 120);
          const b1 = opts.sim ? { ...b0, roll: b0.roll + 0.8 + (id % 2) * 0.2 } : readSensor(await fetchJson(`${opts.hub}/api/status`));
          await nudgeMotorMm(m, -opts.probeMm);
          const score = sensorReactionScore(b0, b1);
          scores.push(score);
          motorObs[id] = {
            pulley: m.pulley,
            targetLenMm: Number(ik[m.pulley].lengthMm.toFixed(2)),
            dLenMm: Number((ik[m.pulley].lengthMm - homeIk[m.pulley].lengthMm).toFixed(2)),
            probeScore: score,
            looseness: 'unknown',
          };
        }

        const med = median(scores.filter((s) => s > 0.01));
        for (const id of motorIds) {
          const mo = motorObs[id];
          if (med > 0.1) {
            if (mo.probeScore < med * 0.5) mo.looseness = 'slack';
            else if (mo.probeScore > med * 1.45) mo.looseness = 'tight';
            else mo.looseness = 'taut';
          } else {
            mo.looseness = 'no-sensor';
          }
          const st = stats.perMotor[id];
          st.samples++;
          st.scoreSum += mo.probeScore;
          st.avgScore = Number((st.scoreSum / st.samples).toFixed(3));
          if (mo.looseness === 'slack') {
            st.slackCount++;
            st.suggestedTrimMm = Number((Math.min(12, st.slackCount * 0.5)).toFixed(1));
          }
        }

        stats.cornersVisited++;
        const record = {
          ts: new Date().toISOString(),
          passIdx,
          boxIdx,
          boxDimsMm: [dx, dy, dz],
          cornerIdx: c.idx,
          cornerLabel: c.label,
          posMm: c.pos.map((v) => Number(v.toFixed(1))),
          gyro: { roll: baseSnap.roll, pitch: baseSnap.pitch, yaw: baseSnap.yaw },
          accel: { ax: baseSnap.ax, ay: baseSnap.ay, az: baseSnap.az },
          vision: { ok: baseSnap.visOk, angleDeg: baseSnap.angleDeg, centerY: baseSnap.centerY, widthPx: baseSnap.widthPx, taperPx: baseSnap.taperPx, crossX: baseSnap.crossX },
          motors: motorObs,
        };
        fs.appendFileSync(DATA_LOG_PATH, JSON.stringify(record) + '\n', 'utf8');

        const calMotors = {};
        for (const id of motorIds) {
          calMotors[id] = {
            id,
            pulley: motors[id].pulley,
            probeScore: motorObs[id].probeScore,
            trimmedMm: stats.perMotor[id].suggestedTrimMm,
            status: motorObs[id].looseness === 'slack' ? 'slack' : (motorObs[id].looseness === 'tight' ? 'weak' : 'taut'),
          };
        }
        pushViewerState({
          phase: 'learning',
          progress: Math.round(((c.idx + 1) / 8) * 100),
          message: `Pass ${passIdx} · Box ${dx.toFixed(0)}×${dy.toFixed(0)}×${dz.toFixed(0)}mm · ${c.label} (${stats.cornersVisited} pts)`,
          motors: calMotors,
        });
      }

      stats.boxesCompleted = totalBoxes;
      stats.passCount = passIdx;
      stats.updatedAt = new Date().toISOString();
      fs.writeFileSync(SUMMARY_PATH, JSON.stringify(stats, null, 2) + '\n', 'utf8');

      if (opts.maxBoxes > 0 && totalBoxes >= opts.maxBoxes) {
        console.log(`\nReached --max-boxes=${opts.maxBoxes}. Returning to center & saving.`);
        break outer;
      }
      boxSize += opts.stepMm; // +1 cm to each dimension!
    }
  }

  await moveSmoothTo(center, opts.sim ? 20 : 600);
  await shutdown();
  console.log(`Done. Visited ${stats.cornersVisited} corners across ${stats.boxesCompleted} boxes.`);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
