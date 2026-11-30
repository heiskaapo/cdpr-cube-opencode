'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE_SCRIPT = path.join(__dirname, 'motor_control', 'serial-bridge.ps1');
const RESULT_FILE = path.join(__dirname, 'last_speed_test.json');

function parseArgs(argv) {
  const opts = {
    duration: 10,     // seconds
    minRate: 20,      // pulses/s (slowest crawl)
    maxRate: 20000,   // pulses/s (up to 50000 supported by firmware)
    curve: 'lin',     // lin (constant accel, easy to catch slip) | quad
    motor: 0,         // 0 = both, 1 = motor 1, 2 = motor 2
    dir: 1,           // 1 = fwd, -1 = rev
    port: 'auto',
    microsteps: 8,    // TMC2208 default MS1/MS2 low = 8 microsteps
    fullSteps: 200,   // MOONS' NEMA 17 = 200 full steps/rev
    autostart: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };
    if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node ramp_motors.js [options]

Interactive CLI ramp tool to find maximum zero-load rotations/sec on the Seeed XIAO.
Press SPACE or ENTER to start, and press SPACE or ENTER again at any moment to STOP
immediately and display the exact speed (rev/s, RPM, pulses/s) at the stop instant.

Options:
  --duration <sec>     Ramp duration in seconds (default: 10, max: 60)
  --min <pulses/s>     Starting step rate in pulses/s (default: 20)
  --max <pulses/s>     Target max step rate in pulses/s (default: 20000, firmware max: 50000)
  --curve <lin|quad>   Ramp curve: lin (constant accel) or quad (default: lin)
  --motor <both|1|2>   Which motor(s) to spin (default: both)
  --dir <fwd|rev>      Direction (default: fwd)
  --port <COMx|auto>   Serial COM port (default: auto)
  --microsteps <n>     Driver microsteps for rev/s & RPM calculation (default: 8)
  --full-steps <n>     Motor full steps per revolution (default: 200)
  --autostart          Start ramping immediately without waiting for keypress
`);
      process.exit(0);
    } else if (arg === '--duration') opts.duration = Number(next());
    else if (arg === '--min') opts.minRate = Math.round(Number(next()));
    else if (arg === '--max') opts.maxRate = Math.round(Number(next()));
    else if (arg === '--curve') opts.curve = next().toLowerCase();
    else if (arg === '--motor') {
      const m = next().toLowerCase();
      opts.motor = m === 'both' || m === '0' ? 0 : Number(m);
    } else if (arg === '--dir') {
      const d = next().toLowerCase();
      opts.dir = d === 'rev' || d === '-1' ? -1 : 1;
    } else if (arg === '--port') opts.port = next();
    else if (arg === '--microsteps') opts.microsteps = Number(next());
    else if (arg === '--full-steps') opts.fullSteps = Number(next());
    else if (arg === '--autostart') opts.autostart = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!Number.isFinite(opts.duration) || opts.duration < 0.1 || opts.duration > 60) {
    throw new Error('--duration must be between 0.1 and 60 seconds.');
  }
  if (!Number.isInteger(opts.minRate) || opts.minRate < 1 || opts.minRate > 50000) {
    throw new Error('--min must be between 1 and 50000 pulses/s.');
  }
  if (!Number.isInteger(opts.maxRate) || opts.maxRate < 1 || opts.maxRate > 50000) {
    throw new Error('--max must be between 1 and 50000 pulses/s.');
  }
  if (opts.curve !== 'quad' && opts.curve !== 'lin') {
    throw new Error('--curve must be "lin" or "quad".');
  }
  if (![0, 1, 2].includes(opts.motor)) {
    throw new Error('--motor must be "both", "1", or "2".');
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

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const port = opts.port === 'auto' ? detectXiaoPort() : opts.port.toUpperCase();
  const durationMs = Math.round(opts.duration * 1000);
  const stepsPerRev = opts.microsteps * opts.fullSteps;
  const toRps = (hz) => hz / stepsPerRev;
  const toRpm = (hz) => (hz * 60) / stepsPerRev;
  const motorLabel = opts.motor === 0 ? 'Motor 1 + Motor 2' : `Motor ${opts.motor}`;

  console.log('==================================================================');
  console.log('  XIAO Stepper Max-Speed Finder (Zero-Load Ramp Test)');
  console.log('==================================================================');
  console.log(`  Port:       ${port}`);
  console.log(`  Motors:     ${motorLabel} (${opts.dir > 0 ? 'FWD' : 'REV'})`);
  console.log(`  Duration:   ${opts.duration} s (${opts.curve} curve)`);
  console.log(
    `  Range:      ${toRps(opts.minRate).toFixed(3)} -> ${toRps(opts.maxRate).toFixed(2)} rev/s ` +
      `(${opts.minRate} -> ${opts.maxRate} pulses/s @ ${stepsPerRev} steps/rev)`
  );
  console.log('------------------------------------------------------------------');
  console.log('  Connecting to XIAO...');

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

  let state = 'opening'; // opening | pinging | ready | ramping | stopping | quitting
  let progressTimer = null;
  let rampStartedAt = 0;
  let lastStoppedInfo = null;
  let runCount = 0;
  const history = [];

  const send = (cmd) => {
    if (proc.stdin.writable) proc.stdin.write(`${cmd}\n`);
  };

  const stopProgress = () => {
    if (progressTimer) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  };

  const calcRateAt = (elapsedMs) => {
    const frac = Math.min(1, Math.max(0, elapsedMs / durationMs));
    const shaped = opts.curve === 'quad' ? frac * frac : frac;
    return Math.round(opts.minRate + (opts.maxRate - opts.minRate) * shaped);
  };

  const startRamp = () => {
    if (state !== 'ready') return;
    runCount++;
    lastStoppedInfo = null;
    state = 'ramping';
    const startSigned = opts.dir * opts.minRate;
    const endSigned = opts.dir * opts.maxRate;
    const cmd = `RAMP ${opts.motor} ${startSigned} ${endSigned} ${durationMs} ${opts.curve}`;
    console.log(`\n[Run #${runCount}] Starting ${opts.duration}s ramp — PRESS [SPACE] OR [ENTER] TO STOP IMMEDIATELY!`);
    console.log(`TX > ${cmd}`);
    send(cmd);
  };

  const triggerStop = () => {
    if (state !== 'ramping') return;
    state = 'stopping';
    send('STOP');
  };

  const cleanupAndExit = (code = 0) => {
    if (state === 'quitting') return;
    state = 'quitting';
    stopProgress();
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.pause();
    }
    try {
      send('__CLOSE__');
      proc.stdin.end();
    } catch {}
    setTimeout(() => {
      try { proc.kill(); } catch {}
      process.exit(code);
    }, 450).unref();
  };

  const saveResult = (record) => {
    history.push(record);
    try {
      fs.writeFileSync(
        RESULT_FILE,
        JSON.stringify(
          {
            updatedAt: new Date().toISOString(),
            stepsPerRev,
            microsteps: opts.microsteps,
            fullSteps: opts.fullSteps,
            latest: record,
            runs: history,
          },
          null,
          2
        )
      );
    } catch {}
  };

  const promptReady = () => {
    console.log('\n  [SPACE / ENTER] Start 10s ramp   |   [F / B] Flip direction   |   [Q] Quit');
  };

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      if (key === '\u0003') {
        // Ctrl+C
        console.log('\nCtrl+C — stopping motors and exiting...');
        cleanupAndExit(0);
        return;
      }
      const lower = key.toLowerCase();
      if (state === 'ramping') {
        if (key === ' ' || key === '\r' || key === '\n' || key === '\u001b' || lower === 's') {
          triggerStop();
        }
        return;
      }
      if (state === 'ready') {
        if (key === ' ' || key === '\r' || key === '\n' || lower === 'r') {
          startRamp();
        } else if (lower === 'f') {
          opts.dir = 1;
          console.log('  Direction set to: FORWARD');
        } else if (lower === 'b') {
          opts.dir = -1;
          console.log('  Direction set to: REVERSE');
        } else if (lower === 'q' || key === '\u001b') {
          console.log('\nExiting...');
          cleanupAndExit(0);
        }
      }
    });
  } else {
    process.on('SIGINT', () => cleanupAndExit(0));
    process.on('SIGTERM', () => cleanupAndExit(0));
  }

  await new Promise((resolve, reject) => {
    let buf = '';
    const handshakeTimer = setTimeout(() => {
      cleanupAndExit(1);
      reject(new Error('Timed out waiting for READY STEPPER1 from XIAO.'));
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
          state = 'pinging';
          setTimeout(() => send('PING'), 150);
        } else if (evt.type === 'rx') {
          const line = evt.line;
          if (state === 'pinging' && line === 'READY STEPPER1') {
            clearTimeout(handshakeTimer);
            state = 'ready';
            console.log(`  Connected! Firmware handshake OK (${line}).`);
            if (opts.autostart || !process.stdin.isTTY) {
              startRamp();
            } else {
              promptReady();
            }
          } else if (state === 'ramping' && line === 'RUN') {
            rampStartedAt = Date.now();
            progressTimer = setInterval(() => {
              const elapsedMs = Math.min(durationMs, Date.now() - rampStartedAt);
              const hz = calcRateAt(elapsedMs);
              const frac = elapsedMs / durationMs;
              const barW = 22;
              const filled = Math.round(frac * barW);
              const bar = '#'.repeat(filled) + '-'.repeat(barW - filled);
              process.stdout.write(
                `\r  [${bar}] ${(elapsedMs / 1000).toFixed(2).padStart(5)}s | ` +
                  `${toRps(hz).toFixed(2).padStart(5)} rev/s | ` +
                  `${toRpm(hz).toFixed(1).padStart(6)} RPM | ` +
                  `${String(hz).padStart(5)} p/s   `
              );
            }, 60);
          } else if (line.startsWith('STOPPED ')) {
            const parts = line.split(/\s+/);
            lastStoppedInfo = {
              elapsedMs: Number(parts[1]),
              pulsesPerSec: Number(parts[2]),
            };
          } else if ((state === 'ramping' || state === 'stopping') && line === 'IDLE') {
            stopProgress();
            const userStopped = state === 'stopping' || Boolean(lastStoppedInfo);
            const elapsedMs = lastStoppedInfo
              ? lastStoppedInfo.elapsedMs
              : userStopped
                ? Math.min(durationMs, Date.now() - rampStartedAt)
                : durationMs;
            const hz = lastStoppedInfo ? lastStoppedInfo.pulsesPerSec : calcRateAt(elapsedMs);
            const rps = toRps(hz);
            const rpm = toRpm(hz);

            process.stdout.write('\n');
            console.log('------------------------------------------------------------------');
            if (userStopped) {
              console.log(`  STOPPED BY USER at ${(elapsedMs / 1000).toFixed(2)} s`);
            } else {
              console.log(`  RAMP FINISHED FULL ${opts.duration.toFixed(1)} s WITHOUT STOP`);
            }
            console.log(`  >>> SPEED AT STOP:  ${rps.toFixed(2)} rev/s   (${rpm.toFixed(1)} RPM | ${hz} pulses/s) <<<`);
            console.log(`      (assuming ${opts.microsteps}x microsteps x ${opts.fullSteps} full steps = ${stepsPerRev} steps/rev)`);
            console.log(`      (if driver is at 1x full-step: ${(hz / opts.fullSteps).toFixed(2)} rev/s)`);
            console.log('------------------------------------------------------------------');

            saveResult({
              run: runCount,
              stoppedByUser: userStopped,
              elapsedMs,
              pulsesPerSec: hz,
              rotationsPerSec: Number(rps.toFixed(3)),
              rpm: Number(rpm.toFixed(1)),
              motor: motorLabel,
              direction: opts.dir > 0 ? 'fwd' : 'rev',
              curve: opts.curve,
            });

            lastStoppedInfo = null;
            state = 'ready';
            if (!process.stdin.isTTY) {
              cleanupAndExit(0);
            } else {
              promptReady();
            }
          } else if (line.startsWith('ERR ')) {
            stopProgress();
            console.log(`\n  XIAO error: ${line}`);
            state = 'ready';
            if (process.stdin.isTTY) promptReady();
          }
        } else if (evt.type === 'error') {
          clearTimeout(handshakeTimer);
          console.error(`\nSerial error: ${evt.message}`);
          cleanupAndExit(1);
          reject(new Error(evt.message));
        }
      }
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (d) => {
      if (state !== 'quitting') process.stderr.write(d);
    });

    proc.on('exit', () => {
      clearTimeout(handshakeTimer);
      stopProgress();
      resolve();
    });
  });
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
