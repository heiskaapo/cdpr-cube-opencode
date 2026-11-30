'use strict';

const $ = (id) => document.getElementById(id);
const MAX_RATE = 2000;
const MIN_DURATION = 100;
const MAX_DURATION = 3000;
const CIRCUMFERENCE = 2 * Math.PI * 50;
const STORAGE_KEY = 'xiao_stepper_settings_v2';

const state = {
  mode: 'bridge', // 'bridge' | 'webserial'
  selectedMotor: 1,
  connected: false,
  connecting: false,
  busy: false,
  activeMotor: null,
  activeRate: 0,
  activeDuration: 0,
  jogStartedAt: 0,
  portLabel: null,
  firmware: null,
  statusText: 'Disconnected',
  statusKind: 'disconnected', // disconnected | connecting | connected | running | error
  angles: { 1: 0, 2: 0 },
  animBaseAngle: 0,
  sequence: [],
  seqRunning: false,
  seqIndex: -1,
  seqAbort: false,
  idleWaiters: [],
};

// Web Serial session state (when mode === 'webserial')
const ws = {
  session: null,
  encoder: new TextEncoder(),
};

let eventSource = null;

function saveGeometry() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        microsteps: $('microsteps').value,
        fullSteps: $('fullSteps').value,
        rpm: $('rpm').value,
        duration: $('duration').value,
      })
    );
  } catch {}
}

function loadGeometry() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!saved) return;
    if (saved.microsteps) $('microsteps').value = saved.microsteps;
    if (saved.fullSteps) $('fullSteps').value = saved.fullSteps;
    if (saved.rpm) $('rpm').value = saved.rpm;
    if (saved.duration) $('duration').value = saved.duration;
  } catch {}
}

function formatTime(ts = Date.now()) {
  const d = new Date(ts);
  return d.toTimeString().slice(0, 8);
}

function appendLog(dir, text, ts = Date.now()) {
  const out = $('log-output');
  const row = document.createElement('div');
  row.className = 'log-line';

  const t = document.createElement('span');
  t.className = 'log-ts';
  t.textContent = formatTime(ts);

  const d = document.createElement('span');
  const lower = dir.toLowerCase();
  d.className = `log-dir ${lower}`;
  d.textContent = dir.toUpperCase();

  const msg = document.createElement('span');
  msg.textContent = text;

  row.append(t, d, msg);
  out.appendChild(row);
  while (out.childNodes.length > 250) out.removeChild(out.firstChild);
  out.scrollTop = out.scrollHeight;
}

// Integrate the firmware's exact trapezoidal ramp:
// ramp(t_ms) = 150 + 2 * min(t_ms, duration_ms - t_ms)
function estimateStepsWithRamp(targetRate, durationMs) {
  let steps = 0;
  const stepMs = 5;
  for (let t = 0; t < durationMs; t += stepMs) {
    const dt = Math.min(stepMs, durationMs - t);
    const mid = t + dt / 2;
    const ramp = 150 + 2 * Math.min(mid, durationMs - mid);
    const eff = Math.min(targetRate, ramp);
    steps += eff * (dt / 1000);
  }
  return steps;
}

function computeMotion() {
  const microsteps = Number($('microsteps').value);
  const fullSteps = Number($('fullSteps').value);
  const rpm = Number($('rpm').value);
  const duration = Math.round(Number($('duration').value));
  const stepsPerRev = microsteps * fullSteps;
  const maxRpm = stepsPerRev > 0 ? (MAX_RATE * 60) / stepsPerRev : 0;
  const pulses = stepsPerRev > 0 ? Math.round((rpm * stepsPerRev) / 60) : 0;
  const peakRamp = Math.min(pulses, 150 + 2 * (duration / 2));
  const estSteps = pulses > 0 && duration >= MIN_DURATION ? estimateStepsWithRamp(pulses, duration) : 0;
  const estRevs = stepsPerRev > 0 ? estSteps / stepsPerRev : 0;

  let error = '';
  if (!Number.isFinite(fullSteps) || fullSteps < 1 || fullSteps > 1000) {
    error = 'Full steps per revolution must be between 1 and 1000.';
  } else if (!Number.isFinite(rpm) || rpm <= 0) {
    error = 'Target speed must be greater than 0 RPM.';
  } else if (pulses < 1) {
    error = 'Speed is too low (rounds to 0 step pulses/s).';
  } else if (pulses > MAX_RATE) {
    error = `Requested ${pulses} pulses/s exceeds the firmware limit of ${MAX_RATE} pulses/s (max ${maxRpm.toFixed(1)} RPM at ${stepsPerRev} steps/rev).`;
  } else if (!Number.isFinite(duration) || duration < MIN_DURATION || duration > MAX_DURATION) {
    error = `Duration must be between ${MIN_DURATION} and ${MAX_DURATION} ms.`;
  }

  return {
    microsteps,
    fullSteps,
    stepsPerRev,
    rpm,
    duration,
    pulses,
    maxRpm,
    peakRamp,
    estRevs,
    estDeg: estRevs * 360,
    valid: !error,
    error,
  };
}

function resolveIdleWaiters() {
  const waiters = state.idleWaiters.splice(0);
  waiters.forEach((fn) => fn());
}

function waitForIdle(timeoutMs = 5000) {
  if (!state.busy) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    function done() {
      clearTimeout(timer);
      resolve();
    }
    state.idleWaiters.push(done);
  });
}

function setStatus(kind, text) {
  state.statusKind = kind;
  state.statusText = text;
  const pill = $('status-pill');
  pill.dataset.state = kind;
  $('status-text').textContent = text;
}

function syncSliders(m) {
  const sliderMax = Math.max(1, Math.floor(m.maxRpm * 2) / 2);
  $('rpm-slider').max = String(sliderMax);
  if (Number.isFinite(m.rpm)) {
    $('rpm-slider').value = String(Math.min(Math.max(m.rpm, 0.5), sliderMax));
  }
  if (Number.isFinite(m.duration)) {
    $('duration-slider').value = String(Math.min(Math.max(m.duration, MIN_DURATION), MAX_DURATION));
  }
}

function render() {
  const m = computeMotion();
  syncSliders(m);

  // Mode toggle UI
  $('mode-bridge').classList.toggle('active', state.mode === 'bridge');
  $('mode-bridge').setAttribute('aria-pressed', String(state.mode === 'bridge'));
  $('mode-webserial').classList.toggle('active', state.mode === 'webserial');
  $('mode-webserial').setAttribute('aria-pressed', String(state.mode === 'webserial'));
  $('mode-bridge').disabled = state.connected || state.connecting;
  $('mode-webserial').disabled = state.connected || state.connecting;

  $('bridge-port-wrap').classList.toggle('hidden', state.mode !== 'bridge');
  $('webserial-note').classList.toggle('hidden', state.mode !== 'webserial');
  $('conn-detail').textContent =
    state.mode === 'bridge'
      ? 'Server bridge auto-detects the Seeed XIAO SAMD21 COM port and works in any browser.'
      : navigator.serial
        ? 'Web Serial connects straight from Chrome or Edge to the USB device.'
        : 'Web Serial is not supported in this browser. Switch to Server Bridge mode.';

  // Connection buttons
  const canConnect =
    !state.connected &&
    !state.connecting &&
    (state.mode === 'bridge' || Boolean(navigator.serial));
  $('connect').disabled = !canConnect;
  $('disconnect').disabled = !state.connected && !state.connecting;
  $('ping').disabled = !state.connected || state.busy;
  $('port-select').disabled = state.connected || state.connecting;
  $('refresh-ports').disabled = state.connected || state.connecting;
  $('stop-top').disabled = !state.connected;

  // Motor cards
  [1, 2].forEach((num) => {
    const card = $(`motor-card-${num}`);
    const isRunning = state.busy && state.activeMotor === num;
    card.classList.toggle('selected', state.selectedMotor === num);
    card.classList.toggle('running', isRunning);

    const badge = $(`motor-state-${num}`);
    if (!state.connected) {
      badge.dataset.state = 'idle';
      badge.textContent = 'Offline';
    } else if (isRunning) {
      badge.dataset.state = 'running';
      badge.textContent = state.activeRate > 0 ? 'Fwd ↻' : 'Rev ↺';
    } else if (state.busy) {
      badge.dataset.state = 'idle';
      badge.textContent = 'Locked';
    } else {
      badge.dataset.state = 'idle';
      badge.textContent = 'Ready';
    }

    card.querySelectorAll('.btn-jog').forEach((btn) => {
      btn.disabled = !state.connected || state.busy || state.seqRunning || !m.valid;
    });
  });

  // Telemetry & validation
  $('rpm-max-tag').textContent = `Max ${m.maxRpm.toFixed(1)} RPM`;
  $('steps-rev-tag').textContent = `${m.stepsPerRev} steps/rev`;
  $('metric-rate').innerHTML = `${m.pulses} <small>/ ${MAX_RATE} pulses/s</small>`;
  $('metric-travel').innerHTML = `${m.estRevs.toFixed(2)} <small>rev · ${Math.round(m.estDeg)}°</small>`;
  $('metric-ramp').innerHTML = `${Math.round(m.peakRamp)} <small>pulses/s</small>`;
  $('metric-cmd').textContent = `JOG ${state.selectedMotor} ${m.pulses} ${m.duration}`;

  const pct = Math.min(100, Math.max(0, (m.pulses / MAX_RATE) * 100));
  const bar = $('rate-bar');
  bar.style.width = `${pct}%`;
  bar.classList.toggle('over', m.pulses > MAX_RATE);
  bar.classList.toggle('warn', m.pulses <= MAX_RATE && pct > 80);

  const valEl = $('validation-msg');
  if (m.valid) {
    valEl.classList.add('hidden');
  } else {
    valEl.textContent = m.error;
    valEl.classList.remove('hidden');
  }

  // Sequence buttons
  $('seq-run').disabled = !state.connected || state.busy || state.seqRunning || state.sequence.length === 0;
  $('seq-clear').disabled = state.seqRunning || state.sequence.length === 0;
  $('seq-sample').disabled = state.seqRunning;
  $('seq-add-fwd').disabled = state.seqRunning || !m.valid;
  $('seq-add-rev').disabled = state.seqRunning || !m.valid;
  $('seq-add-pause').disabled = state.seqRunning;

  renderSequenceList();
}

function renderSequenceList() {
  const list = $('seq-list');
  list.innerHTML = '';
  if (state.sequence.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'seq-empty';
    empty.textContent = 'Add jog steps above to run an automated bench test sequence.';
    list.appendChild(empty);
    return;
  }
  state.sequence.forEach((step, idx) => {
    const li = document.createElement('li');
    li.className = 'seq-item';
    if (state.seqRunning && idx === state.seqIndex) li.classList.add('active');
    if (state.seqRunning && idx < state.seqIndex) li.classList.add('done');

    const label = document.createElement('span');
    if (step.type === 'pause') {
      label.textContent = `${idx + 1}. PAUSE ${step.duration} ms`;
    } else {
      const arrow = step.rate > 0 ? '↻' : '↺';
      label.textContent = `${idx + 1}. M${step.motor} ${arrow} ${step.rpm} RPM (${Math.abs(step.rate)} p/s) · ${step.duration} ms`;
    }

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'seq-remove';
    del.title = 'Remove step';
    del.textContent = '×';
    del.disabled = state.seqRunning;
    del.addEventListener('click', () => {
      state.sequence.splice(idx, 1);
      render();
    });

    li.append(label, del);
    list.appendChild(li);
  });
}

// Rotor animation loop
function updateRotorVisuals() {
  const m = computeMotion();
  [1, 2].forEach((num) => {
    const prog = $(`progress-${num}`);
    const rotor = $(`rotor-${num}`);
    const readout = $(`dial-readout-${num}`);

    if (state.busy && state.activeMotor === num && state.activeDuration > 0 && state.jogStartedAt) {
      const elapsed = Math.min(state.activeDuration, Math.max(0, Date.now() - state.jogStartedAt));
      const frac = elapsed / state.activeDuration;
      prog.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - frac));
      const stepsSoFar = estimateStepsWithRamp(Math.abs(state.activeRate), elapsed);
      const degDelta = (stepsSoFar / Math.max(1, m.stepsPerRev)) * 360 * Math.sign(state.activeRate);
      const displayAngle = state.animBaseAngle + degDelta;
      state.angles[num] = displayAngle;
      rotor.setAttribute('transform', `rotate(${displayAngle.toFixed(1)} 60 60)`);
      readout.textContent = `${(((displayAngle % 360) + 360) % 360).toFixed(1)}°`;
    } else {
      prog.style.strokeDashoffset = String(CIRCUMFERENCE);
      const angle = state.angles[num];
      rotor.setAttribute('transform', `rotate(${angle.toFixed(1)} 60 60)`);
      readout.textContent = `${(((angle % 360) + 360) % 360).toFixed(1)}°`;
    }
  });

  requestAnimationFrame(updateRotorVisuals);
}

// ---------------------------------------------------------------------------
// Server Bridge Transport
// ---------------------------------------------------------------------------
async function refreshPorts() {
  const sel = $('port-select');
  const prev = sel.value;
  try {
    const res = await fetch('/api/ports');
    const data = await res.json();
    const ports = data.ports || [];
    sel.innerHTML = '';

    const autoOpt = document.createElement('option');
    const runtimeXiao = ports.find((p) => p.mode === 'runtime');
    autoOpt.value = 'auto';
    autoOpt.textContent = runtimeXiao
      ? `Auto (${runtimeXiao.address} · Seeed XIAO)`
      : 'Auto-detect XIAO';
    sel.appendChild(autoOpt);

    ports.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.address;
      const tag =
        p.mode === 'runtime'
          ? 'Seeed XIAO (Ready)'
          : p.mode === 'bootloader'
            ? 'Seeed XIAO (Bootloader)'
            : p.description || 'Serial Port';
      opt.textContent = `${p.address} · ${tag}`;
      sel.appendChild(opt);
    });

    if ([...sel.options].some((o) => o.value === prev)) {
      sel.value = prev;
    }
  } catch (err) {
    appendLog('err', `Port scan failed: ${err.message}`);
  }
}

function applyBridgeState(s) {
  if (state.mode !== 'bridge') return;
  const wasBusy = state.busy;
  state.connecting = s.status === 'connecting';
  state.connected = s.status === 'connected';
  state.busy = Boolean(s.busy);
  state.activeMotor = s.activeMotor;
  state.activeRate = s.activeRate || 0;
  state.activeDuration = s.activeDuration || 0;
  if (s.busy && !wasBusy && s.activeMotor) {
    state.animBaseAngle = state.angles[s.activeMotor] || 0;
    state.jogStartedAt = s.jogStartedAt || Date.now();
  }
  state.portLabel = s.port;
  state.firmware = s.firmware;

  if (state.connected && state.busy) {
    setStatus('running', `Running M${state.activeMotor} · ${state.portLabel}`);
  } else if (state.connected) {
    setStatus('connected', `Connected · ${state.portLabel} (${state.firmware || 'STEPPER1'})`);
  } else if (state.connecting) {
    setStatus('connecting', `Connecting to ${s.port || 'XIAO'}…`);
  } else if (s.lastError) {
    setStatus('error', s.lastError);
  } else {
    setStatus('disconnected', 'Disconnected');
  }

  if (wasBusy && !state.busy) resolveIdleWaiters();
  render();
}

function startSse() {
  if (eventSource) eventSource.close();
  eventSource = new EventSource('/api/events');
  eventSource.addEventListener('state', (ev) => {
    try {
      applyBridgeState(JSON.parse(ev.data));
    } catch {}
  });
  eventSource.addEventListener('log', (ev) => {
    if (state.mode !== 'bridge') return;
    try {
      const entry = JSON.parse(ev.data);
      appendLog(entry.dir || 'sys', entry.text || '', entry.ts);
    } catch {}
  });
}

async function bridgeConnect() {
  const port = $('port-select').value || 'auto';
  state.connecting = true;
  setStatus('connecting', 'Connecting via server bridge…');
  render();
  try {
    const res = await fetch('/api/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ port }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Connection failed.');
    applyBridgeState(data);
  } catch (err) {
    state.connecting = false;
    state.connected = false;
    setStatus('error', err.message);
    appendLog('err', err.message);
    render();
  }
}

async function bridgeDisconnect() {
  state.seqAbort = true;
  try {
    const res = await fetch('/api/disconnect', { method: 'POST' });
    const data = await res.json();
    applyBridgeState(data);
  } catch (err) {
    appendLog('err', err.message);
  }
}

async function bridgeCommand(payload) {
  const res = await fetch('/api/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Command failed.');
  if (data.state) applyBridgeState(data.state);
}

// ---------------------------------------------------------------------------
// Web Serial Transport (Browser-Direct Fallback)
// ---------------------------------------------------------------------------
function wsSendRaw(ctx, line) {
  appendLog('tx', line);
  return ctx.writer.write(ws.encoder.encode(`${line}\n`));
}

function wsHandleLine(ctx, line) {
  if (ws.session !== ctx || ctx.closing) return;
  appendLog('rx', line);
  if (line === 'READY STEPPER1') {
    state.firmware = 'STEPPER1';
    ctx.resolveReady();
  } else if (line === 'RUN') {
    state.busy = true;
    state.jogStartedAt = Date.now();
    setStatus('running', `Running M${state.activeMotor} · Web Serial`);
    render();
  } else if (line === 'IDLE') {
    state.busy = false;
    state.activeMotor = null;
    state.activeRate = 0;
    state.activeDuration = 0;
    setStatus('connected', 'Connected · Web Serial (STEPPER1)');
    resolveIdleWaiters();
    render();
  } else if (line.startsWith('ERR ')) {
    if (line !== 'ERR motor busy') {
      state.busy = false;
      state.activeMotor = null;
      resolveIdleWaiters();
    }
    setStatus('error', `XIAO: ${line.slice(4)}`);
    render();
  }
}

async function wsReceive(ctx) {
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (!ctx.closing) {
      const { value, done } = await ctx.reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).trim();
        pending = pending.slice(nl + 1);
        if (line) wsHandleLine(ctx, line);
      }
      if (pending.length > 1024) pending = '';
    }
  } catch {
    // Physical disconnect
  } finally {
    try { ctx.reader.releaseLock(); } catch {}
  }
  if (!ctx.closing) {
    ctx.rejectReady(new Error('Serial connection lost.'));
    await wsClose(ctx, 'Serial connection lost.', 'error');
  }
}

async function wsClose(ctx, reason = 'Disconnected', kind = 'disconnected') {
  if (!ctx || ctx.closing) return;
  ctx.closing = true;
  state.seqAbort = true;
  try { await ctx.port.setSignals({ dataTerminalReady: false }); } catch {}
  try { await ctx.reader?.cancel(); } catch {}
  try { await ctx.receiver; } catch {}
  try { ctx.writer?.releaseLock(); } catch {}
  try { await ctx.port.close(); } catch {}
  if (ws.session === ctx) ws.session = null;
  state.connected = false;
  state.connecting = false;
  state.busy = false;
  state.activeMotor = null;
  resolveIdleWaiters();
  appendLog('sys', reason);
  setStatus(kind, reason);
  render();
}

async function wsConnect() {
  state.connecting = true;
  setStatus('connecting', 'Choose XIAO port in browser…');
  render();
  let ctx;
  let timer;
  try {
    const port = await navigator.serial.requestPort({
      filters: [{ usbVendorId: 0x2886, usbProductId: 0x802f }],
    });
    await port.open({ baudRate: 115200 });
    ctx = { port };
    ws.session = ctx;
    ctx.reader = port.readable.getReader();
    ctx.writer = port.writable.getWriter();
    const ready = new Promise((resolve, reject) => {
      ctx.resolveReady = resolve;
      ctx.rejectReady = reject;
    });
    ctx.receiver = wsReceive(ctx);
    setStatus('connecting', 'Checking XIAO firmware…');
    timer = setTimeout(() => ctx.rejectReady(new Error('No READY STEPPER1 reply from XIAO.')), 3000);
    await port.setSignals({ dataTerminalReady: true, requestToSend: true });
    await wsSendRaw(ctx, 'PING');
    await ready;
    state.connecting = false;
    state.connected = true;
    setStatus('connected', 'Connected · Web Serial (STEPPER1)');
    render();
  } catch (err) {
    const msg = err.name === 'NotFoundError' ? 'No XIAO port selected.' : err.message;
    if (ctx) await wsClose(ctx, msg, 'error');
    else {
      state.connecting = false;
      setStatus(err.name === 'NotFoundError' ? 'disconnected' : 'error', msg);
      render();
    }
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Unified High-Level Actions
// ---------------------------------------------------------------------------
async function connect() {
  if (state.mode === 'bridge') return bridgeConnect();
  return wsConnect();
}

async function disconnect() {
  state.seqAbort = true;
  if (state.mode === 'bridge') return bridgeDisconnect();
  if (ws.session) {
    try { await wsSendRaw(ws.session, 'STOP'); } catch {}
    await wsClose(ws.session, 'Disconnected');
  }
}

async function sendPing() {
  if (!state.connected) return;
  try {
    if (state.mode === 'bridge') await bridgeCommand({ type: 'PING' });
    else if (ws.session) await wsSendRaw(ws.session, 'PING');
  } catch (err) {
    appendLog('err', err.message);
  }
}

async function sendStop() {
  state.seqAbort = true;
  if (!state.connected) return;
  try {
    if (state.mode === 'bridge') await bridgeCommand({ type: 'STOP' });
    else if (ws.session) await wsSendRaw(ws.session, 'STOP');
  } catch (err) {
    appendLog('err', err.message);
  }
}

async function sendJog(motor, signedRate, duration) {
  if (!state.connected || state.busy) return;
  state.selectedMotor = motor;
  state.activeMotor = motor;
  state.activeRate = signedRate;
  state.activeDuration = duration;
  state.animBaseAngle = state.angles[motor] || 0;
  state.jogStartedAt = Date.now();
  state.busy = true;
  setStatus('running', `Running M${motor}…`);
  render();

  try {
    if (state.mode === 'bridge') {
      await bridgeCommand({ type: 'JOG', motor, rate: signedRate, duration });
    } else if (ws.session) {
      await wsSendRaw(ws.session, `JOG ${motor} ${signedRate} ${duration}`);
    }
  } catch (err) {
    state.busy = false;
    state.activeMotor = null;
    setStatus('error', err.message);
    appendLog('err', err.message);
    resolveIdleWaiters();
    render();
  }
}

async function runSequence() {
  if (!state.connected || state.busy || state.seqRunning || state.sequence.length === 0) return;
  state.seqRunning = true;
  state.seqAbort = false;
  appendLog('sys', `Starting sequence (${state.sequence.length} steps)…`);
  render();

  try {
    for (let i = 0; i < state.sequence.length; i++) {
      if (state.seqAbort || !state.connected) break;
      state.seqIndex = i;
      render();
      const step = state.sequence[i];
      if (step.type === 'pause') {
        await new Promise((r) => setTimeout(r, step.duration));
      } else {
        await sendJog(step.motor, step.rate, step.duration);
        await waitForIdle(step.duration + 2500);
      }
    }
  } finally {
    const aborted = state.seqAbort;
    state.seqRunning = false;
    state.seqIndex = -1;
    state.seqAbort = false;
    appendLog('sys', aborted ? 'Sequence aborted.' : 'Sequence finished.');
    render();
  }
}

function selectMotor(num) {
  state.selectedMotor = num;
  render();
}

// ---------------------------------------------------------------------------
// Wire UI Events
// ---------------------------------------------------------------------------
$('mode-bridge').addEventListener('click', () => {
  if (state.connected || state.connecting) return;
  state.mode = 'bridge';
  refreshPorts();
  render();
});

$('mode-webserial').addEventListener('click', () => {
  if (state.connected || state.connecting) return;
  state.mode = 'webserial';
  render();
});

$('refresh-ports').addEventListener('click', refreshPorts);
$('connect').addEventListener('click', connect);
$('disconnect').addEventListener('click', disconnect);
$('ping').addEventListener('click', sendPing);
$('stop-top').addEventListener('click', sendStop);
$('log-clear').addEventListener('click', () => { $('log-output').innerHTML = ''; });

[1, 2].forEach((num) => {
  const card = $(`motor-card-${num}`);
  card.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    selectMotor(num);
  });
  card.querySelectorAll('.btn-jog').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = computeMotion();
      if (!m.valid) return;
      const dir = Number(btn.dataset.dir);
      void sendJog(num, dir * m.pulses, m.duration);
    });
  });
});

$('rpm-slider').addEventListener('input', (e) => {
  $('rpm').value = e.target.value;
  saveGeometry();
  render();
});

$('duration-slider').addEventListener('input', (e) => {
  $('duration').value = e.target.value;
  saveGeometry();
  render();
});

['rpm', 'duration', 'microsteps', 'fullSteps'].forEach((id) => {
  $(id).addEventListener('input', () => {
    saveGeometry();
    render();
  });
});

document.querySelectorAll('.chips').forEach((group) => {
  const target = group.dataset.target;
  group.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    if (chip.dataset.val === 'max') {
      const m = computeMotion();
      $('rpm').value = String(Math.floor(m.maxRpm * 10) / 10);
    } else {
      $(target).value = chip.dataset.val;
    }
    saveGeometry();
    render();
  });
});

// Sequence controls
$('seq-add-fwd').addEventListener('click', () => {
  const m = computeMotion();
  if (!m.valid) return;
  state.sequence.push({ type: 'jog', motor: state.selectedMotor, rate: m.pulses, rpm: m.rpm, duration: m.duration });
  render();
});

$('seq-add-rev').addEventListener('click', () => {
  const m = computeMotion();
  if (!m.valid) return;
  state.sequence.push({ type: 'jog', motor: state.selectedMotor, rate: -m.pulses, rpm: m.rpm, duration: m.duration });
  render();
});

$('seq-add-pause').addEventListener('click', () => {
  state.sequence.push({ type: 'pause', duration: 500 });
  render();
});

$('seq-sample').addEventListener('click', () => {
  const m = computeMotion();
  const safeRate = Math.min(m.valid ? m.pulses : 400, MAX_RATE);
  const safeRpm = Number(((safeRate * 60) / Math.max(1, m.stepsPerRev)).toFixed(1));
  const dur = Math.min(Math.max(m.duration || 1000, MIN_DURATION), MAX_DURATION);
  state.sequence = [
    { type: 'jog', motor: state.selectedMotor, rate: safeRate, rpm: safeRpm, duration: dur },
    { type: 'pause', duration: 300 },
    { type: 'jog', motor: state.selectedMotor, rate: -safeRate, rpm: safeRpm, duration: dur },
  ];
  render();
});

$('seq-clear').addEventListener('click', () => {
  state.sequence = [];
  render();
});

$('seq-run').addEventListener('click', runSequence);

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';

  if (e.code === 'Escape' || (!typing && e.code === 'Space')) {
    if (state.connected) {
      e.preventDefault();
      void sendStop();
    }
    return;
  }
  if (typing) return;

  if (e.key === '1') selectMotor(1);
  else if (e.key === '2') selectMotor(2);
  else if (e.key === 'ArrowRight' && state.connected && !state.busy && !state.seqRunning) {
    const m = computeMotion();
    if (m.valid) {
      e.preventDefault();
      void sendJog(state.selectedMotor, m.pulses, m.duration);
    }
  } else if (e.key === 'ArrowLeft' && state.connected && !state.busy && !state.seqRunning) {
    const m = computeMotion();
    if (m.valid) {
      e.preventDefault();
      void sendJog(state.selectedMotor, -m.pulses, m.duration);
    }
  }
});

// Init
loadGeometry();
refreshPorts();
startSse();
render();
requestAnimationFrame(updateRotorVisuals);
