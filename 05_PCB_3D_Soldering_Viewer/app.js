(() => {
  'use strict';

  const THREE = window.THREE;
  const DATA = window.PCB_DATA;
  const { w: W, h: H, t: T, chamfer: C, svgMargin: M } = DATA.board;

  const viewport = document.getElementById('viewport');
  const sideLabelEl = document.getElementById('side-label');
  const sideDotEl = document.getElementById('side-dot');
  const inspectEl = document.getElementById('inspect-pill');
  const btnFlipLeft = document.getElementById('btn-flip-left');
  const btnFlipRight = document.getElementById('btn-flip-right');
  const btnFlipToggle = document.getElementById('btn-flip-toggle');
  const btnXray = document.getElementById('btn-xray');
  const btnLabels = document.getElementById('btn-labels');
  const btnReset = document.getElementById('btn-reset');
  const compPopupEl = document.getElementById('comp-popup');
  const popupRefEl = document.getElementById('popup-ref');
  const popupCategoryEl = document.getElementById('popup-category');
  const popupTitleEl = document.getElementById('popup-title');
  const popupPurposeEl = document.getElementById('popup-purpose');
  const popupOmitBoxEl = document.getElementById('popup-omit-box');
  const popupOmitEl = document.getElementById('popup-omit');

  const compByRef = new Map(DATA.components.map(c => [c.ref, c]));

  // KiCad (kx, ky) top-left Y-down -> Board-local (lx, ly) centered Y-up
  const toLocal = (kx, ky) => [kx - W / 2, H / 2 - ky];

  // Scene & Renderer
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  viewport.appendChild(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.5, 1000);
  camera.position.set(0, -18, 128);

  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 24;
  controls.maxDistance = 260;
  controls.enablePan = true;
  controls.target.set(0, 0, 0);

  // Studio 3-point lighting (balanced for both top & flipped bottom views)
  scene.add(new THREE.HemisphereLight(0xf8fafc, 0x2a2f3a, 1.15));

  const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.45);
  keyLight.position.set(55, 70, 110);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 20;
  keyLight.shadow.camera.far = 260;
  const sc = 60;
  keyLight.shadow.camera.left = -sc;
  keyLight.shadow.camera.right = sc;
  keyLight.shadow.camera.top = sc;
  keyLight.shadow.camera.bottom = -sc;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.7);
  fillLight.position.set(-70, -40, 80);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xfef3c7, 0.55);
  rimLight.position.set(10, 60, -90);
  scene.add(rimLight);

  // Root group that flips smoothly around Y-axis on Left/Right arrow press
  const boardGroup = new THREE.Group();
  scene.add(boardGroup);

  // Shared materials
  const matFR2 = new THREE.MeshStandardMaterial({
    color: 0xb68649,
    roughness: 0.72,
    metalness: 0.04,
    transparent: false,
    opacity: 1.0,
  });
  const matCopperPad = new THREE.MeshStandardMaterial({
    color: 0xe39b48,
    roughness: 0.34,
    metalness: 0.82,
  });
  const matSolder = new THREE.MeshStandardMaterial({
    color: 0xdce3ec,
    roughness: 0.22,
    metalness: 0.92,
  });
  const matGoldPin = new THREE.MeshStandardMaterial({
    color: 0xd9b34a,
    roughness: 0.28,
    metalness: 0.88,
  });
  const matSilverLead = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.25,
    metalness: 0.9,
  });
  const matHighlightPad = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.75,
    roughness: 0.25,
    metalness: 0.5,
  });
  const matHighlightTrace = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.85,
    roughness: 0.3,
    metalness: 0.2,
  });

  // ---------------------------------------------------------------------------
  // 1. Chamfered FR-2 Substrate with 4 M3 corner mounting holes
  // ---------------------------------------------------------------------------
  function buildSubstrate() {
    const hw = W / 2, hh = H / 2;
    const shape = new THREE.Shape();
    shape.moveTo(-hw + C, -hh);
    shape.lineTo(hw - C, -hh);
    shape.lineTo(hw, -hh + C);
    shape.lineTo(hw, hh - C);
    shape.lineTo(hw - C, hh);
    shape.lineTo(-hw + C, hh);
    shape.lineTo(-hw, hh - C);
    shape.lineTo(-hw, -hh + C);
    shape.closePath();

    for (const h of DATA.holes) {
      const [lx, ly] = toLocal(h.x, h.y);
      const holePath = new THREE.Path();
      holePath.absarc(lx, ly, h.d / 2, 0, Math.PI * 2, true);
      shape.holes.push(holePath);
    }

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: T,
      bevelEnabled: false,
      curveSegments: 24,
    });
    geo.translate(0, 0, -T / 2);
    const mesh = new THREE.Mesh(geo, matFR2);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    boardGroup.add(mesh);
    return mesh;
  }

  // ---------------------------------------------------------------------------
  // 2. Exact Bottom Copper (B.Cu) Laser-Engraved Texture + Solder-Side Pinouts
  // ---------------------------------------------------------------------------
  const TEX_SCALE = 28; // px per mm -> 2184 x 1932 razor-sharp canvas!
  const CW = Math.round(W * TEX_SCALE);
  const CH = Math.round(H * TEX_SCALE);

  function clipBoardOutline(ctx) {
    const c = C * TEX_SCALE;
    ctx.beginPath();
    ctx.moveTo(c, 0);
    ctx.lineTo(CW - c, 0);
    ctx.lineTo(CW, c);
    ctx.lineTo(CW, CH - c);
    ctx.lineTo(CW - c, CH);
    ctx.lineTo(c, CH);
    ctx.lineTo(0, CH - c);
    ctx.lineTo(0, c);
    ctx.closePath();
    ctx.clip();
  }

  function buildBottomCopperTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = CW;
    canvas.height = CH;
    const ctx = canvas.getContext('2d');
    ctx.save();
    clipBoardOutline(ctx);

    // Rich brushed copper clad base
    const grad = ctx.createLinearGradient(0, 0, CW, CH);
    grad.addColorStop(0, '#d88c42');
    grad.addColorStop(0.5, '#c77a34');
    grad.addColorStop(1, '#b86c28');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, CW, CH);

    // Subtle horizontal copper grain
    ctx.strokeStyle = 'rgba(255, 224, 178, 0.06)';
    ctx.lineWidth = 2;
    for (let y = 0; y < CH; y += 8) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(CW, y);
      ctx.stroke();
    }

    // Laser-ablated FR-2 isolation moats (exact 1:1 from xTool F2 Ultra UV SVG!)
    // SVG pre-mirrored coords: (svg_x - margin, svg_y - margin) == (W - kx, ky)
    ctx.save();
    ctx.scale(TEX_SCALE, TEX_SCALE);
    ctx.translate(-M, -M);
    ctx.fillStyle = '#5a3d20';
    for (const d of DATA.isoPaths) {
      const p2d = new Path2D(d);
      ctx.fill(p2d, 'evenodd');
    }
    ctx.restore();

    // Punch out 4 M3 corner mounting holes cleanly
    ctx.globalCompositeOperation = 'destination-out';
    for (const h of DATA.holes) {
      const px = (W - h.x) * TEX_SCALE;
      const py = h.y * TEX_SCALE;
      ctx.beginPath();
      ctx.arc(px, py, (h.d / 2) * TEX_SCALE, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawBadge(ctx, cx, cy, text, bg = 'rgba(11,15,23,0.88)', fg = '#f8fafc', fontSize = 32, border = 'rgba(255,255,255,0.32)') {
    ctx.save();
    ctx.font = `800 ${fontSize}px "Segoe UI", Inter, sans-serif`;
    const m = ctx.measureText(text);
    const padX = fontSize * 0.28;
    const padY = fontSize * 0.16;
    const bw = m.width + padX * 2;
    const bh = fontSize + padY * 2;
    drawRoundedRect(ctx, cx - bw / 2, cy - bh / 2, bw, bh, bh * 0.26);
    ctx.fillStyle = bg;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 1);
    ctx.restore();
  }

  function buildPinoutOverlayTexture(isBottom) {
    const canvas = document.createElement('canvas');
    canvas.width = CW;
    canvas.height = CH;
    const ctx = canvas.getContext('2d');
    ctx.save();
    clipBoardOutline(ctx);

    const mx = (kx) => (isBottom ? W - kx : kx) * TEX_SCALE;
    const my = (ky) => ky * TEX_SCALE;

    // 1. Subtle component outline boxes (especially helpful on solder side so you see what sits behind each group of pads!)
    const outlineSpecs = [
      { ref: 'A2', x: 17.5, y: 28.5, w: 20.4, h: 15.6, color: '#38bdf8', label: 'A2 · TMC2209 M2 (ADR1)' },
      { ref: 'A1', x: 60.5, y: 28.5, w: 20.4, h: 15.6, color: '#38bdf8', label: 'A1 · TMC2209 M1 (ADR0)' },
      { ref: 'U1', x: 38.0, y: 58.2, w: 18.6, h: 20.4, color: '#a78bfa', label: 'U1 · XIAO RP2040' },
      { ref: 'J2', x: 17.5, y: 6.8, w: 10.6, h: 3.8, color: '#e2e8f0', label: 'J2 M2' },
      { ref: 'J1', x: 60.5, y: 6.8, w: 10.6, h: 3.8, color: '#e2e8f0', label: 'J1 M1' },
      { ref: 'J3', x: 39.0, y: 6.8, w: 10.2, h: 7.6, color: '#4ade80', label: 'J3 12V' },
      { ref: 'J4', x: 18.77, y: 41.3, w: 8.2, h: 3.2, color: '#60a5fa', label: 'J4 A2 AUX' },
      { ref: 'J5', x: 61.77, y: 41.3, w: 8.2, h: 3.2, color: '#60a5fa', label: 'J5 A1 AUX' },
      { ref: 'J6', x: 52.5, y: 55.66, w: 3.2, h: 8.2, color: '#c084fc', label: 'J6 I2C' },
    ];

    for (const o of outlineSpecs) {
      const x = mx(o.x) - (o.w * TEX_SCALE) / 2;
      const y = my(o.y) - (o.h * TEX_SCALE) / 2;
      ctx.save();
      ctx.strokeStyle = isBottom ? 'rgba(255,255,255,0.68)' : 'rgba(255,255,255,0.45)';
      ctx.lineWidth = isBottom ? 3.5 : 2.6;
      if (isBottom) ctx.setLineDash([12, 8]);
      drawRoundedRect(ctx, x, y, o.w * TEX_SCALE, o.h * TEX_SCALE, 10);
      ctx.stroke();
      ctx.restore();
    }

    // Component-side / Solder-side jumper bars (color-coded so you immediately know which jumper wire goes in which two holes!)
    const jumperSpecs = [
      { ref: 'JP1', x: 31.0, y: 28.5, p: 12.70, rot: 90, col: '#ef4444', txt: 'JP1 +3V3', topOx: 3.4, topOy: 0 },
      { ref: 'JP2', x: 74.0, y: 28.5, p: 15.24, rot: 90, col: '#ef4444', txt: 'JP2 +3V3', topOx: 0.0, topOy: 10.8 },
      { ref: 'JP6', x: 18.58, y: 54.0, p: 10.16, rot: 90, col: '#f97316', txt: 'JP6 MS1', topOx: -4.2, topOy: 0 },
      { ref: 'JP4', x: 66.85, y: 55.0, p: 12.70, rot: 90, col: '#eab308', txt: 'JP4 STEP', topOx: 4.4, topOy: 0 },
      { ref: 'JP3', x: 23.50, y: 45.4, p: 12.70, rot: 0, col: '#3b82f6', txt: 'JP3 UART', topOx: 0, topOy: 2.3 },
      { ref: 'JP5', x: 44.30, y: 44.5, p: 20.32, rot: 0, col: '#3b82f6', txt: 'JP5 UART', topOx: 0, topOy: 2.3 },
    ];
    for (const j of jumperSpecs) {
      const cx = mx(j.x), cy = my(j.y);
      const half = (j.p * TEX_SCALE) / 2;
      if (isBottom) {
        ctx.save();
        ctx.strokeStyle = j.col;
        ctx.lineWidth = 8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (j.rot === 90) {
          ctx.moveTo(cx, cy - half);
          ctx.lineTo(cx, cy + half);
        } else {
          ctx.moveTo(cx - half, cy);
          ctx.lineTo(cx + half, cy);
        }
        ctx.stroke();
        ctx.restore();
      }
      const lx = isBottom ? cx : mx(j.x + j.topOx);
      const ly = isBottom ? cy : my(j.y + j.topOy);
      drawBadge(ctx, lx, ly, j.txt, 'rgba(15,23,42,0.92)', '#fff', 29, j.col);
    }

    // Resistor & Capacitor badges (explicitly distinguishing R1/R2 10k vs R3 1k & electrolytic +/-!)
    drawBadge(ctx, mx(13.5), my(isBottom ? 62.5 : 59.8), 'R2 · 10kΩ', 'rgba(29,78,216,0.94)', '#fff', 32, '#93c5fd');
    drawBadge(ctx, mx(44.42), my(isBottom ? 40.9 : 38.2), 'R1 · 10kΩ', 'rgba(29,78,216,0.94)', '#fff', 32, '#93c5fd');
    drawBadge(ctx, mx(56.0), my(isBottom ? 48.1 : 50.8), 'R3 · 1kΩ', 'rgba(161,98,7,0.96)', '#fef9c3', 32, '#fde047');

    // Electrolytic polarity markers (+ and -)
    for (const [ref, cxk, cyk] of [['C2', 9.25, 14.5], ['C1', 52.25, 14.5]]) {
      const cx = mx(cxk), cy = my(cyk);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, 4.1 * TEX_SCALE, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      drawBadge(ctx, cx, cy - (isBottom ? 3.8 : 5.4) * TEX_SCALE, `${ref} 100µF`, 'rgba(15,23,42,0.92)', '#e2e8f0', 28, '#64748b');
      // Pad 1 (+) is at kx - 1.75; Pad 2 (-) is at kx + 1.75
      drawBadge(ctx, mx(cxk - 1.75), my(cyk + (isBottom ? 3.2 : 5.1)), '+', 'rgba(220,38,38,0.94)', '#fff', 34, '#fca5a5');
      drawBadge(ctx, mx(cxk + 1.75), my(cyk + (isBottom ? 3.2 : 5.1)), '−', 'rgba(15,23,42,0.94)', '#cbd5e1', 34, '#94a3b8');
    }

    // Ceramic decoupling caps
    drawBadge(ctx, mx(isBottom ? 26.4 : 30.8), my(14.0), 'C4 100n', 'rgba(146,64,14,0.92)', '#fef3c7', 27, '#fbbf24');
    drawBadge(ctx, mx(isBottom ? 69.4 : 73.6), my(14.0), 'C3 100n', 'rgba(146,64,14,0.92)', '#fef3c7', 27, '#fbbf24');
    drawBadge(ctx, mx(isBottom ? 24.0 : 21.6), my(isBottom ? 61.5 : 66.8), 'C5 100n', 'rgba(146,64,14,0.92)', '#fef3c7', 27, '#fbbf24');

    // Module center titles (especially clear on the solder side!)
    if (isBottom) {
      drawBadge(ctx, mx(17.5), my(28.5), 'A2 · M2 (ADR 1)', 'rgba(15,23,42,0.94)', '#38bdf8', 35, '#38bdf8');
      drawBadge(ctx, mx(60.5), my(28.5), 'A1 · M1 (ADR 0)', 'rgba(15,23,42,0.94)', '#38bdf8', 35, '#38bdf8');
      drawBadge(ctx, mx(38.0), my(57.2), 'U1 · XIAO', 'rgba(15,23,42,0.94)', '#c4b5fd', 34, '#a78bfa');
      drawBadge(ctx, mx(38.0), my(66.2), 'USB-C ▼', 'rgba(15,23,42,0.92)', '#cbd5e1', 28, '#64748b');
      drawBadge(ctx, mx(39.0), my(2.6), 'J3 · +12V / GND', 'rgba(20,83,45,0.94)', '#bbf7d0', 30, '#4ade80');
      drawBadge(ctx, mx(17.5), my(2.6), 'J2 · M2 MOTOR', 'rgba(15,23,42,0.92)', '#f8fafc', 30, '#94a3b8');
      drawBadge(ctx, mx(60.5), my(2.6), 'J1 · M1 MOTOR', 'rgba(15,23,42,0.92)', '#f8fafc', 30, '#94a3b8');
      drawBadge(ctx, mx(18.77), my(38.5), 'J4 AUX', 'rgba(30,58,95,0.94)', '#bfdbfe', 27, '#60a5fa');
      drawBadge(ctx, mx(61.77), my(38.5), 'J5 AUX', 'rgba(30,58,95,0.94)', '#bfdbfe', 27, '#60a5fa');
      drawBadge(ctx, mx(52.5), my(62.4), 'J6 I2C', 'rgba(76,29,149,0.94)', '#e9d5ff', 28, '#c084fc');
    } else {
      drawBadge(ctx, mx(39.0), my(2.3), 'J3 12V (+ L / − R)', 'rgba(20,83,45,0.9)', '#bbf7d0', 28, '#4ade80');
      drawBadge(ctx, mx(17.5), my(2.3), 'J2 M2 MOTOR', 'rgba(15,23,42,0.88)', '#f8fafc', 28, '#94a3b8');
      drawBadge(ctx, mx(60.5), my(2.3), 'J1 M1 MOTOR', 'rgba(15,23,42,0.88)', '#f8fafc', 28, '#94a3b8');
      drawBadge(ctx, mx(18.77), my(38.5), 'J4 P4·UART·CLK', 'rgba(30,58,95,0.92)', '#bfdbfe', 24, '#60a5fa');
      drawBadge(ctx, mx(61.77), my(38.5), 'J5 P4·UART·CLK', 'rgba(30,58,95,0.92)', '#bfdbfe', 24, '#60a5fa');
      drawBadge(ctx, mx(52.5), my(62.2), 'J6 I2C', 'rgba(76,29,149,0.92)', '#e9d5ff', 27, '#c084fc');
    }

    // 2. Per-pin callout labels right next to EVERY major module/header pad (super legible when soldering!)
    for (const p of DATA.pads) {
      let ox = 0, oy = 0, fs = 30, rot = 0;
      let bg = 'rgba(15,23,42,0.9)', fg = '#f8fafc';
      let displayLabel = p.pinLabel;

      if (p.ref === 'A1' || p.ref === 'A2') {
        const comp = DATA.components.find(c => c.ref === p.ref);
        const isTopRow = p.y < comp.y;
        oy = isTopRow ? 3.5 : -3.5;
        fs = p.pinLabel.length > 4 ? 26 : 32;
        rot = -Math.PI / 2;
        if (p.pinLabel === 'VM') { bg = 'rgba(185,28,28,0.94)'; }
        else if (p.pinLabel === 'EN') { bg = 'rgba(217,119,6,0.94)'; }
        else if (p.pinLabel === 'PDN' || p.pinLabel === 'P5/UART' || p.pinLabel === 'UART/P5') { bg = 'rgba(37,99,235,0.94)'; }
        else if (p.pinLabel === 'VIO') { bg = 'rgba(220,38,38,0.92)'; }
        else if (p.pinLabel === 'GND') { bg = 'rgba(30,41,59,0.92)'; fg = '#e2e8f0'; }
      } else if (p.ref === 'U1') {
        const comp = DATA.components.find(c => c.ref === 'U1');
        const isLeftInKiCad = p.x < comp.x;
        // Place labels INSIDE the XIAO footprint corridor so they never collide with nearby components!
        const dirInward = isLeftInKiCad ? +3.6 : -3.6;
        ox = dirInward;
        fs = 32;
        if (p.pinLabel === '3V3') { bg = 'rgba(220,38,38,0.94)'; }
        else if (p.pinLabel === 'GND') { bg = 'rgba(30,41,59,0.94)'; fg = '#e2e8f0'; }
        else if (p.pinLabel === 'D6' || p.pinLabel === 'D10') { bg = 'rgba(37,99,235,0.94)'; }
      } else if (p.ref === 'J1' || p.ref === 'J2') {
        oy = 2.9;
        fs = 30;
      } else if (p.ref === 'J3') {
        oy = 3.5;
        fs = 32;
        bg = p.pinLabel === '+12V' ? 'rgba(185,28,28,0.94)' : 'rgba(15,23,42,0.94)';
      } else if (p.ref === 'J4' || p.ref === 'J5') {
        oy = 2.6;
        fs = 26;
        if (p.pinLabel === 'UART/P5') {
          displayLabel = 'P5';
          bg = 'rgba(37,99,235,0.94)';
        }
      } else if (p.ref === 'J6') {
        ox = 3.7;
        fs = 29;
      } else {
        continue;
      }

      if (!isBottom && (p.ref === 'A1' || p.ref === 'A2' || p.ref === 'U1')) {
        // Top side is covered by socketed modules, so keep pin labels on the solder side where they are visible!
        continue;
      }

      const px = mx(p.x + ox);
      const py = my(p.y + oy);
      ctx.save();
      ctx.translate(px, py);
      if (rot) ctx.rotate(rot);
      drawBadge(ctx, 0, 0, displayLabel, bg, fg, fs, 'rgba(255,255,255,0.28)');
      ctx.restore();
    }

    // Punch out M3 corner holes
    ctx.globalCompositeOperation = 'destination-out';
    for (const h of DATA.holes) {
      ctx.beginPath();
      ctx.arc(mx(h.x), my(h.y), (h.d / 2) * TEX_SCALE, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---------------------------------------------------------------------------
  // 3. Copper Face Plane, Pinout Overlay Planes, 3D Traces, Pads & Solder Cones
  // ---------------------------------------------------------------------------
  const matBottomCopper = new THREE.MeshStandardMaterial({
    map: buildBottomCopperTexture(),
    roughness: 0.38,
    metalness: 0.72,
    transparent: true,
    opacity: 1.0,
    alphaTest: 0.05,
  });

  const bottomCopperPlane = new THREE.Mesh(new THREE.PlaneGeometry(W, H), matBottomCopper);
  bottomCopperPlane.position.z = -T / 2 - 0.015;
  bottomCopperPlane.rotation.y = Math.PI;
  bottomCopperPlane.receiveShadow = true;
  boardGroup.add(bottomCopperPlane);

  const bottomLabelsPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshBasicMaterial({
      map: buildPinoutOverlayTexture(true),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  bottomLabelsPlane.position.z = -T / 2 - 0.045;
  bottomLabelsPlane.rotation.y = Math.PI;
  boardGroup.add(bottomLabelsPlane);

  const topLabelsPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshBasicMaterial({
      map: buildPinoutOverlayTexture(false),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  topLabelsPlane.position.z = T / 2 + 0.03;
  boardGroup.add(topLabelsPlane);

  // Interactive arrays for raycasting & net highlighting
  const pickables = [];
  const compPickables = [];
  const padPickables = [];
  const padEntries = [];
  const traceEntries = [];
  const compMeshesByRef = new Map();

  function registerPickable(mesh, info) {
    mesh.userData = info;
    pickables.push(mesh);
    if (info.type === 'component') compPickables.push(mesh);
    else if (info.type === 'pad') padPickables.push(mesh);
  }

  // Build invisible-by-default highlightable trace overlays on B.Cu
  function buildBottomTraces() {
    for (const s of DATA.segments) {
      const [x0, y0] = toLocal(s.x0, s.y0);
      const [x1, y1] = toLocal(s.x1, s.y1);
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.05) continue;
      const ang = Math.atan2(y1 - y0, x1 - x0);
      const geo = new THREE.BoxGeometry(len + s.w * 0.45, s.w, 0.04);
      const mesh = new THREE.Mesh(geo, matHighlightTrace);
      mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, -T / 2 - 0.028);
      mesh.rotation.z = ang;
      mesh.visible = false; // shown brightly when net is highlighted!
      boardGroup.add(mesh);
      traceEntries.push({ mesh, net: s.net });
    }
  }

  // Build 93 THT pads + conical silver solder fillets on B.Cu
  function buildPadsAndSolder() {
    const compMap = new Map(DATA.components.map(c => [c.ref, c]));
    const filletGeo = new THREE.CylinderGeometry(0.32, 0.92, 1.05, 16);
    filletGeo.rotateX(Math.PI / 2);

    for (const p of DATA.pads) {
      const [lx, ly] = toLocal(p.x, p.y);
      const comp = compMap.get(p.ref);

      // Raised metallic pad ring
      let padGeo;
      if (p.shape === 'circle') {
        padGeo = new THREE.CylinderGeometry(p.sx / 2, p.sx / 2, 0.06, 20);
        padGeo.rotateX(Math.PI / 2);
      } else {
        // Capsule-like rounded pad using BoxGeometry (with proper rotation)
        padGeo = new THREE.BoxGeometry(p.sx, p.sy, 0.06);
      }
      const padMesh = new THREE.Mesh(padGeo, matCopperPad);
      padMesh.position.set(lx, ly, -T / 2 - 0.03);
      if (p.shape !== 'circle' && p.angle) {
        padMesh.rotation.z = (p.angle * Math.PI) / 180;
      }
      boardGroup.add(padMesh);

      // Shiny conical silver solder fillet
      const scaleR = Math.min(p.sx, p.sy) * 0.44 / 0.92;
      const solderMesh = new THREE.Mesh(filletGeo, matSolder);
      solderMesh.scale.set(scaleR, scaleR, 1);
      solderMesh.position.set(lx, ly, -T / 2 - 0.54);
      solderMesh.castShadow = true;
      boardGroup.add(solderMesh);

      const info = {
        type: 'pad',
        ref: p.ref,
        padNum: p.padNum,
        pinLabel: p.pinLabel,
        net: p.net,
        title: comp ? comp.title : p.ref,
        note: comp ? comp.note : '',
      };
      registerPickable(padMesh, info);
      registerPickable(solderMesh, info);
      padEntries.push({ padMesh, solderMesh, info });
    }
  }

  // ---------------------------------------------------------------------------
  // 4. 3D Populated Top-Side Components (matching cdpr_xiao_tmc2209_2ch_1s_3d.py)
  // ---------------------------------------------------------------------------
  function addBox(group, w, h, d, x, y, z, color, rough = 0.45, metal = 0.1) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  function addCyl(group, r, h, x, y, z, color, axis = 'z', rough = 0.35, metal = 0.5) {
    const geo = new THREE.CylinderGeometry(r, r, h, 24);
    if (axis === 'z') geo.rotateX(Math.PI / 2);
    else if (axis === 'x') geo.rotateZ(Math.PI / 2);
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }

  function makeTopLabelSprite(text, wMM, hMM, bg, fg, border) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = Math.max(96, Math.round(512 * (hMM / wMM)));
    const ctx = c.getContext('2d');
    drawRoundedRect(ctx, 8, 8, c.width - 16, c.height - 16, 22);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.font = `700 ${Math.round(c.height * 0.46)}px "Segoe UI", Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, c.width / 2, c.height / 2 + 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(wMM, hMM),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true })
    );
    return mesh;
  }

  const modulePinoutPlanes = [];

  function makeModulePinoutOverlay(comp, planeW, planeH, drawFn) {
    const scale = 36; // high-DPI canvas px/mm
    const c = document.createElement('canvas');
    c.width = Math.round(planeW * scale);
    c.height = Math.round(planeH * scale);
    const ctx = c.getContext('2d');
    const compPads = DATA.pads.filter(p => p.ref === comp.ref);
    drawFn(ctx, compPads, scale, planeW, planeH);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(planeW, planeH),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
    );
    mesh.position.set(0, 0, 10.24);
    modulePinoutPlanes.push(mesh);
    return mesh;
  }

  function pinBadgeColors(lbl) {
    if (lbl === 'VM') return ['rgba(185,28,28,0.94)', '#fff', '#fca5a5'];
    if (lbl === 'VIO' || lbl === '3V3') return ['rgba(220,38,38,0.92)', '#fff', '#fca5a5'];
    if (lbl === 'EN') return ['rgba(217,119,6,0.94)', '#fff', '#fde68a'];
    if (lbl === 'PDN' || lbl === 'P5/UART' || lbl === 'UART/P5' || lbl === 'D6' || lbl === 'D10') return ['rgba(37,99,235,0.94)', '#fff', '#93c5fd'];
    if (lbl === 'GND') return ['rgba(30,41,59,0.94)', '#cbd5e1', '#64748b'];
    if (lbl === '5V') return ['rgba(146,64,14,0.92)', '#fde68a', '#fbbf24'];
    return ['rgba(15,23,42,0.92)', '#f8fafc', 'rgba(255,255,255,0.3)'];
  }

  function buildTMC2209(comp) {
    const g = new THREE.Group();
    for (const sy of [-6.35, 6.35]) {
      addBox(g, 20.32, 2.54, 8.5, 0, sy, 4.25, 0x1f2328, 0.55, 0.05);
      for (let i = 0; i < 8; i++) {
        const px = -8.89 + i * 2.54;
        const pin = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.64, 3.6), matGoldPin);
        pin.position.set(px, sy, -0.5);
        g.add(pin);
        const topPin = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.55, 12).rotateX(Math.PI / 2), matGoldPin);
        topPin.position.set(px, sy, 10.35);
        g.add(topPin);
      }
    }
    // StepStick PCB
    addBox(g, 20.4, 15.2, 1.6, 0, 0, 9.3, 0x14171e, 0.45, 0.1);
    // White EN dot (bottom-left) & Red VM dot (top-left)
    addCyl(g, 0.58, 0.16, -8.89, -4.3, 10.18, 0xf8fafc, 'z', 0.4, 0.0);
    addCyl(g, 0.58, 0.16, -8.89, 4.3, 10.18, 0xef4444, 'z', 0.4, 0.0);
    // Components facing DOWNWARD toward FR-2 board
    addBox(g, 5.0, 5.0, 0.9, 0, 0, 8.05, 0x1b1f26, 0.4, 0.15);
    addBox(g, 2.2, 1.4, 0.7, 4.0, 2.4, 8.15, 0x2c3138, 0.5, 0.2);
    addBox(g, 2.2, 1.4, 0.7, 4.0, -2.4, 8.15, 0x2c3138, 0.5, 0.2);
    // Orange-gold thermal pad & Vref trimpot UPWARD
    addBox(g, 8.8, 8.8, 0.18, 0, 0, 10.18, 0xe09f3e, 0.28, 0.85);
    addBox(g, 3.2, 3.2, 1.7, -5.8, 3.2, 10.95, 0xcfd6de, 0.32, 0.75);
    addCyl(g, 1.0, 0.26, -5.8, 3.2, 11.88, 0x9aa4b0, 'z', 0.25, 0.88);
    // Top label on gold thermal pad
    const lbl = makeTopLabelSprite(comp.ref === 'A2' ? 'A2 · ADR 1' : 'A1 · ADR 0', 9.2, 2.6, 'rgba(15,23,42,0.85)', '#fde68a', '#f59e0b');
    lbl.position.set(0, -1.6, 10.35);
    g.add(lbl);
    // Component-side 16-pin pinout overlay along top & bottom pin rows
    const pinOverlay = makeModulePinoutOverlay(comp, 24.4, 26.8, (ctx, compPads, scale, pw, ph) => {
      const cx0 = (pw / 2) * scale;
      const cy0 = (ph / 2) * scale;
      for (const p of compPads) {
        const dx = p.x - comp.x; // +X right
        const dy = p.y - comp.y; // KiCad +Y down
        const isTop = dy < 0;
        const px = cx0 + dx * scale;
        const pinY = cy0 + dy * scale;
        const lblY = cy0 + (isTop ? -9.7 : 9.7) * scale;
        const [bg, fg, border] = pinBadgeColors(p.pinLabel);
        const fs = p.pinLabel.length > 4 ? 36 : 44;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(px, pinY + (isTop ? -0.9 : 0.9) * scale);
        ctx.lineTo(px, lblY + (isTop ? 1.7 : -1.7) * scale);
        ctx.stroke();
        ctx.translate(px, lblY);
        ctx.rotate(-Math.PI / 2);
        drawBadge(ctx, 0, 0, p.pinLabel, bg, fg, fs, border);
        ctx.restore();
      }
    });
    g.add(pinOverlay);
    return g;
  }

  function buildXiao(comp) {
    const g = new THREE.Group();
    for (const sx of [-7.62, 7.62]) {
      addBox(g, 2.54, 17.78, 8.5, sx, 0, 4.25, 0x1f2328, 0.55, 0.05);
      for (let i = 0; i < 7; i++) {
        const py = -7.62 + i * 2.54;
        const pin = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.64, 3.6), matGoldPin);
        pin.position.set(sx, py, -0.5);
        g.add(pin);
        const topPad = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.45, 12).rotateX(Math.PI / 2), matGoldPin);
        topPad.position.set(sx, py, 10.22);
        g.add(topPad);
      }
    }
    addBox(g, 17.8, 21.0, 1.6, 0, 0, 9.3, 0x1a1d22, 0.45, 0.1);
    // USB-C metal shell at bottom edge (-Y)
    addBox(g, 9.0, 7.2, 3.2, 0, -8.5, 11.7, 0xc8cfd6, 0.24, 0.9);
    addBox(g, 7.2, 7.2, 1.3, 0, 2.5, 10.75, 0x20242a, 0.4, 0.15);
    for (const bx of [-4.2, 4.2]) {
      addBox(g, 2.4, 3.2, 1.1, bx, -2.5, 10.65, 0xd6dde4, 0.35, 0.7);
    }
    const lbl = makeTopLabelSprite('U1 · XIAO RP2040', 13.6, 2.8, 'rgba(15,23,42,0.86)', '#e9d5ff', '#a78bfa');
    lbl.position.set(0, 7.6, 10.22);
    g.add(lbl);
    // Component-side 14-pin pinout overlay along left & right edges of XIAO
    const pinOverlay = makeModulePinoutOverlay(comp, 31.6, 23.0, (ctx, compPads, scale, pw, ph) => {
      const cx0 = (pw / 2) * scale;
      const cy0 = (ph / 2) * scale;
      for (const p of compPads) {
        const dx = p.x - comp.x; // -7.62 left, +7.62 right
        const dy = p.y - comp.y; // KiCad +Y down
        const isLeft = dx < 0;
        const pinX = cx0 + dx * scale;
        const py = cy0 + dy * scale;
        const lblX = cx0 + (isLeft ? -11.7 : 11.7) * scale;
        const [bg, fg, border] = pinBadgeColors(p.pinLabel);
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(pinX + (isLeft ? -0.9 : 0.9) * scale, py);
        ctx.lineTo(lblX + (isLeft ? 2.1 : -2.1) * scale, py);
        ctx.stroke();
        drawBadge(ctx, lblX, py, p.pinLabel, bg, fg, 44, border);
        ctx.restore();
      }
    });
    g.add(pinOverlay);
    return g;
  }

  function buildHeader(n, bodyColor) {
    const g = new THREE.Group();
    addBox(g, n * 2.54, 2.54, 2.5, 0, 0, 1.25, bodyColor, 0.55, 0.05);
    const x0 = -((n - 1) * 2.54) / 2;
    for (let i = 0; i < n; i++) {
      const pin = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.64, 11.2), matGoldPin);
      pin.position.set(x0 + i * 2.54, 0, 3.6);
      pin.castShadow = true;
      g.add(pin);
    }
    return g;
  }

  function buildTerminal() {
    const g = new THREE.Group();
    addBox(g, 10.0, 7.6, 10.4, 0, 0, 5.2, 0x2b8a3e, 0.48, 0.08);
    for (const px of [-2.5, 2.5]) {
      addCyl(g, 1.4, 0.4, px, 0, 10.55, 0xcfd6de, 'z', 0.25, 0.88);
      addCyl(g, 0.55, 3.4, px, 0, -0.8, 0xc8cfd6, 'z', 0.28, 0.85);
      addBox(g, 2.8, 0.25, 3.2, px, 3.82, 4.5, 0x111827, 0.7, 0.05);
    }
    const lbl = makeTopLabelSprite('+12V   GND', 9.0, 2.4, 'rgba(15,23,42,0.82)', '#bbf7d0', '#4ade80');
    lbl.position.set(0, -2.1, 10.52);
    g.add(lbl);
    return g;
  }

  function buildElectrolytic() {
    const g = new THREE.Group();
    addCyl(g, 4.0, 11.5, 0, 0, 5.9, 0x1c2a44, 'z', 0.38, 0.25);
    addCyl(g, 3.6, 0.16, 0, 0, 11.72, 0xcfd6de, 'z', 0.22, 0.9);
    // Silver negative stripe on +X side (GND)
    addBox(g, 1.15, 2.0, 11.0, 3.55, 0, 5.9, 0xcbd5e1, 0.3, 0.65);
    for (const px of [-1.75, 1.75]) {
      addCyl(g, 0.35, 3.4, px, 0, -0.6, 0xcfd6de, 'z', 0.25, 0.88);
    }
    return g;
  }

  function buildCeramic() {
    const g = new THREE.Group();
    addBox(g, 4.8, 2.2, 4.5, 0, 0, 3.2, 0xd99b26, 0.42, 0.1);
    for (const px of [-2.54, 2.54]) {
      addCyl(g, 0.28, 4.4, px, 0, 0.3, 0xcfd6de, 'z', 0.25, 0.88);
    }
    return g;
  }

  function buildResistor(comp) {
    const g = new THREE.Group();
    const pitch = comp.pitch || 10.16;
    const bodyLen = Math.min(6.2, pitch - 2.2);
    addCyl(g, 1.2, bodyLen, 0, 0, 1.7, comp.bodyColor, 'x', 0.4, 0.1);
    addCyl(g, 0.35, pitch, 0, 0, 1.7, 0xcfd6de, 'x', 0.25, 0.88);
    (comp.bands || []).forEach((bcol, idx) => {
      addCyl(g, 1.24, 0.55, -1.6 + idx * 1.3, 0, 1.7, bcol, 'x', 0.45, 0.05);
    });
    for (const px of [-pitch / 2, pitch / 2]) {
      addCyl(g, 0.35, 3.6, px, 0, -0.1, 0xcfd6de, 'z', 0.25, 0.88);
    }
    return g;
  }

  function buildJumper(comp) {
    const g = new THREE.Group();
    const pitch = comp.pitch || 12.7;
    const h = comp.height || 2.4;
    const insLen = Math.max(2.0, pitch - 2.0);
    addCyl(g, 0.62, insLen, 0, 0, h, comp.wireColor, 'x', 0.45, 0.08);
    addCyl(g, 0.36, pitch, 0, 0, h, 0xcfd6de, 'x', 0.25, 0.88);
    for (const px of [-pitch / 2, pitch / 2]) {
      addCyl(g, 0.36, h + 2.2, px, 0, h / 2 - 0.9, 0xcfd6de, 'z', 0.25, 0.88);
    }
    return g;
  }

  function buildAllComponents() {
    for (const comp of DATA.components) {
      let g = null;
      let rotDeg = comp.rot || 0;
      if (comp.kind === 'tmc2209') { g = buildTMC2209(comp); rotDeg = 0; }
      else if (comp.kind === 'xiao') { g = buildXiao(comp); rotDeg = 0; }
      else if (comp.kind === 'header4') { g = buildHeader(4, comp.color); }
      else if (comp.kind === 'header3') { g = buildHeader(3, comp.color); }
      else if (comp.kind === 'terminal2') { g = buildTerminal(); }
      else if (comp.kind === 'elec') { g = buildElectrolytic(); }
      else if (comp.kind === 'ceramic') { g = buildCeramic(); }
      else if (comp.kind === 'resistor') { g = buildResistor(comp); }
      else if (comp.kind === 'jumper') { g = buildJumper(comp); }
      if (!g) continue;

      const [lx, ly] = toLocal(comp.x, comp.y);
      g.position.set(lx, ly, T / 2);
      g.rotation.z = (rotDeg * Math.PI) / 180;
      boardGroup.add(g);

      const compMeshes = [];
      g.traverse((obj) => {
        if (obj.isMesh && !modulePinoutPlanes.includes(obj)) {
          registerPickable(obj, {
            type: 'component',
            ref: comp.ref,
            title: comp.title,
            note: comp.note,
            net: '',
          });
          compMeshes.push(obj);
        }
      });
      compMeshesByRef.set(comp.ref, compMeshes);
    }
  }

  buildSubstrate();
  buildBottomTraces();
  buildPadsAndSolder();
  buildAllComponents();

  // ---------------------------------------------------------------------------
  // 5. Smooth 180° Board Flip (Left/Right Arrow Keys + Pill Buttons)
  // ---------------------------------------------------------------------------
  let targetFlipY = 0;
  let currentFlipY = 0;
  let flipStepCount = 0; // even = Component Side, odd = Solder Side
  let isXray = false;
  let showLabels = true;
  let isCameraResetting = false;
  const desiredCamPos = new THREE.Vector3();

  function updateSideBadge() {
    const onSolderSide = Math.abs(flipStepCount) % 2 === 1;
    sideLabelEl.textContent = onSolderSide ? 'Solder Side (B.Cu)' : 'Component Side';
    sideDotEl.classList.toggle('solder', onSolderSide);
  }

  function flipBoard(direction) {
    // direction: +1 (Right Arrow -> flip right) or -1 (Left Arrow -> flip left)
    flipStepCount += direction;
    targetFlipY = flipStepCount * Math.PI;
    // Gently square the camera front-on while keeping current zoom distance
    const dist = camera.position.distanceTo(controls.target);
    desiredCamPos.set(0, onSolderSideNext() ? 0 : -14, Math.max(55, Math.min(180, dist)));
    isCameraResetting = true;
    updateSideBadge();
  }

  function onSolderSideNext() {
    return Math.abs(flipStepCount) % 2 === 1;
  }

  function setXray(enabled) {
    isXray = enabled;
    btnXray.classList.toggle('active', isXray);
    matFR2.transparent = isXray;
    matFR2.opacity = isXray ? 0.24 : 1.0;
    matFR2.depthWrite = !isXray;
    matFR2.needsUpdate = true;
    matBottomCopper.opacity = isXray ? 0.55 : 1.0;
    matBottomCopper.needsUpdate = true;
  }

  function setLabels(enabled) {
    showLabels = enabled;
    btnLabels.classList.toggle('active', showLabels);
    bottomLabelsPlane.visible = showLabels;
    topLabelsPlane.visible = showLabels;
    for (const mp of modulePinoutPlanes) {
      mp.visible = showLabels;
    }
  }

  function resetView() {
    flipStepCount = 0;
    targetFlipY = 0;
    desiredCamPos.set(0, -18, 128);
    isCameraResetting = true;
    controls.target.set(0, 0, 0);
    setXray(false);
    setLabels(true);
    clearSelection();
    updateSideBadge();
  }

  btnFlipLeft.addEventListener('click', () => flipBoard(-1));
  btnFlipRight.addEventListener('click', () => flipBoard(+1));
  btnFlipToggle.addEventListener('click', () => flipBoard(+1));
  btnXray.addEventListener('click', () => setXray(!isXray));
  btnLabels.addEventListener('click', () => setLabels(!showLabels));
  btnReset.addEventListener('click', resetView);

  controls.addEventListener('start', () => {
    isCameraResetting = false;
  });

  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      flipBoard(+1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      flipBoard(-1);
    } else if (e.key === ' ' || e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      flipBoard(+1);
    } else if (e.key === 'x' || e.key === 'X') {
      setXray(!isXray);
    } else if (e.key === 'l' || e.key === 'L') {
      setLabels(!showLabels);
    } else if (e.key === 'r' || e.key === 'R') {
      resetView();
    } else if (e.key === 'Escape') {
      clearSelection();
    }
  });

  // ---------------------------------------------------------------------------
  // 6. Interactive Hover & Click Highlighting + Component-Side Right Pop-Up
  // ---------------------------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const _topNormal = new THREE.Vector3();
  const _toCam = new THREE.Vector3();
  let lockedInfo = null;
  let activeInfo = null;
  let hoveredCompRef = null;
  let pointerDownPos = { x: 0, y: 0 };

  function isComponentSideFacing() {
    _topNormal.set(0, 0, 1).applyQuaternion(boardGroup.quaternion);
    _toCam.copy(camera.position).sub(controls.target).normalize();
    return _topNormal.dot(_toCam) > 0.15;
  }

  function setComponentGlow(ref) {
    if (hoveredCompRef === ref) return;
    if (hoveredCompRef) {
      const prevMeshes = compMeshesByRef.get(hoveredCompRef) || [];
      for (const m of prevMeshes) {
        if (m.material && m.material.emissive && m.material !== matGoldPin && m.material !== matSilverLead) {
          m.material.emissive.setHex(0x000000);
          m.material.emissiveIntensity = 0;
        }
      }
    }
    hoveredCompRef = ref;
    if (ref) {
      const nextMeshes = compMeshesByRef.get(ref) || [];
      for (const m of nextMeshes) {
        if (m.material && m.material.emissive && m.material !== matGoldPin && m.material !== matSilverLead) {
          m.material.emissive.setHex(0xf59e0b);
          m.material.emissiveIntensity = 0.28;
        }
      }
    }
  }

  function showComponentPopup(ref) {
    if (!ref || !isComponentSideFacing()) {
      hideComponentPopup();
      return;
    }
    const comp = compByRef.get(ref);
    if (!comp) {
      hideComponentPopup();
      return;
    }
    popupRefEl.textContent = comp.badge || comp.ref;
    popupCategoryEl.textContent = comp.category || '';
    popupTitleEl.textContent = comp.title || comp.ref;
    popupPurposeEl.textContent = comp.purpose || comp.note || '';
    if (comp.ifOmitted) {
      popupOmitEl.textContent = comp.ifOmitted;
      popupOmitBoxEl.hidden = false;
    } else {
      popupOmitBoxEl.hidden = true;
    }
    compPopupEl.hidden = false;
    requestAnimationFrame(() => compPopupEl.classList.add('visible'));
    setComponentGlow(ref);
  }

  function hideComponentPopup() {
    compPopupEl.classList.remove('visible');
    setComponentGlow(null);
  }

  function applyHighlight(info) {
    activeInfo = info;
    const compFacing = isComponentSideFacing();
    const net = info && info.net ? info.net : '';
    const ref = info && info.ref ? info.ref : '';

    for (const pe of padEntries) {
      const match = info && ((net && pe.info.net === net) || (!net && ref && pe.info.ref === ref));
      pe.padMesh.material = match ? matHighlightPad : matCopperPad;
      pe.solderMesh.material = match ? matHighlightPad : matSolder;
    }
    for (const te of traceEntries) {
      te.mesh.visible = Boolean(net && te.net === net);
    }

    if (compFacing && info && info.ref) {
      showComponentPopup(info.ref);
    } else {
      hideComponentPopup();
    }

    if (!info) {
      inspectEl.classList.remove('highlight');
      inspectEl.innerHTML = compFacing
        ? 'Hover any component for details · Press <kbd>←</kbd> <kbd>→</kbd> to flip board'
        : 'Hover any solder pad to trace its net · Press <kbd>←</kbd> <kbd>→</kbd> to flip board';
      return;
    }

    inspectEl.classList.add('highlight');
    const pinStr = info.type === 'pad' ? ` · Pin ${info.padNum} (${info.pinLabel})` : '';
    const netStr = info.net ? ` <span class="net-tag">${info.net}</span>` : '';
    const lockStr = lockedInfo ? ' [Pinned — Esc to clear]' : '';
    const noteStr = info.note ? ` — ${info.note}` : '';
    inspectEl.innerHTML = `<strong>${info.ref}</strong> ${info.title}${pinStr}${netStr}${noteStr}${lockStr}`;
  }

  function clearSelection() {
    lockedInfo = null;
    applyHighlight(null);
  }

  function pickAtEvent(e) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const targets = isComponentSideFacing() ? compPickables : padPickables;
    const hits = raycaster.intersectObjects(targets, false);
    return hits.length > 0 ? hits[0].object.userData : null;
  }

  renderer.domElement.addEventListener('pointerdown', (e) => {
    pointerDownPos = { x: e.clientX, y: e.clientY };
  });

  renderer.domElement.addEventListener('pointermove', (e) => {
    if (lockedInfo) return;
    const info = pickAtEvent(e);
    if (info !== activeInfo) {
      applyHighlight(info);
    }
  });

  renderer.domElement.addEventListener('pointerleave', () => {
    if (!lockedInfo) applyHighlight(null);
  });

  renderer.domElement.addEventListener('pointerup', (e) => {
    const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    if (moved > 5) return;
    const info = pickAtEvent(e);
    if (info) {
      if (lockedInfo && lockedInfo.ref === info.ref && lockedInfo.padNum === info.padNum) {
        clearSelection();
      } else {
        lockedInfo = info;
        applyHighlight(info);
      }
    } else if (lockedInfo) {
      clearSelection();
    }
  });

  // Expose tiny test hook for automated visual verification
  window.__PCB_VIEWER__ = {
    flipBoard,
    setXray,
    setLabels,
    resetView,
    snapFlipImmediate(dir) {
      flipStepCount += dir;
      targetFlipY = flipStepCount * Math.PI;
      currentFlipY = targetFlipY;
      boardGroup.rotation.y = currentFlipY;
      camera.position.set(0, 0, 120);
      controls.target.set(0, 0, 0);
      controls.update();
      updateSideBadge();
      renderer.render(scene, camera);
    },
  };

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Render Loop
  let lastCompFacing = true;
  function animate() {
    requestAnimationFrame(animate);
    const diff = targetFlipY - currentFlipY;
    if (Math.abs(diff) > 0.0008) {
      currentFlipY += diff * 0.14;
      boardGroup.rotation.y = currentFlipY;
    } else if (currentFlipY !== targetFlipY) {
      currentFlipY = targetFlipY;
      boardGroup.rotation.y = currentFlipY;
    }

    if (isCameraResetting) {
      camera.position.lerp(desiredCamPos, 0.12);
      if (camera.position.distanceTo(desiredCamPos) < 0.25) {
        camera.position.copy(desiredCamPos);
        isCameraResetting = false;
      }
    }

    controls.update();

    // Enforce Component-Side-only pop-up whenever board flips or orbits to Copper Side
    const facingNow = isComponentSideFacing();
    if (facingNow !== lastCompFacing) {
      lastCompFacing = facingNow;
      if (!facingNow) {
        hideComponentPopup();
        if (lockedInfo && lockedInfo.type === 'component') {
          lockedInfo = null;
          applyHighlight(null);
        }
      } else if (!activeInfo) {
        applyHighlight(null);
      }
    }

    renderer.render(scene, camera);
  }

  // Support optional URL query or hash params (?side=bottom / #side=bottom&xray=1&inspect=R1)
  const rawParams = window.location.search.slice(1) || window.location.hash.slice(1);
  const params = new URLSearchParams(rawParams);
  if (params.get('side') === 'bottom' || params.get('side') === 'solder') {
    flipStepCount = 1;
    targetFlipY = Math.PI;
    currentFlipY = Math.PI;
    boardGroup.rotation.y = Math.PI;
    camera.position.set(0, 0, 122);
    controls.update();
  }
  if (params.get('xray') === '1') {
    setXray(true);
  }
  if (params.get('labels') === '0') {
    setLabels(false);
  }
  const inspectRef = params.get('inspect');
  if (inspectRef && compByRef.has(inspectRef)) {
    const c = compByRef.get(inspectRef);
    applyHighlight({ type: 'component', ref: c.ref, title: c.title, note: c.note, net: '' });
  }

  updateSideBadge();
  animate();
})();
