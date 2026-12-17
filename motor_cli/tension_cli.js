'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const BOARDS_CONFIG = path.join(__dirname, 'boards.json');
const MAX_RATE_HZ = 40000;
const DEFAULT_FULL_STEPS = 200;

function parseArgs(argv) {
  const opts = {
    ports: 'auto',
    check: false,
    rpm: 25,
    irun: 14,
    ihold: 14,
    maxMs: 12000,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--check') opts.check = true;
    else if ((a === '--port' || a === '--ports') && argv[i + 1]) opts.ports = argv[++i].toUpperCase();
    else if (a.startsWith('--ports=')) opts.ports = a.slice(8).toUpperCase();
    else if (a.startsWith('--rpm=')) opts.rpm = clamp(Number(a.slice(6)) || 25, 10, 60);
    else if (a.startsWith('--irun=')) opts.irun = clamp(Number(a.slice(7)) || 14, 6, 24);
    else if (a.startsWith('--ihold=')) opts.ihold = clamp(Number(a.slice(8)) || 14, 6, 24);
    else if (a.startsWith('--max-ms=')) opts.maxMs = clamp(Number(a.slice(9)) || 12000, 1000, 30000);
  }
  if (opts.ports === 'AUTO') opts.ports = 'auto';
  return opts;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function rpmToHz(rpm, mres, fullSteps = DEFAULT_FULL_STEPS) {
  return Math.round((rpm * fullSteps * mres) / 60);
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
    throw new Error('No Seeed XIAO RP2040 found on USB. Check USB hub cables.');
  }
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

  waitFor(pred, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const entry = { pred, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.waiters.indexOf(entry);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`${this.port}: Timeout waiting for event`));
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

function sgBar(sg, thresh) {
  if (sg === null || sg === undefined) return '----------';
  const slots = 10;
  const filled = clamp(Math.round((sg / 300) * slots), 0, slots);
  const thrPos = clamp(Math.round((thresh / 300) * slots), 0, slots - 1);
  let out = '';
  for (let i = 0; i < slots; i++) {
    if (i === thrPos) out += '|';
    else out += i < filled ? '#' : '.';
  }
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: cable-tension [--ports=COM7,COM13,COM11,COM14] [--rpm=25] [--irun=12] [--max-ms=12000] [--check]');
    console.log('Hybrid 8-cable CDPR tensioning CLI: StallGuard4 auto-tension on UART boards + guided manual jog on STEP/DIR boards.');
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
        ch,
        cfg: mCfg,
        online: false,
        mres: fixedMres || 8,
        fixedMres,
        fullSteps: (mCfg && Number(mCfg.fullSteps)) || DEFAULT_FULL_STEPS,
        reelDir: (mCfg && Number(mCfg.reelDir) === -1) ? -1 : 1,
        dirVerified: Boolean(mCfg && mCfg.dirVerified),
        sgThresh: (mCfg && Number(mCfg.sgThresh)) || 80,
        sgVal: null,
        held: false,
        state: 'SLACK', // SLACK | TENSIONING | TAUT | MANUAL | TIMEOUT | ABORTED
      };
    }
  }

  const app = {
    selected: 1,
    rpm: opts.rpm,
    irun: opts.irun,
    ihold: opts.ihold,
    maxMs: opts.maxMs,
    busy: false,
    abortRequested: false,
    guidedQueue: [],
    guidedManualId: null,
    verifyMode: false,
    pretensionMode: false,
    continuousId: null,
    continuousDir: 0,
    status: `Connecting to ${boards.length} XIAO board(s)...`,
    quitting: false,
  };

  let initialized = false;
  let lastFrame = '';

  function render() {
    if (app.quitting || opts.check) return;
    const sel = motors[app.selected];
    const rows = [
      '================================================================================',
      `  CDPR 8-Cable Hybrid Tensioner  ·  Speed: ${app.rpm} RPM  ·  IRUN: ${app.irun}/31 (IHOLD: ${app.ihold})`,
      '================================================================================',
    ];

    for (const b of boards) {
      rows.push(`  [BOARD ${b.index} · ${b.port}]`);
      for (const id of b.motorIds) {
        const m = motors[id];
        const mark = (app.guidedManualId === id || (app.verifyMode && app.selected === id)) ? '!' : (app.selected === id ? '>' : ' ');
        const modeTag = m.online ? 'SG4 AUTO  ' : 'MANUAL JOG';
        const dirTag = (m.reelDir > 0 ? '+IN' : '-IN') + (m.dirVerified ? ' OK' : ' ??');
        const stepTag = `1/${String(m.mres).padEnd(2)} ${m.fullSteps === 400 ? '0.9d' : '1.8d'}`;
        const holdTag = m.held ? 'HELD' : 'FREE';
        const sgPart = m.online
          ? `SG:${m.sgVal === null ? '---' : String(m.sgVal).padStart(3)}/${String(m.sgThresh).padStart(3)} [${sgBar(m.sgVal, m.sgThresh)}]`
          : 'SG: n/a (use [I]/[O] + [Enter])';
        rows.push(
          `  ${mark} M${id} (${modeTag} · ${dirTag} · ${stepTag})  ` +
          `${m.state.padEnd(10)} ${holdTag}  ${sgPart}`
        );
      }
      rows.push('');
    }

    const unverifiedCount = Object.values(motors).filter((m) => !m.dirVerified).length;
    const heldCount = Object.values(motors).filter((m) => m.held).length;
    const banner = app.continuousId !== null
      ? `  >> PRETENSION RUNNING: M${app.continuousId} (${app.continuousDir > 0 ? 'REELING IN' : 'LETTING OUT'}) — other ${totalMotors - 1} HELD · press [C]/[X]/[Enter] to LOCK`
      : app.verifyMode
        ? `  >> DIR CHECK M${sel.id} (Board ${sel.board.index}): tap [N] tiny IN / [M] tiny OUT -> [Y] confirm IN, [F] flip & confirm`
        : app.guidedManualId
          ? `  >> MANUAL STEP: M${app.guidedManualId} (Board ${motors[app.guidedManualId].board.index}) — other ${totalMotors - 1} HELD · tap [I]/[O] or [C]/[X], then [Enter] to LOCK`
          : app.pretensionMode
            ? `  >> PRETENSION MODE (${heldCount}/${totalMotors} HELD): select [1..${totalMotors}], tap [I]/[O]/[N]/[M] or toggle [C] IN / [X] OUT`
            : `  SELECTED: M${sel.id} (Board ${sel.board.index} · ${sel.board.port} ch${sel.ch} · ${sel.online ? 'StallGuard4 Auto' : 'Manual STEP/DIR'})` +
              `  [${heldCount}/${totalMotors} HELD` + (unverifiedCount > 0 ? `, ${unverifiedCount} dir ?? -> V]` : ']');

    rows.push(
      '--------------------------------------------------------------------------------',
      banner,
      `    [P]           Pretension mode (LOCKS all ${totalMotors} motors, then jog/reel any cable)`,
      `    [G]           Guided ALL ${totalMotors} cables (locks all ${totalMotors} first -> Auto SG4 -> Manual)`,
      `    [V]           Verify spool directions M1..M${totalMotors} ([N]/[M] tiny nudge, [Y] OK, [F] Flip)`,
      `    [1]..[${totalMotors}]      Select cable  |  [T] Auto-tension selected (others stay HELD)`,
      '    [I] / [O]     Pretension IN / OUT (200ms, auto-HOLD)  |  [N] / [M]  Tiny (100ms)',
      '    [C] / [X]     Continuous slow IN / OUT (toggle; others stay HELD) | [Enter] Stop & LOCK',
      '    [F] / [Y]     Flip / Confirm spool dir (saved)        |  [E] Toggle 1.8d/0.9d (saved)',
      '    [Up] / [Down] SG thresh +/-10 | [Left]/[Right] Speed +/-5 RPM',
      '    [W] / [S]     IRUN +/-2       | [A]/[D] IHOLD +/-2 (holding torque) | [H] Hold | [K] All | [U] Free',
      '    [Space]       EMERGENCY STOP & RELEASE ALL            |  [Q] Release & Quit',
      '--------------------------------------------------------------------------------',
      `  ${app.status}`
    );

    const body = rows.map((r) => `${r}\x1b[K`).join('\n') + '\x1b[J';
    if (body === lastFrame && initialized) return;
    lastFrame = body;
    const prefix = initialized ? '\x1b[?2026h\x1b[H' : '\x1b[?25l\x1b[2J\x1b[H\x1b[?2026h';
    initialized = true;
    process.stdout.write(`${prefix}${body}\x1b[?2026l`);
  }

  for (const b of boards) {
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
          render();
        } catch {}
      } else if (line.startsWith('TMC_OK ')) {
        try {
          const d = JSON.parse(line.slice(7));
          if (d.motor === 1 || d.motor === 2) {
            const gid = b.motorIds[d.motor - 1];
            const m = motors[gid];
            if (d.connected) m.online = true;
            if (d.mres && m.online) m.mres = d.mres;
            if (typeof d.hold === 'boolean') m.held = d.hold;
            render();
          }
        } catch {}
      } else if (line.startsWith('SG ')) {
        const parts = line.split(' ');
        const chNum = Number(parts[1]);
        const sgVal = Number(parts[2]);
        if ((chNum === 1 || chNum === 2) && Number.isFinite(sgVal)) {
          const gid = b.motorIds[chNum - 1];
          motors[gid].sgVal = sgVal;
          render();
        }
      }
    };
    b.client.onError = (err) => {
      app.status = `Serial error: ${err.message}`;
      render();
      quit();
    };
  }

  async function applyCurrentAllUart() {
    for (const id of Object.keys(motors).map(Number)) {
      const m = motors[id];
      if (!m.online) continue;
      try {
        await m.board.client.command(
          `TMC_CURRENT ${m.ch} ${app.irun} ${app.ihold} 20`,
          (l) => l.startsWith('TMC_OK '),
          2000
        );
      } catch {}
    }
  }

  async function setHold(id, on) {
    const m = motors[id];
    await m.board.client.command(
      `TMC_HOLD ${m.ch} ${on ? 'on' : 'off'}`,
      (l) => l.startsWith('TMC_OK '),
      2000
    );
    m.held = on;
    if (!on && (m.state === 'TAUT' || m.state === 'MANUAL' || m.state === 'HELD')) m.state = 'SLACK';
    render();
  }

  // Ensures EVERY motor is locked with holding torque (EN LOW) so other cables never spin or slacken.
  async function ensureAllHeld() {
    const ids = Object.keys(motors).map(Number);
    for (const id of ids) {
      if (!motors[id].held) {
        try {
          await setHold(id, true);
          if (motors[id].state === 'SLACK') motors[id].state = 'HELD';
        } catch {}
      }
    }
    render();
  }

  async function stopContinuousKeepHold() {
    if (app.continuousId === null) return;
    const m = motors[app.continuousId];
    app.continuousId = null;
    app.continuousDir = 0;
    try {
      // SET 0 0 preserves holdEn=true on BOTH channels of this board (unlike STOP which releases EN!)
      await m.board.client.command('SET 0 0', (l) => l === 'IDLE' || l === 'RUN', 1500);
      await setHold(m.id, true);
      if (m.state === 'PRETENSION') m.state = 'HELD';
    } catch {}
    app.status = `M${m.id} stopped & LOCKED (all ${totalMotors} motors holding torque).`;
    render();
  }

  async function toggleContinuousPretension(id, dirSign) {
    if (app.busy && app.guidedManualId === null) return;
    if (app.continuousId !== null) {
      const same = app.continuousId === id && app.continuousDir === dirSign;
      await stopContinuousKeepHold();
      if (same) return;
    }
    await ensureAllHeld();
    const m = motors[id];
    const rpm = Math.min(app.rpm, 20);
    const hz = clamp(rpmToHz(rpm, m.mres, m.fullSteps), 80, MAX_RATE_HZ) * m.reelDir * dirSign;
    const hz1 = m.ch === 1 ? hz : 0;
    const hz2 = m.ch === 2 ? hz : 0;
    app.continuousId = id;
    app.continuousDir = dirSign;
    m.state = 'PRETENSION';
    try {
      await m.board.client.command(`SET ${hz1} ${hz2}`, (l) => l === 'RUN' || l.startsWith('ERR '), 1500);
      app.status = `M${id} continuously ${dirSign > 0 ? 'reeling IN' : 'letting OUT'} @ ${rpm} RPM (other ${totalMotors - 1} HELD) — press [C]/[X]/[Enter] to LOCK`;
    } catch (err) {
      app.continuousId = null;
      app.continuousDir = 0;
      app.status = `M${id} continuous error: ${err.message}`;
    }
    render();
  }

  async function nudgeCable(id, dirSign, durationMs, overrideRpm = null, lockAllFirst = true) {
    if (app.continuousId !== null) await stopContinuousKeepHold();
    if (lockAllFirst) await ensureAllHeld();
    const m = motors[id];
    const rpm = overrideRpm ?? app.rpm;
    const hz = clamp(rpmToHz(rpm, m.mres, m.fullSteps), 80, MAX_RATE_HZ) * m.reelDir * dirSign;
    try {
      await m.board.client.command(`JOG ${m.ch} ${hz} ${durationMs}`, (l) => l === 'RUN' || l.startsWith('ERR '), 1500);
      app.status = `M${m.id}: nudged ${dirSign > 0 ? 'IN' : 'OUT'} (${durationMs} ms @ ${rpm} RPM) — ${lockAllFirst ? `all ${totalMotors} motors HELD` : 'dir check'}`;
    } catch (err) {
      app.status = `M${m.id} nudge error: ${err.message}`;
    }
    render();
  }

  async function autoTensionOne(id) {
    const m = motors[id];
    if (!m.online) return 'manual';
    app.selected = id;
    m.state = 'TENSIONING';
    m.sgVal = null;
    const hz = clamp(rpmToHz(app.rpm, m.mres, m.fullSteps), 150, MAX_RATE_HZ) * m.reelDir;
    app.status = `Auto-tensioning M${id} (Board ${m.board.index} · ${hz} p/s, SG thr=${m.sgThresh})... [Space] aborts`;
    render();

    const startLine = await m.board.client.command(
      `TMC_TENSION ${m.ch} ${hz} ${m.sgThresh} ${app.maxMs} 1`,
      (l) => l === 'TMC_TENSION_START' || l.startsWith('ERR '),
      2500
    );
    if (startLine.startsWith('ERR ')) {
      m.state = 'ABORTED';
      app.status = `M${id} tension error: ${startLine}`;
      render();
      return 'error';
    }

    try {
      const done = await m.board.client.waitFor(
        (l) => l.startsWith('TMC_TENSION_TRIP ') || l.startsWith('TMC_TENSION_DONE') || l === 'IDLE',
        app.maxMs + 2000
      );
      if (done.startsWith('TMC_TENSION_TRIP ')) {
        const parts = done.split(' ');
        m.sgVal = Number(parts[2]);
        m.state = 'TAUT';
        m.held = true;
        app.status = `M${id} TAUT & HELD (SG=${m.sgVal} <= ${m.sgThresh})`;
        render();
        return 'taut';
      }
      m.state = 'TIMEOUT';
      m.held = true;
      app.status = `M${id} timed out before SG <= ${m.sgThresh} (HELD — tap [I] or raise SG threshold)`;
      render();
      return 'timeout';
    } catch (err) {
      if (app.abortRequested) {
        m.state = 'ABORTED';
        m.held = false;
      } else {
        m.state = 'TIMEOUT';
      }
      render();
      return 'aborted';
    }
  }

  function advanceGuidedManual() {
    if (app.guidedQueue.length === 0) {
      app.guidedManualId = null;
      app.busy = false;
      const heldCount = Object.values(motors).filter((m) => m.held).length;
      app.status = `Guided tensioning complete! ${heldCount}/${totalMotors} cables HELD.`;
      render();
      return;
    }
    const nextId = app.guidedQueue.shift();
    app.guidedManualId = nextId;
    app.selected = nextId;
    motors[nextId].state = 'MANUAL';
    app.status = `Manual cable M${nextId} (Board ${motors[nextId].board.index} ${motors[nextId].board.port}): tap [I] in / [O] out, then [Enter] to LOCK`;
    render();
  }

  function startDirVerify() {
    if (app.busy) return;
    app.verifyMode = true;
    const firstUnverified = Object.keys(motors).map(Number).sort((a, b) => a - b).find((id) => !motors[id].dirVerified);
    app.selected = firstUnverified || 1;
    app.status = `DIR CHECK on M${app.selected}: tap [N] (tiny IN) or [M] (tiny OUT) to see spool motion, then [Y]=correct or [F]=flip`;
    render();
  }

  function advanceDirVerify(flipped) {
    const m = motors[app.selected];
    if (flipped) {
      m.reelDir = -m.reelDir;
      if (m.cfg) m.cfg.reelDir = m.reelDir;
    }
    m.dirVerified = true;
    if (m.cfg) m.cfg.dirVerified = true;
    saveBoardConfig(boardConfig);
    const next = Object.keys(motors).map(Number).sort((a, b) => a - b).find((id) => id > m.id && !motors[id].dirVerified)
      || Object.keys(motors).map(Number).sort((a, b) => a - b).find((id) => !motors[id].dirVerified);
    if (next) {
      app.selected = next;
      app.status = `Saved M${m.id} (${m.reelDir > 0 ? '+IN' : '-IN'} OK). Next -> M${next}: tap [N]/[M], then [Y] or [F]`;
    } else {
      app.verifyMode = false;
      app.status = `All ${totalMotors} cable directions verified & saved to boards.json! Ready for [G] guided tensioning.`;
    }
    render();
  }

  async function runGuidedAll() {
    if (app.busy) return;
    if (app.continuousId !== null) await stopContinuousKeepHold();
    const unverified = Object.values(motors).filter((m) => !m.dirVerified);
    if (unverified.length > 0) {
      startDirVerify();
      app.status = `${unverified.length} cable direction(s) unverified (??) — check them safely with [N]/[M] + [Y]/[F] first!`;
      render();
      return;
    }
    app.verifyMode = false;
    app.pretensionMode = false;
    app.busy = true;
    app.abortRequested = false;
    app.guidedManualId = null;
    app.guidedQueue = [];

    app.status = `Locking all ${totalMotors} motors (HOLD ON) before tensioning...`;
    render();
    await ensureAllHeld();

    const allIds = Object.keys(motors).map(Number).sort((a, b) => a - b);
    const autoIds = allIds.filter((id) => motors[id].online);
    const manualIds = allIds.filter((id) => !motors[id].online);

    app.status = `All ${totalMotors} HELD -> Starting guided tensioning: ${autoIds.length} StallGuard4 auto + ${manualIds.length} manual...`;
    render();

    for (const id of autoIds) {
      if (app.abortRequested) break;
      const res = await autoTensionOne(id);
      if (app.abortRequested || res === 'aborted') break;
    }

    if (app.abortRequested) {
      app.busy = false;
      app.guidedManualId = null;
      app.guidedQueue = [];
      app.status = 'Guided tensioning ABORTED. All motors released.';
      render();
      return;
    }

    app.guidedQueue = manualIds;
    advanceGuidedManual();
  }

  async function tensionSelected() {
    if (app.busy && app.guidedManualId === null) return;
    if (app.continuousId !== null) await stopContinuousKeepHold();
    await ensureAllHeld();
    const m = motors[app.selected];
    if (!m.online) {
      app.guidedManualId = m.id;
      app.guidedQueue = [];
      m.state = 'MANUAL';
      app.status = `Manual cable M${m.id} (other ${totalMotors - 1} HELD): tap [I]/[O] or [C]/[X], then [Enter] to LOCK`;
      render();
      return;
    }
    app.busy = true;
    app.abortRequested = false;
    await autoTensionOne(m.id);
    app.busy = false;
    render();
  }

  async function enterPretensionMode() {
    if (app.busy && app.guidedManualId === null) return;
    app.verifyMode = false;
    app.pretensionMode = true;
    await ensureAllHeld();
    app.status = `PRETENSION MODE: all ${totalMotors} motors LOCKED (IHOLD=${app.ihold}/31). Select [1..${totalMotors}], use [I]/[O]/[N]/[M] or [C]/[X].`;
    render();
  }

  async function emergencyStopAll() {
    app.abortRequested = true;
    app.busy = false;
    app.verifyMode = false;
    app.pretensionMode = false;
    app.continuousId = null;
    app.continuousDir = 0;
    app.guidedManualId = null;
    app.guidedQueue = [];
    for (const b of boards) {
      b.client.cancelWaiters('emergency stop');
      b.client.send('STOP');
    }
    for (const m of Object.values(motors)) {
      m.held = false;
      if (m.state === 'TENSIONING') m.state = 'ABORTED';
      else if (m.state === 'TAUT' || m.state === 'MANUAL' || m.state === 'HELD' || m.state === 'PRETENSION') m.state = 'SLACK';
    }
    app.status = `EMERGENCY STOP: released all ${totalMotors} cables across ${boards.length} boards.`;
    render();
  }

  async function holdAll(on) {
    if (app.busy && app.guidedManualId === null) return;
    for (const id of Object.keys(motors).map(Number)) {
      try { await setHold(id, on); } catch {}
    }
    app.status = on ? `LOCKED (HOLD ON) all ${totalMotors} cables.` : `RELEASED (FREE) all ${totalMotors} cables.`;
    render();
  }

  async function quit() {
    if (app.quitting) return;
    app.quitting = true;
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

  render();

  await Promise.all(boards.map(async (b) => {
    await b.client.connect();
    await b.client.command('HELLO', (l) => l.startsWith('READY LIVE4 '), 3000);
    await b.client.command('STOP', (l) => l === 'IDLE', 2000);
    await b.client.command('TMC_REINIT', (l) => l.startsWith('TMC_SCAN '), 3500);
  }));
  await applyCurrentAllUart();

  if (opts.check) {
    for (const b of boards) {
      const summary = b.motorIds.map((id) => {
        const m = motors[id];
        const mode = m.online ? `SG4_AUTO,1/${m.mres},thr=${m.sgThresh}` : `MANUAL_JOG,HW=1/${m.mres}`;
        return `M${id}(ch${m.ch}:${mode},dir=${m.reelDir > 0 ? '+IN' : '-IN'},${m.fullSteps}st)`;
      }).join(' | ');
      console.log(`BOARD ${b.index} [${b.port}]: ${summary}`);
    }
    await Promise.all(boards.map((b) => b.client.close()));
    return;
  }

  const autoCount = Object.values(motors).filter((m) => m.online).length;
  const manualCount = totalMotors - autoCount;
  const unv = Object.values(motors).filter((m) => !m.dirVerified).length;
  app.status = unv > 0
    ? `Ready · ${boards.length} boards (${autoCount} SG4, ${manualCount} manual) · Press [V] to verify ${unv} spool direction(s) first`
    : `Ready · ${boards.length} boards (${autoCount} SG4, ${manualCount} manual) · Press [G] for guided 8-cable tensioning`;
  render();

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', async (key) => {
      if (key === '\u0003') { quit(); return; }
      if (key === ' ') { emergencyStopAll(); return; }

      const k = key.toLowerCase();
      if (k === 'q' || key === '\u001b') { quit(); return; }

      if (key === '\r' || key === '\n') {
        if (app.continuousId !== null) {
          await stopContinuousKeepHold();
          return;
        }
        if (app.guidedManualId !== null) {
          const mid = app.guidedManualId;
          try {
            await setHold(mid, true);
            motors[mid].state = 'TAUT';
          } catch {}
          advanceGuidedManual();
        }
        return;
      }

      if (key === '\u001b[A') { // Up -> SG thresh +10
        const m = motors[app.selected];
        if (m.online) {
          m.sgThresh = clamp(m.sgThresh + 10, 10, 300);
          if (m.cfg) m.cfg.sgThresh = m.sgThresh;
          saveBoardConfig(boardConfig);
          app.status = `M${m.id} SG threshold -> ${m.sgThresh} (saved; higher = trips lighter)`;
          render();
        }
        return;
      }
      if (key === '\u001b[B') { // Down -> SG thresh -10
        const m = motors[app.selected];
        if (m.online) {
          m.sgThresh = clamp(m.sgThresh - 10, 10, 300);
          if (m.cfg) m.cfg.sgThresh = m.sgThresh;
          saveBoardConfig(boardConfig);
          app.status = `M${m.id} SG threshold -> ${m.sgThresh} (saved; lower = pulls firmer)`;
          render();
        }
        return;
      }
      if (key === '\u001b[C') { // Right -> RPM +5
        app.rpm = clamp(app.rpm + 5, 10, 60);
        app.status = `Tensioning speed -> ${app.rpm} RPM`;
        render();
        return;
      }
      if (key === '\u001b[D') { // Left -> RPM -5
        app.rpm = clamp(app.rpm - 5, 10, 60);
        app.status = `Tensioning speed -> ${app.rpm} RPM`;
        render();
        return;
      }

      if (/^[1-8]$/.test(key)) {
        const id = Number(key);
        if (id <= totalMotors && (!app.busy || app.guidedManualId !== null)) {
          if (app.continuousId !== null) await stopContinuousKeepHold();
          app.selected = id;
          app.status = `Selected M${id} (Board ${motors[id].board.index} · ${motors[id].board.port} ch${motors[id].ch})`;
          render();
        }
        return;
      }

      if (k === 'p') { await enterPretensionMode(); return; }
      if (k === 'v') { startDirVerify(); return; }
      if (k === 'g') { runGuidedAll(); return; }
      if (k === 't') { tensionSelected(); return; }
      if (k === 'c') { await toggleContinuousPretension(app.selected, +1); return; }
      if (k === 'x') { await toggleContinuousPretension(app.selected, -1); return; }
      if (k === 'i') { await nudgeCable(app.selected, +1, 200, null, !app.verifyMode); return; }
      if (k === 'o') { await nudgeCable(app.selected, -1, 200, null, !app.verifyMode); return; }
      if (k === 'n') { await nudgeCable(app.selected, +1, 100, Math.min(app.rpm, 15), !app.verifyMode); return; }
      if (k === 'm') { await nudgeCable(app.selected, -1, 100, Math.min(app.rpm, 15), !app.verifyMode); return; }
      if (k === 'y') {
        if (app.verifyMode) {
          advanceDirVerify(false);
        } else {
          const m = motors[app.selected];
          m.dirVerified = true;
          if (m.cfg) m.cfg.dirVerified = true;
          saveBoardConfig(boardConfig);
          app.status = `M${m.id} direction marked verified (${m.reelDir > 0 ? '+IN' : '-IN'} OK, saved)`;
          render();
        }
        return;
      }
      if (k === 'f') {
        if (app.verifyMode) {
          advanceDirVerify(true);
        } else {
          const m = motors[app.selected];
          m.reelDir = -m.reelDir;
          m.dirVerified = true;
          if (m.cfg) {
            m.cfg.reelDir = m.reelDir;
            m.cfg.dirVerified = true;
          }
          saveBoardConfig(boardConfig);
          app.status = `M${m.id} reel-in direction flipped -> ${m.reelDir > 0 ? '+IN' : '-IN'} OK (saved to boards.json)`;
          render();
        }
        return;
      }
      if (k === 'e') {
        const m = motors[app.selected];
        m.fullSteps = m.fullSteps === 400 ? 200 : 400;
        if (m.cfg) m.cfg.fullSteps = m.fullSteps;
        saveBoardConfig(boardConfig);
        app.status = `M${m.id} step angle -> ${m.fullSteps === 400 ? '0.9 deg (400/rev)' : '1.8 deg (200/rev)'} (saved)`;
        render();
        return;
      }
      if (k === 'h') {
        const m = motors[app.selected];
        try { await setHold(m.id, !m.held); } catch {}
        app.status = `M${m.id} HOLD -> ${m.held ? 'ON (locked)' : 'OFF (free)'}`;
        render();
        return;
      }
      if (k === 'k') { holdAll(true); return; }
      if (k === 'u') { holdAll(false); return; }
      if (k === 'w') {
        app.irun = clamp(app.irun + 2, 6, 24);
        await applyCurrentAllUart();
        app.status = `IRUN -> ${app.irun}/31 (IHOLD=${app.ihold}/31, applied to all UART boards)`;
        render();
        return;
      }
      if (k === 's') {
        app.irun = clamp(app.irun - 2, 6, 24);
        await applyCurrentAllUart();
        app.status = `IRUN -> ${app.irun}/31 (IHOLD=${app.ihold}/31, applied to all UART boards)`;
        render();
        return;
      }
      if (k === 'd') {
        app.ihold = clamp(app.ihold + 2, 6, 24);
        await applyCurrentAllUart();
        app.status = `Holding torque IHOLD -> ${app.ihold}/31 (IRUN=${app.irun}/31, applied to all UART boards)`;
        render();
        return;
      }
      if (k === 'a') {
        app.ihold = clamp(app.ihold - 2, 6, 24);
        await applyCurrentAllUart();
        app.status = `Holding torque IHOLD -> ${app.ihold}/31 (IRUN=${app.irun}/31, applied to all UART boards)`;
        render();
        return;
      }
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
