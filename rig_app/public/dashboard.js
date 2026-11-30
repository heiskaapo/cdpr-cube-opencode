'use strict';

(() => {
  const phonePill = document.getElementById('phonePill');
  const imuPill = document.getElementById('imuPill');
  const videoPill = document.getElementById('videoPill');
  const boardsPill = document.getElementById('boardsPill');
  const topMaxRpmRange = document.getElementById('topMaxRpmRange');
  const topMaxRpmLabel = document.getElementById('topMaxRpmLabel');
  const quickHomeBtn = document.getElementById('quickHomeBtn');
  const stopAiBtn = document.getElementById('stopAiBtn');
  const estopBtn = document.getElementById('estopBtn');
  const phoneUrlInput = document.getElementById('phoneUrlInput');
  const copyUrlBtn = document.getElementById('copyUrlBtn');
  const openPhoneLink = document.getElementById('openPhoneLink');

  const cage3dCanvas = document.getElementById('cage3dCanvas');
  const orthoToggleBtn = document.getElementById('orthoToggleBtn');
  const resetPoseBtn = document.getElementById('resetPoseBtn');
  const hookSnapBtn = document.getElementById('hookSnapBtn');
  const hudAngles = document.getElementById('hudAngles');
  const hudPose = document.getElementById('hudPose');

  const remoteVideo = document.getElementById('remoteVideo');
  const relayImg = document.getElementById('relayImg');
  const videoPlaceholder = document.getElementById('videoPlaceholder');
  const fpsLabel = document.getElementById('fpsLabel');
  const refreshWebrtcBtn = document.getElementById('refreshWebrtcBtn');
  const horizonLine = document.getElementById('horizonLine');

  const zeroImuBtn = document.getElementById('zeroImuBtn');
  const valPitch = document.getElementById('valPitch');
  const valRoll = document.getElementById('valRoll');
  const valYaw = document.getElementById('valYaw');
  const valAccelMag = document.getElementById('valAccelMag');
  const valAccelXYZ = document.getElementById('valAccelXYZ');
  const valGyroXYZ = document.getElementById('valGyroXYZ');
  const imuChart = document.getElementById('imuChart');

  const refreshPortsBtn = document.getElementById('refreshPortsBtn');
  const connectBoardsBtn = document.getElementById('connectBoardsBtn');
  const connectMockBtn = document.getElementById('connectMockBtn');
  const disconnectBoardsBtn = document.getElementById('disconnectBoardsBtn');
  const portSamdSelect = document.getElementById('portSamdSelect');
  const portRpSelect = document.getElementById('portRpSelect');
  const microstepSelect = document.getElementById('microstepSelect');
  const jogRpmRange = document.getElementById('jogRpmRange');
  const jogRpmLabel = document.getElementById('jogRpmLabel');
  const motorDeck = document.getElementById('motorDeck');

  const scriptSelect = document.getElementById('scriptSelect');
  const scriptDesc = document.getElementById('scriptDesc');
  const scriptParams = document.getElementById('scriptParams');
  const runScriptBtn = document.getElementById('runScriptBtn');
  const abortScriptBtn = document.getElementById('abortScriptBtn');
  const profileBox = document.getElementById('profileBox');
  const logConsole = document.getElementById('logConsole');

  const cfgMaxLinear = document.getElementById('cfgMaxLinear');
  const cfgMaxRpm = document.getElementById('cfgMaxRpm');
  const cfgSpoolMm = document.getElementById('cfgSpoolMm');
  const cfgFrameW = document.getElementById('cfgFrameW');
  const cfgFrameD = document.getElementById('cfgFrameD');
  const cfgFrameH = document.getElementById('cfgFrameH');
  const cfgInwardMm = document.getElementById('cfgInwardMm');
  const cfgHomeX = document.getElementById('cfgHomeX');
  const cfgHomeY = document.getElementById('cfgHomeY');
  const cfgHomeZ = document.getElementById('cfgHomeZ');
  const pulleyTableBody = document.getElementById('pulleyTableBody');
  const pulleyMap = document.getElementById('pulleyMap');
  const snapRailsBtn = document.getElementById('snapRailsBtn');
  const presetDiamondBtn = document.getElementById('presetDiamondBtn');
  const presetCornersBtn = document.getElementById('presetCornersBtn');
  const saveConfigBtn = document.getElementById('saveConfigBtn');

  let ws = null;
  let pc = null;
  let pendingIce = [];
  let relayObjectUrl = null;
  let frameCount = 0;
  let motorState = null;
  let scriptState = null;
  let robotConfig = null;
  const chartHistory = [];

  const cage3d = window.createCage3D
    ? window.createCage3D(cage3dCanvas, {
        onMove(dirVec, dragFrac) {
          const base = Number(jogRpmRange.value) / 100;
          const speedFraction = Math.max(0.08, Math.min(1, base * dragFrac));
          sendCartesianMove(dirVec, speedFraction);
        },
        onStop() {
          stopAll();
        },
        onPulleyChange(index, nextPulley, commit) {
          document.getElementById(`pRail${index}`).value = nextPulley.rail;
          document.getElementById(`pX${index}`).value = Math.round(nextPulley.x);
          document.getElementById(`pY${index}`).value = Math.round(nextPulley.y);
          document.getElementById(`pZ${index}`).value = Math.round(nextPulley.z);
          const cfg = readConfigFromForm();
          drawPulleyMap(cfg);
          cage3d?.setConfig(cfg);
          if (commit) {
            api('/api/config', 'POST', cfg)
              .then((saved) => {
                applyRobotConfigUI(saved);
                addLog(`Updated M${index + 1} connection point (${nextPulley.rail}: ${nextPulley.x}, ${nextPulley.y}, ${nextPulley.z} mm).`);
              })
              .catch((err) => addLog(err.message, 'err'));
          }
        },
      })
    : null;

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
    });
  });

  function syncOrthoBtn() {
    if (!orthoToggleBtn || !cage3d) return;
    const ortho = cage3d.isOrtho();
    orthoToggleBtn.classList.toggle('active', ortho);
    orthoToggleBtn.textContent = ortho ? 'Ortho' : 'Persp';
  }

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b === btn));
      cage3d?.setView(btn.dataset.view);
      syncOrthoBtn();
    });
  });

  if (orthoToggleBtn) {
    orthoToggleBtn.addEventListener('click', () => {
      if (!cage3d) return;
      cage3d.setOrtho(!cage3d.isOrtho());
      syncOrthoBtn();
    });
    syncOrthoBtn();
  }

  function setPhoneUrl(baseUrl) {
    const base = baseUrl || location.origin;
    const full = `${base.replace(/\/$/, '')}/phone`;
    phoneUrlInput.value = full;
    openPhoneLink.href = full;
  }
  setPhoneUrl();

  function addLog(message, level = 'sys') {
    const line = document.createElement('div');
    line.className = `log-${level}`;
    const ts = new Date().toLocaleTimeString();
    line.textContent = `[${ts}] ${message}`;
    logConsole.appendChild(line);
    while (logConsole.children.length > 150) {
      logConsole.removeChild(logConsole.firstChild);
    }
    logConsole.scrollTop = logConsole.scrollHeight;
  }

  async function api(path, method = 'GET', body = null) {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  const DEFAULT_MOTOR_LABELS = ['oikea-takana', 'oikea-edessä', 'vasen-takana', 'vasen-edessä'];
  let motorLabels = [...DEFAULT_MOTOR_LABELS];
  let calOverlayLabels = null;

  function getMotorLabel(i) {
    return motorLabels[i] || DEFAULT_MOTOR_LABELS[i] || `M${i + 1}`;
  }

  function refreshMotorLabelDisplays() {
    for (let i = 0; i < 4; i++) {
      const lbl = getMotorLabel(i);
      const deckLbl = document.getElementById(`mLabel${i}`);
      if (deckLbl) deckLbl.textContent = lbl;
      const inp = document.getElementById(`pLabel${i}`);
      if (inp && document.activeElement !== inp) inp.value = lbl;
    }
  }

  fetch('/motor_calibration.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((cal) => {
      if (Array.isArray(cal?.labels) && cal.labels.length === 4) {
        calOverlayLabels = cal.labels;
        motorLabels = [...cal.labels];
        refreshMotorLabelDisplays();
        if (robotConfig) {
          robotConfig.pulleys.forEach((p, i) => {
            p.label = motorLabels[i];
          });
          drawPulleyMap(robotConfig);
          cage3d?.setConfig(robotConfig);
        }
      }
    })
    .catch(() => {});

  function buildMotorDeck() {
    motorDeck.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const board = i < 2 ? 'Board 1' : 'Board 2';
      const label = getMotorLabel(i);
      const card = document.createElement('div');
      card.className = 'motor-card';
      card.innerHTML = `
        <div class="motor-head">
          <strong>M${i + 1} <span id="mLabel${i}">${label}</span> (<span id="mBoard${i}">${board}</span>)</strong>
          <span id="mRpm${i}" class="muted">0.0 RPM</span>
        </div>
        <div class="motor-controls">
          <button class="btn btn-small btn-ghost" data-m="${i}" data-step="-10">-</button>
          <input id="mRange${i}" type="range" min="-150" max="150" value="0" step="1">
          <button class="btn btn-small btn-ghost" data-m="${i}" data-step="10">+</button>
          <button class="btn btn-small btn-ghost" data-m="${i}" data-zero="1">0</button>
        </div>
      `;
      motorDeck.appendChild(card);

      const range = card.querySelector(`#mRange${i}`);
      range.addEventListener('input', () => {
        sendMotorTarget(i, Number(range.value));
      });
      card.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (btn.dataset.zero) {
            range.value = 0;
            sendMotorTarget(i, 0);
          } else {
            const next = Math.max(-150, Math.min(150, Number(range.value) + Number(btn.dataset.step)));
            range.value = next;
            sendMotorTarget(i, next);
          }
        });
      });
    }
  }
  buildMotorDeck();

  function sendMotorTarget(index, rpm) {
    api('/api/motors/target', 'POST', { motorIndex: index, rpm }).catch((err) => addLog(err.message, 'err'));
  }

  const DEFAULT_RAILS = ['+X', '-Y', '+Y', '-X'];
  let draggingHook = -1;

  function railAnchor(rail, frame) {
    const halfW = frame.widthMm / 2;
    const halfD = frame.depthMm / 2;
    if (rail === '+X') return { x: halfW, y: 0 };
    if (rail === '-X') return { x: -halfW, y: 0 };
    if (rail === '+Y') return { x: 0, y: halfD };
    return { x: 0, y: -halfD };
  }

  function snapPointToRail(rail, x, y, frame) {
    const halfW = frame.widthMm / 2;
    const halfD = frame.depthMm / 2;
    const clamp = (v, lim) => Math.round(Math.max(-lim, Math.min(lim, v)));
    if (rail === '+X') return { x: Math.round(halfW), y: clamp(y, halfD) };
    if (rail === '-X') return { x: Math.round(-halfW), y: clamp(y, halfD) };
    if (rail === '+Y') return { x: clamp(x, halfW), y: Math.round(halfD) };
    return { x: clamp(x, halfW), y: Math.round(-halfD) };
  }

  function snapToNearestEdge(wx, wy, frame) {
    const halfW = (frame?.widthMm || 500) / 2;
    const halfD = (frame?.depthMm || 500) / 2;
    const clamp = (v, lim) => Math.round(Math.max(-lim, Math.min(lim, v)));
    const cx = clamp(wx, halfW);
    const cy = clamp(wy, halfD);
    const candidates = [
      { rail: '+X', x: Math.round(halfW), y: cy, dist: Math.abs(wx - halfW) },
      { rail: '-X', x: Math.round(-halfW), y: cy, dist: Math.abs(wx + halfW) },
      { rail: '+Y', x: cx, y: Math.round(halfD), dist: Math.abs(wy - halfD) },
      { rail: '-Y', x: cx, y: Math.round(-halfD), dist: Math.abs(wy + halfD) },
    ];
    candidates.sort((a, b) => a.dist - b.dist);
    return { rail: candidates[0].rail, x: candidates[0].x, y: candidates[0].y };
  }

  function buildPulleyTable() {
    pulleyTableBody.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>M${i + 1}</strong></td>
        <td><input id="pLabel${i}" type="text" value="${getMotorLabel(i)}" style="min-width:84px"></td>
        <td>
          <select id="pRail${i}">
            <option value="+X">+X oikea</option>
            <option value="-Y">-Y takana</option>
            <option value="+Y">+Y edessä</option>
            <option value="-X">-X vasen</option>
          </select>
        </td>
        <td><input id="pX${i}" type="number" step="5" value="0"></td>
        <td><input id="pY${i}" type="number" step="5" value="0"></td>
        <td><input id="pZ${i}" type="number" step="5" value="450"></td>
        <td>
          <select id="pSign${i}">
            <option value="1">+1</option>
            <option value="-1">-1</option>
          </select>
        </td>
      `;
      pulleyTableBody.appendChild(tr);

      const railSel = tr.querySelector(`#pRail${i}`);
      railSel.value = DEFAULT_RAILS[i];
      railSel.addEventListener('change', () => {
        const cfg = readConfigFromForm();
        const pt = snapPointToRail(railSel.value, cfg.pulleys[i].x, cfg.pulleys[i].y, cfg.frame);
        document.getElementById(`pX${i}`).value = pt.x;
        document.getElementById(`pY${i}`).value = pt.y;
        const nextCfg = readConfigFromForm();
        drawPulleyMap(nextCfg);
        cage3d?.setConfig(nextCfg);
      });
      tr.querySelectorAll('input, select').forEach((el) => {
        el.addEventListener('input', () => {
          const nextCfg = readConfigFromForm();
          motorLabels = nextCfg.pulleys.map((p) => p.label);
          refreshMotorLabelDisplays();
          drawPulleyMap(nextCfg);
          cage3d?.setConfig(nextCfg);
        });
      });
    }
  }
  buildPulleyTable();

  function readConfigFromForm() {
    const frame = {
      widthMm: Number(cfgFrameW.value) || 500,
      depthMm: Number(cfgFrameD.value) || 500,
      heightMm: Number(cfgFrameH.value) || 450,
      inwardOffsetMm: Math.max(0, Number(cfgInwardMm.value) || 0),
    };
    return {
      frame,
      spoolDrumMm: Number(cfgSpoolMm.value) || 20,
      maxLinearSpeedMmS: Number(cfgMaxLinear.value) || 25,
      maxMotorRpm: Number(cfgMaxRpm.value) || 30,
      homePosMm: {
        x: Number(cfgHomeX.value) || 0,
        y: Number(cfgHomeY.value) || 0,
        z: Number(cfgHomeZ.value) || 220,
      },
      pulleys: [0, 1, 2, 3].map((i) => {
        const zRaw = Number(document.getElementById(`pZ${i}`)?.value);
        const lbl = document.getElementById(`pLabel${i}`)?.value?.trim() || getMotorLabel(i);
        return {
          motor: i + 1,
          label: lbl,
          rail: document.getElementById(`pRail${i}`).value || DEFAULT_RAILS[i],
          x: Number(document.getElementById(`pX${i}`).value) || 0,
          y: Number(document.getElementById(`pY${i}`).value) || 0,
          z: Number.isFinite(zRaw) && zRaw >= 0 ? zRaw : frame.heightMm,
          windSign: Number(document.getElementById(`pSign${i}`).value) === -1 ? -1 : 1,
        };
      }),
    };
  }

  const LEGACY_LABELS = ['oikea', 'takana', 'edessä', 'vasemmalla'];

  function applyRobotConfigUI(cfg) {
    if (!cfg) return;
    const isLegacySet = Array.isArray(cfg.pulleys) && cfg.pulleys.every((p, i) => p.label === LEGACY_LABELS[i]);
    if (isLegacySet && calOverlayLabels) {
      cfg = {
        ...cfg,
        pulleys: cfg.pulleys.map((p, i) => ({ ...p, label: calOverlayLabels[i] || p.label })),
      };
    }
    robotConfig = cfg;
    motorLabels = cfg.pulleys.map((p, i) => p.label || getMotorLabel(i));
    refreshMotorLabelDisplays();
    cfgMaxLinear.value = cfg.maxLinearSpeedMmS;
    cfgMaxRpm.value = cfg.maxMotorRpm;
    cfgSpoolMm.value = cfg.spoolDrumMm;
    cfgFrameW.value = cfg.frame?.widthMm ?? 500;
    cfgFrameD.value = cfg.frame?.depthMm ?? 500;
    cfgFrameH.value = cfg.frame?.heightMm ?? 450;
    cfgInwardMm.value = cfg.frame?.inwardOffsetMm ?? 0;
    cfgHomeX.value = cfg.homePosMm.x;
    cfgHomeY.value = cfg.homePosMm.y;
    cfgHomeZ.value = cfg.homePosMm.z;

    cfg.pulleys.forEach((p, i) => {
      const lblInput = document.getElementById(`pLabel${i}`);
      if (lblInput) lblInput.value = p.label || getMotorLabel(i);
      document.getElementById(`pRail${i}`).value = p.rail || DEFAULT_RAILS[i];
      document.getElementById(`pX${i}`).value = Math.round(p.x);
      document.getElementById(`pY${i}`).value = Math.round(p.y);
      const zInput = document.getElementById(`pZ${i}`);
      if (zInput) zInput.value = Math.round(p.z ?? cfg.frame?.heightMm ?? 450);
      document.getElementById(`pSign${i}`).value = String(p.windSign === -1 ? -1 : 1);
    });

    const cap = Math.max(1, Math.round(cfg.maxMotorRpm));
    if (topMaxRpmRange) topMaxRpmRange.value = String(cap);
    if (topMaxRpmLabel) topMaxRpmLabel.textContent = `${cap} RPM`;
    for (let i = 0; i < 4; i++) {
      const r = document.getElementById(`mRange${i}`);
      if (r) {
        r.min = String(-cap);
        r.max = String(cap);
        if (Math.abs(Number(r.value)) > cap) r.value = String(Math.sign(Number(r.value)) * cap);
      }
    }
    drawPulleyMap(cfg);
    cage3d?.setConfig(cfg);
  }

  function mapMetrics(cfg) {
    const w = pulleyMap.width;
    const h = pulleyMap.height;
    const halfW = (cfg.frame?.widthMm || 500) / 2;
    const halfD = (cfg.frame?.depthMm || 500) / 2;
    const span = Math.max(halfW, halfD, ...cfg.pulleys.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y)))) * 1.28;
    return {
      w,
      h,
      span,
      toX: (x) => w / 2 + (x / span) * (w * 0.42),
      toY: (y) => h / 2 - (y / span) * (h * 0.42),
      fromX: (px) => ((px - w / 2) / (w * 0.42)) * span,
      fromY: (py) => ((h / 2 - py) / (h * 0.42)) * span,
    };
  }

  function drawPulleyMap(cfg) {
    if (!cfg || !pulleyMap) return;
    const ctx = pulleyMap.getContext('2d');
    const { w, h, toX, toY } = mapMetrics(cfg);
    ctx.clearRect(0, 0, w, h);

    const halfW = (cfg.frame?.widthMm || 500) / 2;
    const halfD = (cfg.frame?.depthMm || 500) / 2;

    // Upper inner rail rectangle (cage top perimeter)
    const x0 = toX(-halfW);
    const x1 = toX(halfW);
    const yTop = toY(halfD);
    const yBot = toY(-halfD);
    ctx.strokeStyle = '#3b4d6b';
    ctx.lineWidth = 6;
    ctx.strokeRect(x0, yTop, x1 - x0, yBot - yTop);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 + 3, yTop + 3, x1 - x0 - 6, yBot - yTop - 6);

    // Center crosshairs
    ctx.strokeStyle = '#1b2638';
    ctx.beginPath();
    ctx.moveTo(w / 2, yTop + 4);
    ctx.lineTo(w / 2, yBot - 4);
    ctx.moveTo(x0 + 4, h / 2);
    ctx.lineTo(x1 - 4, h / 2);
    ctx.stroke();

    // Rail direction labels
    ctx.fillStyle = '#8fa2bc';
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('edessä (+Y)', w / 2, Math.max(11, yTop - 6));
    ctx.fillText('takana (-Y)', w / 2, Math.min(h - 4, yBot + 13));
    ctx.textAlign = 'left';

    const hx = toX(cfg.homePosMm.x);
    const hy = toY(cfg.homePosMm.y);

    // Hooks on inner rails looking inward toward cage center
    cfg.pulleys.forEach((p, i) => {
      const px = toX(p.x);
      const py = toY(p.y);

      // Rail mount base on inner rail face
      let bx = px;
      let by = py;
      if (p.rail === '+X') bx = x1;
      else if (p.rail === '-X') bx = x0;
      else if (p.rail === '+Y') by = yTop;
      else if (p.rail === '-Y') by = yBot;

      // Cable line from hook eyelet to platform
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(hx, hy);
      ctx.stroke();

      // Inward-facing hook stem from inner rail face toward center
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(px, py);
      ctx.stroke();

      // Hook eyelet circle
      ctx.fillStyle = draggingHook === i ? '#f59e0b' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#eef3fb';
      ctx.font = 'bold 10px system-ui, sans-serif';
      ctx.fillText(`M${i + 1}`, px + 8, py + 3);
    });

    // Platform center
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(hx, hy, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  function canvasCoords(ev) {
    const rect = pulleyMap.getBoundingClientRect();
    const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return {
      px: ((clientX - rect.left) / rect.width) * pulleyMap.width,
      py: ((clientY - rect.top) / rect.height) * pulleyMap.height,
    };
  }

  function startHookDrag(ev) {
    const cfg = readConfigFromForm();
    const { px, py } = canvasCoords(ev);
    const { toX, toY } = mapMetrics(cfg);
    let best = -1;
    let bestDist = 18;
    cfg.pulleys.forEach((p, i) => {
      const d = Math.hypot(toX(p.x) - px, toY(p.y) - py);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    if (best >= 0) {
      draggingHook = best;
      pulleyMap.style.cursor = 'grabbing';
      ev.preventDefault();
    }
  }

  function moveHookDrag(ev) {
    if (draggingHook < 0) return;
    ev.preventDefault();
    const cfg = readConfigFromForm();
    const { px, py } = canvasCoords(ev);
    const { fromX, fromY } = mapMetrics(cfg);
    const rawX = fromX(px);
    const rawY = fromY(py);
    const snapped = snapToNearestEdge(rawX, rawY, cfg.frame);
    document.getElementById(`pRail${draggingHook}`).value = snapped.rail;
    document.getElementById(`pX${draggingHook}`).value = snapped.x;
    document.getElementById(`pY${draggingHook}`).value = snapped.y;
    const nextCfg = readConfigFromForm();
    drawPulleyMap(nextCfg);
    cage3d?.setConfig(nextCfg);
  }

  function endHookDrag() {
    if (draggingHook >= 0) {
      draggingHook = -1;
      pulleyMap.style.cursor = 'grab';
      const nextCfg = readConfigFromForm();
      drawPulleyMap(nextCfg);
      cage3d?.setConfig(nextCfg);
    }
  }

  pulleyMap.addEventListener('mousedown', startHookDrag);
  pulleyMap.addEventListener('touchstart', startHookDrag, { passive: false });
  window.addEventListener('mousemove', moveHookDrag);
  window.addEventListener('touchmove', moveHookDrag, { passive: false });
  window.addEventListener('mouseup', endHookDrag);
  window.addEventListener('touchend', endHookDrag);

  function sendCartesianMove(dir, customFraction = null) {
    const speedFraction = customFraction == null ? Number(jogRpmRange.value) / 100 : customFraction;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'cartesian_move', dir, speedFraction }));
    } else {
      api('/api/maneuver/cartesian', 'POST', { dir, speedFraction }).catch((err) => addLog(err.message, 'err'));
    }
  }

  function updatePoseUI(pose) {
    if (!pose) return;
    cage3d?.setPose(pose);
    if (hudPose) {
      hudPose.textContent = `X ${Math.round(pose.x)} · Y ${Math.round(pose.y)} · Z ${Math.round(pose.z)} mm`;
    }
  }

  function stopAll() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'motor_stop' }));
    }
    api('/api/motors/stop', 'POST', {}).catch(() => {});
    for (let i = 0; i < 4; i++) {
      const r = document.getElementById(`mRange${i}`);
      if (r) r.value = 0;
    }
  }

  let maxSpeedTimer = null;
  topMaxRpmRange.addEventListener('input', () => {
    const cap = Number(topMaxRpmRange.value);
    topMaxRpmLabel.textContent = `${cap} RPM`;
    cfgMaxRpm.value = String(cap);
    clearTimeout(maxSpeedTimer);
    maxSpeedTimer = setTimeout(() => {
      api('/api/motors/max-speed', 'POST', { maxMotorRpm: cap }).catch((err) => addLog(err.message, 'err'));
    }, 120);
  });
  topMaxRpmRange.addEventListener('change', () => topMaxRpmRange.blur());
  topMaxRpmRange.addEventListener('pointerup', () => topMaxRpmRange.blur());

  quickHomeBtn.addEventListener('click', () => {
    const maxRpm = Number(topMaxRpmRange.value) || 20;
    scriptSelect.value = 'home_phone';
    syncScriptSelection();
    api('/api/scripts/run', 'POST', {
      scriptId: 'home_phone',
      params: { maxRpm, alignYaw: false },
    }).catch((err) => addLog(err.message, 'err'));
  });

  function updateMotorUI(state) {
    motorState = state;
    if (!state) return;
    if (state.connected) {
      boardsPill.textContent = state.mock
        ? 'Boards: Mock'
        : `Boards: ${state.boards.map((b) => b.port).join(' + ')}`;
      boardsPill.className = 'pill pill-on';
      disconnectBoardsBtn.disabled = false;
    } else {
      boardsPill.textContent = 'Boards: Off';
      boardsPill.className = 'pill pill-off';
      disconnectBoardsBtn.disabled = true;
    }

    const liveRpms = [];
    state.motors?.forEach((m, i) => {
      liveRpms[i] = Number(m.rpm) || 0;
      const boardLbl = document.getElementById(`mBoard${i}`);
      if (boardLbl && m.board) boardLbl.textContent = m.board;
      const lbl = document.getElementById(`mRpm${i}`);
      if (lbl) lbl.textContent = `${m.rpm.toFixed(1)} / ${m.targetRpm.toFixed(0)} RPM`;
      const mkLbl = document.getElementById(`mkRpm${i}`);
      if (mkLbl) mkLbl.textContent = `${Math.round(m.rpm)}`;
    });
    cage3d?.setMotors(liveRpms);
  }

  function updateScriptUI(state) {
    scriptState = state;
    if (!state) return;
    runScriptBtn.disabled = state.running;
    if (quickHomeBtn) {
      quickHomeBtn.disabled = state.running;
      quickHomeBtn.textContent = state.running && state.activeScriptId === 'home_phone' ? 'Leveling…' : 'Level Z-Plane';
    }
    abortScriptBtn.disabled = !state.running;

    if (scriptSelect.options.length === 0 && Array.isArray(state.scripts)) {
      state.scripts.forEach((s) => {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = s.name;
        scriptSelect.appendChild(opt);
      });
      syncScriptSelection();
    }

    if (state.profile) {
      const mapLines = (state.profile.motorMap || [])
        .map((m) => `M${m.motor} (${getMotorLabel(m.motor - 1)}): Δpitch=${m.dPitch}, Δroll=${m.dRoll}`)
        .join(' | ');
      profileBox.textContent = `Calibration (${state.profile.updatedAt || 'default'}): ${mapLines}`;
    }
  }

  function syncScriptSelection() {
    if (!scriptState?.scripts) return;
    const def = scriptState.scripts.find((s) => s.id === scriptSelect.value) || scriptState.scripts[0];
    if (!def) return;
    scriptDesc.textContent = def.description;
    scriptParams.value = JSON.stringify(def.params, null, 2);
  }

  function updateImuUI(imu) {
    if (!imu) return;
    valPitch.textContent = `${imu.pitch.toFixed(1)}°`;
    valRoll.textContent = `${imu.roll.toFixed(1)}°`;
    valYaw.textContent = `${imu.yaw.toFixed(1)}°`;
    valAccelMag.textContent = `${imu.accelMag.toFixed(2)} m/s²`;
    valAccelXYZ.textContent = `Accel: ${imu.ax.toFixed(2)}, ${imu.ay.toFixed(2)}, ${imu.az.toFixed(2)}`;
    valGyroXYZ.textContent = `Gyro: ${imu.gx.toFixed(1)}, ${imu.gy.toFixed(1)}, ${imu.gz.toFixed(1)} °/s`;

    hudAngles.textContent = `P ${imu.pitch.toFixed(1)}° · R ${imu.roll.toFixed(1)}° · Y ${imu.yaw.toFixed(1)}°`;
    horizonLine.style.transform = `translateY(${Math.max(-45, Math.min(45, imu.pitch))}px) rotate(${-imu.roll}deg)`;

    if (imuPill) {
      const src = imu.sensorSource || 'live';
      imuPill.textContent = src === 'idle' ? 'IMU: Idle' : `IMU: ${src === 'accel+gyro' ? 'Accel+Gyro' : 'Live'}`;
      imuPill.className = `pill ${src === 'idle' ? 'pill-warn' : 'pill-on'}`;
    }

    cage3d?.setImu(imu);

    chartHistory.push(imu);
    if (chartHistory.length > 140) chartHistory.shift();
    drawChart();
  }

  function drawChart() {
    const ctx = imuChart.getContext('2d');
    const w = imuChart.width;
    const h = imuChart.height;
    ctx.clearRect(0, 0, w, h);

    ctx.strokeStyle = '#1f2a3d';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const plotSeries = (getter, color, scale) => {
      if (chartHistory.length < 2) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      chartHistory.forEach((pt, idx) => {
        const x = (idx / 139) * w;
        const y = h / 2 - Math.max(-1, Math.min(1, getter(pt) / scale)) * (h * 0.42);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    plotSeries((d) => d.pitch, '#38bdf8', 45);
    plotSeries((d) => d.roll, '#22c55e', 45);
    plotSeries((d) => d.accelMag - 9.81, '#f59e0b', 10);
  }

  async function flushPendingIce() {
    if (!pc || !pc.remoteDescription) return;
    while (pendingIce.length > 0) {
      const cand = pendingIce.shift();
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {}
    }
  }

  async function handleWebRtcOffer(sdp) {
    if (pc) {
      try { pc.close(); } catch {}
    }
    pendingIce = [];
    pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    });

    pc.ontrack = (ev) => {
      const mediaStream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      relayImg.hidden = true;
      remoteVideo.hidden = false;
      remoteVideo.srcObject = mediaStream;
      remoteVideo.play().catch(() => {});
      videoPlaceholder.hidden = true;
      videoPill.textContent = 'Video: WebRTC P2P';
      videoPill.className = 'pill pill-on';
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'webrtc-ice', candidate: ev.candidate }));
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (!pc) return;
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        relayImg.hidden = true;
        remoteVideo.hidden = false;
        remoteVideo.play().catch(() => {});
        videoPill.textContent = 'Video: WebRTC P2P';
        videoPill.className = 'pill pill-on';
      }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    await flushPendingIce();
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    ws.send(JSON.stringify({ type: 'webrtc-answer', sdp: pc.localDescription }));
  }

  function trackWebRtcFrames() {
    if (typeof remoteVideo.requestVideoFrameCallback === 'function') {
      const onFrame = () => {
        if (!remoteVideo.hidden && remoteVideo.srcObject) frameCount += 1;
        remoteVideo.requestVideoFrameCallback(onFrame);
      };
      remoteVideo.requestVideoFrameCallback(onFrame);
    }
  }
  trackWebRtcFrames();

  function connectWs() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/ws?role=dashboard`);
    ws.binaryType = 'blob';

    ws.onmessage = async (ev) => {
      if (ev.data instanceof Blob) {
        frameCount += 1;
        const nextUrl = URL.createObjectURL(ev.data);
        relayImg.onload = () => {
          if (relayObjectUrl && relayObjectUrl !== nextUrl) URL.revokeObjectURL(relayObjectUrl);
          relayObjectUrl = nextUrl;
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'frame-ack' }));
          }
        };
        relayImg.onerror = () => {
          URL.revokeObjectURL(nextUrl);
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'frame-ack' }));
          }
        };
        remoteVideo.hidden = true;
        relayImg.hidden = false;
        relayImg.src = nextUrl;
        videoPlaceholder.hidden = true;
        videoPill.textContent = 'Video: WS-JPEG Relay';
        videoPill.className = 'pill pill-on';
        return;
      }

      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (msg.type === 'snapshot') {
        const d = msg.data;
        if (d.publicUrl) setPhoneUrl(d.publicUrl);
        phonePill.textContent = d.phoneConnected ? 'Phone: Online' : 'Phone: Offline';
        phonePill.className = `pill ${d.phoneConnected ? 'pill-on' : 'pill-off'}`;
        if (d.robotConfig) applyRobotConfigUI(d.robotConfig);
        updateMotorUI(d.motors);
        if (d.pose) updatePoseUI(d.pose);
        updateScriptUI(d.scripts);
        if (d.imu) updateImuUI(d.imu);
        if (d.controllerImu) updateControllerImuPill(d.controllerImu);
        if (typeof d.agentStopped === 'boolean') updateAgentStopUI(d.agentStopped);
      } else if (msg.type === 'controller_imu') {
        updateControllerImuPill(msg.data);
      } else if (msg.type === 'ai_session') {
        window.dispatchEvent(new CustomEvent('rig-ai-session', { detail: msg.data }));
      } else if (msg.type === 'agent_control') {
        updateAgentStopUI(msg.agentStopped);
      } else if (msg.type === 'robot_config') {
        applyRobotConfigUI(msg.data);
      } else if (msg.type === 'pose') {
        updatePoseUI(msg.data);
      } else if (msg.type === 'public_url') {
        setPhoneUrl(msg.publicUrl);
      } else if (msg.type === 'phone_presence') {
        phonePill.textContent = msg.connected ? 'Phone: Online' : 'Phone: Offline';
        phonePill.className = `pill ${msg.connected ? 'pill-on' : 'pill-off'}`;
        if (!msg.connected) {
          videoPill.textContent = 'Video: Idle';
          videoPill.className = 'pill pill-off';
        }
      } else if (msg.type === 'imu') {
        updateImuUI(msg.data);
      } else if (msg.type === 'motor_state') {
        updateMotorUI(msg.data);
      } else if (msg.type === 'script_state') {
        updateScriptUI(msg.data);
      } else if (msg.type === 'log') {
        addLog(`${msg.source || 'sys'}: ${msg.message}`, msg.level || 'sys');
      } else if (msg.type === 'webrtc-offer') {
        await handleWebRtcOffer(msg.sdp);
      } else if (msg.type === 'webrtc-ice' && msg.candidate) {
        if (pc && pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
          } catch {}
        } else {
          pendingIce.push(msg.candidate);
        }
      }
    };

    ws.onclose = () => {
      setTimeout(connectWs, 1500);
    };
  }

  setInterval(() => {
    fpsLabel.textContent = `${frameCount} FPS`;
    frameCount = 0;
  }, 1000);

  // Cartesian Maneuver Pad bindings (uses configured pulley geometry & max speed)
  const JOG_DIRS = {
    raise: { x: 0, y: 0, z: 1 },
    lower: { x: 0, y: 0, z: -1 },
    front: { x: 0, y: 1, z: 0 },
    back: { x: 0, y: -1, z: 0 },
    right: { x: 1, y: 0, z: 0 },
    left: { x: -1, y: 0, z: 0 },
  };

  document.querySelectorAll('[data-jog]').forEach((btn) => {
    const action = btn.dataset.jog;
    if (action === 'stop') {
      btn.addEventListener('click', stopAll);
      return;
    }
    const start = (e) => {
      e.preventDefault();
      if (JOG_DIRS[action]) sendCartesianMove(JOG_DIRS[action]);
    };
    const end = (e) => {
      e.preventDefault();
      stopAll();
    };
    btn.addEventListener('mousedown', start);
    btn.addEventListener('touchstart', start);
    btn.addEventListener('mouseup', end);
    btn.addEventListener('mouseleave', end);
    btn.addEventListener('touchend', end);
  });

  jogRpmRange.addEventListener('input', () => {
    jogRpmLabel.textContent = `${jogRpmRange.value}%`;
  });

  [cfgFrameW, cfgFrameD, cfgFrameH, cfgInwardMm, cfgHomeX, cfgHomeY, cfgHomeZ].forEach((el) => {
    el.addEventListener('input', () => {
      const nextCfg = readConfigFromForm();
      drawPulleyMap(nextCfg);
      cage3d?.setConfig(nextCfg);
    });
  });

  if (hookSnapBtn) {
    let snapEnabled = true;
    hookSnapBtn.addEventListener('click', () => {
      snapEnabled = !snapEnabled;
      hookSnapBtn.classList.toggle('active', snapEnabled);
      hookSnapBtn.textContent = snapEnabled ? 'Hooks: Rail Snap' : 'Hooks: Free 3D';
      cage3d?.setSnapHooks(snapEnabled);
    });
  }

  snapRailsBtn.addEventListener('click', () => {
    const cfg = readConfigFromForm();
    cfg.pulleys = cfg.pulleys.map((p) => {
      const pt = snapPointToRail(p.rail, p.x, p.y, cfg.frame);
      return { ...p, x: pt.x, y: pt.y, z: cfg.frame.heightMm };
    });
    applyRobotConfigUI(cfg);
  });

  presetDiamondBtn.addEventListener('click', () => {
    const cfg = readConfigFromForm();
    cfg.pulleys = DEFAULT_RAILS.map((rail, i) => {
      const pt = railAnchor(rail, cfg.frame);
      return { motor: i + 1, label: getMotorLabel(i), rail, x: Math.round(pt.x), y: Math.round(pt.y), z: cfg.frame.heightMm, windSign: cfg.pulleys[i]?.windSign ?? 1 };
    });
    applyRobotConfigUI(cfg);
  });

  presetCornersBtn.addEventListener('click', () => {
    const cfg = readConfigFromForm();
    const halfW = Math.round(cfg.frame.widthMm / 2);
    const halfD = Math.round(cfg.frame.depthMm / 2);
    cfg.pulleys = [
      { motor: 1, label: 'oikea-takana', rail: '+X', x: halfW, y: -halfD, z: cfg.frame.heightMm, windSign: 1 },
      { motor: 2, label: 'oikea-edessä', rail: '+X', x: halfW, y: halfD, z: cfg.frame.heightMm, windSign: 1 },
      { motor: 3, label: 'vasen-takana', rail: '-X', x: -halfW, y: -halfD, z: cfg.frame.heightMm, windSign: 1 },
      { motor: 4, label: 'vasen-edessä', rail: '-X', x: -halfW, y: halfD, z: cfg.frame.heightMm, windSign: -1 },
    ];
    applyRobotConfigUI(cfg);
  });

  saveConfigBtn.addEventListener('click', async () => {
    try {
      const saved = await api('/api/config', 'POST', readConfigFromForm());
      applyRobotConfigUI(saved);
    } catch (err) {
      addLog(err.message, 'err');
    }
  });

  let agentStopped = false;
  function updateAgentStopUI(stopped) {
    agentStopped = Boolean(stopped);
    if (!stopAiBtn) return;
    stopAiBtn.classList.toggle('active', agentStopped);
    stopAiBtn.textContent = agentStopped ? 'AI Stopped (Resume)' : 'Stop AI';
  }

  if (stopAiBtn) {
    stopAiBtn.addEventListener('click', () => {
      if (agentStopped) {
        api('/api/agent/resume', 'POST', {})
          .then(() => updateAgentStopUI(false))
          .catch(() => updateAgentStopUI(false));
        addLog('AI control re-enabled by user.', 'sys');
      } else {
        stopAll();
        api('/api/scripts/abort', 'POST', {}).catch(() => {});
        api('/api/agent/stop', 'POST', {}).catch(() => {});
        updateAgentStopUI(true);
        addLog('AI control stopped and all motors halted by user.', 'err');
      }
    });
  }

  estopBtn.addEventListener('click', stopAll);
  const KEY_MOTOR_MAP = {
    Digit1: 0,
    Numpad1: 0,
    Digit2: 1,
    Numpad2: 1,
    Digit3: 2,
    Numpad3: 2,
    Digit4: 3,
    Numpad4: 3,
  };
  const KEY_CHAR_MOTOR_MAP = { '1': 0, '2': 1, '3': 2, '4': 3 };
  const heldMotors = new Set();
  let reverseHeld = false;

  // Compact bottom-left live motor keybar + error toast (works even when sidebar is hidden)
  const keyHud = document.createElement('div');
  keyHud.className = 'motor-key-hud';
  keyHud.innerHTML = `
    <div class="motor-key-row">
      ${[0, 1, 2, 3].map((i) => `<button type="button" class="motor-key-btn" data-mkey="${i}"><strong>M${i + 1}</strong><span class="mk-key">${i + 1}</span><small id="mkRpm${i}">0</small></button>`).join('')}
      <button type="button" class="motor-key-btn motor-rev-btn" id="mkRevBtn"><strong>REV</strong><span class="mk-key">Space</span></button>
    </div>
    <div id="dashToast" class="dash-toast" hidden></div>
  `;
  document.body.appendChild(keyHud);
  const dashToast = document.getElementById('dashToast');
  const mkRevBtn = document.getElementById('mkRevBtn');
  let toastTimer = null;
  function showToast(text, isErr = false) {
    if (!dashToast) return;
    dashToast.textContent = text;
    dashToast.className = `dash-toast${isErr ? ' is-err' : ''}`;
    dashToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { dashToast.hidden = true; }, 3500);
  }
  const origAddLog = addLog;
  addLog = function addLogWithToast(message, level = 'sys') {
    origAddLog(message, level);
    if (level === 'err') showToast(message, true);
  };

  function syncKeyHud() {
    keyHud.querySelectorAll('[data-mkey]').forEach((btn) => {
      const idx = Number(btn.dataset.mkey);
      btn.classList.toggle('active', heldMotors.has(idx));
      btn.classList.toggle('rev', heldMotors.has(idx) && reverseHeld);
    });
    if (mkRevBtn) mkRevBtn.classList.toggle('active', reverseHeld);
  }

  function updateControllerImuPill(c) {
    const pill = document.getElementById('ctrlImuPill');
    if (!pill || !c) return;
    const tag = c.active ? (c.mode === 'bench' ? 'Ctrl(Bench)' : 'Ctrl(Live)') : 'Ctrl';
    pill.textContent = `${tag}: P ${c.pitchDeg >= 0 ? '+' : ''}${Number(c.pitchDeg).toFixed(1)}° · R ${c.rollDeg >= 0 ? '+' : ''}${Number(c.rollDeg).toFixed(1)}°`;
    pill.className = `pill ${c.active ? 'pill-on' : 'pill-off'}`;
  }

  function pushHeldMotorTargets() {
    syncKeyHud();
    if (heldMotors.size === 0) {
      stopAll();
      return;
    }
    const speed = Math.max(1, Number(topMaxRpmRange?.value) || Number(cfgMaxRpm?.value) || 15);
    const dir = reverseHeld ? -1 : 1;
    const rpms = [0, 0, 0, 0];
    for (const idx of heldMotors) {
      rpms[idx] = dir * speed;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'motor_targets', rpms }));
    } else {
      api('/api/motors/target', 'POST', { rpms }).catch((err) => addLog(err.message, 'err'));
    }
  }

  // Allow mouse/touch press-and-hold on M1-M4 pills too
  keyHud.querySelectorAll('[data-mkey]').forEach((btn) => {
    const idx = Number(btn.dataset.mkey);
    const down = (e) => {
      e.preventDefault();
      if (!heldMotors.has(idx)) {
        heldMotors.add(idx);
        pushHeldMotorTargets();
      }
    };
    const up = (e) => {
      e.preventDefault();
      if (heldMotors.delete(idx)) pushHeldMotorTargets();
    };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('pointerleave', up);
  });
  if (mkRevBtn) {
    mkRevBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      reverseHeld = !reverseHeld;
      syncKeyHud();
      if (heldMotors.size > 0) pushHeldMotorTargets();
    });
  }

  function isTextEditingTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
      const t = (target.type || 'text').toLowerCase();
      return !['range', 'checkbox', 'radio', 'button', 'submit'].includes(t);
    }
    return false;
  }

  function keyToMotorIndex(e) {
    if (e.code in KEY_MOTOR_MAP) return KEY_MOTOR_MAP[e.code];
    if (e.key in KEY_CHAR_MOTOR_MAP) return KEY_CHAR_MOTOR_MAP[e.key];
    return -1;
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      e.preventDefault();
      heldMotors.clear();
      reverseHeld = false;
      syncKeyHud();
      stopAll();
      return;
    }
    if (isTextEditingTarget(e.target)) return;
    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      if (!reverseHeld) {
        reverseHeld = true;
        if (heldMotors.size > 0) pushHeldMotorTargets();
        else syncKeyHud();
      }
      return;
    }
    const idx = keyToMotorIndex(e);
    if (idx >= 0) {
      e.preventDefault();
      if (!heldMotors.has(idx)) {
        heldMotors.add(idx);
        pushHeldMotorTargets();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space' || e.key === ' ') {
      reverseHeld = false;
      if (heldMotors.size > 0) pushHeldMotorTargets();
      else syncKeyHud();
      return;
    }
    const idx = keyToMotorIndex(e);
    if (idx >= 0) {
      if (heldMotors.delete(idx)) {
        pushHeldMotorTargets();
      }
    }
  });

  window.addEventListener('blur', () => {
    if (heldMotors.size > 0 || reverseHeld) {
      heldMotors.clear();
      reverseHeld = false;
      syncKeyHud();
      stopAll();
    }
  });

  if (resetPoseBtn) {
    resetPoseBtn.addEventListener('click', () => {
      api('/api/pose/reset', 'POST', {})
        .then(({ pose }) => {
          updatePoseUI(pose);
          addLog('3D cage position reset to Home.');
        })
        .catch((err) => addLog(err.message, 'err'));
    });
  }

  copyUrlBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(phoneUrlInput.value);
      addLog(`Copied rig-phone URL: ${phoneUrlInput.value}`);
    } catch {
      phoneUrlInput.select();
    }
  });

  refreshWebrtcBtn.addEventListener('click', () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'phone-command', command: 'restart-webrtc' }));
    }
  });

  zeroImuBtn.addEventListener('click', () => {
    api('/api/imu/zero', 'POST', {})
      .then(() => addLog('IMU zero-tilt reference updated.'))
      .catch((err) => addLog(err.message, 'err'));
  });

  refreshPortsBtn.addEventListener('click', async () => {
    try {
      const { ports } = await api('/api/ports');
      const fill = (sel, label) => {
        sel.innerHTML = `<option value="">${label}</option>`;
        ports.forEach((p) => {
          const opt = document.createElement('option');
          opt.value = p.address;
          const tail = p.serial ? ` [${p.serial.slice(-4)}]` : '';
          opt.textContent = `${p.address} — ${p.name}${tail}`;
          sel.appendChild(opt);
        });
      };
      fill(portSamdSelect, 'Auto-detect (Board 1)');
      fill(portRpSelect, 'Auto-detect (Board 2)');
      addLog(`Found ${ports.length} COM port(s).`);
    } catch (err) {
      addLog(err.message, 'err');
    }
  });

  connectBoardsBtn.addEventListener('click', async () => {
    connectBoardsBtn.disabled = true;
    connectBoardsBtn.textContent = 'Connecting…';
    try {
      const samd = portSamdSelect.value;
      const rp = portRpSelect.value;
      const ports = samd && rp ? [samd, rp] : null;
      await api('/api/motors/connect', 'POST', { ports, mock: false });
      addLog('Connected to both XIAO boards.');
    } catch (err) {
      addLog(err.message, 'err');
    } finally {
      connectBoardsBtn.disabled = false;
      connectBoardsBtn.textContent = 'Connect USB';
    }
  });

  connectMockBtn.addEventListener('click', async () => {
    try {
      await api('/api/motors/connect', 'POST', { mock: true });
    } catch (err) {
      addLog(err.message, 'err');
    }
  });

  disconnectBoardsBtn.addEventListener('click', () => {
    api('/api/motors/disconnect', 'POST', {}).catch((err) => addLog(err.message, 'err'));
  });

  microstepSelect.addEventListener('change', () => {
    api('/api/motors/config', 'POST', {
      fullSteps: 200,
      microsteps: Number(microstepSelect.value),
    }).catch((err) => addLog(err.message, 'err'));
  });

  scriptSelect.addEventListener('change', syncScriptSelection);

  runScriptBtn.addEventListener('click', () => {
    let params = {};
    try {
      params = JSON.parse(scriptParams.value || '{}');
    } catch {
      return addLog('Invalid JSON in script parameters.', 'err');
    }
    if (scriptSelect.value === 'ai_align' || (scriptSelect.value === 'wire_tightness' && params?.visionAlign !== false)) {
      document.getElementById('aiSettingsBtn').click();
    }
    api('/api/scripts/run', 'POST', { scriptId: scriptSelect.value, params }).catch((err) =>
      addLog(err.message, 'err')
    );
  });

  abortScriptBtn.addEventListener('click', () => {
    api('/api/scripts/abort', 'POST', {}).catch((err) => addLog(err.message, 'err'));
  });

  connectWs();
})();

// Shortcuts modal bindings
(() => {
  const btn = document.getElementById('shortcutsBtn');
  const modal = document.getElementById('shortcutsModal');
  const closeBtn = document.getElementById('closeShortcutsBtn');
  btn?.addEventListener('click', () => { if (modal) modal.hidden = false; });
  closeBtn?.addEventListener('click', () => { if (modal) modal.hidden = true; });
  modal?.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  window.addEventListener('keydown', (e) => {
    if (['TEXTAREA', 'INPUT', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === '?' && modal) modal.hidden = !modal.hidden;
    else if (e.key === 'Escape' && modal && !modal.hidden) modal.hidden = true;
  });
})();

// AI session popup and OpenRouter settings
(() => {
  const openBtn = document.getElementById('aiSettingsBtn');
  const modal = document.getElementById('aiSettingsModal');
  const closeBtn = document.getElementById('closeAiSettingsBtn');
  const apiKeyInput = document.getElementById('aiApiKeyInput');
  const keyStatus = document.getElementById('aiKeyStatus');
  const searchInput = document.getElementById('aiModelSearch');
  const visionOnly = document.getElementById('aiVisionOnly');
  const refreshBtn = document.getElementById('refreshModelsBtn');
  const modelSelect = document.getElementById('aiModelSelect');
  const modelCustom = document.getElementById('aiModelCustom');
  const catalogCount = document.getElementById('aiCatalogCount');
  const saveBtn = document.getElementById('saveAiSettingsBtn');
  const saveStatus = document.getElementById('aiSaveStatus');
  const configDetails = document.getElementById('aiConfigDetails');
  const analyzeBtn = document.getElementById('aiAnalyzeBtn');
  const alignBtn = document.getElementById('aiAlignBtn');
  const cancelBtn = document.getElementById('aiCancelBtn');
  const sessionStatus = document.getElementById('aiSessionStatus');
  const sessionError = document.getElementById('aiSessionError');
  const sessionCost = document.getElementById('aiSessionCost');
  const transcript = document.getElementById('aiTranscript');

  let allModels = [];
  let selectedModel = 'google/gemini-2.5-flash';
  let session = null;
  let starting = false;
  let sessionPoll = null;

  function updateSessionUI() {
    const running = session?.status === 'running';
    analyzeBtn.disabled = alignBtn.disabled = starting || running;
    cancelBtn.disabled = !running;
    if (!session) {
      sessionStatus.textContent = 'No AI session yet.';
      sessionCost.textContent = 'Session cost: —';
      return;
    }
    sessionStatus.textContent = `${session.status.charAt(0).toUpperCase()}${session.status.slice(1)} · ${session.model}`;
    const { requests, pricedRequests, costUsd } = session;
    const usd = `$${costUsd.toFixed(8).replace(/0{1,6}$/, '')}`;
    sessionCost.textContent = !requests ? 'Session cost: $0.00 (no requests)' : !pricedRequests
      ? `Session cost: ${running ? 'awaiting usage' : 'not reported'} · ${requests} request(s)`
      : `Session cost: ${usd} USD${pricedRequests < requests ? ' reported so far; incomplete' : ''} · ${pricedRequests}/${requests} priced`;
    const atEnd = transcript.scrollHeight - transcript.scrollTop <= transcript.clientHeight + 12;
    transcript.replaceChildren(...session.events.map(({ label, text, ts }) => {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = `${new Date(ts).toLocaleTimeString()} · ${label}: `;
      row.append(title, text);
      return row;
    }));
    if (atEnd) transcript.scrollTop = transcript.scrollHeight;
  }

  function acceptSession(next) {
    if (next && session && (next.startedAt < session.startedAt ||
        (next.id === session.id && next.events.length < session.events.length))) return;
    if (session?.id !== next?.id) {
      transcript.replaceChildren();
      sessionError.hidden = true;
    }
    session = next;
    updateSessionUI();
    if (session?.status === 'running' && !sessionPoll) {
      sessionPoll = setInterval(refreshSession, 1000);
    } else if (session?.status !== 'running' && sessionPoll) {
      clearInterval(sessionPoll);
      sessionPoll = null;
    }
  }

  async function refreshSession() {
    try {
      const res = await fetch('/api/ai/session', { cache: 'no-store' });
      if (!res.ok) return;
      const { session: latest } = await res.json();
      if (latest) acceptSession(latest);
    } catch { /* WebSocket updates may still be available. */ }
  }

  window.addEventListener('rig-ai-session', (event) => acceptSession(event.detail));

  async function startAlignment(analyzeOnly) {
    starting = true;
    sessionError.hidden = true;
    updateSessionUI();
    sessionStatus.textContent = 'Starting AI session…';
    try {
      const res = await fetch('/api/scripts/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scriptId: 'ai_align', params: { analyzeOnly } }),
        signal: AbortSignal.timeout(8000),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || `HTTP ${res.status}`);
      if (!result.session) throw new Error('This server does not support AI sessions. Restart the rig server with the updated app.');
      acceptSession(result.session);
    } catch (err) {
      sessionError.textContent = err.message;
      sessionError.hidden = false;
    } finally {
      starting = false;
      updateSessionUI();
    }
  }
  analyzeBtn.addEventListener('click', () => startAlignment(true));
  alignBtn.addEventListener('click', () => startAlignment(false));
  cancelBtn.addEventListener('click', () => document.getElementById('estopBtn').click());

  function renderCatalog() {
    if (!modelSelect) return;
    const q = (searchInput?.value || '').trim().toLowerCase();
    const onlyVis = Boolean(visionOnly?.checked);
    const filtered = allModels.filter((m) => {
      if (onlyVis && !m.supportsVision) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
    if (catalogCount) catalogCount.textContent = `(${filtered.length} shown of ${allModels.length})`;
    modelSelect.innerHTML = '';
    for (const m of filtered.slice(0, 250)) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = `${m.supportsVision ? '[Vision] ' : ''}${m.name} (${m.id})`;
      if (m.id === selectedModel) opt.selected = true;
      modelSelect.appendChild(opt);
    }
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/ai/config');
      const cfg = await res.json();
      if (!res.ok) throw new Error(cfg.error);
      selectedModel = cfg.model || selectedModel;
      if (modelCustom) modelCustom.value = selectedModel;
      if (keyStatus) {
        keyStatus.textContent = cfg.hasApiKey ? `— configured (${cfg.maskedKey})` : '— not set';
      }
      if (!cfg.hasApiKey) configDetails.open = true;
      renderCatalog();
    } catch (err) {
      sessionError.textContent = err.message;
      sessionError.hidden = false;
    }
  }

  async function loadModels(force = false) {
    if (catalogCount) catalogCount.textContent = '(loading OpenRouter catalog…)';
    try {
      const res = await fetch(`/api/ai/models${force ? '?refresh=1' : ''}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      allModels = Array.isArray(data.models) ? data.models : [];
      renderCatalog();
    } catch (err) {
      if (catalogCount) catalogCount.textContent = `(error: ${err.message})`;
    }
  }

  openBtn?.addEventListener('click', () => {
    if (!modal) return;
    modal.hidden = false;
    if (session?.events.length) transcript.scrollTop = transcript.scrollHeight;
    if (saveStatus) saveStatus.textContent = '';
    loadConfig();
    refreshSession();
  });

  configDetails.addEventListener('toggle', () => {
    if (configDetails.open && !allModels.length) loadModels(false);
  });

  closeBtn?.addEventListener('click', () => { if (modal) modal.hidden = true; });
  modal?.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  searchInput?.addEventListener('input', renderCatalog);
  visionOnly?.addEventListener('change', renderCatalog);
  refreshBtn?.addEventListener('click', () => loadModels(true));
  modelSelect?.addEventListener('change', () => {
    if (modelSelect.value) {
      selectedModel = modelSelect.value;
      if (modelCustom) modelCustom.value = selectedModel;
    }
  });

  saveBtn?.addEventListener('click', async () => {
    const model = (modelCustom?.value || modelSelect?.value || selectedModel || '').trim();
    const apiKey = (apiKeyInput?.value || '').trim();
    if (!model) return;
    saveBtn.disabled = true;
    if (saveStatus) saveStatus.textContent = 'Saving…';
    try {
      const res = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, ...(apiKey ? { apiKey } : {}) }),
      });
      const saved = await res.json();
      if (!res.ok) throw new Error(saved.error || `HTTP ${res.status}`);
      selectedModel = saved.model;
      if (apiKeyInput) apiKeyInput.value = '';
      if (keyStatus) {
        keyStatus.textContent = saved.hasApiKey ? `— configured (${saved.maskedKey})` : '— not set';
      }
      if (saveStatus) saveStatus.textContent = `Saved: ${saved.model}`;
    } catch (err) {
      if (saveStatus) saveStatus.textContent = `Error: ${err.message}`;
    } finally {
      saveBtn.disabled = false;
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal && !modal.hidden) modal.hidden = true;
  });
})();

// Allow clicking the Boards status pill in the top bar to reconnect USB anytime
(() => {
  const pill = document.getElementById('boardsPill');
  if (!pill) return;
  pill.style.cursor = 'pointer';
  pill.title = 'Click to reconnect USB XIAO boards';
  pill.addEventListener('click', async () => {
    pill.textContent = 'Boards: Connecting…';
    try {
      await fetch('/api/motors/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ports: null, mock: false }),
      });
    } catch {}
  });
})();
