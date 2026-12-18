'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const PHONE_HTML_PATH = path.join(__dirname, 'spatial_cal', 'public', 'phone.html');
const QR_JS_PATH = path.join(__dirname, 'spatial_cal', 'public', 'qr.js');
const DEFAULT_PORT = Number(process.env.CDPR_IMU_PORT || 8789);

let _encodeQrMatrix = null;
function getQrEncoder() {
  if (_encodeQrMatrix) return _encodeQrMatrix;
  const src = fs.readFileSync(QR_JS_PATH, 'utf8').replace(/\bexport\s+function\b/g, 'function');
  const ctx = { TextEncoder, Uint8Array, Array, Math };
  vm.createContext(ctx);
  vm.runInContext(src + '\nthis.__encodeQrMatrix = encodeQrMatrix;', ctx);
  _encodeQrMatrix = ctx.__encodeQrMatrix;
  return _encodeQrMatrix;
}

// Renders a scannable QR code in the terminal using compact Unicode half-blocks
function renderQrTerminal(text) {
  const encode = getQrEncoder();
  const mat = encode(text);
  const n = mat.length;
  const q = 2; // quiet zone
  const size = n + q * 2;
  const get = (r, c) => {
    const mr = r - q;
    const mc = c - q;
    if (mr < 0 || mc < 0 || mr >= n || mc >= n) return false;
    return Boolean(mat[mr][mc]);
  };
  const lines = [];
  for (let r = 0; r < size; r += 2) {
    let line = '  ';
    for (let c = 0; c < size; c++) {
      const top = get(r, c);
      const bot = r + 1 < size ? get(r + 1, c) : false;
      // Dark terminal friendly: bright white background = quiet/light module, dark = black module
      if (top && bot) line += ' ';
      else if (top && !bot) line += '▄';
      else if (!top && bot) line += '▀';
      else line += '█';
    }
    lines.push(line);
  }
  return lines;
}

function getLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.')) {
        const isWifi = /wi-?fi|wlan|wireless/i.test(name);
        candidates.push({ name, address: n.address, priority: isWifi ? 0 : 1 });
      }
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return candidates.length > 0 ? candidates[0].address : '127.0.0.1';
}

function tiltFromGravity(gx, gy, gz) {
  const roll = (Math.atan2(gx, Math.hypot(gy, gz)) * 180) / Math.PI;
  const pitch = (Math.atan2(gy, Math.hypot(gx, gz)) * 180) / Math.PI;
  return { roll, pitch };
}

class PhoneImuBridge {
  constructor(port = DEFAULT_PORT, { enableTunnel = true } = {}) {
    this.port = port;
    this.enableTunnel = enableTunnel;
    this.server = null;
    this.tunnelProc = null;
    this.tunnelUrl = null;
    this.localUrl = `http://${getLanIp()}:${port}/phone`;
    this.connected = false;
    this.lastSeenMs = 0;
    this.sampleRateHz = 0;
    this.rateWinStart = Date.now();
    this.rateWinCount = 0;
    this.latest = {
      ax: 0, ay: 0, az: 0,
      gx: 0, gy: 0, gz: 9.81,
      rx: 0, ry: 0, rz: 0,
      alpha: 0, beta: 0, gamma: 0,
      roll: 0, pitch: 0,
      hasLinAcc: false,
    };
  }

  getSnapshot() {
    const now = Date.now();
    const online = this.lastSeenMs > 0 && (now - this.lastSeenMs) < 3500;
    this.connected = online;
    return {
      online,
      sampleRateHz: online ? this.sampleRateHz : 0,
      tunnelUrl: this.tunnelUrl ? `${this.tunnelUrl}/phone` : null,
      localUrl: this.localUrl,
      latest: this.latest,
    };
  }

  start() {
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
        const p = url.pathname;

        if ((p === '/' || p === '/phone' || p === '/phone.html') && req.method === 'GET') {
          try {
            const html = fs.readFileSync(PHONE_HTML_PATH, 'utf8');
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(html);
          } catch {
            res.writeHead(404);
            res.end('phone.html not found');
          }
          return;
        }

        if (p === '/api/imu' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
            if (body.length > 1024 * 256) req.destroy();
          });
          req.on('end', () => {
            try {
              const data = JSON.parse(body || '{}');
              const samples = Array.isArray(data.samples) ? data.samples : [];
              const now = Date.now();
              if (samples.length > 0) {
                const s = samples[samples.length - 1];
                const gx = Number(s.gx) || 0;
                const gy = Number(s.gy) || 0;
                const gz = Number(s.gz) || 0;
                const { roll, pitch } = tiltFromGravity(gx, gy, gz || 9.81);
                this.latest = {
                  ax: Number(s.ax) || 0,
                  ay: Number(s.ay) || 0,
                  az: Number(s.az) || 0,
                  gx, gy, gz,
                  rx: Number(s.rx) || 0,
                  ry: Number(s.ry) || 0,
                  rz: Number(s.rz) || 0,
                  alpha: Number(s.alpha) || 0,
                  beta: Number(s.beta) || 0,
                  gamma: Number(s.gamma) || 0,
                  roll,
                  pitch,
                  hasLinAcc: Boolean(s.hasLinAcc),
                };
                this.rateWinCount += samples.length;
                if (now - this.rateWinStart >= 1000) {
                  this.sampleRateHz = Math.round((this.rateWinCount * 1000) / (now - this.rateWinStart));
                  this.rateWinStart = now;
                  this.rateWinCount = 0;
                }
                this.lastSeenMs = now;
                this.connected = true;
              }
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'bad json' }));
            }
          });
          return;
        }

        if (p === '/api/status' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(this.getSnapshot()));
          return;
        }

        res.writeHead(404);
        res.end('Not found');
      });

      server.on('error', () => {
        // Port already busy — retry once on ephemeral port
        if (this.port !== 0) {
          this.port = 0;
          server.listen(0, '0.0.0.0');
        } else {
          resolve(false);
        }
      });

      server.listen(this.port, '0.0.0.0', () => {
        const addr = server.address();
        this.port = addr && typeof addr === 'object' ? addr.port : this.port;
        this.localUrl = `http://${getLanIp()}:${this.port}/phone`;
        this.server = server;
        if (this.enableTunnel) this._startTunnel();
        resolve(true);
      });
    });
  }

  _startTunnel() {
    if (process.env.NO_TUNNEL === '1') return;
    const localBin = 'C:\\Users\\aapoh\\.local\\bin\\cloudflared.exe';
    const bin = fs.existsSync(localBin) ? localBin : 'cloudflared';
    try {
      this.tunnelProc = spawn(bin, ['tunnel', '--url', `http://127.0.0.1:${this.port}`, '--no-autoupdate'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const onData = (chunk) => {
        const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(chunk.toString());
        if (m && m[0] !== this.tunnelUrl) {
          this.tunnelUrl = m[0];
        }
      };
      this.tunnelProc.stdout.on('data', onData);
      this.tunnelProc.stderr.on('data', onData);
      this.tunnelProc.on('error', () => { this.tunnelProc = null; });
      this.tunnelProc.on('exit', () => { this.tunnelProc = null; });
    } catch {
      this.tunnelProc = null;
    }
  }

  stop() {
    if (this.tunnelProc) {
      try { this.tunnelProc.kill(); } catch {}
      this.tunnelProc = null;
    }
    if (this.server) {
      try { this.server.close(); } catch {}
      this.server = null;
    }
  }
}

module.exports = { PhoneImuBridge, renderQrTerminal };
