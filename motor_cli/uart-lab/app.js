(() => {
  'use strict';

  let activeMotor = 1;
  let activeLab = 'bus';
  let holdEnabled = false;
  let modeSpinning = false;
  let mresSpinning = false;
  let tensionRunning = false;
  const sgSamples = [];
  const MAX_SAMPLES = 120;

  const connDot = document.getElementById('conn-dot');
  const connLabel = document.getElementById('conn-label');
  const logStrip = document.getElementById('log-strip');

  const btnStop = document.getElementById('btn-stop');
  const btnScan = document.getElementById('btn-scan');
  const btnModeSpin = document.getElementById('btn-mode-spin');
  const btnStealth = document.getElementById('btn-stealth');
  const btnSpread = document.getElementById('btn-spread');
  const modeStatus = document.getElementById('mode-status');

  const sliderIrun = document.getElementById('slider-irun');
  const sliderIhold = document.getElementById('slider-ihold');
  const irunVal = document.getElementById('irun-val');
  const iholdVal = document.getElementById('ihold-val');
  const btnHoldToggle = document.getElementById('btn-hold-toggle');
  const btnCurSpin = document.getElementById('btn-cur-spin');
  const csActualText = document.getElementById('cs-actual-text');
  const csActualBar = document.getElementById('cs-actual-bar');

  const btnMresSpin = document.getElementById('btn-mres-spin');
  const mresStatus = document.getElementById('mres-status');

  const btnTensionRun = document.getElementById('btn-tension-run');
  const sliderSgRate = document.getElementById('slider-sg-rate');
  const sliderSgThresh = document.getElementById('slider-sg-thresh');
  const sgRateVal = document.getElementById('sg-rate-val');
  const sgThreshVal = document.getElementById('sg-thresh-val');
  const sgLiveVal = document.getElementById('sg-live-val');
  const tensionStatus = document.getElementById('tension-status');
  const sgCanvas = document.getElementById('sg-chart');
  const sgCtx = sgCanvas.getContext('2d');

  function log(msg) {
    logStrip.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  }

  async function apiCmd(cmd, expect = null, timeoutMs = 2500) {
    const res = await fetch('/api/cmd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, expect, timeoutMs }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'Command failed');
    return data.line;
  }

  function renderDriverCard(d) {
    const prefix = d.motor === 1 ? 'm1' : 'm2';
    const badge = document.getElementById(`${prefix}-badge`);
    const grid = document.getElementById(`${prefix}-kv`);
    badge.textContent = d.connected ? `ONLINE · ADDR #${d.addr}` : `OFFLINE · ADDR #${d.addr}`;
    badge.className = `badge ${d.connected ? 'online' : 'offline'}`;

    const coilState = (!d.connected)
      ? ['—', '']
      : (d.s2ga || d.s2gb) ? ['SHORT GND', 'err']
      : (d.ola || d.olb) ? ['OPEN COIL (idle normal)', 'warn']
      : ['OK', 'ok'];

    const tempState = (!d.connected)
      ? ['—', '']
      : d.ot ? ['OVER-TEMP >150°C', 'err']
      : d.otpw ? ['WARM >120°C', 'warn']
      : ['COOL OK', 'ok'];

    const rows = [
      ['Chip Version', d.connected ? `0x${d.version.toString(16).toUpperCase()} (TMC2209)` : 'No reply', d.connected ? 'ok' : 'err'],
      ['MS1 / MS2 Pins', d.connected ? `MS1=${d.ms1} · MS2=${d.ms2}` : '—', ''],
      ['UART Writes (IFCNT)', d.connected ? `${d.ifcnt}` : '—', ''],
      ['Mode / Microstep', d.connected ? `${d.stealth ? 'StealthChop2' : 'SpreadCycle'} · 1/${d.mres}` : '—', ''],
      ['Live Current (CS)', d.connected ? `${d.cs_actual} / 31 ${d.standstill ? '(idle)' : '(run)'}` : '—', ''],
      ['StallGuard4 Load', d.connected ? `${d.sg_result} / 510` : '—', ''],
      ['Coil Diagnostics', coilState[0], coilState[1]],
      ['Thermal Flag', tempState[0], tempState[1]],
    ];

    grid.innerHTML = rows.map(([k, v, cls]) =>
      `<div class="kv"><span>${k}</span><strong class="${cls}">${v}</strong></div>`
    ).join('');
  }

  function syncUiFromDriver(d) {
    if (!d || d.motor !== activeMotor) return;
    btnStealth.classList.toggle('active', !d.spread);
    btnSpread.classList.toggle('active', d.spread);
    modeStatus.textContent = d.connected
      ? `M${d.motor} active mode: ${d.stealth ? 'StealthChop2 (Silent)' : 'SpreadCycle (High Torque)'} · IFCNT=${d.ifcnt}`
      : `M${d.motor} UART offline — check 12V/3.3V power and JP3/JP5/R3.`;

    sliderIrun.value = d.irun;
    sliderIhold.value = d.ihold;
    irunVal.textContent = `${d.irun} / 31`;
    iholdVal.textContent = `${d.ihold} / 31`;

    holdEnabled = d.hold;
    btnHoldToggle.textContent = `Hold Shaft: ${holdEnabled ? 'ON' : 'OFF'}`;
    btnHoldToggle.classList.toggle('active', holdEnabled);

    csActualText.textContent = d.connected
      ? `${d.cs_actual} / 31 ${d.standstill ? '(Standstill → IHOLD)' : '(Stepping → IRUN)'}`
      : 'Offline';
    csActualBar.style.width = `${Math.round((d.cs_actual / 31) * 100)}%`;

    document.querySelectorAll('.mres-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.mres) === d.mres);
    });
    mresStatus.textContent = d.connected
      ? `M${d.motor} microstepping: 1/${d.mres} (256× interpolated) · IFCNT=${d.ifcnt}`
      : `M${d.motor} UART offline.`;
  }

  async function scanBus() {
    try {
      log('Scanning TMC2209 UART addresses 0 & 1…');
      const line = await apiCmd('TMC_SCAN', 'TMC_SCAN ', 3000);
      const arr = JSON.parse(line.slice('TMC_SCAN '.length));
      arr.forEach(renderDriverCard);
      let cur = arr.find((x) => x.motor === activeMotor);
      if (cur && !cur.connected) {
        const onlineOther = arr.find((x) => x.connected);
        if (onlineOther) {
          activeMotor = onlineOther.motor;
          document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.motor) === activeMotor));
          cur = onlineOther;
        }
      }
      if (cur) syncUiFromDriver(cur);
      const found = arr.filter((x) => x.connected).map((x) => `M${x.motor}(#${x.addr})`).join(', ');
      log(found ? `UART online: ${found}` : 'No TMC2209 replied on UART (check power & jumpers).');
    } catch (err) {
      log(`Scan error: ${err.message}`);
    }
  }

  async function readActive() {
    try {
      const line = await apiCmd(`TMC_READ ${activeMotor}`, 'TMC_READ ', 2000);
      const d = JSON.parse(line.slice('TMC_READ '.length));
      renderDriverCard(d);
      syncUiFromDriver(d);
    } catch {}
  }

  async function stopAll() {
    modeSpinning = false;
    mresSpinning = false;
    tensionRunning = false;
    holdEnabled = false;
    btnModeSpin.classList.remove('running');
    btnModeSpin.textContent = 'Spin Motor (600 Hz)';
    btnMresSpin.classList.remove('running');
    btnMresSpin.textContent = 'Spin Motor (800 Hz)';
    btnTensionRun.classList.remove('running');
    btnTensionRun.textContent = 'Start Tension Test';
    btnHoldToggle.classList.remove('active');
    btnHoldToggle.textContent = 'Hold Shaft: OFF';
    try {
      await apiCmd('STOP', 'IDLE', 2000);
      log('Stopped all motors.');
    } catch (err) {
      log(`Stop error: ${err.message}`);
    }
  }

  // Tabs & Motor Selector
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeLab = btn.dataset.lab;
      document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === btn));
      document.querySelectorAll('.lab-panel').forEach((p) => p.classList.toggle('active', p.id === `lab-${activeLab}`));
      if (activeLab === 'bus') scanBus();
      else readActive();
    });
  });

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await stopAll();
      activeMotor = Number(btn.dataset.motor);
      document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      readActive();
    });
  });

  btnStop.addEventListener('click', stopAll);
  btnScan.addEventListener('click', scanBus);

  // Lab 2: StealthChop2 vs SpreadCycle
  btnModeSpin.addEventListener('click', async () => {
    if (modeSpinning) return stopAll();
    try {
      const cmd = activeMotor === 1 ? 'SET 600 0' : 'SET 0 600';
      await apiCmd(cmd, 'RUN');
      modeSpinning = true;
      btnModeSpin.classList.add('running');
      btnModeSpin.textContent = 'Stop Spin';
      log(`Spinning M${activeMotor} at 600 Hz — click StealthChop2 / SpreadCycle to hear the switch.`);
    } catch (err) { log(err.message); }
  });

  async function setMode(mode) {
    try {
      const line = await apiCmd(`TMC_MODE ${activeMotor} ${mode}`, 'TMC_OK ');
      const d = JSON.parse(line.slice('TMC_OK '.length));
      syncUiFromDriver(d);
      log(`M${activeMotor} switched to ${mode === 'stealth' ? 'StealthChop2 (Silent)' : 'SpreadCycle (Torque)'}.`);
    } catch (err) { log(err.message); }
  }
  btnStealth.addEventListener('click', () => setMode('stealth'));
  btnSpread.addEventListener('click', () => setMode('spread'));

  // Lab 3: Current & Cool Standstill
  let curTimer = null;
  function pushCurrent() {
    irunVal.textContent = `${sliderIrun.value} / 31`;
    iholdVal.textContent = `${sliderIhold.value} / 31`;
    clearTimeout(curTimer);
    curTimer = setTimeout(async () => {
      try {
        const line = await apiCmd(`TMC_CURRENT ${activeMotor} ${sliderIrun.value} ${sliderIhold.value} 20`, 'TMC_OK ');
        syncUiFromDriver(JSON.parse(line.slice('TMC_OK '.length)));
        log(`Updated M${activeMotor}: IRUN=${sliderIrun.value}, IHOLD=${sliderIhold.value}.`);
      } catch (err) { log(err.message); }
    }, 120);
  }
  sliderIrun.addEventListener('input', pushCurrent);
  sliderIhold.addEventListener('input', pushCurrent);

  btnHoldToggle.addEventListener('click', async () => {
    try {
      const next = holdEnabled ? 'off' : 'on';
      const line = await apiCmd(`TMC_HOLD ${activeMotor} ${next}`, 'TMC_OK ');
      syncUiFromDriver(JSON.parse(line.slice('TMC_OK '.length)));
      log(`M${activeMotor} shaft hold ${next.toUpperCase()} — watch CS_ACTUAL drop to IHOLD after 0.4 s.`);
    } catch (err) { log(err.message); }
  });

  btnCurSpin.addEventListener('click', async () => {
    try {
      await apiCmd(`JOG ${activeMotor} 700 1500`, 'RUN');
      log(`Pulsing M${activeMotor} for 1.5 s (watch CS_ACTUAL jump to IRUN).`);
    } catch (err) { log(err.message); }
  });

  // Lab 4: Dynamic Microstepping
  btnMresSpin.addEventListener('click', async () => {
    if (mresSpinning) return stopAll();
    try {
      const cmd = activeMotor === 1 ? 'SET 800 0' : 'SET 0 800';
      await apiCmd(cmd, 'RUN');
      mresSpinning = true;
      btnMresSpin.classList.add('running');
      btnMresSpin.textContent = 'Stop Spin';
      log(`Spinning M${activeMotor} at 800 Hz — click resolutions below to change speed live.`);
    } catch (err) { log(err.message); }
  });

  document.querySelectorAll('.mres-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const mres = Number(btn.dataset.mres);
        const line = await apiCmd(`TMC_MRES ${activeMotor} ${mres}`, 'TMC_OK ');
        syncUiFromDriver(JSON.parse(line.slice('TMC_OK '.length)));
        log(`M${activeMotor} set to 1/${mres} microstepping in software.`);
      } catch (err) { log(err.message); }
    });
  });

  // Lab 5: StallGuard4 Tension Sensing Chart
  function drawSgChart() {
    const w = sgCanvas.width;
    const h = sgCanvas.height;
    sgCtx.clearRect(0, 0, w, h);

    // Subtle horizontal grid (0..510)
    sgCtx.strokeStyle = 'rgba(255,255,255,0.07)';
    sgCtx.lineWidth = 1;
    sgCtx.font = '11px ui-monospace, monospace';
    sgCtx.fillStyle = '#64748b';
    for (const v of [100, 200, 300, 400, 500]) {
      const y = h - (v / 512) * h;
      sgCtx.beginPath();
      sgCtx.moveTo(0, y);
      sgCtx.lineTo(w, y);
      sgCtx.stroke();
      sgCtx.fillText(String(v), 8, y - 4);
    }

    // Threshold line
    const thresh = Number(sliderSgThresh.value);
    if (thresh > 0) {
      const ty = h - (thresh / 512) * h;
      sgCtx.save();
      sgCtx.strokeStyle = '#f59e0b';
      sgCtx.lineWidth = 2;
      sgCtx.setLineDash([7, 5]);
      sgCtx.beginPath();
      sgCtx.moveTo(0, ty);
      sgCtx.lineTo(w, ty);
      sgCtx.stroke();
      sgCtx.fillStyle = '#fbbf24';
      sgCtx.fillText(`AUTO-STOP ≤ ${thresh}`, 60, Math.max(14, ty - 6));
      sgCtx.restore();
    }

    if (sgSamples.length < 2) return;
    sgCtx.strokeStyle = '#38bdf8';
    sgCtx.lineWidth = 2.5;
    sgCtx.beginPath();
    sgSamples.forEach((val, i) => {
      const x = (i / (MAX_SAMPLES - 1)) * w;
      const y = h - (Math.min(512, val) / 512) * h;
      if (i === 0) sgCtx.moveTo(x, y);
      else sgCtx.lineTo(x, y);
    });
    sgCtx.stroke();
  }

  sliderSgRate.addEventListener('input', () => { sgRateVal.textContent = `${sliderSgRate.value} Hz`; });
  sliderSgThresh.addEventListener('input', () => {
    sgThreshVal.textContent = sliderSgThresh.value === '0' ? '0 (monitor only)' : sliderSgThresh.value;
    drawSgChart();
  });

  btnTensionRun.addEventListener('click', async () => {
    if (tensionRunning) return stopAll();
    sgSamples.length = 0;
    drawSgChart();
    try {
      const rate = Number(sliderSgRate.value);
      const thresh = Number(sliderSgThresh.value);
      await apiCmd(`TMC_TENSION ${activeMotor} ${rate} ${thresh} 20000`, 'TMC_TENSION_START');
      tensionRunning = true;
      btnTensionRun.classList.add('running');
      btnTensionRun.textContent = 'Stop Test';
      tensionStatus.textContent = `Monitoring M${activeMotor} at ${rate} Hz — pinch shaft gently to see SG_RESULT drop!`;
      log(`Started StallGuard4 tension test on M${activeMotor} (thresh=${thresh}).`);
    } catch (err) { log(err.message); }
  });

  // Live SSE Event Stream
  const es = new EventSource('/api/events');
  es.addEventListener('status', (e) => {
    const st = JSON.parse(e.data);
    connDot.classList.toggle('online', st.connected);
    connLabel.textContent = st.connected ? `Connected · ${st.port}` : (st.error || 'Disconnected');
    if (st.connected) setTimeout(scanBus, 250);
  });

  es.addEventListener('rx', (e) => {
    const { line } = JSON.parse(e.data);
    if (line.startsWith('SG ')) {
      const parts = line.split(' ');
      const val = Number(parts[2]);
      sgLiveVal.textContent = String(val);
      sgSamples.push(val);
      if (sgSamples.length > MAX_SAMPLES) sgSamples.shift();
      drawSgChart();
    } else if (line.startsWith('TMC_TENSION_TRIP ')) {
      const parts = line.split(' ');
      tensionRunning = false;
      btnTensionRun.classList.remove('running');
      btnTensionRun.textContent = 'Start Tension Test';
      tensionStatus.textContent = `AUTO-STOP TRIGGERED on M${parts[1]}! Load reached SG_RESULT = ${parts[2]}.`;
      log(`StallGuard4 auto-stop triggered on M${parts[1]} (SG=${parts[2]}).`);
    } else if (line.startsWith('TMC_TENSION_DONE')) {
      tensionRunning = false;
      btnTensionRun.classList.remove('running');
      btnTensionRun.textContent = 'Start Tension Test';
      tensionStatus.textContent = 'Tension test completed (20 s window finished).';
    }
  });

  // Poll CS_ACTUAL live while in Lab 3 (Cool Standstill) so the user watches IRUN -> IHOLD drop!
  setInterval(() => {
    if (activeLab === 'current' && !tensionRunning) {
      readActive();
    }
  }, 600);

  window.addEventListener('keydown', (e) => {
    if (e.key === ' ' && e.target.tagName !== 'INPUT') {
      e.preventDefault();
      stopAll();
    }
  });

  drawSgChart();
})();
