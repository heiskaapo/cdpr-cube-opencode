'use strict';

const path = require('node:path');
const readline = require('node:readline');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE_SCRIPT = path.join(__dirname, 'motor_control', 'serial-bridge.ps1');
const LIVE_MAX_RATE = 4000; // Firmware LIVE_MAX_RATE cap (pulses/s)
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
    motor: '1',       // '1' | '2' | 'both'
    microsteps: 8,    // TMC2208 MS1/MS2 = GND -> 1/8 microstepping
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

async function runCheckOrSelfTest(port, runFullSelfTest, stepsPerRev, motorSel = '1') {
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

  console.log(`\nCDPR Single-Motor Pre-PSU ${runFullSelfTest ? 'Self-Test' : 'Check'} (${port}, channel=${motorSel.toUpperCase()})`);
  console.log('------------------------------------------------------------------------');

  await client.connect();
  try {
    // 1. Handshake
    const hello = await client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 2500, 'HELLO');
    const board = hello.includes('RP2040') ? 'RP2040' : hello.includes('SAMD21') ? 'SAMD21' : 'UNKNOWN';
    const ping = await client.command('PING', (l) => l === 'READY STEPPER1', 2000, 'PING');
    record('Handshake & Firmware', `${hello} / ${ping} (${BOARD_PINOUTS[board]?.m1 || 'custom'})`);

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
    record('Safe Idle State (PSU-Ready)', `en1=${sIdle.en1 ? 'HIGH (disabled)' : 'LOW/hi-Z'}, en2=${sIdle.en2 ? 'HIGH (disabled)' : 'LOW/hi-Z'}, rate1=0, live=0`);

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
        `en2=${pins.en2}, step2=${pins.step2}, dir2=${pins.dir2} (parked high-Z by firmware; inspect before using M2)`
      );
    }
    if (motorSel === '2' && !m1Healthy) {
      warn(
        'Unused M1 Pins (D0/D1/D2)',
        `en1=${pins.en1}, step1=${pins.step1}, dir1=${pins.dir1} (parked high-Z by firmware; inspect before using M1)`
      );
    }

    if (!runFullSelfTest) {
      console.log('------------------------------------------------------------------------');
      console.log(`ALL ${results.length} CHECKS PASSED (${warnings.length} warning${warnings.length === 1 ? '' : 's'}). XIAO is idle and safe.\n`);
      return;
    }

    const activeCh = motorSel === '2' ? 2 : 1;
    const otherHealthy = activeCh === 1 ? m2Healthy : m1Healthy;
    const mkLive = (rate) => (activeCh === 1 ? `LIVE ${rate} 0` : `LIVE 0 ${rate}`);
    const chEn = (s) => (activeCh === 1 ? s.en1 : s.en2);
    const chOtherEn = (s) => (activeCh === 1 ? s.en2 : s.en1);
    const chDir = (s) => (activeCh === 1 ? s.dir1 : s.dir2);
    const chRate = (s) => (activeCh === 1 ? s.rate1 : s.rate2);
    const chSteps = (s) => (activeCh === 1 ? s.steps1 : s.steps2);
    const chLabel = activeCh === 1 ? 'M1 (D1/D2/D0)' : 'M2 (D8/D7/D9)';

    // 4. Forward Stepping + Pulse Rate Verification
    const fwdRate = 800; // 30 RPM @ 1/8 microsteps
    const startSteps = chSteps(sIdle);
    const tFwdStart = Date.now();
    await client.command(mkLive(fwdRate), (l) => l === 'LIVE OK', 1500, 'LIVE FWD');
    for (let i = 0; i < 4; i++) {
      await sleep(100);
      await client.command(mkLive(fwdRate), (l) => l === 'LIVE OK', 1500, 'LIVE FWD keepalive');
    }
    const sFwd = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS FWD'));
    const fwdElapsedSec = (Date.now() - tFwdStart) / 1000;
    const fwdDelta = chSteps(sFwd) - startSteps;
    const fwdExpected = fwdRate * fwdElapsedSec;
    assertCheck(chEn(sFwd) === 0, `Expected ${chLabel} EN=LOW while running, got ${chEn(sFwd)}`);
    if (otherHealthy) {
      assertCheck(chOtherEn(sFwd) === 1, `Expected inactive channel EN=HIGH, got ${chOtherEn(sFwd)}`);
    }
    assertCheck(chDir(sFwd) === 1, `Expected ${chLabel} DIR=HIGH for forward, got ${chDir(sFwd)}`);
    assertCheck(chRate(sFwd) === fwdRate, `Expected rate=${fwdRate}, got ${chRate(sFwd)}`);
    assertCheck(
      fwdDelta >= fwdExpected * 0.65 && fwdDelta <= fwdExpected * 1.35,
      `${chLabel} forward step count out of range: got ${fwdDelta} pulses in ${(fwdElapsedSec * 1000).toFixed(0)} ms (expected ~${Math.round(fwdExpected)})`
    );
    record(
      `${chLabel} Forward Stepping`,
      `EN=LOW, DIR=HIGH, ${fwdRate} p/s (${hzToRpm(fwdRate, stepsPerRev).toFixed(1)} RPM), +${fwdDelta} real STEP pulses`
    );

    // 5. Smooth Reversal & Higher Speed Verification
    const revRate = -1600; // -60 RPM @ 1/8 microsteps
    await client.command('LIVE 0 0', (l) => l === 'LIVE OK', 1500, 'LIVE zero transition');
    const preRevSteps = chSteps(parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS pre-rev')));
    const tRevStart = Date.now();
    await client.command(mkLive(revRate), (l) => l === 'LIVE OK', 1500, 'LIVE REV');
    for (let i = 0; i < 3; i++) {
      await sleep(100);
      await client.command(mkLive(revRate), (l) => l === 'LIVE OK', 1500, 'LIVE REV keepalive');
    }
    const sRev = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS REV'));
    const revElapsedSec = (Date.now() - tRevStart) / 1000;
    const revDelta = chSteps(sRev) - preRevSteps;
    const revExpected = Math.abs(revRate) * revElapsedSec;
    assertCheck(chEn(sRev) === 0 && chDir(sRev) === 0, `Expected ${chLabel} enabled & DIR=LOW for reverse (en=${chEn(sRev)}, dir=${chDir(sRev)})`);
    assertCheck(chRate(sRev) === Math.abs(revRate), `Expected rate=${Math.abs(revRate)}, got ${chRate(sRev)}`);
    assertCheck(
      revDelta >= revExpected * 0.65 && revDelta <= revExpected * 1.35,
      `${chLabel} reverse step count out of range: got ${revDelta} pulses in ${(revElapsedSec * 1000).toFixed(0)} ms (expected ~${Math.round(revExpected)})`
    );
    record(
      `${chLabel} Reverse & DIR Flip`,
      `EN=LOW, DIR=LOW, ${revRate} p/s (${hzToRpm(revRate, stepsPerRev).toFixed(1)} RPM), +${revDelta} real STEP pulses`
    );

    // 6. Immediate STOP + Zero-Drift Verification
    await client.command('STOP', (l) => l === 'IDLE', 1500, 'STOP -> IDLE');
    const sStopA = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS stop A'));
    await sleep(150);
    const sStopB = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS stop B'));
    assertCheck(chEn(sStopA) === 1 && chEn(sStopB) === 1, `${chLabel} EN failed to disable after STOP`);
    assertCheck(chSteps(sStopA) === chSteps(sStopB), `Steps continued after STOP (${chSteps(sStopA)} -> ${chSteps(sStopB)})`);
    record('Immediate STOP & Zero Drift', `EN=HIGH immediately, 0 stray STEP pulses over 150 ms`);

    // 7. 500 ms Hardware Watchdog Fail-Safe Test
    const tWdStart = Date.now();
    const wdPromise = client.waitFor((l) => l === 'LIVE TIMEOUT', 1500, 'LIVE TIMEOUT');
    await client.command(mkLive(400), (l) => l === 'LIVE OK', 1500, 'LIVE watchdog arm');
    await wdPromise;
    const wdMs = Date.now() - tWdStart;
    const sWd = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS post-watchdog'));
    assertCheck(wdMs >= 420 && wdMs <= 900, `Watchdog tripped at unexpected time: ${wdMs} ms`);
    assertCheck(
      chEn(sWd) === 1 && (!otherHealthy || chOtherEn(sWd) === 1) && sWd.live === 0,
      `Active driver not disabled after watchdog timeout: ${JSON.stringify(sWd)}`
    );
    record('500 ms Watchdog Auto-Shutoff', `LIVE TIMEOUT tripped in ${wdMs} ms -> ${chLabel} EN=HIGH`);

    // 8. Overspeed & Malformed Command Rejection
    const errOver = await client.command('LIVE 99999 0', (l) => l.startsWith('ERR '), 1500, 'overspeed ERR');
    const errBad = await client.command('BOGUSCMD', (l) => l.startsWith('ERR '), 1500, 'bad cmd ERR');
    const sFinal = parseStatusLine(await client.command('STATUS', (l) => l.startsWith('STATUS '), 1500, 'STATUS final'));
    assertCheck(
      chEn(sFinal) === 1 && (!otherHealthy || chOtherEn(sFinal) === 1) && sFinal.rate1 === 0 && sFinal.rate2 === 0,
      'Final state not safe idle'
    );
    record('Overspeed & Bad-Cmd Guard', `Rejected with "${errOver}" & "${errBad}"; ${chLabel} remains disabled`);

    console.log('------------------------------------------------------------------------');
    console.log(`ALL ${results.length} PRE-PSU HARDWARE TESTS PASSED (${warnings.length} warning${warnings.length === 1 ? '' : 's'})!`);
    console.log('XIAO is idle (Green LED ON, EN=HIGH). Run "node stepper_cli.js" to control motor speed.\n');
  } finally {
    try {
      client.send('STOP');
    } catch {}
    await client.close();
  }
}

function printHelp() {
  console.log(`Usage: node stepper_cli.js [options]

Interactive watchdog-protected single-XIAO motor speed CLI & pre-PSU tester
(supports both Seeed XIAO RP2040 and Seeed XIAO SAMD21).

Options:
  --port=<COMx|auto>   Serial COM port (default: auto)
  --motor=<1|2|both>   Initial motor selection (default: 1)
  --microsteps=<n>     Driver microsteps per full step (default: 8)
  --full-steps=<n>     Motor full steps per rev (default: 200)
  --accel=<rev/s^2>    Smooth acceleration limit in rev/s^2 (default: 2.0)
  --max-rpm=<n>        Max RPM cap (default: 150, bounded by 4000 pulses/s)
  --check              Verify USB handshake and safe EN=HIGH idle state only
  --self-test          Run full pre-PSU hardware/firmware verification suite
  --help, -h           Show this help
`);
}

async function runInteractive(opts, portInfo) {
  const stepsPerRev = Math.max(1, Math.round(opts.microsteps * opts.fullSteps));
  const maxRateHz = Math.min(LIVE_MAX_RATE, Math.max(100, rpmToHz(opts.maxRpm, stepsPerRev)));
  const maxRpmEffective = hzToRpm(maxRateHz, stepsPerRev);
  const maxSlewPerTick = Math.max(10, Math.round((opts.accelRps2 * stepsPerRev * TICK_MS) / 1000));

  const STEP_FINE = Math.max(10, rpmToHz(1, stepsPerRev));   // 1 RPM
  const STEP_MED = Math.max(20, rpmToHz(5, stepsPerRev));    // 5 RPM
  const STEP_COARSE = Math.max(50, rpmToHz(20, stepsPerRev));// 20 RPM

  const state = {
    connected: false,
    board: portInfo.board || 'RP2040',
    firmware: '',
    statusMsg: `Opening ${portInfo.address}...`,
    motorMode: opts.motor, // '1' | '2' | 'both'
    opposite: false,
    targetRate: 0,
    actual1: 0,
    actual2: 0,
    lastSent1: 0,
    lastSent2: 0,
    lastLiveSendMs: 0,
    lastStatusPollMs: 0,
    hwStatus: null,
    lastRx: '-',
    typingSpeed: false,
    quitting: false,
  };

  const client = new XiaoSerialClient(portInfo.address);
  let tickTimer = null;

  function desiredRates() {
    const t = state.targetRate;
    if (state.motorMode === '1') return [t, 0];
    if (state.motorMode === '2') return [0, t];
    return [t, state.opposite ? -t : t];
  }

  function render() {
    if (state.typingSpeed) return;
    const [d1, d2] = desiredRates();
    const pins = BOARD_PINOUTS[state.board] || BOARD_PINOUTS.RP2040;
    const modeLabel =
      state.motorMode === '1'
        ? 'MOTOR 1 ONLY (single-motor)'
        : state.motorMode === '2'
          ? 'MOTOR 2 ONLY (single-motor)'
          : state.opposite
            ? 'BOTH MOTORS (OPPOSITE DIR)'
            : 'BOTH MOTORS (SAME DIR)';

    const en1Str = state.hwStatus ? (state.hwStatus.en1 ? 'DISABLED (HIGH)' : 'ENABLED  (LOW) ') : 'waiting...';
    const en2Str = state.hwStatus ? (state.hwStatus.en2 ? 'DISABLED (HIGH)' : 'ENABLED  (LOW) ') : 'waiting...';
    const steps1Str = state.hwStatus ? `${state.hwStatus.steps1}` : '-';
    const steps2Str = state.hwStatus ? `${state.hwStatus.steps2}` : '-';

    const lines = [
      '\x1b[2J\x1b[H',
      '========================================================================',
      `  CDPR Cube · Single-XIAO Live Speed Controller (${pins.name})`,
      '========================================================================',
      `  Port:    ${portInfo.address}   |  Firmware: ${state.firmware || 'connecting...'} (500 ms watchdog)`,
      `  Status:  ${state.statusMsg}`,
      `  Channel: ${modeLabel}   |  ${stepsPerRev} p/rev (1/${opts.microsteps}), cap ±${maxRpmEffective.toFixed(0)} RPM`,
      `  Target:  ${hzToRpm(state.targetRate, stepsPerRev).toFixed(1).padStart(7)} RPM | ${String(state.targetRate).padStart(6)} pulses/s`,
      '------------------------------------------------------------------------',
      `  MOTOR 1 (${pins.m1})  ${dirTag(state.actual1)}  ${speedBar(state.actual1, maxRateHz)}`,
      `    Speed: ${hzToRpm(state.actual1, stepsPerRev).toFixed(1).padStart(6)} RPM | ${String(state.actual1).padStart(5)} p/s (target ${d1}) | EN: ${en1Str} | Steps: ${steps1Str}`,
      '',
      `  MOTOR 2 (${pins.m2})  ${dirTag(state.actual2)}  ${speedBar(state.actual2, maxRateHz)}`,
      `    Speed: ${hzToRpm(state.actual2, stepsPerRev).toFixed(1).padStart(6)} RPM | ${String(state.actual2).padStart(5)} p/s (target ${d2}) | EN: ${en2Str} | Steps: ${steps2Str}`,
      '------------------------------------------------------------------------',
      '  CONTROLS:',
      '    [Up / W]      +5 RPM       |   [Down / S]   -5 RPM',
      '    [Right / D]   +1 RPM fine  |   [Left / A]   -1 RPM fine',
      '    [+ / =]      +20 RPM fast  |   [- / _]     -20 RPM fast',
      '    [T]           Type exact RPM (e.g. 15, -30, 0)',
      '    [R]           Reverse direction (smooth ramp through 0)',
      '    [1 / 2 / 0]   Select M1 (1), M2 (2), or Both (0) · [O] Opposite dir',
      '    [SPACE / X]   IMMEDIATE STOP (disables driver EN=HIGH)',
      '    [Q / Ctrl+C]  Stop & Exit safely',
      '------------------------------------------------------------------------',
      `  Last XIAO reply: ${state.lastRx}`,
    ];
    process.stdout.write(lines.join('\n') + '\n');
  }

  function immediateStop(reason = 'STOPPED (driver disabled, EN=HIGH)') {
    state.targetRate = 0;
    state.actual1 = 0;
    state.actual2 = 0;
    state.lastSent1 = 0;
    state.lastSent2 = 0;
    state.statusMsg = reason;
    if (state.connected) {
      client.send('STOP');
      client.send('STATUS');
    }
    render();
  }

  function adjustTarget(deltaHz) {
    if (!state.connected) return;
    state.targetRate = clamp(state.targetRate + deltaHz, -maxRateHz, maxRateHz);
    state.statusMsg = state.targetRate === 0 ? 'Ramping to stop...' : 'Running (LIVE watchdog active)';
    render();
  }

  function switchChannel(mode) {
    if (state.motorMode === mode) return;
    immediateStop(`Switched channel to ${mode === 'both' ? 'BOTH' : `M${mode}`} (stopped first for safety)`);
    state.motorMode = mode;
    render();
  }

  function promptExactRpm() {
    if (!state.connected || !process.stdin.isTTY) return;
    state.typingSpeed = true;
    process.stdin.setRawMode(false);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`\nEnter target RPM (-${Math.floor(maxRpmEffective)} to +${Math.floor(maxRpmEffective)}, blank to cancel): `, (ans) => {
      rl.close();
      state.typingSpeed = false;
      if (process.stdin.isTTY && !state.quitting) {
        process.stdin.setRawMode(true);
        process.stdin.resume();
      }
      const trimmed = ans.trim();
      if (trimmed.length > 0) {
        const rpm = Number(trimmed);
        if (Number.isFinite(rpm)) {
          state.targetRate = clamp(rpmToHz(rpm, stepsPerRev), -maxRateHz, maxRateHz);
          state.statusMsg = `Target set to ${hzToRpm(state.targetRate, stepsPerRev).toFixed(1)} RPM`;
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

  client.onLine = (line) => {
    state.lastRx = line;
    const parsed = parseStatusLine(line);
    if (parsed) {
      state.hwStatus = parsed;
      render();
      return;
    }
    if (line === 'LIVE TIMEOUT') {
      state.targetRate = 0;
      state.actual1 = 0;
      state.actual2 = 0;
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
  state.connected = true;
  state.statusMsg = 'Ready · Drivers disabled (EN=HIGH) · Press Up/W or T to set speed';
  render();

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      if (state.typingSpeed) return;
      if (key === '\u0003') { cleanupAndExit(0); return; }
      if (key === '\u001b[A') { adjustTarget(STEP_MED); return; }
      if (key === '\u001b[B') { adjustTarget(-STEP_MED); return; }
      if (key === '\u001b[C') { adjustTarget(STEP_FINE); return; }
      if (key === '\u001b[D') { adjustTarget(-STEP_FINE); return; }
      if (key === '\u001b[1;2A') { adjustTarget(STEP_COARSE); return; }
      if (key === '\u001b[1;2B') { adjustTarget(-STEP_COARSE); return; }

      const lower = key.toLowerCase();
      if (key === ' ' || lower === 'x') immediateStop();
      else if (lower === 'w') adjustTarget(STEP_MED);
      else if (lower === 's') adjustTarget(-STEP_MED);
      else if (lower === 'd') adjustTarget(STEP_FINE);
      else if (lower === 'a') adjustTarget(-STEP_FINE);
      else if (key === '+' || key === '=') adjustTarget(STEP_COARSE);
      else if (key === '-' || key === '_') adjustTarget(-STEP_COARSE);
      else if (lower === 't') promptExactRpm();
      else if (lower === 'r') {
        if (state.connected) {
          state.targetRate = -state.targetRate;
          state.statusMsg = 'Reversing smoothly through 0...';
          render();
        }
      } else if (lower === 'o') {
        state.opposite = !state.opposite;
        render();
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
    const [d1, d2] = desiredRates();
    const next1 = slewRate(state.actual1, d1, maxSlewPerTick);
    const next2 = slewRate(state.actual2, d2, maxSlewPerTick);
    const changed = next1 !== state.lastSent1 || next2 !== state.lastSent2;
    const moving = next1 !== 0 || next2 !== 0;
    const needsKeepalive = moving && now - state.lastLiveSendMs >= KEEPALIVE_MS;

    state.actual1 = next1;
    state.actual2 = next2;

    if (changed || needsKeepalive) {
      state.lastSent1 = next1;
      state.lastSent2 = next2;
      state.lastLiveSendMs = now;
      if (!moving) {
        client.send('STOP');
        state.statusMsg = 'STOPPED (driver disabled, EN=HIGH)';
      } else {
        client.send(`LIVE ${next1} ${next2}`);
      }
      if (changed) render();
    }

    if (now - state.lastStatusPollMs >= STATUS_POLL_MS) {
      state.lastStatusPollMs = now;
      client.send('STATUS');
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
  speedBar,
};
