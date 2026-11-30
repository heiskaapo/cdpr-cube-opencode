'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 8766;
const LAYOUT_FILE = path.join(__dirname, 'breadboard_layout.json');

const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
]);

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && STATIC_FILES.has(urlPath)) {
    const [fileName, contentType] = STATIC_FILES.get(urlPath);
    const fullPath = path.join(__dirname, fileName);
    fs.readFile(fullPath, (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Failed to read file');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/layout') {
    fs.readFile(LAYOUT_FILE, 'utf8', (err, raw) => {
      if (err) {
        if (err.code === 'ENOENT') {
          sendJson(res, 200, { exists: false, layout: null });
          return;
        }
        sendJson(res, 500, { error: err.message });
        return;
      }
      try {
        sendJson(res, 200, { exists: true, layout: JSON.parse(raw) });
      } catch (parseErr) {
        sendJson(res, 500, { error: parseErr.message });
      }
    });
    return;
  }

  if (req.method === 'POST' && urlPath === '/api/layout') {
    try {
      const raw = await readBody(req);
      const parsed = JSON.parse(raw);
      fs.writeFileSync(LAYOUT_FILE, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
      sendJson(res, 200, { ok: true, path: LAYOUT_FILE });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`Breadboard Designer listening on http://${HOST}:${PORT}/`);
});
