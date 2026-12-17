'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const BOARDS_CONFIG = path.join(__dirname, 'boards.json');
const MAX_RATE_HZ = 40000; // Firmware SET supports up to 50,000 p/s (no 500 ms watchdog drop!)
const FULL_STEPS = 200;    // NEMA 17 = 200 full steps / rev
const MRES_LEVELS = [1, 2, 4, 8, 16, 32, 64, 128, 256];

function parseArgs(argv) {
  const opts = { ports: 'auto', motor: 1, all: false, check: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--check') opts.check = true;
    else if (a === '--all') opts.all = true;
    else if ((a === '--port' || a === '--ports') && argv[i + 1]) opts.ports = argv[++i].toUpperCase();
    else if (a.startsWith('--port=')) opts.ports = a.slice(7).toUpperCase();
    else if (a.startsWith('--ports=')) opts.ports = a.slice(8).toUpperCase();
    else if (a === '--motor' && argv[i + 1]) opts.motor = Number(argv[++i]);
    else if (a.startsWith('--motor=')) opts.motor = Number(a.slice(8));
  }
  if (opts.ports === 'AUTO') opts.ports = 'auto';
  return opts;
}

function loadBoardConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(BOARDS_CONFIG, 'utf8'));
    if (Array.isArray(cfg?.boards)) return cfg;
  } catch {}
  return { boards: [] };
}

function saveBoardConfig(cfg) {
  try {
    fs.writeFileSync(BOARDS_CONFIG, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  } catch {}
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
  if (found.length === 0) {
    throw new Error('No Seeed XIAO RP2040 found on USB. Check cables or pass --ports=COM7,COM13,COM11,COM14.');
  }
  return found;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rpmToHz(rpm, mres, fullSteps = FULL_STEPS) {
  return Math.round((rpm * fullSteps * mres) / 60);
}

function maxRpmFor(mres, fullSteps = FULL_STEPS) {
  return Math.min(300, (MAX_RATE_HZ * 60) / (fullSteps * mres));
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

  command(cmd, pred, timeoutMs = 2500) {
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

  async close() {
    if (this.closed || !this.proc) return;
    try { this.send('__CLOSE__'); this.proc.stdin.end(); } catch {}
    await new Promise((r) => {
      const t = setTimeout(() => { try { this.proc.kill(); } catch {} r(); }, 400);
      this.proc.once('exit', () => { clearTimeout(t); r(); });
    });
  }

  closeNow() {
    if (!this.proc) return;
    try { this.send('__CLOSE_NOW__'); } catch {}
    try { this.proc.kill(); } catch {}
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: motor-cli [--ports=COM7,COM11] [--motor=1..8] [--all] [--check]');
    console.log('Auto-detects ALL connected Seeed XIAO RP2040 boards (2 motors per board, up to 8 motors).');
    return;
  }

  const boardConfig = loadBoardConfig();
  const devices =
    opts.ports === 'auto'
      ? detectXiaoDevices(boardConfig.boards)
      : opts.ports.split(',').map((s) => s.trim()).filter(Boolean).map((port, i) => ({
          port,
          serial: '',
          boardNum: i + 1,
          cfgEntry: boardConfig.boards.find((e) => e.fallbackPort && e.fallbackPort.toUpperCase() === port) || null,
        }));
  const ports = devices.map((d) => d.port);

  // Build board + global motor table using boards.json order (Board 1 -> M1,M2; Board 2 -> M3,M4; etc.)
  const boards = devices.map((d, bi) => ({
    index: d.boardNum ?? (bi + 1),
    port: d.port,
    serial: d.serial,
    cfgEntry: d.cfgEntry,
    client: new XiaoClient(d.port),
    motorIds: [bi * 2 + 1, bi * 2 + 2],
  }));

  const totalMotors = boards.length * 2;
  const motors = {};
  for (let bi = 0; bi < boards.length; bi++) {
    const b = boards[bi];
    for (let ch = 1; ch <= 2; ch++) {
      const id = bi * 2 + ch;
      const mCfg = Array.isArray(b.cfgEntry?.motors) ? b.cfgEntry.motors.find((x) => Number(x.ch) === ch) : null;
      const fixedMres = mCfg && mCfg.fixedMres ? Number(mCfg.fixedMres) : null;
      motors[id] = {
        id,
        board: b,
        ch, // 1 or 2 on that XIAO board
        cfg: mCfg,
        rpm: 0,
        current: 16,
        mres: fixedMres || 8,
        fixedMres,
        fullSteps: (mCfg && Number(mCfg.fullSteps)) || FULL_STEPS,
        online: false,
      };
    }
  }

  const state = {
    selected: opts.all ? 0 : clamp(opts.motor, 1, totalMotors), // 0 = ALL motors
    status: `Connecting to ${boards.length} XIAO board(s): ${ports.join(', ')}...`,
    quitting: false,
  };

  let initialized = false;
  let lastFrame = '';

  function targetMotorIds() {
    if (state.selected === 0) return Object.keys(motors).map(Number);
    return [state.selected];
  }

  function render() {
    if (state.quitting || opts.check) return;
    const selLabel = state.selected === 0 ? `ALL (${totalMotors} motors)` : `Motor ${state.selected}`;
    const rows = [
      '====================================================================',
      `  CDPR Multi-Board Motor Controller  ·  ${boards.length} XIAO / ${totalMotors} Motors (${ports.join(', ')})`,
      '====================================================================',
    ];

    for (const b of boards) {
      rows.push(`  [BOARD ${b.index} · ${b.port}]`);
      for (const id of b.motorIds) {
        const m = motors[id];
        const mark = state.selected === 0 ? '*' : (state.selected === id ? '>' : ' ');
        const uart = m.online ? 'UART OK ' : 'STEP/DIR';
        const hz = rpmToHz(m.rpm, m.mres, m.fullSteps);
        const pct = Math.round((m.current / 31) * 100);
        const deg = m.fullSteps === 400 ? '0.9d' : '1.8d';
        rows.push(
          `  ${mark} M${id} (ch${m.ch} · ${uart})  ` +
          `Speed: ${m.rpm.toFixed(0).padStart(4)} RPM (${String(hz).padStart(6)} p/s)  ` +
          `Curr: ${String(m.current).padStart(2)}/31 (${String(pct).padStart(3)}%)  ` +
          `Step: 1/${String(m.mres).padEnd(3)} ${deg}`
        );
      }
      rows.push('');
    }

    rows.push(
      '--------------------------------------------------------------------',
      `  SELECTED: ${selLabel}`,
      `    [1]..[${totalMotors}]       Select single motor  |  [0] or [Tab]  Select ALL ${totalMotors} motors`,
      '    [Up] / [Down]   Speed  +5 / -5 RPM     |  [Right]/[Left]  +/-1 RPM',
      '    [W]  / [S]      Current +2 / -2 (1..31)|  [D] / [A]       Step size finer/coarser',
      '    [E]             Toggle 1.8d/0.9d motor |  [R] / [Z]       Reverse / Zero selected',
      '    [Space]         EMERGENCY STOP ALL     |  [Q]             Stop all & Quit',
      '--------------------------------------------------------------------',
      `  ${state.status}`
    );

    const body = rows.map((r) => `${r}\x1b[K`).join('\n') + '\x1b[J';
    if (body === lastFrame && initialized) return;
    lastFrame = body;
    const prefix = initialized ? '\x1b[?2026h\x1b[H' : '\x1b[?25l\x1b[2J\x1b[H\x1b[?2026h';
    initialized = true;
    process.stdout.write(`${prefix}${body}\x1b[?2026l`);
  }

  function pushBoardSpeeds(b) {
    const m1 = motors[b.motorIds[0]];
    const m2 = motors[b.motorIds[1]];
    const hz1 = clamp(rpmToHz(m1.rpm, m1.mres, m1.fullSteps), -MAX_RATE_HZ, MAX_RATE_HZ);
    const hz2 = clamp(rpmToHz(m2.rpm, m2.mres, m2.fullSteps), -MAX_RATE_HZ, MAX_RATE_HZ);
    if (hz1 === 0 && hz2 === 0) b.client.send('STOP');
    else b.client.send(`SET ${hz1} ${hz2}`);
  }

  function pushSpeedsForIds(ids) {
    const touched = new Set(ids.map((id) => motors[id].board));
    for (const b of touched) pushBoardSpeeds(b);
  }

  function changeSpeed(deltaRpm) {
    const ids = targetMotorIds();
    for (const id of ids) {
      const m = motors[id];
      const cap = Math.floor(maxRpmFor(m.mres, m.fullSteps));
      m.rpm = clamp(m.rpm + deltaRpm, -cap, cap);
    }
    pushSpeedsForIds(ids);
    if (ids.length === 1) {
      const m = motors[ids[0]];
      state.status = `M${m.id} (${m.board.port}) -> ${m.rpm} RPM (Current ${m.current}/31, Step 1/${m.mres})`;
    } else {
      state.status = `ALL ${ids.length} motors -> ${deltaRpm >= 0 ? '+' : ''}${deltaRpm} RPM`;
    }
    render();
  }

  function changeCurrent(delta) {
    const ids = targetMotorIds();
    let changed = 0;
    for (const id of ids) {
      const m = motors[id];
      const next = clamp(m.current + delta, 1, 31);
      if (next === m.current) continue; // Clamp guard: never resend at 1 or 31!
      m.current = next;
      const ihold = Math.max(1, Math.min(m.current, Math.round(m.current * 0.4)));
      m.board.client.send(`TMC_CURRENT ${m.ch} ${m.current} ${ihold} 20`);
      changed++;
    }
    if (changed === 0) {
      state.status = `Current already at ${delta > 0 ? 'MAX (31/31)' : 'MIN (1/31)'}`;
    } else if (ids.length === 1) {
      const m = motors[ids[0]];
      state.status = `M${m.id} (${m.board.port}) Current -> ${m.current}/31`;
    } else {
      state.status = `ALL ${ids.length} motors Current ${delta > 0 ? '+' : ''}${delta}`;
    }
    render();
  }

  function changeStepSize(dir) {
    const ids = targetMotorIds();
    let changed = 0;
    for (const id of ids) {
      const m = motors[id];
      if (!m.online) continue; // STEP/DIR-only drivers are locked to hardware MS1/MS2 pins
      const idx = Math.max(0, MRES_LEVELS.indexOf(m.mres));
      const nextIdx = clamp(idx + dir, 0, MRES_LEVELS.length - 1);
      if (nextIdx === idx) continue;
      m.mres = MRES_LEVELS[nextIdx];
      const cap = Math.floor(maxRpmFor(m.mres, m.fullSteps));
      m.rpm = clamp(m.rpm, -cap, cap);
      const newHz = clamp(rpmToHz(m.rpm, m.mres, m.fullSteps), -MAX_RATE_HZ, MAX_RATE_HZ);
      m.board.client.send(`TMC_MRES ${m.ch} ${m.mres} ${newHz}`);
      changed++;
    }
    if (changed > 0) {
      if (ids.length === 1) {
        const m = motors[ids[0]];
        state.status = `M${m.id} (${m.board.port}) Step -> 1/${m.mres} (locked at ${m.rpm} RPM)`;
      } else {
        state.status = `Updated Step Size on ${changed} UART motor(s) (STEP/DIR motors kept at HW MRES)`;
      }
      render();
    } else if (ids.length === 1 && !motors[ids[0]].online) {
      const m = motors[ids[0]];
      state.status = `M${m.id} is STEP/DIR-only (hardware locked at 1/${m.mres})`;
      render();
    }
  }

  function toggleMotorStepAngle() {
    const ids = targetMotorIds();
    for (const id of ids) {
      const m = motors[id];
      m.fullSteps = m.fullSteps === 400 ? 200 : 400;
      if (m.cfg) m.cfg.fullSteps = m.fullSteps;
      const cap = Math.floor(maxRpmFor(m.mres, m.fullSteps));
      m.rpm = clamp(m.rpm, -cap, cap);
    }
    saveBoardConfig(boardConfig);
    pushSpeedsForIds(ids);
    state.status = ids.length === 1
      ? `M${ids[0]} step angle -> ${motors[ids[0]].fullSteps === 400 ? '0.9 deg (400/rev)' : '1.8 deg (200/rev)'} (saved)`
      : `Toggled 1.8d/0.9d step angle on ALL ${ids.length} motors (saved)`;
    render();
  }

  function reverseSelected() {
    const ids = targetMotorIds();
    for (const id of ids) {
      motors[id].rpm = -motors[id].rpm || 0;
    }
    pushSpeedsForIds(ids);
    state.status = ids.length === 1
      ? `M${ids[0]} Reversed -> ${motors[ids[0]].rpm} RPM`
      : `Reversed ALL ${ids.length} motors`;
    render();
  }

  function zeroSelected() {
    const ids = targetMotorIds();
    for (const id of ids) motors[id].rpm = 0;
    pushSpeedsForIds(ids);
    state.status = ids.length === 1 ? `M${ids[0]} Stopped (0 RPM)` : `Stopped ALL ${ids.length} motors`;
    render();
  }

  function stopAll() {
    for (const id of Object.keys(motors)) motors[id].rpm = 0;
    for (const b of boards) b.client.send('STOP');
    state.status = `STOPPED ALL ${totalMotors} motors across ${boards.length} board(s).`;
    render();
  }

  async function quit() {
    if (state.quitting) return;
    state.quitting = true;
    if (!opts.check) process.stdout.write('\x1b[?25h\n');
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.pause();
    }
    await Promise.all(boards.map(async (b) => {
      try { b.client.send('STOP'); await b.client.close(); } catch {}
    }));
    process.exit(0);
  }

  // Wire line listeners for each board
  for (const b of boards) {
    b.client.onLine = (line) => {
      if (line.startsWith('TMC_SCAN ')) {
        try {
          const list = JSON.parse(line.slice(9));
          for (const d of list) {
            if (d.motor === 1 || d.motor === 2) {
              const gid = b.motorIds[d.motor - 1];
              motors[gid].online = Boolean(d.connected);
              if (d.connected) {
                motors[gid].mres = d.mres || 8;
                motors[gid].current = d.irun || 16;
              } else {
                motors[gid].mres = motors[gid].fixedMres || (d.motor === 2 ? 32 : 8);
              }
            }
          }
          render();
        } catch {}
      } else if (line.startsWith('TMC_OK ')) {
        try {
          const d = JSON.parse(line.slice(7));
          if (d.motor === 1 || d.motor === 2) {
            const gid = b.motorIds[d.motor - 1];
            if (d.connected) motors[gid].online = true;
            if (d.mres) motors[gid].mres = d.mres;
            if (d.irun) motors[gid].current = d.irun;
            render();
          }
        } catch {}
      }
    };
    b.client.onError = (err) => {
      state.status = `Serial error: ${err.message}`;
      render();
      quit();
    };
  }

  render();

  // Connect & handshake ALL boards in parallel
  await Promise.all(boards.map(async (b) => {
    await b.client.connect();
    await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 3000);
    await b.client.command('STOP', (l) => l === 'IDLE', 2000);
    await b.client.command('TMC_SCAN', (l) => l.startsWith('TMC_SCAN '), 3000);
  }));

  if (opts.check) {
    for (const b of boards) {
      const summary = b.motorIds.map((id) => {
        const m = motors[id];
        return `M${id}(ch${m.ch}:${m.online ? `UART_OK,1/${m.mres},I=${m.current}` : `STEP/DIR,HW=1/${m.mres}`})`;
      }).join(' | ');
      console.log(`BOARD ${b.index} [${b.port}]: ${summary}`);
    }
    await Promise.all(boards.map((b) => b.client.close()));
    return;
  }

  state.status = `Ready · ${boards.length} XIAO boards (${totalMotors} motors) online · [1..${totalMotors}] select, [0] ALL`;
  render();

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      if (key === '\u0003') { quit(); return; }
      if (key === '\u001b[A') { changeSpeed(+5); return; }  // Up
      if (key === '\u001b[B') { changeSpeed(-5); return; }  // Down
      if (key === '\u001b[C') { changeSpeed(+1); return; }  // Right
      if (key === '\u001b[D') { changeSpeed(-1); return; }  // Left
      if (key === '\u001b[5~') { changeStepSize(+1); return; } // PgUp
      if (key === '\u001b[6~') { changeStepSize(-1); return; } // PgDn

      if (key === '0' || key === '\t') {
        state.selected = state.selected === 0 ? 1 : 0;
        state.status = state.selected === 0
          ? `Selected ALL ${totalMotors} motors (synced)`
          : 'Selected Motor 1';
        render();
        return;
      }
      if (/^[1-8]$/.test(key)) {
        const id = Number(key);
        if (id <= totalMotors) {
          state.selected = id;
          state.status = `Selected M${id} (Board ${motors[id].board.index} · ${motors[id].board.port} ch${motors[id].ch})`;
          render();
        }
        return;
      }

      const k = key.toLowerCase();
      if (k === 'w') changeCurrent(+2);
      else if (k === 's') changeCurrent(-2);
      else if (k === 'd' || key === '.' || key === ']') changeStepSize(+1);
      else if (k === 'a' || key === ',' || key === '[') changeStepSize(-1);
      else if (k === 'e') toggleMotorStepAngle();
      else if (k === 'r') reverseSelected();
      else if (k === 'z') zeroSelected();
      else if (key === ' ') stopAll();
      else if (k === 'q' || key === '\u001b') quit();
    });
  } else {
    process.on('SIGINT', quit);
    process.on('SIGTERM', quit);
  }
}

main().catch((err) => {
  process.stdout.write('\x1b[?25h');
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
