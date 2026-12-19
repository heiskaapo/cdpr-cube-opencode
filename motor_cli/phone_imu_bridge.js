'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const CAM_PHONE_HTML_PATH = path.join(__dirname, 'cdpr_game', 'public', 'phone.html');
const PHONE_HTML_PATH = path.join(__dirname, 'spatial_cal', 'public', 'phone.html');
const VIEWER_HTML_PATH = path.join(__dirname, 'spatial_viewer', 'index.html');
const HOMING_TARGET_PATH = path.join(__dirname, 'homing_target.json');
const HOMING_FRAME_PATH = path.join(__dirname, 'homing_frame.jpg');
const HOMING_XY_FRAME_PATH = path.join(__dirname, 'homing_xy_frame.jpg');
const HOMING_PITCH_FRAME_PATH = path.join(__dirname, 'homing_pitch_frame.jpg');
const CAL_REPORT_PATH = path.join(__dirname, 'calibration_report.json');
const LEARN_DASH_PATH = path.join(__dirname, 'learning_dashboard.html');
const LEARN_DATA_PATH = path.join(__dirname, 'learning_data.jsonl');
const LEARN_SUMMARY_PATH = path.join(__dirname, 'learning_summary.json');
const VENDOR_DIR = path.resolve(__dirname, '..', 'cdpr_sim', 'vendor');

function loadCalibrationReport() {
  try { return JSON.parse(fs.readFileSync(CAL_REPORT_PATH, 'utf8')); } catch { return null; }
}

function saveCalibrationReport(rep) {
  try { fs.writeFileSync(CAL_REPORT_PATH, JSON.stringify(rep, null, 2) + '\n', 'utf8'); } catch {}
}
const QR_JS_PATH = path.join(__dirname, 'spatial_cal', 'public', 'qr.js');
const DEFAULT_PORT = Number(process.env.CDPR_IMU_PORT || 8789);

function loadHomingTarget() {
  try {
    return JSON.parse(fs.readFileSync(HOMING_TARGET_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function saveHomingTarget(target) {
  fs.writeFileSync(HOMING_TARGET_PATH, JSON.stringify(target, null, 2) + '\n', 'utf8');
}

function buildCamViewerHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>CDPR Phone Camera</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%;
      background: #070b12; color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      overflow: hidden;
    }
    #stream {
      width: 100%; height: 100%;
      object-fit: contain; display: block;
      opacity: 0; transition: opacity 0.2s ease;
    }
    #stream.live { opacity: 1; }
    #waiting {
      position: fixed; inset: 0;
      display: flex; flex-direction: column;
      align-items: center; justify-content: center;
      gap: 10px; pointer-events: none; color: #94a3b8;
      text-align: center; padding: 24px;
    }
    #waiting.hidden { display: none; }
    #waiting h2 { color: #e2e8f0; font-size: 16px; font-weight: 600; }
    #waiting .url {
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 13px; color: #38bdf8;
      background: rgba(56,189,248,0.08);
      border: 1px solid rgba(56,189,248,0.22);
      padding: 6px 12px; border-radius: 999px;
    }
    .pill {
      position: fixed; top: 12px; left: 12px;
      display: inline-flex; align-items: center; gap: 10px;
      padding: 6px 12px; border-radius: 999px;
      background: rgba(7,11,18,0.68);
      backdrop-filter: blur(8px);
      border: 1px solid rgba(255,255,255,0.10);
      font-size: 12px; font-variant-numeric: tabular-nums;
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #f59e0b; }
    .dot.live { background: #34d399; box-shadow: 0 0 8px #34d399; }
    .sep { color: rgba(255,255,255,0.22); }
    .dim { color: #94a3b8; }
  </style>
</head>
<body>
  <img id="stream" alt="Phone Camera" src="/api/cam.mjpg" />
  <div id="waiting">
    <h2>Waiting for phone camera…</h2>
    <div id="linkPill" class="url">Loading link…</div>
    <div style="font-size:12px;">Open on phone and tap <b>Start</b> (gyro + camera)</div>
  </div>
  <div class="pill">
    <span id="dot" class="dot"></span>
    <span id="camInfo">Cam —</span>
    <span class="sep">│</span>
    <span id="gyroInfo" class="dim">Gyro —</span>
  </div>
  <script>
    const img = document.getElementById('stream');
    const wait = document.getElementById('waiting');
    const linkPill = document.getElementById('linkPill');
    const dot = document.getElementById('dot');
    const camInfo = document.getElementById('camInfo');
    const gyroInfo = document.getElementById('gyroInfo');
    img.onload = () => { img.classList.add('live'); wait.classList.add('hidden'); };
    async function poll() {
      try {
        const res = await fetch('/api/status', { cache: 'no-store' });
        const s = await res.json();
        linkPill.textContent = s.tunnelUrl || s.localUrl;
        if (s.camOnline) {
          dot.classList.add('live');
          img.classList.add('live');
          wait.classList.add('hidden');
          camInfo.textContent = s.camFps + ' FPS';
        } else {
          dot.classList.remove('live');
          camInfo.textContent = 'Waiting';
        }
        if (s.online && s.latest) {
          const l = s.latest;
          gyroInfo.textContent = 'R ' + l.roll.toFixed(1) + '°  P ' + l.pitch.toFixed(1) + '°  ω ' + l.rx.toFixed(0) + '/' + l.ry.toFixed(0) + '/' + l.rz.toFixed(0) + '°/s';
        } else {
          gyroInfo.textContent = 'Gyro —';
        }
      } catch {}
    }
    setInterval(poll, 350);
    poll();
  </script>
</body>
</html>`;
}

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
    this.imuSeq = 0;
    this.visSeq = 0;
    this.latest = {
      ax: 0, ay: 0, az: 0,
      gx: 0, gy: 0, gz: 9.81,
      rx: 0, ry: 0, rz: 0,
      alpha: 0, beta: 0, gamma: 0,
      roll: 0, pitch: 0,
      hasLinAcc: false,
    };
    this.mjpegClients = new Set();
    this.latestJpeg = null;
    this.lastCamMs = 0;
    this.lastCamSeq = 0;
    this.camFps = 0;
    this.camWinStart = Date.now();
    this.camWinCount = 0;
    this.robotState = null;
    this.vision = {
      ok: false,
      lastSeenMs: 0,
      angleDeg: 0,
      centerY: 0.5,
      topEdgeY: 0.4,
      botEdgeY: 0.6,
      widthPx: 0,
      taperPx: 0,
      confidence: 0,
      cross: { ok: false, x: 0.5, y: 0.5, area: 0 },
    };
    this.homingTarget = loadHomingTarget();
    this.calibration = loadCalibrationReport() || {
      phase: 'idle',
      progress: 0,
      message: 'Ready — press H in cdpr to auto-tension, probe, center & level',
      motors: {},
      tuning: null,
    };
    this.onHomeRequest = null;
  }

  setCalibrationState(cal) {
    this.calibration = { ...this.calibration, ...cal, updatedAt: new Date().toISOString() };
  }

  setRobotState(state) {
    this.robotState = state;
  }

  getVisionSnapshot() {
    const now = Date.now();
    const fresh = this.vision.lastSeenMs > 0 && (now - this.vision.lastSeenMs) < 2500;
    return {
      ok: fresh && this.vision.ok,
      fresh,
      visSeq: this.visSeq,
      angleDeg: this.vision.angleDeg,
      centerY: this.vision.centerY,
      topEdgeY: this.vision.topEdgeY,
      botEdgeY: this.vision.botEdgeY,
      widthPx: this.vision.widthPx,
      taperPx: this.vision.taperPx,
      confidence: this.vision.confidence,
      cross: this.vision.cross || { ok: false, x: 0.5, y: 0.5, area: 0 },
      target: this.homingTarget,
    };
  }

  getSnapshot() {
    const now = Date.now();
    const online = this.lastSeenMs > 0 && (now - this.lastSeenMs) < 3500;
    const camOnline = this.lastCamMs > 0 && (now - this.lastCamMs) < 3500;
    this.connected = online;
    return {
      online,
      imuSeq: this.imuSeq, imuAt:this.lastSeenMs, frameAt:this.lastCamMs,
      frameSeq:this.lastCamSeq, rails:this.rails, snapAt:this.snapAt,
      sampleRateHz: online ? this.sampleRateHz : 0,
      camOnline,
      camFps: camOnline ? this.camFps : 0,
      tunnelUrl: this.tunnelUrl ? `${this.tunnelUrl}/phone` : null,
      localUrl: this.localUrl,
      camViewerUrl: `http://127.0.0.1:${this.port}/cam`,
      latest: this.latest,
      robot: this.robotState,
      vision: this.getVisionSnapshot(),
      calibration: this.calibration,
    };
  }

  _pushMjpegFrame(buf) {
    if (this.mjpegClients.size === 0) return;
    const head = Buffer.from(
      `--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`,
      'ascii'
    );
    const tail = Buffer.from('\r\n', 'ascii');
    for (const res of this.mjpegClients) {
      try {
        res.write(head);
        res.write(buf);
        res.write(tail);
      } catch {
        this.mjpegClients.delete(res);
      }
    }
  }

  openCameraWindow() {
    const url = `http://127.0.0.1:${this.port}/cam`;
    const candidates = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const bin = candidates.find((p) => fs.existsSync(p));
    try {
      if (bin) {
        const child = spawn(bin, [`--app=${url}`, '--window-size=1100,680'], {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
        return true;
      }
      const child = spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.unref();
      return true;
    } catch {
      return false;
    }
  }

  start() {
    return new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
        const p = url.pathname;

        if (p === '/manifest.webmanifest' && req.method === 'GET') {
          const manifest = {
            id: '/phone',
            name: 'CDPR Sensor',
            short_name: 'CDPR Sensor',
            start_url: '/phone',
            scope: '/',
            display: 'standalone',
            background_color: '#070b12',
            theme_color: '#070b12',
            orientation: 'portrait',
            icons: [
              { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
              { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
            ],
          };
          res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
          res.end(JSON.stringify(manifest));
          return;
        }

        if ((p === '/icon-192.png' || p === '/icon-512.png') && req.method === 'GET') {
          const iconPath = path.join(__dirname, 'pwa', path.basename(p));
          if (fs.existsSync(iconPath)) {
            res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
            fs.createReadStream(iconPath).pipe(res);
          } else { res.writeHead(404); res.end('Not found'); }
          return;
        }

        if (p === '/sw.js' && req.method === 'GET') {
          const sw = "self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',(e)=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',()=>{});";
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Service-Worker-Allowed': '/' });
          res.end(sw);
          return;
        }

        if (p === '/icon.svg' && req.method === 'GET') {
          const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" rx="28" fill="#070b12"/><rect x="24" y="24" width="80" height="80" rx="10" fill="none" stroke="#38bdf8" stroke-width="6"/><line x1="24" y1="24" x2="64" y2="64" stroke="#34d399" stroke-width="4"/><line x1="104" y1="24" x2="64" y2="64" stroke="#34d399" stroke-width="4"/><line x1="24" y1="104" x2="64" y2="64" stroke="#34d399" stroke-width="4"/><line x1="104" y1="104" x2="64" y2="64" stroke="#34d399" stroke-width="4"/><circle cx="64" cy="64" r="10" fill="#22c55e"/></svg>';
          res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
          res.end(svg);
          return;
        }

        if ((p === '/' || p === '/phone' || p === '/phone.html') && req.method === 'GET') {
          try {
            const target = fs.existsSync(CAM_PHONE_HTML_PATH) ? CAM_PHONE_HTML_PATH : PHONE_HTML_PATH;
            const html = fs.readFileSync(target,'utf8').replace('<head>',()=>'<head><script>' + fs.readFileSync(path.join(__dirname,'rail_tracker.js'),'utf8') + '</script>');
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(html);
          } catch {
            res.writeHead(404);
            res.end('phone.html not found');
          }
          return;
        }

        if ((p === '/cam' || p === '/view') && req.method === 'GET') {
          try {
            const html = fs.existsSync(VIEWER_HTML_PATH)
              ? fs.readFileSync(VIEWER_HTML_PATH, 'utf8')
              : buildCamViewerHtml();
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(html);
          } catch {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(buildCamViewerHtml());
          }
          return;
        }

        if (p.startsWith('/vendor/') && req.method === 'GET') {
          const file = path.join(VENDOR_DIR, path.basename(p));
          if (fs.existsSync(file)) {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'max-age=86400' });
            fs.createReadStream(file).pipe(res);
          } else {
            res.writeHead(404);
            res.end('Not found');
          }
          return;
        }

        if (p === '/api/cam' && req.method === 'POST') {
          const seq = Number(req.headers['x-seq'] || 0);
          const chunks = [];
          let total = 0;
          req.on('data', (chunk) => {
            total += chunk.length;
            if (total > 512 * 1024) { req.destroy(); return; }
            chunks.push(chunk);
          });
          req.on('end', () => {
            const buf = Buffer.concat(chunks);
            if (buf.length > 200) {
              if (Date.now()-this.lastCamMs < 1200 && seq > 0 && seq <= this.lastCamSeq && (this.lastCamSeq - seq) < 1000) {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true, dropped: true, fps: this.camFps }));
                return;
              }
              if (seq > 0) this.lastCamSeq = seq;
              const now = Date.now();
              try { this.rails = JSON.parse(req.headers['x-rails'] || 'null'); }
              catch { this.rails = null; }
              this.latestJpeg = buf;
              this.lastCamMs = now;
              this.camWinCount++;
              if (now - this.camWinStart >= 1000) {
                this.camFps = Math.round((this.camWinCount * 1000) / (now - this.camWinStart));
                this.camWinStart = now;
                this.camWinCount = 0;
              }
              this._pushMjpegFrame(buf);
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, fps: this.camFps, rtcReq: 0 }));
          });
          return;
        }

        if (p === '/api/cam.mjpg' && req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            Connection: 'keep-alive',
          });
          this.mjpegClients.add(res);
          if (this.latestJpeg) this._pushMjpegFrame(this.latestJpeg);
          req.on('close', () => this.mjpegClients.delete(res));
          return;
        }

        // Stub WebRTC endpoints so cdpr_game/phone.html cleanly uses fast pipelined MJPEG
        if (p.startsWith('/api/rtc/')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, answer: null, candidates: [], nextIdx: 0, rtcReq: 0 }));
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
                if(samples.some(v=>v.hasLinAcc && Math.hypot(v.ax,v.ay,v.az)>1.5)) this.snapAt=now;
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
                  hasLinAcc: Boolean(s.hasLinAcc), hasGyro:s.hasGyro===true,
                };
                this.rateWinCount += samples.length;
                if (now - this.rateWinStart >= 1000) {
                  this.sampleRateHz = Math.round((this.rateWinCount * 1000) / (now - this.rateWinStart));
                  this.rateWinStart = now;
                  this.rateWinCount = 0;
                }
                this.lastSeenMs = now;
                this.connected = true;
                this.imuSeq++;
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

        // Live visual beam-tracking telemetry from browser CV overlay
        if (p === '/api/vision' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(this.getVisionSnapshot()));
          return;
        }

        if (p === '/api/vision' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; if (body.length > 16384) req.destroy(); });
          req.on('end', () => {
            try {
              const d = JSON.parse(body || '{}');
              this.visSeq++;
              this.vision = {
                ok: Boolean(d.ok),
                lastSeenMs: Date.now(),
                angleDeg: Number(d.angleDeg) || 0,
                centerY: Number(d.centerY) || 0.5,
                topEdgeY: Number(d.topEdgeY) || 0.4,
                botEdgeY: Number(d.botEdgeY) || 0.6,
                widthPx: Number(d.widthPx) || 0,
                taperPx: Number(d.taperPx) || 0,
                confidence: Number(d.confidence) || 0,
                cross: d.cross && typeof d.cross === 'object'
                  ? {
                      ok: Boolean(d.cross.ok),
                      x: Number(d.cross.x) || 0.5,
                      y: Number(d.cross.y) || 0.5,
                      area: Number(d.cross.area) || 0,
                    }
                  : { ok: false, x: 0.5, y: 0.5, area: 0 },
              };
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true, target: this.homingTarget }));
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'bad json' }));
            }
          });
          return;
        }

        if (p === '/api/vision/home-xy-frame.jpg' && req.method === 'GET') {
          if (fs.existsSync(HOMING_XY_FRAME_PATH)) {
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
            fs.createReadStream(HOMING_XY_FRAME_PATH).pipe(res);
          } else { res.writeHead(404); res.end('No XY frame'); }
          return;
        }

        if (p === '/api/vision/home-pitch-frame.jpg' && req.method === 'GET') {
          if (fs.existsSync(HOMING_PITCH_FRAME_PATH)) {
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
            fs.createReadStream(HOMING_PITCH_FRAME_PATH).pipe(res);
          } else { res.writeHead(404); res.end('No Pitch frame'); }
          return;
        }

        if (p === '/api/vision/home-frame.jpg' && req.method === 'GET') {
          if (fs.existsSync(HOMING_FRAME_PATH)) {
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-cache' });
            fs.createReadStream(HOMING_FRAME_PATH).pipe(res);
          } else {
            res.writeHead(404);
            res.end('No saved homing frame');
          }
          return;
        }

        if (p === '/api/vision/save-home' && req.method === 'POST') {
          if (!this.rails?.cross || !this.rails.pair || Date.now()-this.lastCamMs>500 ||
              Date.now()-this.lastSeenMs>500 || Math.max(Math.abs(this.latest.roll),Math.abs(this.latest.pitch),Math.abs(this.rails.yaw))>=0.5) {
            res.writeHead(409); res.end('Require level phone and fresh rail pair + mark'); return;
          }
          let frameSaved = false;
          if (this.latestJpeg && this.latestJpeg.length > 200) {
            try {
              fs.writeFileSync(HOMING_FRAME_PATH, this.latestJpeg);
              frameSaved = true;
            } catch {}
          }
          const target = {
            savedAt: new Date().toISOString(),
            // Lock target beam straight horizontal (0.0 deg, zero taper) while preserving
            // exact measured top & bottom frame margins and gyro zero offset.
            angleDeg: 0.0,
            measuredAngleDeg: Number(this.vision.angleDeg.toFixed(2)),
            centerY: Number(this.vision.centerY.toFixed(4)),
            topEdgeY: Number(this.vision.topEdgeY.toFixed(4)),
            botEdgeY: Number(this.vision.botEdgeY.toFixed(4)),
            widthPx: Number(this.vision.widthPx.toFixed(1)),
            taperPx: 0.0,
            measuredTaperPx: Number(this.vision.taperPx.toFixed(2)),
            beamRealWidthMm: 30.0,
            heightMm: this.robotState?.pos ? this.robotState.pos[2] : 132.5,
            frameFile: frameSaved ? path.basename(HOMING_FRAME_PATH) : null,
            gyroOffset: {
              roll: Number((this.latest.roll || 0).toFixed(2)),
              pitch: Number((this.latest.pitch || 0).toFixed(2)),
              yaw: Number((this.latest.alpha || 0).toFixed(1)),
            },
            pos: this.robotState?.pos ? this.robotState.pos.slice() : [0, 0, 132.5],
          };
          this.homingTarget = target;
          try { saveHomingTarget(target); } catch {}
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, frameSaved, target }));
          return;
        }

        if (p === '/api/vision/home' && req.method === 'POST') {
          if (typeof this.onHomeRequest === 'function') this.onHomeRequest();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, hasTarget: Boolean(this.homingTarget) }));
          return;
        }

        if (p === '/learn' && req.method === 'GET') {
          if (fs.existsSync(LEARN_DASH_PATH)) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(fs.readFileSync(LEARN_DASH_PATH, 'utf8'));
          } else {
            res.writeHead(404);
            res.end('learning_dashboard.html not found');
          }
          return;
        }

        if (p === '/api/learning/summary' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          try {
            res.end(fs.readFileSync(LEARN_SUMMARY_PATH, 'utf8'));
          } catch {
            res.end(JSON.stringify({ passCount: 0, boxesCompleted: 0, cornersVisited: 0, perMotor: {}, axisStats: {}, history: [] }));
          }
          return;
        }

        if (p === '/api/learning/data' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          try {
            const limit = Math.min(500, Math.max(10, Number(url.searchParams.get('limit') || 200)));
            const lines = fs.readFileSync(LEARN_DATA_PATH, 'utf8').trim().split('\n').filter(Boolean);
            const slice = lines.slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
            res.end(JSON.stringify({ total: lines.length, records: slice }));
          } catch {
            res.end(JSON.stringify({ total: 0, records: [] }));
          }
          return;
        }

        if (p === '/api/calibration' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(this.calibration));
          return;
        }

        if (p === '/api/calibration' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; if (body.length > 65536) req.destroy(); });
          req.on('end', () => {
            try {
              const d = JSON.parse(body || '{}');
              this.setCalibrationState(d);
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ ok: true }));
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'bad json' }));
            }
          });
          return;
        }

        if (p === '/api/robot' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => { body += chunk; if (body.length > 65536) req.destroy(); });
          req.on('end', () => {
            try {
              const d = JSON.parse(body || '{}');
              this.setRobotState(d);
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
        if (m && !/^https:\/\/api\./i.test(m[0]) && m[0] !== this.tunnelUrl) {
          this.tunnelUrl = m[0];
        }
      };
      this.tunnelProc.stdout.on('data', onData);
      this.tunnelProc.stderr.on('data', onData);
      this.tunnelProc.on('error', () => { this.tunnelProc = null; });
      this.tunnelProc.on('exit', () => { this.tunnelProc = null; this.tunnelUrl = null; });
    } catch {
      this.tunnelProc = null;
    }
  }

  stop() {
    for (const res of this.mjpegClients) {
      try { res.end(); } catch {}
    }
    this.mjpegClients.clear();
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

module.exports = {
  PhoneImuBridge,
  renderQrTerminal,
  HOMING_TARGET_PATH,
  HOMING_FRAME_PATH,
  HOMING_XY_FRAME_PATH,
  HOMING_PITCH_FRAME_PATH,
  CAL_REPORT_PATH,
  loadHomingTarget,
  saveHomingTarget,
  loadCalibrationReport,
  saveCalibrationReport,
};
