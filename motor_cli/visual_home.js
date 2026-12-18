'use strict';

/**
 * CDPR Visual Beam Homing Sequence
 *
 * Uses the live 30 mm aluminum extrusion beam edges tracked by spatial_viewer/index.html
 * (via http://127.0.0.1:8789/api/vision) to:
 *   1. Let you dial in your exact "perfect Home" position & orientation visually.
 *   2. Save that reference beam signature (angle, centerY, widthPx, taperPx) to homing_target.json.
 *   3. Check live alignment error anytime (or drive back in gentle closed-loop steps).
 *
 * Usage:
 *   cdpr-home              (interactive monitor + Save Home / Check Alignment)
 *   cdpr-home --save       (immediately save current live beam as Home target)
 *   cdpr-home --port=8789  (connect to a custom bridge port)
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { HOMING_TARGET_PATH, loadHomingTarget } = require('./phone_imu_bridge');

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

function parseArgs(argv) {
  const opts = { port: Number(process.env.CDPR_IMU_PORT || 8789), save: false, help: false };
  for (const a of argv) {
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--save') opts.save = true;
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7)) || 8789;
  }
  return opts;
}

function padL(s, n) {
  const str = String(s);
  return str.length >= n ? str : ' '.repeat(n - str.length) + str;
}

function fmtSigned(v, dec = 1) {
  return (v >= 0 ? '+' : '') + v.toFixed(dec);
}

async function fetchJson(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 1500);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: cdpr-home [--save] [--port=8789]');
    console.log('');
    console.log('Run alongside `cdpr` (which streams the camera & 30 mm aluminum beam tracker).');
    console.log('  S = Save current beam position as Perfect Home');
    console.log('  Q = Quit');
    return;
  }

  const base = `http://127.0.0.1:${opts.port}`;

  if (opts.save) {
    const res = await fetchJson(`${base}/api/vision/save-home`, { method: 'POST' });
    if (!res || !res.ok) {
      console.error(`Could not reach cdpr vision bridge at ${base}. Start \`cdpr\` first.`);
      process.exit(1);
    }
    console.log('Saved Perfect Home target to', HOMING_TARGET_PATH);
    console.log(JSON.stringify(res.target, null, 2));
    return;
  }

  let saving = false;
  let statusMsg = 'Move robot in `cdpr` until the 30 mm beam looks perfect, then press S to save Home.';

  const render = (v, imu) => {
    const out = [];
    out.push('\x1b[H');
    out.push(`${C.bold}CDPR VISUAL BEAM HOMING SEQUENCE${C.reset}   ${C.dim}(30 mm extrusion edge tracker)${C.reset}`);
    out.push(`${C.dim}${'─'.repeat(78)}${C.reset}`);

    if (!v) {
      out.push(`${C.yellow}Waiting for \`cdpr\` vision bridge at ${base}...${C.reset}`);
      out.push(`${C.dim}Start \`cdpr\` in another terminal and open the phone link (press P for QR).${C.reset}`);
      out.push(`${C.dim}${'─'.repeat(78)}${C.reset}`);
      out.push(`${C.bold}Keys:${C.reset} ${C.cyan}S${C.reset}=Save Perfect Home   ${C.cyan}Q${C.reset}=Quit`);
      process.stdout.write(out.map((l) => l + '\x1b[K').join('\n') + '\x1b[J');
      return;
    }

    const tgt = v.target || loadHomingTarget();
    const beamState = v.ok
      ? `${C.green}● TRACKING${C.reset} (${Math.round(v.confidence * 100)}%)`
      : (v.fresh ? `${C.yellow}○ NO BEAM${C.reset}` : `${C.red}○ CAMERA WAITING${C.reset}`);
    out.push(`Beam:   ${beamState}   ${tgt ? `${C.green}Target loaded${C.reset}` : `${C.yellow}No Home target yet (press S)${C.reset}`}`);

    if (v.ok) {
      const mmPerPx = v.widthPx > 0 ? (30.0 / v.widthPx) : 0;
      const topPct = (v.topEdgeY * 100).toFixed(1);
      const botPct = ((1 - v.botEdgeY) * 100).toFixed(1);
      out.push(
        `Live:   30mm=${C.cyan}${v.widthPx.toFixed(1)}px${C.reset} (${mmPerPx.toFixed(2)}mm/px)  ` +
        `margins top=${C.cyan}${topPct}%${C.reset} bot=${C.cyan}${botPct}%${C.reset}  ` +
        `angle=${C.cyan}${fmtSigned(v.angleDeg, 2)}°${C.reset}`
      );
    }

    if (imu && imu.online && imu.latest) {
      const l = imu.latest;
      const off = tgt?.gyroOffset || { roll: 0, pitch: 0, yaw: 0 };
      const zr = l.roll - (off.roll || 0);
      const zp = l.pitch - (off.pitch || 0);
      out.push(
        `Gyro:   R=${C.cyan}${padL(fmtSigned(zr, 2), 6)}°${C.reset}  ` +
        `P=${C.cyan}${padL(fmtSigned(zp, 2), 6)}°${C.reset}  ` +
        `${C.dim}(raw R=${fmtSigned(l.roll, 2)}° P=${fmtSigned(l.pitch, 2)}°)${C.reset}  ` +
        `ω=(${l.rx.toFixed(0)}, ${l.ry.toFixed(0)}, ${l.rz.toFixed(0)})°/s`
      );
    }

    if (tgt) {
      out.push(`${C.dim}${'─'.repeat(78)}${C.reset}`);
      const tTopPct = ((tgt.topEdgeY ?? 0.4) * 100).toFixed(1);
      const tBotPct = ((1 - (tgt.botEdgeY ?? 0.6)) * 100).toFixed(1);
      out.push(
        `Target: 30mm=${tgt.widthPx.toFixed(1)}px  ` +
        `margins top=${tTopPct}% bot=${tBotPct}%  ` +
        `angle=${fmtSigned(tgt.angleDeg, 1)}°  Z=${(tgt.heightMm ?? 132.5).toFixed(1)}mm`
      );

      if (v.ok) {
        const dAngle = v.angleDeg - tgt.angleDeg;
        const dY = (v.centerY - tgt.centerY) * 100; // % of frame height
        const dWidthPct = tgt.widthPx > 0 ? ((v.widthPx - tgt.widthPx) / tgt.widthPx) * 100 : 0;
        const dTaper = v.taperPx - tgt.taperPx;

        const okAngle = Math.abs(dAngle) < 1.0;
        const okY = Math.abs(dY) < 2.0;
        const okW = Math.abs(dWidthPct) < 5.0;
        const okT = Math.abs(dTaper) < 3.0;
        const allOk = okAngle && okY && okW && okT;

        const badge = (ok, s) => `${ok ? C.green : C.yellow}${s}${C.reset}`;
        out.push('');
        out.push(
          `Error:  ` +
          badge(okAngle, `angle ${fmtSigned(dAngle, 1)}°`) + '   ' +
          badge(okY, `height ${fmtSigned(dY, 1)}%`) + '   ' +
          badge(okW, `dist ${fmtSigned(dWidthPct, 1)}%`) + '   ' +
          badge(okT, `yaw ${fmtSigned(dTaper, 1)}px`)
        );

        if (allOk) {
          out.push(`${C.green}${C.bold}✓ HOMED — aligned with your saved Perfect Home target!${C.reset}`);
        } else {
          const hints = [];
          if (!okY) hints.push(dY > 0 ? 'Move UP (↑) / pitch down' : 'Move DOWN (↓) / pitch up');
          if (!okAngle) hints.push(dAngle > 0 ? 'Level roll (right side too low)' : 'Level roll (left side too low)');
          if (!okW) hints.push(dWidthPct > 0 ? 'Move BACK (away from beam)' : 'Move FORWARD (closer to beam)');
          if (!okT) hints.push(dTaper > 0 ? 'Yaw slightly LEFT' : 'Yaw slightly RIGHT');
          out.push(`Guide:  ${C.cyan}${hints.join('  ·  ')}${C.reset}`);
        }
      }
    }

    out.push(`${C.dim}${'─'.repeat(78)}${C.reset}`);
    out.push(`${C.bold}Keys:${C.reset}   ${C.cyan}S${C.reset}=Save current beam as Perfect Home   ${C.cyan}Q${C.reset}=Quit`);
    out.push(`${C.yellow}Status:${C.reset} ${statusMsg}`);
    process.stdout.write(out.map((l) => l + '\x1b[K').join('\n') + '\x1b[J');
  };

  process.stdout.write('\x1b[2J\x1b[H\x1b[?25l');

  const poll = setInterval(async () => {
    const snap = await fetchJson(`${base}/api/status`);
    if (snap && snap.vision) render(snap.vision, snap);
    else render(null, null);
  }, 180);

  if (process.stdin.isTTY) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.on('keypress', async (_str, key) => {
      if (!key) return;
      if (key.ctrl && key.name === 'c') {
        clearInterval(poll);
        process.stdout.write('\x1b[?25h\n');
        process.exit(0);
      }
      if (key.name === 'q') {
        clearInterval(poll);
        process.stdout.write('\x1b[?25h\n');
        process.exit(0);
      }
      if (key.name === 's' && !saving) {
        saving = true;
        const res = await fetchJson(`${base}/api/vision/save-home`, { method: 'POST' });
        if (res && res.ok) {
          statusMsg = `Saved Perfect Home (${res.target.widthPx}px, y=${(res.target.centerY * 100).toFixed(1)}%, ${fmtSigned(res.target.angleDeg, 1)}°) -> homing_target.json`;
        } else {
          statusMsg = 'Could not save target — make sure `cdpr` is running with camera connected.';
        }
        saving = false;
      }
    });
  }
}

main().catch((err) => {
  process.stdout.write('\x1b[?25h');
  console.error(err.message);
  process.exit(1);
});
