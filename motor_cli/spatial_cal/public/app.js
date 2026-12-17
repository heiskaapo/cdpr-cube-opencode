import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { renderQrSvg } from '/qr.js';

const MM = 0.001;
// Map CAD Z-up (x, y, z) mm -> Three.js Y-up (x, z, -y) metres centered on cube middle
function cadToThree(posMm) {
  return new THREE.Vector3(posMm[0] * MM, (posMm[2] - 240) * MM, -posMm[1] * MM);
}
function dirCadToThree(v) {
  return new THREE.Vector3(v[0], v[2], -v[1]);
}

const MOTOR_COLORS = [
  0x38bdf8, 0x818cf8, 0xf472b6, 0xfb923c,
  0x34d399, 0xfacc15, 0xa78bfa, 0x2dd4bf,
];

// ---------------------------------------------------------------------------
// Three.js Scene
// ---------------------------------------------------------------------------
const wrap = document.getElementById('canvasWrap');
const labelsEl = document.getElementById('labels');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x090d14);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.02, 20);
camera.position.set(0.76, 0.42, 0.84);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
wrap.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.03, 0);

scene.add(new THREE.AmbientLight(0xdbeafe, 0.85));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
keyLight.position.set(1.2, 1.8, 1.1);
scene.add(keyLight);
const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.45);
rimLight.position.set(-1.1, 0.6, -1.2);
scene.add(rimLight);

// Subtle ground grid under the cube
const grid = new THREE.GridHelper(1.2, 12, 0x1e293b, 0x111827);
grid.position.y = -0.24;
scene.add(grid);

// Build 560x560x480 mm 3030 aluminum cube frame wireframe
function buildCubeFrame() {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.65, roughness: 0.35 });
  const r = 0.030;
  const cx = 0.265, cy = 0.265;
  const h = 0.480;
  // 4 vertical posts
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(r, h, r), mat);
      m.position.set(sx * cx, 0, -sy * cy);
      g.add(m);
    }
  }
  // 4 bottom + 4 top horizontal rails
  for (const zMm of [15, 465]) {
    const y = (zMm - 240) * MM;
    for (const sy of [-1, 1]) {
      const mx = new THREE.Mesh(new THREE.BoxGeometry(0.500, r, r), mat);
      mx.position.set(0, y, -sy * cy);
      g.add(mx);
    }
    for (const sx of [-1, 1]) {
      const mz = new THREE.Mesh(new THREE.BoxGeometry(r, r, 0.500), mat);
      mz.position.set(sx * cx, y, 0);
      g.add(mz);
    }
  }
  // Subtle "FRONT" edge indicator on -Y (front) bottom rail
  const frontBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.006, 0.008),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  frontBar.position.set(0, -0.225, 0.281);
  g.add(frontBar);
  return g;
}
scene.add(buildCubeFrame());

// Phone model suspended at cube center (160x74x9 mm OnePlus 8 proportions)
const phoneCenter = cadToThree([0, 0, 270]);
const phoneGroup = new THREE.Group();
phoneGroup.position.copy(phoneCenter);
const phoneBody = new THREE.Mesh(
  new THREE.BoxGeometry(0.160, 0.010, 0.076),
  new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.4, roughness: 0.25 })
);
const phoneScreen = new THREE.Mesh(
  new THREE.BoxGeometry(0.146, 0.002, 0.068),
  new THREE.MeshStandardMaterial({ color: 0x0284c7, emissive: 0x0369a1, emissiveIntensity: 0.45, roughness: 0.15 })
);
phoneScreen.position.y = 0.006;
const phoneTopDot = new THREE.Mesh(
  new THREE.SphereGeometry(0.005, 12, 12),
  new THREE.MeshBasicMaterial({ color: 0x34d399 })
);
phoneTopDot.position.set(0, 0.008, -0.032); // +Y top edge of phone
phoneGroup.add(phoneBody, phoneScreen, phoneTopDot);
scene.add(phoneGroup);

// Live IMU linear acceleration arrow
const liveArrow = new THREE.ArrowHelper(
  new THREE.Vector3(0, 1, 0), phoneCenter, 0.001, 0x34d399, 0.028, 0.016
);
scene.add(liveArrow);

// Dynamic groups for corner nodes, measured vectors, cables, and HTML labels
const cornerNodes = {}; // cornerId -> { mesh, pos3, labelEl }
const vectorGroup = new THREE.Group();
const cableGroup = new THREE.Group();
scene.add(vectorGroup, cableGroup);

function initCorners(corners) {
  for (const c of corners) {
    if (cornerNodes[c.id]) continue;
    const pos3 = cadToThree(c.pos);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.016, 18, 18),
      new THREE.MeshStandardMaterial({ color: 0x475569, emissive: 0x000000, roughness: 0.3 })
    );
    mesh.position.copy(pos3);
    scene.add(mesh);

    const el = document.createElement('div');
    el.className = 'tag3d';
    el.textContent = c.id.replace('_', ' ');
    labelsEl.appendChild(el);
    cornerNodes[c.id] = { corner: c, mesh, pos3, labelEl: el };
  }
}

function clearGroup(grp) {
  while (grp.children.length) {
    const ch = grp.children.pop();
    if (ch.geometry) ch.geometry.dispose();
    if (ch.material) {
      if (Array.isArray(ch.material)) ch.material.forEach((m) => m.dispose());
      else ch.material.dispose();
    }
  }
}

// ---------------------------------------------------------------------------
// UI State & Controls
// ---------------------------------------------------------------------------
const dotPhone = document.getElementById('dotPhone');
const txtPhone = document.getElementById('txtPhone');
const dotRig = document.getElementById('dotRig');
const txtRig = document.getElementById('txtRig');
const msgLine = document.getElementById('msgLine');
const qrCard = document.getElementById('qrCard');
const qrBox = document.getElementById('qrBox');
const qrUrl = document.getElementById('qrUrl');
const drawer = document.getElementById('drawer');
const btnConnect = document.getElementById('btnConnect');
const btnScanAll = document.getElementById('btnScanAll');
const btnYaw = document.getElementById('btnYaw');
const btnSave = document.getElementById('btnSave');
const btnEstop = document.getElementById('btnEstop');
const btnToggleQr = document.getElementById('btnToggleQr');
const btnToggleDrawer = document.getElementById('btnToggleDrawer');

let appState = null;
let lastQrText = '';
let autoCollapsedQr = false;
let swapSourceMotor = null;

btnToggleQr.addEventListener('click', () => qrCard.classList.toggle('hidden'));
btnToggleDrawer.addEventListener('click', () => drawer.classList.toggle('hidden'));
qrUrl.addEventListener('click', () => {
  if (lastQrText && navigator.clipboard) {
    navigator.clipboard.writeText(lastQrText).catch(() => {});
    qrUrl.textContent = 'Copied link!';
    setTimeout(() => { qrUrl.textContent = lastQrText; }, 1200);
  }
});

async function post(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

btnConnect.addEventListener('click', () => {
  if (appState?.rig?.connected) {
    post('/api/rig/hold', { on: true });
  } else {
    post('/api/rig/connect', { forceFree: true });
  }
});

btnScanAll.addEventListener('click', () => post('/api/cal/scan-all', { pullMm: 10, rpm: 35, cycles: 2 }));
btnYaw.addEventListener('click', () => {
  const nextYaw = (((appState?.cal?.yawOffsetDeg || 0) + 90) % 360);
  post('/api/cal/yaw', { yawDeg: nextYaw });
});
btnSave.addEventListener('click', () => post('/api/cal/save'));
btnEstop.addEventListener('click', () => post('/api/rig/estop'));

function updateSceneFromState(st) {
  initCorners(st.corners || []);

  // Reset corner visuals
  const cornerToMotor = {};
  const results = st.cal?.results || {};
  for (const r of Object.values(results)) {
    if (r.cornerId) cornerToMotor[r.cornerId] = r;
  }

  clearGroup(vectorGroup);
  clearGroup(cableGroup);

  for (const [cid, node] of Object.entries(cornerNodes)) {
    const r = cornerToMotor[cid];
    const active = r && st.cal?.activeMotor === r.motorId;
    if (r) {
      const col = MOTOR_COLORS[(r.motorId - 1) % MOTOR_COLORS.length];
      node.mesh.material.color.setHex(col);
      node.mesh.material.emissive.setHex(active ? col : 0x0b1220);
      node.mesh.material.emissiveIntensity = active ? 0.9 : 0.35;
      node.mesh.scale.setScalar(active ? 1.45 : 1.15);
      node.labelEl.textContent = `M${r.motorId} · ${cid.replace('_', ' ')}`;
      node.labelEl.className = 'tag3d matched' + (active ? ' active' : '');

      // Draw matched cable from phone center -> corner anchor
      const lineGeo = new THREE.BufferGeometry().setFromPoints([phoneCenter, node.pos3]);
      const lineMat = new THREE.LineBasicMaterial({
        color: col,
        transparent: true,
        opacity: active ? 1.0 : 0.65,
      });
      cableGroup.add(new THREE.Line(lineGeo, lineMat));

      // Draw raw measured 3D accelerometer vector radiating from phone center
      if (Array.isArray(r.worldVec)) {
        const d3 = dirCadToThree(r.worldVec);
        if (d3.length() > 0.05) {
          d3.normalize();
          const arrow = new THREE.ArrowHelper(d3, phoneCenter, 0.22, col, 0.032, 0.018);
          vectorGroup.add(arrow);
        }
      }
    } else {
      node.mesh.material.color.setHex(0x475569);
      node.mesh.material.emissive.setHex(0x000000);
      node.mesh.scale.setScalar(0.85);
      node.labelEl.textContent = cid.replace('_', ' ');
      node.labelEl.className = 'tag3d';
    }
  }
}

function renderDrawer(st) {
  const motors = st.rig?.motors || {};
  const results = st.cal?.results || {};
  const ids = Object.keys(motors).length ? Object.keys(motors).map(Number) : [1, 2, 3, 4, 5, 6, 7, 8];
  drawer.innerHTML = '';

  for (const id of ids.sort((a, b) => a - b)) {
    const m = motors[id];
    const r = results[id];
    const row = document.createElement('div');
    row.className = 'motor-row' +
      (st.cal?.activeMotor === id ? ' active' : '') +
      (swapSourceMotor === id ? ' swap-src' : '');

    const cornerText = r?.cornerLabel || (m ? `Board ${m.board} · ${m.port}` : 'Unscanned');
    const meta = r
      ? `${r.peakAccel} m/s² · ${r.alignPct ?? r.confidence}% match`
      : (m ? (m.held ? 'HELD' : 'FREE') : 'Not connected');

    row.innerHTML = `
      <span class="m-id">M${id}</span>
      <div><div class="m-corner">${cornerText}</div><div class="m-meta">${meta}</div></div>
      <button class="m-btn" data-scan="${id}">Scan</button>
    `;

    row.addEventListener('click', (ev) => {
      if (ev.target.dataset.scan) {
        ev.stopPropagation();
        post('/api/cal/scan-one', { motorId: id, pullMm: 10, rpm: 35, cycles: 2 });
        return;
      }
      if (!r?.cornerId) return;
      if (swapSourceMotor === null) {
        swapSourceMotor = id;
        renderDrawer(st);
      } else if (swapSourceMotor === id) {
        swapSourceMotor = null;
        renderDrawer(st);
      } else {
        const other = swapSourceMotor;
        swapSourceMotor = null;
        post('/api/cal/swap', { m1: other, m2: id });
      }
    });

    drawer.appendChild(row);
  }
}

function applyState(st) {
  appState = st;

  // Phone status
  if (st.phone.connected) {
    dotPhone.className = 'dot ok';
    txtPhone.textContent = `Phone ${st.phone.sampleRateHz} Hz`;
    if (!autoCollapsedQr) {
      autoCollapsedQr = true;
      qrCard.classList.add('hidden');
    }
  } else {
    dotPhone.className = 'dot';
    txtPhone.textContent = 'Phone offline';
  }

  // Rig status
  const mCount = Object.keys(st.rig.motors || {}).length;
  const heldCount = Object.values(st.rig.motors || {}).filter((m) => m.held).length;
  if (st.rig.connected) {
    dotRig.className = 'dot ok';
    txtRig.textContent = `${heldCount}/${mCount} HELD`;
    btnConnect.textContent = 'Lock All 8';
  } else if (st.rig.connecting) {
    dotRig.className = 'dot';
    txtRig.textContent = 'Connecting...';
    btnConnect.textContent = 'Connecting...';
  } else if (st.rig.error) {
    dotRig.className = 'dot err';
    txtRig.textContent = 'Port error';
    btnConnect.textContent = 'Connect & Lock 8';
  } else {
    dotRig.className = 'dot';
    txtRig.textContent = 'Motors idle';
    btnConnect.textContent = 'Connect & Lock 8';
  }

  msgLine.textContent = st.cal.message || '';

  // QR code URL (prefer trusted HTTPS tunnel so mobile accelerometers work)
  const phoneUrl = st.tunnelUrl ? `${st.tunnelUrl}/phone` : `${st.lanUrl}/phone`;
  if (phoneUrl !== lastQrText) {
    lastQrText = phoneUrl;
    try {
      qrBox.innerHTML = renderQrSvg(phoneUrl, 174);
    } catch {}
    qrUrl.textContent = phoneUrl;
  }

  // Buttons
  const canScan = st.rig.connected && st.phone.connected && !st.cal.running;
  btnScanAll.disabled = !canScan;
  btnScanAll.textContent = st.cal.running
    ? `Scanning M${st.cal.activeMotor || ''}...`
    : 'Scan All 8 Motors';

  const hasResults = Object.keys(st.cal.results || {}).length > 0;
  btnYaw.style.display = hasResults ? '' : 'none';
  btnYaw.textContent = `Yaw ${st.cal.yawOffsetDeg}° (+90°)`;
  btnSave.style.display = hasResults ? '' : 'none';
  btnSave.textContent = st.cal.savedAt && Object.values(st.cal.results).every((r) => r.saved)
    ? 'Saved ✓'
    : 'Save Map';

  updateSceneFromState(st);
  renderDrawer(st);
}

// Smooth real-time phone orientation + live accel arrow
const targetQuat = new THREE.Quaternion();
const smoothAccel = new THREE.Vector3();

function onImuSample(latest) {
  // Tilt phone visualization gently from measured gravity vector (gx, gy, gz)
  const g = new THREE.Vector3(latest.gx || 0, latest.gz || 9.81, -(latest.gy || 0));
  if (g.length() > 2) {
    g.normalize();
    targetQuat.setFromUnitVectors(new THREE.Vector3(0, 1, 0), g);
    // Apply matched horizontal yaw offset so phone matches cube frame
    const yawRad = ((appState?.cal?.yawOffsetDeg || 0) * Math.PI) / 180;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
    targetQuat.premultiply(qYaw);
  }
  const ax = latest.hasLinAcc ? latest.ax : latest.gx;
  const ay = latest.hasLinAcc ? latest.ay : latest.gy;
  const az = latest.hasLinAcc ? latest.az : (latest.gz - 9.81);
  const aVec = dirCadToThree([ax, ay, az]);
  const yawRad = ((appState?.cal?.yawOffsetDeg || 0) * Math.PI) / 180;
  aVec.applyAxisAngle(new THREE.Vector3(0, 1, 0), yawRad);
  smoothAccel.lerp(aVec, 0.35);
}

// SSE live stream
const es = new EventSource('/api/events');
es.addEventListener('state', (e) => applyState(JSON.parse(e.data)));
es.addEventListener('imu', (e) => {
  const data = JSON.parse(e.data);
  if (data.latest) onImuSample(data.latest);
  if (appState?.phone) {
    appState.phone.sampleRateHz = data.rateHz;
    if (appState.phone.connected) txtPhone.textContent = `Phone ${data.rateHz} Hz`;
  }
});

// Animation loop + projected 3D HTML labels
const proj = new THREE.Vector3();
function animate() {
  requestAnimationFrame(animate);
  controls.update();

  phoneGroup.quaternion.slerp(targetQuat, 0.22);

  const mag = smoothAccel.length();
  if (mag > 0.12) {
    liveArrow.visible = true;
    liveArrow.setDirection(smoothAccel.clone().normalize());
    liveArrow.setLength(Math.min(0.28, 0.04 + mag * 0.06), 0.028, 0.016);
  } else {
    liveArrow.visible = false;
  }

  renderer.render(scene, camera);

  const w = window.innerWidth;
  const h = window.innerHeight;
  for (const node of Object.values(cornerNodes)) {
    proj.copy(node.pos3);
    proj.y += 0.032;
    proj.project(camera);
    const visible = proj.z < 1;
    node.labelEl.style.display = visible ? '' : 'none';
    if (visible) {
      node.labelEl.style.left = `${(proj.x * 0.5 + 0.5) * w}px`;
      node.labelEl.style.top = `${(-proj.y * 0.5 + 0.5) * h}px`;
    }
  }
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
