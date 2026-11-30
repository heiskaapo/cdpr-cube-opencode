'use strict';

(() => {
  const localVideo = document.getElementById('localVideo');
  const relayCanvas = document.getElementById('relayCanvas');
  const startBtn = document.getElementById('startBtn');
  const flipBtn = document.getElementById('flipBtn');
  const stopBtn = document.getElementById('stopBtn');
  const facingSelect = document.getElementById('facingSelect');
  const transportSelect = document.getElementById('transportSelect');
  const connBadge = document.getElementById('connBadge');
  const modeBadge = document.getElementById('modeBadge');
  const rateBadge = document.getElementById('rateBadge');
  const statusText = document.getElementById('statusText');
  const orientVal = document.getElementById('orientVal');
  const accelVal = document.getElementById('accelVal');
  const gyroVal = document.getElementById('gyroVal');

  let ws = null;
  let stream = null;
  let pc = null;
  let pendingIce = [];
  let wakeLock = null;
  let streaming = false;
  let relayTimer = null;
  let relayInFlight = false;
  let relaySentAt = 0;
  let camFramesSent = 0;
  let switchingCamera = false;
  let currentDeviceId = null;
  let webrtcFallbackTimer = null;
  let imuCount = 0;
  let lastImuSend = 0;
  let orientationAt = -Infinity;
  let gyroAt = -Infinity;
  let gravityAt = -Infinity;

  const latestImu = {
    alpha: 0,
    beta: 0,
    gamma: 0,
    ax: 0,
    ay: 0,
    az: 0,
    gx: 0,
    gy: 0,
    gz: 0,
  };

  function setStatus(text) {
    statusText.textContent = text;
  }

  function setConnBadge(label, cls) {
    connBadge.textContent = label;
    connBadge.className = `badge ${cls}`;
  }

  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws?role=phone`;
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

  let reconnectTimer = null;

  function connectWs() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    ws = new WebSocket(wsUrl());
    setConnBadge('Connecting…', 'badge-warn');

    ws.onopen = () => {
      setConnBadge('Server Linked', 'badge-on');
      sendJson({ type: 'phone-log', level: 'sys', message: `Phone page linked (${location.protocol}//${location.host})` });
      if (streaming) {
        startVideoTransport();
      }
    };

    ws.onerror = () => {
      setStatus('WebSocket error — retrying link to server…');
    };

    ws.onclose = () => {
      setConnBadge('Disconnected', 'badge-off');
      relayInFlight = false;
      if (!reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connectWs();
        }, 1500);
      }
    };

    ws.onmessage = async (ev) => {
      if (typeof ev.data !== 'string') return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (msg.type === 'frame-ack') {
        relayInFlight = false;
        return;
      }

      if (msg.type === 'ai-snapshot-request') {
        sendAiSnapshot(msg.id);
      } else if (msg.type === 'webrtc-answer' && pc && msg.sdp) {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await flushPendingIce();
        } catch (err) {
          setStatus(`WebRTC answer error: ${err.message}`);
        }
      } else if (msg.type === 'webrtc-ice' && msg.candidate) {
        if (pc && pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
          } catch {}
        } else {
          pendingIce.push(msg.candidate);
        }
      } else if (msg.type === 'phone-command' && msg.command === 'restart-webrtc' && streaming) {
        if (transportSelect.value !== 'relay') {
          startWebRTC();
        }
      }
    };
  }

  function sendJson(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function sendAiSnapshot(id) {
    const track = stream?.getVideoTracks()[0];
    if (!streaming || switchingCamera || track?.readyState !== 'live' || track.muted ||
        localVideo.readyState < 2 || !localVideo.videoWidth || !localVideo.videoHeight) {
      sendJson({ type: 'ai-snapshot', id, error: true });
      return;
    }
    // Separate from the relay canvas: a snapshot must not switch the dashboard
    // away from WebRTC or interfere with the JPEG relay's ACK pacing.
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 640 / Math.max(localVideo.videoWidth, localVideo.videoHeight));
    canvas.width = Math.round(localVideo.videoWidth * scale);
    canvas.height = Math.round(localVideo.videoHeight * scale);
    try {
      canvas.getContext('2d').drawImage(localVideo, 0, 0, canvas.width, canvas.height);
      sendJson({ type: 'ai-snapshot', id, jpeg: canvas.toDataURL('image/jpeg', 0.72).split(',')[1] });
    } catch {
      sendJson({ type: 'ai-snapshot', id, error: true });
    }
  }

  async function requestImuPermissions() {
    // Initiate both while the Start button's user gesture is still active.
    const requests = [];
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      requests.push(DeviceMotionEvent.requestPermission());
    }
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      requests.push(DeviceOrientationEvent.requestPermission());
    }
    const results = await Promise.allSettled(requests);
    if (results.length && results.every((res) => res.status !== 'fulfilled' || res.value !== 'granted')) {
      throw new Error('Motion sensor permission denied. Enable motion access and press Start again.');
    }
  }

  function onOrientation(e) {
    if (![e.beta, e.gamma].every(Number.isFinite)) return;
    orientationAt = performance.now();
    latestImu.alpha = Number.isFinite(e.alpha) ? Number(e.alpha.toFixed(2)) : 0;
    latestImu.beta = Number(e.beta.toFixed(2));
    latestImu.gamma = Number(e.gamma.toFixed(2));
    maybeSendImu();
  }

  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if ([a?.x, a?.y, a?.z].every(Number.isFinite)) {
      gravityAt = performance.now();
      latestImu.ax = Number(a.x.toFixed(3));
      latestImu.ay = Number(a.y.toFixed(3));
      latestImu.az = Number(a.z.toFixed(3));
    }
    const r = e.rotationRate;
    if ([r?.beta, r?.gamma, r?.alpha].every(Number.isFinite)) {
      gyroAt = performance.now();
      latestImu.gx = Number(r.beta.toFixed(2));
      latestImu.gy = Number(r.gamma.toFixed(2));
      latestImu.gz = Number(r.alpha.toFixed(2));
    }
    maybeSendImu();
  }

  function maybeSendImu() {
    if (!streaming) return;
    const now = performance.now();
    if (now - lastImuSend < 33) return;
    lastImuSend = now;
    imuCount += 1;

    orientVal.textContent = `α ${latestImu.alpha.toFixed(1)} · β ${latestImu.beta.toFixed(1)} · γ ${latestImu.gamma.toFixed(1)}`;
    accelVal.textContent = `x ${latestImu.ax.toFixed(2)} · y ${latestImu.ay.toFixed(2)} · z ${latestImu.az.toFixed(2)}`;
    gyroVal.textContent = `X ${latestImu.gx.toFixed(1)} · Y ${latestImu.gy.toFixed(1)} · Z ${latestImu.gz.toFixed(1)}`;

    sendJson({
      type: 'imu',
      data: {
        ts: Date.now(),
        ...latestImu,
        orientationAvailable: now - orientationAt < 500,
        gyroAvailable: now - gyroAt < 500,
        gravityAvailable: now - gravityAt < 500,
      },
    });
  }

  setInterval(() => {
    rateBadge.textContent = `CAM ${camFramesSent} FPS · IMU ${imuCount} Hz`;
    camFramesSent = 0;
    imuCount = 0;
  }, 1000);

  function stopRelay() {
    if (relayTimer) {
      clearInterval(relayTimer);
      relayTimer = null;
    }
    relayInFlight = false;
  }

  function stopWebRTC() {
    if (webrtcFallbackTimer) {
      clearTimeout(webrtcFallbackTimer);
      webrtcFallbackTimer = null;
    }
    pendingIce = [];
    if (pc) {
      try { pc.close(); } catch {}
      pc = null;
    }
  }

  function startRelay(keepWebRtc = false) {
    if (!keepWebRtc) stopWebRTC();
    stopRelay();
    modeBadge.textContent = 'WS-JPEG Relay';
    sendJson({ type: 'phone-status', mode: 'relay' });
    setStatus('Streaming via ACK-paced WebSocket Relay (zero buffer lag).');

    const ctx = relayCanvas.getContext('2d');
    relayInFlight = false;

    relayTimer = setInterval(() => {
      if (!streaming || switchingCamera || !ws || ws.readyState !== WebSocket.OPEN) return;
      const now = performance.now();
      if (relayInFlight && now - relaySentAt < 1200) return;
      if (ws.bufferedAmount > 64 * 1024) return;
      if (localVideo.readyState < 2) return;

      const w = localVideo.videoWidth;
      const h = localVideo.videoHeight;
      if (!w || !h) return;

      const targetW = Math.min(480, w);
      const targetH = Math.round((h / w) * targetW);
      if (relayCanvas.width !== targetW || relayCanvas.height !== targetH) {
        relayCanvas.width = targetW;
        relayCanvas.height = targetH;
      }

      relayInFlight = true;
      relaySentAt = now;
      ctx.drawImage(localVideo, 0, 0, targetW, targetH);
      relayCanvas.toBlob(
        (blob) => {
          if (blob && ws && ws.readyState === WebSocket.OPEN) {
            ws.send(blob);
            camFramesSent += 1;
          } else {
            relayInFlight = false;
          }
        },
        'image/jpeg',
        0.55
      );
    }, 45);
  }

  async function startWebRTC() {
    stopRelay();
    stopWebRTC();
    if (!stream) return;

    modeBadge.textContent = 'WebRTC Connecting…';
    sendJson({ type: 'phone-status', mode: 'webrtc' });

    pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    });

    for (const track of stream.getTracks()) {
      pc.addTrack(track, stream);
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendJson({ type: 'webrtc-ice', candidate: ev.candidate });
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (!pc) return;
      const state = pc.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        clearTimeout(webrtcFallbackTimer);
        stopRelay();
        modeBadge.textContent = 'WebRTC P2P';
        sendJson({ type: 'phone-status', mode: 'webrtc' });
        setStatus('Streaming direct P2P WebRTC video + IMU (ultra-low latency).');
      } else if ((state === 'failed' || state === 'disconnected') && transportSelect.value === 'auto') {
        startRelay(false);
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendJson({ type: 'webrtc-offer', sdp: pc.localDescription });

    if (transportSelect.value === 'auto') {
      webrtcFallbackTimer = setTimeout(() => {
        if (pc && pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
          startRelay(true);
        }
      }, 6000);
    }
  }

  function startVideoTransport() {
    const mode = transportSelect.value;
    if (mode === 'relay') startRelay(false);
    else startWebRTC();
  }

  function waitForVideoReady(videoEl, timeoutMs = 1500) {
    return new Promise((resolve) => {
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) return resolve();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        videoEl.removeEventListener('loadedmetadata', finish);
        videoEl.removeEventListener('canplay', finish);
        resolve();
      };
      videoEl.addEventListener('loadedmetadata', finish, { once: true });
      videoEl.addEventListener('canplay', finish, { once: true });
      setTimeout(finish, timeoutMs);
    });
  }

  async function pickTargetDeviceId(facing, prevDeviceId) {
    if (!navigator.mediaDevices?.enumerateDevices) return null;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
      if (cams.length < 2) return null;

      const wantUser = facing === 'user';
      const pattern = wantUser ? /front|user|selfie|facetime/i : /back|rear|environment/i;
      const labeled = cams.filter((c) => pattern.test(c.label || ''));
      const diffLabeled = labeled.find((c) => c.deviceId !== prevDeviceId) || labeled[0];
      if (diffLabeled) return diffLabeled.deviceId;

      if (prevDeviceId) {
        const other = cams.find((c) => c.deviceId !== prevDeviceId);
        if (other) return other.deviceId;
      }
    } catch {}
    return null;
  }

  async function openCameraStream(facing, isSwitch = false) {
    switchingCamera = true;
    relayInFlight = false;
    const prevTrack = stream?.getVideoTracks?.()[0];
    const prevDeviceId = prevTrack?.getSettings?.()?.deviceId || currentDeviceId;

    try {
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
        stream = null;
      }
      localVideo.srcObject = null;

      if (isSwitch) {
        // Give mobile Camera2 / AVFoundation HAL time to release the previous sensor.
        await new Promise((r) => setTimeout(r, 240));
      }

      const targetDeviceId = isSwitch ? await pickTargetDeviceId(facing, prevDeviceId) : null;
      const baseOpts = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } };
      const attempts = [];
      if (targetDeviceId) {
        attempts.push({ video: { deviceId: { exact: targetDeviceId }, ...baseOpts }, audio: false });
        attempts.push({ video: { deviceId: { exact: targetDeviceId } }, audio: false });
      }
      attempts.push(
        { video: { facingMode: { exact: facing }, ...baseOpts }, audio: false },
        { video: { facingMode: { exact: facing } }, audio: false },
        { video: { facingMode: { ideal: facing }, ...baseOpts }, audio: false },
        { video: true, audio: false }
      );

      let lastErr;
      for (const constraints of attempts) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!stream) throw lastErr || new Error('Could not open camera.');

      const videoTrack = stream.getVideoTracks()[0];
      currentDeviceId = videoTrack?.getSettings?.()?.deviceId || null;

      localVideo.srcObject = stream;
      await waitForVideoReady(localVideo);
      await localVideo.play().catch(() => {});

      if (pc && videoTrack) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video') ||
          pc.getSenders().find((s) => !s.track);
        if (sender) {
          await sender.replaceTrack(videoTrack).catch(() => {});
        }
      }

      return videoTrack?.label || (facing === 'user' ? 'front (selfie)' : 'rear');
    } finally {
      relayInFlight = false;
      switchingCamera = false;
    }
  }

  async function switchCamera(targetFacing) {
    if (!streaming || switchingCamera) return;
    facingSelect.value = targetFacing;
    flipBtn.disabled = true;
    facingSelect.disabled = true;
    try {
      setStatus(`Switching to ${targetFacing === 'user' ? 'front (selfie)' : 'rear'} camera…`);
      const label = await openCameraStream(targetFacing, true);
      setStatus(`Active camera: ${label}`);
    } catch (err) {
      setStatus(`Camera switch failed: ${err.message}`);
    } finally {
      if (streaming) {
        flipBtn.disabled = false;
        facingSelect.disabled = false;
      }
    }
  }

  async function startStreaming() {
    try {
      startBtn.disabled = true;
      setStatus('Requesting camera & motion sensor permissions…');
      connectWs();

      await requestImuPermissions();
      window.addEventListener('deviceorientation', onOrientation, true);
      window.addEventListener('devicemotion', onMotion, true);
      streaming = true;

      let label = 'IMU only (camera unavailable)';
      try {
        label = await openCameraStream(facingSelect.value, false);
      } catch (camErr) {
        sendJson({ type: 'phone-log', level: 'err', message: `Camera open failed (IMU still active): ${camErr.message}` });
        setStatus(`Camera error (${camErr.message}) — streaming gyroscope/accelerometer only.`);
      }

      if ('wakeLock' in navigator) {
        try {
          wakeLock = await navigator.wakeLock.request('screen');
        } catch {}
      }

      flipBtn.disabled = !stream;
      stopBtn.disabled = false;
      if (stream && ws && ws.readyState === WebSocket.OPEN) {
        startVideoTransport();
      }
      sendJson({ type: 'phone-log', level: 'sys', message: `Streaming started: ${label}` });
      if (stream) {
        setStatus(`Streaming ${label} + gyroscope/accelerometer telemetry…`);
      }
    } catch (err) {
      streaming = false;
      window.removeEventListener('deviceorientation', onOrientation, true);
      window.removeEventListener('devicemotion', onMotion, true);
      startBtn.disabled = false;
      sendJson({ type: 'phone-log', level: 'err', message: `Start failed: ${err.message}` });
      setStatus(`Failed to start: ${err.message}`);
    }
  }

  function stopStreaming() {
    streaming = false;
    orientationAt = gyroAt = gravityAt = -Infinity;
    sendJson({ type: 'phone-status', mode: 'idle' });
    switchingCamera = false;
    stopRelay();
    stopWebRTC();
    window.removeEventListener('deviceorientation', onOrientation, true);
    window.removeEventListener('devicemotion', onMotion, true);

    if (stream) {
      for (const t of stream.getTracks()) t.stop();
      stream = null;
    }
    currentDeviceId = null;
    localVideo.srcObject = null;

    if (wakeLock) {
      try { wakeLock.release(); } catch {}
      wakeLock = null;
    }

    modeBadge.textContent = 'Idle';
    startBtn.disabled = false;
    flipBtn.disabled = true;
    facingSelect.disabled = false;
    stopBtn.disabled = true;
    setStatus('Stopped.');
  }

  startBtn.addEventListener('click', startStreaming);
  stopBtn.addEventListener('click', stopStreaming);
  flipBtn.addEventListener('click', () => {
    const next = facingSelect.value === 'user' ? 'environment' : 'user';
    switchCamera(next);
  });
  facingSelect.addEventListener('change', () => {
    switchCamera(facingSelect.value);
  });
  transportSelect.addEventListener('change', () => {
    if (streaming) startVideoTransport();
  });

  connectWs();
})();
