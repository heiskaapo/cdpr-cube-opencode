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

function render(st) {
  curState = st;
  const dot = $('statusDot');
  dot.className = 'dot ' + (st.running ? 'run' : st.phase === 'ERROR' ? 'err' : st.rigConnected ? 'ok' : '');

  $('btnSim').classList.toggle('active', st.mode === 'SIM');
  $('btnLive').classList.toggle('active', st.mode === 'LIVE');
  $('btnSim').disabled = st.running;
  $('btnLive').disabled = st.running;

  const armBtn = $('btnArm');
  armBtn.hidden = st.mode !== 'LIVE';
  armBtn.textContent = st.armed ? 'LIVE ARMED' : 'ARM LIVE';
  armBtn.classList.toggle('armed', st.armed);

  $('btnStart').disabled = st.running;
  $('btnStop').disabled = !st.running;
  $('btnReplan').disabled = st.running;
  $('btnStep').disabled = st.running;

  const pp = $('phasePill');
  pp.textContent = st.phase;
  pp.className = 'pill ' + (st.phase === 'DONE' ? 'ok' : st.phase === 'ERROR' ? 'err' : st.running ? 'warn' : '');

  const ap = $('anchorPill');
  if (st.startAnchor?.marked) {
    const si = st.startAnchor.startImu || {};
    ap.textContent = `Start Anchored @ center (IMU ${si.roll ?? 0}°/${si.pitch ?? 0}°)`;
    ap.className = 'pill ok';
  } else {
    ap.textContent = 'Start: hand-tension center & click Mark Tensioned Center';
    ap.className = 'pill muted-pill';
  }

  const imu = st.phone?.imu || {};
  $('imuPill').textContent = `IMU (${st.phone?.imuSource || 'sim'}): Roll ${(imu.roll ?? 0).toFixed(1)}° · Pitch ${(imu.pitch ?? 0).toFixed(1)}°`;
  $('imuPill').className = 'pill ' + (st.phone?.imuOnline ? 'ok' : '');

  const pose = st.poseMm || [0, 0, 132.5];
  $('posePill').textContent = `Pose: [${pose[0].toFixed(1)}, ${pose[1].toFixed(1)}, ${pose[2].toFixed(1)}] mm`;

  const wlanUrl = st.phone?.wlanUrl || st.phone?.localUrl;
  if (wlanUrl) {
    const fallback = st.phone?.tunnelUrl ? ` · <a href="${st.phone.tunnelUrl}" target="_blank" title="HTTPS fallback if phone blocks HTTP camera">HTTPS</a>` : '';
    $('phoneLink').innerHTML = `WLAN Phone: <a href="${wlanUrl}" target="_blank"><b>${wlanUrl}</b></a>${fallback}`;
  } else {
    $('phoneLink').textContent = st.phone?.hubOnline ? 'Phone Hub :8789 online' : 'Phone Hub offline';
  }

  renderUsageCost(st.usage);

  if (document.activeElement !== $('goalInput')) $('goalInput').value = st.userGoal || '';
  if (st.config) {
    $('selS1').value = st.config.system1Engine;
    $('selS2').value = st.config.system2Engine;
    if ($('selMaxStep') && st.config.maxStepMm != null) $('selMaxStep').value = String(st.config.maxStepMm);
    if ($('sldTension') && st.config.targetTensionPct != null && document.activeElement !== $('sldTension')) {
      $('sldTension').value = String(st.config.targetTensionPct);
    }
    const tp = Math.round(st.config.targetTensionPct ?? 50);
    const tsg = Math.round(200 - (tp / 100) * 140);
    const tag = tp < 30 ? 'Soft' : tp > 70 ? 'Tight' : 'Snug';
    if ($('tensionTargetLabel')) $('tensionTargetLabel').textContent = `${tp}% · SG ${tsg} (${tag})`;
  }

  // System 1
  const s1 = st.system1 || {};
  $('s1Meta').textContent = s1.replanCount
    ? `${s1.replanCount} plan(s) · ${s1.lastLatencyMs ?? '—'} ms · ${s1.lastEngine || ''}`
    : 'Idle';
  const plan = s1.activePlan;
  if (plan) {
    $('planSummary').textContent = plan.planSummary || '—';
    $('subgoalDesc').textContent = `${plan.subgoalId}: ${plan.subgoalDescription}`;
    $('subgoalTarget').textContent = `Pos [${plan.targetPoseMm.join(', ')}] mm · Rot [${plan.targetRotDeg.join('°, ')}°] · replan every ${plan.controlParams.maxTicksBeforeReplan} ticks`;
    const qs = plan.decisionQuestions || {};
    $('qCount').textContent = String(Object.keys(qs).length);
    $('questionsPreview').textContent = JSON.stringify(qs, null, 2);
  } else {
    $('planSummary').textContent = '—';
    $('subgoalDesc').textContent = '—';
    $('subgoalTarget').textContent = '—';
    $('qCount').textContent = '0';
  }
  $('completedList').textContent = (s1.completedSubgoals && s1.completedSubgoals.length)
    ? s1.completedSubgoals.map((x) => x.subgoalId).join(' → ')
    : 'none';

  // System 2
  const s2 = st.system2 || {};
  $('s2Meta').textContent = `${s2.tickCount} ticks · streak ${s2.reachedStreak}/2`;
  const dec = s2.lastDecision;
  const tSum = st.tensionSummary || {};
  $('gGoal').textContent = dec ? `${Math.round(dec.goalReached.prob * 100)}%` : '—';
  $('gTension').textContent = tSum.avgPct != null
    ? `${tSum.avgPct}% (±${Math.round((tSum.spreadPct || 0) / 2)}%)`
    : (dec?.tensionBalanced ? `${Math.round(dec.tensionBalanced.prob * 100)}%` : '—');
  $('gScale').textContent = dec ? dec.stepScale.score.toFixed(2) : '—';
  $('gLatency').textContent = dec ? `${dec.latencyMs} ms` : '—';

  const targetPct = Math.round(st.config?.targetTensionPct ?? 50);
  $('motorsGrid').innerHTML = (st.motors || []).map((m) => {
    const mCls = m.manualDir > 0 ? 'manual-in' : m.manualDir < 0 ? 'manual-out' : m.choice;
    const label = m.manualDir > 0 ? 'MANUAL IN' : m.manualDir < 0 ? 'MANUAL OUT' : m.choice;
    const lblCls = m.manualDir > 0 ? 'reel_in' : m.manualDir < 0 ? 'let_out' : m.choice;
    const tPct = m.tensionPct;
    const tCls = tPct == null ? '' : (tPct < targetPct - 14 ? 'loose' : tPct > targetPct + 14 ? 'tight' : '');
    const tTxt = tPct != null ? `T=${tPct}% (SG ${m.sgResult})` : 'T=unprobed';
    return `
    <div class="mcard ${mCls}">
      <div class="m-top"><span>[${m.id}] ${m.corner}</span><span>${m.held ? 'HELD' : 'FREE'}</span></div>
      <div class="m-choice ${lblCls}">${label}</div>
      <div class="m-sub">Δ=${(m.combinedReelInMm ?? m.desiredReelInMm ?? 0) >= 0 ? '+' : ''}${(m.combinedReelInMm ?? m.desiredReelInMm ?? 0).toFixed(1)}mm · last=${m.lastMm >= 0 ? '+' : ''}${(m.lastMm || 0).toFixed(1)}mm</div>
      <div class="m-sub">${tTxt}</div>
      <div class="tbar" title="Cable tension vs target ${targetPct}%">
        <div class="tbar-fill ${tCls}" style="width:${tPct != null ? tPct : 0}%"></div>
        <div class="tbar-tgt" style="left:${targetPct}%"></div>
      </div>
      <div class="m-jog">
        <button class="in" data-jog-id="${m.id}" data-jog-dir="1" title="Hold or press [${m.id}]">IN [${m.id}]</button>
        <button class="out" data-jog-id="${m.id}" data-jog-dir="-1" title="Hold or press [Shift+${m.id}]">OUT [⇧${m.id}]</button>
      </div>
    </div>
  `;
  }).join('');

  $('motorsGrid').querySelectorAll('[data-jog-id]').forEach((btn) => {
    const id = Number(btn.dataset.jogId);
    const dir = Number(btn.dataset.jogDir);
    const startBtn = (e) => { e.preventDefault(); pointerJogDirs[id] = dir; syncManualDirs(true); };
    const stopBtn = () => { if (pointerJogDirs[id]) { delete pointerJogDirs[id]; syncManualDirs(true); } };
    btn.addEventListener('pointerdown', startBtn);
    btn.addEventListener('pointerup', stopBtn);
    btn.addEventListener('pointerleave', stopBtn);
    btn.addEventListener('pointercancel', stopBtn);
  });

  $('camCap').textContent = `Camera: ${st.phone?.camSource || 'none'} (${st.phone?.camFps || 0} fps)`;

  const orB = $('kOrBadge');
  orB.textContent = st.keys?.openRouterSet ? 'OpenRouter: SET' : 'OpenRouter: MISSING';
  orB.className = 'kbadge ' + (st.keys?.openRouterSet ? 'set' : '');
  const gemB = $('kGemBadge');
  gemB.textContent = st.keys?.geminiSet ? 'Gemini: SET' : 'Gemini: MISSING';
  gemB.className = 'kbadge ' + (st.keys?.geminiSet ? 'set' : '');

  const logBox = $('logBox');
  logBox.innerHTML = (st.logs || []).map((l) =>
    `<div class="log-line ${l.level}">[${l.at.slice(11, 19)}] ${l.msg.replace(/</g, '&lt;')}</div>`
  ).join('');
  logBox.scrollTop = logBox.scrollHeight;
}

document.querySelectorAll('.chip').forEach((btn) => {
  btn.addEventListener('click', async () => {
    $('goalInput').value = btn.dataset.goal;
    await api('/api/config', { userGoal: btn.dataset.goal }).catch(() => {});
  });
});

$('selS1').addEventListener('change', () => api('/api/config', { system1Engine: $('selS1').value }).catch((e) => alert(e.message)));
$('selS2').addEventListener('change', () => api('/api/config', { system2Engine: $('selS2').value }).catch((e) => alert(e.message)));
$('selMaxStep').addEventListener('change', () => api('/api/config', { maxStepMm: Number($('selMaxStep').value) }).catch((e) => alert(e.message)));
$('sldTension').addEventListener('input', () => {
  const tp = Number($('sldTension').value);
  const tsg = Math.round(200 - (tp / 100) * 140);
  const tag = tp < 30 ? 'Soft' : tp > 70 ? 'Tight' : 'Snug';
  $('tensionTargetLabel').textContent = `${tp}% · SG ${tsg} (${tag})`;
});
$('sldTension').addEventListener('change', () => api('/api/config', { targetTensionPct: Number($('sldTension').value) }).catch((e) => alert(e.message)));
$('btnProbeTension').addEventListener('click', () => api('/api/tension/probe', {}).catch((e) => alert(e.message)));

$('btnSim').addEventListener('click', () => api('/api/mode', { mode: 'SIM' }).catch((e) => alert(e.message)));
$('btnLive').addEventListener('click', () => api('/api/mode', { mode: 'LIVE' }).catch((e) => alert(e.message)));
$('btnArm').addEventListener('click', () => api('/api/arm', { armed: !(curState && curState.armed) }).catch((e) => alert(e.message)));
$('btnFree').addEventListener('click', () => api('/api/hold', { on: false }).catch((e) => alert(e.message)));
$('btnMarkCenter').addEventListener('click', () => api('/api/mark-center', {}).catch((e) => alert(e.message)));
$('btnEstop').addEventListener('click', () => api('/api/estop', {}).catch(() => {}));

$('btnStart').addEventListener('click', () =>
  api('/api/run/start', {
    userGoal: $('goalInput').value,
    system1Engine: $('selS1').value,
    system2Engine: $('selS2').value,
  }).catch((e) => alert(e.message))
);
$('btnReplan').addEventListener('click', () =>
  api('/api/run/plan', { userGoal: $('goalInput').value }).catch((e) => alert(e.message))
);
$('btnStep').addEventListener('click', () => api('/api/run/step', {}).catch((e) => alert(e.message)));
$('btnStop').addEventListener('click', () => api('/api/run/stop', {}).catch(() => {}));

$('btnSaveKeys').addEventListener('click', async () => {
  const openRouterKey = $('inpOrKey').value.trim();
  const geminiKey = $('inpGemKey').value.trim();
  if (!openRouterKey && !geminiKey) return alert('Paste at least one API key first.');
  try {
    await api('/api/keys', { openRouterKey: openRouterKey || undefined, geminiKey: geminiKey || undefined });
    $('inpOrKey').value = '';
    $('inpGemKey').value = '';
  } catch (e) { alert(e.message); }
});

function fmtUsd(v) {
  const n = Number(v) || 0;
  if (n === 0) return '$0.00000';
  if (n < 0.01) return `$${n.toFixed(5)}`;
  return `$${n.toFixed(4)}`;
}

function renderUsageCost(u) {
  if (!u) return;
  const totalCalls = (u.system1Calls || 0) + (u.system2Calls || 0);
  $('costPill').textContent = `Session: ${fmtUsd(u.totalUsd)} (S1 ${fmtUsd(u.system1Usd)} · S2 ${fmtUsd(u.system2Usd)})`;
  $('cTotal').textContent = fmtUsd(u.totalUsd);
  $('cCalls').textContent = `${totalCalls} call(s) since ${(u.sessionStartedAt || '').slice(11, 19)}`;
  $('cS1').textContent = fmtUsd(u.system1Usd);
  $('cS1Tok').textContent = `${u.system1Tokens?.total || 0} tok · ${u.system1Calls || 0} plan(s)`;
  $('cS2').textContent = fmtUsd(u.system2Usd);
  $('cS2Tok').textContent = `${u.system2Tokens?.total || 0} tok · ${u.system2Calls || 0} tick(s)`;
  $('cAvg').textContent = totalCalls ? fmtUsd(u.totalUsd / totalCalls) : '$0.00000';

  const tl = Array.isArray(u.timeline) ? u.timeline : [];
  $('costTimeline').innerHTML = tl.length
    ? tl.slice(-24).map((e) => `
        <div class="ct-chip ${e.system}">
          <div><b>#${e.seq} ${e.system}</b> ${e.label}</div>
          <div><span class="ct-cost">${fmtUsd(e.costUsd)}</span> (Σ ${fmtUsd(e.cumUsd)})</div>
          <div class="muted">${e.totalTokens}t · ${e.latencyMs}ms · ${e.pricingNote || (e.exact ? 'exact' : 'est')}</div>
        </div>
      `).join('')
    : '<span class="muted">No model calls recorded yet in this session.</span>';

  const canvas = $('costChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const padL = 62, padR = 16, padT = 16, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB;

  const maxCum = Math.max(0.0001, ...tl.map((e) => e.cumUsd || 0));
  const maxStep = Math.max(0.0001, ...tl.map((e) => e.costUsd || 0));

  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const y = padT + (i / 3) * plotH;
    ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '11px Consolas, monospace';
    ctx.fillText(fmtUsd(maxCum * (1 - i / 3)), 4, y + 4);
  }

  if (!tl.length) {
    ctx.fillStyle = '#64748b';
    ctx.font = '12px Segoe UI, sans-serif';
    ctx.fillText('Session timeline will plot System 1 (purple) & System 2 (cyan) step costs and cumulative USD here.', padL + 12, H / 2);
    return;
  }

  const n = tl.length;
  const barW = Math.max(6, Math.min(28, (plotW / Math.max(1, n)) * 0.6));
  const xAt = (idx) => padL + (n === 1 ? plotW * 0.5 : (idx / (n - 1)) * plotW);

  // Per-step bars (even $0 free/sim calls show a slim 3px baseline tick so timeline events stay visible!)
  tl.forEach((e, idx) => {
    const x = xAt(idx);
    const bh = e.costUsd > 0 ? Math.max(5, (e.costUsd / maxStep) * (plotH * 0.85)) : 4;
    ctx.fillStyle = e.system === 'S1' ? 'rgba(167,139,250,0.75)' : 'rgba(56,189,248,0.75)';
    ctx.fillRect(x - barW / 2, padT + plotH - bh, barW, bh);
    if (n <= 24 || idx % Math.ceil(n / 16) === 0 || idx === n - 1) {
      ctx.fillStyle = '#64748b';
      ctx.font = '10px Consolas, monospace';
      ctx.fillText(`#${e.seq}`, x - 8, H - 6);
    }
  });

  // Cumulative USD line
  ctx.strokeStyle = '#22c55e';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  tl.forEach((e, idx) => {
    const x = xAt(idx);
    const y = padT + plotH - (e.cumUsd / maxCum) * plotH;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

$('btnResetCost').addEventListener('click', () => api('/api/usage/reset', {}).catch(() => {}));

$('btnSimPerturb').addEventListener('click', () =>
  api('/api/config', { simTilt: { roll: 8.2, pitch: -6.1 } }).catch((e) => alert(e.message))
);

// Keyboard manual motor control:
//   Hold 1..8        -> Reel IN  (tighten) M1..M8
//   Hold Shift+1..8  -> Let OUT  (loosen)  M1..M8
// Uses e.code (Digit1..Digit8 / Numpad1..Numpad8) so Shift+1..8 works identically on Finnish & US layouts!
const heldDigits = new Set();
const pointerJogDirs = {};
let shiftHeld = false;
let manualHeartbeat = null;
let lastSentSig = '';

function motorIdFromKeyCode(code) {
  if (/^Digit[1-8]$/.test(code)) return Number(code.slice(5));
  if (/^Numpad[1-8]$/.test(code)) return Number(code.slice(6));
  return null;
}

function buildActiveManualDirs() {
  const dirs = {};
  const keyDir = shiftHeld ? -1 : 1;
  for (const id of heldDigits) dirs[id] = keyDir;
  for (const [id, d] of Object.entries(pointerJogDirs)) {
    if (d) dirs[id] = d;
  }
  return dirs;
}

function syncManualDirs(force = false) {
  if (curState && curState.running) return;
  const dirs = buildActiveManualDirs();
  const keys = Object.keys(dirs);
  const feedMmS = Number($('selManualFeed')?.value || 18);
  const sig = JSON.stringify(dirs) + '@' + feedMmS;
  if (!force && sig === lastSentSig) return;
  lastSentSig = sig;

  api('/api/manual/dirs', { dirs, feedMmS }).catch(() => {});

  if (keys.length > 0 && !manualHeartbeat) {
    manualHeartbeat = setInterval(() => {
      const curDirs = buildActiveManualDirs();
      if (Object.keys(curDirs).length === 0) {
        clearInterval(manualHeartbeat);
        manualHeartbeat = null;
        return;
      }
      api('/api/manual/dirs', { dirs: curDirs, feedMmS: Number($('selManualFeed')?.value || 18) }).catch(() => {});
    }, 240);
  } else if (keys.length === 0 && manualHeartbeat) {
    clearInterval(manualHeartbeat);
    manualHeartbeat = null;
  }
}

function isTypingTarget(el) {
  return Boolean(el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

window.addEventListener('keydown', (e) => {
  if (isTypingTarget(document.activeElement)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    heldDigits.clear();
    for (const k of Object.keys(pointerJogDirs)) delete pointerJogDirs[k];
    lastSentSig = '';
    api('/api/estop', {}).catch(() => {});
    return;
  }
  if (e.key === 'Shift') {
    if (!shiftHeld) {
      shiftHeld = true;
      if (heldDigits.size > 0) syncManualDirs(true);
    }
    return;
  }
  const mid = motorIdFromKeyCode(e.code);
  if (mid != null) {
    e.preventDefault();
    shiftHeld = e.shiftKey;
    if (!heldDigits.has(mid)) {
      heldDigits.add(mid);
      syncManualDirs(true);
    }
  }
});

window.addEventListener('keyup', (e) => {
  if (e.key === 'Shift') {
    if (shiftHeld) {
      shiftHeld = false;
      if (heldDigits.size > 0) syncManualDirs(true);
    }
    return;
  }
  const mid = motorIdFromKeyCode(e.code);
  if (mid != null && heldDigits.has(mid)) {
    e.preventDefault();
    heldDigits.delete(mid);
    syncManualDirs(true);
  }
});

window.addEventListener('blur', () => {
  if (heldDigits.size > 0 || Object.keys(pointerJogDirs).length > 0) {
    heldDigits.clear();
    for (const k of Object.keys(pointerJogDirs)) delete pointerJogDirs[k];
    shiftHeld = false;
    syncManualDirs(true);
  }
});

// Refresh camera frame periodically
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
