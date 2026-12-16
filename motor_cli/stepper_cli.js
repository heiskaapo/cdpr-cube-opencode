'use strict';

const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const MAX_RATE_HZ = 40000; // Firmware SET supports up to 50,000 p/s (no 500 ms watchdog drop!)
const FULL_STEPS = 200;    // NEMA 17 = 200 full steps / rev
const MRES_LEVELS = [1, 2, 4, 8, 16, 32, 64, 128, 256];

function parseArgs(argv) {
  const opts = { port: 'auto', motor: 2, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--port' && argv[i + 1]) opts.port = argv[++i].toUpperCase();
    else if (a.startsWith('--port=')) opts.port = a.slice(7).toUpperCase();
    else if (a === '--motor' && argv[i + 1]) opts.motor = Number(argv[++i]);
    else if (a.startsWith('--motor=')) opts.motor = Number(a.slice(8));
  }
  if (opts.port === 'AUTO') opts.port = 'auto';
  if (opts.motor !== 1 && opts.motor !== 2) opts.motor = 2;
  return opts;
}

function detectXiaoPort() {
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
  for (const d of list) {
    const m = /\b(COM[1-9]\d*)\b/i.exec(d?.Name || '');
    const id = String(d?.Id || '');
    if (m && /VID_2E8A&PID_(000A|8042|010A|800A|810A)/i.test(id)) {
      return m[1].toUpperCase();
    }
  }
  throw new Error('No Seeed XIAO RP2040 found on USB. Check cable or pass --port=COMx.');
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rpmToHz(rpm, mres) {
  return Math.round((rpm * FULL_STEPS * mres) / 60);
}

function maxRpmFor(mres) {
  return Math.min(300, (MAX_RATE_HZ * 60) / (FULL_STEPS * mres));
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
            const err = new Error(evt.message || 'Serial error');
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
        reject(new Error(`Timeout waiting for ${cmd}`));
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
    console.log('Usage: motor-cli [--port=COMx] [--motor=1|2]');
    return;
  }

  const port = opts.port === 'auto' ? detectXiaoPort() : opts.port;
  const client = new XiaoClient(port);

  const state = {
    selected: opts.motor, // 1 or 2
    status: `Connecting to ${port}...`,
    quitting: false,
    motors: {
      1: { rpm: 0, current: 16, mres: 8, online: false },
      2: { rpm: 0, current: 16, mres: 8, online: false },
    },
  };

  let initialized = false;
  let lastFrame = '';

  function render() {
    if (state.quitting) return;
    const fmtMotor = (id) => {
      const m = state.motors[id];
      const mark = state.selected === id ? '>' : ' ';
      const uart = m.online ? 'UART OK' : 'STEP/DIR';
      const hz = rpmToHz(m.rpm, m.mres);
      const pct = Math.round((m.current / 31) * 100);
      return [
        `${mark} MOTOR ${id}  (${uart})`,
        `    Speed:     ${m.rpm.toFixed(0).padStart(4)} RPM   (${String(hz).padStart(6)} pulses/s)`,
        `    Current:   ${String(m.current).padStart(2)} / 31  (${String(pct).padStart(3)}%)`,
        `    Step Size: 1/${String(m.mres).padEnd(3)}   (keeps RPM & Current locked)`,
      ];
    };

    const rows = [
      '==============================================================',
      `  CDPR Motor Controller  ·  ${port}`,
      '==============================================================',
      ...fmtMotor(1),
      '',
      ...fmtMotor(2),
      '--------------------------------------------------------------',
      '  HOTKEYS:',
      '    [1] / [2]       Select Motor 1 or Motor 2',
      '    [Up] / [Down]   Speed  +5 / -5 RPM  (Left/Right = +/-1 RPM)',
      '    [W]  / [S]      Current +2 / -2     (IRUN 1..31)',
      '    [D]  / [A]      Step Size finer / coarser  (or [.] / [,])',
      '    [R]             Reverse direction',
      '    [Space]         STOP all motors',
      '    [Q]             Stop & Quit',
      '--------------------------------------------------------------',
      `  ${state.status}`,
    ];

    const body = rows.map((r) => `${r}\x1b[K`).join('\n') + '\x1b[J';
    if (body === lastFrame && initialized) return;
    lastFrame = body;
    const prefix = initialized ? '\x1b[?2026h\x1b[H' : '\x1b[?25l\x1b[2J\x1b[H\x1b[?2026h';
    initialized = true;
    process.stdout.write(`${prefix}${body}\x1b[?2026l`);
  }

  function pushSpeeds() {
    const hz1 = clamp(rpmToHz(state.motors[1].rpm, state.motors[1].mres), -MAX_RATE_HZ, MAX_RATE_HZ);
    const hz2 = clamp(rpmToHz(state.motors[2].rpm, state.motors[2].mres), -MAX_RATE_HZ, MAX_RATE_HZ);
    if (hz1 === 0 && hz2 === 0) client.send('STOP');
    else client.send(`SET ${hz1} ${hz2}`);
  }

  function changeSpeed(deltaRpm) {
    const m = state.motors[state.selected];
    const cap = Math.floor(maxRpmFor(m.mres));
    m.rpm = clamp(m.rpm + deltaRpm, -cap, cap);
    pushSpeeds();
    state.status = `M${state.selected} Speed -> ${m.rpm} RPM (Current ${m.current}/31, Step 1/${m.mres})`;
    render();
  }

  function changeCurrent(delta) {
    const m = state.motors[state.selected];
    m.current = clamp(m.current + delta, 1, 31);
    const ihold = Math.max(1, Math.min(m.current, Math.round(m.current * 0.4)));
    client.send(`TMC_CURRENT ${state.selected} ${m.current} ${ihold} 20`);
    state.status = `M${state.selected} Current -> ${m.current}/31 (IHOLD=${ihold})`;
    render();
  }

  function changeStepSize(dir) {
    const id = state.selected;
    const m = state.motors[id];
    const idx = Math.max(0, MRES_LEVELS.indexOf(m.mres));
    const nextIdx = clamp(idx + dir, 0, MRES_LEVELS.length - 1);
    if (nextIdx === idx) return;
    m.mres = MRES_LEVELS[nextIdx];
    const cap = Math.floor(maxRpmFor(m.mres));
    m.rpm = clamp(m.rpm, -cap, cap);
    const newHz = clamp(rpmToHz(m.rpm, m.mres), -MAX_RATE_HZ, MAX_RATE_HZ);
    // Keep exact RPM & current locked: update CHOPCONF.MRES and pulse rate together!
    client.send(`TMC_MRES ${id} ${m.mres}`);
    pushSpeeds();
    state.status = `M${id} Step Size -> 1/${m.mres} (${newHz} p/s · locked at ${m.rpm} RPM, Current ${m.current}/31)`;
    render();
  }

  function stopAll() {
    state.motors[1].rpm = 0;
    state.motors[2].rpm = 0;
    client.send('STOP');
    state.status = 'STOPPED (both motors disabled).';
    render();
  }

  async function quit() {
    if (state.quitting) return;
    state.quitting = true;
    process.stdout.write('\x1b[?25h\n');
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.pause();
    }
    try { client.send('STOP'); await client.close(); } catch {}
    process.exit(0);
  }

  client.onLine = (line) => {
    if (line.startsWith('TMC_SCAN ')) {
      try {
        const list = JSON.parse(line.slice(9));
        for (const d of list) {
          if (d.motor === 1 || d.motor === 2) {
            state.motors[d.motor].online = Boolean(d.connected);
            if (d.connected) {
              state.motors[d.motor].mres = d.mres || 8;
              state.motors[d.motor].current = d.irun || 16;
            }
          }
        }
        // Auto-select whichever motor has UART online if current selection is offline
        if (!state.motors[state.selected].online) {
          const other = state.selected === 1 ? 2 : 1;
          if (state.motors[other].online) state.selected = other;
        }
        state.status = `Ready · Motor ${state.selected} selected (Up/Down=RPM, W/S=Current, D/A=Step Size)`;
        render();
      } catch {}
    } else if (line.startsWith('TMC_OK ')) {
      try {
        const d = JSON.parse(line.slice(7));
        if (d.connected && (d.motor === 1 || d.motor === 2)) {
          state.motors[d.motor].online = true;
          state.motors[d.motor].mres = d.mres || state.motors[d.motor].mres;
          state.motors[d.motor].current = d.irun || state.motors[d.motor].current;
          render();
        }
      } catch {}
    }
  };

  client.onError = (err) => {
    state.status = `Serial error: ${err.message}`;
    render();
    quit();
  };

  render();
  await client.connect();
  await client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 3000);
  await client.command('STOP', (l) => l === 'IDLE', 2000);
  state.status = 'Scanning TMC2209 UART drivers...';
  render();
  client.send('TMC_SCAN');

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

      const k = key.toLowerCase();
      if (key === '1') { state.selected = 1; state.status = 'Selected Motor 1'; render(); }
      else if (key === '2') { state.selected = 2; state.status = 'Selected Motor 2'; render(); }
      else if (k === 'w') changeCurrent(+2);
      else if (k === 's') changeCurrent(-2);
      else if (k === 'd' || key === '.' || key === ']') changeStepSize(+1);
      else if (k === 'a' || key === ',' || key === '[') changeStepSize(-1);
      else if (k === 'r') {
        const m = state.motors[state.selected];
        m.rpm = -m.rpm || 0;
        pushSpeeds();
        state.status = `M${state.selected} Reversed -> ${m.rpm} RPM`;
        render();
      } else if (key === ' ') stopAll();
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
