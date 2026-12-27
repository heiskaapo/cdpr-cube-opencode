'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const {
  detectXiaoDevices,
  explicitDevices,
  resolveBoardNum,
  motorIdsForBoard,
  motorIdFor,
  expectedBoardNums,
  missingBoardNums,
  missingBoardsMessage,
} = require('../xiao_boards');

const BRIDGE_SCRIPT = path.resolve(__dirname, '..', 'serial-bridge.ps1');
const BOARDS_CONFIG = path.resolve(__dirname, '..', 'boards.json');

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

function detectUsbErrors() {
  try {
    const ps =
      "$d = Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -like '*VID_0000*' -or ($_.InstanceId -like '*VID_2E8A*' -and $_.Status -ne 'OK') } | " +
      "Select-Object Status,FriendlyName,InstanceId; if ($d) { $d | ConvertTo-Json -Compress } else { '[]' }";
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
    });
    const parsed = JSON.parse(raw.trim() || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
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

  connect(timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.closeNow();
        reject(new Error(`Timed out opening ${this.port}`));
      }, timeoutMs);

      let wasOpen = false;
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
            wasOpen = true;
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
            this.open = false;
            this.closed = true;
            this.cancelWaiters(err.message);
            if (!wasOpen) reject(err);
            else if (this.onError) this.onError(err);
          } else if (evt.type === 'closed') {
            this.closed = true;
            this.open = false;
          }
        }
      });
    });
  }

  send(cmd) {
    if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(`${cmd}\n`);
  }

  command(cmd, pred, timeoutMs = 4000) {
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

  waitFor(pred, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for response`));
      }, timeoutMs);
      this.waiters.push(entry);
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
      const t = setTimeout(() => { try { this.proc.kill(); } catch {} r(); }, 500);
      this.proc.once('exit', () => { clearTimeout(t); r(); });
    });
    this.open = false;
    this.closed = true;
  }

  closeNow() {
    if (!this.proc) return;
    this.cancelWaiters('closing');
    try { this.send('__CLOSE_NOW__'); } catch {}
    try { this.proc.kill(); } catch {}
    this.open = false;
    this.closed = true;
  }
}

function parsePinTest(line) {
  const out = {};
  if (!line || !line.startsWith('PINTEST')) return out;
  for (const tok of line.split(/\s+/).slice(1)) {
    const eq = tok.indexOf('=');
    if (eq > 0) out[tok.slice(0, eq)] = tok.slice(eq + 1);
  }
  return out;
}

function parseTmcDebug(line) {
  // Format: TMC_DEBUG a0(12)=050006... a1(4)=050106... a2(4)=... a3(4)=...
  const addrs = {};
  if (!line || !line.startsWith('TMC_DEBUG')) return { raw: line || '', addrs, diagnosis: null };
  const re = /a([0-3])\((\d+)\)=([0-9A-Fa-f]*)/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    const a = Number(m[1]);
    const count = Number(m[2]);
    const hex = m[3].toUpperCase();
    const hasEcho = count >= 4 && hex.startsWith(`050${a}06`);
    const hasReply = count >= 12 && hex.includes('05FF06');
    addrs[a] = { addr: a, bytes: count, hex, hasEcho, hasReply };
  }

  const a0 = addrs[0] || { bytes: 0, hasEcho: false, hasReply: false };
  const a1 = addrs[1] || { bytes: 0, hasEcho: false, hasReply: false };
  const a2 = addrs[2] || { bytes: 0, hasEcho: false, hasReply: false };
  const a3 = addrs[3] || { bytes: 0, hasEcho: false, hasReply: false };

  let diagnosis;
  if (a0.hasReply && a1.hasReply) {
    diagnosis = { code: 'BOTH_OK', summary: 'UART OK on both Addr 0 (ch1) and Addr 1 (ch2)' };
  } else if (!a0.hasEcho && !a1.hasEcho && !a2.hasEcho && !a3.hasEcho) {
    diagnosis = {
      code: 'NO_BUS_ECHO',
      summary: 'No TX→RX echo on D10 (0 bytes): check D6, R3 (1kΩ), D10 solder joints or UART bus short to GND/VCC',
    };
  } else if (a0.hasReply !== a1.hasReply) {
    const okCh = a0.hasReply ? 'ch1 (Addr 0)' : 'ch2 (Addr 1)';
    const badCh = a0.hasReply ? 'ch2 (Addr 1)' : 'ch1 (Addr 0)';
    const wrongAddrs = [2, 3].filter((x) => addrs[x]?.hasReply);
    if (wrongAddrs.length) {
      diagnosis = {
        code: 'WRONG_ADDR',
        summary: `${okCh} OK, ${badCh} silent — unexpected reply on Addr ${wrongAddrs.join(',')} (check MS1/MS2 jumper)`,
      };
    } else {
      diagnosis = {
        code: 'ONE_CHANNEL_DEAD',
        summary: `${okCh} OK, ${badCh} silent (echo OK): check ${badCh} PDN_UART pin/trace, MS1 jumper, or driver module`,
      };
    }
  } else {
    const wrongAddrs = [2, 3].filter((x) => addrs[x]?.hasReply);
    if (wrongAddrs.length) {
      diagnosis = {
        code: 'WRONG_ADDR',
        summary: `No reply on Addr 0/1, but driver answered on Addr ${wrongAddrs.join(',')} — check MS1/MS2 address straps`,
      };
    } else {
      diagnosis = {
        code: 'ECHO_NO_REPLY',
        summary: 'D6→D10 bus echo OK, but neither driver replied: check PDN_UART bridge/resistor, driver VIO, or TMC2209 vs TMC2208',
      };
    }
  }

  return { raw: line, addrs, diagnosis };
}

function classifyCoilSamples(samples) {
  if (!samples || !samples.length) {
    return { status: 'UNKNOWN', label: 'No telemetry', detail: 'Could not read DRV_STATUS' };
  }
  const anyS2ga = samples.some((s) => s.s2ga);
  const anyS2gb = samples.some((s) => s.s2gb);
  const anyOt = samples.some((s) => s.ot);
  const anyOtpw = samples.some((s) => s.otpw);
  const anyOla = samples.some((s) => s.ola);
  const anyOlb = samples.some((s) => s.olb);
  const maxCs = Math.max(...samples.map((s) => Number(s.cs_actual || 0)));
  const anyEnabled = samples.some((s) => Number(s.enn) === 0);

  if (anyS2ga || anyS2gb) {
    const coils = [anyS2ga ? 'A' : '', anyS2gb ? 'B' : ''].filter(Boolean).join('+');
    return {
      status: 'FAULT',
      label: `SHORT TO GND (${coils})`,
      detail: `DRV_STATUS reported short-to-GND on coil ${coils}. Cut VMOT and inspect motor connector/traces.`,
    };
  }
  if (anyOt) {
    return { status: 'FAULT', label: 'OVER-TEMP SHUTDOWN', detail: 'TMC2209 thermal shutdown active (OT=1).' };
  }
  if (!anyEnabled) {
    return { status: 'WARN', label: 'EN NOT ACTIVE', detail: 'Driver EN pin stayed HIGH (disabled); check EN trace.' };
  }
  if (anyOla && anyOlb) {
    return {
      status: 'OPEN',
      label: 'NO MOTOR / VMOT OFF',
      detail: `Open-load on BOTH coils (OLA=1, OLB=1, CS=${maxCs}). Motor unplugged or 12V/24V VMOT power is off.`,
    };
  }
  if (anyOla || anyOlb) {
    const coil = anyOla ? 'A (1A/1B)' : 'B (2A/2B)';
    return {
      status: 'OPEN',
      label: `COIL ${anyOla ? 'A' : 'B'} OPEN`,
      detail: `Open-load detected on Coil ${coil}. Check motor cable crimps/connector or one broken winding.`,
    };
  }
  if (maxCs === 0) {
    return {
      status: 'WARN',
      label: 'ZERO CURRENT (CS=0)',
      detail: 'No OLA/OLB flag, but CS_ACTUAL stayed 0. Check IRUN/IHOLD or VMOT supply.',
    };
  }
  return {
    status: 'OK',
    label: anyOtpw ? 'CONNECTED (WARM)' : 'MOTOR CONNECTED',
    detail: `Both coils closed (OLA=0, OLB=0, S2G=0, CS_ACTUAL=${maxCs}/31).`,
  };
}

class DiagnosticManager {
  constructor(opts = {}) {
    this.explicitPorts = opts.ports && opts.ports !== 'auto' ? opts.ports : null;
    this.onEvent = opts.onEvent || (() => {});
    this.boardConfig = loadBoardConfig();
    this.clients = new Map(); // boardNum -> XiaoClient
    this.busy = false;
    this.activeTension = null;
    this.state = {
      scannedAt: null,
      scanning: false,
      busy: false,
      missingMessage: null,
      usbErrors: [],
      boards: [],
    };
  }

  emit(type, payload) {
    this.onEvent(type, payload);
  }

  buildEmptyBoardSlots() {
    const expected = expectedBoardNums(this.boardConfig.boards);
    return expected.map((boardNum) => {
      const cfg = this.boardConfig.boards.find((b) => Number(b.board) === boardNum) || null;
      const motorIds = motorIdsForBoard(boardNum);
      const motors = [1, 2].map((ch) => {
        const gid = motorIdFor(boardNum, ch);
        const mCfg = Array.isArray(cfg?.motors) ? cfg.motors.find((m) => Number(m.ch) === ch) : null;
        const expectedUart = !(mCfg && mCfg.fixedMres && mCfg.sgThresh === null);
        return {
          id: gid,
          board: boardNum,
          ch,
          corner: mCfg?.corner || `M${gid}`,
          reelDir: mCfg?.reelDir === -1 ? -1 : 1,
          fixedMres: mCfg?.fixedMres || null,
          sgThresh: mCfg?.sgThresh ?? null,
          expectedUart,
          uartOnline: false,
          tmc: null,
          coilTest: null,
          tensionTest: null,
        };
      });
      return {
        board: boardNum,
        expectedSerial: cfg?.serial || null,
        expectedPort: cfg?.fallbackPort || null,
        port: null,
        serial: null,
        present: false,
        connected: false,
        firmware: null,
        openError: null,
        pintest: null,
        pintestFaults: [],
        tmcDebug: null,
        uartStatus: 'ABSENT', // ABSENT | OK | FAULT | EXPECTED_STEP_DIR | ERROR
        uartSummary: 'Not detected on USB',
        motors,
      };
    });
  }

  async closeAllClients() {
    const list = Array.from(this.clients.values());
    this.clients.clear();
    for (const c of list) {
      try { await c.close(); } catch {}
    }
    if (list.length) await sleep(120);
  }

  attachSgHandler(client, boardNum) {
    client.onLine = (line) => {
      if (line.startsWith('SG ')) {
        const parts = line.split(/\s+/);
        const chNum = Number(parts[1]);
        const sgVal = Number(parts[2]);
        const thresh = Number(parts[3] || 0);
        if ((chNum === 1 || chNum === 2) && Number.isFinite(sgVal)) {
          if (this.activeTension && this.activeTension.board === boardNum && this.activeTension.ch === chNum) {
            this.activeTension.samples.push({ t: Date.now() - this.activeTension.startMs, sg: sgVal, thresh });
          }
          this.emit('sg', {
            board: boardNum,
            ch: chNum,
            motorId: motorIdFor(boardNum, chNum),
            sg: sgVal,
            thresh,
            ts: Date.now(),
          });
        }
      }
    };
  }

  // Open a single board's serial port on demand and close it immediately when done.
  // Keeping at most 1 port open at a time avoids the 2-port simultaneous limit on
  // Single-TT USB hubs (e.g. Genesys GL3510 / Fuj:tech slim 4-port hub) and leaves
  // COM ports free for other motor_cli apps when board_diag is idle.
  async withBoardClient(board, fn) {
    await this.closeAllClients();
    const client = new XiaoClient(board.port);
    this.attachSgHandler(client, board.board);
    try {
      await client.connect(10000);
      await sleep(160);
      this.clients.set(board.board, client);
      return await fn(client);
    } finally {
      if (this.clients.get(board.board) === client) {
        this.clients.delete(board.board);
      }
      try { await client.close(); } catch {}
      await sleep(120);
    }
  }

  async stopAll() {
    this.activeTension = null;
    for (const c of this.clients.values()) {
      try {
        c.cancelWaiters('stopped');
        c.send('STOP');
      } catch {}
    }
    this.busy = false;
    this.state.busy = false;
    this.emit('log', { level: 'warn', msg: 'STOP sent to all connected boards.' });
    this.emit('state', this.state);
  }

  // Soft-unplug & reboot all reachable XIAO boards (drops D+ for 350 ms in firmware),
  // then wait for Windows re-enumeration and run a fresh scanAll().
  async softResetAll() {
    if (this.busy || this.state.scanning) throw new Error('Another operation is already running');
    this.busy = true;
    this.state.busy = true;
    this.emit('state', this.state);
    this.emit('log', { level: 'info', msg: 'Sending USB soft-reset (REBOOT) to all reachable XIAO boards...' });

    let resetCount = 0;
    try {
      await this.closeAllClients();
      this.boardConfig = loadBoardConfig();
      const devices = this.explicitPorts
        ? explicitDevices(this.explicitPorts.split(',').map((s) => s.trim()).filter(Boolean), this.boardConfig.boards)
        : detectXiaoDevices(this.boardConfig.boards);

      for (const dev of devices) {
        const client = new XiaoClient(dev.port);
        try {
          await client.connect(5000);
          await sleep(80);
          try {
            await client.command('REBOOT', (l) => l === 'REBOOTING', 1200);
          } catch {}
          resetCount++;
          this.emit('log', { level: 'info', msg: `Soft-reset sent to ${dev.port} (350 ms USB detach + reboot).` });
        } catch (err) {
          this.emit('log', { level: 'warn', msg: `Could not soft-reset ${dev.port}: ${err.message}` });
        } finally {
          try { await client.close(); } catch {}
          // Stagger re-enumeration so Single-TT hubs do not enumerate all 4 boards at once
          await sleep(1500);
        }
      }

      this.emit('log', { level: 'info', msg: `Waiting 3 s for ${resetCount} board(s) to settle on USB...` });
      await sleep(3000);
    } finally {
      this.busy = false;
      this.state.busy = false;
    }
    return this.scanAll();
  }

  async scanAll() {
    if (this.state.scanning) return this.state;
    this.state.scanning = true;
    this.busy = true;
    this.state.busy = true;
    this.emit('state', this.state);

    try {
      await this.closeAllClients();
      this.boardConfig = loadBoardConfig();

      const usbErrors = detectUsbErrors();
      const devices = this.explicitPorts
        ? explicitDevices(this.explicitPorts.split(',').map((s) => s.trim()).filter(Boolean), this.boardConfig.boards)
        : detectXiaoDevices(this.boardConfig.boards);

      const slots = this.buildEmptyBoardSlots();
      const slotMap = new Map(slots.map((s) => [s.board, s]));

      // Match detected USB devices to fixed board identity (never detection order!)
      const mappedDevices = devices.map((d, idx) => {
        const boardNum = resolveBoardNum(d, idx, devices);
        return { ...d, boardNum };
      });

      // Open hub-path serials first (same stability order as rig.js)
      mappedDevices.sort((a, b) => Number(/&/.test(b.serial)) - Number(/&/.test(a.serial)));

      for (const dev of mappedDevices) {
        let slot = slotMap.get(dev.boardNum);
        if (!slot) {
          slot = {
            board: dev.boardNum,
            expectedSerial: null,
            expectedPort: null,
            port: dev.port,
            serial: dev.serial,
            present: true,
            connected: false,
            firmware: null,
            openError: null,
            pintest: null,
            pintestFaults: [],
            tmcDebug: null,
            uartStatus: 'ERROR',
            uartSummary: 'Unconfigured extra board',
            motors: [1, 2].map((ch) => ({
              id: motorIdFor(dev.boardNum, ch),
              board: dev.boardNum,
              ch,
              corner: `M${motorIdFor(dev.boardNum, ch)}`,
              reelDir: 1,
              fixedMres: null,
              sgThresh: 80,
              expectedUart: true,
              uartOnline: false,
              tmc: null,
              coilTest: null,
              tensionTest: null,
            })),
          };
          slots.push(slot);
          slotMap.set(dev.boardNum, slot);
        }
        slot.present = true;
        slot.port = dev.port;
        slot.serial = dev.serial;

        const client = new XiaoClient(dev.port);
        this.attachSgHandler(client, slot.board);

        try {
          await client.connect(10000);
          await sleep(180);
          slot.connected = true;
          this.clients.set(slot.board, client);

          slot.firmware = await client.command('HELLO', (l) => l.startsWith('READY '), 4000);
          await client.command('STOP', (l) => l === 'IDLE', 2500);

          try {
            const ptLine = await client.command('PINTEST', (l) => l.startsWith('PINTEST '), 2500);
            slot.pintest = parsePinTest(ptLine);
            slot.pintestFaults = Object.entries(slot.pintest)
              .filter(([, v]) => v === 'SHORT_GND' || v === 'SHORT_VCC' || v === 'FAULT')
              .map(([k, v]) => `${k}=${v}`);
          } catch (e) {
            slot.pintestFaults = [`PINTEST failed: ${e.message}`];
          }

          let scanList = [];
          try {
            const scanLine = await client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 7000);
            scanList = JSON.parse(scanLine.slice(9));
          } catch (e) {
            slot.openError = `TMC_REINIT failed: ${e.message}`;
          }

          for (const d of scanList) {
            const m = slot.motors.find((x) => x.ch === d.motor);
            if (m) {
              m.uartOnline = Boolean(d.connected);
              m.tmc = d;
            }
          }

          try {
            const dbgLine = await client.command('TMC_DEBUG', (l) => l.startsWith('TMC_DEBUG'), 3500);
            slot.tmcDebug = parseTmcDebug(dbgLine);
          } catch (e) {
            slot.tmcDebug = { raw: '', addrs: {}, diagnosis: { code: 'TIMEOUT', summary: `TMC_DEBUG failed: ${e.message}` } };
          }

          const anyExpectedUart = slot.motors.some((m) => m.expectedUart);
          const onlineCount = slot.motors.filter((m) => m.uartOnline).length;
          if (onlineCount === 2) {
            slot.uartStatus = 'OK';
            slot.uartSummary = 'Both TMC2209 drivers online via UART (v0x21)';
          } else if (onlineCount === 0 && !anyExpectedUart) {
            slot.uartStatus = 'EXPECTED_STEP_DIR';
            slot.uartSummary = 'STEP/DIR-only board (expected per boards.json) — ' + (slot.tmcDebug?.diagnosis?.summary || 'no UART');
          } else if (onlineCount === 1) {
            slot.uartStatus = 'FAULT';
            slot.uartSummary = slot.tmcDebug?.diagnosis?.summary || 'Only 1 of 2 drivers responding on UART';
          } else {
            slot.uartStatus = 'FAULT';
            slot.uartSummary = slot.tmcDebug?.diagnosis?.summary || 'Neither TMC2209 responded on UART';
          }
        } catch (err) {
          slot.connected = false;
          slot.openError = err.message;
          slot.uartStatus = 'ERROR';
          slot.uartSummary = `Serial open/probe failed: ${err.message}`;
        } finally {
          if (this.clients.get(slot.board) === client) {
            this.clients.delete(slot.board);
          }
          try { await client.close(); } catch {}
          await sleep(120);
        }
      }

      slots.sort((a, b) => a.board - b.board);
      this.state = {
        scannedAt: new Date().toISOString(),
        scanning: false,
        busy: false,
        missingMessage: missingBoardsMessage(devices, this.boardConfig.boards),
        missingBoards: missingBoardNums(devices, this.boardConfig.boards),
        usbErrors,
        boards: slots,
      };
      this.busy = false;
      this.emit('log', {
        level: 'info',
        msg: `Scan complete: ${mappedDevices.length}/${slots.length} board(s) on USB.`,
      });
      this.emit('state', this.state);
      return this.state;
    } catch (err) {
      this.state.scanning = false;
      this.busy = false;
      this.state.busy = false;
      this.emit('log', { level: 'error', msg: `Scan error: ${err.message}` });
      this.emit('state', this.state);
      throw err;
    }
  }

  getMotor(boardNum, ch) {
    const b = this.state.boards.find((x) => x.board === Number(boardNum));
    if (!b) throw new Error(`Board ${boardNum} not found`);
    const m = b.motors.find((x) => x.ch === Number(ch));
    if (!m) throw new Error(`Motor ch${ch} not found on Board ${boardNum}`);
    return { board: b, motor: m, client: this.clients.get(b.board) };
  }

  // Safe zero-net-motion coil presence check:
  // Energizes EN LOW at 0 deg electrical, reads DRV_STATUS (OLA/OLB/S2GA/S2GB/CS_ACTUAL),
  // nudges +4 microsteps (45 deg electrical -> both coils at ~70.7% current), reads DRV_STATUS again,
  // then steps -4 microsteps back and releases EN.
  async testMotorCoil(boardNum, ch) {
    if (this.busy) throw new Error('Another test is already running');
    const { board, motor } = this.getMotor(boardNum, ch);
    if (!board.connected || !board.port) {
      const res = { status: 'UNAVAILABLE', label: 'BOARD OFFLINE', detail: 'Board is not connected on USB.' };
      motor.coilTest = res;
      this.emit('state', this.state);
      return res;
    }
    if (!motor.uartOnline) {
      const res = {
        status: 'NO_UART',
        label: 'CANNOT SENSE (NO UART)',
        detail: 'TMC2209 UART is offline on this channel, so OLA/OLB coil flags cannot be read.',
      };
      motor.coilTest = res;
      this.emit('state', this.state);
      return res;
    }

    this.busy = true;
    this.state.busy = true;
    this.emit('state', this.state);
    this.emit('log', { level: 'info', msg: `Testing coils on M${motor.id} (Board ${board.board} ch${ch})...` });

    const samples = [];
    try {
      await this.withBoardClient(board, async (client) => {
        const readOnce = async () => {
          const line = await client.command(`TMC_READ ${ch}`, (l) => l.startsWith('TMC_READ '), 2500);
          const data = JSON.parse(line.slice(9));
          samples.push(data);
          motor.tmc = data;
          return data;
        };

        await client.command('STOP', (l) => l === 'IDLE', 2000);
        await client.command(`TMC_MODE ${ch} stealth`, (l) => l.startsWith('TMC_OK '), 2500);
        await client.command(`TMC_CURRENT ${ch} 12 12 20`, (l) => l.startsWith('TMC_OK '), 2500);
        await client.command(`TMC_HOLD ${ch} on`, (l) => l.startsWith('TMC_OK '), 2500);
        await sleep(180);
        await readOnce();

        // Nudge +4 microsteps (at 1/8 = 45 deg electrical = 0.9 deg shaft) so BOTH A & B coils carry ~70.7% current
        await client.command(`MOVE ${ch} 4 120`, (l) => l === 'RUN' || l.startsWith('ERR '), 2000);
        await client.waitFor((l) => l === 'IDLE', 2500).catch(() => {});
        await sleep(180);
        await readOnce();

        // Nudge +4 more microsteps (90 deg electrical) to guarantee full current in the other phase
        await client.command(`MOVE ${ch} 4 120`, (l) => l === 'RUN' || l.startsWith('ERR '), 2000);
        await client.waitFor((l) => l === 'IDLE', 2500).catch(() => {});
        await sleep(180);
        await readOnce();

        // Return -8 microsteps back to exact starting position
        await client.command(`MOVE ${ch} -8 120`, (l) => l === 'RUN' || l.startsWith('ERR '), 2000);
        await client.waitFor((l) => l === 'IDLE', 2500).catch(() => {});
        await client.command('STOP', (l) => l === 'IDLE', 2000);
      });

      const verdict = classifyCoilSamples(samples);
      motor.coilTest = { ...verdict, samples, testedAt: new Date().toISOString() };
      this.emit('log', { level: verdict.status === 'OK' ? 'ok' : 'warn', msg: `M${motor.id} coils: ${verdict.label} — ${verdict.detail}` });
      return motor.coilTest;
    } catch (err) {
      motor.coilTest = { status: 'ERROR', label: 'TEST ERROR', detail: err.message, testedAt: new Date().toISOString() };
      this.emit('log', { level: 'error', msg: `M${motor.id} coil test error: ${err.message}` });
      return motor.coilTest;
    } finally {
      this.busy = false;
      this.state.busy = false;
      this.emit('state', this.state);
    }
  }

  async testAllCoils() {
    const results = [];
    for (const b of this.state.boards) {
      if (!b.connected) continue;
      for (const m of b.motors) {
        if (!m.uartOnline) {
          m.coilTest = {
            status: 'NO_UART',
            label: 'CANNOT SENSE (NO UART)',
            detail: 'TMC2209 UART is offline on this channel.',
          };
          continue;
        }
        results.push({ motorId: m.id, ...(await this.testMotorCoil(b.board, m.ch)) });
      }
    }
    this.emit('state', this.state);
    return results;
  }

  // Live StallGuard4 tension sensing test via firmware TMC_TENSION
  async testTension(boardNum, ch, opts = {}) {
    if (this.busy) throw new Error('Another test is already running');
    const { board, motor } = this.getMotor(boardNum, ch);
    if (!board.connected || !board.port) {
      throw new Error(`Board ${boardNum} is not connected on USB.`);
    }
    if (!motor.uartOnline) {
      const res = {
        status: 'NO_UART',
        label: 'CANNOT TEST (NO UART)',
        detail: 'StallGuard4 requires TMC2209 UART; UART is offline on this channel.',
      };
      motor.tensionTest = res;
      this.emit('state', this.state);
      return res;
    }

    const rate = Math.max(200, Math.min(2400, Number(opts.rate) || 700));
    const dir = Number(opts.dir) === -1 ? -1 : 1; // +1 = reel IN (tension), -1 = let OUT (loosen)
    const reelDir = motor.reelDir === -1 ? -1 : 1;
    const signedRate = rate * dir * reelDir;
    const thresh = Math.max(0, Math.min(510, Number(opts.thresh ?? 0)));
    const maxMs = Math.max(1000, Math.min(15000, Number(opts.maxMs) || 5000));
    const irun = Math.max(6, Math.min(24, Number(opts.irun) || 12));

    this.busy = true;
    this.state.busy = true;
    this.activeTension = {
      board: board.board,
      ch: Number(ch),
      motorId: motor.id,
      startMs: Date.now(),
      samples: [],
    };
    this.emit('state', this.state);
    this.emit('log', {
      level: 'info',
      msg: `Starting StallGuard4 tension test on M${motor.id} (${dir > 0 ? 'IN' : 'OUT'}, reelDir=${reelDir > 0 ? '+1' : '-1'}, ${signedRate} Hz, thresh=${thresh}, ${maxMs} ms)...`,
    });

    try {
      let endLine = 'IDLE';
      await this.withBoardClient(board, async (client) => {
        await client.command('STOP', (l) => l === 'IDLE', 2000);
        await client.command(`TMC_CURRENT ${ch} ${irun} 8 20`, (l) => l.startsWith('TMC_OK '), 2500);

        const startLine = await client.command(
          `TMC_TENSION ${ch} ${signedRate} ${thresh} ${maxMs} 0`,
          (l) => l === 'TMC_TENSION_START' || l.startsWith('ERR '),
          3000
        );
        if (startLine.startsWith('ERR ')) throw new Error(startLine);

        endLine = await client.waitFor(
          (l) => l.startsWith('TMC_TENSION_TRIP ') || l.startsWith('TMC_TENSION_DONE') || l === 'IDLE',
          maxMs + 3000
        );

        // Snapshot post-spin DRV_STATUS
        try {
          const readLine = await client.command(`TMC_READ ${ch}`, (l) => l.startsWith('TMC_READ '), 2500);
          motor.tmc = JSON.parse(readLine.slice(9));
        } catch {}
      });

      const samples = this.activeTension ? this.activeTension.samples.slice() : [];
      const steady = samples.filter((s) => s.t >= 350);
      const vals = (steady.length ? steady : samples).map((s) => s.sg);
      const minSg = vals.length ? Math.min(...vals) : 0;
      const maxSg = vals.length ? Math.max(...vals) : 0;
      const avgSg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
      const deltaSg = maxSg - minSg;
      const tripped = endLine.startsWith('TMC_TENSION_TRIP ');

      let status, label, detail;
      if (!vals.length) {
        status = 'FAULT';
        label = 'NO SG SAMPLES';
        detail = 'No SG_RESULT telemetry received during spin — check UART stability while stepping.';
      } else if (maxSg < 10) {
        status = 'FAULT';
        label = 'SG DEAD (0)';
        detail = `SG_RESULT stayed near 0 (max=${maxSg}). Motor likely unplugged, VMOT off, or not spinning in StealthChop2.`;
      } else if (tripped) {
        const tripVal = Number(endLine.split(/\s+/)[2] || minSg);
        status = 'OK';
        label = `TRIPPED @ SG=${tripVal}`;
        detail = `StallGuard4 tension sensing WORKS! Baseline max=${maxSg}, tripped at SG=${tripVal} (thresh=${thresh}).`;
      } else if (deltaSg >= 25) {
        status = 'OK';
        label = `LIVE RESPONSE (Δ${deltaSg})`;
        detail = `StallGuard4 responds to load! SG range ${minSg}..${maxSg} (avg ${avgSg}). Suggested trip threshold: ~${Math.max(20, Math.round(maxSg * 0.55))}.`;
      } else {
        status = 'STREAMING';
        label = `SG STREAMING (~${avgSg})`;
        detail = `StallGuard4 active (steady SG ${minSg}..${maxSg}). Gently pinch shaft during test or set thresh ~${Math.max(20, Math.round(avgSg * 0.6))} to verify snag-stop.`;
      }

      motor.tensionTest = {
        status,
        label,
        detail,
        tripped,
        sampleCount: samples.length,
        minSg,
        maxSg,
        avgSg,
        deltaSg,
        suggestedThresh: maxSg >= 30 ? Math.max(20, Math.round(maxSg * 0.55)) : null,
        samples,
        testedAt: new Date().toISOString(),
      };
      this.emit('log', { level: status === 'OK' ? 'ok' : status === 'STREAMING' ? 'info' : 'warn', msg: `M${motor.id} tension: ${label} — ${detail}` });
      return motor.tensionTest;
    } catch (err) {
      motor.tensionTest = { status: 'ERROR', label: 'TEST ERROR', detail: err.message, testedAt: new Date().toISOString() };
      this.emit('log', { level: 'error', msg: `M${motor.id} tension error: ${err.message}` });
      return motor.tensionTest;
    } finally {
      this.activeTension = null;
      this.busy = false;
      this.state.busy = false;
      this.emit('state', this.state);
    }
  }
}

module.exports = {
  DiagnosticManager,
  parseTmcDebug,
  parsePinTest,
  classifyCoilSamples,
};
