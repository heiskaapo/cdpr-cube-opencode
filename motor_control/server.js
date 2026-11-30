'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 8765;
const BRIDGE_SCRIPT = path.join(__dirname, 'serial-bridge.ps1');
const MAX_RATE = 2000;
const MIN_DURATION = 100;
const MAX_DURATION = 3000;

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html']],
  ['/index.html', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);

const sseClients = new Set();

const bridge = {
  proc: null,
  status: 'disconnected', // disconnected | connecting | connected
  port: null,
  firmware: null,
  busy: false,
  activeMotor: null,
  activeRate: 0,
  activeDuration: 0,
  jogStartedAt: null,
  lastError: null,
  pendingReady: null,
  closing: false,
};

function publicState() {
  return {
    status: bridge.status,
    port: bridge.port,
    firmware: bridge.firmware,
    busy: bridge.busy,
    activeMotor: bridge.activeMotor,
    activeRate: bridge.activeRate,
    activeDuration: bridge.activeDuration,
    jogStartedAt: bridge.jogStartedAt,
    lastError: bridge.lastError,
  };
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function emitLog(dir, text) {
  broadcast('log', { ts: Date.now(), dir, text });
}

function emitState() {
  broadcast('state', publicState());
}

function listSerialPorts() {
  return new Promise((resolve, reject) => {
    const ps = [
      '$ports = @(Get-CimInstance Win32_SerialPort | Select-Object DeviceID, Name, Description, PNPDeviceID);',
      'if ($ports.Count -eq 0) { "[]" } else { ConvertTo-Json -InputObject $ports -Compress }',
    ].join(' ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { timeout: 8000, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim() || '[]');
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const ports = list
            .filter((item) => item && item.DeviceID)
            .map((item) => {
              const pnp = String(item.PNPDeviceID || '');
              const vidMatch = pnp.match(/VID_([0-9A-F]{4})/i);
              const pidMatch = pnp.match(/PID_([0-9A-F]{4})/i);
              const vid = vidMatch ? vidMatch[1].toUpperCase() : null;
              const pid = pidMatch ? pidMatch[1].toUpperCase() : null;
              const isXiaoRuntime = vid === '2886' && pid === '802F';
              const isXiaoBootloader = vid === '2886' && pid === '002F';
              return {
                address: item.DeviceID,
                name: item.Name || item.DeviceID,
                description: item.Description || '',
                vid,
                pid,
                isXiao: isXiaoRuntime || isXiaoBootloader,
                mode: isXiaoRuntime ? 'runtime' : isXiaoBootloader ? 'bootloader' : 'other',
              };
            })
            .sort((a, b) => {
              if (a.mode === 'runtime' && b.mode !== 'runtime') return -1;
              if (b.mode === 'runtime' && a.mode !== 'runtime') return 1;
              if (a.isXiao && !b.isXiao) return -1;
              if (b.isXiao && !a.isXiao) return 1;
              return a.address.localeCompare(b.address, undefined, { numeric: true });
            });
          resolve(ports);
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

function resetMotionState() {
  bridge.busy = false;
  bridge.activeMotor = null;
  bridge.activeRate = 0;
  bridge.activeDuration = 0;
  bridge.jogStartedAt = null;
}

function handleRxLine(line) {
  emitLog('rx', line);
  if (line === 'READY STEPPER1') {
    bridge.firmware = 'STEPPER1';
    if (bridge.pendingReady) {
      const resolve = bridge.pendingReady.resolve;
      clearTimeout(bridge.pendingReady.timer);
      bridge.pendingReady = null;
      bridge.status = 'connected';
      bridge.lastError = null;
      emitState();
      resolve();
    } else {
      emitState();
    }
    return;
  }
  if (line === 'RUN') {
    bridge.busy = true;
    bridge.jogStartedAt = Date.now();
    emitState();
    return;
  }
  if (line === 'IDLE') {
    resetMotionState();
    emitState();
    return;
  }
  if (line.startsWith('ERR ')) {
    if (line !== 'ERR motor busy') resetMotionState();
    bridge.lastError = line.slice(4);
    emitState();
  }
}

function sendRaw(command) {
  if (!bridge.proc || !bridge.proc.stdin.writable) {
    throw new Error('Serial bridge is not connected.');
  }
  emitLog('tx', command);
  bridge.proc.stdin.write(`${command}\n`);
}

function disconnectBridge(reason = 'Disconnected') {
  return new Promise((resolve) => {
    const proc = bridge.proc;
    if (!proc) {
      bridge.status = 'disconnected';
      bridge.port = null;
      bridge.firmware = null;
      resetMotionState();
      emitState();
      resolve();
      return;
    }

    bridge.closing = true;
    if (bridge.pendingReady) {
      clearTimeout(bridge.pendingReady.timer);
      bridge.pendingReady.reject(new Error(reason));
      bridge.pendingReady = null;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      bridge.proc = null;
      bridge.closing = false;
      bridge.status = 'disconnected';
      bridge.port = null;
      bridge.firmware = null;
      resetMotionState();
      emitLog('sys', reason);
      emitState();
      resolve();
    };

    const killTimer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
      finish();
    }, 1500);

    proc.once('exit', () => {
      clearTimeout(killTimer);
      finish();
    });

    try {
      if (proc.stdin.writable) {
        proc.stdin.write('__CLOSE__\n');
        proc.stdin.end();
      } else {
        proc.kill();
      }
    } catch {
      try {
        proc.kill();
      } catch {}
      clearTimeout(killTimer);
      finish();
    }
  });
}

async function connectBridge(requestedPort) {
  if (bridge.proc) {
    await disconnectBridge('Reconnecting…');
  }

  let targetPort = requestedPort;
  if (!targetPort || targetPort === 'auto') {
    const ports = await listSerialPorts();
    const runtimeXiao = ports.find((p) => p.mode === 'runtime');
    if (runtimeXiao) {
      targetPort = runtimeXiao.address;
    } else {
      const bootXiao = ports.find((p) => p.mode === 'bootloader');
      if (bootXiao) {
        throw new Error(`XIAO on ${bootXiao.address} is in bootloader mode (PID 002F). Press reset or re-upload firmware.`);
      }
      throw new Error('No Seeed XIAO SAMD21 detected on USB.');
    }
  }

  if (!/^COM\d+$/i.test(targetPort)) {
    throw new Error(`Invalid COM port: ${targetPort}`);
  }

  bridge.status = 'connecting';
  bridge.port = targetPort.toUpperCase();
  bridge.firmware = null;
  bridge.lastError = null;
  resetMotionState();
  emitLog('sys', `Opening ${bridge.port} at 115200 baud…`);
  emitState();

  return new Promise((resolve, reject) => {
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
        bridge.port,
      ],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    );

    bridge.proc = proc;
    let stdoutBuf = '';
    let stderrBuf = '';

    const failConnect = (msg) => {
      bridge.lastError = msg;
      const pending = bridge.pendingReady;
      bridge.pendingReady = null;
      if (pending) {
        clearTimeout(pending.timer);
        pending.reject(new Error(msg));
      }
      void disconnectBridge(`Connection failed: ${msg}`);
    };

    const timer = setTimeout(() => {
      failConnect('Timed out waiting for READY STEPPER1 from XIAO.');
    }, 6000);

    bridge.pendingReady = { resolve, reject, timer };

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      stdoutBuf += chunk;
      let nl;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const raw = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!raw) continue;
        let evt;
        try {
          evt = JSON.parse(raw);
        } catch {
          emitLog('sys', raw);
          continue;
        }
        if (evt.type === 'open') {
          emitLog('sys', `Opened ${evt.port}; sending PING handshake…`);
          setTimeout(() => {
            if (bridge.proc === proc && bridge.status === 'connecting') {
              try {
                sendRaw('PING');
              } catch (e) {
                failConnect(e.message);
              }
            }
          }, 150);
        } else if (evt.type === 'rx') {
          handleRxLine(evt.line);
        } else if (evt.type === 'error') {
          if (bridge.pendingReady) {
            failConnect(evt.message || 'Serial bridge error.');
          } else {
            bridge.lastError = evt.message || 'Serial connection lost.';
            emitLog('sys', `Error: ${bridge.lastError}`);
            void disconnectBridge(bridge.lastError);
          }
        }
      }
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk;
    });

    proc.on('exit', (code) => {
      if (bridge.proc !== proc) return;
      if (bridge.closing) return;
      const errMsg = stderrBuf.trim() || `Serial bridge exited (code ${code}).`;
      if (bridge.pendingReady) {
        failConnect(errMsg);
      } else {
        bridge.proc = null;
        bridge.status = 'disconnected';
        bridge.port = null;
        bridge.firmware = null;
        bridge.lastError = 'Serial connection lost.';
        resetMotionState();
        emitLog('sys', 'Serial connection lost.');
        emitState();
      }
    });
  });
}

function validateAndFormatCommand(body) {
  const type = String(body?.type || '').toUpperCase();
  if (type === 'PING') return { raw: 'PING', meta: null };
  if (type === 'STOP') return { raw: 'STOP', meta: { stop: true } };
  if (type === 'JOG') {
    const motor = Number(body.motor);
    const rate = Math.round(Number(body.rate));
    const duration = Math.round(Number(body.duration));
    if (!Number.isInteger(motor) || (motor !== 1 && motor !== 2)) {
      throw new Error('Motor must be 1 or 2.');
    }
    if (!Number.isInteger(rate) || rate === 0 || rate < -MAX_RATE || rate > MAX_RATE) {
      throw new Error(`Rate must be a non-zero integer between -${MAX_RATE} and ${MAX_RATE}.`);
    }
    if (!Number.isInteger(duration) || duration < MIN_DURATION || duration > MAX_DURATION) {
      throw new Error(`Duration must be between ${MIN_DURATION} and ${MAX_DURATION} ms.`);
    }
    return {
      raw: `JOG ${motor} ${rate} ${duration}`,
      meta: { motor, rate, duration },
    };
  }
  throw new Error('Unsupported command type.');
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 16384) {
        reject(new Error('Request body too large.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data.trim()) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);

  if (req.method === 'GET' && STATIC_FILES.has(url.pathname)) {
    const [filename, contentType] = STATIC_FILES.get(url.pathname);
    fs.readFile(path.join(__dirname, filename), (err, bytes) => {
      if (err) {
        res.writeHead(500).end('Unable to read asset');
        return;
      }
      res.writeHead(200, {
        'Content-Type': `${contentType}; charset=utf-8`,
        'Cache-Control': 'no-store',
        'Permissions-Policy': 'serial=(self)',
      });
      res.end(bytes);
    });
    return;
  }

  try {
    if (req.method === 'GET' && url.pathname === '/api/ports') {
      const ports = await listSerialPorts();
      sendJson(res, 200, { ports });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/state') {
      sendJson(res, 200, publicState());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(publicState())}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 15000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/connect') {
      const body = await readJsonBody(req);
      await connectBridge(body.port || 'auto');
      sendJson(res, 200, publicState());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/disconnect') {
      await disconnectBridge('Disconnected by user.');
      sendJson(res, 200, publicState());
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/command') {
      if (bridge.status !== 'connected') {
        sendJson(res, 409, { error: 'XIAO is not connected via server bridge.' });
        return;
      }
      const body = await readJsonBody(req);
      const { raw, meta } = validateAndFormatCommand(body);
      if (meta && meta.motor) {
        if (bridge.busy) {
          sendJson(res, 409, { error: 'Motor is currently busy.' });
          return;
        }
        bridge.busy = true;
        bridge.activeMotor = meta.motor;
        bridge.activeRate = meta.rate;
        bridge.activeDuration = meta.duration;
        bridge.jogStartedAt = Date.now();
        bridge.lastError = null;
        emitState();
      }
      sendRaw(raw);
      sendJson(res, 200, { ok: true, command: raw, state: publicState() });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    sendJson(res, 400, { error: err.message || 'Request failed.' });
  }
});

async function shutdown() {
  await disconnectBridge('Server shutting down.');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
  console.log(`XIAO Stepper Control running at http://${HOST}:${PORT}/`);
});
