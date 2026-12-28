'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { CableZeroCalibrator } = require('./calibrator');

const PORT = Number(process.env.CABLE_ZERO_CAL_PORT || 8793);
const HOST = process.env.CABLE_ZERO_CAL_HOST || '127.0.0.1';
const STATIC_DIR = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const simArg = process.argv.includes('--sim');
const calibrator = new CableZeroCalibrator({ sim: simArg });

const sseClients = new Set();

function broadcast(event, payload) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try { res.write(msg); } catch { sseClients.delete(res); }
  }
}

calibrator.on('state', (st) => broadcast('state', st));
calibrator.on('log', (entry) => broadcast('log', entry));
calibrator.on('sg', (sample) => broadcast('sg', sample));

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) { req.destroy(); reject(new Error('Body too large')); }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
  const p = urlObj.pathname;

  try {
    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`event: state\ndata: ${JSON.stringify(calibrator.getPublicState())}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (p === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, calibrator.getPublicState());
    }

    if (p === '/api/config' && req.method === 'POST') {
      const body = await readBody(req);
      const st = calibrator.updateConfig(body);
      return sendJson(res, 200, { ok: true, state: st });
    }

    if (p === '/api/connect' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.sim != null && Boolean(body.sim) !== calibrator.sim) {
        if (calibrator.connected) await calibrator.disconnect();
        calibrator.sim = Boolean(body.sim);
      }
      const st = await calibrator.connect({ requireAllFour: body.requireAllFour !== false });
      return sendJson(res, 200, { ok: true, state: st });
    }

    if (p === '/api/disconnect' && req.method === 'POST') {
      await calibrator.disconnect();
      return sendJson(res, 200, { ok: true, state: calibrator.getPublicState() });
    }

    if (p === '/api/estop' && req.method === 'POST') {
      const st = await calibrator.emergencyStop();
      return sendJson(res, 200, { ok: true, state: st });
    }

    if (p === '/api/hold' && req.method === 'POST') {
      const body = await readBody(req);
      const st = await calibrator.holdAll(Boolean(body.on));
      return sendJson(res, 200, { ok: true, state: st });
    }

    if (p === '/api/calibrate/start' && req.method === 'POST') {
      const body = await readBody(req);
      if (body && Object.keys(body).length) {
        if (body.sim != null && Boolean(body.sim) !== calibrator.sim && !calibrator.connected) {
          calibrator.sim = Boolean(body.sim);
        }
        calibrator.updateConfig(body);
      }
      // Run asynchronously so UI receives live SSE events throughout the sequence
      calibrator.runFullCalibration().catch(() => {});
      return sendJson(res, 200, { ok: true, started: true, state: calibrator.getPublicState() });
    }

    if (p === '/api/calibrate/corner' && req.method === 'POST') {
      const body = await readBody(req);
      const corner = String(body.corner || '').toUpperCase();
      if (!corner) return sendJson(res, 400, { ok: false, error: 'Missing corner' });
      calibrator.runSingleCornerTest(corner).catch(() => {});
      return sendJson(res, 200, { ok: true, started: true, corner, state: calibrator.getPublicState() });
    }

    if (p === '/api/center' && req.method === 'POST') {
      if (calibrator.running) return sendJson(res, 409, { ok: false, error: 'Already running' });
      calibrator.running = true;
      calibrator.abortFlag = false;
      (async () => {
        try {
          await calibrator.moveToCenterAndLevel();
          calibrator.state.phase = 'done';
          calibrator.state.message = 'Cradle centered & leveled (HOLD ON).';
        } catch (err) {
          if (!err.aborted) {
            calibrator.state.phase = 'error';
            calibrator.state.message = err.message;
          }
        } finally {
          calibrator.running = false;
          calibrator._emitState();
        }
      })();
      return sendJson(res, 200, { ok: true, started: true });
    }

    if (p === '/api/tighten' && req.method === 'POST') {
      if (calibrator.running) return sendJson(res, 409, { ok: false, error: 'Already running' });
      calibrator.running = true;
      calibrator.abortFlag = false;
      (async () => {
        try {
          await calibrator.tightenAllCablesAtCenter();
          await calibrator.verifyAndTrimLevelWithImu();
          calibrator.state.phase = 'done';
          calibrator.state.centeredAndTight = true;
          calibrator.state.message = 'All 8 cables tightened & LOCKED (HOLD ON).';
        } catch (err) {
          if (!err.aborted) {
            calibrator.state.phase = 'error';
            calibrator.state.message = err.message;
          }
        } finally {
          calibrator.running = false;
          calibrator._emitState();
        }
      })();
      return sendJson(res, 200, { ok: true, started: true });
    }

    // Static assets
    const filePath = path.join(STATIC_DIR, p === '/' ? 'index.html' : path.basename(p));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err.message });
  }
});

// Keepalive ping for SSE
const pingInterval = setInterval(() => {
  for (const res of sseClients) {
    try { res.write(': ping\n\n'); } catch { sseClients.delete(res); }
  }
}, 15000);

async function shutdown() {
  clearInterval(pingInterval);
  await calibrator.disconnect().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
  console.log(`CDPR Cable Zeroing & Centering Calibrator running at http://${HOST}:${PORT}/ (${calibrator.sim ? 'SIM' : 'LIVE'} default)`);
});
