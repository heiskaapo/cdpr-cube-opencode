'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { spawn, execFileSync } = require('node:child_process');
const {
  PULLEY_ORDER,
  clamp,
  normalizePulleyInput,
  loadKinematicsConfig,
  saveKinematicsConfig,
  inverseKinematics,
  checkPoseFeasible,
  getTuning,
  computeTensionCorrectionMm,
  StepSynchronizer,
} = require('./cdpr_kinematics');
const {
  PhoneImuBridge,
  renderQrTerminal,
  HOMING_FRAME_PATH,
  HOMING_XY_FRAME_PATH,
  HOMING_PITCH_FRAME_PATH,
  saveHomingTarget,
} = require('./phone_imu_bridge');

const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const BOARDS_CONFIG = path.join(__dirname, 'boards.json');
const MAX_RATE_HZ = 36000;
const LOOP_MS = 40; // 25 Hz precision IK control loop
const DT = LOOP_MS / 1000;
const DEFAULT_FULL_STEPS = 200;
const STEP_SIZES_MM = [2, 5, 10, 15, 20, 30];
const TRIM_SIZES_MM = [1, 2, 5, 10, 20];

const DEFAULT_PULLEY_BY_MOTOR = [
  null,
  'TOP_FR', 'BOT_FR',
  'TOP_BR', 'BOT_BR',
  'TOP_BL', 'BOT_BL',
  'TOP_FL', 'BOT_FL',
];

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
};

function parseArgs(argv) {
  const opts = {
    ports: 'auto',
    check: false,
    sim: false,
    skipMap: false,
    forceMap: false,
    noPhone: false,
    noCam: false,
    speed: 30,
    irun: 16,
    ihold: 16,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--check') opts.check = true;
    else if (a === '--sim' || a === '--dry-run') opts.sim = true;
    else if (a === '--skip-map') opts.skipMap = true;
    else if (a === '--map' || a === '--remap') opts.forceMap = true;
    else if (a === '--no-phone' || a === '--no-tunnel') opts.noPhone = true;
    else if (a === '--no-cam') opts.noCam = true;
    else if ((a === '--port' || a === '--ports') && argv[i + 1]) opts.ports = argv[++i].toUpperCase();
    else if (a.startsWith('--ports=')) opts.ports = a.slice(8).toUpperCase();
    else if (a.startsWith('--speed=')) opts.speed = clamp(Number(a.slice(8)) || 30, 10, 80);
    else if (a.startsWith('--irun=')) opts.irun = clamp(Number(a.slice(7)) || 16, 6, 28);
    else if (a.startsWith('--ihold=')) opts.ihold = clamp(Number(a.slice(8)) || 16, 6, 28);
  }
  if (opts.ports === 'AUTO') opts.ports = 'auto';
  return opts;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadBoardConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(BOARDS_CONFIG, 'utf8'));
    if (Array.isArray(cfg?.boards)) return cfg;
  } catch {}
  return { boards: [] };
}

function saveBoardConfig(cfg) {
  fs.writeFileSync(BOARDS_CONFIG, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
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
      found.push({
        port,
        serial,
        boardNum: entry ? Number(entry.board) : null,
        cfgEntry: entry || null,
      });
    }
  }
  found.sort((a, b) => {
    const ao = a.boardNum ?? 999;
    const bo = b.boardNum ?? 999;
    if (ao !== bo) return ao - bo;
    return Number(a.port.slice(3)) - Number(b.port.slice(3));
  });
  return found;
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
    try { this.proc.kill(); } catch {}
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

// ---------------------------------------------------------------------------
// Pulley Diagram & Formatting Helpers
// ---------------------------------------------------------------------------
function printPulleyDiagram(kinCfg, assignedByPulley = {}) {
  const tag = (id) => {
    const p = kinCfg.pulleys[id];
    const owner = assignedByPulley[id];
    const mark = owner ? `${C.green}[M${owner}]${C.reset}` : `${C.dim}[  ]${C.reset}`;
    return `${C.cyan}[${p.num}]${C.reset} ${C.bold}${id}${C.reset} ${mark}`;
  };

  console.log('');
  console.log(`${C.bold}=== CDPR 8-PULLEY ROUTING MAP (Top & Bottom Frame Layers) ===${C.reset}`);
  console.log(`${C.dim}Frame inner: 500x500x420 mm | Front = -Y | Back = +Y | Left = -X | Right = +X${C.reset}`);
  console.log('');
  console.log(`  ${C.bold}TOP LAYER (Z = 445.5 mm)${C.reset}                 ${C.bold}BOTTOM LAYER (Z = 34.5 mm)${C.reset}`);
  console.log(`          Back (+Y)                                Back (+Y)`);
  console.log(`  ${tag('TOP_BL')} ─── ${tag('TOP_BR')}       ${tag('BOT_BL')} ─── ${tag('BOT_BR')}`);
  console.log(`       │                     │                  │                     │`);
  console.log(`  ${tag('TOP_FL')} ─── ${tag('TOP_FR')}       ${tag('BOT_FL')} ─── ${tag('BOT_FR')}`);
  console.log(`         Front (-Y)                               Front (-Y)`);
  console.log('');
}

function padR(s, n) {
  const str = String(s);
  return str.length >= n ? str.slice(0, n) : str + ' '.repeat(n - str.length);
}

function padL(s, n) {
  const str = String(s);
  return str.length >= n ? str.slice(0, n) : ' '.repeat(n - str.length) + str;
}

function printKinematicTable(motors, kinCfg, sync) {
  console.log('');
  console.log(`${C.bold}Verified 8-Motor Kinematic Mapping:${C.reset}`);
  console.log('Motor  Board  Port   Ch  Pulley   Pulley XYZ (mm)           Lug XYZ (mm)      Steps/mm  Dir');
  console.log('-----  -----  -----  --  -------  ------------------------  ----------------  --------  ---');
  for (const id of Object.keys(motors).map(Number).sort((a, b) => a - b)) {
    const m = motors[id];
    const p = kinCfg.pulleys[m.pulley];
    const spm = sync.stepsPerMm(id);
    const aStr = `[${p.anchor.map((v) => v.toFixed(1)).join(', ')}]`;
    const lStr = `[${p.lug.map((v) => v.toFixed(0)).join(', ')}]`;
    console.log(
      `${padR('M' + id, 5)}  ${padR('B' + m.board.index, 5)}  ${padR(m.board.port, 5)}  ` +
      `${padR('c' + m.ch, 2)}  ${C.cyan}${padR(m.pulley, 7)}${C.reset}  ` +
      `${padR(aStr, 24)}  ${padR(lStr, 16)}  ${padL(spm.toFixed(2), 8)}  ${m.reelDir > 0 ? '+IN' : '-IN'}`
    );
  }
  console.log('');
}

// ---------------------------------------------------------------------------
// Hardware Helpers (Single-Motor Test Wiggle, Nudge, Speed Dispatch)
// ---------------------------------------------------------------------------
async function nudgeMotorMm(m, sync, mmSigned, simMode) {
  // mmSigned > 0 => reel IN (shorten cable); mmSigned < 0 => reel OUT (lengthen cable)
  const spm = sync.stepsPerMm(m.id);
  const steps = Math.round(Math.abs(mmSigned) * spm);
  const durationMs = clamp(Math.round(Math.abs(mmSigned) * 55), 140, 700);
  const hzMag = clamp(Math.round(steps / (durationMs / 1000)), 180, Math.min(MAX_RATE_HZ, 18000));
  const signedHz = (mmSigned >= 0 ? 1 : -1) * hzMag * m.reelDir;
  if (simMode) {
    await sleep(durationMs);
    return;
  }
  const h1 = m.ch === 1 ? signedHz : 0;
  const h2 = m.ch === 2 ? signedHz : 0;
  m.board.client.send(`SET ${h1} ${h2}`);
  await sleep(durationMs);
  m.board.client.send('SET 0 0');
}

async function wiggleMotor(m, sync, simMode) {
  // Brief gentle reel-in then reel-out so the cable twitches visibly without shifting the cradle
  await nudgeMotorMm(m, sync, +6.0, simMode);
  await sleep(110);
  await nudgeMotorMm(m, sync, -6.0, simMode);
}

function sendBoardSpeeds(boards, motors, hzByMotor, simMode) {
  for (const b of boards) {
    const id1 = b.motorIds[0];
    const id2 = b.motorIds[1];
    const h1 = hzByMotor[id1] || 0;
    const h2 = hzByMotor[id2] || 0;
    motors[id1].lastHz = h1;
    motors[id2].lastHz = h2;
    if (!simMode) {
      b.client.send(`SET ${h1} ${h2}`);
    }
  }
}

async function setAllHold(boards, motors, on, simMode) {
  await Promise.all(boards.map(async (b) => {
    for (const id of b.motorIds) {
      const m = motors[id];
      if (!simMode) {
        try {
          await b.client.command(`TMC_HOLD ${m.ch} ${on ? 'on' : 'off'}`, (l) => l.startsWith('TMC_OK '), 2000);
        } catch {}
      }
      m.held = on;
    }
  }));
}

// ---------------------------------------------------------------------------
// Phase 1: Interactive Motor-to-Pulley Routing Wizard
// ---------------------------------------------------------------------------
async function runPulleyMappingWizard(motors, boardConfig, kinCfg, sync, simMode) {
  const motorIds = Object.keys(motors).map(Number).sort((a, b) => a - b);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((resolve) => rl.question(q, resolve));

  const assigned = {}; // motorId -> pulleyId

  console.clear();
  console.log(`${C.bold}${C.cyan}CDPR Kinematics CLI — Step 1: Motor-to-Pulley Routing Setup${C.reset}`);
  console.log('For each motor, tell me which pulley its cable is routed through.');
  console.log(`${C.dim}Tip: Type 't' to wiggle that motor's cable, '+'/'-' to nudge reel-in/out, 'f' to flip direction.${C.reset}`);

  let idx = 0;
  while (idx < motorIds.length) {
    const id = motorIds[idx];
    const m = motors[id];

    const assignedByPulley = {};
    for (const [mid, pid] of Object.entries(assigned)) {
      assignedByPulley[pid] = Number(mid);
    }

    printPulleyDiagram(kinCfg, assignedByPulley);

    const remaining = PULLEY_ORDER.filter((p) => !assignedByPulley[p])
      .map((p) => `${kinCfg.pulleys[p].num}=${p}`)
      .join('  ');

    const driverTag = m.online ? `UART 1/${m.mres}` : `STEP/DIR 1/${m.mres}`;
    const currentDefault = m.pulley || DEFAULT_PULLEY_BY_MOTOR[id];
    const defaultNum = kinCfg.pulleys[currentDefault]?.num || '?';
    const defaultTakenBy = assignedByPulley[currentDefault];

    console.log(`${C.bold}Motor M${id}${C.reset}  (Board ${m.board.index} · ${m.board.port} ch${m.ch} · ${driverTag} · ${sync.stepsPerMm(id).toFixed(1)} steps/mm · dir ${m.reelDir > 0 ? '+IN' : '-IN'})`);
    console.log(`  Saved pulley: ${C.yellow}[${defaultNum}] ${currentDefault}${C.reset}${defaultTakenBy ? ` ${C.red}(already assigned to M${defaultTakenBy}!)${C.reset}` : ''}`);
    console.log(`  Remaining:    ${C.dim}${remaining}${C.reset}`);
    console.log(`  Commands:     ${C.cyan}1-8${C.reset} or pulley name (e.g. ${C.cyan}TOP_FL${C.reset}) | ${C.cyan}Enter${C.reset}=keep | ${C.cyan}t${C.reset}=wiggle | ${C.cyan}+/-${C.reset}=nudge | ${C.cyan}f${C.reset}=flip dir | ${C.cyan}b${C.reset}=back`);

    const raw = (await ask(`\n  Which pulley is M${id} routed through? `)).trim();
    const low = raw.toLowerCase();

    if (low === 'q' || low === 'quit') {
      rl.close();
      return false;
    }
    if (low === 'b' || low === 'back') {
      if (idx > 0) {
        idx--;
        delete assigned[motorIds[idx]];
      } else {
        console.log(`${C.yellow}  Already at M1.${C.reset}`);
      }
      continue;
    }
    if (low === 't' || low === 'test' || low === 'w' || low === 'wiggle') {
      console.log(`${C.cyan}  Wiggling M${id} (+6 mm in, -6 mm out)... watch which pulley cable moves!${C.reset}`);
      await wiggleMotor(m, sync, simMode);
      continue;
    }
    if (raw === '+' || low === 'in') {
      console.log(`${C.cyan}  Reeling M${id} IN (+5 mm)... (type 'f' if it let cable OUT instead)${C.reset}`);
      await nudgeMotorMm(m, sync, +5.0, simMode);
      continue;
    }
    if (raw === '-' || low === 'out') {
      console.log(`${C.cyan}  Reeling M${id} OUT (-5 mm)...${C.reset}`);
      await nudgeMotorMm(m, sync, -5.0, simMode);
      continue;
    }
    if (low === 'f' || low === 'flip') {
      m.reelDir = -m.reelDir;
      if (m.cfg) m.cfg.reelDir = m.reelDir;
      console.log(`${C.green}  Flipped M${id} reel-in direction -> ${m.reelDir > 0 ? '+IN' : '-IN'}.${C.reset}`);
      continue;
    }

    let chosen = raw === '' ? currentDefault : normalizePulleyInput(raw);
    if (!chosen) {
      console.log(`${C.red}  Unrecognized pulley '${raw}'. Enter 1-8 (e.g. 1=TOP_FL .. 8=BOT_BL) or a command (t, +, -, f, b).${C.reset}`);
      continue;
    }

    if (assignedByPulley[chosen] && assignedByPulley[chosen] !== id) {
      console.log(`${C.red}  ${chosen} is already assigned to M${assignedByPulley[chosen]}! Choose another pulley or press 'b' to fix M${assignedByPulley[chosen]}.${C.reset}`);
      continue;
    }

    assigned[id] = chosen;
    m.pulley = chosen;
    if (m.cfg) {
      m.cfg.corner = chosen;
      m.cfg.reelDir = m.reelDir;
    }
    console.log(`${C.green}  ✓ M${id} -> ${chosen} (${kinCfg.pulleys[chosen].label})${C.reset}`);
    idx++;
  }

  // Persist verified mapping to boards.json
  try {
    saveBoardConfig(boardConfig);
    console.log(`${C.green}\nSaved verified pulley mapping to ${BOARDS_CONFIG}.${C.reset}`);
  } catch (err) {
    console.log(`${C.yellow}\nWarning: could not save boards.json (${err.message}).${C.reset}`);
  }

  printKinematicTable(motors, kinCfg, sync);
  await ask(`${C.cyan}Press Enter to launch WASD (XY) + Up/Down Arrow (Z) flight control...${C.reset}`);
  rl.close();
  return true;
}

// ---------------------------------------------------------------------------
// Phase 2: Live WASD (XY) + Up/Down Arrows (Z) Precision Maneuver HUD
// ---------------------------------------------------------------------------
function buildAsciiMaps(pos, bounds) {
  // Top-down XY grid (17 cols x 9 rows) + Z altitude bar (9 rows)
  const cols = 19;
  const rows = 9;
  const nx = clamp((pos[0] - bounds.xMin) / (bounds.xMax - bounds.xMin), 0, 1);
  const ny = clamp((pos[1] - bounds.yMin) / (bounds.yMax - bounds.yMin), 0, 1);
  const nz = clamp((pos[2] - bounds.zMin) / (bounds.zMax - bounds.zMin), 0, 1);

  const px = Math.round(nx * (cols - 1));
  const py = Math.round((1 - ny) * (rows - 1)); // Back (+Y) at top, Front (-Y) at bottom
  const pz = Math.round((1 - nz) * (rows - 1)); // Top (+Z) at top, Bottom (-Z) at bottom

  const lines = [];
  lines.push(`   ${C.dim}TOP-DOWN XY (Back +Y)${C.reset}          ${C.dim}Z ALTITUDE${C.reset}`);
  lines.push(`  BL┌${'─'.repeat(cols)}┐BR     ${padL(bounds.zMax, 3)} ┌───┐`);

  for (let r = 0; r < rows; r++) {
    let rowStr = '';
    for (let c = 0; c < cols; c++) {
      if (r === py && c === px) rowStr += `${C.green}${C.bold}●${C.reset}`;
      else if (r === Math.floor(rows / 2) && c === Math.floor(cols / 2)) rowStr += `${C.dim}+${C.reset}`;
      else rowStr += `${C.dim}·${C.reset}`;
    }
    const zMark = r === pz ? `${C.cyan}${C.bold}═══${C.reset}` : (r === Math.floor(rows / 2) ? `${C.dim}───${C.reset}` : '   ');
    const zLabel = r === pz ? ` ${C.cyan}${pos[2].toFixed(0)}mm${C.reset}` : '';
    lines.push(`    │${rowStr}│           │${zMark}│${zLabel}`);
  }
  lines.push(`  FL└${'─'.repeat(cols)}┘FR     ${padL(bounds.zMin, 3)} └───┘`);
  lines.push(`         ${C.dim}Front (-Y)${C.reset}`);
  return lines;
}

function viewTransformXY(dx, dy, viewAngleDeg) {
  // Rotates screen-space (A/D = dx, W/S = dy) into robot frame (X, Y)
  const rad = (viewAngleDeg * Math.PI) / 180;
  const c = Math.round(Math.cos(rad));
  const s = Math.round(Math.sin(rad));
  return [dx * c - dy * s, dx * s + dy * c];
}

async function runFlightMode(boards, motors, boardConfig, kinCfg, sync, opts, shutdownFn, phoneBridge) {
  const motorIds = Object.keys(motors).map(Number).sort((a, b) => a - b);

  const initTuning = getTuning(kinCfg);
  const startHomePos = [kinCfg.homePos[0], kinCfg.homePos[1], initTuning.startZMm];

  const TUNE_PARAMS = [
    { key: 'startZMm',     label: 'Start Z (Home height)', unit: 'mm',       step: 5,   min: 0,   max: 270, target: 'tuning' },
    { key: 'drumRadiusMm', label: 'Spool Drum Radius',     unit: 'mm',       step: 0.2, min: 5,   max: 20,  target: 'spool' },
    { key: 'zTopPer100Mm', label: 'Z-Up TOP Tension Corr', unit: 'mm/100mm', step: 1,   min: -40, max: 60,  target: 'tuning' },
    { key: 'zBotPer100Mm', label: 'Z-Up BOT Tension Corr', unit: 'mm/100mm', step: 1,   min: -40, max: 60,  target: 'tuning' },
    { key: 'xPer100Mm',    label: 'X-Axis Tension Corr',   unit: 'mm/100mm', step: 1,   min: -30, max: 40,  target: 'tuning' },
    { key: 'yPer100Mm',    label: 'Y-Axis Tension Corr',   unit: 'mm/100mm', step: 1,   min: -30, max: 40,  target: 'tuning' },
  ];

  const state = {
    pos: startHomePos.slice(),
    rot: (kinCfg.homeRotDeg || [0, 0, 0]).slice(),
    vel: [0, 0, 0],
    mode: 'SMOOTH',          // SMOOTH | STEP
    speedMmS: opts.speed,    // mm/s in SMOOTH mode
    stepIdx: 2,              // STEP_SIZES_MM[2] = 10 mm in STEP mode
    trimMotorId: null,       // null = normal 3D flight; 1..8 = individual cable tensioning
    trimStepIdx: 2,          // TRIM_SIZES_MM[2] = 5 mm
    trimmedMm: {},           // motorId -> cumulative manual tension delta (mm, + = tightened)
    tuneOpen: false,         // C = toggle axis tension & start-Z tuning panel
    tuneIdx: 0,
    homingStage: 0,          // 0 = idle, 1 = Frame 1 (Roll+Yaw) saved -> adjust Pitch (I/K) -> 2nd H saves Frame 2
    savedXyRef: null,        // Stage 1 snapshot data (Roll/Yaw frame)
    showPhoneUrl: false,     // P = expand/collapse phone HTTPS link
    viewAngleDeg: 0,         // 0, 90, 180, 270
    motorsMoving: false,
    allHeld: true,
    busy: false,             // true during smooth return-to-home or step move
    abortMove: false,
    lastKeyAxis: [0, 0, 0],
    lastKeyMs: 0,
    keyRepeatCount: 0,
    lastErrorsMm: {},
    lastWrench: checkPoseFeasible({ pos: startHomePos, rot: [0, 0, 0] }, kinCfg).wrench,
    status: 'READY — W/A/S/D=XY, ↑/↓=Z, C=Tune Tension/Z, 1-8=Trim Cable, Space=Freeze.',
    reenterWizard: false,
  };

  sync.resetHome({ pos: state.pos, rot: state.rot });
  let lastTickNs = process.hrtime.bigint();
  let renderCounter = 0;

  function pushRobotState() {
    if (!phoneBridge) return;
    phoneBridge.setRobotState({
      pos: state.pos.slice(),
      bounds: kinCfg.bounds,
      pulleys: kinCfg.pulleys,
      trimMotorId: state.trimMotorId,
      motors: motorIds.map((id) => ({
        id,
        pulley: motors[id].pulley,
        hz: motors[id].lastHz || 0,
        held: motors[id].held,
      })),
    });
  }

  function renderHud() {
    pushRobotState();
    const ik = inverseKinematics({ pos: state.pos, rot: state.rot }, kinCfg);
    const wrench = state.lastWrench;
    const stepMm = STEP_SIZES_MM[state.stepIdx];
    const trimMm = TRIM_SIZES_MM[state.trimStepIdx];
    const connBadge = opts.sim
      ? `${C.yellow}${C.bold}SIMULATION${C.reset}`
      : (state.allHeld ? `${C.green}${C.bold}LIVE · 8/8 LOCKED${C.reset}` : `${C.red}${C.bold}LIVE · RELEASED${C.reset}`);
    const modeBadge = state.tuneOpen
      ? `${C.cyan}${C.bold}TUNE TENSION / START Z${C.reset}`
      : (state.trimMotorId
        ? `${C.yellow}${C.bold}TENSION M${state.trimMotorId} ${motors[state.trimMotorId].pulley} (${trimMm} mm)${C.reset}`
        : (state.mode === 'SMOOTH'
          ? `${C.cyan}SMOOTH (${state.speedMmS} mm/s)${C.reset}`
          : `${C.yellow}EXACT STEP (${stepMm} mm)${C.reset}`));
    const tensionBadge = wrench && wrench.feasible
      ? `${C.green}TAUT (${wrench.minTension.toFixed(1)}..${wrench.maxTension.toFixed(1)} N)${C.reset}`
      : `${C.red}LIMIT${C.reset}`;

    const out = [];
    out.push('\x1b[H');
    out.push(`${C.bold}CDPR PRECISION KINEMATICS CONTROLLER${C.reset}   [${connBadge}]   Mode: ${modeBadge}`);
    out.push(`${C.dim}${'─'.repeat(86)}${C.reset}`);
    out.push(
      `Pose (mm):  X=${C.bold}${padL(state.pos[0].toFixed(1), 6)}${C.reset}  ` +
      `Y=${C.bold}${padL(state.pos[1].toFixed(1), 6)}${C.reset}  ` +
      `Z=${C.bold}${padL(state.pos[2].toFixed(1), 6)}${C.reset}   ` +
      `View: ${C.cyan}${state.viewAngleDeg}°${C.reset}   Wrench: ${tensionBadge}`
    );
    out.push('');

    for (const line of buildAsciiMaps(state.pos, kinCfg.bounds)) {
      out.push(line);
    }

    out.push('');
    out.push(`${C.bold}  Motor  Pulley   Port   MRES   L (mm)    ΔL (mm)   Corr(mm)  Trim(mm)  Rate(Hz)   T (N)   Hold${C.reset}`);
    for (const id of motorIds) {
      const m = motors[id];
      const len = ik[m.pulley].lengthMm;
      const dLen = len - sync.homeLengths[id];
      const corr = computeTensionCorrectionMm({ pos: state.pos, rot: state.rot }, sync.homePose, m.pulley, kinCfg);
      const trim = state.trimmedMm[id] || 0;
      const hz = m.lastHz || 0;
      const tVal = wrench?.tensionsByPulley?.[m.pulley];
      const tStr = Number.isFinite(tVal) ? padL(tVal.toFixed(1), 5) : '  ---';
      const hzColor = hz !== 0 ? C.cyan : C.dim;
      const holdStr = m.held ? `${C.green}LOCK${C.reset}` : `${C.red}FREE${C.reset}`;
      const selected = state.trimMotorId === id;
      const marker = selected ? `${C.yellow}${C.bold}▸${C.reset}` : ' ';
      const idStr = selected ? `${C.yellow}${C.bold}${padR('M' + id, 5)}${C.reset}` : padR('M' + id, 5);
      const pulleyStr = selected ? `${C.yellow}${C.bold}${padR(m.pulley, 7)}${C.reset}` : `${C.bold}${padR(m.pulley, 7)}${C.reset}`;
      const corrStr = Math.abs(corr) < 0.05 ? `${C.dim}${padL('0.0', 7)}${C.reset}` : `${corr > 0 ? C.cyan : C.yellow}${padL((corr > 0 ? '+' : '') + corr.toFixed(1), 7)}${C.reset}`;
      const trimStr = trim === 0 ? `${C.dim}${padL('0.0', 7)}${C.reset}` : `${trim > 0 ? C.green : C.yellow}${padL((trim > 0 ? '+' : '') + trim.toFixed(1), 7)}${C.reset}`;
      out.push(
        `${marker} ${idStr}  ${pulleyStr}  ${padR(m.board.port, 5)}  ` +
        `${padR('1/' + m.mres, 5)}  ${padL(len.toFixed(1), 7)}   ` +
        `${padL((dLen >= 0 ? '+' : '') + dLen.toFixed(1), 7)}   ` +
        `${corrStr}   ${trimStr}   ${hzColor}${padL(hz, 8)}${C.reset}   ${tStr}   ${holdStr}`
      );
    }

    if (state.tuneOpen) {
      out.push(`${C.dim}${'─'.repeat(86)}${C.reset}`);
      out.push(`${C.cyan}${C.bold}Axis Tension & Geometry Tuning${C.reset} ${C.dim}(saved to robot_kinematics.json; + = tighter reel-in)${C.reset}`);
      TUNE_PARAMS.forEach((p, i) => {
        const val = p.target === 'spool'
          ? (kinCfg.spool?.drumRadiusMm ?? 10.0)
          : getTuning(kinCfg)[p.key];
        const sel = i === state.tuneIdx;
        const ptr = sel ? `${C.cyan}${C.bold}▸${C.reset}` : ' ';
        const lbl = sel ? `${C.cyan}${C.bold}${padR(p.label, 23)}${C.reset}` : padR(p.label, 23);
        const vStr = `${sel ? C.yellow + C.bold : C.white}${padL(val.toFixed(p.step < 1 ? 1 : 0), 6)} ${p.unit}${C.reset}`;
        out.push(`${ptr} ${lbl} ${vStr}`);
      });
    }

    out.push(`${C.dim}${'─'.repeat(86)}${C.reset}`);
    if (phoneBridge) {
      const snap = phoneBridge.getSnapshot();
      const s = snap.latest;
      out.push(`${C.dim}${'─'.repeat(86)}${C.reset}`);
      if (snap.online || snap.camOnline) {
        const off = snap.vision?.target?.gyroOffset || { roll: 0, pitch: 0 };
        const zr = s.roll - (off.roll || 0);
        const zp = s.pitch - (off.pitch || 0);
        const levelOk = Math.abs(zr) < 1.5 && Math.abs(zp) < 1.5;
        const lvlColor = levelOk ? C.green : C.yellow;
        const camTag = snap.camOnline ? `${C.green}${snap.camFps}fps${C.reset}` : `${C.dim}no cam${C.reset}`;
        const beamTag = snap.vision?.ok
          ? ` ${C.cyan}beam ${snap.vision.widthPx.toFixed(0)}px ${snap.vision.angleDeg >= 0 ? '+' : ''}${snap.vision.angleDeg.toFixed(1)}°${C.reset}`
          : '';
        out.push(
          `${C.bold}Phone:${C.reset} ${C.green}● LIVE ${padL(snap.sampleRateHz, 2)}Hz${C.reset} (${camTag})  ` +
          `ω=(${padL(s.rx.toFixed(0), 3)},${padL(s.ry.toFixed(0), 3)},${padL(s.rz.toFixed(0), 3)})  ` +
          `R=${lvlColor}${padL(zr.toFixed(1), 5)}°${C.reset} ` +
          `P=${lvlColor}${padL(zp.toFixed(1), 5)}°${C.reset}${beamTag}`
        );
      } else {
        const urlShow = snap.tunnelUrl ? `${snap.tunnelUrl}  (WLAN: ${snap.localUrl})` : `WLAN: ${snap.localUrl} (starting HTTPS...)`;
        out.push(`${C.bold}Phone:${C.reset} ${C.yellow}○ WAIT${C.reset}  ${C.dim}${urlShow} · ${C.cyan}P${C.dim}=QR ${C.cyan}O${C.dim}=cam${C.reset}`);
      }
      if (state.showPhoneUrl) {
        const qrTarget = snap.tunnelUrl || snap.localUrl;
        out.push(`  ${C.cyan}HTTPS (phone):${C.reset} ${snap.tunnelUrl || 'starting Cloudflare tunnel (few sec)...'}`);
        out.push(`  ${C.dim}Local (LAN):   ${snap.localUrl}${C.reset}`);
        try {
          for (const ql of renderQrTerminal(qrTarget)) out.push(ql);
        } catch {}
      }
    }

    if (state.tuneOpen) {
      out.push(`${C.bold}Tuning:${C.reset}   ${C.cyan}↑/↓${C.reset}=Select Param  ${C.cyan}←/→ or -/+${C.reset}=Adjust & Save  ${C.cyan}R${C.reset}=Zero Corrections  ${C.cyan}C/Esc/Enter${C.reset}=Done`);
      out.push(`          ${C.dim}Tip: Set Start Z to where you pretensioned (e.g. 120–150 mm if near bottom).${C.reset}`);
    } else if (state.trimMotorId) {
      const m = motors[state.trimMotorId];
      out.push(`${C.bold}Tension:${C.reset}  ${C.cyan}T / ↑ / +${C.reset}=Tighten (${trimMm} mm)  ${C.cyan}↓ / -${C.reset}=Loosen  ${C.cyan}←/→${C.reset}=Trim Step  ${C.cyan}F${C.reset}=Flip Dir (${m.reelDir > 0 ? '+IN' : '-IN'})`);
      out.push(`          ${C.cyan}1-8${C.reset}=Switch Motor  ${C.cyan}0 / Esc / Tab${C.reset}=Back to Flight  ${C.cyan}H${C.reset}=Zero Home  ${C.cyan}X${C.reset}=E-Stop  ${C.cyan}Q${C.reset}=Quit`);
    } else {
      out.push(`${C.bold}Controls:${C.reset} ${C.cyan}W/A/S/D${C.reset}=XY  ${C.cyan}↑/↓${C.reset}=Z Up/Down  ${C.cyan}←/→${C.reset}=Speed/Step  ${C.cyan}Tab${C.reset}=Mode  ${C.cyan}1-8${C.reset}=Trim  ${C.cyan}C${C.reset}=Tune Tension/Z`);
      out.push(`          ${C.cyan}I/K${C.reset}=Pitch  ${C.cyan}V${C.reset}=View  ${C.cyan}P${C.reset}=QR  ${C.cyan}O${C.reset}=Cam  ${C.cyan}H${C.reset}=Level/Save  ${C.cyan}G${C.reset}=Auto-Home  ${C.cyan}Space${C.reset}=Freeze  ${C.cyan}X${C.reset}=E-Stop  ${C.cyan}Q${C.reset}=Quit`);
    }
    out.push(`${C.yellow}Status:${C.reset}   ${padR(state.status, 76)}`);

    process.stdout.write(out.map((l) => l + '\x1b[K').join('\n') + '\x1b[J');
  }

  async function trimSingleMotor(id, mmSigned) {
    if (state.busy) return;
    if (!state.allHeld) {
      state.status = 'Motors are RELEASED — press L to LOCK holding torque before tensioning.';
      renderHud();
      return;
    }
    const m = motors[id];
    if (!m) return;
    state.busy = true;
    const action = mmSigned >= 0 ? 'Tightening' : 'Loosening';
    state.status = `${action} M${id} (${m.pulley}) by ${Math.abs(mmSigned).toFixed(1)} mm...`;
    renderHud();
    try {
      await nudgeMotorMm(m, sync, mmSigned, opts.sim);
      state.trimmedMm[id] = (state.trimmedMm[id] || 0) + mmSigned;
      state.status = `${mmSigned >= 0 ? 'Tightened' : 'Loosened'} M${id} (${m.pulley}) -> total trim ${(state.trimmedMm[id] >= 0 ? '+' : '') + state.trimmedMm[id].toFixed(1)} mm. (H=re-zero Home)`;
    } catch (err) {
      state.status = `Trim error on M${id}: ${err.message}`;
    } finally {
      lastTickNs = process.hrtime.bigint();
      state.busy = false;
      renderHud();
    }
  }

  function haltMotionKeepHold(msg) {
    state.vel = [0, 0, 0];
    state.lastKeyAxis = [0, 0, 0];
    state.lastKeyMs = 0;
    state.abortMove = true;
    sync.zeroRates();
    sendBoardSpeeds(boards, motors, {}, opts.sim);
    state.motorsMoving = false;
    if (msg) state.status = msg;
    renderHud();
  }

  async function moveSmoothTo(targetPos, durationMs = 600, label = 'Moving', targetRot = null) {
    const rotGoal = Array.isArray(targetRot) ? targetRot.slice() : state.rot.slice();
    const check = checkPoseFeasible({ pos: targetPos, rot: rotGoal }, kinCfg);
    if (!check.ok) {
      state.status = `Blocked (${check.reason})`;
      renderHud();
      return false;
    }

    state.busy = true;
    state.abortMove = false;
    const p0 = state.pos.slice();
    const r0 = state.rot.slice();
    const steps = Math.max(4, Math.round(durationMs / LOOP_MS));
    let prevNs = process.hrtime.bigint();

    for (let k = 1; k <= steps; k++) {
      if (state.abortMove) break;
      const nowNs = process.hrtime.bigint();
      const actualDt = Number(nowNs - prevNs) / 1e9;
      prevNs = nowNs;
      sync.integrateElapsed(actualDt);

      const u = 0.5 - 0.5 * Math.cos((Math.PI * k) / steps);
      const nextPos = [
        p0[0] + (targetPos[0] - p0[0]) * u,
        p0[1] + (targetPos[1] - p0[1]) * u,
        p0[2] + (targetPos[2] - p0[2]) * u,
      ];
      const nextRot = [
        r0[0] + (rotGoal[0] - r0[0]) * u,
        r0[1] + (rotGoal[1] - r0[1]) * u,
        r0[2] + (rotGoal[2] - r0[2]) * u,
      ];
      state.pos = nextPos;
      state.rot = nextRot;
      const res = sync.computeRatesForPose({ pos: nextPos, rot: nextRot }, DT);
      state.lastErrorsMm = res.errorsMm;
      sendBoardSpeeds(boards, motors, res.hzByMotor, opts.sim);
      state.motorsMoving = res.anyNonZero;
      state.lastWrench = check.wrench;
      state.status = `${label} -> (${nextPos.map((v) => v.toFixed(0)).join(', ')}) mm`;
      if (k % 2 === 0 || k === steps) renderHud();
      await sleep(LOOP_MS);
    }

    // One final precision settling tick so cumulative cable error stays < 0.05 mm
    if (!state.abortMove) {
      const nowNs = process.hrtime.bigint();
      sync.integrateElapsed(Number(nowNs - prevNs) / 1e9);
      const settle = sync.computeRatesForPose({ pos: state.pos, rot: state.rot }, DT);
      if (settle.anyNonZero) {
        sendBoardSpeeds(boards, motors, settle.hzByMotor, opts.sim);
        await sleep(LOOP_MS);
        sync.integrateElapsed(DT);
      }
    }

    sync.zeroRates();
    sendBoardSpeeds(boards, motors, {}, opts.sim);
    state.motorsMoving = false;
    state.busy = false;
    lastTickNs = process.hrtime.bigint();
    if (!state.abortMove) {
      state.status = `Arrived at (${state.pos.map((v) => v.toFixed(1)).join(', ')}) mm.`;
    }
    renderHud();
    return !state.abortMove;
  }

  // Try advancing to candidate pose; if blocked on one axis, slide cleanly along allowed axes
  function tryAdvancePose(curPos, delta) {
    const full = [curPos[0] + delta[0], curPos[1] + delta[1], curPos[2] + delta[2]];
    const checkFull = checkPoseFeasible({ pos: full, rot: state.rot }, kinCfg);
    if (checkFull.ok) return { pos: full, wrench: checkFull.wrench, limited: null };

    // Try axis-by-axis sliding so diagonal motion glides cleanly along a boundary
    let bestPos = curPos.slice();
    let bestWrench = state.lastWrench;
    for (let a = 0; a < 3; a++) {
      if (Math.abs(delta[a]) < 1e-6) continue;
      const cand = bestPos.slice();
      cand[a] += delta[a];
      const chk = checkPoseFeasible({ pos: cand, rot: state.rot }, kinCfg);
      if (chk.ok) {
        bestPos = cand;
        bestWrench = chk.wrench;
      }
    }
    return { pos: bestPos, wrench: bestWrench, limited: checkFull.reason };
  }

  // Main 25 Hz zero-drift closed-step control loop for SMOOTH mode
  const timer = setInterval(() => {
    if (state.busy) return;

    const nowNs = process.hrtime.bigint();
    const actualDt = Number(nowNs - lastTickNs) / 1e9;
    lastTickNs = nowNs;
    sync.integrateElapsed(actualDt);

    const nowMs = Date.now();
    // Initial tap runs briefly (~180 ms -> ~5 mm crisp move); held key repeat stays live continuously
    const holdWindowMs = state.keyRepeatCount > 0 ? 180 : 170;
    let targetVel = [0, 0, 0];

    if (state.mode === 'SMOOTH' && state.allHeld && (nowMs - state.lastKeyMs) < holdWindowMs) {
      const [ax, ay, az] = state.lastKeyAxis;
      const mag = Math.hypot(ax, ay, az);
      if (mag > 0.01) {
        const s = mag > 1 ? 1 / mag : 1;
        targetVel = [ax * s * state.speedMmS, ay * s * state.speedMmS, az * s * state.speedMmS];
      }
    }

    const maxAccel = 260 * DT;
    for (let a = 0; a < 3; a++) {
      const diff = targetVel[a] - state.vel[a];
      if (Math.abs(diff) <= maxAccel) state.vel[a] = targetVel[a];
      else state.vel[a] += Math.sign(diff) * maxAccel;
    }

    const speed = Math.hypot(state.vel[0], state.vel[1], state.vel[2]);
    if (speed < 0.2) {
      if (state.motorsMoving) {
        state.vel = [0, 0, 0];
        // One settling pass if residual error > 0.05 mm
        const settle = sync.computeRatesForPose({ pos: state.pos, rot: state.rot }, DT);
        state.lastErrorsMm = settle.errorsMm;
        const maxErr = Math.max(...Object.values(settle.errorsMm).map(Math.abs));
        if (maxErr > 0.05 && settle.anyNonZero) {
          sendBoardSpeeds(boards, motors, settle.hzByMotor, opts.sim);
        } else {
          sync.zeroRates();
          sendBoardSpeeds(boards, motors, {}, opts.sim);
          state.motorsMoving = false;
          renderHud();
        }
      } else if (phoneBridge) {
        // Refresh HUD at ~5 Hz when phone is live (or ~1 Hz while waiting for tunnel URL)
        renderCounter++;
        const online = phoneBridge.connected;
        if ((online && renderCounter % 5 === 0) || (!online && renderCounter % 25 === 0)) {
          renderHud();
        }
      }
      return;
    }

    const delta = [state.vel[0] * DT, state.vel[1] * DT, state.vel[2] * DT];
    const adv = tryAdvancePose(state.pos, delta);

    for (let a = 0; a < 3; a++) {
      if (Math.abs(adv.pos[a] - state.pos[a]) < 1e-4) state.vel[a] = 0;
    }
    state.pos = adv.pos;
    if (adv.wrench) state.lastWrench = adv.wrench;
    if (adv.limited) {
      state.status = `LIMIT: ${adv.limited}`;
    }

    const res = sync.computeRatesForPose({ pos: state.pos, rot: state.rot }, DT);
    state.lastErrorsMm = res.errorsMm;
    sendBoardSpeeds(boards, motors, res.hzByMotor, opts.sim);
    state.motorsMoving = res.anyNonZero;

    renderCounter++;
    if (renderCounter % 2 === 0) renderHud();
  }, LOOP_MS);

  process.stdout.write('\x1b[2J\x1b[H\x1b[?25l');
  renderHud();

  return await new Promise((resolve) => {
    const cleanupAndResolve = (action) => {
      clearInterval(timer);
      if (process.stdin.isTTY) {
        process.stdin.removeListener('data', onData);
        try { process.stdin.setRawMode(false); } catch {}
        process.stdin.pause();
      }
      process.stdout.write('\x1b[?25h\n');
      resolve(action);
    };

    const triggerMoveInput = (screenDx, screenDy, dz) => {
      if (!state.allHeld) {
        state.status = 'Motors are RELEASED — press L to LOCK holding torque before moving.';
        renderHud();
        return;
      }
      const [rx, ry] = viewTransformXY(screenDx, screenDy, state.viewAngleDeg);

      if (state.mode === 'STEP') {
        if (state.busy) return;
        const stepMm = STEP_SIZES_MM[state.stepIdx];
        const target = [
          state.pos[0] + rx * stepMm,
          state.pos[1] + ry * stepMm,
          state.pos[2] + dz * stepMm,
        ];
        const durMs = clamp(Math.round((stepMm / Math.max(15, state.speedMmS)) * 1000 * 1.4), 180, 900);
        moveSmoothTo(target, durMs, `Step ${stepMm} mm`);
        return;
      }

      // SMOOTH mode
      const now = Date.now();
      const sameDir =
        state.lastKeyAxis[0] === rx &&
        state.lastKeyAxis[1] === ry &&
        state.lastKeyAxis[2] === dz;
      if (sameDir && (now - state.lastKeyMs) < 550) {
        state.keyRepeatCount++;
      } else {
        state.keyRepeatCount = 0;
      }
      state.lastKeyAxis = [rx, ry, dz];
      state.lastKeyMs = now;
      const axisName = dz !== 0 ? (dz > 0 ? '+Z UP' : '-Z DOWN') : `XY (${rx > 0 ? '+X' : rx < 0 ? '-X' : ''}${ry > 0 ? '+Y' : ry < 0 ? '-Y' : ''})`;
      state.status = `Moving ${axisName} at ${state.speedMmS} mm/s`;
    };

    const adjustTuneParam = (dir) => {
      const p = TUNE_PARAMS[state.tuneIdx];
      if (!kinCfg.tuning) kinCfg.tuning = getTuning(kinCfg);
      if (!kinCfg.spool) kinCfg.spool = { drumRadiusMm: 10.0, pulleyRadiusMm: 0.0 };
      const obj = p.target === 'spool' ? kinCfg.spool : kinCfg.tuning;
      const cur = Number(obj[p.key]) || 0;
      const next = Number(clamp(cur + dir * p.step, p.min, p.max).toFixed(2));
      obj[p.key] = next;
      try { saveKinematicsConfig(kinCfg); } catch {}
      sync.refreshConfig();
      if (p.key === 'startZMm') {
        state.pos = [kinCfg.homePos[0], kinCfg.homePos[1], next];
        state.trimmedMm = {};
        sync.resetHome({ pos: state.pos, rot: state.rot });
        state.lastWrench = checkPoseFeasible({ pos: state.pos, rot: state.rot }, kinCfg).wrench;
        state.status = `Start Z -> ${next} mm (saved & Home re-zeroed to physical height).`;
      } else {
        state.status = `${p.label} -> ${next.toFixed(p.step < 1 ? 1 : 0)} ${p.unit} (saved).`;
      }
      renderHud();
    };

    const onData = async (key) => {
      if (key === '\u0003') { // Ctrl+C
        haltMotionKeepHold('Exiting...');
        cleanupAndResolve('quit');
        return;
      }

      // O opens/reopens the Phone Camera live preview window
      if (key.toLowerCase() === 'o' && !state.tuneOpen && !state.trimMotorId) {
        if (phoneBridge) {
          phoneBridge.openCameraWindow();
          state.status = `Opened phone camera window (${phoneBridge.getSnapshot().camViewerUrl}).`;
        }
        renderHud();
        return;
      }

      // U copies the active phone HTTPS URL (or WLAN URL fallback) straight to the clipboard
      if (key.toLowerCase() === 'u' && !state.tuneOpen && !state.trimMotorId) {
        if (phoneBridge) {
          const snap = phoneBridge.getSnapshot();
          const url = snap.tunnelUrl || snap.localUrl;
          try {
            execFileSync('clip.exe', { input: url, stdio: ['pipe', 'ignore', 'ignore'], timeout: 2000 });
            state.status = `Copied to clipboard: ${url}`;
          } catch (err) {
            state.status = `URL: ${url} (clipboard error: ${err.message})`;
          }
        } else {
          state.status = 'Phone bridge is disabled (--no-phone).';
        }
        renderHud();
        return;
      }

      // P toggles the Phone Gyroscope HTTPS URL panel
      if (key.toLowerCase() === 'p' && !state.tuneOpen && !state.trimMotorId) {
        state.showPhoneUrl = !state.showPhoneUrl;
        if (phoneBridge) {
          const snap = phoneBridge.getSnapshot();
          state.status = state.showPhoneUrl
            ? `Press U to copy: ${snap.tunnelUrl || snap.localUrl}`
            : 'Phone link hidden (gyro stays live in HUD).';
        }
        renderHud();
        return;
      }

      // C toggles Axis Tension & Start-Z Tuning panel
      if (key.toLowerCase() === 'c' && !state.trimMotorId) {
        haltMotionKeepHold();
        state.tuneOpen = !state.tuneOpen;
        state.status = state.tuneOpen
          ? 'TUNING: ↑/↓ select param, ←/→ adjust & save, C/Esc/Enter when done.'
          : 'Tuning closed & saved — test ↑/↓ and W/A/S/D now!';
        renderHud();
        return;
      }

      // Tuning panel key handling
      if (state.tuneOpen) {
        const kl = key.toLowerCase();
        if (key === '\u001b[A' || kl === 'w') {
          state.tuneIdx = (state.tuneIdx - 1 + TUNE_PARAMS.length) % TUNE_PARAMS.length;
          renderHud();
          return;
        }
        if (key === '\u001b[B' || key === '\t' || kl === 's') {
          state.tuneIdx = (state.tuneIdx + 1) % TUNE_PARAMS.length;
          renderHud();
          return;
        }
        if (key === '\u001b[C' || key === '+' || key === '=') {
          adjustTuneParam(+1);
          return;
        }
        if (key === '\u001b[D' || key === '-' || key === '_') {
          adjustTuneParam(-1);
          return;
        }
        if (kl === 'r') {
          if (!kinCfg.tuning) kinCfg.tuning = getTuning(kinCfg);
          kinCfg.tuning.xPer100Mm = 0;
          kinCfg.tuning.yPer100Mm = 0;
          kinCfg.tuning.zTopPer100Mm = 0;
          kinCfg.tuning.zBotPer100Mm = 0;
          try { saveKinematicsConfig(kinCfg); } catch {}
          state.status = 'Reset all axis tension corrections to 0.0 (saved).';
          renderHud();
          return;
        }
        if (key === '\u001b' || key === '\r' || key === '\n') {
          state.tuneOpen = false;
          state.status = 'Tuning closed & saved — test ↑/↓ and W/A/S/D now!';
          renderHud();
          return;
        }
        if (kl === 'q') {
          haltMotionKeepHold('Stopping & exiting...');
          cleanupAndResolve('quit');
          return;
        }
        return;
      }

      // Number keys 1..8 select an individual cable for tensioning; 0 returns to normal flight
      if (/^[1-8]$/.test(key)) {
        const id = Number(key);
        if (motors[id]) {
          haltMotionKeepHold();
          state.trimMotorId = id;
          state.status = `TENSION M${id} (${motors[id].pulley}) selected — T/↑/+ tighten, ↓/- loosen, ←/→ step, 0/Esc exit.`;
          renderHud();
        }
        return;
      }
      if (key === '0' && state.trimMotorId) {
        state.trimMotorId = null;
        state.status = 'Exited tension mode — W/A/S/D = XY, ↑/↓ = Z.';
        renderHud();
        return;
      }

      // Individual cable tension mode key handling
      if (state.trimMotorId) {
        const id = state.trimMotorId;
        const m = motors[id];
        const trimMm = TRIM_SIZES_MM[state.trimStepIdx];
        const kl = key.toLowerCase();
        if (key === '\u001b[A' || kl === 't' || key === '+' || key === '=') {
          trimSingleMotor(id, +trimMm);
          return;
        }
        if (key === '\u001b[B' || key === '-' || key === '_') {
          trimSingleMotor(id, -trimMm);
          return;
        }
        if (key === '\u001b[C') {
          state.trimStepIdx = clamp(state.trimStepIdx + 1, 0, TRIM_SIZES_MM.length - 1);
          state.status = `Trim step -> ${TRIM_SIZES_MM[state.trimStepIdx]} mm`;
          renderHud();
          return;
        }
        if (key === '\u001b[D') {
          state.trimStepIdx = clamp(state.trimStepIdx - 1, 0, TRIM_SIZES_MM.length - 1);
          state.status = `Trim step -> ${TRIM_SIZES_MM[state.trimStepIdx]} mm`;
          renderHud();
          return;
        }
        if (kl === 'f') {
          m.reelDir = -m.reelDir;
          if (m.cfg) m.cfg.reelDir = m.reelDir;
          try { saveBoardConfig(boardConfig); } catch {}
          state.status = `Flipped M${id} (${m.pulley}) reel-in direction -> ${m.reelDir > 0 ? '+IN' : '-IN'} (saved).`;
          renderHud();
          return;
        }
        if (key === '\t' || key === '\u001b' || key === '\r' || key === '\n') {
          state.trimMotorId = null;
          state.status = 'Exited tension mode — W/A/S/D = XY, ↑/↓ = Z.';
          renderHud();
          return;
        }
        if (kl === 'h') {
          haltMotionKeepHold();
          const tz = getTuning(kinCfg).startZMm;
          state.pos = [kinCfg.homePos[0], kinCfg.homePos[1], tz];
          state.rot = (kinCfg.homeRotDeg || [0, 0, 0]).slice();
          state.trimmedMm = {};
          sync.resetHome({ pos: state.pos, rot: state.rot });
          state.lastErrorsMm = {};
          state.lastWrench = checkPoseFeasible({ pos: state.pos, rot: state.rot }, kinCfg).wrench;
          state.status = `Home zeroed at (${state.pos.join(', ')}) mm — trims & accumulators reset.`;
          renderHud();
          return;
        }
        if (kl === 'x') {
          haltMotionKeepHold();
          for (const b of boards) {
            if (!opts.sim) b.client.send('STOP');
          }
          for (const mo of Object.values(motors)) mo.held = false;
          state.allHeld = false;
          state.trimMotorId = null;
          state.status = 'E-STOP RELEASED — all 8 motors FREE.';
          renderHud();
          return;
        }
        if (kl === 'q') {
          haltMotionKeepHold('Stopping & exiting...');
          cleanupAndResolve('quit');
          return;
        }
        if (kl === 'm') {
          haltMotionKeepHold('Opening pulley mapping wizard...');
          cleanupAndResolve('remap');
          return;
        }
        return;
      }

      if (key === '\u001b[A') { triggerMoveInput(0, 0, +1); return; } // Up arrow -> +Z
      if (key === '\u001b[B') { triggerMoveInput(0, 0, -1); return; } // Down arrow -> -Z
      if (key === '\u001b[C') { // Right arrow -> speed / step up
        if (state.mode === 'SMOOTH') {
          state.speedMmS = clamp(state.speedMmS + 5, 10, 80);
          state.status = `Speed -> ${state.speedMmS} mm/s`;
        } else {
          state.stepIdx = clamp(state.stepIdx + 1, 0, STEP_SIZES_MM.length - 1);
          state.status = `Step size -> ${STEP_SIZES_MM[state.stepIdx]} mm`;
        }
        renderHud();
        return;
      }
      if (key === '\u001b[D') { // Left arrow -> speed / step down
        if (state.mode === 'SMOOTH') {
          state.speedMmS = clamp(state.speedMmS - 5, 10, 80);
          state.status = `Speed -> ${state.speedMmS} mm/s`;
        } else {
          state.stepIdx = clamp(state.stepIdx - 1, 0, STEP_SIZES_MM.length - 1);
          state.status = `Step size -> ${STEP_SIZES_MM[state.stepIdx]} mm`;
        }
        renderHud();
        return;
      }

      if (key === '\t') {
        haltMotionKeepHold();
        state.mode = state.mode === 'SMOOTH' ? 'STEP' : 'SMOOTH';
        state.status = state.mode === 'SMOOTH'
          ? `Switched to SMOOTH flight (${state.speedMmS} mm/s)`
          : `Switched to EXACT STEP mode (${STEP_SIZES_MM[state.stepIdx]} mm per tap)`;
        renderHud();
        return;
      }
      if (key === ' ') {
        haltMotionKeepHold('FROZEN — all 8 motors locked in place.');
        return;
      }

      const k = key.toLowerCase();
      if (k === 'w') { triggerMoveInput(0, +1, 0); return; }
      if (k === 's') { triggerMoveInput(0, -1, 0); return; }
      if (k === 'a') { triggerMoveInput(-1, 0, 0); return; }
      if (k === 'd') { triggerMoveInput(+1, 0, 0); return; }

      if (k === '+' || k === '=') {
        if (state.mode === 'SMOOTH') {
          state.speedMmS = clamp(state.speedMmS + 5, 10, 80);
          state.status = `Speed -> ${state.speedMmS} mm/s`;
        } else {
          state.stepIdx = clamp(state.stepIdx + 1, 0, STEP_SIZES_MM.length - 1);
          state.status = `Step size -> ${STEP_SIZES_MM[state.stepIdx]} mm`;
        }
        renderHud();
        return;
      }
      if (k === '-' || k === '_') {
        if (state.mode === 'SMOOTH') {
          state.speedMmS = clamp(state.speedMmS - 5, 10, 80);
          state.status = `Speed -> ${state.speedMmS} mm/s`;
        } else {
          state.stepIdx = clamp(state.stepIdx - 1, 0, STEP_SIZES_MM.length - 1);
          state.status = `Step size -> ${STEP_SIZES_MM[state.stepIdx]} mm`;
        }
        renderHud();
        return;
      }

      if (k === 'v') {
        state.viewAngleDeg = (state.viewAngleDeg + 90) % 360;
        state.status = `WASD view rotated -> ${state.viewAngleDeg}°`;
        renderHud();
        return;
      }

      // Manual pitch trim (I = pitch up +1.5°, K = pitch down -1.5°) for Stage 2 leveling
      if ((k === 'i' || k === 'k') && !state.busy) {
        if (!state.allHeld) {
          state.status = 'Motors are RELEASED — press L to LOCK before adjusting pitch.';
          renderHud();
          return;
        }
        const dp = k === 'i' ? 1.5 : -1.5;
        const nextPitch = clamp(state.rot[1] + dp, kinCfg.bounds.pitchMin, kinCfg.bounds.pitchMax);
        const nextRot = [state.rot[0], nextPitch, state.rot[2]];
        await moveSmoothTo(state.pos.slice(), 200, `Pitch ${nextPitch >= 0 ? '+' : ''}${nextPitch.toFixed(1)}°`, nextRot);
        if (state.homingStage === 1) {
          state.status = `Pitch -> ${nextPitch.toFixed(1)}° (all locked). Use I/K to level, then press H to save frame.`;
          renderHud();
        }
        return;
      }

      if (k === 'h') {
        haltMotionKeepHold();
        const tz = getTuning(kinCfg).startZMm;

        // Stage 1: Auto-level Roll & Yaw from live 30mm beam, then SAVE Frame 1 (homing_xy_frame.jpg)
        if (state.homingStage === 0) {
          if (phoneBridge && phoneBridge.getVisionSnapshot().ok && state.allHeld) {
            for (let iter = 1; iter <= 14; iter++) {
              if (state.abortMove) break;
              const v = phoneBridge.getVisionSnapshot();
              if (!v.ok) break;
              const errRoll = v.angleDeg;      // want 0.0 deg straight horizontal
              const errYawPx = v.taperPx;      // want 0.0 px zero perspective taper
              if (Math.abs(errRoll) < 0.7 && Math.abs(errYawPx) < 2.5) break;
              const dRoll = clamp(-errRoll * 0.55, -2.5, 2.5);
              const dYaw = clamp(-errYawPx * 0.25, -2.5, 2.5);
              const nextRot = [
                clamp(state.rot[0] + dRoll, kinCfg.bounds.rollMin, kinCfg.bounds.rollMax),
                state.rot[1], // keep Pitch untouched!
                clamp(state.rot[2] + dYaw, kinCfg.bounds.yawMin, kinCfg.bounds.yawMax),
              ];
              const ok = await moveSmoothTo(state.pos.slice(), 220, `Stage 1 Roll/Yaw #${iter}`, nextRot);
              if (!ok) break;
              await sleep(160);
            }
          }

          let xySaved = false;
          if (phoneBridge) {
            const snap = phoneBridge.getSnapshot();
            if (phoneBridge.latestJpeg && phoneBridge.latestJpeg.length > 200) {
              try {
                fs.writeFileSync(HOMING_XY_FRAME_PATH, phoneBridge.latestJpeg);
                xySaved = true;
              } catch {}
            }
            state.savedXyRef = {
              savedAt: new Date().toISOString(),
              frameFile: xySaved ? path.basename(HOMING_XY_FRAME_PATH) : null,
              angleDeg: 0.0,
              measuredAngleDeg: Number((snap.vision.angleDeg || 0).toFixed(2)),
              taperPx: 0.0,
              measuredTaperPx: Number((snap.vision.taperPx || 0).toFixed(2)),
              centerY: Number((snap.vision.centerY || 0.5).toFixed(4)),
              topEdgeY: Number((snap.vision.topEdgeY || 0.4).toFixed(4)),
              botEdgeY: Number((snap.vision.botEdgeY || 0.6).toFixed(4)),
              widthPx: Number((snap.vision.widthPx || 0).toFixed(1)),
              rotDeg: state.rot.slice(),
              gyroOffset: {
                roll: Number((snap.latest.roll || 0).toFixed(2)),
                pitch: Number((snap.latest.pitch || 0).toFixed(2)),
                yaw: Number((snap.latest.alpha || 0).toFixed(1)),
              },
            };
          }
          state.homingStage = 1;
          state.status = `Stage 1/2 saved (${xySaved ? 'homing_xy_frame.jpg' : 'no cam'}). Adjust Pitch (I/K), then press H for Frame 2.`;
          renderHud();
          return;
        }

        // Stage 2: Save Pitch Frame 2 (homing_pitch_frame.jpg) & combine both frames into homing_target.json
        state.homingStage = 0;
        const xyRef = state.savedXyRef;
        state.savedXyRef = null;
        state.pos = [kinCfg.homePos[0], kinCfg.homePos[1], tz];
        state.rot = (kinCfg.homeRotDeg || [0, 0, 0]).slice();
        state.trimmedMm = {};
        sync.resetHome({ pos: state.pos, rot: state.rot });
        state.lastErrorsMm = {};
        state.lastWrench = checkPoseFeasible({ pos: state.pos, rot: state.rot }, kinCfg).wrench;

        let extra = '';
        if (phoneBridge) {
          const snap = phoneBridge.getSnapshot();
          let pitchSaved = false;
          if (phoneBridge.latestJpeg && phoneBridge.latestJpeg.length > 200) {
            try {
              fs.writeFileSync(HOMING_PITCH_FRAME_PATH, phoneBridge.latestJpeg);
              fs.writeFileSync(HOMING_FRAME_PATH, phoneBridge.latestJpeg);
              pitchSaved = true;
            } catch {}
          }
          const pitchRef = {
            savedAt: new Date().toISOString(),
            frameFile: pitchSaved ? path.basename(HOMING_PITCH_FRAME_PATH) : null,
            centerY: Number((snap.vision.centerY || 0.5).toFixed(4)),
            topEdgeY: Number((snap.vision.topEdgeY || 0.4).toFixed(4)),
            botEdgeY: Number((snap.vision.botEdgeY || 0.6).toFixed(4)),
            widthPx: Number((snap.vision.widthPx || 0).toFixed(1)),
            gyroPitch: Number((snap.latest.pitch || 0).toFixed(2)),
          };
          const target = {
            savedAt: new Date().toISOString(),
            angleDeg: 0.0,
            taperPx: 0.0,
            beamRealWidthMm: 30.0,
            heightMm: tz,
            // Combined top-level fields used by viewer overlay (from Frame 2 Pitch view)
            centerY: pitchRef.centerY,
            topEdgeY: pitchRef.topEdgeY,
            botEdgeY: pitchRef.botEdgeY,
            widthPx: pitchRef.widthPx,
            gyroOffset: {
              roll: xyRef ? xyRef.gyroOffset.roll : Number((snap.latest.roll || 0).toFixed(2)),
              pitch: pitchRef.gyroPitch,
              yaw: xyRef ? xyRef.gyroOffset.yaw : Number((snap.latest.alpha || 0).toFixed(1)),
            },
            xyFrame: xyRef || null,
            pitchFrame: pitchRef,
            pos: state.pos.slice(),
          };
          phoneBridge.homingTarget = target;
          try { saveHomingTarget(target); } catch {}
          extra = pitchSaved ? ' (Frame 1 XY + Frame 2 Pitch saved!)' : ' (targets saved!)';
        }
        state.status = `HOME SAVED at Z=${tz}mm${extra} — press G anytime to run 2-pass auto-home.`;
        renderHud();
        return;
      }

      if (k === 'g') {
        if (!state.allHeld) {
          state.status = 'Motors are RELEASED — press L to LOCK before returning home.';
          renderHud();
          return;
        }
        if (!state.busy) {
          state.homingStage = 0;
          const tz = getTuning(kinCfg).startZMm;
          await moveSmoothTo([kinCfg.homePos[0], kinCfg.homePos[1], tz], 900, 'Homing', [0, 0, 0]);

          // Decoupled 2-pass visual homing:
          //   Pass 1 (Frame 1: XY Roll + Yaw) -> straight 0.0° beam & 0.0 px taper, Pitch held fixed
          //   Pass 2 (Frame 2: Pitch + Z)     -> match saved gyro pitch & beam centerY from Pitch frame
          if (phoneBridge && !state.abortMove) {
            const tgt = phoneBridge.homingTarget;
            if (tgt && tgt.widthPx > 0) {
              const pitchRef = tgt.pitchFrame || tgt;
              const targetPitch = pitchRef.gyroPitch ?? (tgt.gyroOffset?.pitch || 0);

              // Pass 1: Roll & Yaw only (keeps Pitch locked)
              for (let iter = 1; iter <= 12; iter++) {
                if (state.abortMove) break;
                const v = phoneBridge.getVisionSnapshot();
                if (!v.ok) break;
                const errRoll = v.angleDeg;
                const errYawPx = v.taperPx;
                if (Math.abs(errRoll) < 0.8 && Math.abs(errYawPx) < 3.0) break;
                const nextRot = [
                  clamp(state.rot[0] + clamp(-errRoll * 0.5, -2.0, 2.0), kinCfg.bounds.rollMin, kinCfg.bounds.rollMax),
                  state.rot[1],
                  clamp(state.rot[2] + clamp(-errYawPx * 0.22, -2.0, 2.0), kinCfg.bounds.yawMin, kinCfg.bounds.yawMax),
                ];
                await moveSmoothTo(state.pos.slice(), 220, `Home Pass 1/2 (Roll/Yaw #${iter})`, nextRot);
                await sleep(160);
              }

              // Pass 2: Pitch & Z only (keeps Roll & Yaw locked from Pass 1)
              for (let iter = 1; iter <= 14; iter++) {
                if (state.abortMove) break;
                const snap = phoneBridge.getSnapshot();
                const v = snap.vision;
                if (!v.ok) break;
                const errY = v.centerY - pitchRef.centerY;
                const errPitch = snap.online ? (snap.latest.pitch - targetPitch) : 0;
                if (Math.abs(errY) < 0.015 && Math.abs(errPitch) < 1.2) {
                  state.status = `HOMED ✓ 2-pass aligned (R=${v.angleDeg.toFixed(1)}° P=${errPitch.toFixed(1)}° Z=${state.pos[2].toFixed(1)}mm)`;
                  renderHud();
                  break;
                }
                const nextZ = clamp(
                  state.pos[2] + clamp(errY * 55.0, -3.0, 3.0),
                  kinCfg.bounds.zMin + 10,
                  kinCfg.bounds.zMax - 15
                );
                const nextRot = [
                  state.rot[0],
                  clamp(state.rot[1] + clamp(-errPitch * 0.45, -2.0, 2.0), kinCfg.bounds.pitchMin, kinCfg.bounds.pitchMax),
                  state.rot[2],
                ];
                await moveSmoothTo([state.pos[0], state.pos[1], nextZ], 220, `Home Pass 2/2 (Pitch/Z #${iter})`, nextRot);
                await sleep(160);
              }
            }
          }
        }
        return;
      }

      if (k === 'l') {
        haltMotionKeepHold();
        const nextHold = !state.allHeld;
        await setAllHold(boards, motors, nextHold, opts.sim);
        state.allHeld = nextHold;
        state.status = nextHold
          ? 'All 8 motors LOCKED (holding torque ON).'
          : 'All 8 motors RELEASED (FREE — cables can move by hand).';
        renderHud();
        return;
      }

      if (k === 'x' || key === '\u001b') {
        haltMotionKeepHold();
        for (const b of boards) {
          if (!opts.sim) b.client.send('STOP');
        }
        for (const m of Object.values(motors)) m.held = false;
        state.allHeld = false;
        state.status = 'E-STOP RELEASED — all 8 motors FREE.';
        renderHud();
        return;
      }

      if (k === 'm') {
        haltMotionKeepHold('Opening pulley mapping wizard...');
        cleanupAndResolve('remap');
        return;
      }

      if (k === 'q') {
        haltMotionKeepHold('Stopping & exiting...');
        cleanupAndResolve('quit');
      }
    };

    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', onData);
    } else {
      process.on('SIGINT', () => shutdownFn().then(() => process.exit(0)));
    }
  });
}

// ---------------------------------------------------------------------------
// Entry Point
// ---------------------------------------------------------------------------
async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: cdpr [--ports=COM7,COM13,COM11,COM14] [--map] [--skip-map] [--sim] [--check] [--speed=30]');
    console.log('');
    console.log('  Uses the saved motor-to-pulley mapping from boards.json automatically.');
    console.log('  Pass --map (or press M inside the app) to re-run the pulley routing wizard.');
    console.log('  Press 1-8 inside the app to tension/loosen any individual cable.');
    return;
  }

  const kinCfg = loadKinematicsConfig();
  const boardConfig = loadBoardConfig();

  let devices;
  if (opts.sim) {
    devices = (boardConfig.boards.length ? boardConfig.boards : [1, 2, 3, 4].map((b) => ({ board: b, fallbackPort: `SIM${b}`, motors: [] }))).map((b, bi) => ({
      port: `SIM${b.board || bi + 1}`,
      serial: b.serial || `SIM_${bi + 1}`,
      boardNum: Number(b.board || bi + 1),
      cfgEntry: b,
    }));
  } else {
    devices =
      opts.ports === 'auto'
        ? detectXiaoDevices(boardConfig.boards)
        : opts.ports.split(',').map((s) => s.trim()).filter(Boolean).map((port, i) => ({
            port,
            serial: '',
            boardNum: i + 1,
            cfgEntry: boardConfig.boards.find((e) => e.fallbackPort && e.fallbackPort.toUpperCase() === port) || null,
          }));
    if (devices.length === 0) {
      throw new Error('No Seeed XIAO RP2040 boards detected on USB. Plug in the USB hub or run with --sim.');
    }
  }

  const boards = devices.map((d, bi) => ({
    index: d.boardNum ?? (bi + 1),
    port: d.port,
    serial: d.serial,
    cfgEntry: d.cfgEntry,
    client: opts.sim ? new MockClient(d.port) : new XiaoClient(d.port),
    motorIds: [bi * 2 + 1, bi * 2 + 2],
  }));

  const motors = {};
  for (let bi = 0; bi < boards.length; bi++) {
    const b = boards[bi];
    for (let ch = 1; ch <= 2; ch++) {
      const id = bi * 2 + ch;
      const mCfg = Array.isArray(b.cfgEntry?.motors) ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch) : null;
      const fixedMres = mCfg && mCfg.fixedMres ? Number(mCfg.fixedMres) : null;
      const pulley = (mCfg && mCfg.corner && kinCfg.pulleys[mCfg.corner]) ? mCfg.corner : (DEFAULT_PULLEY_BY_MOTOR[id] || 'TOP_FR');
      motors[id] = {
        id,
        board: b,
        ch,
        cfg: mCfg,
        online: opts.sim ? (mCfg ? mCfg.sgThresh !== null : true) : false,
        mres: fixedMres || 8,
        fixedMres,
        fullSteps: (mCfg && Number(mCfg.fullSteps)) || DEFAULT_FULL_STEPS,
        reelDir: (mCfg && Number(mCfg.reelDir) === -1) ? -1 : 1,
        pulley,
        held: false,
        lastHz: 0,
      };
    }

    if (!opts.sim) {
      b.client.onLine = (line) => {
        if (line.startsWith('TMC_SCAN ')) {
          try {
            const list = JSON.parse(line.slice(9));
            for (const d of list) {
              if (d.motor === 1 || d.motor === 2) {
                const gid = b.motorIds[d.motor - 1];
                const m = motors[gid];
                m.online = Boolean(d.connected);
                if (d.connected) {
                  m.mres = d.mres || 8;
                  m.held = Boolean(d.hold);
                } else {
                  m.mres = m.fixedMres || (d.motor === 2 ? 32 : 8);
                }
              }
            }
          } catch {}
        }
      };
    }
  }

  let phoneBridge = null;
  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    process.stdout.write('\x1b[?25h');
    if (phoneBridge) {
      phoneBridge.stop();
      phoneBridge = null;
    }
    await Promise.all(boards.map(async (b) => {
      try {
        if (!opts.sim) b.client.send('STOP');
        await b.client.close();
      } catch {}
    }));
  }

  console.log(opts.sim
    ? `Starting CDPR Kinematics CLI in SIMULATION mode (${Object.keys(motors).length} virtual motors)...`
    : `Connecting to ${boards.length} Seeed XIAO RP2040 board(s) (${boards.map((b) => `B${b.index}:${b.port}`).join(', ')})...`);

  try {
    if (!opts.sim) {
      // Open serial ports strictly SEQUENTIALLY. Windows usbser fails on some boards (e.g. COM14,
      // non-unique serial "7&...") with "A device attached to the system is not functioning" if they
      // are opened AFTER the others, so open non-unique-serial boards first, and if any port fails,
      // close everything and restart the sequence with the failing port at the front.
      let openOrder = boards.slice().sort((a, b) => Number(/&/.test(b.serial)) - Number(/&/.test(a.serial)));
      for (let round = 1; round <= 3; round++) {
        let failed = null;
        for (const b of openOrder) {
          try {
            await b.client.connect();
          } catch (err) {
            failed = { b, err };
            break;
          }
        }
        if (!failed) break;
        for (const b of boards) {
          const prevOnLine = b.client.onLine;
          b.client.closeNow();
          b.client = new XiaoClient(b.port);
          b.client.onLine = prevOnLine;
        }
        if (round === 3) throw failed.err;
        openOrder = [failed.b, ...openOrder.filter((x) => x !== failed.b)];
        await sleep(800);
      }
      // Handshake all boards in parallel once every port is open
      await Promise.all(boards.map(async (b) => {
        for (let attempt = 1; attempt <= 4; attempt++) {
          try {
            await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 2000);
            break;
          } catch (err) {
            if (attempt === 4) throw err;
            await sleep(300);
          }
        }
        await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 3500);
        for (const id of b.motorIds) {
          const m = motors[id];
          if (m.online) {
            await b.client.command(`TMC_CURRENT ${m.ch} ${opts.irun} ${opts.ihold} 20`, (l) => l.startsWith('TMC_OK '), 2000);
          }
          await b.client.command(`TMC_HOLD ${m.ch} on`, (l) => l.startsWith('TMC_OK '), 2000);
          m.held = true;
        }
      }));
    } else {
      for (const m of Object.values(motors)) m.held = true;
    }

    const sync = new StepSynchronizer(kinCfg, motors, MAX_RATE_HZ);

    if (opts.check) {
      printKinematicTable(motors, kinCfg, sync);
      const homeChk = checkPoseFeasible({ pos: kinCfg.homePos, rot: [0, 0, 0] }, kinCfg);
      console.log(
        `Home pose (${kinCfg.homePos.join(', ')}) mm feasibility: ` +
        `${homeChk.ok ? 'OK' : 'FAIL (' + homeChk.reason + ')'}` +
        (homeChk.wrench ? ` | Tensions: ${homeChk.wrench.minTension.toFixed(2)}..${homeChk.wrench.maxTension.toFixed(2)} N` : '')
      );
      await shutdown();
      return;
    }

    // Automatically reuse the saved pulley mapping from boards.json when all connected
    // motors have valid, unique corners. Pass --map (or press M in the HUD) to remap.
    const motorIdsAll = Object.keys(motors).map(Number);
    const savedCorners = motorIdsAll
      .map((id) => motors[id].cfg?.corner)
      .filter((c) => c && kinCfg.pulleys[c]);
    const hasCompleteSavedMap =
      savedCorners.length === motorIdsAll.length &&
      new Set(savedCorners).size === motorIdsAll.length;

    // Start built-in Phone Gyroscope + Camera + 3D Spatial Viewer HTTP + Cloudflare HTTPS tunnel
    if (!opts.noPhone) {
      phoneBridge = new PhoneImuBridge();
      phoneBridge.setRobotState({
        pos: [kinCfg.homePos[0], kinCfg.homePos[1], getTuning(kinCfg).startZMm],
        bounds: kinCfg.bounds,
        pulleys: kinCfg.pulleys,
        trimMotorId: null,
        motors: Object.keys(motors).map(Number).sort((a, b) => a - b).map((id) => ({
          id,
          pulley: motors[id].pulley,
          hz: 0,
          held: motors[id].held,
        })),
      });
      await phoneBridge.start();
      if (!opts.noCam) {
        phoneBridge.openCameraWindow();
      }
    }

    let runWizard = opts.forceMap || (!opts.skipMap && !hasCompleteSavedMap);
    while (true) {
      if (runWizard) {
        const ok = await runPulleyMappingWizard(motors, boardConfig, kinCfg, sync, opts.sim);
        if (!ok) break;
        sync.resetHome({ pos: [kinCfg.homePos[0], kinCfg.homePos[1], getTuning(kinCfg).startZMm], rot: kinCfg.homeRotDeg || [0, 0, 0] });
      }
      const nextAction = await runFlightMode(boards, motors, boardConfig, kinCfg, sync, opts, shutdown, phoneBridge);
      if (nextAction === 'remap') {
        runWizard = true;
        continue;
      }
      break;
    }

    await shutdown();
    console.log('Motors safely stopped. Goodbye!');
  } catch (err) {
    await shutdown();
    throw err;
  }
}

main().catch((err) => {
  process.stdout.write('\x1b[?25h');
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
