'use strict';

const $ = (id) => document.getElementById(id);
let curState = null;

async function api(path, body = null) {
  const opts = body !== null
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET' };
  const r = await fetch(path, opts);
  const d = await r.json();
  if (!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

function fmtUsd(v) {
  const n = Number(v) || 0;
  if (n === 0) return '$0.00000';
  return n < 0.01 ? `$${n.toFixed(5)}` : `$${n.toFixed(4)}`;
}

function renderUsage(u) {
  if (!u) return;
  $('costPill').textContent = `Session: ${fmtUsd(u.totalUsd)} (${u.calls} steps)`;
  $('costTotals').textContent = `${u.calls} calls · ${u.totalTokens} tok · ${fmtUsd(u.totalUsd)}`;
  const tl = Array.isArray(u.timeline) ? u.timeline : [];
  $('costTimeline').innerHTML = tl.length
    ? tl.slice(-24).map((e) => `
        <div class="ct-chip">
          <div><b>${e.label}</b></div>
          <div><span class="ct-cost">${fmtUsd(e.costUsd)}</span> (Σ ${fmtUsd(e.cumUsd)})</div>
          <div class="muted">${e.totalTokens}t · ${e.latencyMs}ms</div>
        </div>
      `).join('')
    : '<span class="muted">No Muse Ember calls yet in this session.</span>';

  const canvas = $('costChart');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const padL = 62, padR = 16, padT = 14, padB = 20;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const maxCum = Math.max(0.0001, ...tl.map((e) => e.cumUsd || 0));
  const maxStep = Math.max(0.0001, ...tl.map((e) => e.costUsd || 0));

  ctx.strokeStyle = '#1e293b';
  for (let i = 0; i <= 3; i++) {
    const y = padT + (i / 3) * plotH;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '11px Consolas, monospace';
    ctx.fillText(fmtUsd(maxCum * (1 - i / 3)), 4, y + 4);
  }
  if (!tl.length) return;
  const n = tl.length;
  const barW = Math.max(8, Math.min(28, (plotW / Math.max(1, n)) * 0.55));
  const xAt = (i) => padL + (n === 1 ? plotW * 0.5 : (i / (n - 1)) * plotW);

  tl.forEach((e, i) => {
    const x = xAt(i);
    const bh = e.costUsd > 0 ? Math.max(5, (e.costUsd / maxStep) * (plotH * 0.85)) : 4;
    ctx.fillStyle = 'rgba(167,139,250,0.75)';
    ctx.fillRect(x - barW / 2, padT + plotH - bh, barW, bh);
    ctx.fillStyle = '#64748b';
    ctx.font = '10px Consolas, monospace';
    ctx.fillText(`#${e.seq}`, x - 8, H - 5);
  });

  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  tl.forEach((e, i) => {
    const x = xAt(i);
    const y = padT + plotH - (e.cumUsd / maxCum) * plotH;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function render(st) {
  curState = st;
  $('statusDot').className = 'dot ' + (st.running ? 'run' : st.phase === 'ERROR' ? 'err' : st.rigConnected ? 'ok' : '');
  $('btnSim').classList.toggle('active', st.mode === 'SIM');
  $('btnLive').classList.toggle('active', st.mode === 'LIVE');
  $('btnSim').disabled = st.running;
  $('btnLive').disabled = st.running;
  $('btnStart').disabled = st.running;
  $('btnStep').disabled = st.running;
  $('btnStop').disabled = !st.running;

  const pp = $('phasePill');
  pp.textContent = st.phase;
  pp.className = 'pill ' + (st.phase === 'DONE' ? 'ok' : st.phase === 'ERROR' ? 'err' : st.running ? 'warn' : '');

  const up = $('uniformPill');
  up.textContent = st.uniformSettingsOk ? '8/8 Drivers Identical ✓ (1/8 · I=16 · Stealth)' : st.uniformSummary;
  up.className = 'pill ' + (st.uniformSettingsOk ? 'ok' : 'warn');

  const imu = st.phone?.imu || {};
  $('imuPill').textContent = `IMU (${st.phone?.imuSource || 'sim'}): Roll ${(imu.roll ?? 0).toFixed(1)}° · Pitch ${(imu.pitch ?? 0).toFixed(1)}°`;
  $('imuPill').className = 'pill ' + (st.phone?.imuOnline ? 'ok' : '');

  const wlanUrl = st.phone?.wlanUrl;
  if (wlanUrl) {
    const fb = st.phone?.tunnelUrl ? ` · <a href="${st.phone.tunnelUrl}" target="_blank">HTTPS</a>` : '';
    $('phoneLink').innerHTML = `WLAN Phone: <a href="${wlanUrl}" target="_blank"><b>${wlanUrl}</b></a>${fb}`;
  }

  if (document.activeElement !== $('goalInput')) $('goalInput').value = st.userGoal || '';
  if (st.config) {
    if ($('selModel') && st.config.model) $('selModel').value = st.config.model;
    if ($('selEffort') && st.config.reasoningEffort) $('selEffort').value = st.config.reasoningEffort;
    $('selMaxStep').value = String(st.config.maxStepMm);
    $('selFeed').value = String(st.config.feedMmS);
    $('chkCam').checked = Boolean(st.config.sendCamera);
    if (document.activeElement !== $('sldTension')) $('sldTension').value = String(st.config.targetTensionPct);
    const tp = Math.round(st.config.targetTensionPct);
    const tsg = Math.round(200 - (tp / 100) * 140);
    $('tensionTargetLabel').textContent = `${tp}% · SG ${tsg} (${tp < 30 ? 'Soft' : tp > 70 ? 'Tight' : 'Snug'})`;
  }

  const ag = st.agent || {};
  $('agentMeta').textContent = `${ag.stepCount} step(s) · ${ag.lastLatencyMs ?? '—'} ms`;
  $('lastThought').textContent = ag.lastThought || '—';
  $('lastCmd').textContent = ag.lastAction ? JSON.stringify(ag.lastAction) : '—';

  const ts = st.tensionSummary || {};
  $('gAvgT').textContent = ts.avgPct != null ? `${ts.avgPct}%` : '—';
  $('gSpread').textContent = ts.spreadPct != null ? `${ts.spreadPct}%` : '—';
  $('gLat').textContent = ag.lastLatencyMs != null ? `${ag.lastLatencyMs} ms` : '—';
  $('gCam').textContent = ag.lastHasImage ? 'YES' : (st.phone?.camOnline ? 'READY' : 'OFF');

  $('camCap').textContent = `Camera: ${st.phone?.camSource || 'none'} (${st.phone?.camFps || 0} fps)`;
  const kb = $('keyBadge');
  kb.textContent = st.keySet ? 'OpenRouter: SET' : 'OpenRouter: MISSING';
  kb.className = 'kbadge ' + (st.keySet ? 'set' : '');

  const targetPct = Math.round(st.config?.targetTensionPct ?? 50);
  $('motorsGrid').innerHTML = (st.motors || []).map((m) => {
    const mCls = m.manualDir > 0 ? 'manual-in' : m.manualDir < 0 ? 'manual-out' : (m.lastMm > 0 ? 'moved-in' : m.lastMm < 0 ? 'moved-out' : '');
    const lastTxt = m.manualDir > 0 ? 'MANUAL IN' : m.manualDir < 0 ? 'MANUAL OUT' : (m.lastMm > 0 ? `IN +${m.lastMm}mm` : m.lastMm < 0 ? `OUT ${m.lastMm}mm` : 'HOLD');
    const lastCls = m.manualDir > 0 || m.lastMm > 0 ? 'in' : m.manualDir < 0 || m.lastMm < 0 ? 'out' : 'hold';
    const tPct = m.tensionPct;
    const tCls = tPct == null ? '' : (tPct < targetPct - 14 ? 'loose' : tPct > targetPct + 14 ? 'tight' : '');
    const faults = ['otpw', 'ot', 's2ga', 's2gb', 'ola', 'olb'].filter((f) => m[f]);
    return `
      <div class="mcard ${mCls}">
        <div class="m-top"><span>[${m.id}] ${m.corner}</span><span>${m.held ? 'HELD' : 'FREE'}</span></div>
        <div class="m-last ${lastCls}">${lastTxt}</div>
        <div class="m-sub">${m.uart} · 1/${m.mres} · I=${m.irun}/${m.ihold} · dir=${m.reelDir > 0 ? '+1' : '-1'}${faults.length ? ' · ⚠' + faults.join(',') : ''}</div>
        <div class="m-sub">${tPct != null ? `T=${tPct}% (SG ${m.sgResult})` : 'T=unprobed'}</div>
        <div class="tbar">
          <div class="tbar-fill ${tCls}" style="width:${tPct != null ? tPct : 0}%"></div>
          <div class="tbar-tgt" style="left:${targetPct}%"></div>
        </div>
        <div class="m-jog">
          <button data-jog-id="${m.id}" data-jog-dir="1">IN [${m.id}]</button>
          <button data-jog-id="${m.id}" data-jog-dir="-1">OUT [⇧${m.id}]</button>
        </div>
        <div class="m-dir-row">
          <button data-test-in="${m.id}" title="Gentle +3 mm IN test pulse to verify spool winds IN">Test +3mm IN</button>
          <button data-flip-dir="${m.id}" title="Flip reelDir in boards.json and apply live immediately">Flip Dir (${m.reelDir > 0 ? '+1' : '-1'})</button>
        </div>
      </div>
    `;
  }).join('');

  $('motorsGrid').querySelectorAll('[data-jog-id]').forEach((btn) => {
    const id = Number(btn.dataset.jogId);
    const dir = Number(btn.dataset.jogDir);
    const startB = (e) => { e.preventDefault(); pointerJogDirs[id] = dir; syncManualDirs(true); };
    const stopB = () => { if (pointerJogDirs[id]) { delete pointerJogDirs[id]; syncManualDirs(true); } };
    btn.addEventListener('pointerdown', startB);
    btn.addEventListener('pointerup', stopB);
    btn.addEventListener('pointerleave', stopB);
    btn.addEventListener('pointercancel', stopB);
  });

  $('motorsGrid').querySelectorAll('[data-test-in]').forEach((btn) => {
    btn.addEventListener('click', () => api('/api/motor/test-in', { motorId: Number(btn.dataset.testIn), mm: 3.0 }).catch((e) => alert(e.message)));
  });

  $('motorsGrid').querySelectorAll('[data-flip-dir]').forEach((btn) => {
    btn.addEventListener('click', () => api('/api/motor/flip-dir', { motorId: Number(btn.dataset.flipDir) }).catch((e) => alert(e.message)));
  });

  renderUsage(st.usage);

  const logBox = $('logBox');
  logBox.innerHTML = (st.logs || []).map((l) =>
    `<div class="log-line ${l.level}">[${l.at.slice(11, 19)}] ${l.msg.replace(/</g, '&lt;')}</div>`
  ).join('');
  logBox.scrollTop = logBox.scrollHeight;
}

// Controls
document.querySelectorAll('.chip').forEach((b) => b.addEventListener('click', () => {
  $('goalInput').value = b.dataset.goal;
  api('/api/config', { userGoal: b.dataset.goal }).catch(() => {});
}));
$('btnSim').addEventListener('click', () => api('/api/mode', { mode: 'SIM' }).catch((e) => alert(e.message)));
$('btnLive').addEventListener('click', () => api('/api/mode', { mode: 'LIVE' }).catch((e) => alert(e.message)));
$('btnFree').addEventListener('click', () => api('/api/hold', { on: false }).catch((e) => alert(e.message)));
$('btnMarkCenter').addEventListener('click', () => api('/api/mark-center', {}).catch((e) => alert(e.message)));
$('btnProbe').addEventListener('click', () => api('/api/tension/probe', {}).catch((e) => alert(e.message)));
$('btnEstop').addEventListener('click', () => api('/api/estop', {}).catch(() => {}));
$('btnResetCost').addEventListener('click', () => api('/api/usage/reset', {}).catch(() => {}));

$('selModel').addEventListener('change', () => api('/api/config', { model: $('selModel').value }).catch((e) => alert(e.message)));
$('selEffort').addEventListener('change', () => api('/api/config', { reasoningEffort: $('selEffort').value }).catch((e) => alert(e.message)));
$('selMaxStep').addEventListener('change', () => api('/api/config', { maxStepMm: Number($('selMaxStep').value) }).catch((e) => alert(e.message)));
$('selFeed').addEventListener('change', () => api('/api/config', { feedMmS: Number($('selFeed').value) }).catch((e) => alert(e.message)));
$('chkCam').addEventListener('change', () => api('/api/config', { sendCamera: $('chkCam').checked }).catch((e) => alert(e.message)));
$('sldTension').addEventListener('input', () => {
  const tp = Number($('sldTension').value);
  const tsg = Math.round(200 - (tp / 100) * 140);
  $('tensionTargetLabel').textContent = `${tp}% · SG ${tsg} (${tp < 30 ? 'Soft' : tp > 70 ? 'Tight' : 'Snug'})`;
});
$('sldTension').addEventListener('change', () => api('/api/config', { targetTensionPct: Number($('sldTension').value) }).catch((e) => alert(e.message)));

$('btnStart').addEventListener('click', () => api('/api/run/start', { userGoal: $('goalInput').value, targetTensionPct: Number($('sldTension').value) }).catch((e) => alert(e.message)));
$('btnStep').addEventListener('click', () => api('/api/run/step', { userGoal: $('goalInput').value }).catch((e) => alert(e.message)));
$('btnStop').addEventListener('click', () => api('/api/run/stop', {}).catch(() => {}));
$('btnSaveKey').addEventListener('click', async () => {
  const k = $('inpOrKey').value.trim();
  if (!k) return alert('Paste OPENROUTER_API_KEY first.');
  try { await api('/api/keys', { openRouterKey: k }); $('inpOrKey').value = ''; } catch (e) { alert(e.message); }
});

// Keyboard manual motor jogging: 1..8 IN, Shift+1..8 OUT, Space = E-Stop
const heldDigits = new Set();
const pointerJogDirs = {};
let shiftHeld = false;
let manualHeartbeat = null;
let lastSig = '';

function motorIdFromCode(code) {
  if (/^Digit[1-8]$/.test(code)) return Number(code.slice(5));
  if (/^Numpad[1-8]$/.test(code)) return Number(code.slice(6));
  return null;
}

function buildManualDirs() {
  const dirs = {};
  const d = shiftHeld ? -1 : 1;
  for (const id of heldDigits) dirs[id] = d;
  for (const [id, v] of Object.entries(pointerJogDirs)) if (v) dirs[id] = v;
  return dirs;
}

function syncManualDirs(force = false) {
  if (curState && curState.running) return;
  const dirs = buildManualDirs();
  const feedMmS = Number($('selManualFeed')?.value || 18);
  const sig = JSON.stringify(dirs) + '@' + feedMmS;
  if (!force && sig === lastSig) return;
  lastSig = sig;
  api('/api/manual/dirs', { dirs, feedMmS }).catch(() => {});
  if (Object.keys(dirs).length > 0 && !manualHeartbeat) {
    manualHeartbeat = setInterval(() => {
      const cur = buildManualDirs();
      if (!Object.keys(cur).length) { clearInterval(manualHeartbeat); manualHeartbeat = null; return; }
      api('/api/manual/dirs', { dirs: cur, feedMmS: Number($('selManualFeed')?.value || 18) }).catch(() => {});
    }, 240);
  } else if (!Object.keys(dirs).length && manualHeartbeat) {
    clearInterval(manualHeartbeat);
    manualHeartbeat = null;
  }
}

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    heldDigits.clear();
    for (const k of Object.keys(pointerJogDirs)) delete pointerJogDirs[k];
    lastSig = '';
    api('/api/estop', {}).catch(() => {});
    return;
  }
  if (e.key === 'Shift') {
    if (!shiftHeld) { shiftHeld = true; if (heldDigits.size) syncManualDirs(true); }
    return;
  }
  const mid = motorIdFromCode(e.code);
  if (mid != null) {
    e.preventDefault();
    shiftHeld = e.shiftKey;
    if (!heldDigits.has(mid)) { heldDigits.add(mid); syncManualDirs(true); }
  }
});

window.addEventListener('keyup', (e) => {
  if (e.key === 'Shift') {
    if (shiftHeld) { shiftHeld = false; if (heldDigits.size) syncManualDirs(true); }
    return;
  }
  const mid = motorIdFromCode(e.code);
  if (mid != null && heldDigits.has(mid)) { e.preventDefault(); heldDigits.delete(mid); syncManualDirs(true); }
});

window.addEventListener('blur', () => {
  if (heldDigits.size || Object.keys(pointerJogDirs).length) {
    heldDigits.clear();
    for (const k of Object.keys(pointerJogDirs)) delete pointerJogDirs[k];
    shiftHeld = false;
    syncManualDirs(true);
  }
});

setInterval(() => {
  const img = $('camImg');
  if (img) img.src = `/api/frame.jpg?t=${Date.now()}`;
}, 1200);

const ev = new EventSource('/api/events');
ev.addEventListener('state', (e) => render(JSON.parse(e.data)));
ev.addEventListener('log', (e) => {
  const l = JSON.parse(e.data);
  const box = $('logBox');
  const div = document.createElement('div');
  div.className = `log-line ${l.level}`;
  div.textContent = `[${l.at.slice(11, 19)}] ${l.msg}`;
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
});
