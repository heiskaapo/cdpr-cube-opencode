'use strict';

const path = require('node:path');
const readline = require('node:readline');
const fs = require('node:fs');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE = path.join(__dirname, 'motor_control', 'serial-bridge.ps1');
const MAX_RATE = 4000;
const TICK_MS = 25;
const DEFAULT_RPM = 25;
const MAX_RPM = 120;
const DEFAULT_MAX_REVS = 10;
const SPOOL_DRUM_MM = 20.0;
const MM_PER_REV = Math.PI * SPOOL_DRUM_MM;
const MOTOR_LABELS = ['oikea', 'takana', 'edessä', 'vasemmalla'];
// All four motors (M1–M4) have inverted physical direction relative to firmware positive.
const MOTOR_DIR_SIGNS = [-1, -1, -1, -1];
const FAULT_LOG = path.join(__dirname, 'stepper_cli_four_faults.log');

function parseArgs(args) {
  const opts = {
    ports: null,
    fullSteps: 200,
    microsteps: 8,
    rpm: DEFAULT_RPM,
    maxRevs: DEFAULT_MAX_REVS,
    continuous: false,
    check: false,
    help: false,
  };
  for (const arg of args) {
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--check') opts.check = true;
    else if (arg === '--continuous' || arg === '--cont') opts.continuous = true;
    else if (arg.startsWith('--ports=')) opts.ports = arg.slice(8).toUpperCase().split(',');
    else if (arg.startsWith('--full-steps=')) opts.fullSteps = Number(arg.slice(13));
    else if (arg.startsWith('--microsteps=')) opts.microsteps = Number(arg.slice(13));
    else if (arg.startsWith('--rpm=')) opts.rpm = Number(arg.slice(6));
    else if (arg.startsWith('--max-revs=')) opts.maxRevs = Number(arg.slice(11));
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (
    opts.ports &&
    (opts.ports.length !== 2 ||
      opts.ports[0] === opts.ports[1] ||
      opts.ports.some((p) => !/^COM[1-9]\d*$/.test(p)))
  ) {
    throw new Error('--ports requires two different Windows COM ports (M1/M2 board first).');
  }
  if (
    !Number.isInteger(opts.fullSteps) ||
    opts.fullSteps < 1 ||
    opts.fullSteps > 1000 ||
    ![1, 2, 4, 8, 16, 32, 64, 128, 256].includes(opts.microsteps)
  ) {
    throw new Error('Specify valid full-step and microstep settings.');
  }
  if (!Number.isFinite(opts.rpm) || opts.rpm < 1 || opts.rpm > MAX_RPM) {
    throw new Error(`--rpm must be between 1 and ${MAX_RPM}.`);
  }
  if (!Number.isFinite(opts.maxRevs) || opts.maxRevs <= 0 || opts.maxRevs > 100) {
    throw new Error('--max-revs must be between 0 and 100.');
  }
  return opts;
}

const KNOWN_BOARD1_RP2040_SERIALS = new Set(['4250304B38353817']);
const KNOWN_BOARD2_RP2040_SERIALS = new Set(['4250304B38353816']);

function orderDualRp2040(rpBoards) {
  const rank = (entry) => {
    const serial = String(entry.serial || '').toUpperCase();
    if (KNOWN_BOARD1_RP2040_SERIALS.has(serial)) return 0;
    if (KNOWN_BOARD2_RP2040_SERIALS.has(serial)) return 2;
    return 1;
  };
  return rpBoards
    .slice()
    .sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      if (a.serial && b.serial && a.serial !== b.serial) return a.serial.localeCompare(b.serial);
      return Number(a.address.slice(3)) - Number(b.address.slice(3));
    })
    .map((entry) => entry.address);
}

function selectPorts(ports) {
  const samd = [];
  const rp = [];
  for (const { port } of ports) {
    if (!/^COM[1-9]\d*$/i.test(port.address)) continue;
    const vid = Number(port.properties?.vid);
    const pid = Number(port.properties?.pid);
    const serial = port.properties?.serial ?? port.properties?.serialNumber ?? null;
    if (vid === 0x2886 && pid === 0x802f) samd.push({ address: port.address, serial });
    if (vid === 0x2e8a && [0x8042, 0x000a, 0x010a, 0x800a, 0x810a].includes(pid)) {
      rp.push({ address: port.address, serial });
    }
  }
  if (samd.length === 1 && rp.length === 1) {
    return [samd[0].address, rp[0].address];
  }
  if (samd.length === 0 && rp.length === 2) {
    return orderDualRp2040(rp);
  }
  throw new Error(
    `Could not identify exactly one port per board (found SAMD21=[${samd.map((p) => p.address).join(',')}], RP2040=[${rp.map((p) => p.address).join(',')}]). Check USB connections or specify --ports=COM11,COM7 (M1/M2 board first).`
  );
}

function detectPorts() {
  const command =
    '$p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass=\'Ports\' AND Present=True" | Select-Object @{N=\'FriendlyName\';E={$_.Name}},@{N=\'InstanceId\';E={$_.DeviceID}}; if ($p) { $p | ConvertTo-Json -Compress } else { \'[]\' }';
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  const devices = JSON.parse(raw.trim() || '[]');
  const ports = [devices].flat().flatMap((device) => {
    const address = /\bCOM[1-9]\d*\b/i.exec(device?.FriendlyName ?? '')?.[0];
    const usb = /VID_([\da-f]{4})&PID_([\da-f]{4})/i.exec(device?.InstanceId ?? '');
    const serial = String(device?.InstanceId ?? '').split('\\')[2]?.toUpperCase() ?? null;
    return address && usb ? [{ port: { address, properties: { vid: `0x${usb[1]}`, pid: `0x${usb[2]}`, serial } } }] : [];
  });
  return selectPorts(ports);
}

function slew(rate, target, limit) {
  if (rate && target && Math.sign(rate) !== Math.sign(target)) target = 0;
  return rate + Math.sign(target - rate) * Math.min(Math.abs(target - rate), limit);
}

/**
 * Advance one finite-distance motor axis by dtSec, returning updated { remainingPulses, rateHz, emittedPulses }.
 * Guarantees deceleration to 0 without overshooting or rotating indefinitely.
 */
function stepAxis(remainingPulses, rateHz, dtSec, maxRateHz, accelHzPerSec, tickSec = TICK_MS / 1000) {
  const dt = Math.max(0.005, Math.min(0.15, dtSec));
  let rem = remainingPulses;
  let emitted = 0;

  if (rateHz !== 0 && rem !== 0) {
    const rawEmit = rateHz * dt;
    if (Math.sign(rawEmit) === Math.sign(rem) && Math.abs(rawEmit) >= Math.abs(rem)) {
      emitted = rem;
      rem = 0;
    } else {
      emitted = rawEmit;
      rem -= rawEmit;
    }
  }

  const dist = Math.abs(rem);
  if (dist < 1) {
    return { remainingPulses: 0, rateHz: 0, emittedPulses: emitted };
  }

  const dir = Math.sign(rem);
  const vStop = Math.sqrt(2 * accelHzPerSec * dist);
  const vTickCap = dist / Math.max(tickSec, dt);
  const vMag = Math.min(maxRateHz, vStop, vTickCap);
  const targetHz = dir * Math.max(1, Math.round(vMag));
  const maxStep = Math.max(1, Math.round(accelHzPerSec * dt));

  let nextRate;
  if (Math.sign(rateHz) === dir && Math.abs(targetHz) < Math.abs(rateHz)) {
    // Allow immediate deceleration to vStop/vTickCap so we never overshoot remaining pulses.
    nextRate = targetHz;
  } else {
    nextRate = slew(rateHz, targetHz, maxStep);
  }

  return { remainingPulses: rem, rateHz: nextRate, emittedPulses: emitted };
}

/**
 * Parse a user reel input string into per-motor reel targets [m1, m2, m3, m4].
 * Supports either a single number (e.g. "1.5", "-0.25") applied to `selection` (0=all, 1..4=single),
 * or explicit motor assignments like "1:0.5 2:-0.5 4:1.25" or "m1:0.5 m3:-1".
 */
function parseReelInput(text, selection, maxRevs = DEFAULT_MAX_REVS) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return null;

  const clampCheck = (val, label) => {
    if (!Number.isFinite(val)) throw new Error(`Invalid reel value for ${label}.`);
    if (Math.abs(val) > maxRevs) {
      throw new Error(`${label}: ${val} exceeds safety limit (±${maxRevs} reels per move).`);
    }
    return Number(val.toFixed(4));
  };

  if (/^[+-]?\d*(?:\.\d+)?$/.test(trimmed)) {
    const val = clampCheck(Number(trimmed), selection ? `M${selection}` : 'all motors');
    const out = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      if (!selection || selection === i + 1) out[i] = val;
    }
    return out;
  }

  const out = [0, 0, 0, 0];
  const nameToIdx = {
    oikea: 0,
    takana: 1,
    edessä: 2,
    edessa: 2,
    vasemmalla: 3,
  };
  const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
  for (const tok of tokens) {
    const m = /^(m?[1-4]|oikea|takana|edessä|edessa|vasemmalla)\s*[:=]\s*([+-]?\d*(?:\.\d+)?)$/i.exec(tok);
    if (!m) {
      throw new Error(`Could not parse "${tok}". Use a number (e.g. 0.5) or pairs like "1:0.5 2:-0.25" or "oikea:0.5".`);
    }
    const key = m[1].toLowerCase();
    const idx = key in nameToIdx ? nameToIdx[key] : Number(key.replace(/^m/, '')) - 1;
    out[idx] = clampCheck(Number(m[2]), `M${idx + 1} (${MOTOR_LABELS[idx]})`);
  }
  return out;
}

/**
 * Format a board's LIVE command, applying per-motor polarity inversion at the wire boundary.
 */
function formatLiveCommand(boardIndex, rates) {
  const first = boardIndex * 2;
  const r0 = (rates[first] * MOTOR_DIR_SIGNS[first]) || 0;
  const r1 = (rates[first + 1] * MOTOR_DIR_SIGNS[first + 1]) || 0;
  return `LIVE ${r0} ${r1}`;
}

function main(opts) {
  const ports = opts.ports ?? detectPorts();
  const stepsPerRev = opts.fullSteps * opts.microsteps;
  const rateForRpm = (rpm) => Math.min(MAX_RATE, Math.max(1, Math.round((rpm * stepsPerRev) / 60)));
  const accelHzPerSec = rateForRpm(60); // 60 RPM/s smooth acceleration

  let cruiseRpm = opts.rpm;
  const queuedRevs = [0, 0, 0, 0];
  const remainingPulses = [0, 0, 0, 0];
  const totalPulses = [0, 0, 0, 0];
  const continuousTargets = [0, 0, 0, 0];
  const rates = [0, 0, 0, 0];

  const boards = ports.map((port, i) => ({
    port,
    model: 'XIAO',
    slot: i === 0 ? 'M1/M2' : 'M3/M4',
    ready: false,
    pending: null,
    lastAck: null,
    lastError: null,
    proc: null,
  }));

  const interactive = !opts.check;
  let mode = opts.continuous ? 'continuous' : 'reel';
  let selection = opts.continuous ? 0 : 1; // M1 in reel mode, ALL in continuous mode
  let closing = false;
  let moving = false;
  let entryMode = false;
  let entryBuffer = '';
  let rawInput = false;
  let timer;
  let lastTick = Date.now();
  let maxTickGap = 0;
  let lastRender = 0;
  let status = 'Waiting for both boards…';

  function send(board, command) {
    if (!board.proc?.stdin.writable) return;
    board.proc.stdin.write(`${command}\n`);
  }

  function stopAll(reason = 'Stopped all motors') {
    remainingPulses.fill(0);
    continuousTargets.fill(0);
    rates.fill(0);
    moving = false;
    for (const board of boards) {
      if (board.ready) send(board, 'STOP');
    }
    status = reason;
  }

  function startQueuedMove(revsArray) {
    if (!boards.every((b) => b.ready)) return;
    const anyNonZero = revsArray.some((r) => Math.abs(r) >= 0.001);
    if (!anyNonZero) {
      status = 'Nothing queued — add reels first (↑/↓, +/-, or E to type exact reels).';
      return render();
    }
    for (let i = 0; i < 4; i++) {
      remainingPulses[i] = Math.round(revsArray[i] * stepsPerRev);
      rates[i] = 0;
      queuedRevs[i] = 0;
    }
    moving = true;
    lastTick = Date.now();
    status = `Running finite reel move at ${cruiseRpm} RPM (Space/X to abort)…`;
    render();
  }

  function finish(code, message) {
    if (closing) return;
    closing = true;
    clearInterval(timer);
    stopAll(message);
    if (code) {
      const now = Date.now();
      const detail = boards
        .map(
          (b) =>
            `${b.port}: ${b.lastAck == null ? 'no LIVE ACK' : `last ACK ${now - b.lastAck} ms ago`}, ${
              b.pending == null ? 'no pending write' : `waiting ${now - b.pending} ms`
            }`
        )
        .join(' | ');
      try {
        fs.appendFileSync(
          FAULT_LOG,
          `${new Date(now).toISOString()} ${message} | max host tick gap ${maxTickGap} ms | ${detail}\n`
        );
      } catch {}
    }
    if (rawInput) {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }
    for (const board of boards) {
      if (board.proc?.stdin.writable) board.proc.stdin.end('__CLOSE_NOW__\n');
    }
    console.log(`\n${message}`);
    process.exitCode = code;
    setTimeout(() => boards.forEach((board) => board.proc?.kill()), 600).unref();
  }

  function fmtRevs(revs) {
    const sign = revs > 0 ? '+' : revs < 0 ? '-' : ' ';
    return `${sign}${Math.abs(revs).toFixed(2)} rev`;
  }

  function fmtRpm(hz) {
    const val = (hz * 60) / stepsPerRev;
    const sign = val > 0 ? '+' : val < 0 ? '-' : ' ';
    return `${sign}${Math.abs(val).toFixed(1).padStart(5)} RPM`;
  }

  function render() {
    if (!interactive || closing) return;
    const isCont = mode === 'continuous';
    const rows = [0, 1, 2, 3].map((i) => {
      const board = boards[Math.floor(i / 2)];
      const totRevs = totalPulses[i] / stepsPerRev;
      const marker = !selection || selection === i + 1 ? '>' : ' ';
      if (isCont) {
        return (
          `  ${marker} M${i + 1} ${MOTOR_LABELS[i].padEnd(10)} ${board.port.padEnd(5)} ${board.model.padEnd(6)}` +
          `  now ${fmtRpm(rates[i])}  target ${fmtRpm(continuousTargets[i])}` +
          `  total ${fmtRevs(totRevs)}`
        );
      }
      const remRevs = remainingPulses[i] / stepsPerRev;
      const qMm = Math.round(queuedRevs[i] * MM_PER_REV);
      return (
        `  ${marker} M${i + 1} ${MOTOR_LABELS[i].padEnd(10)} ${board.port.padEnd(5)} ${board.model.padEnd(6)}` +
        `  queue ${fmtRevs(queuedRevs[i])} (${String(qMm >= 0 ? `+${qMm}` : qMm).padStart(5)} mm)` +
        `  rem ${fmtRevs(remRevs)}` +
        `  total ${fmtRevs(totRevs)}`
      );
    });

    const lines = [
      '\x1b[2J\x1b[H',
      isCont
        ? 'CDPR Cube | 4-Motor CLI — CONTINUOUS TEST MODE (no auto-stop!)'
        : 'CDPR Cube | 4-Motor CLI — FINITE REEL MODE (auto-stop safe)',
      `Status: ${status}`,
      `Mode: ${isCont ? 'CONTINUOUS TEST' : 'FINITE REELS'} (press M to switch)  |  Selection: ${
        selection ? `M${selection} (${MOTOR_LABELS[selection - 1]})` : 'ALL (M1–M4)'
      }  |  Default speed: ${cruiseRpm} RPM`,
      isCont
        ? 'Motors (continuous speed testing — Space/X stops immediately):'
        : `Motors (positive = wind in, negative = let out; safety cap ±${opts.maxRevs} rev, ~${MM_PER_REV.toFixed(1)} mm/rev):`,
      ...rows,
      '',
    ];

    if (entryMode) {
      lines.push(`Exact reels (e.g. 0.5, -1.25, "1:0.5 2:-0.5", or "oikea:0.5") [Enter=GO, Esc=cancel]: ${entryBuffer}_`);
    } else if (isCont) {
      lines.push(
        '1–4 select motor   0 all   ↑/↓ or W/S ±5 RPM   ←/→ or A/D ±1 RPM   +/− ±15 RPM   R reverse',
        `F / Enter run ALL motors at +${cruiseRpm} RPM   [ / ] default speed ±5 RPM   Z zero totals`,
        'M switch to REEL mode   Space / X emergency STOP   Q / Ctrl+C stop & quit'
      );
    } else {
      lines.push(
        '1–4 select motor   0 all   ↑/↓ or W/S ±0.25 rev   ←/→ or A/D ±0.05 rev   +/− ±1.00 rev',
        'Enter / G run queued reels   E type exact reels & run   C clear queue   Z zero totals',
        'M switch to CONTINUOUS test mode   [ / ] speed ±5 RPM   Space / X STOP   Q / Ctrl+C quit'
      );
    }

    process.stdout.write(lines.join('\n') + '\n');
  }

  function onEvent(board, event) {
    if (closing) return;
    if (event.type === 'open') send(board, 'HELLO');
    if (event.type === 'error') finish(1, `${board.port}: ${event.message}`);
    if (event.type !== 'rx') return;
    const line = event.line;
    if (line.startsWith('READY LIVE4 ')) {
      const model = line.slice('READY LIVE4 '.length).trim();
      if (!['SAMD21', 'RP2040'].includes(model)) {
        return finish(1, `${board.port} replied unexpected firmware ID "${line}".`);
      }
      board.model = model;
      board.ready = true;
      board.lastAck = Date.now();
      if (boards.every((b) => b.ready)) {
        status = 'Both boards connected · idle (ready for reel count)';
        if (opts.check) {
          finish(0, `Verified ${boards.map((b) => `${b.slot} ${b.model} on ${b.port}`).join(' and ')}. No motion commanded.`);
        } else {
          render();
        }
      }
    } else if (line === 'LIVE OK') {
      board.lastAck = Date.now();
      board.pending = null;
    } else if (line === 'LIVE TIMEOUT' || (board.ready && line.startsWith('ERR '))) {
      finish(1, `${board.port}: ${line}. Stopped the session.`);
    }
  }

  for (const board of boards) {
    if (closing) break;
    board.proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', BRIDGE, '-Port', board.port],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    );
    board.proc.on('error', (error) => finish(1, `${board.port}: ${error.message}`));
    board.proc.on('exit', () => finish(1, `${board.port} disconnected. Stopped the session.`));
    board.proc.stdin.on('error', (error) => finish(1, `${board.port}: ${error.message}`));
    board.proc.stderr.setEncoding('utf8');
    board.proc.stderr.on('data', (text) => {
      board.lastError = text.trim();
    });
    const lines = readline.createInterface({ input: board.proc.stdout });
    lines.on('line', (line) => {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      onEvent(board, event);
    });
  }

  if (interactive) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    rawInput = true;

    process.stdin.on('keypress', (text, key) => {
      if (closing || !key) return;
      if (key.ctrl && key.name === 'c') return finish(0, 'Stopped; exiting.');

      if (entryMode) {
        if (key.name === 'escape') {
          entryMode = false;
          entryBuffer = '';
          status = 'Cancelled exact reel entry.';
          return render();
        }
        if (key.name === 'return') {
          const raw = entryBuffer;
          entryMode = false;
          entryBuffer = '';
          try {
            const parsed = parseReelInput(raw, selection, opts.maxRevs);
            if (parsed) startQueuedMove(parsed);
            else render();
          } catch (err) {
            status = err.message;
            render();
          }
          return;
        }
        if (key.name === 'backspace') {
          entryBuffer = entryBuffer.slice(0, -1);
          return render();
        }
        if (text && /^[0-9.\-+:=a-zA-ZäÄ,\s]$/.test(text)) {
          entryBuffer += text;
          return render();
        }
        return;
      }

      if (key.name === 'q' || key.name === 'escape') return finish(0, 'Stopped; exiting.');
      if (key.name === 'space' || key.name === 'x') {
        stopAll('Emergency STOP — all motors halted.');
        return render();
      }
      if (key.name === 'm') {
        mode = mode === 'reel' ? 'continuous' : 'reel';
        selection = mode === 'continuous' ? 0 : 1;
        stopAll(
          mode === 'continuous'
            ? 'Switched to CONTINUOUS TEST mode (all motors stopped; F/Enter runs all).'
            : 'Switched to FINITE REEL mode (auto-stop safe).'
        );
        return render();
      }

      if (mode === 'continuous') {
        if (text && /^[0-4]$/.test(text)) {
          selection = Number(text);
          return render();
        }
        if (key.name === 'z') {
          totalPulses.fill(0);
          status = 'Zeroed total reel counters.';
          return render();
        }
        if (text === '[') {
          cruiseRpm = Math.max(5, cruiseRpm - 5);
          status = `Default test speed set to ${cruiseRpm} RPM.`;
          return render();
        }
        if (text === ']') {
          cruiseRpm = Math.min(MAX_RPM, cruiseRpm + 5);
          status = `Default test speed set to ${cruiseRpm} RPM.`;
          return render();
        }
        if (!boards.every((b) => b.ready)) return;

        if (key.name === 'f' || key.name === 'return' || key.name === 'g') {
          const targetHz = rateForRpm(cruiseRpm);
          continuousTargets.fill(targetHz);
          selection = 0;
          moving = true;
          lastTick = Date.now();
          status = `Running ALL 4 motors continuously at +${cruiseRpm} RPM (Space/X to stop).`;
          return render();
        }

        const deltaRpm =
          { up: 5, w: 5, down: -5, s: -5, right: 1, d: 1, left: -1, a: -1 }[key.name] ??
          (['+', '='].includes(text) ? 15 : ['-', '_'].includes(text) ? -15 : 0);

        if (deltaRpm || key.name === 'r') {
          const maxContinuousRate = rateForRpm(MAX_RPM);
          for (let i = 0; i < 4; i++) {
            if (!selection || selection === i + 1) {
              continuousTargets[i] = deltaRpm
                ? Math.max(
                    -maxContinuousRate,
                    Math.min(maxContinuousRate, continuousTargets[i] + Math.sign(deltaRpm) * rateForRpm(Math.abs(deltaRpm)))
                  )
                : -continuousTargets[i];
            }
          }
          moving = continuousTargets.some((t) => t !== 0) || rates.some((r) => r !== 0);
          lastTick = Date.now();
          status = moving ? 'Running continuous test (Space/X to stop).' : 'All motor targets at 0 RPM.';
          render();
        }
        return;
      }

      if (moving) return; // Lock edits while a finite move is in progress

      if (text && /^[0-4]$/.test(text)) {
        selection = Number(text);
        return render();
      }
      if (key.name === 'c') {
        queuedRevs.fill(0);
        status = 'Cleared queued reels.';
        return render();
      }
      if (key.name === 'z') {
        totalPulses.fill(0);
        status = 'Zeroed total reel counters.';
        return render();
      }
      if (text === '[') {
        cruiseRpm = Math.max(5, cruiseRpm - 5);
        status = `Cruise speed set to ${cruiseRpm} RPM.`;
        return render();
      }
      if (text === ']') {
        cruiseRpm = Math.min(MAX_RPM, cruiseRpm + 5);
        status = `Cruise speed set to ${cruiseRpm} RPM.`;
        return render();
      }
      if (key.name === 'e') {
        entryMode = true;
        entryBuffer = '';
        return render();
      }
      if (key.name === 'return' || key.name === 'g') {
        return startQueuedMove(queuedRevs.slice());
      }

      const deltaRevs =
        { up: 0.25, w: 0.25, down: -0.25, s: -0.25, right: 0.05, d: 0.05, left: -0.05, a: -0.05 }[key.name] ??
        (['+', '='].includes(text) ? 1.0 : ['-', '_'].includes(text) ? -1.0 : 0);

      if (deltaRevs) {
        for (let i = 0; i < 4; i++) {
          if (!selection || selection === i + 1) {
            const next = Number((queuedRevs[i] + deltaRevs).toFixed(2));
            queuedRevs[i] = Math.max(-opts.maxRevs, Math.min(opts.maxRevs, next));
          }
        }
        status = 'Adjust queued reels, then press Enter/G to run.';
        render();
      }
    });
  }

  process.on('SIGINT', () => finish(0, 'Stopped; exiting.'));
  process.on('SIGTERM', () => finish(0, 'Stopped; exiting.'));

  const initialDeadline = Date.now() + 8000;
  timer = setInterval(() => {
    const now = Date.now();
    const dtMs = now - lastTick;
    maxTickGap = Math.max(maxTickGap, dtMs);
    lastTick = now;

    if (!boards.every((board) => board.ready)) {
      if (now >= initialDeadline) {
        const missing = boards.filter((b) => !b.ready).map((b) => b.lastError || `${b.model} (${b.port})`);
        finish(1, `No LIVE4 firmware reply from ${missing.join(', ')}. Close other serial monitors and verify the firmware.`);
      }
      return;
    }

    const stale = boards.find((b) => b.pending !== null && now - b.pending >= 350);
    if (stale) return finish(1, `${stale.port} stopped acknowledging commands. Stopped the session.`);
    if (!moving) return;

    const dtSec = dtMs / 1000;
    const maxRateHz = rateForRpm(cruiseRpm);

    if (mode === 'continuous') {
      const slewStep = Math.max(1, Math.round(accelHzPerSec * dtSec));
      for (let i = 0; i < 4; i++) {
        totalPulses[i] += rates[i] * dtSec;
        rates[i] = slew(rates[i], continuousTargets[i], slewStep);
      }
      const anyActive = continuousTargets.some((t) => t !== 0) || rates.some((r) => r !== 0);
      if (!anyActive) {
        stopAll('All motors stopped.');
        render();
        return;
      }
    } else {
      for (let i = 0; i < 4; i++) {
        const next = stepAxis(remainingPulses[i], rates[i], dtSec, maxRateHz, accelHzPerSec);
        remainingPulses[i] = next.remainingPulses;
        rates[i] = next.rateHz;
        totalPulses[i] += next.emittedPulses;
      }

      const anyLeft = remainingPulses.some((p) => Math.abs(p) >= 1) || rates.some((r) => r !== 0);

      if (!anyLeft) {
        stopAll('Move complete — all motors stopped.');
        render();
        return;
      }
    }

    boards.forEach((board, bIdx) => {
      if (board.pending !== null) return;
      board.pending = now;
      send(board, formatLiveCommand(bIdx, rates));
    });

    if (now - lastRender >= 100) {
      lastRender = now;
      render();
    }
  }, TICK_MS);

  render();
}

if (require.main === module) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(
        'Usage: node stepper_cli_four.js [--ports=COM11,COM7] [--full-steps=200] [--microsteps=8] [--rpm=25] [--max-revs=10] [--continuous] [--check]\n' +
          '4-motor CLI (M1/M2 board port first). Defaults to finite auto-stop reel mode; press M (or pass --continuous) for continuous bench testing.'
      );
    } else if (!opts.check && !process.stdin.isTTY) {
      throw new Error('Run in an interactive terminal or use --check.');
    } else {
      main(opts);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { MOTOR_LABELS, MOTOR_DIR_SIGNS, parseArgs, selectPorts, slew, stepAxis, parseReelInput, formatLiveCommand };
