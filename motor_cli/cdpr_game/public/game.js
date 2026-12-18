import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { renderQrSvg } from '/qr.js';

const MM = 0.001;
// Map CAD Z-up (x, y, z) mm -> Three.js Y-up (x, z - 240, -y) metres
function cadToThree(p) {
  return new THREE.Vector3(p[0] * MM, (p[2] - 240) * MM, -p[1] * MM);
}

// Match server.js exact 6-DOF lug rotation
function transformLugMm(pos, rotDeg, lug) {
  const rx = (rotDeg[1] * Math.PI) / 180;
  const ry = (rotDeg[0] * Math.PI) / 180;
  const rz = (rotDeg[2] * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  let [x, y, z] = lug;
  const y1 = y * cx - z * sx, z1 = y * sx + z * cx, x1 = x;
  const x2 = x1 * cy + z1 * sy, z2 = -x1 * sy + z1 * cy, y2 = y1;
  const x3 = x2 * cz - y2 * sz, y3 = x2 * sz + y2 * cz, z3 = z2;
  return [pos[0] + x3, pos[1] + y3, pos[2] + z3];
}

// Subtle Web Audio chime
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
// Three.js 3D Arena — Precise 3030 Cube, 8 Green Twist-In Hooks & Green Cradle
// ---------------------------------------------------------------------------
const wrap = document.getElementById('canvasWrap');
const labelsEl = document.getElementById('labels');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b12);
scene.fog = new THREE.FogExp2(0x070b12, 0.32);

const camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.02, 20);
// Default side-view perspective (270 deg: looking from +X toward -X so W/S = -X/+X, A/D = -Y/+Y)
camera.position.set(0.78, 0.34, -0.62);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
wrap.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0, 0);

scene.add(new THREE.AmbientLight(0xdbeafe, 0.85));
const sun = new THREE.DirectionalLight(0xffffff, 1.25);
sun.position.set(1.1, 1.8, 1.0);
scene.add(sun);
const cyanLight = new THREE.DirectionalLight(0x38bdf8, 0.5);
cyanLight.position.set(-1.0, 0.4, -1.2);
scene.add(cyanLight);

const grid = new THREE.GridHelper(1.4, 14, 0x1e293b, 0x0f172a);
grid.position.y = -0.24;
scene.add(grid);

function buildCubeFrame() {
  const g = new THREE.Group();
  const alu = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.7, roughness: 0.32 });
  const gussetMat = new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.55, roughness: 0.4 });
  const r = 0.030, cx = 0.265, cy = 0.265, h = 0.480;

  // 4 vertical corner posts
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(r, h, r), alu);
      post.position.set(sx * cx, 0, -sy * cy);
      g.add(post);
    }
  }
  // 4 bottom + 4 top perimeter horizontal rails
  for (const zMm of [15, 465]) {
    const y = (zMm - 240) * MM;
    for (const sy of [-1, 1]) {
      const rx = new THREE.Mesh(new THREE.BoxGeometry(0.500, r, r), alu);
      rx.position.set(0, y, -sy * cy);
      g.add(rx);
    }
    for (const sx of [-1, 1]) {
      const rz = new THREE.Mesh(new THREE.BoxGeometry(r, r, 0.500), alu);
      rz.position.set(sx * cx, y, 0);
      g.add(rz);
    }
  }
  // 2 inner bottom cross-rails visible in the robot photos
  for (const yMm of [-95, 95]) {
    const cross = new THREE.Mesh(new THREE.BoxGeometry(0.500, r, r), alu);
    cross.position.set(0, (15 - 240) * MM, -yMm * MM);
    g.add(cross);
  }
  // Subtle corner gusset blocks beside the 8 hooks
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const zMm of [44, 436]) {
        const gus = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.026, 0.026), gussetMat);
        gus.position.set(sx * 0.237, (zMm - 240) * MM, -sy * 0.265);
        g.add(gus);
      }
    }
  }
  // Safe workspace wireframe centered at (0, 0, 240) mm
  const safeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.240, 0.260, 0.230));
  const safeBox = new THREE.LineSegments(
    safeGeo,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.14 })
  );
  safeBox.position.copy(cadToThree([0, 0, 240]));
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

// Exact green phone cradle matching photos: long axis along Y (190 mm), short axis along X (92 mm)
const cradleGroup = new THREE.Group();
const cradleMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.42, metalness: 0.08 });
// Main cradle frame rails (open center cutouts matching the real printed green crib)
const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.016, 0.190), cradleMat);
sideL.position.x = -0.040;
const sideR = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.016, 0.190), cradleMat);
sideR.position.x = 0.040;
const barF = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.016, 0.014), cradleMat);
barF.position.z = 0.088;
const barB = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.016, 0.014), cradleMat);
barB.position.z = -0.088;
const barMid = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.006, 0.018), cradleMat);
barMid.position.y = -0.005;
cradleGroup.add(sideL, sideR, barF, barB, barMid);

// Phone sitting neatly inside the green cradle (long axis along Y!)
const phoneGlass = new THREE.Mesh(
  new THREE.BoxGeometry(0.072, 0.008, 0.158),
  new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0x0284c7, emissiveIntensity: 0.45, roughness: 0.15 })
);
phoneGlass.position.y = 0.005;
// Subtle front/top-of-phone dot (+Y -> -Z in Three)
const phoneFwdDot = new THREE.Mesh(
  new THREE.SphereGeometry(0.004, 10, 10),
  new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
);
phoneFwdDot.position.set(0, 0.011, -0.070);
cradleGroup.add(phoneGlass, phoneFwdDot);
scene.add(cradleGroup);

// Live phone accelerometer vector arrow
const imuArrow = new THREE.ArrowHelper(
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.001, 0x34d399, 0.026, 0.014
);
imuArrow.visible = false;
scene.add(imuArrow);

// Floor shadow reticle + drop line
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

// Flight trail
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

// Holographic golden target ring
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

// 8 Green Twist-In Hook Eyelets + Live Cables (no motor positions!)
const hookMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x14532d, roughness: 0.35 });
const hookGeo = new THREE.TorusGeometry(0.0065, 0.0024, 10, 20);
const cableVisuals = {};

function syncHookVisuals(motors) {
  for (const m of motors) {
    if (!cableVisuals[m.id]) {
      const ring = new THREE.Mesh(hookGeo, hookMat.clone());
      // Loop sits parallel to the front/back X-rail (in XY-vertical plane facing inward)
      ring.rotation.y = 0;
      scene.add(ring);

      const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.72 }));
      scene.add(line);

      const labelEl = document.createElement('div');
      labelEl.className = 'tag3d';
      labelsEl.appendChild(labelEl);

      cableVisuals[m.id] = { ring, line, labelEl, hook: m.hook, lug: m.lug, corner: m.corner };
    }
    const cv = cableVisuals[m.id];
    cv.hook = m.hook;
    cv.lug = m.lug;
    cv.corner = m.corner;
    cv.ring.position.copy(cadToThree(m.hook));
    cv.labelEl.textContent = `M${m.id} · ${m.corner.replace('_', ' ')}`;
  }
}

// ---------------------------------------------------------------------------
// UI State & Controls
// ---------------------------------------------------------------------------
const dotRig = document.getElementById('dotRig');
const txtRig = document.getElementById('txtRig');
const coordsEl = document.getElementById('coords');
const horizonBadge = document.getElementById('horizonBadge');
const statusLine = document.getElementById('statusLine');
const scoreVal = document.getElementById('scoreVal');
const streakVal = document.getElementById('streakVal');
const distVal = document.getElementById('distVal');
const btnRingMode = document.getElementById('btnRingMode');
const btnRecord = document.getElementById('btnRecord');
const btnToggleDrawer = document.getElementById('btnToggleDrawer');
const btnToggleQr = document.getElementById('btnToggleQr');
const qrCard = document.getElementById('qrCard');
const qrBox = document.getElementById('qrBox');
const qrUrl = document.getElementById('qrUrl');
const camPip = document.getElementById('camPip');
const camView = document.getElementById('camView');
const camVid = document.getElementById('camVid');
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
const btnHomeLevel2 = document.getElementById('btnHomeLevel2');
const btnLevelOnly = document.getElementById('btnLevelOnly');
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
let rtcPc = null;
let rtcOfferId = 0;
let rtcLive = false;
let rtcFps = 0;
let rtcFrameCount = 0;
let rtcFpsWinStart = performance.now();
let rtcRequestedOnce = false;
let phoneImuActive = false;
let activeKeyMotor = null; // { id, dir } when holding Digit1..Digit8 (+ optional Shift)
let reelChain = Promise.resolve();
const imuTargetQuat = new THREE.Quaternion();
const smoothImuAcc = new THREE.Vector3();

let ringMode = true;
let viewYawDeg = 270; // 270 deg side perspective by default: W/S -> -X/+X, A/D -> -Y/+Y (press V to rotate 90 deg)
let score = 0;
let streak = 0;
let targetPosMm = [70, 50, 290];
let livePosMm = [0, 0, 240];
let renderPosMm = [0, 0, 240];
let liveRotDeg = [0, 0, 0];
let renderRotDeg = [0, 0, 0];
let liveHz = {};

function spawnNextTarget() {
  for (let tries = 0; tries < 20; tries++) {
    const x = Math.round((Math.random() * 2 - 1) * 90);
    const y = Math.round((Math.random() * 2 - 1) * 85);
    const z = Math.round(145 + Math.random() * 190);
    if (Math.hypot(x - livePosMm[0], y - livePosMm[1], z - livePosMm[2]) >= 65) {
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

btnToggleDrawer.addEventListener('click', (e) => { e.currentTarget.blur(); drawer.classList.toggle('hidden'); });
btnToggleQr.addEventListener('click', (e) => { e.currentTarget.blur(); qrCard.classList.toggle('hidden'); });
btnRecord.addEventListener('click', (e) => { e.currentTarget.blur(); toggleScreenRecording(); });

// ---------------------------------------------------------------------------
// Whole-Page Screen Capture Recording (Press R to Start / Stop & Save)
// ---------------------------------------------------------------------------
let recStream = null;
let mediaRecorder = null;
let recChunks = [];
let recStartedAt = 0;
let recTimerId = null;
let recStarting = false;

function formatRecTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function updateRecButton(recording) {
  if (!btnRecord) return;
  if (recording) {
    btnRecord.classList.add('rec-active');
    btnRecord.innerHTML = `<span class="rec-dot"></span>REC ${formatRecTime(Date.now() - recStartedAt)}`;
  } else {
    btnRecord.classList.remove('rec-active');
    btnRecord.textContent = 'Rec (R)';
  }
}

function pickRecorderMime() {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const type of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function cleanupRecTimer() {
  if (recTimerId) {
    clearInterval(recTimerId);
    recTimerId = null;
  }
}

function stopScreenRecording() {
  cleanupRecTimer();
  const mr = mediaRecorder;
  const st = recStream;
  mediaRecorder = null;
  recStream = null;
  updateRecButton(false);
  if (mr && mr.state !== 'inactive') {
    try { mr.stop(); } catch {}
  }
  if (st) {
    for (const track of st.getTracks()) {
      try { track.stop(); } catch {}
    }
  }
}

async function startScreenRecording() {
  if (recStarting || mediaRecorder) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    statusLine.textContent = 'Screen capture requires http://127.0.0.1:8785 or HTTPS';
    return;
  }
  recStarting = true;
  try {
    statusLine.textContent = 'Select this tab to start whole-page recording...';
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 30, max: 60 },
        displaySurface: 'browser',
      },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
    });

    recStream = stream;
    recChunks = [];
    const mimeType = pickRecorderMime();
    const opts = mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : { videoBitsPerSecond: 6_000_000 };
    const mr = new MediaRecorder(stream, opts);
    mediaRecorder = mr;

    mr.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recChunks.push(ev.data);
    };
    mr.onstop = () => {
      cleanupRecTimer();
      updateRecButton(false);
      if (recChunks.length > 0) {
        const finalType = mr.mimeType || mimeType || 'video/webm';
        const ext = finalType.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(recChunks, { type: finalType });
        recChunks = [];
        const d = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const fname = `cdpr-capture-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fname;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
        const mb = (blob.size / (1024 * 1024)).toFixed(1);
        statusLine.textContent = `Saved screen capture: ${fname} (${mb} MB)`;
      }
    };

    const [vTrack] = stream.getVideoTracks();
    if (vTrack) {
      vTrack.addEventListener('ended', () => {
        if (mediaRecorder) stopScreenRecording();
      });
    }

    mr.start(250);
    recStartedAt = Date.now();
    updateRecButton(true);
    recTimerId = setInterval(() => updateRecButton(true), 500);
    statusLine.textContent = 'Recording whole page... press R again to stop & save';
  } catch (err) {
    cleanupRecTimer();
    updateRecButton(false);
    if (err && err.name === 'NotAllowedError') {
      statusLine.textContent = 'Screen capture cancelled';
    } else {
      statusLine.textContent = `Screen capture error: ${err?.message || err}`;
    }
  } finally {
    recStarting = false;
  }
}

function toggleScreenRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    stopScreenRecording();
  } else {
    startScreenRecording();
  }
}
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

btnConnect.addEventListener('click', (e) => {
  e.currentTarget.blur();
  if (appState?.rig?.connected && appState?.rig?.boardCount >= 4) post('/api/rig/hold', { on: true });
  else post('/api/rig/connect');
});
btnTension.addEventListener('click', (e) => {
  e.currentTarget.blur();
  drawer.classList.remove('hidden');
  post('/api/tension/auto');
});
btnAutoTension2.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/tension/auto'); });
btnHome.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/home-level', { recenter: true }); });
btnHomeLevel2.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/home-level', { recenter: true }); });
btnLevelOnly.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/home-level', { recenter: false }); });
btnZeroOrigin.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/zero'); });
btnLockAll.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/rig/hold', { on: true }); });
btnFreeAll.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/rig/hold', { on: false }); });
btnFreeze.addEventListener('click', (e) => { e.currentTarget.blur(); post('/api/rig/estop', { release: false }); });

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
        <span class="m-title" data-swap="${m.id}" title="Click two motors to swap hooks">M${m.id}</span>
        <span class="m-corner">${m.corner.replace('_', ' ')} (${m.reelDir > 0 ? '+IN' : '-IN'})</span>
        <span class="m-badge ${m.online ? 'uart' : ''}">${sgText}</span>
      </div>
      <div class="m-btns">
        <button class="sm-btn" data-reel-in="${m.id}">Hold +IN</button>
        <button class="sm-btn" data-reel-out="${m.id}">Hold -OUT</button>
        ${m.online ? `<button class="sm-btn" data-ten="${m.id}">Auto</button>` : ''}
        <button class="sm-btn" data-flip="${m.id}">Flip</button>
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

function updateHorizonBadge(h) {
  if (!h) {
    horizonBadge.textContent = 'Horizon --';
    horizonBadge.classList.remove('ok');
    return;
  }
  horizonBadge.textContent = h.levelOk
    ? `LEVEL ✓ (${h.roll}°, ${h.pitch}°)`
    : `R ${h.roll}° · P ${h.pitch}°`;
  horizonBadge.classList.toggle('ok', Boolean(h.levelOk));
}

function applyState(st) {
  appState = st;
  if (Array.isArray(st.pilot?.pos)) livePosMm = st.pilot.pos.slice();
  if (Array.isArray(st.pilot?.rot)) liveRotDeg = st.pilot.rot.slice();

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

  const busy = st.tension.running || st.homing?.running;
  btnTension.disabled = !st.rig.connected || busy;
  btnTension.textContent = st.tension.running ? `Tensioning M${st.tension.activeMotor || ''}...` : 'Auto-Tension';
  btnHome.disabled = !st.rig.connected || busy;
  btnHome.textContent = st.homing?.running ? `Homing (${st.homing.stage})...` : 'Home & Level (H)';
  btnHomeLevel2.disabled = btnHome.disabled;
  btnLevelOnly.disabled = btnHome.disabled;

  speedBadge.textContent = `${st.pilot.speedMmS} mm/s`;
  statusLine.textContent = st.pilot.status || '';
  updateHorizonBadge(st.phone?.horizon);

  const phoneUrl = st.tunnelUrl ? `${st.tunnelUrl}/phone` : `${st.lanUrl}/phone`;
  if (phoneUrl !== lastQrText) {
    lastQrText = phoneUrl;
    try { qrBox.innerHTML = renderQrSvg(phoneUrl, 168); } catch {}
    qrUrl.textContent = phoneUrl;
  }
  if (st.phone?.connected) {
    const shownFps = rtcLive ? (rtcFps || 30) : (st.phone.camFps || 0);
    btnToggleQr.textContent = (rtcLive || st.phone.camOnline) ? `Cam ${shownFps}fps` : `IMU ${st.phone.sampleRateHz}Hz`;
    if (!autoCollapsedQr) {
      autoCollapsedQr = true;
      qrCard.classList.add('hidden');
    }
    if (!rtcLive && !rtcRequestedOnce) {
      rtcRequestedOnce = true;
      post('/api/rtc/request').catch(() => {});
    }
  } else {
    btnToggleQr.textContent = 'Phone Cam';
    phoneImuActive = false;
    rtcRequestedOnce = false;
    imuReadout.textContent = 'IMU · waiting';
  }
  if (rtcLive) {
    camTag.textContent = `LIVE · ${rtcFps || 30} FPS (RTC)`;
    camPlaceholder.style.display = 'none';
    camImg.style.display = 'none';
    camVid.style.display = 'block';
    if (camStreamAttached) {
      camStreamAttached = false;
      camImg.removeAttribute('src');
    }
  } else if (st.phone?.camOnline) {
    camTag.textContent = `LIVE · ${st.phone.camFps || 25} FPS`;
    camPlaceholder.style.display = 'none';
    camVid.style.display = 'none';
    camImg.style.display = 'block';
    if (!camStreamAttached) {
      camStreamAttached = true;
      camImg.src = `/api/cam.mjpg?t=${Date.now()}`;
    }
  } else {
    camTag.textContent = 'CAM OFF';
    camPlaceholder.style.display = 'flex';
    camVid.style.display = 'none';
    camImg.style.display = 'none';
    if (camStreamAttached) {
      camStreamAttached = false;
      camImg.removeAttribute('src');
    }
  }

  syncHookVisuals(st.motors || []);
  renderMotorDrawer(st);
}

// ---------------------------------------------------------------------------
// Keyboard Controls:
//   WASD (X/Y) + E/Q (Z) | ↑/↓ or I/K (Pitch) + ←/→ or U/O or Z/C (Yaw) + J/L (Roll)
// ---------------------------------------------------------------------------
const heldKeys = new Set();
const keyEls = {
  KeyW: document.getElementById('kW'),
  KeyA: document.getElementById('kA'),
  KeyS: document.getElementById('kS'),
  KeyD: document.getElementById('kD'),
  KeyE: document.getElementById('kE'),
  KeyQ: document.getElementById('kQ'),
  KeyI: document.getElementById('kI'),
  KeyK: document.getElementById('kK'),
  KeyJ: document.getElementById('kJ'),
  KeyL: document.getElementById('kL'),
  KeyU: document.getElementById('kU'),
  KeyO: document.getElementById('kO'),
};

function currentAxes() {
  const right = (heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('KeyA') ? 1 : 0);
  const fwd = (heldKeys.has('KeyW') ? 1 : 0) - (heldKeys.has('KeyS') ? 1 : 0);
  const vz = (heldKeys.has('KeyE') || heldKeys.has('PageUp') ? 1 : 0) -
             (heldKeys.has('KeyQ') || heldKeys.has('PageDown') ? 1 : 0);

  // Camera-relative orientation controls:
  //   Pitch UP/DOWN: I/K or ArrowUp/ArrowDown
  //   Yaw LEFT/RIGHT: U/O or Z/C or ArrowLeft/ArrowRight
  //   Roll LEFT/RIGHT: J/L
  const camPitch = (heldKeys.has('KeyI') || heldKeys.has('ArrowUp') ? 1 : 0) -
                   (heldKeys.has('KeyK') || heldKeys.has('ArrowDown') ? 1 : 0);
  const camRoll = (heldKeys.has('KeyL') ? 1 : 0) - (heldKeys.has('KeyJ') ? 1 : 0);
  const vyaw = (heldKeys.has('KeyU') || heldKeys.has('KeyZ') || heldKeys.has('ArrowLeft') ? 1 : 0) -
               (heldKeys.has('KeyO') || heldKeys.has('KeyC') || heldKeys.has('ArrowRight') ? 1 : 0);

  // Rotate horizontal WASD + Pitch/Roll into robot frame according to current viewing side
  const rad = (viewYawDeg * Math.PI) / 180;
  const c = Math.round(Math.cos(rad));
  const s = Math.round(Math.sin(rad));
  const vx = right * c + fwd * s;
  const vy = -right * s + fwd * c;
  const vroll = camRoll * c - camPitch * s;
  const vpitch = camRoll * s + camPitch * c;
  return { vx, vy, vz, vroll, vpitch, vyaw };
}

function updateKeyCaps() {
  for (const [code, el] of Object.entries(keyEls)) {
    if (!el) continue;
    let down = heldKeys.has(code);
    if (code === 'KeyI') down = down || heldKeys.has('ArrowUp');
    if (code === 'KeyK') down = down || heldKeys.has('ArrowDown');
    if (code === 'KeyU') down = down || heldKeys.has('ArrowLeft') || heldKeys.has('KeyZ');
    if (code === 'KeyO') down = down || heldKeys.has('ArrowRight') || heldKeys.has('KeyC');
    el.classList.toggle('down', down);
  }
}

let lastSentZero = true;
function sendDriveNow() {
  const axes = currentAxes();
  const active =
    axes.vx !== 0 || axes.vy !== 0 || axes.vz !== 0 ||
    axes.vroll !== 0 || axes.vpitch !== 0 || axes.vyaw !== 0;
  if (!active && lastSentZero) return;
  lastSentZero = !active;
  post('/api/drive', axes).catch(() => {});
}

function sendReelQueued(motorId, dir) {
  reelChain = reelChain
    .then(() => post('/api/tension/reel', { motorId, dir }))
    .catch(() => {});
  return reelChain;
}

function stopActiveKeyMotor() {
  if (!activeKeyMotor) return;
  const { id } = activeKeyMotor;
  activeKeyMotor = null;
  sendReelQueued(id, 0);
}

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.code === 'Space') {
    e.preventDefault();
    heldKeys.clear();
    updateKeyCaps();
    activeKeyMotor = null;
    post('/api/rig/estop', { release: false });
    return;
  }

  // Number keys 1..8 = spin M1..M8 IN while held; Shift + 1..8 = spin OUT while held
  // Uses e.code (Digit1..Digit8) so Shift works identically on Nordic/Finnish and US layouts!
  const dm = /^Digit([1-8])$/.exec(e.code);
  if (dm) {
    e.preventDefault();
    const id = Number(dm[1]);
    const dir = e.shiftKey ? -1 : 1;
    if (!activeKeyMotor || activeKeyMotor.id !== id || activeKeyMotor.dir !== dir) {
      if (activeKeyMotor && activeKeyMotor.id !== id) {
        sendReelQueued(activeKeyMotor.id, 0);
      }
      activeKeyMotor = { id, dir };
      sendReelQueued(id, dir);
    }
    return;
  }

  // If Shift is pressed while already holding a motor number key, flip its spin direction live to OUT
  if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && activeKeyMotor && activeKeyMotor.dir !== -1) {
    activeKeyMotor.dir = -1;
    sendReelQueued(activeKeyMotor.id, -1);
    return;
  }

  if (!e.repeat) {
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
      const cur = appState?.pilot?.speedMmS || 40;
      const next = cur > 40 ? 40 : 20;
      post('/api/speed', { speedMmS: next });
      return;
    }
    if (e.code === 'Equal' || e.code === 'NumpadAdd') {
      const cur = appState?.pilot?.speedMmS || 40;
      const next = cur < 40 ? 40 : 65;
      post('/api/speed', { speedMmS: next });
      return;
    }
    if (e.code === 'KeyH') { post('/api/home-level', { recenter: true }); return; }
    if (e.code === 'KeyT') { drawer.classList.toggle('hidden'); return; }
    if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      toggleScreenRecording();
      return;
    }
    if (e.code === 'KeyV') {
      viewYawDeg = (viewYawDeg + 90) % 360;
      const camAngles = { 0: [0.55, 0.34, 0.85], 90: [-0.78, 0.34, 0.62], 180: [-0.55, 0.34, -0.85], 270: [0.78, 0.34, -0.62] };
      const cp = camAngles[viewYawDeg];
      camera.position.set(cp[0], cp[1], cp[2]);
      controls.target.set(0, 0, 0);
      statusLine.textContent = `View perspective rotated -> ${viewYawDeg}° (WASD aligned to camera)`;
      return;
    }
  }
  if ([
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ',
    'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyO',
    'KeyZ', 'KeyC',
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown',
  ].includes(e.code)) {
    e.preventDefault();
    heldKeys.add(e.code);
    updateKeyCaps();
    sendDriveNow();
  }
});

window.addEventListener('keyup', (e) => {
  const dm = /^Digit([1-8])$/.exec(e.code);
  if (dm) {
    const id = Number(dm[1]);
    if (activeKeyMotor && activeKeyMotor.id === id) {
      stopActiveKeyMotor();
    }
    return;
  }
  // If Shift is released while still holding a number key, flip back to IN cleanly
  if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight') && activeKeyMotor && activeKeyMotor.dir !== 1) {
    activeKeyMotor.dir = 1;
    sendReelQueued(activeKeyMotor.id, 1);
    return;
  }
  if (heldKeys.delete(e.code)) {
    updateKeyCaps();
    sendDriveNow();
  }
});

window.addEventListener('blur', () => {
  stopActiveKeyMotor();
  if (heldKeys.size > 0) {
    heldKeys.clear();
    updateKeyCaps();
    sendDriveNow();
  }
});

setInterval(() => {
  if (heldKeys.size > 0) sendDriveNow();
}, 90);

// ---------------------------------------------------------------------------
// Direct 30-60 FPS WebRTC Receiver (auto-falls back to pipelined MJPEG if blocked)
// ---------------------------------------------------------------------------
function startRtcFpsCounter() {
  if (!camVid || typeof camVid.requestVideoFrameCallback !== 'function') return;
  const onFrame = () => {
    if (!rtcLive) return;
    rtcFrameCount++;
    const now = performance.now();
    if (now - rtcFpsWinStart >= 1000) {
      rtcFps = Math.round((rtcFrameCount * 1000) / (now - rtcFpsWinStart));
      rtcFrameCount = 0;
      rtcFpsWinStart = now;
      camTag.textContent = `LIVE · ${rtcFps} FPS (RTC)`;
      btnToggleQr.textContent = `Cam ${rtcFps}fps`;
      post('/api/rtc/stats', { connected: true, fps: rtcFps }).catch(() => {});
    }
    camVid.requestVideoFrameCallback(onFrame);
  };
  camVid.requestVideoFrameCallback(onFrame);
}

function closeDesktopRtc() {
  rtcLive = false;
  rtcFps = 0;
  if (rtcPc) {
    try { rtcPc.close(); } catch {}
    rtcPc = null;
  }
  if (camVid) camVid.srcObject = null;
  post('/api/rtc/stats', { connected: false, fps: 0 }).catch(() => {});
}

async function handleRtcOffer(offerId, sdp) {
  if (!sdp || typeof RTCPeerConnection === 'undefined') return;
  closeDesktopRtc();
  rtcOfferId = offerId;
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  });
  rtcPc = pc;

  pc.onicecandidate = (ev) => {
    if (ev.candidate && pc === rtcPc) {
      post('/api/rtc/ice', { role: 'pc', offerId, candidate: ev.candidate }).catch(() => {});
    }
  };

  pc.ontrack = (ev) => {
    if (pc !== rtcPc) return;
    const stream = ev.streams && ev.streams[0] ? ev.streams[0] : new MediaStream([ev.track]);
    camVid.srcObject = stream;
    camVid.muted = true;
    camVid.play().catch(() => {});
    rtcLive = true;
    rtcFrameCount = 0;
    rtcFpsWinStart = performance.now();
    camPlaceholder.style.display = 'none';
    camImg.style.display = 'none';
    camVid.style.display = 'block';
    if (camStreamAttached) {
      camStreamAttached = false;
      camImg.removeAttribute('src');
    }
    camTag.textContent = 'LIVE · 30 FPS (RTC)';
    post('/api/rtc/stats', { connected: true, fps: 30 }).catch(() => {});
    startRtcFpsCounter();
  };

  pc.onconnectionstatechange = () => {
    if (pc !== rtcPc) return;
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
      closeDesktopRtc();
      if (appState) applyState(appState);
    }
  };

  try {
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await post('/api/rtc/answer', { offerId, sdp: pc.localDescription });
  } catch {
    closeDesktopRtc();
  }
}

// SSE events
const es = new EventSource('/api/events');
es.addEventListener('state', (e) => applyState(JSON.parse(e.data)));
es.addEventListener('rtc_offer', (e) => {
  const d = JSON.parse(e.data);
  handleRtcOffer(d.offerId, d.sdp);
});
es.addEventListener('rtc_ice', (e) => {
  const d = JSON.parse(e.data);
  if (rtcPc && d.offerId === rtcOfferId && d.candidate) {
    rtcPc.addIceCandidate(new RTCIceCandidate(d.candidate)).catch(() => {});
  }
});
es.addEventListener('pose', (e) => {
  const d = JSON.parse(e.data);
  if (Array.isArray(d.pos)) livePosMm = d.pos;
  if (Array.isArray(d.rot)) liveRotDeg = d.rot;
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
  if (d.horizon) updateHorizonBadge(d.horizon);
  const g = new THREE.Vector3(s.gx || 0, s.gz || 9.81, -(s.gy || 0));
  if (g.length() > 2) {
    g.normalize();
    imuTargetQuat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), g);
  }
  const ax = s.hasLinAcc ? s.ax : s.gx;
  const ay = s.hasLinAcc ? s.ay : s.gy;
  const az = s.hasLinAcc ? s.az : (s.gz - 9.81);
  smoothImuAcc.lerp(new THREE.Vector3(ax, az, -ay), 0.35);
  const h = d.horizon;
  imuReadout.textContent = `${d.rateHz || 0}Hz · R ${h ? h.roll : 0}° P ${h ? h.pitch : 0}° · ${h ? h.gForce : 1}G`;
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

  for (let i = 0; i < 3; i++) {
    renderPosMm[i] += (livePosMm[i] - renderPosMm[i]) * 0.35;
    renderRotDeg[i] += (liveRotDeg[i] - renderRotDeg[i]) * 0.35;
  }
  const p3 = cadToThree(renderPosMm);
  cradleGroup.position.copy(p3);

  if (phoneImuActive) {
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (renderRotDeg[2] * Math.PI) / 180);
    const combined = qYaw.multiply(imuTargetQuat.clone());
    cradleGroup.quaternion.slerp(combined, 0.22);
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
    cradleGroup.rotation.set(
      (renderRotDeg[1] * Math.PI) / 180,
      (renderRotDeg[2] * Math.PI) / 180,
      -(renderRotDeg[0] * Math.PI) / 180
    );
  }

  floorShadow.position.set(p3.x, -0.238, p3.z);
  const dlArr = dropLine.geometry.attributes.position.array;
  dlArr[0] = p3.x; dlArr[1] = p3.y - 0.01; dlArr[2] = p3.z;
  dlArr[3] = p3.x; dlArr[4] = -0.238; dlArr[5] = p3.z;
  dropLine.geometry.attributes.position.needsUpdate = true;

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

  // Update 8 cables connecting exact green hook eyelets -> 4 green cradle lugs
  const w = window.innerWidth, h = window.innerHeight;
  for (const [idStr, cv] of Object.entries(cableVisuals)) {
    const id = Number(idStr);
    const h3 = cadToThree(cv.hook);
    const lugWorld = transformLugMm(renderPosMm, renderRotDeg, cv.lug);
    const l3 = cadToThree(lugWorld);
    const arr = cv.line.geometry.attributes.position.array;
    arr[0] = h3.x; arr[1] = h3.y; arr[2] = h3.z;
    arr[3] = l3.x; arr[4] = l3.y; arr[5] = l3.z;
    cv.line.geometry.attributes.position.needsUpdate = true;

    const hz = liveHz[id] || 0;
    if (Math.abs(hz) > 20) {
      cv.line.material.color.setHex(hz > 0 ? 0x38bdf8 : 0xf59e0b);
      cv.line.material.opacity = 0.95;
      cv.labelEl.className = 'tag3d hot';
    } else {
      cv.line.material.color.setHex(0x94a3b8);
      cv.line.material.opacity = 0.58;
      cv.labelEl.className = 'tag3d';
    }

    proj.copy(h3);
    proj.y += 0.022;
    proj.project(camera);
    cv.labelEl.style.display = proj.z < 1 ? '' : 'none';
    if (proj.z < 1) {
      cv.labelEl.style.left = `${(proj.x * 0.5 + 0.5) * w}px`;
      cv.labelEl.style.top = `${(-proj.y * 0.5 + 0.5) * h}px`;
    }
  }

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
