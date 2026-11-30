'use strict';

const path = require('node:path');
const readline = require('node:readline');
const { EventEmitter } = require('node:events');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE = path.join(__dirname, '..', 'motor_control', 'serial-bridge.ps1');
const MAX_RATE = 4000;
const TICK_MS = 50;
const MOTOR_LABELS = ['oikea', 'takana', 'edessä', 'vasemmalla'];
// Motor 4 (vasemmalla) has inverted physical direction relative to M1–M3.
const MOTOR_DIR_SIGNS = [1, 1, 1, -1];

const KNOWN_BOARD1_RP2040_SERIALS = new Set(['4250304B38353817']);
const KNOWN_BOARD2_RP2040_SERIALS = new Set(['4250304B38353816']);

/**
 * Select two XIAO COM ports: either SAMD21 + RP2040, or two RP2040 boards.
 * Orders M1/M2 board first and M3/M4 board second.
 * @param {Array<{ address: string, vid: number, pid: number, serial?: string|null, name?: string }>} ports
 * @returns {[string, string]}
 */
function selectPorts(ports) {
  const samd = [];
  const rp = [];
  for (const p of ports) {
    if (!/^COM[1-9]\d*$/i.test(p.address)) continue;
    const address = p.address.toUpperCase();
    const serial = p.serial ? String(p.serial).toUpperCase() : null;
    if (p.vid === 0x2886 && p.pid === 0x802f) samd.push({ address, serial });
    if (p.vid === 0x2e8a && [0x8042, 0x000a, 0x010a, 0x800a, 0x810a].includes(p.pid)) {
      rp.push({ address, serial });
    }
  }
  if (samd.length === 1 && rp.length === 1) {
    return [samd[0].address, rp[0].address];
  }
  if (samd.length === 0 && rp.length === 2) {
    const rank = (entry) => {
      if (entry.serial && KNOWN_BOARD1_RP2040_SERIALS.has(entry.serial)) return 0;
      if (entry.serial && KNOWN_BOARD2_RP2040_SERIALS.has(entry.serial)) return 2;
      return 1;
    };
    return rp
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
  throw new Error(
    `Could not identify two compatible XIAO boards (found SAMD21=[${samd.map((p) => p.address).join(',')}], RP2040=[${rp.map((p) => p.address).join(',')}]).`
  );
}

/**
 * List available Windows COM ports with USB VID/PID/serial metadata.
 * @returns {Array<{ address: string, vid: number|null, pid: number|null, serial: string|null, name: string }>}
 */
function listSerialPorts() {
  const command =
    '$p = Get-CimInstance Win32_PnPEntity -Filter "PNPClass=\'Ports\' AND Present=True" | Select-Object @{N=\'FriendlyName\';E={$_.Name}},@{N=\'InstanceId\';E={$_.DeviceID}}; if ($p) { $p | ConvertTo-Json -Compress } else { \'[]\' }';
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000,
  });
  const devices = JSON.parse(raw.trim() || '[]');
  const out = [];
  for (const device of [devices].flat()) {
    const address = /\bCOM[1-9]\d*\b/i.exec(device?.FriendlyName ?? '')?.[0]?.toUpperCase();
    if (!address) continue;
    const usb = /VID_([\da-f]{4})&PID_([\da-f]{4})/i.exec(device?.InstanceId ?? '');
    const serial = String(device?.InstanceId ?? '').split('\\')[2]?.toUpperCase() ?? null;
    out.push({
      address,
      vid: usb ? parseInt(usb[1], 16) : null,
      pid: usb ? parseInt(usb[2], 16) : null,
      serial,
      name: device?.FriendlyName ?? address,
    });
  }
  return out;
}

/**
 * Slew current rate toward target, stepping through zero on direction reversal.
 */
function slew(rate, target, limit) {
  if (rate && target && Math.sign(rate) !== Math.sign(target)) target = 0;
  return rate + Math.sign(target - rate) * Math.min(Math.abs(target - rate), limit);
}

/**
 * Format a board's LIVE command, applying per-motor polarity inversion at the wire boundary.
 */
function formatLiveCommand(boardIndex, rates, dirSigns = MOTOR_DIR_SIGNS) {
  const first = boardIndex * 2;
  const r0 = (rates[first] * (dirSigns[first] ?? 1)) || 0;
  const r1 = (rates[first + 1] * (dirSigns[first + 1] ?? 1)) || 0;
  return `LIVE ${r0} ${r1}`;
}

/**
 * Dual-XIAO 4-motor controller using the proven serial-bridge.ps1 and LIVE4 watchdog protocol.
 * Supports both real hardware and a mock mode for offline/UI testing.
 */
class MotorController extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.fullSteps = opts.fullSteps ?? 200;
    this.microsteps = opts.microsteps ?? 8;
    this.maxRpmLimit = opts.maxRpm ?? 30;
    this.motorDirs = Array.isArray(opts.motorDirs) ? opts.motorDirs.slice(0, 4) : [...MOTOR_DIR_SIGNS];
    this.mock = Boolean(opts.mock);
    this.boards = [];
    this.targets = [0, 0, 0, 0];
    this.rates = [0, 0, 0, 0];
    this.totalPulses = [0, 0, 0, 0];
    this.connected = false;
    this.stopped = true;
    this.timer = null;
    this.connectTimer = null;
    this.connectSeq = 0;
    this.lastError = null;
  }

  get stepsPerRev() {
    return this.fullSteps * this.microsteps;
  }

  get hardwareMaxRpm() {
    return this.rateToRpm(MAX_RATE);
  }

  setMotorDirs(dirs) {
    if (!Array.isArray(dirs) || dirs.length !== 4) return this.motorDirs;
    this.motorDirs = dirs.map((d) => (Number(d) === -1 ? -1 : 1));
    this.emit('state', this.getStatus());
    return this.motorDirs;
  }

  setMaxRpm(rpm) {
    const val = Number(rpm);
    if (!Number.isFinite(val) || val < 1) return this.maxRpmLimit;
    this.maxRpmLimit = Math.min(this.hardwareMaxRpm, Math.max(1, val));
    const maxHz = this.rpmToRate(this.maxRpmLimit);
    for (let i = 0; i < 4; i++) {
      this.targets[i] = Math.max(-maxHz, Math.min(maxHz, this.targets[i]));
    }
    this.emit('state', this.getStatus());
    return this.maxRpmLimit;
  }

  rpmToRate(rpm) {
    const limit = Math.min(this.hardwareMaxRpm, Math.max(1, this.maxRpmLimit));
    const clampedRpm = Math.max(-limit, Math.min(limit, Number(rpm) || 0));
    const raw = Math.round((clampedRpm * this.stepsPerRev) / 60);
    return Math.max(-MAX_RATE, Math.min(MAX_RATE, raw));
  }

  rateToRpm(rate) {
    return Number(((rate * 60) / this.stepsPerRev).toFixed(2));
  }

  getStatus() {
    return {
      connected: this.connected,
      mock: this.mock,
      stopped: this.stopped,
      fullSteps: this.fullSteps,
      microsteps: this.microsteps,
      stepsPerRev: this.stepsPerRev,
      maxRpm: this.hardwareMaxRpm,
      maxRpmLimit: this.maxRpmLimit,
      totalPulses: this.totalPulses.map((p) => Number(p.toFixed(1))),
      lastError: this.lastError,
      boards: this.boards.map((b) => ({
        port: b.port,
        model: b.model,
        ready: b.ready,
        lastAckMs: b.lastAck ? Date.now() - b.lastAck : null,
      })),
      motors: [0, 1, 2, 3].map((i) => ({
        id: i + 1,
        label: MOTOR_LABELS[i],
        board: this.boards[Math.floor(i / 2)]?.model ?? (i < 2 ? 'Board 1' : 'Board 2'),
        rateHz: this.rates[i],
        targetHz: this.targets[i],
        rpm: this.rateToRpm(this.rates[i]),
        targetRpm: this.rateToRpm(this.targets[i]),
      })),
    };
  }

  setStepConfig(fullSteps, microsteps) {
    if (Number.isInteger(fullSteps) && fullSteps >= 1 && fullSteps <= 1000) {
      this.fullSteps = fullSteps;
    }
    if ([1, 2, 4, 8, 16, 32, 64, 128, 256].includes(microsteps)) {
      this.microsteps = microsteps;
    }
    this.emit('state', this.getStatus());
  }

  async connect(portsOverride = null, useMock = false) {
    const seq = ++this.connectSeq;
    await this.disconnect();
    if (seq !== this.connectSeq) return this.getStatus();
    this.mock = Boolean(useMock);
    this.lastError = null;
    this.targets.fill(0);
    this.rates.fill(0);
    this.stopped = true;

    if (this.mock) {
      this.boards = [
        { port: 'MOCK-COM1', model: 'SAMD21', ready: true, pending: null, lastAck: Date.now() },
        { port: 'MOCK-COM2', model: 'RP2040', ready: true, pending: null, lastAck: Date.now() },
      ];
      this.connected = true;
      this.#startLoop();
      this.emit('log', { level: 'sys', message: 'Connected in SIMULATED (mock) 4-motor mode.' });
      this.emit('state', this.getStatus());
      return this.getStatus();
    }

    let ports = portsOverride;
    if (!ports) {
      ports = selectPorts(listSerialPorts());
    }
    if (!Array.isArray(ports) || ports.length !== 2 || ports[0] === ports[1]) {
      throw new Error('Provide two distinct COM ports: [Board 1 (M1/M2), Board 2 (M3/M4)].');
    }

    const boards = ports.map((port, i) => ({
      port: port.toUpperCase(),
      model: 'XIAO',
      slot: i === 0 ? 'M1/M2' : 'M3/M4',
      ready: false,
      opened: false,
      pending: null,
      lastAck: null,
      proc: null,
      lastError: null,
    }));
    this.boards = boards;

    await new Promise((resolve, reject) => {
      let settled = false;
      const cleanupTimers = () => {
        if (this.connectTimer) {
          clearTimeout(this.connectTimer);
          this.connectTimer = null;
        }
        clearInterval(helloRetry);
      };
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanupTimers();
        if (seq === this.connectSeq) {
          this.lastError = err.message;
          this.disconnect().finally(() => reject(err));
        } else {
          reject(err);
        }
      };

      const helloRetry = setInterval(() => {
        if (settled || seq !== this.connectSeq) return cleanupTimers();
        for (const b of boards) {
          if (b.opened && !b.ready) this.#send(b, 'HELLO');
        }
      }, 600);

      this.connectTimer = setTimeout(() => {
        if (settled || seq !== this.connectSeq) return;
        const missing = boards.filter((b) => !b.ready).map((b) => `${b.model} (${b.port})`);
        fail(new Error(`Timed out waiting for LIVE4 reply from ${missing.join(', ') || 'boards'}`));
      }, 15000);

      for (const board of boards) {
        const proc = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', BRIDGE, '-Port', board.port],
          { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
        );
        board.proc = proc;

        proc.on('error', (err) => {
          if (seq !== this.connectSeq) return;
          if (!settled) return fail(new Error(`${board.port}: ${err.message}`));
          this.#handleFault(`${board.port}: ${err.message}`);
        });

        proc.on('exit', () => {
          if (seq !== this.connectSeq) return;
          if (this.connected) {
            this.#handleFault(`${board.port} disconnected unexpectedly.`);
          } else if (!settled) {
            fail(new Error(`${board.port} bridge exited before READY (${board.lastError || 'port busy or closed'}).`));
          }
        });

        proc.stderr.setEncoding('utf8');
        proc.stderr.on('data', (text) => {
          board.lastError = text.trim();
        });

        const rl = readline.createInterface({ input: proc.stdout });
        rl.on('line', (line) => {
          if (seq !== this.connectSeq) return;
          let ev;
          try {
            ev = JSON.parse(line);
          } catch {
            return;
          }
          if (ev.type === 'open') {
            board.opened = true;
            this.#send(board, 'HELLO');
          } else if (ev.type === 'error') {
            if (!settled) return fail(new Error(`${board.port}: ${ev.message}`));
            this.#handleFault(`${board.port}: ${ev.message}`);
          } else if (ev.type === 'rx') {
            const msg = ev.line;
            if (msg.startsWith('READY LIVE4 ')) {
              const model = msg.slice('READY LIVE4 '.length).trim();
              if (!['SAMD21', 'RP2040'].includes(model)) {
                return fail(new Error(`${board.port} replied unexpected firmware ID "${msg}".`));
              }
              board.model = model;
              board.ready = true;
              board.active = false;
              board.lastAck = Date.now();
              this.#send(board, 'STOP');
              this.emit('log', { level: 'rx', message: `${board.port}: ${msg}` });
              if (boards.every((b) => b.ready) && !settled) {
                settled = true;
                cleanupTimers();
                this.connected = true;
                this.#startLoop();
                this.emit('state', this.getStatus());
                resolve(this.getStatus());
              }
            } else if (msg === 'LIVE OK') {
              board.lastAck = Date.now();
              board.pending = null;
            } else if (msg === 'LIVE TIMEOUT' || (board.ready && msg.startsWith('ERR '))) {
              this.#handleFault(`${board.port}: ${msg}`);
            }
          }
        });
      }
    });

    return this.getStatus();
  }

  setTargetRpm(motorIndex, rpm) {
    if (!this.connected) throw new Error('Motors are not connected.');
    if (motorIndex < 0 || motorIndex > 3) throw new Error('Invalid motor index (0..3).');
    const rate = this.rpmToRate(Number(rpm) || 0);
    this.targets[motorIndex] = rate;
    if (rate === 0) this.rates[motorIndex] = 0;
    if (this.targets.every((t) => t === 0)) {
      this.stopAll();
      return;
    }
    this.stopped = false;
    this.emit('state', this.getStatus());
  }

  setAllTargetsRpm(rpmArray) {
    if (!this.connected) throw new Error('Motors are not connected.');
    for (let i = 0; i < 4; i++) {
      const rate = this.rpmToRate(Number(rpmArray[i]) || 0);
      this.targets[i] = rate;
      if (rate === 0) this.rates[i] = 0;
    }
    if (this.targets.every((t) => t === 0)) {
      this.stopAll();
      return;
    }
    this.stopped = false;
    this.emit('state', this.getStatus());
  }

  resetOdometry() {
    this.totalPulses.fill(0);
    this.emit('state', this.getStatus());
  }

  stopAll() {
    this.targets.fill(0);
    this.rates.fill(0);
    this.stopped = true;
    for (const board of this.boards) {
      board.pending = null;
      board.active = false;
      if (board.ready && !this.mock) this.#send(board, 'STOP');
    }
    this.emit('log', { level: 'tx', message: 'STOP ALL motors (drivers released)' });
    this.emit('state', this.getStatus());
  }

  async disconnect() {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const hadBoards = this.boards.length > 0;
    this.stopAll();
    this.connected = false;
    for (const board of this.boards) {
      if (board.proc?.stdin?.writable) {
        try {
          board.proc.stdin.end('__CLOSE__\n');
        } catch {}
      }
    }
    if (hadBoards && !this.mock) {
      await new Promise((r) => setTimeout(r, 250));
      for (const board of this.boards) {
        try {
          board.proc?.kill();
        } catch {}
      }
    }
    this.boards = [];
    this.emit('state', this.getStatus());
  }

  #send(board, command) {
    if (board.proc?.stdin?.writable) {
      board.proc.stdin.write(`${command}\n`);
    }
  }

  #handleFault(message) {
    this.lastError = message;
    this.emit('log', { level: 'err', message });
    this.disconnect().catch(() => {});
  }

  #startLoop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (!this.connected) return;
      const now = Date.now();
      const slewLimit = Math.max(1, Math.round((this.rpmToRate(60) * TICK_MS) / 1000));

      if (!this.mock) {
        const stale = this.boards.find((b) => b.pending !== null && now - b.pending >= 350);
        if (stale) {
          this.#handleFault(`${stale.port} stopped acknowledging LIVE commands.`);
          return;
        }
      }

      if (this.stopped) return;

      let allZero = true;
      const dtSec = TICK_MS / 1000;
      this.boards.forEach((board, i) => {
        if (!this.mock && board.pending !== null) return;
        const first = i * 2;
        this.rates[first] = this.targets[first] === 0 ? 0 : slew(this.rates[first], this.targets[first], slewLimit);
        this.rates[first + 1] =
          this.targets[first + 1] === 0 ? 0 : slew(this.rates[first + 1], this.targets[first + 1], slewLimit);
        this.totalPulses[first] += this.rates[first] * dtSec;
        this.totalPulses[first + 1] += this.rates[first + 1] * dtSec;
        const boardMoving = this.rates[first] !== 0 || this.rates[first + 1] !== 0;
        if (boardMoving) allZero = false;

        if (!boardMoving) {
          if (board.active) {
            board.active = false;
            board.pending = null;
            if (!this.mock) this.#send(board, 'STOP');
          }
          return;
        }

        board.active = true;
        if (this.mock) {
          board.lastAck = now;
        } else {
          board.pending = now;
          this.#send(board, formatLiveCommand(i, this.rates, this.motorDirs));
        }
      });

      if (allZero && this.targets.every((t) => t === 0)) {
        this.stopped = true;
      }
      this.emit('state', this.getStatus());
    }, TICK_MS);
  }
}

module.exports = {
  MAX_RATE,
  TICK_MS,
  MOTOR_LABELS,
  MOTOR_DIR_SIGNS,
  selectPorts,
  listSerialPorts,
  slew,
  formatLiveCommand,
  MotorController,
};
