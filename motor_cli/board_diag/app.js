'use strict';

const elGrid = document.getElementById('board-grid');
const elDot = document.getElementById('summary-dot');
const elSummary = document.getElementById('summary-pill');
const elAlert = document.getElementById('usb-alert');
const elLog = document.getElementById('log-bar');
const btnRescan = document.getElementById('btn-rescan');
const btnUsbReset = document.getElementById('btn-usb-reset');
const btnCoilAll = document.getElementById('btn-coil-all');
const btnStop = document.getElementById('btn-stop');

const inRate = document.getElementById('in-rate');
const inThresh = document.getElementById('in-thresh');
const lblRate = document.getElementById('lbl-rate');
const lblThresh = document.getElementById('lbl-thresh');
const btnDir = document.getElementById('btn-dir');
const elSgTitle = document.getElementById('sg-title');
const elSgSub = document.getElementById('sg-sub');
const elSgLive = document.getElementById('sg-live');
const elSgStats = document.getElementById('sg-stats');
const elSgVerdict = document.getElementById('sg-verdict');
const sgCanvas = document.getElementById('sg-canvas');
const sgCtx = sgCanvas.getContext('2d');

let currentState = null;
let testDir = 1;
let sgPoints = [];
let sgActiveMotor = null;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setLog(msg) {
  const ts = new Date().toLocaleTimeString();
  elLog.textContent = `[${ts}] ${msg}`;
}

async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function boardBadge(status) {
  if (status === 'OK') return ['ok', 'UART OK'];
  if (status === 'EXPECTED_STEP_DIR') return ['warn', 'STEP/DIR ONLY (expected)'];
  if (status === 'FAULT') return ['bad', 'UART FAULT'];
  if (status === 'ERROR') return ['bad', 'SERIAL ERROR'];
  return ['muted', 'NOT PLUGGED IN'];
}

function coilBadge(t) {
  if (!t) return ['muted', 'Coil: untested'];
  if (t.status === 'OK') return ['ok', `Coil: ${t.label}`];
  if (t.status === 'OPEN' || t.status === 'FAULT') return ['bad', `Coil: ${t.label}`];
  if (t.status === 'NO_UART' || t.status === 'WARN') return ['warn', `Coil: ${t.label}`];
  return ['muted', `Coil: ${t.label}`];
}

function tensionBadge(t) {
  if (!t) return ['muted', 'Tension: untested'];
  if (t.status === 'OK') return ['ok', `SG: ${t.label}`];
  if (t.status === 'STREAMING') return ['info', `SG: ${t.label}`];
  if (t.status === 'FAULT' || t.status === 'ERROR') return ['bad', `SG: ${t.label}`];
  return ['warn', `SG: ${t.label}`];
}

function drawSgChart() {
  const w = sgCanvas.width;
  const h = sgCanvas.height;
  sgCtx.clearRect(0, 0, w, h);

  // Subtle horizontal grid (0..510)
  sgCtx.strokeStyle = '#e7edf2';
  sgCtx.lineWidth = 1;
  for (const v of [100, 200, 300, 400]) {
    const y = h - (v / 510) * (h - 16) - 8;
    sgCtx.beginPath();
    sgCtx.moveTo(0, y);
    sgCtx.lineTo(w, y);
    sgCtx.stroke();
  }

  // Threshold line
  const thresh = Number(inThresh.value);
  if (thresh > 0) {
    const ty = h - (Math.min(510, thresh) / 510) * (h - 16) - 8;
    sgCtx.strokeStyle = '#d97706';
    sgCtx.setLineDash([6, 4]);
    sgCtx.beginPath();
    sgCtx.moveTo(0, ty);
    sgCtx.lineTo(w, ty);
    sgCtx.stroke();
    sgCtx.setLineDash([]);
  }

  if (!sgPoints.length) return;
  sgCtx.strokeStyle = '#1b6ec2';
  sgCtx.lineWidth = 2.2;
  sgCtx.beginPath();
  const maxPts = Math.max(sgPoints.length, 60);
  sgPoints.forEach((pt, idx) => {
    const x = (idx / Math.max(1, maxPts - 1)) * (w - 20) + 10;
    const y = h - (Math.min(510, pt) / 510) * (h - 16) - 8;
    if (idx === 0) sgCtx.moveTo(x, y);
    else sgCtx.lineTo(x, y);
  });
  sgCtx.stroke();
}

function render(state) {
  currentState = state;
  const boards = state.boards || [];
  const present = boards.filter((b) => b.present).length;
  const uartFaults = boards.filter((b) => b.uartStatus === 'FAULT' || b.uartStatus === 'ERROR').length;
  const onlineMotors = boards.flatMap((b) => b.motors).filter((m) => m.uartOnline).length;

  elSummary.textContent = state.scanning
    ? 'Scanning USB & TMC UART…'
    : `${present}/${boards.length} Boards · ${onlineMotors}/${boards.length * 2} UART Drivers${uartFaults ? ` · ${uartFaults} Fault` : ''}`;

  elDot.className = 'dot ' + (
    state.scanning ? 'warn'
      : uartFaults > 0 ? 'bad'
        : present === 0 ? ''
          : present < boards.length ? 'warn' : 'ok'
  );

  // Alert banner for missing boards or USB Code 43 errors
  const alerts = [];
  if (state.usbErrors && state.usbErrors.length) {
    for (const e of state.usbErrors) {
      alerts.push(`USB Fault (${e.Status}): ${e.FriendlyName} — ${e.InstanceId} (try bypassing hub or swapping USB cable)`);
    }
  }
  if (present === 0 && !state.scanning) {
    alerts.push('No Seeed XIAO RP2040 boards detected on USB. Plug in one or more boards and click Rescan USB.');
  } else if (state.missingMessage) {
    alerts.push(state.missingMessage);
  }
  if (alerts.length) {
    elAlert.textContent = alerts.join(' | ');
    elAlert.className = 'alert' + (state.usbErrors?.length ? ' error' : '');
  } else {
    elAlert.className = 'alert hidden';
  }

  btnRescan.disabled = Boolean(state.busy || state.scanning);
  btnUsbReset.disabled = Boolean(state.busy || state.scanning || present === 0);
  btnCoilAll.disabled = Boolean(state.busy || state.scanning || onlineMotors === 0);

  elGrid.innerHTML = boards.map((b) => {
    const [bCls, bTxt] = boardBadge(b.uartStatus);
    const diagCls = b.uartStatus === 'FAULT' || b.uartStatus === 'ERROR' ? 'bad' : b.uartStatus === 'OK' ? 'ok' : '';
    const pinNote = b.pintestFaults?.length
      ? ` · PINTEST FAULT: ${b.pintestFaults.join(', ')}`
      : b.pintest ? ' · STEP/DIR/EN pins OK' : '';

    const motorsHtml = b.motors.map((m) => {
      const uartCls = m.uartOnline ? 'ok' : (m.expectedUart ? (b.present ? 'bad' : 'muted') : 'warn');
      const uartTxt = m.uartOnline
        ? `UART OK (v0x${(m.tmc?.version || 0).toString(16)}, 1/${m.tmc?.mres || '?'})`
        : (m.expectedUart ? (b.present ? 'UART OFFLINE' : 'Absent') : `STEP/DIR (1/${m.fixedMres || '?'})`);

      const [cCls, cTxt] = coilBadge(m.coilTest);
      const [tCls, tTxt] = tensionBadge(m.tensionTest);
      const canTest = b.connected && m.uartOnline && !state.busy && !state.scanning;

      const details = [];
      if (m.coilTest?.detail) details.push(m.coilTest.detail);
      if (m.tensionTest?.detail) details.push(m.tensionTest.detail);

      return `
        <div class="motor-row">
          <div class="motor-id">
            <strong>M${m.id} · ${esc(m.corner)}</strong>
            <span>ch${m.ch} · Addr ${m.ch - 1} · ${m.reelDir > 0 ? '+IN' : '-IN'}</span>
          </div>
          <div class="motor-badges">
            <span class="badge ${uartCls}">${esc(uartTxt)}</span>
            <span class="badge ${cCls}">${esc(cTxt)}</span>
            <span class="badge ${tCls}">${esc(tTxt)}</span>
          </div>
          <div class="motor-btns">
            <button class="btn small" data-action="coil" data-board="${b.board}" data-ch="${m.ch}" ${canTest ? '' : 'disabled'}>Coil</button>
            <button class="btn small" data-action="tension" data-board="${b.board}" data-ch="${m.ch}" ${canTest ? '' : 'disabled'}>Tension</button>
          </div>
          ${details.length ? `<div class="motor-detail">${esc(details.join(' · '))}</div>` : ''}
        </div>
      `;
    }).join('');

    return `
      <article class="board-card status-${esc(b.uartStatus)}">
        <div class="board-head">
          <div class="board-title">
            <strong>Board ${b.board}</strong>
            <span class="board-meta">${b.present ? `${esc(b.port)} · ${esc(b.serial || '')}` : `expected ${esc(b.expectedPort || '—')}`}</span>
          </div>
          <span class="badge ${bCls}">${esc(bTxt)}</span>
        </div>
        <div class="diag-line ${diagCls}">${esc(b.uartSummary)}${esc(pinNote)}</div>
        ${b.tmcDebug?.raw ? `<div class="raw-line">${esc(b.tmcDebug.raw)}</div>` : ''}
        <div class="motor-list">${motorsHtml}</div>
      </article>
    `;
  }).join('');
}

elGrid.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;
  const board = Number(btn.dataset.board);
  const ch = Number(btn.dataset.ch);
  if (action === 'coil') {
    setLog(`Testing motor coils on Board ${board} ch${ch}...`);
    try {
      await postJson('/api/coil-test', { board, ch });
    } catch (e) {
      setLog(`Coil test error: ${e.message}`);
    }
  } else if (action === 'tension') {
    const rate = Number(inRate.value);
    const thresh = Number(inThresh.value);
    const bObj = currentState?.boards?.find((b) => b.board === board);
    const mObj = bObj?.motors?.find((m) => m.ch === ch);
    const reelDir = mObj?.reelDir === -1 ? -1 : 1;
    sgPoints = [];
    sgActiveMotor = `Board ${board} ch${ch}`;
    elSgTitle.textContent = `StallGuard4 Tension Monitor — Board ${board} ch${ch}`;
    elSgSub.textContent = `${testDir > 0 ? 'IN' : 'OUT'} (${rate * testDir * reelDir} Hz, reelDir=${reelDir > 0 ? '+1' : '-1'}) · thresh=${thresh} · gently pinch shaft to watch SG drop`;
    elSgLive.textContent = '…';
    elSgStats.textContent = 'sampling…';
    elSgVerdict.textContent = 'Running 5 s tension sensing test (press Space to stop)…';
    drawSgChart();
    try {
      const res = await postJson('/api/tension-test', { board, ch, rate, dir: testDir, thresh, maxMs: 5000 });
      const t = res.result;
      elSgVerdict.textContent = `${t.label} — ${t.detail}`;
      if (t.suggestedThresh && Number(inThresh.value) === 0) {
        elSgSub.textContent += ` · Suggested trip thresh: ${t.suggestedThresh}`;
      }
    } catch (e) {
      elSgVerdict.textContent = `Error: ${e.message}`;
      setLog(`Tension test error: ${e.message}`);
    }
  }
});

btnRescan.addEventListener('click', async () => {
  setLog('Rescanning USB ports & TMC2209 UART buses...');
  try { await postJson('/api/rescan'); }
  catch (e) { setLog(`Rescan error: ${e.message}`); }
});

btnUsbReset.addEventListener('click', async () => {
  setLog('Soft-resetting XIAO USB connections (350 ms D+ detach + reboot)...');
  try { await postJson('/api/usb-reset'); }
  catch (e) { setLog(`USB reset error: ${e.message}`); }
});

btnCoilAll.addEventListener('click', async () => {
  setLog('Running 0.9° zero-net-motion coil check on all UART-online motors...');
  try { await postJson('/api/coil-test', { all: true }); }
  catch (e) { setLog(`Coil test error: ${e.message}`); }
});

btnStop.addEventListener('click', async () => {
  try { await postJson('/api/stop'); } catch {}
});

inRate.addEventListener('input', () => { lblRate.textContent = `${inRate.value} Hz`; });
inThresh.addEventListener('input', () => {
  lblThresh.textContent = Number(inThresh.value) === 0 ? '0 (obs)' : inThresh.value;
  drawSgChart();
});
btnDir.addEventListener('click', () => {
  testDir = -testDir;
  btnDir.textContent = `Dir: ${testDir > 0 ? 'IN' : 'OUT'}`;
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && e.target.tagName !== 'INPUT') {
    e.preventDefault();
    postJson('/api/stop').catch(() => {});
  }
});

const sse = new EventSource('/api/events');
sse.addEventListener('state', (ev) => {
  try { render(JSON.parse(ev.data)); } catch {}
});
sse.addEventListener('sg', (ev) => {
  try {
    const d = JSON.parse(ev.data);
    sgPoints.push(d.sg);
    elSgLive.textContent = String(d.sg);
    const min = Math.min(...sgPoints);
    const max = Math.max(...sgPoints);
    elSgStats.textContent = `min ${min} · max ${max} · Δ${max - min}`;
    drawSgChart();
  } catch {}
});
sse.addEventListener('log', (ev) => {
  try { setLog(JSON.parse(ev.data).msg); } catch {}
});

drawSgChart();
