'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const URL_FILE = path.join(__dirname, '.tunnel_url');
const port = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7)) || 8780;

function findCloudflared() {
  const local = path.join(process.env.USERPROFILE || '', '.local', 'bin', 'cloudflared.exe');
  return fs.existsSync(local) ? local : 'cloudflared';
}

const bin = findCloudflared();
console.log(`Starting persistent Cloudflare Quick Tunnel → http://127.0.0.1:${port}`);
console.log('Keep this running while restarting rig_app/server.js so the HTTPS domain stays unchanged.');

const proc = spawn(bin, ['tunnel', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});

let currentUrl = null;
const scan = (chunk) => {
  const text = chunk.toString('utf8');
  const match = text.match(/https:\/\/[a-z0-9.-]+\.trycloudflare\.com/i);
  if (match && match[0] !== currentUrl) {
    currentUrl = match[0];
    try {
      fs.writeFileSync(URL_FILE, currentUrl, 'utf8');
    } catch {}
    console.log(`Persistent Tunnel URL : ${currentUrl}`);
    console.log(`Rig-Phone URL         : ${currentUrl}/phone`);
  }
};

proc.stdout.on('data', scan);
proc.stderr.on('data', scan);
proc.on('exit', (code) => {
  try { fs.unlinkSync(URL_FILE); } catch {}
  process.exit(code ?? 0);
});

const stop = () => {
  try { proc.kill(); } catch {}
  try { fs.unlinkSync(URL_FILE); } catch {}
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
