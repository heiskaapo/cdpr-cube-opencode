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

  if (st.phone?.tunnelUrl || st.phone?.localUrl) {
    const url = st.phone.tunnelUrl || st.phone.localUrl;
    $('phoneLink').innerHTML = `Phone Hub: <a href="${url}" target="_blank">${url}</a>`;
  } else {
    $('phoneLink').textContent = st.phone?.hubOnline ? 'Phone Hub :8789 online' : 'Phone Hub offline';
  }

  if (document.activeElement !== $('goalInput')) $('goalInput').value = st.userGoal || '';
  if (st.config) {
    $('selS1').value = st.config.system1Engine;
    $('selS2').value = st.config.system2Engine;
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
  $('gGoal').textContent = dec ? `${Math.round(dec.goalReached.prob * 100)}%` : '—';
  $('gSafe').textContent = dec ? `${Math.round(dec.isSafe.prob * 100)}%` : '—';
  $('gScale').textContent = dec ? dec.stepScale.score.toFixed(2) : '—';
  $('gLatency').textContent = dec ? `${dec.latencyMs} ms` : '—';

  $('motorsGrid').innerHTML = (st.motors || []).map((m) => `
    <div class="mcard ${m.choice}">
      <div class="m-top"><span>M${m.id} ${m.corner}</span><span>${m.held ? 'HELD' : 'FREE'}</span></div>
      <div class="m-choice ${m.choice}">${m.choice}</div>
      <div class="m-sub">Δ=${m.desiredReelInMm >= 0 ? '+' : ''}${(m.desiredReelInMm || 0).toFixed(1)}mm · last=${m.lastMm >= 0 ? '+' : ''}${(m.lastMm || 0).toFixed(1)}mm</div>
      <div class="pbar"><div style="width:${Math.round((m.choiceProb || 0) * 100)}%"></div></div>
    </div>
  `).join('');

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

$('btnSimPerturb').addEventListener('click', () =>
  api('/api/config', { simTilt: { roll: 8.2, pitch: -6.1 } }).catch((e) => alert(e.message))
);

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
    e.preventDefault();
    api('/api/estop', {}).catch(() => {});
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
