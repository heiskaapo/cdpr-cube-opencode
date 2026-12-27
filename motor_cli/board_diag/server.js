'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DiagnosticManager } = require('./diag_core');

const PORT = Number(process.env.BOARD_DIAG_PORT || 8778);
const HOST = '127.0.0.1';
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function parseArgs(argv) {
  const opts = { ports: 'auto', check: false, coil: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--check') opts.check = true;
    else if (a === '--coil') opts.coil = true;
    else if (a === '--json') opts.json = true;
    else if ((a === '--port' || a === '--ports') && argv[i + 1]) opts.ports = argv[++i].toUpperCase();
    else if (a.startsWith('--ports=')) opts.ports = a.slice(8).toUpperCase();
  }
  if (opts.ports === 'AUTO') opts.ports = 'auto';
  return opts;
}

function printCliReport(state) {
  console.log('================================================================================');
  console.log('  CDPR Multi-Board UART, Motor Coil & TMC2209 Tension Diagnostics');
  console.log('================================================================================');
  if (state.missingMessage) console.log(`  ${state.missingMessage}`);
  if (state.usbErrors && state.usbErrors.length) {
    for (const e of state.usbErrors) {
      console.log(`  USB ERROR: ${e.Status} | ${e.FriendlyName} | ${e.InstanceId}`);
    }
  }
  console.log('');
  for (const b of state.boards) {
    const portTag = b.present ? `${b.port} (${b.serial || 'no-serial'})` : `NOT FOUND (expected ${b.expectedPort || '?'})`;
    console.log(`  [BOARD ${b.board}] ${portTag}  ->  ${b.uartStatus}`);
    console.log(`    UART: ${b.uartSummary}`);
    if (b.pintestFaults && b.pintestFaults.length) {
      console.log(`    PINTEST FAULTS: ${b.pintestFaults.join(', ')}`);
    } else if (b.pintest) {
      console.log(`    PINTEST: OK (${Object.entries(b.pintest).map(([k, v]) => `${k}=${v}`).join(' ')})`);
    }
    if (b.tmcDebug && b.tmcDebug.raw) {
      console.log(`    RAW BUS: ${b.tmcDebug.raw}`);
    }
    for (const m of b.motors) {
      const uartStr = !b.present
        ? 'ABSENT'
        : m.uartOnline
          ? `UART_OK(v0x${(m.tmc?.version || 0).toString(16)},mres=1/${m.tmc?.mres || '?'},sg=${m.tmc?.sg_result ?? '?'})`
          : (m.expectedUart ? 'UART_OFFLINE(FAULT)' : `STEP/DIR(expected,HW=1/${m.fixedMres || '?'})`);
      const coilStr = m.coilTest ? ` | COIL: ${m.coilTest.label}` : '';
      const tenStr = m.tensionTest ? ` | TENSION: ${m.tensionTest.label}` : '';
      console.log(`    M${m.id} (ch${m.ch} ${m.corner.padEnd(6)}): ${uartStr}${coilStr}${tenStr}`);
    }
    console.log('');
  }
}

async function runCli(opts) {
  const mgr = new DiagnosticManager({ ports: opts.ports });
  const state = await mgr.scanAll();
  if (opts.coil) {
    await mgr.testAllCoils();
  }
  if (opts.json) {
    console.log(JSON.stringify(mgr.state, null, 2));
  } else {
    printCliReport(mgr.state);
  }
  await mgr.closeAllClients();
  const hasUartFault = mgr.state.boards.some((b) => b.uartStatus === 'FAULT' || b.uartStatus === 'ERROR');
  process.exit(hasUartFault ? 2 : 0);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 32768) req.destroy(); });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(e); }
    });
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function startServer(opts) {
  const sseClients = new Set();
  const broadcast = (event, data) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try { res.write(payload); } catch {}
    }
  };

  const mgr = new DiagnosticManager({
    ports: opts.ports,
    onEvent: (type, payload) => broadcast(type, payload),
  });

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = urlObj.pathname;

    if (pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(mgr.state)}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, mgr.state);
    }

    if (pathname === '/api/rescan' && req.method === 'POST') {
      try {
        const state = await mgr.scanAll();
        return sendJson(res, 200, { ok: true, state });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/usb-reset' && req.method === 'POST') {
      try {
        const state = await mgr.softResetAll();
        return sendJson(res, 200, { ok: true, state });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/coil-test' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = body.all
          ? await mgr.testAllCoils()
          : await mgr.testMotorCoil(Number(body.board), Number(body.ch));
        return sendJson(res, 200, { ok: true, result });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/tension-test' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const result = await mgr.testTension(Number(body.board), Number(body.ch), body);
        return sendJson(res, 200, { ok: true, result });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    if (pathname === '/api/stop' && req.method === 'POST') {
      await mgr.stopAll();
      return sendJson(res, 200, { ok: true });
    }

    let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const full = path.resolve(ROOT, rel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(full).pipe(res);
  });

  const shutdown = async () => {
    await mgr.stopAll();
    await mgr.closeAllClients();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.listen(PORT, HOST, async () => {
    console.log(`CDPR Board & TMC2209 Diagnostics running at http://${HOST}:${PORT}/`);
    try {
      await mgr.scanAll();
    } catch (err) {
      console.error(`Initial scan error: ${err.message}`);
    }
  });
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  console.log('Usage: node server.js [--check] [--coil] [--json] [--ports=COM7,COM13,COM11,COM17]');
  console.log('  Without --check: starts interactive multi-board diagnostic web app at http://127.0.0.1:8778/');
  console.log('  --check: zero-motion UART, PINTEST, and TMC_DEBUG scan across all connected boards');
  console.log('  --coil:  with --check, also runs the 0.9 deg zero-net-motion coil presence test on UART-online motors');
  process.exit(0);
}

if (opts.check) {
  runCli(opts).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
} else {
  startServer(opts);
}
