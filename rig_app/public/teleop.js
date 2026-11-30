'use strict';

(() => {
  const fpvStage = document.getElementById('fpvStage');
  const remoteVideo = document.getElementById('remoteVideo');
  const relayImg = document.getElementById('relayImg');
  const videoPlaceholder = document.getElementById('videoPlaceholder');
  const boardsPill = document.getElementById('boardsPill');
  const rigImuPill = document.getElementById('rigImuPill');
  const modeSelect = document.getElementById('modeSelect');
  const speedRange = document.getElementById('speedRange');
  const speedLabel = document.getElementById('speedLabel');
  const stopBtn = document.getElementById('stopBtn');
  const zeroPlaneBtn = document.getElementById('zeroPlaneBtn');
  const tiltToggleBtn = document.getElementById('tiltToggleBtn');
  const aimReadout = document.getElementById('aimReadout');

  let ws = null;
  let relayObjectUrl = null;
  let tiltActive = false;
  let rigPhoneOnline = false;
  let speedTimer = null;

  // Controller phone raw & zero-plane reference angles
  let rawBeta = 0;
  let rawGamma = 0;
  let hasGyro = false;
  let zeroBeta = 0;
  let zeroGamma = 0;
  let targetPitch = 0;
  let targetRoll = 0;
  let dragStart = null;

  function sendJson(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function clamp(v, lim) {
    return Math.max(-lim, Math.min(lim, v));
  }

  function effectiveMode() {
    if (modeSelect.value === 'bench') return 'bench';
    if (modeSelect.value === 'closed_loop') return 'closed_loop';
    return rigPhoneOnline ? 'closed_loop' : 'bench';
  }

  function stopAll() {
    tiltActive = false;
    dragStart = null;
    tiltToggleBtn.textContent = 'Start Tilt Aim';
    tiltToggleBtn.classList.remove('active');
    sendJson({ type: 'motor_stop' });
    fetch('/api/motors/stop', { method: 'POST' }).catch(() => {});
    aimReadout.textContent = 'Stopped · Tap Zero-Plane or Start Tilt Aim';
  }

  function onDeviceOrientation(e) {
    if (e.beta == null && e.gamma == null) return;
    rawBeta = Number(e.beta) || 0;
    rawGamma = Number(e.gamma) || 0;
    if (!hasGyro) {
      hasGyro = true;
      zeroBeta = rawBeta;
      zeroGamma = rawGamma;
    }
    if (!dragStart) {
      targetPitch = Number(clamp(rawBeta - zeroBeta, 35).toFixed(1));
      targetRoll = Number(clamp(rawGamma - zeroGamma, 35).toFixed(1));
    }
    if (tiltActive) {
      const mLabel = effectiveMode() === 'bench' ? 'Bench' : 'Sync';
      aimReadout.textContent = `[${mLabel}] Hand P ${targetPitch >= 0 ? '+' : ''}${targetPitch}° · R ${targetRoll >= 0 ? '+' : ''}${targetRoll}°`;
    }
  }

  async function ensureOrientationPermission() {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res !== 'granted') throw new Error('Motion/Orientation permission denied.');
    }
    window.addEventListener('deviceorientation', onDeviceOrientation, true);
  }

  // Also allow touch-dragging on the screen as a direct tilt fallback (works on desktop or without gyro)
  fpvStage.addEventListener('pointerdown', (e) => {
    if (!tiltActive) return;
    dragStart = { x: e.clientX, y: e.clientY };
  });
  fpvStage.addEventListener('pointermove', (e) => {
    if (!tiltActive || !dragStart) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    targetRoll = Number(clamp(dx * 0.25, 35).toFixed(1));
    targetPitch = Number(clamp(-dy * 0.25, 35).toFixed(1));
    aimReadout.textContent = `[Drag] Aim P ${targetPitch >= 0 ? '+' : ''}${targetPitch}° · R ${targetRoll >= 0 ? '+' : ''}${targetRoll}°`;
  });
  const endDrag = () => {
    if (!dragStart) return;
    dragStart = null;
    if (!hasGyro) {
      targetPitch = 0;
      targetRoll = 0;
    }
  };
  fpvStage.addEventListener('pointerup', endDrag);
  fpvStage.addEventListener('pointercancel', endDrag);

  zeroPlaneBtn.addEventListener('click', async () => {
    try {
      await ensureOrientationPermission();
    } catch {}
    zeroBeta = rawBeta;
    zeroGamma = rawGamma;
    targetPitch = 0;
    targetRoll = 0;

    if (effectiveMode() === 'closed_loop' && rigPhoneOnline) {
      tiltActive = false;
      tiltToggleBtn.textContent = 'Start Tilt Aim';
      tiltToggleBtn.classList.remove('active');
      aimReadout.textContent = 'Leveling rig phone to Zero-Plane (0° / 0°)...';
      fetch('/api/scripts/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptId: 'home_phone',
          params: { targetPitchDeg: 0, targetRollDeg: 0, alignYaw: false, maxRpm: Number(speedRange.value) || 15 },
        }),
      }).catch(() => {});
    } else {
      sendJson({ type: 'motor_stop' });
      aimReadout.textContent = 'Hand Zero-Plane set (0° / 0°) — tilt phone to rotate rig';
    }
  });

  tiltToggleBtn.addEventListener('click', async () => {
    if (tiltActive) {
      stopAll();
      return;
    }
    try {
      await ensureOrientationPermission();
      zeroBeta = rawBeta;
      zeroGamma = rawGamma;
      targetPitch = 0;
      targetRoll = 0;
      tiltActive = true;
      tiltToggleBtn.textContent = 'Tilt Aim: ON (Tap to Stop)';
      tiltToggleBtn.classList.add('active');
      const mLabel = effectiveMode() === 'bench' ? 'Bench Test (direct motor tilt)' : 'Rig-Phone Sync';
      aimReadout.textContent = `${mLabel} active — tilt your phone gently`;
    } catch (err) {
      aimReadout.textContent = err.message;
    }
  });

  // Stream controller phone orientation (and motor command when active) at ~12 Hz
  setInterval(() => {
    const mode = effectiveMode();
    if (tiltActive) {
      sendJson({
        type: 'tilt_target',
        pitchDeg: targetPitch,
        rollDeg: targetRoll,
        maxRpm: Number(speedRange.value) || 15,
        mode,
      });
    } else if (hasGyro) {
      sendJson({
        type: 'controller_imu',
        pitchDeg: targetPitch,
        rollDeg: targetRoll,
        mode,
        active: false,
      });
    }
  }, 80);

  function connectWs() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/ws?role=dashboard`);
    ws.binaryType = 'blob';

    ws.onclose = () => {
      boardsPill.textContent = 'Server: Off';
      boardsPill.className = 'pill pill-off';
      setTimeout(connectWs, 1500);
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof Blob) {
        const nextUrl = URL.createObjectURL(ev.data);
        relayImg.onload = () => {
          if (relayObjectUrl && relayObjectUrl !== nextUrl) URL.revokeObjectURL(relayObjectUrl);
          relayObjectUrl = nextUrl;
          sendJson({ type: 'frame-ack' });
        };
        relayImg.onerror = () => {
          URL.revokeObjectURL(nextUrl);
          sendJson({ type: 'frame-ack' });
        };
        remoteVideo.hidden = true;
        relayImg.hidden = false;
        relayImg.src = nextUrl;
        videoPlaceholder.hidden = true;
        return;
      }

      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (msg.type === 'snapshot') {
        rigPhoneOnline = Boolean(msg.data?.phoneConnected);
        updateMotors(msg.data?.motors);
        updateImu(msg.data?.imu);
        const cap = msg.data?.robotConfig?.maxMotorRpm;
        if (cap) {
          speedRange.value = String(Math.round(cap));
          speedLabel.textContent = `${Math.round(cap)} RPM`;
        }
      } else if (msg.type === 'phone_presence') {
        rigPhoneOnline = Boolean(msg.connected);
        if (!rigPhoneOnline) {
          rigImuPill.textContent = 'Mode: Bench';
          rigImuPill.className = 'pill pill-off';
        }
      } else if (msg.type === 'motor_state') {
        updateMotors(msg.data);
      } else if (msg.type === 'imu') {
        rigPhoneOnline = true;
        updateImu(msg.data);
      } else if (msg.type === 'log' && msg.level === 'err') {
        aimReadout.textContent = `Error: ${msg.message}`;
      } else if (msg.type === 'robot_config' && msg.data?.maxMotorRpm) {
        const cap = Math.round(msg.data.maxMotorRpm);
        speedRange.value = String(cap);
        speedLabel.textContent = `${cap} RPM`;
      }
    };
  }

  function updateMotors(m) {
    if (!m) return;
    if (m.connected) {
      boardsPill.textContent = m.mock ? 'Boards: Mock' : `Boards: ${m.boards.map((b) => b.port).join('+')}`;
      boardsPill.className = 'pill pill-on';
    } else {
      boardsPill.textContent = 'Boards: Off';
      boardsPill.className = 'pill pill-off';
    }
  }

  function updateImu(imu) {
    if (!imu) {
      rigImuPill.textContent = 'Mode: Bench';
      rigImuPill.className = 'pill pill-off';
      return;
    }
    rigImuPill.textContent = `Rig ${imu.pitch.toFixed(1)}° / ${imu.roll.toFixed(1)}°`;
    rigImuPill.className = 'pill pill-on';
  }

  speedRange.addEventListener('input', () => {
    const cap = Number(speedRange.value);
    speedLabel.textContent = `${cap} RPM`;
    clearTimeout(speedTimer);
    speedTimer = setTimeout(() => {
      fetch('/api/motors/max-speed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxMotorRpm: cap }),
      }).catch(() => {});
    }, 120);
  });

  stopBtn.addEventListener('click', stopAll);
  window.addEventListener('blur', stopAll);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopAll();
  });

  connectWs();
})();
