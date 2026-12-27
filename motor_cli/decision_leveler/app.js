'use strict';

const elDot = document.getElementById('status-dot');
const elPhase = document.getElementById('phase-pill');
const elEngine = document.getElementById('engine-pill');
const elBanner = document.getElementById('error-banner');
const elCamImg = document.getElementById('cam-img');
const elCamEmpty = document.getElementById('cam-empty');
const elCamPill = document.getElementById('cam-pill');
const elImuPill = document.getElementById('imu-pill');
const elApiPill = document.getElementById('api-pill');
const elRoll = document.getElementById('val-roll');
const elPitch = document.getElementById('val-pitch');
const elLevel = document.getElementById('val-level');
const elScale = document.getElementById('val-scale');
const elPhoneBar = document.getElementById('phone-link-bar');
const elPhoneUrl = document.getElementById('phone-url');
const elHorizon = document.getElementById('horizon-line');
const elBubble = document.getElementById('bubble');
const elMotorGrid = document.getElementById('motor-grid');
const elMotorSummary = document.getElementById('motor-summary');
const elTickSummary = document.getElementById('tick-summary');
const elLog = document.getElementById('log-line');

const btnStart = document.getElementById('btn-start');
const btnStep = document.getElementById('btn-step');
const btnDisturb = document.getElementById('btn-disturb');
const btnStop = document.getElementById('btn-stop');
const btnArm = document.getElementById('btn-arm');
const btnSettings = document.getElementById('btn-settings');
const drawer = document.getElementById('drawer');
const btnCloseSettings = document.getElementById('btn-close-settings');
const btnSaveCfg = document.getElementById('btn-save-cfg');
const btnRelease = document.getElementById('btn-release');

const cfgEngine = document.getElementById('cfg-engine');
const cfgTol = document.getElementById('cfg-tol');
const cfgStep = document.getElementById('cfg-step');
const cfgConf = document.getElementById('cfg-conf');
const cfgSettle = document.getElementById('cfg-settle');
const cfgTopOnly = document.getElementById('cfg-top-only');
const cfgApiKey = document.getElementById('cfg-apikey');
const lblTol = document.getElementById('lbl-tol');
const lblStep = document.getElementById('lbl-step');
const lblConf = document.getElementById('lbl-conf');
const lblSettle = document.getElementById('lbl-settle');

const spark = document.getElementById('spark');
const sCtx = spark.getContext('2d');

let curState = null;

async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function drawSpark(history, tolDeg) {
  const w = spark.width;
  const h = spark.height;
  sCtx.clearRect(0, 0, w, h);

  const mid = h / 2;
  const maxDeg = 18;
  const yOf = (deg) => mid - (Math.max(-maxDeg, Math.min(maxDeg, deg)) / maxDeg) * (h * 0.44);

  // Tolerance band
  const yTop = yOf(tolDeg);
  const yBot = yOf(-tolDeg);
  sCtx.fillStyle = 'rgba(16, 185, 129, 0.14)';
  sCtx.fillRect(0, yTop, w, yBot - yTop);
  sCtx.strokeStyle = 'rgba(255,255,255,0.12)';
  sCtx.beginPath(); sCtx.moveTo(0, mid); sCtx.lineTo(w, mid); sCtx.stroke();

  if (!history || !history.length) return;
  const pts = history.slice(-30);
  const drawLine = (key, color) => {
    sCtx.strokeStyle = color;
    sCtx.lineWidth = 2;
    sCtx.beginPath();
    pts.forEach((pt, i) => {
      const x = pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * (w - 16) + 8;
      const y = yOf(Number(pt[key] ?? 0));
      if (i === 0) sCtx.moveTo(x, y); else sCtx.lineTo(x, y);
    });
    sCtx.stroke();
  };
  drawLine('rollAfterDeg', '#38bdf8');
  drawLine('pitchAfterDeg', '#f59e0b');
}

function render(s) {
  curState = s;
  const imu = s.phone?.imu || { roll: 0, pitch: 0 };
  const tol = s.config?.toleranceDeg ?? 1.5;

  elPhase.textContent = s.loopPhase || 'IDLE';
  elPhase.className = 'pill ' + (
    s.loopPhase === 'LEVELLED' ? 'ok'
      : s.loopPhase === 'ERROR' ? 'bad'
        : s.loopRunning ? '' : 'muted'
  );
  elDot.className = 'dot ' + (
    s.loopPhase === 'ERROR' || s.rigError ? 'bad'
      : s.loopRunning ? 'run'
        : s.rigConnected ? 'ok' : ''
  );

  elEngine.textContent = s.config?.engine === 'mock-dry-run' ? 'MOCK DRY-RUN' : (s.config?.model || 'gemini-decision-2');
  elEngine.className = 'pill ' + (s.config?.engine === 'mock-dry-run' ? 'warn' : 'muted');

  // Mode toggle & ARM button
  document.querySelectorAll('#mode-seg .seg-btn').forEach((b) => {
    const active = b.dataset.mode === s.mode;
    b.classList.toggle('active', active);
    b.classList.toggle('live-on', active && s.mode === 'LIVE');
  });
  btnArm.classList.toggle('hidden', s.mode !== 'LIVE');
  btnArm.textContent = s.armed ? 'LIVE ARMED (Click Disarm)' : 'ARM LIVE';
  btnArm.classList.toggle('armed', Boolean(s.armed));
  btnDisturb.classList.toggle('hidden', s.phone?.imuSource === 'phone');

  // Error banner
  const err = s.lastError || s.rigError;
  if (err) {
    elBanner.textContent = err;
    elBanner.classList.remove('hidden');
  } else {
    elBanner.classList.add('hidden');
  }

  // HUD Pills & Tilt
  elCamPill.textContent = s.phone?.camOnline
    ? `Cam: Phone (${s.phone.camFps} fps)`
    : s.phone?.camSource === 'sim-fallback' ? 'Cam: SIM fallback' : 'Cam: Offline';
  elImuPill.textContent = s.phone?.imuOnline
    ? `IMU: Phone (${s.phone.sampleRateHz} Hz)`
    : 'IMU: Simulated';

  const dec = s.lastDecision;
  if (dec) {
    const tok = dec.usage?.total_input_tokens ? ` · ${dec.usage.total_input_tokens} in / 0 out` : '';
    elApiPill.textContent = `${dec.engine} · ${dec.latencyMs} ms${tok}`;
    elLevel.textContent = `${Math.round(dec.isLevel.prob * 100)}%`;
    elScale.textContent = `${dec.stepScale.score.toFixed(2)} / 3`;
  } else {
    elApiPill.textContent = s.apiKeyPresent ? 'Decision 2: ready' : 'Decision 2: no key';
    elLevel.textContent = '—';
    elScale.textContent = '—';
  }

  elRoll.textContent = `${imu.roll >= 0 ? '+' : ''}${imu.roll.toFixed(1)}°`;
  elPitch.textContent = `${imu.pitch >= 0 ? '+' : ''}${imu.pitch.toFixed(1)}°`;
  const maxTilt = Math.max(Math.abs(imu.roll), Math.abs(imu.pitch));
  const bubbleColor = maxTilt <= tol ? '#34d399' : maxTilt <= 5 ? '#38bdf8' : '#f59e0b';
  elRoll.style.color = Math.abs(imu.roll) <= tol ? '#34d399' : '#f1f5f9';
  elPitch.style.color = Math.abs(imu.pitch) <= tol ? '#34d399' : '#f1f5f9';

  // Horizon & 2D bubble
  const bx = 200 + Math.max(-84, Math.min(84, imu.roll * 5.2));
  const by = 200 - Math.max(-84, Math.min(84, imu.pitch * 5.2));
  elBubble.setAttribute('cx', bx.toFixed(1));
  elBubble.setAttribute('cy', by.toFixed(1));
  elBubble.setAttribute('fill', bubbleColor);
  const hy = Math.max(-65, Math.min(65, imu.pitch * 4.5));
  elHorizon.setAttribute('transform', `translate(0, ${hy.toFixed(1)}) rotate(${(-imu.roll).toFixed(1)}, 200, 200)`);

  // Phone link
  const pUrl = s.phone?.tunnelUrl || s.phone?.localUrl;
  if (pUrl) {
    elPhoneBar.classList.remove('hidden');
    elPhoneUrl.href = pUrl;
    elPhoneUrl.textContent = pUrl.replace(/^https?:\/\//, '');
  } else {
    elPhoneBar.classList.add('hidden');
  }

  // Motor decision cards (ordered TOP 4 first, then BOT 4)
  const ordered = (s.motors || []).slice().sort((a, b) => {
    if (a.layer !== b.layer) return a.layer === 'TOP' ? -1 : 1;
    return a.id - b.id;
  });
  const activeCount = ordered.filter((m) => m.lastMm !== 0).length;
  elMotorSummary.textContent = s.lastDecision
    ? `${activeCount}/8 active last tick`
    : 'Ready';

  elMotorGrid.innerHTML = ordered.map((m) => {
    const pIn = Math.round((m.probabilities?.reel_in || 0) * 100);
    const pHold = Math.round((m.probabilities?.hold || 0) * 100);
    const pOut = Math.round((m.probabilities?.let_out || 0) * 100);
    const actCls = m.choice === 'reel_in' ? 'act-in' : m.choice === 'let_out' ? 'act-out' : '';
    const badgeCls = m.choice === 'reel_in' ? 'in' : m.choice === 'let_out' ? 'out' : '';
    const badgeTxt = m.choice === 'reel_in' ? 'REEL IN' : m.choice === 'let_out' ? 'LET OUT' : 'HOLD';
    const mmTxt = m.lastMm ? `${m.lastMm > 0 ? '+' : ''}${m.lastMm} mm` : '0 mm';
    return `
      <div class="m-card ${actCls} ${m.running ? 'running' : ''}">
        <div class="m-top">
          <strong>M${m.id} · ${m.corner}</strong>
          <span class="m-act ${badgeCls}">${badgeTxt}</span>
        </div>
        <div class="m-bar">
          <div class="b-in" style="width:${pIn}%"></div>
          <div class="b-hold" style="width:${pHold}%"></div>
          <div class="b-out" style="width:${pOut}%"></div>
        </div>
        <div class="m-foot">
          <span>p=${Math.round((m.choiceProb || 0) * 100)}%</span>
          <span>${mmTxt}</span>
        </div>
      </div>
    `;
  }).join('');

  elTickSummary.textContent = `${s.tickCount || 0} ticks · blue=Roll amber=Pitch`;
  drawSpark(s.history || [], tol);

  btnStart.disabled = Boolean(s.loopRunning);
  btnStep.disabled = Boolean(s.loopRunning);
  btnStart.textContent = s.loopRunning ? 'Leveling…' : 'Start Leveling';
}

function syncSettingsDrawer() {
  if (!curState?.config) return;
  const c = curState.config;
  cfgEngine.value = c.engine;
  cfgTol.value = c.toleranceDeg; lblTol.textContent = `${c.toleranceDeg.toFixed(1)}°`;
  cfgStep.value = c.maxStepMm; lblStep.textContent = `${c.maxStepMm.toFixed(1)} mm`;
  cfgConf.value = c.minConfidence; lblConf.textContent = c.minConfidence.toFixed(2);
  cfgSettle.value = c.settleMs; lblSettle.textContent = `${c.settleMs} ms`;
  cfgTopOnly.checked = Boolean(c.topOnly);
  cfgApiKey.value = '';
}

// Live camera refresh loop (~4 fps)
async function refreshCam() {
  try {
    const r = await fetch(`/api/frame.jpg?t=${Date.now()}`, { cache: 'no-store' });
    if (r.ok) {
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const prev = elCamImg.dataset.objUrl;
      elCamImg.src = url;
      elCamImg.dataset.objUrl = url;
      if (prev) URL.revokeObjectURL(prev);
      elCamEmpty.classList.add('hidden');
    } else {
      elCamEmpty.classList.remove('hidden');
    }
  } catch {}
  setTimeout(refreshCam, 260);
}
refreshCam();

// Controls
btnStart.addEventListener('click', () => postJson('/api/start').catch((e) => { elLog.textContent = e.message; }));
btnStep.addEventListener('click', () => postJson('/api/step').catch((e) => { elLog.textContent = e.message; }));
btnDisturb.addEventListener('click', () => postJson('/api/sim-tilt').catch(() => {}));
btnStop.addEventListener('click', () => postJson('/api/stop', { release: false }).catch(() => {}));
btnArm.addEventListener('click', () => postJson('/api/arm', { armed: !curState?.armed }).catch(() => {}));

document.getElementById('mode-seg').addEventListener('click', async (e) => {
  const b = e.target.closest('.seg-btn');
  if (!b || b.dataset.mode === curState?.mode) return;
  elLog.textContent = `Switching to ${b.dataset.mode}…`;
  try { await postJson('/api/mode', { mode: b.dataset.mode }); }
  catch (err) { elLog.textContent = err.message; }
});

btnSettings.addEventListener('click', () => { syncSettingsDrawer(); drawer.classList.remove('hidden'); });
btnCloseSettings.addEventListener('click', () => drawer.classList.add('hidden'));
btnRelease.addEventListener('click', () => postJson('/api/stop', { release: true }).catch(() => {}));

cfgTol.addEventListener('input', () => { lblTol.textContent = `${Number(cfgTol.value).toFixed(1)}°`; });
cfgStep.addEventListener('input', () => { lblStep.textContent = `${Number(cfgStep.value).toFixed(1)} mm`; });
cfgConf.addEventListener('input', () => { lblConf.textContent = Number(cfgConf.value).toFixed(2); });
cfgSettle.addEventListener('input', () => { lblSettle.textContent = `${cfgSettle.value} ms`; });

btnSaveCfg.addEventListener('click', async () => {
  try {
    await postJson('/api/config', {
      engine: cfgEngine.value,
      toleranceDeg: Number(cfgTol.value),
      maxStepMm: Number(cfgStep.value),
      minConfidence: Number(cfgConf.value),
      settleMs: Number(cfgSettle.value),
      topOnly: cfgTopOnly.checked,
      apiKey: cfgApiKey.value.trim(),
    });
    drawer.classList.add('hidden');
  } catch (e) {
    elLog.textContent = e.message;
  }
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') {
    e.preventDefault();
    postJson('/api/stop', { release: false }).catch(() => {});
  }
});

const sse = new EventSource('/api/events');
sse.addEventListener('state', (ev) => {
  try { render(JSON.parse(ev.data)); } catch {}
});
sse.addEventListener('log', (ev) => {
  try {
    const d = JSON.parse(ev.data);
    const ts = new Date(d.ts).toLocaleTimeString();
    elLog.textContent = `[${ts}] ${d.msg}`;
  } catch {}
});
