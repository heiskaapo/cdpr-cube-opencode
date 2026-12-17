import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { renderQrSvg } from '/qr.js';

const MM = 0.001;
function cadToThree(p) {
  return new THREE.Vector3(p[0] * MM, (p[2] - 240) * MM, -p[1] * MM);
}

// ---------------------------------------------------------------------------
// Subtle Web Audio Arcade Chime (zero external assets)
// ---------------------------------------------------------------------------
let audioCtx = null;
function playChime(streak = 1) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const now = audioCtx.currentTime;
    const base = 440 * Math.pow(1.06, Math.min(streak, 10));
    [base, base * 1.25, base * 1.5].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.055);
      gain.gain.setValueAtTime(0.0001, now + i * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.055 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.055 + 0.24);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.26);
    });
  } catch {}
}

// ---------------------------------------------------------------------------
// Three.js 3D Arena
// ---------------------------------------------------------------------------
const wrap = document.getElementById('canvasWrap');
const labelsEl = document.getElementById('labels');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b12);
scene.fog = new THREE.FogExp2(0x070b12, 0.35);

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.02, 20);
camera.position.set(0.68, 0.36, 0.78);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
wrap.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.03, 0);

scene.add(new THREE.AmbientLight(0xdbeafe, 0.8));
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(1.1, 1.8, 1.0);
scene.add(sun);
const cyanLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
cyanLight.position.set(-1.0, 0.4, -1.2);
scene.add(cyanLight);

const grid = new THREE.GridHelper(1.4, 14, 0x1e293b, 0x0f172a);
grid.position.y = -0.24;
scene.add(grid);

// 3030 aluminum extrusion cube (560x560x480 mm)
function buildCubeFrame() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.3 });
  const r = 0.030, cx = 0.265, cy = 0.265, h = 0.480;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(r, h, r), mat);
      post.position.set(sx * cx, 0, -sy * cy);
      g.add(post);
    }
  }
  for (const zMm of [15, 465]) {
    const y = (zMm - 240) * MM;
    for (const sy of [-1, 1]) {
      const rx = new THREE.Mesh(new THREE.BoxGeometry(0.500, r, r), mat);
      rx.position.set(0, y, -sy * cy);
      g.add(rx);
    }
    for (const sx of [-1, 1]) {
      const rz = new THREE.Mesh(new THREE.BoxGeometry(r, r, 0.500), mat);
      rz.position.set(sx * cx, y, 0);
      g.add(rz);
    }
  }
  // Subtle glowing safe workspace volume wireframe
  const safeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.250, 0.245, 0.220));
  const safeBox = new THREE.LineSegments(
    safeGeo,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14 })
  );
  safeBox.position.copy(cadToThree([0, 0, 262.5]));
  g.add(safeBox);

  // Front edge indicator (-Y = front)
  const frontBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.005, 0.008),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  frontBar.position.set(0, -0.225, 0.281);
  g.add(frontBar);
  return g;
}
scene.add(buildCubeFrame());

// Cradle + Phone 3D player avatar
const cradleGroup = new THREE.Group();
const cradlePlate = new THREE.Mesh(
  new THREE.BoxGeometry(0.190, 0.014, 0.092),
  new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.35, roughness: 0.4 })
);
const phoneGlass = new THREE.Mesh(
  new THREE.BoxGeometry(0.156, 0.006, 0.072),
  new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.55, roughness: 0.15 })
);
phoneGlass.position.y = 0.008;
const cradleRing = new THREE.Mesh(
  new THREE.RingGeometry(0.056, 0.062, 32),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.45 })
);
cradleRing.rotation.x = -Math.PI / 2;
cradleRing.position.y = 0.013;
cradleGroup.add(cradlePlate, phoneGlass, cradleRing);
scene.add(cradleGroup);

// Live phone accelerometer vector arrow attached to cradle
const imuArrow = new THREE.ArrowHelper(
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.001, 0x34d399, 0.026, 0.014
);
imuArrow.visible = false;
scene.add(imuArrow);

// Floor shadow reticle directly below cradle (huge depth-perception aid!)
const floorShadow = new THREE.Mesh(
  new THREE.RingGeometry(0.025, 0.045, 28),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.35 })
);
floorShadow.rotation.x = -Math.PI / 2;
floorShadow.position.y = -0.238;
scene.add(floorShadow);

const dropLineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
const dropLine = new THREE.Line(
  dropLineGeo,
  new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.18 })
);
scene.add(dropLine);

// Flight ribbon trail
const TRAIL_MAX = 90;
const trailPoints = [];
const trailGeo = new THREE.BufferGeometry();
const trailPos = new Float32Array(TRAIL_MAX * 3);
trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
const trailLine = new THREE.Line(
  trailGeo,
  new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 })
);
scene.add(trailLine);

// Holographic golden target ring (Ring Rush game mode)
const targetGroup = new THREE.Group();
const targetTorus = new THREE.Mesh(
  new THREE.TorusGeometry(0.036, 0.0045, 14, 36),
  new THREE.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xeab308, emissiveIntensity: 0.75, roughness: 0.2 })
);
const targetCore = new THREE.Mesh(
  new THREE.OctahedronGeometry(0.012, 0),
  new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 0.9 })
);
const targetFloor = new THREE.Mesh(
  new THREE.RingGeometry(0.016, 0.022, 24),
  new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.32 })
);
targetFloor.rotation.x = -Math.PI / 2;
targetGroup.add(targetTorus, targetCore);
scene.add(targetGroup, targetFloor);

// Celebration spark burst pool
const sparks = [];
const sparkGeo = new THREE.SphereGeometry(0.005, 8, 8);
function spawnSparks(pos3) {
  for (let i = 0; i < 18; i++) {
    const m = new THREE.Mesh(
      sparkGeo,
      new THREE.MeshBasicMaterial({ color: i % 2 ? 0xfacc15 : 0x34d399, transparent: true, opacity: 1 })
    );
    m.position.copy(pos3);
    const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(0.25 + Math.random() * 0.35);
    scene.add(m);
    sparks.push({ mesh: m, vel: v, life: 1.0 });
  }
}

// 8 Live cables + anchor dots + 3D tags
const cableVisuals = {}; // motorId -> { line, dot, labelEl, anchorMm, lugMm }
function syncMotorVisuals(motors) {
  for (const m of motors) {
    if (!cableVisuals[m.id]) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.011, 14, 14),
        new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0c4a6e, roughness: 0.3 })
      );
      scene.add(dot);
      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.72 }));
      scene.add(line);
      const labelEl = document.createElement('div');
      labelEl.className = 'tag3d';
      labelsEl.appendChild(labelEl);
      cableVisuals[m.id] = { dot, line, labelEl, anchor: m.anchor, lug: m.lug, corner: m.corner, hz: 0 };
    }
    const cv = cableVisuals[m.id];
    cv.anchor = m.anchor;
    cv.lug = m.lug;
    cv.corner = m.corner;
    cv.hz = m.hz || 0;
    cv.dot.position.copy(cadToThree(m.anchor));
    cv.labelEl.textContent = `M${m.id} ${m.corner.replace('_', ' ')}`;
  }
}

// ---------------------------------------------------------------------------
// Game & Control State
// ---------------------------------------------------------------------------
const dotRig = document.getElementById('dotRig');
const txtRig = document.getElementById('txtRig');
const coordsEl = document.getElementById('coords');
const statusLine = document.getElementById('statusLine');
const scoreVal = document.getElementById('scoreVal');
const streakVal = document.getElementById('streakVal');
const distVal = document.getElementById('distVal');
const btnRingMode = document.getElementById('btnRingMode');
const btnToggleDrawer = document.getElementById('btnToggleDrawer');
const btnToggleQr = document.getElementById('btnToggleQr');
const qrCard = document.getElementById('qrCard');
const qrBox = document.getElementById('qrBox');
const qrUrl = document.getElementById('qrUrl');
const camPip = document.getElementById('camPip');
const camView = document.getElementById('camView');
const camImg = document.getElementById('camImg');
const camPlaceholder = document.getElementById('camPlaceholder');
const camTag = document.getElementById('camTag');
const imuReadout = document.getElementById('imuReadout');
const camExpandHint = document.getElementById('camExpandHint');
const drawer = document.getElementById('drawer');
const motorListEl = document.getElementById('motorList');
const speedBadge = document.getElementById('speedBadge');
const btnConnect = document.getElementById('btnConnect');
const btnTension = document.getElementById('btnTension');
const btnCalibrate3D = document.getElementById('btnCalibrate3D');
const btnAutoTension2 = document.getElementById('btnAutoTension2');
const btnZeroOrigin = document.getElementById('btnZeroOrigin');
const btnLockAll = document.getElementById('btnLockAll');
const btnFreeAll = document.getElementById('btnFreeAll');
const btnHome = document.getElementById('btnHome');
const btnFreeze = document.getElementById('btnFreeze');

let appState = null;
let swapSource = null;
let lastQrText = '';
let autoCollapsedQr = false;
let camStreamAttached = false;
let phoneImuActive = false;
const imuTargetQuat = new THREE.Quaternion();
const smoothImuAcc = new THREE.Vector3();
let ringMode = true;
let score = 0;
let streak = 0;
let targetPosMm = [75, 45, 315];
let livePosMm = [0, 0, 270];
let renderPosMm = [0, 0, 270];
let liveHz = {};

function spawnNextTarget() {
  for (let tries = 0; tries < 20; tries++) {
    const x = Math.round((Math.random() * 2 - 1) * 95);
    const y = Math.round((Math.random() * 2 - 1) * 80);
    const z = Math.round(175 + Math.random() * 175);
    const d = Math.hypot(x - livePosMm[0], y - livePosMm[1], z - livePosMm[2]);
    if (d >= 70) {
      targetPosMm = [x, y, z];
      return;
    }
  }
}

async function post(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

btnToggleDrawer.addEventListener('click', () => drawer.classList.toggle('hidden'));
btnToggleQr.addEventListener('click', () => qrCard.classList.toggle('hidden'));
camView.addEventListener('click', () => {
  camPip.classList.toggle('expanded');
  camExpandHint.textContent = camPip.classList.contains('expanded') ? 'Click to shrink' : 'Click to expand';
});
qrUrl.addEventListener('click', () => {
  if (lastQrText && navigator.clipboard) {
    navigator.clipboard.writeText(lastQrText).catch(() => {});
    qrUrl.textContent = 'Copied link!';
    setTimeout(() => { qrUrl.textContent = lastQrText; }, 1200);
  }
});
btnRingMode.addEventListener('click', () => {
  ringMode = !ringMode;
  btnRingMode.textContent = ringMode ? 'Rings ON' : 'Free Fly';
  btnRingMode.classList.toggle('off', !ringMode);
  targetGroup.visible = ringMode;
  targetFloor.visible = ringMode;
});

btnConnect.addEventListener('click', () => {
  if (appState?.rig?.connected && appState?.rig?.boardCount >= 4) post('/api/rig/hold', { on: true });
  else post('/api/rig/connect');
});
btnTension.addEventListener('click', () => {
  drawer.classList.remove('hidden');
  post('/api/tension/auto');
});
btnCalibrate3D.addEventListener('click', () => post('/api/calibrate', { pullMm: 12, rpm: 45, cycles: 3 }));
btnAutoTension2.addEventListener('click', () => post('/api/tension/auto'));
btnZeroOrigin.addEventListener('click', () => post('/api/zero'));
btnLockAll.addEventListener('click', () => post('/api/rig/hold', { on: true }));
btnFreeAll.addEventListener('click', () => post('/api/rig/hold', { on: false }));
btnHome.addEventListener('click', () => post('/api/home'));
btnFreeze.addEventListener('click', () => post('/api/rig/estop', { release: false }));

function renderMotorDrawer(st) {
  motorListEl.innerHTML = '';
  for (const m of st.motors || []) {
    const card = document.createElement('div');
    card.className = 'm-card' +
      (st.tension?.activeMotor === m.id ? ' active' : '') +
      (swapSource === m.id ? ' swap-src' : '');
    const sgText = m.sg ? `SG ${m.sg.sg ?? '--'}/${m.sg.thresh} ${m.sg.state}` : (m.online ? `UART 1/${m.mres}` : `STEP/DIR 1/${m.mres}`);
    card.innerHTML = `
      <div class="m-top">
        <span class="m-title" data-swap="${m.id}" title="Click two motors to swap corners">M${m.id}</span>
        <span class="m-corner">${m.corner.replace('_', ' ')} (${m.reelDir > 0 ? '+IN' : '-IN'})</span>
        <span class="m-badge ${m.online ? 'uart' : ''}">${sgText}</span>
      </div>
      <div class="m-btns">
        <button class="sm-btn" data-reel-in="${m.id}" title="Hold to reel IN (others stay held)">Hold +IN</button>
        <button class="sm-btn" data-reel-out="${m.id}" title="Hold to let OUT (others stay held)">Hold -OUT</button>
        ${m.online ? `<button class="sm-btn" data-ten="${m.id}">Auto</button>` : `<button class="sm-btn" data-pulse="${m.id}">Pulse</button>`}
        <button class="sm-btn" data-flip="${m.id}" title="Flip reel-in direction & save">Flip</button>
      </div>
    `;
    const stopReel = () => post('/api/tension/reel', { motorId: m.id, dir: 0 });
    const btnIn = card.querySelector(`[data-reel-in="${m.id}"]`);
    const btnOut = card.querySelector(`[data-reel-out="${m.id}"]`);
    btnIn.addEventListener('pointerdown', (e) => { e.stopPropagation(); post('/api/tension/reel', { motorId: m.id, dir: 1 }); });
    btnOut.addEventListener('pointerdown', (e) => { e.stopPropagation(); post('/api/tension/reel', { motorId: m.id, dir: -1 }); });
    for (const b of [btnIn, btnOut]) {
      b.addEventListener('pointerup', (e) => { e.stopPropagation(); stopReel(); });
      b.addEventListener('pointerleave', (e) => { if (e.buttons) stopReel(); });
      b.addEventListener('pointercancel', stopReel);
    }
    card.addEventListener('click', (ev) => {
      const t = ev.target;
      if (t.dataset.reelIn || t.dataset.reelOut) return;
      if (t.dataset.ten) return post('/api/tension/one', { motorId: m.id });
      if (t.dataset.pulse) return post('/api/motor/pulse', { motorId: m.id });
      if (t.dataset.flip) return post('/api/motor/flip', { motorId: m.id });
      if (t.dataset.swap) {
        if (swapSource === null) { swapSource = m.id; renderMotorDrawer(st); }
        else if (swapSource === m.id) { swapSource = null; renderMotorDrawer(st); }
        else { const a = swapSource; swapSource = null; post('/api/motor/swap', { m1: a, m2: m.id }); }
      }
    });
    motorListEl.appendChild(card);
  }
}

function applyState(st) {
  appState = st;
  if (Array.isArray(st.pilot?.pos)) livePosMm = st.pilot.pos.slice();

  if (st.rig.connected) {
    const held = (st.motors || []).filter((m) => m.held).length;
    if (st.rig.boardCount < 4) {
      dotRig.className = 'dot';
      txtRig.textContent = `⚠ ${st.rig.boardCount}/4 Boards (${held} HELD)`;
      btnConnect.textContent = 'Reconnect All 4';
      btnConnect.classList.add('primary');
    } else {
      dotRig.className = 'dot ok';
      txtRig.textContent = `LIVE · ${held}/${st.motors.length} HELD`;
      btnConnect.textContent = 'Lock All 8';
      btnConnect.classList.remove('primary');
    }
  } else if (st.rig.connecting) {
    dotRig.className = 'dot';
    txtRig.textContent = 'Connecting...';
    btnConnect.textContent = 'Connecting...';
  } else {
    dotRig.className = st.rig.error ? 'dot err' : 'dot';
    txtRig.textContent = st.rig.error ? 'Port Error' : 'Preview Mode';
    btnConnect.textContent = 'Connect & Lock 8';
    btnConnect.classList.add('primary');
  }

  btnTension.disabled = !st.rig.connected || st.tension.running || st.cal?.running;
  btnTension.textContent = st.tension.running ? `Tensioning M${st.tension.activeMotor || ''}...` : 'Auto-Tension';
  btnCalibrate3D.disabled = !st.rig.connected || !st.phone?.imuOnline || st.cal?.running || st.tension.running;
  btnCalibrate3D.textContent = st.cal?.running
    ? (st.cal.stage === 'verifying' ? 'Verifying X/Y/Z Axes...' : `Calibrating M${st.cal.activeMotor || ''}...`)
    : 'Calibrate 3D Motor Positions (IMU)';
  speedBadge.textContent = `${st.pilot.speedMmS} mm/s`;
  statusLine.textContent = st.pilot.status || '';

  // Phone QR URL + Camera MJPEG PiP state
  const phoneUrl = st.tunnelUrl ? `${st.tunnelUrl}/phone` : `${st.lanUrl}/phone`;
  if (phoneUrl !== lastQrText) {
    lastQrText = phoneUrl;
    try { qrBox.innerHTML = renderQrSvg(phoneUrl, 168); } catch {}
    qrUrl.textContent = phoneUrl;
  }
  if (st.phone?.connected) {
    btnToggleQr.textContent = st.phone.camOnline ? `Cam ${st.phone.camFps}fps` : `IMU ${st.phone.sampleRateHz}Hz`;
    if (!autoCollapsedQr) {
      autoCollapsedQr = true;
      qrCard.classList.add('hidden');
    }
  } else {
    btnToggleQr.textContent = 'Phone Cam';
    phoneImuActive = false;
    imuReadout.textContent = 'IMU · waiting';
  }
  if (st.phone?.camOnline) {
    camTag.textContent = `LIVE · ${st.phone.camFps || 12} FPS`;
    camPlaceholder.style.display = 'none';
    camImg.style.display = 'block';
    if (!camStreamAttached) {
      camStreamAttached = true;
      camImg.src = `/api/cam.mjpg?t=${Date.now()}`;
    }
  } else {
    camTag.textContent = 'CAM OFF';
    camPlaceholder.style.display = 'flex';
    camImg.style.display = 'none';
    if (camStreamAttached) {
      camStreamAttached = false;
      camImg.removeAttribute('src');
    }
  }

  syncMotorVisuals(st.motors || []);
  renderMotorDrawer(st);
}

// ---------------------------------------------------------------------------
// Keyboard 3-Axis Flight Input (WASD + E/Q + Arrow keys + Speed gears)
// ---------------------------------------------------------------------------
const heldKeys = new Set();
const keyEls = {
  KeyW: document.getElementById('kW'),
  KeyA: document.getElementById('kA'),
  KeyS: document.getElementById('kS'),
  KeyD: document.getElementById('kD'),
  KeyE: document.getElementById('kE'),
  KeyQ: document.getElementById('kQ'),
};

function currentAxes() {
  const vx = (heldKeys.has('KeyD') || heldKeys.has('ArrowRight') ? 1 : 0) -
             (heldKeys.has('KeyA') || heldKeys.has('ArrowLeft') ? 1 : 0);
  const vy = (heldKeys.has('KeyW') || heldKeys.has('ArrowUp') ? 1 : 0) -
             (heldKeys.has('KeyS') || heldKeys.has('ArrowDown') ? 1 : 0);
  const vz = (heldKeys.has('KeyE') || heldKeys.has('PageUp') ? 1 : 0) -
             (heldKeys.has('KeyQ') || heldKeys.has('PageDown') ? 1 : 0);
  return { vx, vy, vz };
}

function updateKeyCaps() {
  for (const [code, el] of Object.entries(keyEls)) {
    if (el) el.classList.toggle('down', heldKeys.has(code));
  }
}

let lastSentZero = true;
function sendDriveNow() {
  const axes = currentAxes();
  const active = axes.vx !== 0 || axes.vy !== 0 || axes.vz !== 0;
  if (!active && lastSentZero) return;
  lastSentZero = !active;
  post('/api/drive', axes).catch(() => {});
}

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    heldKeys.clear();
    updateKeyCaps();
    post('/api/rig/estop', { release: false });
    return;
  }
  if (!e.repeat) {
    if (e.code === 'Digit1') { post('/api/speed', { speedMmS: 20 }); return; }
    if (e.code === 'Digit2') { post('/api/speed', { speedMmS: 40 }); return; }
    if (e.code === 'Digit3') { post('/api/speed', { speedMmS: 65 }); return; }
    if (e.code === 'KeyH') { post('/api/home'); return; }
    if (e.code === 'KeyT') { drawer.classList.toggle('hidden'); return; }
  }
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(e.code)) {
    e.preventDefault();
    heldKeys.add(e.code);
    updateKeyCaps();
    sendDriveNow();
  }
});

window.addEventListener('keyup', (e) => {
  if (heldKeys.delete(e.code)) {
    updateKeyCaps();
    sendDriveNow();
  }
});

window.addEventListener('blur', () => {
  if (heldKeys.size > 0) {
    heldKeys.clear();
    updateKeyCaps();
    sendDriveNow();
  }
});

// Heartbeat stream while keys are held (keeps server watchdog alive cleanly)
setInterval(() => {
  if (heldKeys.size > 0) sendDriveNow();
}, 90);

// SSE events
const es = new EventSource('/api/events');
es.addEventListener('state', (e) => applyState(JSON.parse(e.data)));
es.addEventListener('pose', (e) => {
  const d = JSON.parse(e.data);
  if (Array.isArray(d.pos)) livePosMm = d.pos;
  if (d.hz) liveHz = d.hz;
});
es.addEventListener('sg', (e) => {
  const d = JSON.parse(e.data);
  if (appState?.motors) {
    const m = appState.motors.find((x) => x.id === d.motorId);
    if (m) {
      m.sg = { sg: d.sg, thresh: d.thresh, state: 'TENSIONING' };
      renderMotorDrawer(appState);
    }
  }
});
es.addEventListener('imu', (e) => {
  const d = JSON.parse(e.data);
  const s = d.latest;
  if (!s) return;
  phoneImuActive = true;
  // Real-time phone gravity tilt applied to 3D cradle
  const g = new THREE.Vector3(s.gx || 0, s.gz || 9.81, -(s.gy || 0));
  if (g.length() > 2) {
    g.normalize();
    imuTargetQuat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), g);
  }
  const ax = s.hasLinAcc ? s.ax : s.gx;
  const ay = s.hasLinAcc ? s.ay : s.gy;
  const az = s.hasLinAcc ? s.az : (s.gz - 9.81);
  smoothImuAcc.lerp(new THREE.Vector3(ax, az, -ay), 0.35);
  const gForce = Math.hypot(s.gx || 0, s.gy || 0, s.gz || 9.81) / 9.81;
  imuReadout.textContent = `${d.rateHz || 0}Hz · ${gForce.toFixed(2)}G · a(${ax.toFixed(1)}, ${ay.toFixed(1)}, ${az.toFixed(1)})`;
});

// ---------------------------------------------------------------------------
// Animation Loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
const proj = new THREE.Vector3();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  const t = clock.elapsedTime;
  controls.update();

  // Smoothly interpolate cradle render position
  for (let i = 0; i < 3; i++) renderPosMm[i] += (livePosMm[i] - renderPosMm[i]) * 0.35;
  const p3 = cadToThree(renderPosMm);
  cradleGroup.position.copy(p3);

  // Use live phone IMU tilt when streaming, otherwise subtle tilt into travel direction
  if (phoneImuActive) {
    cradleGroup.quaternion.slerp(imuTargetQuat, 0.22);
    const amag = smoothImuAcc.length();
    if (amag > 0.15) {
      imuArrow.visible = true;
      imuArrow.position.copy(p3);
      imuArrow.setDirection(smoothImuAcc.clone().normalize());
      imuArrow.setLength(Math.min(0.24, 0.04 + amag * 0.05), 0.026, 0.014);
    } else {
      imuArrow.visible = false;
    }
  } else {
    imuArrow.visible = false;
    const axes = currentAxes();
    cradleGroup.rotation.z += (-axes.vx * 0.08 - cradleGroup.rotation.z) * 0.15;
    cradleGroup.rotation.x += (-axes.vy * 0.08 - cradleGroup.rotation.x) * 0.15;
  }

  // Floor shadow + vertical drop line
  floorShadow.position.set(p3.x, -0.238, p3.z);
  const dlArr = dropLine.geometry.attributes.position.array;
  dlArr[0] = p3.x; dlArr[1] = p3.y - 0.01; dlArr[2] = p3.z;
  dlArr[3] = p3.x; dlArr[4] = -0.238; dlArr[5] = p3.z;
  dropLine.geometry.attributes.position.needsUpdate = true;

  // Ribbon trail
  if (trailPoints.length === 0 || trailPoints[trailPoints.length - 1].distanceTo(p3) > 0.005) {
    trailPoints.push(p3.clone());
    if (trailPoints.length > TRAIL_MAX) trailPoints.shift();
    for (let i = 0; i < trailPoints.length; i++) {
      trailPos[i * 3] = trailPoints[i].x;
      trailPos[i * 3 + 1] = trailPoints[i].y;
      trailPos[i * 3 + 2] = trailPoints[i].z;
    }
    trailGeo.setDrawRange(0, trailPoints.length);
    trailGeo.attributes.position.needsUpdate = true;
  }

  // Update 8 live cables
  const w = window.innerWidth, h = window.innerHeight;
  for (const [idStr, cv] of Object.entries(cableVisuals)) {
    const id = Number(idStr);
    const a3 = cadToThree(cv.anchor);
    const lugWorld = [
      renderPosMm[0] + cv.lug[0],
      renderPosMm[1] + cv.lug[1],
      renderPosMm[2] + cv.lug[2],
    ];
    const l3 = cadToThree(lugWorld);
    const arr = cv.line.geometry.attributes.position.array;
    arr[0] = a3.x; arr[1] = a3.y; arr[2] = a3.z;
    arr[3] = l3.x; arr[4] = l3.y; arr[5] = l3.z;
    cv.line.geometry.attributes.position.needsUpdate = true;

    const hz = liveHz[id] || 0;
    if (Math.abs(hz) > 20) {
      cv.line.material.color.setHex(hz > 0 ? 0x38bdf8 : 0xf59e0b);
      cv.line.material.opacity = 0.95;
      cv.labelEl.className = 'tag3d hot';
    } else {
      cv.line.material.color.setHex(0x64748b);
      cv.line.material.opacity = 0.55;
      cv.labelEl.className = 'tag3d';
    }

    proj.copy(a3);
    proj.y += 0.024;
    proj.project(camera);
    cv.labelEl.style.display = proj.z < 1 ? '' : 'none';
    if (proj.z < 1) {
      cv.labelEl.style.left = `${(proj.x * 0.5 + 0.5) * w}px`;
      cv.labelEl.style.top = `${(-proj.y * 0.5 + 0.5) * h}px`;
    }
  }

  // Target Ring Rush logic
  if (ringMode) {
    const tp3 = cadToThree(targetPosMm);
    targetGroup.position.copy(tp3);
    targetGroup.rotation.y = t * 1.4;
    targetTorus.rotation.x = Math.sin(t * 2.1) * 0.35;
    targetCore.rotation.x = t * 2.5;
    targetFloor.position.set(tp3.x, -0.237, tp3.z);

    const distMm = Math.hypot(
      renderPosMm[0] - targetPosMm[0],
      renderPosMm[1] - targetPosMm[1],
      renderPosMm[2] - targetPosMm[2]
    );
    distVal.textContent = `Target ${Math.round(distMm)} mm`;
    if (distMm < 28) {
      score += 100 + streak * 25;
      streak++;
      scoreVal.textContent = String(score);
      streakVal.textContent = String(streak);
      playChime(streak);
      spawnSparks(tp3);
      spawnNextTarget();
    }
  } else {
    distVal.textContent = 'Free Flight';
  }

  // Update sparks
  for (let i = sparks.length - 1; i >= 0; i--) {
    const sp = sparks[i];
    sp.life -= dt * 1.6;
    if (sp.life <= 0) {
      scene.remove(sp.mesh);
      sp.mesh.material.dispose();
      sparks.splice(i, 1);
    } else {
      sp.mesh.position.addScaledVector(sp.vel, dt);
      sp.mesh.material.opacity = sp.life;
      sp.mesh.scale.setScalar(sp.life);
    }
  }

  coordsEl.textContent = `X ${Math.round(renderPosMm[0])} · Y ${Math.round(renderPosMm[1])} · Z ${Math.round(renderPosMm[2])}`;
  renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
