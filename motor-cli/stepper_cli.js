'use strict';

const path = require('node:path');
const readline = require('node:readline');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const LIVE_MAX_RATE = 25000; // Firmware LIVE_MAX_RATE cap (pulses/s -> keeps 30-60 RPM even at 1/128!)
const TICK_MS = 25;         // 40 Hz smooth slew loop
const KEEPALIVE_MS = 100;   // Refreshes 500 ms firmware watchdog 5x per timeout
const STATUS_POLL_MS = 400; // Live hardware EN/DIR/steps telemetry interval

const BOARD_PINOUTS = {
  RP2040: {
    name: 'Seeed XIAO RP2040',
    m1: 'STEP=D1 DIR=D2 EN=D0',
    m2: 'STEP=D8 DIR=D7 EN=D9',
  },
  SAMD21: {
    name: 'Seeed XIAO SAMD21',
    m1: 'STEP=D2 DIR=D1 EN=D0',
    m2: 'STEP=D8 DIR=D7 EN=D9',
  },
};

function parseArgs(argv) {
  const opts = {
    port: 'auto',
    motor: 'both',    // '1' | '2' | 'both'
    microsteps: 8,    // TMC2209 MS1/MS2 = GND -> 1/8 microstepping
    fullSteps: 200,   // NEMA 17 = 200 full steps/rev
    accelRps2: 2.0,   // Gentle ramp (rev/s^2) for safe PSU bring-up
    maxRpm: 150,      // Capped automatically by LIVE_MAX_RATE
    check: false,
    selfTest: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const readVal = (prefix) => {
      if (arg.startsWith(`${prefix}=`)) return arg.slice(prefix.length + 1);
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${prefix}`);
      return argv[++i];
    };

    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--check') opts.check = true;
    else if (arg === '--self-test' || arg === '--test') opts.selfTest = true;
    else if (arg === '--port' || arg.startsWith('--port=')) opts.port = readVal('--port').toUpperCase();
    else if (arg === '--motor' || arg.startsWith('--motor=')) opts.motor = readVal('--motor').toLowerCase();
    else if (arg === '--microsteps' || arg.startsWith('--microsteps=')) opts.microsteps = Number(readVal('--microsteps'));
    else if (arg === '--full-steps' || arg.startsWith('--full-steps=')) opts.fullSteps = Number(readVal('--full-steps'));
    else if (arg === '--accel' || arg.startsWith('--accel=')) opts.accelRps2 = Number(readVal('--accel'));
    else if (arg === '--max-rpm' || arg.startsWith('--max-rpm=')) opts.maxRpm = Number(readVal('--max-rpm'));
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (opts.port !== 'AUTO' && opts.port !== 'auto' && !/^COM[1-9]\d*$/i.test(opts.port)) {
    throw new Error(`Invalid --port "${opts.port}" (expected COMx or auto).`);
  }
  if (opts.port === 'AUTO') opts.port = 'auto';

  if (opts.motor === 'm1') opts.motor = '1';
  if (opts.motor === 'm2') opts.motor = '2';
  if (opts.motor === 'all' || opts.motor === '0') opts.motor = 'both';
  if (!['1', '2', 'both'].includes(opts.motor)) {
    throw new Error(`Invalid --motor "${opts.motor}" (expected 1, 2, or both).`);
  }
  if (!Number.isInteger(opts.fullSteps) || opts.fullSteps < 1 || opts.fullSteps > 1000) {
    throw new Error('Specify valid --full-steps (1..1000).');
  }
  if (![1, 2, 4, 8, 16, 32, 64, 128, 256].includes(opts.microsteps)) {
    throw new Error('Specify valid --microsteps (1, 2, 4, 8, 16, 32, 64, 128, or 256).');
  }
  if (!Number.isFinite(opts.accelRps2) || opts.accelRps2 <= 0 || opts.accelRps2 > 50) {
    throw new Error('Specify valid --accel (0 < accel <= 50 rev/s^2).');
  }
  if (!Number.isFinite(opts.maxRpm) || opts.maxRpm < 1 || opts.maxRpm > 600) {
    throw new Error('Specify valid --max-rpm (1..600).');
  }
  return opts;
}

function selectSingleXiaoPort(devices) {
  const matches = [];
  for (const device of devices) {
    const address = /\bCOM[1-9]\d*\b/i.exec(device?.FriendlyName ?? device?.DeviceID ?? '')?.[0]?.toUpperCase();
    const id = String(device?.InstanceId ?? device?.PNPDeviceID ?? '');
    const usb = /VID_([\da-f]{4})&PID_([\da-f]{4})/i.exec(id);
    if (!address || !usb) continue;
    const vid = parseInt(usb[1], 16);
    const pid = parseInt(usb[2], 16);
    const serial = id.split('\\')[2]?.toUpperCase() ?? null;
    if (vid === 0x2e8a && [0x000a, 0x8042, 0x010a, 0x800a, 0x810a].includes(pid)) {
      matches.push({ address, board: 'RP2040', serial });
    } else if (vid === 0x2886 && pid === 0x802f) {
      matches.push({ address, board: 'SAMD21', serial });
    } else if (vid === 0x2886 && pid === 0x002f) {
      throw new Error(`XIAO SAMD21 on ${address} is in bootloader mode (PID 002F).`);
    }
  }
  if (matches.length === 0) {
    throw new Error('No Seeed XIAO RP2040 or SAMD21 found on USB. Check cable or pass --port=COMx.');
  }
  // Prefer known Board 1 RP2040 (4250304B38353817), then lowest COM number.
  matches.sort((a, b) => {
    const ra = a.serial === '4250304B38353817' ? 0 : 1;
    const rb = b.serial === '4250304B38353817' ? 0 : 1;
    if (ra !== rb) return ra - rb;
    return Number(a.address.slice(3)) - Number(b.address.slice(3));
  });
  return matches[0];
}

function detectXiaoPort() {
  const ps =
    '$p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass=\'Ports\' AND Present=True" | ' +
    'Select-Object @{N=\'FriendlyName\';E={$_.Name}},@{N=\'InstanceId\';E={$_.DeviceID}}; ' +
    'if ($p) { $p | ConvertTo-Json -Compress } else { \'[]\' }';
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  const parsed = JSON.parse(raw.trim() || '[]');
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return selectSingleXiaoPort(list);
}

const MRES_LEVELS = [1, 2, 4, 8, 16, 32, 64, 128, 256];

function parseTmcJsonLine(line) {
  if (!line) return null;
  if (line.startsWith('TMC_SCAN ')) {
    try { return { kind: 'scan', list: JSON.parse(line.slice(9)) }; } catch { return null; }
  }
  if (line.startsWith('TMC_OK ')) {
    try { return { kind: 'one', item: JSON.parse(line.slice(7)) }; } catch { return null; }
  }
  if (line.startsWith('TMC_READ ')) {
    try { return { kind: 'one', item: JSON.parse(line.slice(9)) }; } catch { return null; }
  }
  return null;
}

function parseStatusLine(line) {
  if (!line || !line.startsWith('STATUS ')) return null;
  const out = {};
  for (const part of line.slice(7).trim().split(/\s+/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq);
    const num = Number(part.slice(eq + 1));
    if (Number.isFinite(num)) out[key] = num;
  }
  if (typeof out.en1 !== 'number' || typeof out.en2 !== 'number') return null;
  return out;
}

function parsePinTestLine(line) {
  if (!line || !line.startsWith('PINTEST ')) return null;
  const out = {};
  for (const part of line.slice(8).trim().split(/\s+/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    out[part.slice(0, eq)] = part.slice(eq + 1);
  }
  if (!out.en1 || !out.step1 || !out.dir1) return null;
  return out;
}

function isHealthyPin(status) {
  return status === 'OK' || status === 'PULLUP_OK' || status === 'PULLDN_OK';
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rpmToHz(rpm, stepsPerRev) {
  return Math.round((rpm * stepsPerRev) / 60);
}

function hzToRpm(hz, stepsPerRev) {
  return (hz * 60) / stepsPerRev;
}

function slewRate(current, target, maxStep) {
  // Always ramp cleanly through 0 before reversing direction.
  if (current !== 0 && target !== 0 && Math.sign(current) !== Math.sign(target)) {
    target = 0;
  }
  const diff = target - current;
  if (Math.abs(diff) <= maxStep) return target;
  return current + Math.sign(diff) * maxStep;
}

function applyTargetDelta(targets, motorMode, deltaHz, opposite, maxRateHz) {
  const [t1, t2] = targets;
  if (motorMode === '1') {
    return [clamp(t1 + deltaHz, -maxRateHz, maxRateHz), t2];
  }
  if (motorMode === '2') {
    return [t1, clamp(t2 + deltaHz, -maxRateHz, maxRateHz)];
  }
  const d2 = opposite ? -deltaHz : deltaHz;
  return [clamp(t1 + deltaHz, -maxRateHz, maxRateHz), clamp(t2 + d2, -maxRateHz, maxRateHz)];
}

function reverseSelected(targets, motorMode) {
  const [t1, t2] = targets;
  if (motorMode === '1') return [-t1 || 0, t2];
  if (motorMode === '2') return [t1, -t2 || 0];
  return [-t1 || 0, -t2 || 0];
}

function syncTargets(targets, opposite) {
  const [t1, t2] = targets;
  if (t1 !== 0) return [t1, (opposite ? -t1 : t1) || 0];
  if (t2 !== 0) return [(opposite ? -t2 : t2) || 0, t2];
  return [0, 0];
}

function parseRpmInput(raw, motorMode, opposite, currentTargets, stepsPerRev, maxRateHz) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const parts = trimmed.split(/[\s,]+/).filter(Boolean);
  if (parts.length === 1) {
    const rpm = Number(parts[0]);
    if (!Number.isFinite(rpm)) return null;
    const hz = clamp(rpmToHz(rpm, stepsPerRev), -maxRateHz, maxRateHz);
    if (motorMode === '1') return [hz, currentTargets[1]];
    if (motorMode === '2') return [currentTargets[0], hz];
    return [hz, (opposite ? -hz : hz) || 0];
  }
  if (parts.length === 2) {
    const rpm1 = Number(parts[0]);
    const rpm2 = Number(parts[1]);
    if (!Number.isFinite(rpm1) || !Number.isFinite(rpm2)) return null;
    return [
      clamp(rpmToHz(rpm1, stepsPerRev), -maxRateHz, maxRateHz),
      clamp(rpmToHz(rpm2, stepsPerRev), -maxRateHz, maxRateHz),
    ];
  }
  return null;
}

function speedBar(rate, scaleMax, halfWidth = 14) {
  const norm = clamp(rate / Math.max(1, scaleMax), -1, 1);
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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class XiaoSerialClient {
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
        reject(new Error(`Timed out opening ${this.port} via serial bridge.`));
      }, timeoutMs);

      this.proc = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          BRIDGE_SCRIPT,
          '-Port',
          this.port,
        ],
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
          try {
            evt = JSON.parse(raw);
          } catch {
            continue;
          }
          if (evt.type === 'open') {
            this.open = true;
            clearTimeout(timer);
            resolve();
          } else if (evt.type === 'rx') {
            this._dispatchLine(evt.line);
          } else if (evt.type === 'error') {
            clearTimeout(timer);
            const err = new Error(evt.message || 'Serial bridge error');
            this._rejectWaiters(err);
            if (!this.open) reject(err);
            else if (this.onError) this.onError(err);
          } else if (evt.type === 'closed') {
            this.closed = true;
            this._rejectWaiters(new Error('Serial port closed.'));
          }
        }
      });

      this.proc.on('exit', () => {
        this.closed = true;
        clearTimeout(timer);
        this._rejectWaiters(new Error('Serial bridge exited.'));
      });
    });
  }

  _dispatchLine(line) {
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.predicate(line)) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(line);
        break;
      }
    }
    if (this.onLine) this.onLine(line);
  }

  _rejectWaiters(err) {
    while (this.waiters.length) {
      const w = this.waiters.shift();
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  send(cmd) {
    if (this.proc && this.proc.stdin.writable) {
      this.proc.stdin.write(`${cmd}\n`);
    }
  }

  waitFor(predicate, timeoutMs = 2000, label = 'reply') {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for ${label} (${timeoutMs} ms).`));
      }, timeoutMs);
      const entry = { predicate, resolve, reject, timer };
      this.waiters.push(entry);
    });
  }

  async command(cmd, predicate, timeoutMs = 2000, label = cmd) {
    const p = this.waitFor(predicate, timeoutMs, label);
    this.send(cmd);
    return p;
  }

  async close() {
    if (this.closed || !this.proc) return;
    try {
      this.send('__CLOSE__');
      this.proc.stdin.end();
    } catch {}
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try { this.proc.kill(); } catch {}
        resolve();
      }, 500);
      this.proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  closeNow() {
    if (!this.proc) return;
    try { this.send('__CLOSE_NOW__'); } catch {}
    try { this.proc.kill(); } catch {}
  }
}

function assertCheck(cond, message) {
  if (!cond) throw new Error(message);
}

async function runCheckOrSelfTest(port, runFullSelfTest, stepsPerRev, motorSel = 'both') {
  const client = new XiaoSerialClient(port);
  const results = [];
  const warnings = [];
  const record = (name, detail) => {
    results.push({ name, detail });
    console.log(`  [PASS] ${name}: ${detail}`);
  };
  const warn = (name, detail) => {
    warnings.push({ name, detail });
    console.log(`  [WARN] ${name}: ${detail}`);
  };

  const titleScope = motorSel === 'both' ? 'Dual-Motor (M1+M2)' : `Single-Motor (M${motorSel})`;
  console.log(`\nCDPR ${titleScope} Pre-PSU ${runFullSelfTest ? 'Self-Test' : 'Check'} (${port}, channel=${motorSel.toUpperCase()})`);
  console.log('------------------------------------------------------------------------');

  await client.connect();
  try {
    // 1. Handshake
    const hello = await client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 2500, 'HELLO');
    const board = hello.includes('RP2040') ? 'RP2040' : hello.includes('SAMD21') ? 'SAMD21' : 'UNKNOWN';
    const ping = await client.command('PING', (l) => l === 'READY STEPPER1', 2000, 'PING');
    const pinoutSummary = BOARD_PINOUTS[board]
      ? `M1: ${BOARD_PINOUTS[board].m1} | M2: ${BOARD_PINOUTS[board].m2}`
      : 'custom';
    record('Handshake & Firmware', `${hello} / ${ping} (${pinoutSummary})`);

    // 2. Safe Idle State (active channel EN must be HIGH = disabled before PSU connects)
    await client.command('STOP', (l) => l === 'IDLE', 2000, 'STOP -> IDLE');
    const idleRaw = await client.command('STATUS', (l) => l.startsWith('STATUS '), 2000, 'STATUS');
    const sIdle = parseStatusLine(idleRaw);
    assertCheck(sIdle !== null, `Could not parse STATUS reply: ${idleRaw}`);
    const needEn1 = motorSel === '1' || motorSel === 'both';
    const needEn2 = motorSel === '2' || motorSel === 'both';
    assertCheck(
      (!needEn1 || sIdle.en1 === 1) && (!needEn2 || sIdle.en2 === 1),
      `Active driver not safely disabled at idle (en1=${sIdle.en1}, en2=${sIdle.en2})`
    );
    assertCheck(sIdle.rate1 === 0 && sIdle.rate2 === 0 && sIdle.live === 0, `Non-zero idle state: ${idleRaw}`);
    record(
      'Safe Idle State (PSU-Ready)',
      `en1=${sIdle.en1 ? 'HIGH (disabled)' : 'LOW/hi-Z'}, en2=${sIdle.en2 ? 'HIGH (disabled)' : 'LOW/hi-Z'}, rate1=0, rate2=0, live=0`
    );

    // 3. Electrical Pin Short / Continuity Self-Check (PINTEST)
    const pinRaw = await client.command('PINTEST', (l) => l.startsWith('PINTEST '), 2000, 'PINTEST');
    const pins = parsePinTestLine(pinRaw);
    assertCheck(pins !== null, `Could not parse PINTEST reply: ${pinRaw}`);
    const m1Healthy = isHealthyPin(pins.en1) && isHealthyPin(pins.step1) && isHealthyPin(pins.dir1);
    const m2Healthy = isHealthyPin(pins.en2) && isHealthyPin(pins.step2) && isHealthyPin(pins.dir2);

    if (motorSel === '1' || motorSel === 'both') {
      assertCheck(
        m1Healthy,
        `M1 pin electrical fault! en1=${pins.en1} step1=${pins.step1} dir1=${pins.dir1} (${BOARD_PINOUTS[board]?.m1})`
      );
      record('M1 Electrical Pin Health', `D0/EN=${pins.en1}, D1/STEP=${pins.step1}, D2/DIR=${pins.dir1} (zero shorts)`);
    }
    if (motorSel === '2' || motorSel === 'both') {
      assertCheck(
        m2Healthy,
        `M2 pin electrical fault! en2=${pins.en2} step2=${pins.step2} dir2=${pins.dir2} (${BOARD_PINOUTS[board]?.m2})`
      );
      record('M2 Electrical Pin Health', `D9/EN=${pins.en2}, D8/STEP=${pins.step2}, D7/DIR=${pins.dir2} (zero shorts)`);
    } else if (!m2Healthy) {
      warn(
        'Unused M2 Pins (D7/D8/D9)',
        `en2=${pins.en2}, step2=${pins.step2}, dir2=${pins.dir2} (inspect before using M2)`
      );
    }
    if (motorSel === '2' && !m1Healthy) {
      warn(
        'Unused M1 Pins (D0/D1/D2)',
        `en1=${pins.en1}, step1=${pins.step1}, dir1=${pins.dir1} (inspect before using M1)`
      );
    }

    if (!runFullSelfTest) {
      console.log('------------------------------------------------------------------------');
      console.log(`ALL ${results.length} CHECKS PASSED (${warnings.length} warning${warnings.length === 1 ? '' : 's'}). XIAO is idle and safe.\n`);
      return;
    }

    async function verifyLiveBurst(label, r1, r2, holdLoops = 3) {
      await client.command('LIVE 0 0', (l) => l === 'LIVE OK', 1500, `${label} zero`);
      const sBefore = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, `${label} pre-status`));
      const tStart = Date.now();
      await client.command(`LIVE ${r1} ${r2}`, (l) => l === 'LIVE OK', 1500, `${label} start`);
      for (let i = 0; i < holdLoops; i++) {
        await sleep(100);
        await client.command(`LIVE ${r1} ${r2}`, (l) => l === 'LIVE OK', 1500, `${label} keepalive`);
      }
      const sAfter = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, `${label} status`));
      const elapsedSec = (Date.now() - tStart) / 1000;
      const d1 = sAfter.steps1 - sBefore.steps1;
      const d2 = sAfter.steps2 - sBefore.steps2;

      if (r1 !== 0) {
        const exp1 = Math.abs(r1) * elapsedSec;
        assertCheck(sAfter.en1 === 0, `${label}: expected M1 EN=LOW, got ${sAfter.en1}`);
        assertCheck(sAfter.dir1 === (r1 > 0 ? 1 : 0), `${label}: expected M1 DIR=${r1 > 0 ? 'HIGH' : 'LOW'}, got ${sAfter.dir1}`);
        assertCheck(sAfter.rate1 === Math.abs(r1), `${label}: expected rate1=${Math.abs(r1)}, got ${sAfter.rate1}`);
        assertCheck(
          d1 >= exp1 * 0.65 && d1 <= exp1 * 1.35,
          `${label}: M1 step count out of range (${d1} vs ~${Math.round(exp1)} in ${(elapsedSec * 1000).toFixed(0)} ms)`
        );
      } else if (m1Healthy) {
        assertCheck(sAfter.en1 === 1, `${label}: expected inactive M1 EN=HIGH, got ${sAfter.en1}`);
        assertCheck(d1 === 0, `${label}: expected 0 stray M1 steps, got ${d1}`);
      }

      if (r2 !== 0) {
        const exp2 = Math.abs(r2) * elapsedSec;
        assertCheck(sAfter.en2 === 0, `${label}: expected M2 EN=LOW, got ${sAfter.en2}`);
        assertCheck(sAfter.dir2 === (r2 > 0 ? 1 : 0), `${label}: expected M2 DIR=${r2 > 0 ? 'HIGH' : 'LOW'}, got ${sAfter.dir2}`);
        assertCheck(sAfter.rate2 === Math.abs(r2), `${label}: expected rate2=${Math.abs(r2)}, got ${sAfter.rate2}`);
        assertCheck(
          d2 >= exp2 * 0.65 && d2 <= exp2 * 1.35,
          `${label}: M2 step count out of range (${d2} vs ~${Math.round(exp2)} in ${(elapsedSec * 1000).toFixed(0)} ms)`
        );
      } else if (m2Healthy) {
        assertCheck(sAfter.en2 === 1, `${label}: expected inactive M2 EN=HIGH, got ${sAfter.en2}`);
        assertCheck(d2 === 0, `${label}: expected 0 stray M2 steps, got ${d2}`);
      }

      return { d1, d2 };
    }

    if (motorSel === 'both') {
      // 4. Independent M1 Forward Stepping (M2 idle)
      const m1Fwd = await verifyLiveBurst('M1 FWD', 800, 0, 3);
      record(
        'M1 Independent Forward',
        `EN1=LOW, EN2=HIGH, DIR1=HIGH, 800 p/s (${hzToRpm(800, stepsPerRev).toFixed(1)} RPM), +${m1Fwd.d1} pulses (M2 +0)`
      );

      // 5. Independent M2 Forward Stepping (M1 idle)
      const m2Fwd = await verifyLiveBurst('M2 FWD', 0, 800, 3);
      record(
        'M2 Independent Forward',
        `EN1=HIGH, EN2=LOW, DIR2=HIGH, 800 p/s (${hzToRpm(800, stepsPerRev).toFixed(1)} RPM), +${m2Fwd.d2} pulses (M1 +0)`
      );

      // 6. Simultaneous Dual-Motor Independent Speed & Opposite Direction
      const dual = await verifyLiveBurst('M1+M2 DUAL', -1200, 1600, 4);
      record(
        'Simultaneous M1+M2 Stepping',
        `EN1=LOW/EN2=LOW, M1=-1200 p/s (+${dual.d1} pulses, DIR=LOW), M2=+1600 p/s (+${dual.d2} pulses, DIR=HIGH)`
      );
    } else {
      const ch = motorSel === '2' ? 2 : 1;
      const chLabel = ch === 1 ? 'M1 (D1/D2/D0)' : 'M2 (D8/D7/D9)';
      const fwd = await verifyLiveBurst(`${chLabel} FWD`, ch === 1 ? 800 : 0, ch === 2 ? 800 : 0, 4);
      record(
        `${chLabel} Forward Stepping`,
        `EN=LOW, DIR=HIGH, 800 p/s (${hzToRpm(800, stepsPerRev).toFixed(1)} RPM), +${ch === 1 ? fwd.d1 : fwd.d2} real STEP pulses`
      );
      const rev = await verifyLiveBurst(`${chLabel} REV`, ch === 1 ? -1600 : 0, ch === 2 ? -1600 : 0, 3);
      record(
        `${chLabel} Reverse & DIR Flip`,
        `EN=LOW, DIR=LOW, -1600 p/s (${hzToRpm(-1600, stepsPerRev).toFixed(1)} RPM), +${ch === 1 ? rev.d1 : rev.d2} real STEP pulses`
      );
    }

    // Immediate STOP + Zero-Drift Verification
    await client.command('STOP', (l) => l === 'IDLE', 1500, 'STOP -> IDLE');
    const sStopA = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS stop A'));
    await sleep(150);
    const sStopB = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS stop B'));
    assertCheck(!needEn1 || (sStopA.en1 === 1 && sStopB.en1 === 1), 'M1 EN failed to disable after STOP');
    assertCheck(!needEn2 || (sStopA.en2 === 1 && sStopB.en2 === 1), 'M2 EN failed to disable after STOP');
    assertCheck(
      sStopA.steps1 === sStopB.steps1 && sStopA.steps2 === sStopB.steps2,
      `Steps continued after STOP (M1 ${sStopA.steps1}->${sStopB.steps1}, M2 ${sStopA.steps2}->${sStopB.steps2})`
    );
    record('Immediate STOP & Zero Drift', 'EN1/EN2=HIGH immediately, 0 stray STEP pulses over 150 ms');

    // 500 ms Hardware Watchdog Fail-Safe Test
    const wdCmd = motorSel === '1' ? 'LIVE 400 0' : motorSel === '2' ? 'LIVE 0 400' : 'LIVE 400 400';
    const tWdStart = Date.now();
    const wdPromise = client.waitFor((l) => l === 'LIVE TIMEOUT', 1500, 'LIVE TIMEOUT');
    await client.command(wdCmd, (l) => l === 'LIVE OK', 1500, 'LIVE watchdog arm');
    await wdPromise;
    const wdMs = Date.now() - tWdStart;
    const sWd = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS post-watchdog'));
    assertCheck(wdMs >= 420 && wdMs <= 900, `Watchdog tripped at unexpected time: ${wdMs} ms`);
    assertCheck(
      (!needEn1 || sWd.en1 === 1) && (!needEn2 || sWd.en2 === 1) && sWd.live === 0,
      `Active driver(s) not disabled after watchdog timeout: ${JSON.stringify(sWd)}`
    );
    record('500 ms Watchdog Auto-Shutoff', `LIVE TIMEOUT tripped in ${wdMs} ms -> EN1/EN2=HIGH`);

    // Overspeed & Malformed Command Rejection
    const errOver1 = await client.command('LIVE 99999 0', (l) => l.startsWith('ERR '), 1500, 'overspeed M1 ERR');
    const errOver2 = await client.command('LIVE 0 99999', (l) => l.startsWith('ERR '), 1500, 'overspeed M2 ERR');
    const errBad = await client.command('BOGUSCMD', (l) => l.startsWith('ERR '), 1500, 'bad cmd ERR');
    const sFinal = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS final'));
    assertCheck(
      (!needEn1 || sFinal.en1 === 1) && (!needEn2 || sFinal.en2 === 1) && sFinal.rate1 === 0 && sFinal.rate2 === 0,
      'Final state not safe idle'
    );
    record('Overspeed & Bad-Cmd Guard', `Rejected with "${errOver1}", "${errOver2}", & "${errBad}"; drivers remain disabled`);

    console.log('------------------------------------------------------------------------');
    console.log(`ALL ${results.length} PRE-PSU HARDWARE TESTS PASSED (${warnings.length} warning${warnings.length === 1 ? '' : 's'})!`);
    console.log('XIAO is idle (Green LED ON, EN=HIGH). Run "node stepper_cli.js" to control M1 & M2.\n');
  } finally {
    try {
      client.send('STOP');
    } catch {}
    await client.close();
  }
}

function printHelp() {
  console.log(`Usage: node stepper_cli.js [options]

Interactive watchdog-protected dual-motor (M1 + M2) single-XIAO speed CLI & pre-PSU tester
(supports both Seeed XIAO RP2040 and Seeed XIAO SAMD21).

Options:
  --port=<COMx|auto>   Serial COM port (default: auto)
  --motor=<1|2|both>   Initial motor selection (default: both)
  --microsteps=<n>     Driver microsteps per full step (default: 8)
  --full-steps=<n>     Motor full steps per rev (default: 200)
  --accel=<rev/s^2>    Smooth acceleration limit in rev/s^2 (default: 2.0)
  --max-rpm=<n>        Max RPM cap (default: 150, bounded by 4000 pulses/s)
  --check              Verify USB handshake, safe EN=HIGH idle, and pin health
  --self-test          Run full pre-PSU dual/single-channel verification suite
  --help, -h           Show this help
`);
}

async function runInteractive(opts, portInfo) {
  const fullSteps = opts.fullSteps;
  const maxSlewRpmPerTick = (opts.accelRps2 * 60 * TICK_MS) / 1000;

  const state = {
    connected: false,
    board: portInfo.board || 'RP2040',
    firmware: '',
    statusMsg: `Opening ${portInfo.address}...`,
    motorMode: opts.motor, // '1' | '2' | 'both'
    opposite: false,
    // Store speeds in physical RPM so changing microstepping keeps EXACT same RPM!
    targetRpm1: 0,
    targetRpm2: 0,
    actualRpm1: 0,
    actualRpm2: 0,
    lastSent1: 0,
    lastSent2: 0,
    lastLiveSendMs: 0,
    lastStatusPollMs: 0,
    lastTmcPollMs: 0,
    hwStatus: null,
    tmc: {
      1: { connected: false, addr: 0, mres: opts.microsteps, intpol: true, irun: 16, ihold: 6, cs_actual: 0, stealth: true, spread: false, sg_result: 0 },
      2: { connected: false, addr: 1, mres: opts.microsteps, intpol: true, irun: 16, ihold: 6, cs_actual: 0, stealth: true, spread: false, sg_result: 0 },
    },
    lastRx: '-',
    typingSpeed: false,
    quitting: false,
  };

  const stepsPerRevFor = (m) => Math.max(1, Math.round((state.tmc[m].mres || opts.microsteps) * fullSteps));
  const maxRpmFor = (m) => Math.min(opts.maxRpm, hzToRpm(LIVE_MAX_RATE, stepsPerRevFor(m)));
  const motorRpmToHz = (m, rpm) => clamp(rpmToHz(rpm, stepsPerRevFor(m)), -LIVE_MAX_RATE, LIVE_MAX_RATE);

  function selectedMotors() {
    if (state.motorMode === '1') return [1];
    if (state.motorMode === '2') return [2];
    return [1, 2];
  }

  const client = new XiaoSerialClient(portInfo.address);
  let tickTimer = null;
  let screenInitialized = false;
  let lastFrame = '';
  let lastRenderMs = 0;
  let renderPending = null;
  const MIN_RENDER_INTERVAL_MS = 65; // ~15 FPS max, rock-steady & flicker-free

  function formatTmcLine(m) {
    const t = state.tmc[m];
    if (!t.connected) {
      return `    UART: offline (Addr #${t.addr}) | Step 1/${String(t.mres).padEnd(3)} (${stepsPerRevFor(m)} p/rev)`;
    }
    const mode = t.spread ? 'SpreadCycle ' : 'StealthChop2';
    const ip = t.intpol ? '256x-interp' : 'RAW-steps  ';
    return `    UART: ONLINE (#${t.addr}) | Step 1/${String(t.mres).padEnd(3)} (${ip}) | IRUN=${String(t.irun).padStart(2)}/31 (CS=${String(t.cs_actual).padStart(2)}) | ${mode} | SG=${String(t.sg_result).padStart(3)}`;
  }

  function renderNow() {
    if (state.typingSpeed || state.quitting) return;
    if (renderPending) {
      clearTimeout(renderPending);
      renderPending = null;
    }
    lastRenderMs = Date.now();
    const pins = BOARD_PINOUTS[state.board] || BOARD_PINOUTS.RP2040;
    const modeLabel =
      state.motorMode === '1'
        ? 'MOTOR 1 SELECTED (M2 stays at its own target)'
        : state.motorMode === '2'
          ? 'MOTOR 2 SELECTED (M1 stays at its own target)'
          : state.opposite
            ? 'BOTH MOTORS SELECTED (OPPOSITE DIR)'
            : 'BOTH MOTORS SELECTED (SAME DIR)';

    const en1Str = state.hwStatus ? (state.hwStatus.en1 ? 'DISABLED (HIGH)' : 'ENABLED  (LOW) ') : 'waiting...     ';
    const en2Str = state.hwStatus ? (state.hwStatus.en2 ? 'DISABLED (HIGH)' : 'ENABLED  (LOW) ') : 'waiting...     ';
    const steps1Str = state.hwStatus ? String(state.hwStatus.steps1).padStart(7) : '      -';
    const steps2Str = state.hwStatus ? String(state.hwStatus.steps2).padStart(7) : '      -';
    const sel1 = state.motorMode === '1' || state.motorMode === 'both' ? '>' : ' ';
    const sel2 = state.motorMode === '2' || state.motorMode === 'both' ? '>' : ' ';

    const hz1Act = motorRpmToHz(1, state.actualRpm1);
    const hz1Tgt = motorRpmToHz(1, state.targetRpm1);
    const hz2Act = motorRpmToHz(2, state.actualRpm2);
    const hz2Tgt = motorRpmToHz(2, state.targetRpm2);
    const maxRpm1 = maxRpmFor(1);
    const maxRpm2 = maxRpmFor(2);
    const shortRx = String(state.lastRx || '-').slice(0, 56);

    const rows = [
      '========================================================================',
      `  CDPR Cube · Dual-Motor Single-XIAO Speed & Torque CLI (${pins.name})`,
      '========================================================================',
      `  Port:    ${portInfo.address.padEnd(6)} | Firmware: ${(state.firmware || 'connecting...').padEnd(20)} (500 ms watchdog)`,
      `  Status:  ${state.statusMsg}`,
      `  Select:  ${modeLabel}  |  Opposite: ${state.opposite ? 'ON ' : 'OFF'}`,
      '------------------------------------------------------------------------',
      `${sel1} MOTOR 1 (${pins.m1})  ${dirTag(hz1Act)}  ${speedBar(state.actualRpm1, maxRpm1)}`,
      `    Actual: ${state.actualRpm1.toFixed(1).padStart(6)} RPM (${String(hz1Act).padStart(5)} p/s) | Target: ${state.targetRpm1.toFixed(1).padStart(6)} RPM (${String(hz1Tgt).padStart(5)} p/s, max ±${String(Math.round(maxRpm1)).padStart(3)})`,
      `    EN: ${en1Str} | Steps: ${steps1Str}`,
      formatTmcLine(1),
      '',
      `${sel2} MOTOR 2 (${pins.m2})  ${dirTag(hz2Act)}  ${speedBar(state.actualRpm2, maxRpm2)}`,
      `    Actual: ${state.actualRpm2.toFixed(1).padStart(6)} RPM (${String(hz2Act).padStart(5)} p/s) | Target: ${state.targetRpm2.toFixed(1).padStart(6)} RPM (${String(hz2Tgt).padStart(5)} p/s, max ±${String(Math.round(maxRpm2)).padStart(3)})`,
      `    EN: ${en2Str} | Steps: ${steps2Str}`,
      formatTmcLine(2),
      '------------------------------------------------------------------------',
      '  SPEED & MOTION CONTROLS:',
      '    [1 / 2 / 0]   Select M1 (1), M2 (2), or Both (0) without stopping other',
      '    [Up / W]      +5 RPM       |   [Down / S]   -5 RPM',
      '    [Right / D]   +1 RPM fine  |   [Left / A]   -1 RPM fine',
      '    [+ / =]      +20 RPM fast  |   [- / _]     -20 RPM fast',
      '    [T]           Type exact RPM (e.g. "30" or "30 -30" for M1 & M2)',
      '    [R] Reverse   [O] Opposite   [E] Sync   [C] Smooth-stop selected',
      '  STEP-SIZE & TORQUE TEST CONTROLS (KEEPS RPM & CURRENT LOCKED!):',
      '    [, / .] or [PgDn / PgUp]  Change step size (1/1 .. 1/256) @ SAME RPM & CURRENT',
      '    [P]           Toggle 256x Interpolation ON/OFF (OFF = feel raw step torque)',
      '    [I / K]       Run current IRUN +2 / -2  |  [U / J] Hold IHOLD +2 / -2',
      '    [M]           Toggle StealthChop2 (Silent) <-> SpreadCycle (Torque)',
      '    [SPACE / X]   IMMEDIATE STOP ALL        |  [Q / Ctrl+C] Stop & Exit',
      '------------------------------------------------------------------------',
      `  Last XIAO reply: ${shortRx}`,
    ];

    const body = rows.map((r) => `${r}\x1b[K`).join('\n') + '\x1b[J';
    if (body === lastFrame && screenInitialized) return;
    lastFrame = body;

    // Clear once on initial paint & hide cursor; afterwards overwrite in-place with synchronized output (zero flicker!)
    const prefix = screenInitialized ? '\x1b[?2026h\x1b[H' : '\x1b[?25l\x1b[2J\x1b[H\x1b[?2026h';
    screenInitialized = true;
    process.stdout.write(`${prefix}${body}\x1b[?2026l`);
  }

  function render(immediate = false) {
    if (state.typingSpeed || state.quitting) return;
    const elapsed = Date.now() - lastRenderMs;
    if (immediate || elapsed >= MIN_RENDER_INTERVAL_MS) {
      renderNow();
    } else if (!renderPending) {
      renderPending = setTimeout(renderNow, MIN_RENDER_INTERVAL_MS - elapsed);
    }
  }

  function immediateStop(reason = 'STOPPED ALL (EN1 & EN2 disabled HIGH)') {
    state.targetRpm1 = 0;
    state.targetRpm2 = 0;
    state.actualRpm1 = 0;
    state.actualRpm2 = 0;
    state.lastSent1 = 0;
    state.lastSent2 = 0;
    state.statusMsg = reason;
    if (state.connected) {
      client.send('STOP');
      client.send('STATUS');
    }
    render();
  }

  function adjustTargetRpm(deltaRpm) {
    if (!state.connected) return;
    if (state.motorMode === '1') {
      state.targetRpm1 = clamp(state.targetRpm1 + deltaRpm, -maxRpmFor(1), maxRpmFor(1));
    } else if (state.motorMode === '2') {
      state.targetRpm2 = clamp(state.targetRpm2 + deltaRpm, -maxRpmFor(2), maxRpmFor(2));
    } else {
      const d2 = state.opposite ? -deltaRpm : deltaRpm;
      state.targetRpm1 = clamp(state.targetRpm1 + deltaRpm, -maxRpmFor(1), maxRpmFor(1));
      state.targetRpm2 = clamp(state.targetRpm2 + d2, -maxRpmFor(2), maxRpmFor(2));
    }
    const anyTarget = Math.abs(state.targetRpm1) > 0.01 || Math.abs(state.targetRpm2) > 0.01;
    state.statusMsg = anyTarget ? 'Running (LIVE watchdog active)' : 'Ramping to stop...';
    render();
  }

  function changeMicrosteppingKeepRpm(stepDir) {
    if (!state.connected) return;
    const msgs = [];
    for (const m of selectedMotors()) {
      const curIdx = Math.max(0, MRES_LEVELS.indexOf(state.tmc[m].mres));
      const nextIdx = clamp(curIdx + stepDir, 0, MRES_LEVELS.length - 1);
      const nextMres = MRES_LEVELS[nextIdx];
      state.tmc[m].mres = nextMres;
      // Clamp RPM only if exceeding 25000 p/s hardware ceiling
      const cap = maxRpmFor(m);
      if (m === 1) {
        state.targetRpm1 = clamp(state.targetRpm1, -cap, cap);
        state.actualRpm1 = clamp(state.actualRpm1, -cap, cap);
      } else {
        state.targetRpm2 = clamp(state.targetRpm2, -cap, cap);
        state.actualRpm2 = clamp(state.actualRpm2, -cap, cap);
      }
      const rpm = m === 1 ? state.actualRpm1 : state.actualRpm2;
      const newHz = motorRpmToHz(m, rpm);
      // Atomic firmware command: switches CHOPCONF.MRES + step pulse rate together with current unchanged!
      if (newHz !== 0) {
        client.send(`TMC_MRES ${m} ${nextMres} ${newHz}`);
        if (m === 1) state.lastSent1 = newHz;
        else state.lastSent2 = newHz;
        state.lastLiveSendMs = Date.now();
      } else {
        client.send(`TMC_MRES ${m} ${nextMres}`);
      }
      msgs.push(`M${m} -> 1/${nextMres} (${newHz} p/s @ ${rpm.toFixed(1)} RPM, IRUN=${state.tmc[m].irun})`);
    }
    state.statusMsg = `Step size changed (RPM & current locked): ${msgs.join(' | ')}`;
    render(true);
  }

  function toggleInterpolation() {
    if (!state.connected) return;
    const msgs = [];
    for (const m of selectedMotors()) {
      const t = state.tmc[m];
      t.intpol = !t.intpol;
      client.send(`TMC_INTPOL ${m} ${t.intpol ? 1 : 0}`);
      msgs.push(`M${m}: ${t.intpol ? '256x Interpolation ON' : 'RAW steps (Interpolation OFF)'}`);
    }
    state.statusMsg = msgs.join(' | ');
    render(true);
  }

  function changeCurrent(field, delta) {
    if (!state.connected) return;
    const msgs = [];
    for (const m of selectedMotors()) {
      const t = state.tmc[m];
      if (field === 'irun') t.irun = clamp(t.irun + delta, 1, 31);
      else t.ihold = clamp(t.ihold + delta, 1, 31);
      client.send(`TMC_CURRENT ${m} ${t.irun} ${t.ihold} 20`);
      msgs.push(`M${m}: IRUN=${t.irun}/31 IHOLD=${t.ihold}/31`);
    }
    state.statusMsg = `Current updated -> ${msgs.join(' | ')}`;
    render();
  }

  function toggleDriverMode() {
    if (!state.connected) return;
    const msgs = [];
    for (const m of selectedMotors()) {
      const t = state.tmc[m];
      t.spread = !t.spread;
      t.stealth = !t.spread;
      client.send(`TMC_MODE ${m} ${t.spread ? 'spread' : 'stealth'}`);
      msgs.push(`M${m}: ${t.spread ? 'SpreadCycle (Torque)' : 'StealthChop2 (Silent)'}`);
    }
    state.statusMsg = `Driver mode -> ${msgs.join(' | ')}`;
    render();
  }

  function switchChannel(mode) {
    if (state.motorMode === mode) return;
    state.motorMode = mode;
    const label = mode === 'both' ? 'BOTH (M1 & M2)' : `M${mode} only (other motor unchanged)`;
    state.statusMsg = `Selected ${label}`;
    render();
  }

  function stopSelectedSmooth() {
    if (!state.connected) return;
    if (state.motorMode === '1') {
      state.targetRpm1 = 0;
      state.statusMsg = 'Ramping M1 to stop (M2 unchanged)...';
    } else if (state.motorMode === '2') {
      state.targetRpm2 = 0;
      state.statusMsg = 'Ramping M2 to stop (M1 unchanged)...';
    } else {
      state.targetRpm1 = 0;
      state.targetRpm2 = 0;
      state.statusMsg = 'Ramping M1 & M2 to stop...';
    }
    render();
  }

  function promptExactRpm() {
    if (!state.connected || !process.stdin.isTTY) return;
    state.typingSpeed = true;
    process.stdout.write('\x1b[?25h'); // Show cursor while typing
    process.stdin.setRawMode(false);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const scopeHint =
      state.motorMode === '1'
        ? `M1 RPM (±${Math.floor(maxRpmFor(1))}), or "M1 M2" pair`
        : state.motorMode === '2'
          ? `M2 RPM (±${Math.floor(maxRpmFor(2))}), or "M1 M2" pair`
          : `RPM for both, or "M1 M2" pair`;
    rl.question(`\nEnter ${scopeHint} (blank to cancel): `, (ans) => {
      rl.close();
      state.typingSpeed = false;
      screenInitialized = false; // Re-clear cleanly after prompt line
      lastFrame = '';
      if (process.stdin.isTTY && !state.quitting) {
        process.stdin.setRawMode(true);
        process.stdin.resume();
      }
      const trimmed = ans.trim();
      if (trimmed.length > 0) {
        const parts = trimmed.split(/[\s,]+/).filter(Boolean);
        if (parts.length === 1 && Number.isFinite(Number(parts[0]))) {
          const rpm = Number(parts[0]);
          if (state.motorMode === '1') state.targetRpm1 = clamp(rpm, -maxRpmFor(1), maxRpmFor(1));
          else if (state.motorMode === '2') state.targetRpm2 = clamp(rpm, -maxRpmFor(2), maxRpmFor(2));
          else {
            state.targetRpm1 = clamp(rpm, -maxRpmFor(1), maxRpmFor(1));
            state.targetRpm2 = clamp(state.opposite ? -rpm : rpm, -maxRpmFor(2), maxRpmFor(2));
          }
          state.statusMsg = `Targets set: M1=${state.targetRpm1.toFixed(1)} RPM, M2=${state.targetRpm2.toFixed(1)} RPM`;
        } else if (parts.length === 2 && Number.isFinite(Number(parts[0])) && Number.isFinite(Number(parts[1]))) {
          state.targetRpm1 = clamp(Number(parts[0]), -maxRpmFor(1), maxRpmFor(1));
          state.targetRpm2 = clamp(Number(parts[1]), -maxRpmFor(2), maxRpmFor(2));
          state.statusMsg = `Targets set: M1=${state.targetRpm1.toFixed(1)} RPM, M2=${state.targetRpm2.toFixed(1)} RPM`;
        } else {
          state.statusMsg = `Ignored invalid RPM "${trimmed}"`;
        }
      }
      render();
    });
  }

  async function cleanupAndExit(code = 0) {
    if (state.quitting) return;
    state.quitting = true;
    if (tickTimer) clearInterval(tickTimer);
    if (renderPending) clearTimeout(renderPending);
    process.stdout.write('\x1b[?25h\n'); // Always restore cursor cleanly on exit
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
      process.stdin.pause();
    }
    try {
      if (state.connected) client.send('STOP');
      await client.close();
    } catch {}
    process.exit(code);
  }

  const tmcMisses = { 1: 0, 2: 0 };
  function applyTmcTelemetry(item) {
    if (!item || (item.motor !== 1 && item.motor !== 2)) return;
    const t = state.tmc[item.motor];
    if (item.connected) {
      tmcMisses[item.motor] = 0;
      t.connected = true;
      t.mres = item.mres || t.mres;
      if (typeof item.intpol === 'boolean') t.intpol = item.intpol;
      t.irun = typeof item.irun === 'number' ? item.irun : t.irun;
      t.ihold = typeof item.ihold === 'number' ? item.ihold : t.ihold;
      t.cs_actual = typeof item.cs_actual === 'number' ? item.cs_actual : t.cs_actual;
      t.stealth = Boolean(item.stealth);
      t.spread = Boolean(item.spread);
      t.sg_result = typeof item.sg_result === 'number' ? item.sg_result : t.sg_result;
    } else {
      tmcMisses[item.motor]++;
      if (tmcMisses[item.motor] >= 3) {
        t.connected = false;
      }
    }
  }

  client.onLine = (line) => {
    state.lastRx = line;
    const tmcParsed = parseTmcJsonLine(line);
    if (tmcParsed) {
      if (tmcParsed.kind === 'scan') tmcParsed.list.forEach(applyTmcTelemetry);
      else applyTmcTelemetry(tmcParsed.item);
      render();
      return;
    }
    const parsed = parseStatusLine(line);
    if (parsed) {
      state.hwStatus = parsed;
      render();
      return;
    }
    if (line === 'LIVE TIMEOUT') {
      state.targetRpm1 = 0;
      state.targetRpm2 = 0;
      state.actualRpm1 = 0;
      state.actualRpm2 = 0;
      state.lastSent1 = 0;
      state.lastSent2 = 0;
      state.statusMsg = 'WATCHDOG TIMEOUT -> drivers auto-disabled!';
      render();
    } else if (line.startsWith('ERR ')) {
      state.statusMsg = `XIAO error: ${line}`;
      render();
    }
  };

  client.onError = (err) => {
    state.connected = false;
    state.statusMsg = `Serial fault: ${err.message}`;
    render();
    cleanupAndExit(1);
  };

  render();
  await client.connect();
  state.statusMsg = `Opened ${portInfo.address}; verifying firmware...`;
  render();

  const hello = await client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 4000, 'HELLO');
  state.board = hello.includes('RP2040') ? 'RP2040' : hello.includes('SAMD21') ? 'SAMD21' : state.board;
  state.firmware = hello;
  await client.command('STOP', (l) => l === 'IDLE', 2000, 'initial STOP');
  client.send('STATUS');
  client.send('TMC_SCAN');
  state.connected = true;
  state.statusMsg = 'Ready · Use Up/W for RPM, [ / ] for step size @ constant RPM, I/K for torque (IRUN)';
  render();

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      if (state.typingSpeed) return;
      if (key === '\u0003') { cleanupAndExit(0); return; }
      if (key === '\u001b[A') { adjustTargetRpm(5); return; }
      if (key === '\u001b[B') { adjustTargetRpm(-5); return; }
      if (key === '\u001b[C') { adjustTargetRpm(1); return; }
      if (key === '\u001b[D') { adjustTargetRpm(-1); return; }
      if (key === '\u001b[1;2A') { adjustTargetRpm(20); return; }
      if (key === '\u001b[1;2B') { adjustTargetRpm(-20); return; }

      if (key === '\u001b[5~') { changeMicrosteppingKeepRpm(+1); return; } // PgUp = finer
      if (key === '\u001b[6~') { changeMicrosteppingKeepRpm(-1); return; } // PgDn = coarser
      const lower = key.toLowerCase();
      if (key === ' ' || lower === 'x') immediateStop();
      else if (lower === 'c') stopSelectedSmooth();
      else if (lower === 'w') adjustTargetRpm(5);
      else if (lower === 's') adjustTargetRpm(-5);
      else if (lower === 'd') adjustTargetRpm(1);
      else if (lower === 'a') adjustTargetRpm(-1);
      else if (key === '+' || key === '=') adjustTargetRpm(20);
      else if (key === '-' || key === '_') adjustTargetRpm(-20);
      else if (key === ',' || key === '<' || key === '[') changeMicrosteppingKeepRpm(-1);
      else if (key === '.' || key === '>' || key === ']') changeMicrosteppingKeepRpm(+1);
      else if (lower === 'p') toggleInterpolation();
      else if (lower === 'i') changeCurrent('irun', +2);
      else if (lower === 'k') changeCurrent('irun', -2);
      else if (lower === 'u') changeCurrent('ihold', +2);
      else if (lower === 'j') changeCurrent('ihold', -2);
      else if (lower === 'm') toggleDriverMode();
      else if (lower === 't') promptExactRpm();
      else if (lower === 'r') {
        if (state.connected) {
          if (state.motorMode === '1') state.targetRpm1 = -state.targetRpm1 || 0;
          else if (state.motorMode === '2') state.targetRpm2 = -state.targetRpm2 || 0;
          else {
            state.targetRpm1 = -state.targetRpm1 || 0;
            state.targetRpm2 = -state.targetRpm2 || 0;
          }
          state.statusMsg = 'Reversing selected motor(s) smoothly through 0...';
          render();
        }
      } else if (lower === 'o') {
        state.opposite = !state.opposite;
        if (state.connected && state.motorMode === 'both' && (state.targetRpm1 !== 0 || state.targetRpm2 !== 0)) {
          state.targetRpm2 = (state.opposite ? -state.targetRpm1 : state.targetRpm1) || 0;
        }
        state.statusMsg = `Opposite direction ${state.opposite ? 'ON (M2 = -M1)' : 'OFF (M2 = +M1)'}`;
        render();
      } else if (lower === 'e') {
        if (state.connected) {
          if (state.targetRpm1 !== 0) state.targetRpm2 = (state.opposite ? -state.targetRpm1 : state.targetRpm1) || 0;
          else if (state.targetRpm2 !== 0) state.targetRpm1 = (state.opposite ? -state.targetRpm2 : state.targetRpm2) || 0;
          state.statusMsg = `Synced M1 & M2 (${state.opposite ? 'opposite' : 'same'} dir)`;
          render();
        }
      } else if (key === '1') switchChannel('1');
      else if (key === '2') switchChannel('2');
      else if (key === '0') switchChannel('both');
      else if (lower === 'q' || key === '\u001b') cleanupAndExit(0);
    });
  } else {
    process.on('SIGINT', () => cleanupAndExit(0));
    process.on('SIGTERM', () => cleanupAndExit(0));
  }

  tickTimer = setInterval(() => {
    if (!state.connected || state.quitting) return;
    const now = Date.now();
    const nextRpm1 = slewRate(state.actualRpm1, state.targetRpm1, maxSlewRpmPerTick);
    const nextRpm2 = slewRate(state.actualRpm2, state.targetRpm2, maxSlewRpmPerTick);
    state.actualRpm1 = Math.abs(nextRpm1) < 0.01 ? 0 : nextRpm1;
    state.actualRpm2 = Math.abs(nextRpm2) < 0.01 ? 0 : nextRpm2;

    const next1 = motorRpmToHz(1, state.actualRpm1);
    const next2 = motorRpmToHz(2, state.actualRpm2);
    const changed = next1 !== state.lastSent1 || next2 !== state.lastSent2;
    const moving = next1 !== 0 || next2 !== 0;
    const needsKeepalive = moving && now - state.lastLiveSendMs >= KEEPALIVE_MS;

    if (changed || needsKeepalive) {
      state.lastSent1 = next1;
      state.lastSent2 = next2;
      state.lastLiveSendMs = now;
      if (!moving) {
        client.send('STOP');
        state.statusMsg = 'STOPPED (EN1 & EN2 disabled HIGH)';
      } else {
        client.send(`LIVE ${next1} ${next2}`);
      }
      if (changed) render();
    }

    if (now - state.lastStatusPollMs >= STATUS_POLL_MS) {
      state.lastStatusPollMs = now;
      client.send('STATUS');
    }
    if (now - state.lastTmcPollMs >= 1200) {
      state.lastTmcPollMs = now;
      const pollM = state.motorMode === '1' ? 1 : (state.motorMode === '2' ? 2 : (state.tmc[2].connected ? 2 : 1));
      client.send(`TMC_READ ${pollM}`);
    }
  }, TICK_MS);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  const portInfo =
    opts.port === 'auto'
      ? detectXiaoPort()
      : { address: opts.port.toUpperCase(), board: 'RP2040', serial: null };
  const stepsPerRev = Math.max(1, Math.round(opts.microsteps * opts.fullSteps));

  if (opts.check || opts.selfTest) {
    await runCheckOrSelfTest(portInfo.address, opts.selfTest, stepsPerRev, opts.motor);
    return;
  }
  await runInteractive(opts, portInfo);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`\nError: ${err.message}`);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  selectSingleXiaoPort,
  parseStatusLine,
  parsePinTestLine,
  isHealthyPin,
  rpmToHz,
  hzToRpm,
  slewRate,
  applyTargetDelta,
  reverseSelected,
  syncTargets,
  parseRpmInput,
  speedBar,
};

