'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const PORT = Number(process.env.UART_LAB_PORT || 8776);
const HOST = '127.0.0.1';
const ROOT = __dirname;
const BRIDGE_SCRIPT = path.resolve(ROOT, '..', 'serial-bridge.ps1');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

let bridgeProc = null;
let connectedPort = null;
let bridgeReady = false;
let lastError = null;
const sseClients = new Set();
const pendingWaiters = [];

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.write(payload); } catch {}
  }
}

function detectXiaoPort() {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
        "$p = Get-CimInstance Win32_PnPEntity -Filter \"PNPClass='Ports' AND Present=True\" | Where-Object { $_.DeviceID -match 'VID_2E8A&PID_(000A|8042|010A|800A|810A)' } | Select-Object -First 1; if ($p -and $p.Name -match '\\b(COM\\d+)\\b') { $Matches[1] }"
      ],
      { encoding: 'utf8', timeout: 5000 }
    ).trim();
    return out || null;
  } catch {
    return null;
  }
}

function handleSerialLine(line) {
  broadcast('rx', { line, ts: Date.now() });
  for (let i = pendingWaiters.length - 1; i >= 0; i--) {
    const w = pendingWaiters[i];
    if (w.match(line)) {
      clearTimeout(w.timer);
      pendingWaiters.splice(i, 1);
      w.resolve(line);
    }
  }
}

function closeBridge() {
  if (!bridgeProc) return;
  const p = bridgeProc;
  bridgeProc = null;
  bridgeReady = false;
  connectedPort = null;
  try { p.stdin.write('__CLOSE__\n'); } catch {}
  setTimeout(() => { try { p.kill(); } catch {} }, 400);
}

function openBridge(requestedPort) {
  return new Promise((resolve, reject) => {
    closeBridge();
    const port = requestedPort && requestedPort !== 'auto' ? requestedPort : detectXiaoPort();
    if (!port) {
      lastError = 'No Seeed XIAO RP2040 COM port found on USB.';
      broadcast('status', { connected: false, port: null, error: lastError });
      return reject(new Error(lastError));
    }
    lastError = null;
    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', BRIDGE_SCRIPT, '-Port', port, '-BaudRate', '115200'],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    bridgeProc = proc;
    let buf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        lastError = `Timed out opening ${port}`;
        closeBridge();
        reject(new Error(lastError));
      }
    }, 6000);

    proc.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) !== -1) {
        const raw = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!raw.startsWith('{')) continue;
        try {
          const msg = JSON.parse(raw);
          if (msg.type === 'open') {
            bridgeReady = true;
            connectedPort = msg.port;
            lastError = null;
            broadcast('status', { connected: true, port: connectedPort, error: null });
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(connectedPort);
            }
          } else if (msg.type === 'rx') {
            handleSerialLine(msg.line);
          } else if (msg.type === 'error') {
            lastError = msg.message || 'Serial error';
            bridgeReady = false;
            broadcast('status', { connected: false, port: null, error: lastError });
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              reject(new Error(lastError));
            }
          } else if (msg.type === 'closed') {
            bridgeReady = false;
            connectedPort = null;
            broadcast('status', { connected: false, port: null, error: lastError });
          }
        } catch {}
      }
    });

    proc.on('exit', () => {
      if (bridgeProc === proc) {
        bridgeProc = null;
        bridgeReady = false;
        connectedPort = null;
        broadcast('status', { connected: false, port: null, error: lastError });
      }
    });
  });
}

function sendCommand(cmd, expectPrefix, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    if (!bridgeProc || !bridgeReady) {
      return reject(new Error('XIAO RP2040 not connected'));
    }
    if (expectPrefix) {
      const waiter = {
        match: (line) => line.startsWith(expectPrefix) || line.startsWith('ERR '),
        resolve: (line) => {
          if (line.startsWith('ERR ')) reject(new Error(line));
          else resolve(line);
        },
        timer: null,
      };
      waiter.timer = setTimeout(() => {
        const idx = pendingWaiters.indexOf(waiter);
        if (idx !== -1) pendingWaiters.splice(idx, 1);
        reject(new Error(`Timeout waiting for ${expectPrefix}`));
      }, timeoutMs);
      pendingWaiters.push(waiter);
    }
    try {
      bridgeProc.stdin.write(cmd + '\n');
      if (!expectPrefix) resolve('SENT');
    } catch (err) {
      reject(err);
    }
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 16384) req.destroy(); });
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

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
  const pathname = urlObj.pathname;

  if (pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`event: status\ndata: ${JSON.stringify({ connected: bridgeReady, port: connectedPort, error: lastError })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (pathname === '/api/status') {
    return sendJson(res, 200, { connected: bridgeReady, port: connectedPort, error: lastError });
  }

  if (pathname === '/api/connect' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const port = await openBridge(body.port || 'auto');
      return sendJson(res, 200, { ok: true, port });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/disconnect' && req.method === 'POST') {
    closeBridge();
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/cmd' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const cmd = String(body.cmd || '').trim();
      if (!cmd) return sendJson(res, 400, { ok: false, error: 'Empty command' });
      if (!bridgeReady) {
        await openBridge('auto');
      }
      const line = await sendCommand(cmd, body.expect || null, body.timeoutMs || 2500);
      return sendJson(res, 200, { ok: true, line });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  // Static files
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

process.on('SIGINT', () => { closeBridge(); process.exit(0); });
process.on('SIGTERM', () => { closeBridge(); process.exit(0); });

server.listen(PORT, HOST, async () => {
  console.log(`TMC2209 UART Lab running at http://${HOST}:${PORT}/`);
  try {
    const port = await openBridge('auto');
    console.log(`Connected to XIAO RP2040 on ${port}`);
  } catch (err) {
    console.log(`Waiting for XIAO RP2040: ${err.message}`);
  }
});
