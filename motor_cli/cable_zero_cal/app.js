'use strict';

const ORDER = ['BOT_FL', 'BOT_FR', 'BOT_BR', 'BOT_BL', 'TOP_BL', 'TOP_BR', 'TOP_FR', 'TOP_FL'];
let appState = null;
let sgPoints = [];
let sgMeta = { corner: null, motorId: null, threshold: 80, baseline: null };
let dirtyConfig = false;

const $ = (id) => document.getElementById(id);

async function api(path, body = null) {
  const opts = body !== null
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET' };
  const res = await fetch(path, opts);
  const data = await res.json();
  if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function cableColor(status) {
  switch (status) {
    case 'pulling':
    case 'tightening':
    case 'centering': return '#f59e0b';
    case 'preslacking': return '#38bdf8';
    case 'zeroed': return '#4ade80';
    case 'tight': return '#22c55e';
    case 'error': return '#ef4444';
    default: return '#475569';
  }
}

function renderSchematics(st) {
  if (!st || !st.geometry || !st.geometry.pulleys) return;
  const pulleys = st.geometry.pulleys;
  const pose = st.poseMm || [0, 0, 132.5];
  const hx = (st.geometry.endEffector && st.geometry.endEffector.halfXMm) || 46;
  const hy = (st.geometry.endEffector && st.geometry.endEffector.halfYMm) || 95;

  // Top view (X left-right, Y top-bottom where +Y is back/top of view)
  const topLines = [];
  topLines.push(`<rect x="-112.5" y="-160" width="225" height="320" fill="none" stroke="#334155" stroke-width="2" stroke-dasharray="6 4"/>`);
  topLines.push(`<circle cx="0" cy="0" r="3" fill="#38bdf8" opacity="0.6"/>`);
  for (const c of ORDER) {
    const sp = pulleys[c];
    const cs = st.cables[c] || {};
    const ax = sp.anchor[0], ay = -sp.anchor[1];
    const lx = pose[0] + sp.lug[0], ly = -(pose[1] + sp.lug[1]);
    const col = cableColor(cs.status);
    const w = cs.status === 'pulling' || cs.status === 'tightening' ? 3.2 : 1.8;
    topLines.push(`<line x1="${ax}" y1="${ay}" x2="${lx}" y2="${ly}" stroke="${col}" stroke-width="${w}" opacity="0.9"/>`);
    if (c.startsWith('TOP_')) {
      topLines.push(`<circle cx="${ax}" cy="${ay}" r="5.5" fill="#0f172a" stroke="${col}" stroke-width="2"/>`);
      const labelOffY = ay < 0 ? -12 : 17;
      topLines.push(`<text x="${ax}" y="${ay + labelOffY}" fill="#94a3b8" font-size="11" text-anchor="middle">${c.slice(4)}</text>`);
    }
  }
  topLines.push(`<rect x="${pose[0] - hx}" y="${-(pose[1] + hy)}" width="${hx * 2}" height="${hy * 2}" rx="6" fill="rgba(56,189,248,0.18)" stroke="#38bdf8" stroke-width="2"/>`);
  topLines.push(`<circle cx="${pose[0]}" cy="${-pose[1]}" r="4" fill="#38bdf8"/>`);
  $('svgTop').innerHTML = topLines.join('');

  // Side/Front Elevation (X left-right, Z bottom=270, top=0 in SVG -> svgY = 270 - Z)
  const sideLines = [];
  sideLines.push(`<rect x="-112.5" y="0" width="225" height="270" fill="none" stroke="#334155" stroke-width="2" stroke-dasharray="6 4"/>`);
  sideLines.push(`<line x1="-135" y1="270" x2="135" y2="270" stroke="#475569" stroke-width="3"/>`);
  sideLines.push(`<line x1="-125" y1="${270 - (st.config?.centerPos?.[2] ?? 132.5)}" x2="125" y2="${270 - (st.config?.centerPos?.[2] ?? 132.5)}" stroke="#38bdf8" stroke-width="1" stroke-dasharray="3 4" opacity="0.5"/>`);
  for (const c of ORDER) {
    const sp = pulleys[c];
    const cs = st.cables[c] || {};
    const ax = sp.anchor[0], az = 270 - sp.anchor[2];
    const lx = pose[0] + sp.lug[0], lz = 270 - (pose[2] + sp.lug[2]);
    const col = cableColor(cs.status);
    const w = cs.status === 'pulling' || cs.status === 'tightening' ? 3.2 : 1.7;
    sideLines.push(`<line x1="${ax}" y1="${az}" x2="${lx}" y2="${lz}" stroke="${col}" stroke-width="${w}" opacity="0.88"/>`);
    sideLines.push(`<circle cx="${ax}" cy="${az}" r="4.5" fill="#0f172a" stroke="${col}" stroke-width="2"/>`);
  }
  sideLines.push(`<rect x="${pose[0] - hx}" y="${270 - (pose[2] + 8)}" width="${hx * 2}" height="16" rx="4" fill="rgba(56,189,248,0.22)" stroke="#38bdf8" stroke-width="2"/>`);
  sideLines.push(`<text x="0" y="292" fill="#64748b" font-size="11" text-anchor="middle">Desk (Z = 0 mm) · Top Hooks (Z = 270 mm)</text>`);
  $('svgSide').innerHTML = sideLines.join('');
}

function drawSgChart() {
  const canvas = $('sgChart');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Background grid
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  for (let yVal = 0; yVal <= 300; yVal += 60) {
    const y = H - 16 - (yVal / 300) * (H - 28);
    ctx.beginPath(); ctx.moveTo(34, y); ctx.lineTo(W - 8, y); ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '11px Consolas, monospace';
    ctx.fillText(String(yVal), 4, y + 4);
  }

  const mapY = (v) => H - 16 - (Math.max(0, Math.min(300, v)) / 300) * (H - 28);

  // Threshold dashed line
  if (sgMeta.threshold != null) {
    const ty = mapY(sgMeta.threshold);
    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(34, ty); ctx.lineTo(W - 8, ty); ctx.stroke();
    ctx.fillStyle = '#fca5a5';
    ctx.fillText(`Thresh ${sgMeta.threshold}`, W - 86, Math.max(14, ty - 4));
    ctx.restore();
  }

  // Adaptive baseline line
  if (sgMeta.baseline != null) {
    const by = mapY(sgMeta.baseline);
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(34, by); ctx.lineTo(W - 8, by); ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(`Base ${sgMeta.baseline}`, W - 86, Math.max(14, by - 4));
    ctx.restore();
  }

  if (sgPoints.length > 1) {
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    const n = sgPoints.length;
    for (let i = 0; i < n; i++) {
      const x = 36 + (i / Math.max(1, n - 1)) * (W - 48);
      const y = mapY(sgPoints[i].sg);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const last = sgPoints.length ? sgPoints[sgPoints.length - 1].sg : null;
  $('sgMeta').textContent = sgMeta.corner
    ? `M${sgMeta.motorId} (${sgMeta.corner}) · SG=${last ?? '---'} · Thresh=${sgMeta.threshold} · Base=${sgMeta.baseline ?? '---'}`
    : 'Idle — start zeroing to stream SG_RESULT';
}

function renderTable(st) {
  const tbody = $('cableTableBody');
  const rows = [];
  ORDER.forEach((corner, idx) => {
    const c = st.cables[corner];
    if (!c) return;
    const isActive = st.activeCorner === corner;
    const sgText = c.sgTrip != null
      ? `<b>${c.sgTrip}</b>${c.sgBaseline != null ? ` / ${c.sgBaseline}` : ''}`
      : (c.sgNow != null ? String(c.sgNow) : '—');
    rows.push(`
      <tr class="${isActive ? 'active-row' : ''}">
        <td>${idx + 1}</td>
        <td><b>M${c.motorId}</b></td>
        <td><b>${corner}</b></td>
        <td>B${c.board} · ${c.port || '—'} ch${c.ch}</td>
        <td class="${c.uartOnline ? 'uart-ok' : 'uart-off'}">${c.uartOnline ? `OK 1/${c.mres}` : 'OFF'}</td>
        <td><input class="thr-input" data-corner="${corner}" type="number" min="10" max="300" value="${c.sgThresh}" ${st.running ? 'disabled' : ''}/></td>
        <td>${sgText}</td>
        <td>${c.pulledToHookMm != null ? `${c.pulledToHookMm.toFixed(1)} mm` : '—'}</td>
        <td><b>${c.lengthMm != null ? `${c.lengthMm.toFixed(1)} mm` : '—'}</b></td>
        <td>${c.centerTargetMm != null ? `${c.centerTargetMm.toFixed(1)} mm` : '—'}</td>
        <td>${c.tightenTrimMm ? `${c.tightenTrimMm > 0 ? '+' : ''}${c.tightenTrimMm.toFixed(1)} mm` : '—'}</td>
        <td><span class="badge ${c.status}">${c.status}${c.held ? ' · HELD' : ''}</span></td>
        <td><button class="btn btn-ghost btn-sm" data-test-corner="${corner}" ${st.running ? 'disabled' : ''}>Test Zero</button></td>
      </tr>
    `);
  });
  tbody.innerHTML = rows.join('');

  tbody.querySelectorAll('.thr-input').forEach((inp) => {
    inp.addEventListener('change', async () => {
      const corner = inp.dataset.corner;
      const val = Number(inp.value);
      try { await api('/api/config', { sgThreshByCorner: { [corner]: val } }); } catch (e) { alert(e.message); }
    });
  });

  tbody.querySelectorAll('[data-test-corner]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const corner = btn.dataset.testCorner;
      sgPoints = [];
      try { await api('/api/calibrate/corner', { corner }); } catch (e) { alert(e.message); }
    });
  });
}

function renderLogs(logs) {
  const box = $('logBox');
  box.innerHTML = (logs || []).map((l) =>
    `<div class="log-line ${l.level}">[${l.at.slice(11, 19)}] ${l.msg.replace(/</g, '&lt;')}</div>`
  ).join('');
  box.scrollTop = box.scrollHeight;
}

function syncConfigInputs(cfg) {
  if (!cfg || dirtyConfig) return;
  $('cfgPullRate').value = cfg.pullRateHz;
  $('cfgPullIrun').value = cfg.pullIrun;
  $('cfgIhold').value = cfg.ihold;
  $('cfgHookOffset').value = cfg.hookOffsetMm;
  $('cfgSlackMargin').value = cfg.slackMarginMm;
  $('cfgCenterZ').value = cfg.centerPos ? cfg.centerPos[2] : 132.5;
  $('cfgTightenRounds').value = cfg.tightenRounds;
  $('cfgAdaptiveRatio').value = cfg.adaptiveDropRatio;
  $('cfgAdaptiveSg').checked = Boolean(cfg.adaptiveSg);
  $('cfgImuLevel').checked = Boolean(cfg.imuLevel);
}

function readConfigInputs() {
  return {
    pullRateHz: Number($('cfgPullRate').value),
    pullIrun: Number($('cfgPullIrun').value),
    ihold: Number($('cfgIhold').value),
    hookOffsetMm: Number($('cfgHookOffset').value),
    slackMarginMm: Number($('cfgSlackMargin').value),
    centerPos: [0, 0, Number($('cfgCenterZ').value)],
    tightenRounds: Number($('cfgTightenRounds').value),
    adaptiveDropRatio: Number($('cfgAdaptiveRatio').value),
    adaptiveSg: $('cfgAdaptiveSg').checked,
    imuLevel: $('cfgImuLevel').checked,
  };
}

function renderState(st) {
  appState = st;
  const dot = $('statusDot');
  dot.className = 'brand-dot ' + (st.running ? 'running' : st.phase === 'error' ? 'error' : st.connected ? 'connected' : '');

  $('btnModeLive').classList.toggle('active', st.mode === 'LIVE');
  $('btnModeSim').classList.toggle('active', st.mode === 'SIM');
  $('btnModeLive').disabled = st.connected || st.running;
  $('btnModeSim').disabled = st.connected || st.running;

  $('btnConnect').disabled = st.connected || st.running;
  $('btnDisconnect').disabled = !st.connected || st.running;
  $('btnStartFull').disabled = st.running;
  $('btnCenterOnly').disabled = st.running || !st.connected || !st.allZeroed;
  $('btnTightenOnly').disabled = st.running || !st.connected;
  $('btnHoldAll').disabled = st.running || !st.connected;
  $('btnFreeAll').disabled = st.running || !st.connected;

  const pill = $('phasePill');
  pill.textContent = st.phase || 'idle';
  pill.className = 'phase-pill ' + (st.phase || '');
  $('statusMsg').textContent = st.message || '';

  const imu = st.imu || {};
  const imuEl = $('imuPill');
  imuEl.className = 'imu-pill ' + (imu.online ? 'online' : '');
  imuEl.textContent = imu.online
    ? `IMU: Roll ${imu.rollDeg}° · Pitch ${imu.pitchDeg}°`
    : 'IMU: offline (kinematic level)';

  const p = st.poseMm || [0, 0, 132.5];
  const r = st.rotDeg || [0, 0, 0];
  $('poseReadout').textContent = `Pose: [${p[0].toFixed(1)}, ${p[1].toFixed(1)}, ${p[2].toFixed(1)}] mm · Rot: [${r[0].toFixed(1)}°, ${r[1].toFixed(1)}°, ${r[2].toFixed(1)}°]`;

  if (st.liveSg && st.liveSg.corner) {
    sgMeta = {
      corner: st.liveSg.corner,
      motorId: st.liveSg.motorId,
      threshold: st.liveSg.threshold,
      baseline: st.liveSg.baseline,
    };
    if (Array.isArray(st.liveSg.samples) && st.liveSg.samples.length >= sgPoints.length) {
      sgPoints = st.liveSg.samples.slice();
    }
  }
  drawSgChart();
  renderSchematics(st);
  renderTable(st);
  renderLogs(st.logs);
  syncConfigInputs(st.config);
}

['cfgPullRate', 'cfgPullIrun', 'cfgIhold', 'cfgHookOffset', 'cfgSlackMargin', 'cfgCenterZ', 'cfgTightenRounds', 'cfgAdaptiveRatio', 'cfgAdaptiveSg', 'cfgImuLevel']
  .forEach((id) => $(id).addEventListener('input', () => { dirtyConfig = true; }));

$('btnModeLive').addEventListener('click', async () => {
  try { await api('/api/config', { sim: false }); } catch (e) { alert(e.message); }
});
$('btnModeSim').addEventListener('click', async () => {
  try { await api('/api/config', { sim: true }); } catch (e) { alert(e.message); }
});
$('btnConnect').addEventListener('click', async () => {
  try { await api('/api/connect', {}); } catch (e) { alert(e.message); }
});
$('btnDisconnect').addEventListener('click', async () => {
  try { await api('/api/disconnect', {}); } catch (e) { alert(e.message); }
});
$('btnEstop').addEventListener('click', async () => {
  try { await api('/api/estop', {}); } catch {}
});
$('btnApplyCfg').addEventListener('click', async () => {
  try {
    await api('/api/config', readConfigInputs());
    dirtyConfig = false;
  } catch (e) { alert(e.message); }
});
$('btnStartFull').addEventListener('click', async () => {
  sgPoints = [];
  dirtyConfig = false;
  try { await api('/api/calibrate/start', readConfigInputs()); } catch (e) { alert(e.message); }
});
$('btnCenterOnly').addEventListener('click', async () => {
  try { await api('/api/center', {}); } catch (e) { alert(e.message); }
});
$('btnTightenOnly').addEventListener('click', async () => {
  sgPoints = [];
  try { await api('/api/tighten', {}); } catch (e) { alert(e.message); }
});
$('btnHoldAll').addEventListener('click', async () => {
  try { await api('/api/hold', { on: true }); } catch (e) { alert(e.message); }
});
$('btnFreeAll').addEventListener('click', async () => {
  try { await api('/api/hold', { on: false }); } catch (e) { alert(e.message); }
});

// Spacebar = Emergency Stop anywhere (unless typing inside an input)
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
    e.preventDefault();
    api('/api/estop', {}).catch(() => {});
  }
});

// Connect SSE stream
const ev = new EventSource('/api/events');
ev.addEventListener('state', (e) => renderState(JSON.parse(e.data)));
ev.addEventListener('sg', (e) => {
  const s = JSON.parse(e.data);
  if (sgMeta.corner !== s.corner) sgPoints = [];
  sgMeta = { corner: s.corner, motorId: s.motorId, threshold: s.threshold, baseline: s.baseline };
  sgPoints.push({ t: s.t, sg: s.sg });
  if (sgPoints.length > 260) sgPoints.shift();
  drawSgChart();
});
ev.addEventListener('log', (e) => {
  const l = JSON.parse(e.data);
  const box = $('logBox');
  const div = document.createElement('div');
  div.className = `log-line ${l.level}`;
  div.textContent = `[${l.at.slice(11, 19)}] ${l.msg}`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
});
