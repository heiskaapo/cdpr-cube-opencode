'use strict';

const $ = (id) => document.getElementById(id);

let latestState = null;
const heldKeys = new Set();
const heldMotors = new Map(); // motorId -> +1 | -1
let teleopHeartbeat = null;
let manualHeartbeat = null;
let camTimer = null;

async function api(path, body = null) {
  const opts = body != null
    ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    : { method: 'GET' };
  const r = await fetch(path, opts);
  return r.json().catch(() => ({}));
}

function getAdAxis() {
  return latestState?.config?.adAxis || $('selAdAxis').value || 'yaw';
}

function computeTeleopVector() {
  let vx = 0, vy = 0, vz = 0;
  let vRoll = 0, vPitch = 0, vYaw = 0;

  // Arrow keys => XY translation
  if (heldKeys.has('ArrowRight')) vx += 1;
  if (heldKeys.has('ArrowLeft')) vx -= 1;
  if (heldKeys.has('ArrowUp')) vy += 1;
  if (heldKeys.has('ArrowDown')) vy -= 1;

  // Z up/down => R/F or PageUp/PageDown
  if (heldKeys.has('r') || heldKeys.has('PageUp')) vz += 1;
  if (heldKeys.has('f') || heldKeys.has('PageDown')) vz -= 1;

  // Rotations => A/W/D (+ S/Q/E)
  const adAxis = getAdAxis();
  if (heldKeys.has('w')) vPitch += 1;
  if (heldKeys.has('s')) vPitch -= 1;
  if (adAxis === 'yaw') {
    if (heldKeys.has('a')) vYaw -= 1;
    if (heldKeys.has('d')) vYaw += 1;
    if (heldKeys.has('q')) vRoll -= 1;
    if (heldKeys.has('e')) vRoll += 1;
  } else {
    if (heldKeys.has('a')) vRoll -= 1;
    if (heldKeys.has('d')) vRoll += 1;
    if (heldKeys.has('q')) vYaw -= 1;
    if (heldKeys.has('e')) vYaw += 1;
  }

  return {
    vx, vy, vz, vRoll, vPitch, vYaw,
    keys: Array.from(heldKeys),
  };
}

function sendTeleopInput() {
  const vec = computeTeleopVector();
  const active = Boolean(vec.vx || vec.vy || vec.vz || vec.vRoll || vec.vPitch || vec.vYaw);
  api('/api/teleop/input', vec).catch(() => {});

  // Highlight active visual keycaps
  document.querySelectorAll('.kcap[data-key]').forEach((el) => {
    const k = el.dataset.key;
    el.classList.toggle('pressed', heldKeys.has(k));
  });

  if (active && !teleopHeartbeat) {
    teleopHeartbeat = setInterval(() => {
      const v = computeTeleopVector();
      const still = Boolean(v.vx || v.vy || v.vz || v.vRoll || v.vPitch || v.vYaw);
      api('/api/teleop/input', v).catch(() => {});
      if (!still) {
        clearInterval(teleopHeartbeat);
        teleopHeartbeat = null;
      }
    }, 130);
  } else if (!active && teleopHeartbeat) {
    clearInterval(teleopHeartbeat);
    teleopHeartbeat = null;
  }
}

function sendManualMotors() {
  const dirs = {};
  for (const [id, d] of heldMotors.entries()) dirs[id] = d;
  api('/api/manual', { dirs }).catch(() => {});
  if (heldMotors.size > 0 && !manualHeartbeat) {
    manualHeartbeat = setInterval(() => {
      const d = {};
      for (const [id, dir] of heldMotors.entries()) d[id] = dir;
      api('/api/manual', { dirs: d }).catch(() => {});
      if (heldMotors.size === 0) {
        clearInterval(manualHeartbeat);
        manualHeartbeat = null;
      }
    }, 140);
  } else if (heldMotors.size === 0 && manualHeartbeat) {
    clearInterval(manualHeartbeat);
    manualHeartbeat = null;
  }
}

function normKey(e) {
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight' ||
      e.key === 'PageUp' || e.key === 'PageDown') {
    return e.key;
  }
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

const TELEOP_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'PageUp', 'PageDown', 'a', 'w', 'd', 's', 'q', 'e', 'r', 'f',
]);

window.addEventListener('keydown', (e) => {
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

  if (e.code === 'Space') {
    e.preventDefault();
    heldKeys.clear();
    heldMotors.clear();
    sendTeleopInput();
    api('/api/rig/stop', {});
    return;
  }

  if (e.code === 'Enter' && latestState?.pairCal?.running && !e.repeat) {
    e.preventDefault();
    api('/api/pair/mark-stop', {});
    return;
  }

  const k = normKey(e);
  if (k === 'l' && !e.repeat) {
    e.preventDefault();
    api('/api/level/once', {});
    return;
  }
  if (k === 't' && !e.repeat) {
    e.preventDefault();
    api('/api/tension/equalize', {});
    return;
  }

  // Shift+W maps to Pitch - ('s') as convenience for A/W/D-only users
  if (k === 'w' && e.shiftKey) {
    e.preventDefault();
    if (!heldKeys.has('s')) { heldKeys.add('s'); sendTeleopInput(); }
    return;
  }

  if (TELEOP_KEYS.has(k)) {
    e.preventDefault();
    if (!heldKeys.has(k)) {
      heldKeys.add(k);
      sendTeleopInput();
    }
    return;
  }

  // Direct individual motor keys 1..8 (Shift = let OUT)
  if (/^Digit[1-8]$/.test(e.code)) {
    e.preventDefault();
    const id = Number(e.code.slice(5));
    const dir = e.shiftKey ? -1 : 1;
    if (heldMotors.get(id) !== dir) {
      heldMotors.set(id, dir);
      sendManualMotors();
    }
  }
});

window.addEventListener('keyup', (e) => {
  const k = normKey(e);
  let changed = false;
  if (heldKeys.delete(k)) changed = true;
  if (k === 'w' && heldKeys.delete('s')) changed = true;
  if (changed) sendTeleopInput();

  if (/^Digit[1-8]$/.test(e.code)) {
    const id = Number(e.code.slice(5));
    if (heldMotors.delete(id)) sendManualMotors();
  }
});

window.addEventListener('blur', () => {
  if (heldKeys.size > 0) { heldKeys.clear(); sendTeleopInput(); }
  if (heldMotors.size > 0) { heldMotors.clear(); sendManualMotors(); }
});

// Mouse/touch press-and-hold on on-screen keycaps
document.querySelectorAll('.kcap[data-key]').forEach((btn) => {
  const k = btn.dataset.key;
  const down = (ev) => { ev.preventDefault(); heldKeys.add(k); sendTeleopInput(); };
  const up = () => { if (heldKeys.delete(k)) sendTeleopInput(); };
  btn.addEventListener('pointerdown', down);
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointerleave', up);
  btn.addEventListener('pointercancel', up);
});

// Buttons & sliders
$('btnModeLive').onclick = () => api('/api/rig/connect', { mode: 'LIVE' });
$('btnModeSim').onclick = () => api('/api/rig/connect', { mode: 'SIM' });
$('btnStop').onclick = () => { heldKeys.clear(); heldMotors.clear(); sendTeleopInput(); api('/api/rig/stop', {}); };
$('btnRelease').onclick = () => { heldKeys.clear(); heldMotors.clear(); sendTeleopInput(); api('/api/rig/release', {}); };
$('btnLevelOnce').onclick = () => api('/api/level/once', {});
$('btnLevelCont').onclick = () => api('/api/level/toggle', {});
$('btnMarkCenter').onclick = () => api('/api/anchor/mark', {});
$('btnEqualize').onclick = () => api('/api/tension/equalize', {});
$('btnProbe').onclick = () => api('/api/tension/probe', {});

function getPairOpts() {
  return {
    stopMode: $('selStopMode').value,
    mode: $('selPairMode').value,
    otherMotors: $('selPairOther').value,
    jumpThreshold: Number($('rngJumpThr').value),
  };
}
$('btnPairAll').onclick = (e) => { e.currentTarget.blur(); api('/api/pair/start', { ...getPairOpts(), pairIndices: [1, 2, 3, 4] }); };
$('btnPairStop').onclick = (e) => { e.currentTarget.blur(); api('/api/pair/stop', {}); };
$('btnMarkHook').onclick = (e) => { e.currentTarget.blur(); api('/api/pair/mark-stop', {}); };
document.querySelectorAll('[data-pair]').forEach((b) => {
  b.onclick = (e) => { e.currentTarget.blur(); api('/api/pair/start', { ...getPairOpts(), pairIndices: [Number(b.dataset.pair)] }); };
});
$('selStopMode').onchange = () => api('/api/pair/config', getPairOpts());
$('selPairMode').onchange = () => api('/api/pair/config', getPairOpts());
$('selPairOther').onchange = () => api('/api/pair/config', getPairOpts());
$('rngJumpThr').oninput = () => { $('valJumpThr').textContent = `+${$('rngJumpThr').value}`; };
$('rngJumpThr').onchange = () => api('/api/pair/config', getPairOpts());

$('selAdAxis').onchange = () => api('/api/config', { adAxis: $('selAdAxis').value });
$('selXyFrame').onchange = () => api('/api/config', { xyFrame: $('selXyFrame').value });
$('chkImuYaw').onchange = () => api('/api/config', { useImuYaw: $('chkImuYaw').checked });
$('chkActiveTension').onchange = () => api('/api/config', { activeTensionOn: $('chkActiveTension').checked });

$('rngXySpd').oninput = () => { $('valXySpd').textContent = $('rngXySpd').value; };
$('rngXySpd').onchange = () => api('/api/config', { xySpeedMmS: Number($('rngXySpd').value) });
$('rngRotSpd').oninput = () => { $('valRotSpd').textContent = $('rngRotSpd').value; };
$('rngRotSpd').onchange = () => api('/api/config', { rotSpeedDegS: Number($('rngRotSpd').value) });
$('rngFeed').oninput = () => { $('valFeed').textContent = $('rngFeed').value; };
$('rngFeed').onchange = () => api('/api/config', { feedMmS: Number($('rngFeed').value) });
$('rngTension').oninput = () => {
  const pct = Number($('rngTension').value);
  $('valTargetTension').textContent = pct;
  $('valTargetSg').textContent = Math.round(200 - (pct / 100) * 140);
};
$('rngTension').onchange = () => api('/api/config', { targetTensionPct: Number($('rngTension').value) });

// Draw live Artificial Horizon + center target reticle on camera overlay
function drawHorizon(att) {
  const canvas = $('horizonCanvas');
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const cx = w / 2, cy = h / 2;
  ctx.clearRect(0, 0, w, h);

  // Center crosshair
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - 18, cy); ctx.lineTo(cx + 18, cy);
  ctx.moveTo(cx, cy - 18); ctx.lineTo(cx, cy + 18);
  ctx.stroke();

  if (!att) return;
  const rollRad = (att.imuRollDeg || 0) * Math.PI / 180;
  const pitchPx = Math.max(-55, Math.min(55, (att.imuPitchDeg || 0) * 2.2));
  const color = att.isLevel ? '#4ade80' : (att.tiltMagDeg > 12 ? '#f87171' : '#fbbf24');

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rollRad);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-64, pitchPx); ctx.lineTo(-14, pitchPx);
  ctx.moveTo(14, pitchPx); ctx.lineTo(64, pitchPx);
  ctx.stroke();
  ctx.restore();

  // Yaw heading arc at top
  const yaw = att.yawDeg || 0;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.fillRect(cx - 46, 6, 92, 18);
  ctx.fillStyle = '#7dd3fc';
  ctx.font = 'bold 11px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(`YAW ${yaw >= 0 ? '+' : ''}${yaw.toFixed(1)}°`, cx, 19);
}

function renderMotors(motors) {
  const grid = $('motorGrid');
  if (grid.childElementCount !== motors.length) {
    grid.innerHTML = motors.map((m) => `
      <div class="m-card" id="mc-${m.id}">
        <div class="m-top">
          <span class="m-name">M${m.id} · ${m.corner}</span>
          <span class="mono sm-txt" id="mu-${m.id}">—</span>
        </div>
        <div class="m-sub" id="ms-${m.id}">—</div>
        <div class="m-bar"><div class="m-fill" id="mf-${m.id}" style="width:0%"></div></div>
        <div class="m-stats">
          <span id="mt-${m.id}">T: —</span>
          <span id="md-${m.id}">Δ: 0.0</span>
        </div>
        <div class="m-dir-row">
          <button type="button" data-test="${m.id}">Test +3mm IN</button>
          <button type="button" data-flip="${m.id}">Flip Dir</button>
        </div>
      </div>
    `).join('');

    grid.querySelectorAll('[data-test]').forEach((b) => {
      b.onclick = () => api('/api/motor/test-in', { motorId: Number(b.dataset.test), mm: 3.0 });
    });
    grid.querySelectorAll('[data-flip]').forEach((b) => {
      b.onclick = () => api('/api/motor/flip-dir', { motorId: Number(b.dataset.flip) });
    });
  }

  for (const m of motors) {
    const card = $(`mc-${m.id}`);
    const moving = Math.abs(m.lastMm || 0) >= 0.05 || (m.manualDir || 0) !== 0;
    card.classList.toggle('moving', moving);

    const uEl = $(`mu-${m.id}`);
    uEl.textContent = `${m.uart} · dir=${m.reelDir > 0 ? '+1' : '-1'}`;
    uEl.style.color = m.uart === 'UART_OK' ? '#4ade80' : '#f87171';

    $(`ms-${m.id}`).textContent = `B${m.board} ${m.port || ''} · 1/${m.mres} · I${m.irun}/${m.ihold}`;

    const fill = $(`mf-${m.id}`);
    const pct = m.tensionPct == null ? 0 : m.tensionPct;
    fill.style.width = `${pct}%`;
    fill.className = 'm-fill' + (m.tensionPct == null ? '' : (pct < 28 ? ' low' : (pct > 80 ? ' high' : '')));

    $(`mt-${m.id}`).textContent = m.tensionPct == null ? 'T: —' : `T: ${m.tensionPct}% (SG ${m.sgResult})`;
    const trimStr = m.lastTrimMm ? ` trim ${m.lastTrimMm > 0 ? '+' : ''}${m.lastTrimMm.toFixed(2)}` : '';
    $(`md-${m.id}`).textContent = `Δ: ${(m.lastMm || 0) >= 0 ? '+' : ''}${(m.lastMm || 0).toFixed(2)}${trimStr}`;
  }
}

function renderLogs(logs) {
  const box = $('logBox');
  box.innerHTML = logs.slice(-50).map((l) => {
    const t = (l.at || '').slice(11, 19);
    return `<div class="log-line ${l.level || 'info'}">[${t}] ${escapeHtml(l.msg)}</div>`;
  }).join('');
  box.scrollTop = box.scrollHeight;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderState(st) {
  latestState = st;

  const bRig = $('badgeRig');
  bRig.textContent = st.rigConnected ? `RIG: ${st.mode} OK` : `RIG: ${st.mode} OFF`;
  bRig.className = 'badge ' + (st.rigConnected ? 'ok' : 'err');

  const bImu = $('badgeImu');
  bImu.textContent = st.phone.imuOnline
    ? `IMU: PHONE (${st.phone.sampleRateHz}Hz)`
    : `IMU: ${st.phone.imuSource.toUpperCase()}`;
  bImu.className = 'badge ' + (st.phone.imuOnline ? 'ok' : 'warn');

  const bLoop = $('badgeLoop');
  bLoop.textContent = st.loopState;
  bLoop.className = 'badge ' + (st.loopState === 'IDLE' ? '' : (st.loopState === 'STOPPED' ? 'err' : 'active'));

  $('camStatus').textContent = st.phone.camOnline ? `CAM LIVE · ${st.phone.camFps} FPS` : `CAM ${st.phone.camSource}`;
  $('phoneLink').href = st.phone.wlanUrl;
  $('phoneLink').textContent = st.phone.wlanUrl;

  const att = st.attitude;
  $('hudRoll').textContent = `${att.imuRollDeg.toFixed(1)}°`;
  $('hudPitch').textContent = `${att.imuPitchDeg.toFixed(1)}°`;
  $('hudYaw').textContent = `${att.yawDeg.toFixed(1)}°`;
  $('hudTilt').textContent = `${att.tiltMagDeg.toFixed(1)}°`;
  drawHorizon(att);

  const c = st.config;
  if ($('selAdAxis').value !== c.adAxis) $('selAdAxis').value = c.adAxis;
  if ($('selXyFrame').value !== c.xyFrame) $('selXyFrame').value = c.xyFrame;
  $('lblA').textContent = c.adAxis === 'yaw' ? 'Yaw -' : 'Roll -';
  $('lblD').textContent = c.adAxis === 'yaw' ? 'Yaw +' : 'Roll +';
  $('lblQ').textContent = c.adAxis === 'yaw' ? 'Roll -' : 'Yaw -';
  $('lblE').textContent = c.adAxis === 'yaw' ? 'Roll +' : 'Yaw +';

  $('chkImuYaw').checked = Boolean(c.useImuYaw);
  $('chkActiveTension').checked = Boolean(c.activeTensionOn);
  $('valTargetTension').textContent = Math.round(c.targetTensionPct);
  $('valTargetSg').textContent = st.tensionSummary.targetSg;
  if (document.activeElement !== $('rngTension')) $('rngTension').value = c.targetTensionPct;

  const bLvl = $('badgeLevel');
  bLvl.textContent = c.autoLevelMode === 'continuous'
    ? (att.isLevel ? 'HOLDING FLAT' : 'LEVELING')
    : (c.autoLevelMode === 'once' ? 'ONE-SHOT' : 'OFF');
  bLvl.className = 'badge ' + (c.autoLevelMode === 'off' ? '' : (att.isLevel ? 'ok' : 'active'));

  const btnCont = $('btnLevelCont');
  btnCont.textContent = c.autoLevelMode === 'continuous' ? 'Continuous Auto-Level: ON' : 'Continuous Auto-Level: OFF';
  btnCont.classList.toggle('on', c.autoLevelMode === 'continuous');

  $('valPose').textContent = st.poseMm.map((v) => v.toFixed(1)).join(', ');
  const imu = st.phone.imu;
  $('valGrav').textContent = `${imu.gx.toFixed(2)}, ${imu.gy.toFixed(2)}, ${imu.gz.toFixed(2)}`;
  $('valImuHz').textContent = `${st.phone.sampleRateHz} Hz`;

  const ts = st.tensionSummary;
  $('valAvgT').textContent = ts.avgPct == null ? '—' : `${ts.avgPct}%`;
  $('valSpreadT').textContent = ts.spreadPct == null ? '—' : `${ts.spreadPct}%`;
  $('valProbed').textContent = `${ts.probedCount}/8`;
  $('valNullNorm').textContent = `${(ts.lastNullSpaceNorm || 0).toFixed(2)} mm`;
  $('valUniform').textContent = st.uniformSummary;

  const pc = st.pairCal || {};
  const bPair = $('badgePair');
  bPair.textContent = pc.running ? `${pc.phase} · M${pc.activeMotorId || ''}` : (pc.phase || 'IDLE');
  bPair.className = 'badge ' + (pc.running ? 'active' : (pc.phase === 'DONE' ? 'ok' : (pc.phase === 'ERROR' ? 'err' : '')));
  if (pc.stopMode && document.activeElement !== $('selStopMode')) $('selStopMode').value = pc.stopMode;
  if (pc.mode && document.activeElement !== $('selPairMode')) $('selPairMode').value = pc.mode;
  if (pc.otherMotors && document.activeElement !== $('selPairOther')) $('selPairOther').value = pc.otherMotors;
  if (pc.jumpThreshold != null && document.activeElement !== $('rngJumpThr')) {
    $('rngJumpThr').value = pc.jumpThreshold;
    $('valJumpThr').textContent = `+${pc.jumpThreshold}`;
  }
  const btnMark = $('btnMarkHook');
  const canMark = Boolean(pc.running && (pc.phase === 'PULL_A' || pc.phase === 'PULL_B' || pc.phase === 'TENSION_PAIR'));
  btnMark.disabled = !canMark;
  btnMark.classList.toggle('on', canMark);
  btnMark.textContent = canMark
    ? (pc.jumpNoticed ? `★ JUMP +${Math.round(pc.jumpNoticeInfo?.deltaT ?? pc.deltaT)}! Stop M${pc.activeMotorId} (Enter)` : `✓ Stop M${pc.activeMotorId} ${pc.activeCorner || ''} / Next (Enter)`)
    : '✓ Stop This Cable / Next (Enter)';

  const pLine = $('pairStatusLine');
  if (pc.running) {
    const jmp = pc.jumpNoticed ? ` · JUMP +${Math.round(pc.jumpNoticeInfo?.deltaT ?? pc.deltaT)}!` : '';
    pLine.textContent = `${pc.activePairName}: M${pc.activeMotorId} ${pc.activeCorner || ''} · base=${pc.baselineT ?? '—'} → now=${pc.currentT ?? '—'} (Δ=${pc.deltaT >= 0 ? '+' : ''}${pc.deltaT ?? 0}) @ ${pc.travelMm || 0}mm${jmp}`;
    pLine.style.color = pc.jumpNoticed ? '#fde68a' : '#7dd3fc';
  } else if (pc.lastHit && pc.lastHit.hit) {
    pLine.textContent = `HOOK MARKED M${pc.lastHit.motorId} ${pc.lastHit.corner}: ${pc.lastHit.baselineT} → ${pc.lastHit.peakT} (+${pc.lastHit.deltaT}) @ ${pc.lastHit.travelMm}mm`;
    pLine.style.color = '#fde68a';
  } else {
    pLine.textContent = 'Ready — select Run All 4 Pairs or Pair 1–4, then press Enter to stop each cable.';
    pLine.style.color = '';
  }

  renderMotors(st.motors || []);
  renderLogs(st.logs || []);
}

function startCamRefresh() {
  if (camTimer) clearInterval(camTimer);
  camTimer = setInterval(() => {
    $('camImg').src = `/api/cam/frame.jpg?t=${Date.now()}`;
  }, 160);
}

function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('state', (ev) => {
    try { renderState(JSON.parse(ev.data)); } catch {}
  });
  es.addEventListener('log', (ev) => {
    try {
      const entry = JSON.parse(ev.data);
      if (latestState) {
        latestState.logs = (latestState.logs || []).concat(entry).slice(-220);
        renderLogs(latestState.logs);
      }
    } catch {}
  });
  es.onerror = () => {
    es.close();
    setTimeout(connectEvents, 1200);
  };
}

api('/api/state').then((st) => { if (st && st.motors) renderState(st); }).catch(() => {});
connectEvents();
startCamRefresh();
