'use strict';

const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE_SCRIPT = path.join(__dirname, 'motor_control', 'serial-bridge.ps1');
const MAX_RATE = 50000;

function parseArgs(argv) {
  const opts = {
    port: 'auto',
    microsteps: 8,   // TMC2208 default MS1/MS2 low = 8 microsteps
    fullSteps: 200,  // MOONS' NEMA 17 = 200 full steps/rev
    accelRps2: 3.0,  // smooth slew limit in rev/s^2 so sudden jumps/reversals don't slip
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };
    if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node stepper_cli.js [options]

Interactive live CLI controller for running BOTH Seeed XIAO stepper motors
simultaneously with real-time speed and direction control.

Options:
  --port <COMx|auto>   Serial COM port (default: auto)
  --microsteps <n>     Driver microsteps per full step (default: 8)
  --full-steps <n>     Motor full steps per rev (default: 200)
  --accel <rev/s^2>    Smooth acceleration limit in rev/s^2 (default: 3.0)
`);
      process.exit(0);
    } else if (arg === '--port') opts.port = next();
    else if (arg === '--microsteps') opts.microsteps = Number(next());
    else if (arg === '--full-steps') opts.fullSteps = Number(next());
    else if (arg === '--accel') opts.accelRps2 = Number(next());
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function detectXiaoPort() {
  const ps =
    '$p = @(Get-CimInstance Win32_SerialPort | Select-Object DeviceID, PNPDeviceID); ' +
    'if ($p.Count -eq 0) { "[]" } else { ConvertTo-Json -InputObject $p -Compress }';
  const raw = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', ps],
    { encoding: 'utf8', windowsHide: true }
  );
  const parsed = JSON.parse(raw.trim() || '[]');
  const list = Array.isArray(parsed) ? parsed : [parsed];
  const runtime = list.find((p) => /VID_2886&PID_802F/i.test(String(p.PNPDeviceID || '')));
  if (runtime) return runtime.DeviceID;
  const boot = list.find((p) => /VID_2886&PID_002F/i.test(String(p.PNPDeviceID || '')));
  if (boot) throw new Error(`XIAO on ${boot.DeviceID} is in bootloader mode (PID 002F).`);
  throw new Error('No Seeed XIAO SAMD21 found on USB.');
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function speedBar(rate, scaleMax = 16000, halfWidth = 14) {
  const norm = clamp(rate / scaleMax, -1, 1);
  const filled = Math.round(Math.abs(norm) * halfWidth);
  if (rate < 0) {
    return '[' + ' '.repeat(halfWidth - filled) + '<'.repeat(filled) + '|' + ' '.repeat(halfWidth) + ']';
  }
  if (rate > 0) {
    return '[' + ' '.repeat(halfWidth) + '|' + '>'.repeat(filled) + ' '.repeat(halfWidth - filled) + ']';
  }
  return '[' + ' '.repeat(halfWidth) + '|' + ' '.repeat(halfWidth) + ']';
}

function dirTag(rate) {
  if (rate > 0) return 'FWD (CW) ';
  if (rate < 0) return 'REV (CCW)';
  return 'STOPPED  ';
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const port = opts.port === 'auto' ? detectXiaoPort() : opts.port.toUpperCase();
  const stepsPerRev = Math.max(1, Math.round(opts.microsteps * opts.fullSteps));
  const toRps = (hz) => hz / stepsPerRev;
  const toRpm = (hz) => (hz * 60) / stepsPerRev;

  const state = {
    connected: false,
    statusMsg: `Connecting to ${port}...`,
    firmware: '',
    // Master target speed (signed pulses/s) and mode
    targetRate: 0,
    actual1: 0,
    actual2: 0,
    lastSent1: 0,
    lastSent2: 0,
    motorMode: 'both', // 'both' | 'm1' | 'm2'
    opposite: false,   // false: M2 = M1, true: M2 = -M1
    quitting: false,
    lastRx: '-',
  };

  // Step sizes (in pulses/s, derived cleanly from stepsPerRev)
  const STEP_FINE = Math.max(10, Math.round(0.05 * stepsPerRev));   // 0.05 rev/s (80 p/s @ 1/8)
  const STEP_MED = Math.max(20, Math.round(0.25 * stepsPerRev));    // 0.25 rev/s (400 p/s @ 1/8)
  const STEP_COARSE = Math.max(50, Math.round(1.0 * stepsPerRev));  // 1.00 rev/s (1600 p/s @ 1/8)
  const TICK_MS = 25; // 40 Hz smooth slew loop
  const MAX_SLEW_PER_TICK = Math.max(20, Math.round((opts.accelRps2 * stepsPerRev * TICK_MS) / 1000));

  const proc = spawn(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      BRIDGE_SCRIPT,
      '-Port',
      port,
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
  );

  const send = (cmd) => {
    if (proc.stdin.writable) proc.stdin.write(`${cmd}\n`);
  };

  function desiredRates() {
    const t = state.targetRate;
    if (state.motorMode === 'm1') return [t, 0];
    if (state.motorMode === 'm2') return [0, t];
    return [t, state.opposite ? -t : t];
  }

  function slewStep(current, target) {
    const diff = target - current;
    if (Math.abs(diff) <= MAX_SLEW_PER_TICK) return target;
    return current + Math.sign(diff) * MAX_SLEW_PER_TICK;
  }

  function render() {
    const [d1, d2] = desiredRates();
    const modeLabel =
      state.motorMode === 'both'
        ? state.opposite
          ? 'BOTH SIMULTANEOUS (OPPOSITE DIR)'
          : 'BOTH SIMULTANEOUS (SAME DIR)'
        : state.motorMode === 'm1'
          ? 'MOTOR 1 ONLY'
          : 'MOTOR 2 ONLY';

    const lines = [
      '\x1b[2J\x1b[H',
      '========================================================================',
      '  CDPR Cube · Live Dual-Stepper CLI Controller (Seeed XIAO SAMD21)',
      '========================================================================',
      `  Status:  ${state.statusMsg}`,
      `  Mode:    ${modeLabel}   (${stepsPerRev} steps/rev @ 1/${opts.microsteps})`,
      `  Target:  ${toRps(state.targetRate).toFixed(2).padStart(7)} rev/s | ${toRpm(state.targetRate).toFixed(1).padStart(7)} RPM | ${String(state.targetRate).padStart(6)} pulses/s`,
      '------------------------------------------------------------------------',
      `  MOTOR 1 (D2/D1/D0)  ${dirTag(state.actual1)}  ${speedBar(state.actual1)}`,
      `    Actual: ${toRps(state.actual1).toFixed(2).padStart(6)} rev/s | ${toRpm(state.actual1).toFixed(1).padStart(7)} RPM | ${String(state.actual1).padStart(6)} p/s  (target: ${d1} p/s)`,
      '',
      `  MOTOR 2 (D8/D7/D9)  ${dirTag(state.actual2)}  ${speedBar(state.actual2)}`,
      `    Actual: ${toRps(state.actual2).toFixed(2).padStart(6)} rev/s | ${toRpm(state.actual2).toFixed(1).padStart(7)} RPM | ${String(state.actual2).padStart(6)} p/s  (target: ${d2} p/s)`,
      '------------------------------------------------------------------------',
      '  CONTROLS:',
      `    [Up / W]      Speed +${toRps(STEP_MED).toFixed(2)} rev/s   |   [Down / S]   Speed -${toRps(STEP_MED).toFixed(2)} rev/s`,
      `    [Right / D]   Fine  +${toRps(STEP_FINE).toFixed(2)} rev/s   |   [Left / A]   Fine  -${toRps(STEP_FINE).toFixed(2)} rev/s`,
      `    [+ / =]       Fast  +${toRps(STEP_COARSE).toFixed(2)} rev/s   |   [- / _]      Fast  -${toRps(STEP_COARSE).toFixed(2)} rev/s`,
      '    [R]           Reverse direction (smooth ramp through 0)',
      '    [O]           Toggle Same / Opposite direction between Motor 1 & 2',
      '    [0 / 1 / 2]   Select Both Motors (0), Motor 1 (1), or Motor 2 (2)',
      '    [SPACE / X]   IMMEDIATE STOP (disables drivers)',
      '    [Q / Ctrl+C]  Stop & Quit',
      '------------------------------------------------------------------------',
      `  Last XIAO reply: ${state.lastRx}`,
    ];
    process.stdout.write(lines.join('\n') + '\n');
  }

  function immediateStop() {
    state.targetRate = 0;
    state.actual1 = 0;
    state.actual2 = 0;
    state.lastSent1 = 0;
    state.lastSent2 = 0;
    if (state.connected) send('STOP');
    render();
  }

  function adjustTarget(delta) {
    if (!state.connected) return;
    state.targetRate = clamp(state.targetRate + delta, -MAX_RATE, MAX_RATE);
    render();
  }

  let tickTimer = null;
  let quitTimer = null;

  function cleanupAndExit(code = 0) {
    if (state.quitting) return;
    state.quitting = true;
    if (tickTimer) clearInterval(tickTimer);
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.pause();
    }
    try {
      send('__CLOSE__');
      proc.stdin.end();
    } catch {}
    quitTimer = setTimeout(() => {
      try { proc.kill(); } catch {}
      process.exit(code);
    }, 450);
    quitTimer.unref();
  }

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      if (key === '\u0003') {
        cleanupAndExit(0);
        return;
      }
      // Arrow keys (ANSI escape sequences)
      if (key === '\u001b[A') { adjustTarget(STEP_MED); return; }      // Up
      if (key === '\u001b[B') { adjustTarget(-STEP_MED); return; }     // Down
      if (key === '\u001b[C') { adjustTarget(STEP_FINE); return; }     // Right
      if (key === '\u001b[D') { adjustTarget(-STEP_FINE); return; }    // Left
      if (key === '\u001b[1;2A') { adjustTarget(STEP_COARSE); return; } // Shift+Up
      if (key === '\u001b[1;2B') { adjustTarget(-STEP_COARSE); return; }// Shift+Down

      const lower = key.toLowerCase();
      if (key === ' ' || lower === 'x') {
        immediateStop();
      } else if (lower === 'w') {
        adjustTarget(STEP_MED);
      } else if (lower === 's') {
        adjustTarget(-STEP_MED);
      } else if (lower === 'd') {
        adjustTarget(STEP_FINE);
      } else if (lower === 'a') {
        adjustTarget(-STEP_FINE);
      } else if (key === '+' || key === '=') {
        adjustTarget(STEP_COARSE);
      } else if (key === '-' || key === '_') {
        adjustTarget(-STEP_COARSE);
      } else if (lower === 'r') {
        if (state.connected) {
          state.targetRate = -state.targetRate;
          render();
        }
      } else if (lower === 'o') {
        state.opposite = !state.opposite;
        render();
      } else if (key === '0') {
        state.motorMode = 'both';
        render();
      } else if (key === '1') {
        state.motorMode = 'm1';
        render();
      } else if (key === '2') {
        state.motorMode = 'm2';
        render();
      } else if (lower === 'q' || key === '\u001b') {
        cleanupAndExit(0);
      }
    });
  } else {
    process.on('SIGINT', () => cleanupAndExit(0));
    process.on('SIGTERM', () => cleanupAndExit(0));
  }

  // Smooth slew control loop -> streams SET <r1> <r2> to XIAO
  tickTimer = setInterval(() => {
    if (!state.connected || state.quitting) return;
    const [d1, d2] = desiredRates();
    const next1 = slewStep(state.actual1, d1);
    const next2 = slewStep(state.actual2, d2);
    const changed = next1 !== state.lastSent1 || next2 !== state.lastSent2;
    state.actual1 = next1;
    state.actual2 = next2;
    if (changed) {
      state.lastSent1 = next1;
      state.lastSent2 = next2;
      if (next1 === 0 && next2 === 0) {
        send('STOP');
      } else {
        send(`SET ${next1} ${next2}`);
      }
      render();
    }
  }, TICK_MS);

  render();

  await new Promise((resolve, reject) => {
    let buf = '';
    const handshakeTimer = setTimeout(() => {
      state.statusMsg = 'Timed out waiting for READY STEPPER1 from XIAO.';
      render();
      cleanupAndExit(1);
      reject(new Error(state.statusMsg));
    }, 6000);

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const raw = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!raw) continue;
        let evt;
        try {
          evt = JSON.parse(raw);
        } catch {
          continue;
        }
        if (evt.type === 'open') {
          state.statusMsg = `Opened ${evt.port}; verifying firmware...`;
          render();
          setTimeout(() => send('PING'), 150);
        } else if (evt.type === 'rx') {
          state.lastRx = evt.line;
          if (!state.connected && evt.line === 'READY STEPPER1') {
            clearTimeout(handshakeTimer);
            state.connected = true;
            state.firmware = 'STEPPER1';
            state.statusMsg = `Connected to ${port} (${state.firmware}) · Ready`;
            render();
          } else if (evt.line.startsWith('ERR ')) {
            state.statusMsg = `XIAO error: ${evt.line}`;
            render();
          }
        } else if (evt.type === 'error') {
          clearTimeout(handshakeTimer);
          state.connected = false;
          state.statusMsg = `Serial error: ${evt.message}`;
          render();
          cleanupAndExit(1);
          reject(new Error(evt.message));
        }
      }
    });

    proc.on('exit', () => {
      clearTimeout(handshakeTimer);
      if (quitTimer) clearTimeout(quitTimer);
      resolve();
    });
  });
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
