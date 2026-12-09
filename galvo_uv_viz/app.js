(() => {
  'use strict';

  // =========================================================================
  // 1. DOM REFERENCES & HIGH-DPI CANVAS SETUP
  // =========================================================================
  const sceneCanvas = document.getElementById('sceneCanvas');
  const sctx = sceneCanvas.getContext('2d');
  const microCanvas = document.getElementById('microCanvas');
  const mctx = microCanvas.getContext('2d');

  const gestureHint = document.getElementById('gestureHint');
  const inspectorEl = document.getElementById('inspector');
  const inspectorTag = document.getElementById('inspectorTag');
  const inspectorLock = document.getElementById('inspectorLock');
  const inspectorTitle = document.getElementById('inspectorTitle');
  const inspectorDesc = document.getElementById('inspectorDesc');
  const telemetryGrid = document.getElementById('telemetryGrid');
  const opticsAlert = document.getElementById('opticsAlert');
  const partTooltip = document.getElementById('partTooltip');

  const scrubTrack = document.getElementById('scrubTrack');
  const scrubFill = document.getElementById('scrubFill');
  const scrubThumb = document.getElementById('scrubThumb');
  const scrubPhaseLabel = document.getElementById('scrubPhaseLabel');
  const scrubModeHint = document.getElementById('scrubModeHint');
  const scrubSegs = Array.from(document.querySelectorAll('.scrub-segments .seg'));

  let W = 0, H = 0, DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    sceneCanvas.width = Math.round(W * DPR);
    sceneCanvas.height = Math.round(H * DPR);
    sctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    const mw = 360, mh = 196;
    microCanvas.width = Math.round(mw * DPR);
    microCanvas.height = Math.round(mh * DPR);
    mctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // =========================================================================
  // 2. PHYSICAL CONSTANTS & REALISTIC FR-2 PCB LAYOUT (Aalto FabLab F2 UV)
  // =========================================================================
  const FOCAL_LENGTH_MM = 254;      // Effective F-theta focal length (mm) for 200x200 field
  const BOARD_W = 90;               // mm (< 95x70 target on 100x75 FR-2 blank)
  const BOARD_D = 64;               // mm
  const BOARD_THICK = 1.6;          // 1.5 mm FR-2 + 0.035 mm Cu
  const RAYLEIGH_MM = 1.65;         // Focused 355 nm UV Rayleigh range (mm)
  const SPOT_MIN_UM = 20;           // 0.02 x 0.02 mm diffraction-limited spot

  // Board features in local board coordinates (u in [-45, 45], v in [-32, 32])
  // Modeled on a real FabLab single-sided FR-2 stepper/sensor breakout PCB
  const PCB_PADS = [
    // Left 2x4 IC/Driver Header (elongated 3.20 x 1.95 mm ovals, 2.54 mm pitch scaled slightly for visual clarity)
    { u: -28, v: -15, w: 5.2, h: 3.1, drill: 1.3, net: 'EN' },
    { u: -28, v: -8,  w: 5.2, h: 3.1, drill: 1.3, net: 'STEP' },
    { u: -28, v: -1,  w: 5.2, h: 3.1, drill: 1.3, net: 'DIR' },
    { u: -28, v: 6,   w: 5.2, h: 3.1, drill: 1.3, net: 'PDN' },
    { u: -11, v: -15, w: 5.2, h: 3.1, drill: 1.3, net: 'VM' },
    { u: -11, v: -8,  w: 5.2, h: 3.1, drill: 1.3, net: 'GND' },
    { u: -11, v: -1,  w: 5.2, h: 3.1, drill: 1.3, net: '2B' },
    { u: -11, v: 6,   w: 5.2, h: 3.1, drill: 1.3, net: '2A' },
    // Right 4-pin power/motor screw terminal (large 4.8 mm pads)
    { u: 28,  v: -15, w: 5.6, h: 5.6, drill: 1.7, net: 'VM' },
    { u: 28,  v: -5,  w: 5.6, h: 5.6, drill: 1.7, net: 'GND' },
    { u: 28,  v: 5,   w: 5.6, h: 5.6, drill: 1.7, net: '2B' },
    { u: 28,  v: 15,  w: 5.6, h: 5.6, drill: 1.7, net: '2A' },
    // Decoupling capacitor pads (bottom center)
    { u: 4,   v: 16,  w: 4.4, h: 4.4, drill: 1.2, net: 'VM' },
    { u: 13,  v: 16,  w: 4.4, h: 4.4, drill: 1.2, net: 'GND' }
  ];

  // Wide FR-2 hand-solderable copper traces (u,v polylines)
  const PCB_TRACES = [
    { pts: [[-11, -15], [28, -15]], width: 2.6, net: 'VM' },
    { pts: [[4, -15], [4, 16]], width: 2.2, net: 'VM' },
    { pts: [[-11, -8], [13, -8], [13, 16]], width: 2.4, net: 'GND' },
    { pts: [[13, -5], [28, -5]], width: 2.4, net: 'GND' },
    { pts: [[-11, -1], [6, -1], [10, 5], [28, 5]], width: 2.2, net: '2B' },
    { pts: [[-11, 6], [2, 6], [6, 11], [20, 11], [28, 15]], width: 2.2, net: '2A' },
    { pts: [[-28, -15], [-36, -15], [-36, 18], [-22, 18]], width: 1.7, net: 'EN' },
    { pts: [[-28, -8], [-33, -8], [-33, 14], [-22, 14]], width: 1.7, net: 'STEP' },
    { pts: [[-28, -1], [-20, -1], [-20, 16], [-12, 16]], width: 1.7, net: 'DIR' },
    { pts: [[-28, 6], [-24, 6], [-24, 21], [-12, 21]], width: 1.7, net: 'PDN' }
  ];

  // Build realistic isolation moat polylines (FR2 Traces #FE0002) around each trace + pad
  function buildEtchSegments() {
    const segs = [];
    // Helper to add a rounded-rect or offset moat loop
    function addRectLoop(u, v, rw, rh) {
      const hw = rw * 0.5, hh = rh * 0.5;
      const pts = [
        [u - hw, v - hh], [u + hw, v - hh],
        [u + hw, v + hh], [u - hw, v + hh], [u - hw, v - hh]
      ];
      for (let i = 0; i < pts.length - 1; i++) {
        segs.push({ a: pts[i], b: pts[i + 1], width: 1.15 });
      }
    }
    // Offset isolation borders along traces
    for (const tr of PCB_TRACES) {
      const off = tr.width * 0.5 + 0.95;
      for (let i = 0; i < tr.pts.length - 1; i++) {
        const [x0, y0] = tr.pts[i];
        const [x1, y1] = tr.pts[i + 1];
        const dx = x1 - x0, dy = y1 - y0;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len * off, ny = dx / len * off;
        segs.push({ a: [x0 + nx, y0 + ny], b: [x1 + nx, y1 + ny], width: 1.15 });
        segs.push({ a: [x0 - nx, y0 - ny], b: [x1 - nx, y1 - ny], width: 1.15 });
      }
    }
    // Isolation rings around every pad
    for (const p of PCB_PADS) {
      addRectLoop(p.u, p.v, p.w + 2.0, p.h + 2.0);
    }
    // Compute cumulative length for smooth timeline scrubbing
    let total = 0;
    for (const s of segs) {
      s.len = Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
      s.startLen = total;
      total += s.len;
      s.endLen = total;
    }
    return { segs, total };
  }

  const ETCH_DATA = buildEtchSegments();

  // Edge.Cuts perimeter rectangle inside 90x64 blank
  const CUT_W = 82, CUT_D = 56;
  const CUT_CORNERS = [
    [-CUT_W / 2, -CUT_D / 2],
    [ CUT_W / 2, -CUT_D / 2],
    [ CUT_W / 2,  CUT_D / 2],
    [-CUT_W / 2,  CUT_D / 2],
    [-CUT_W / 2, -CUT_D / 2]
  ];
  const CUT_PERIM = 2 * (CUT_W + CUT_D);

  // =========================================================================
  // 3. INTERACTIVE SIMULATION STATE
  // =========================================================================
  const state = {
    // 3D Camera (smoothly damped)
    yaw: -0.46,
    pitch: 0.34,
    zoom: 1.04,
    targetYaw: -0.46,
    targetPitch: 0.34,
    targetZoom: 1.04,
    camFocusX: 8,
    camFocusY: 96,
    camFocusZ: 0,
    targetCamX: 8,
    targetCamY: 96,
    targetCamZ: 0,

    // Fabrication timeline: 0..1
    // 0.00-0.14 Focus (LiDAR) | 0.14-0.56 Etch Traces | 0.56-0.84 Drill Holes | 0.84-1.00 Cutout
    progress: 0.24,
    playing: true,
    time: 0,

    // Physical machine controls (all manipulated by dragging directly in 3D!)
    boardOffsetX: 22,       // mm off-center toward exhaust (+X) — safe default!
    boardOffsetZ: 0,        // mm
    zDefocus: 0,            // mm offset from optimal focal plane (drag focus collar!)

    // Live beam target in world mm (on bed plane Y=0)
    beamWorldX: 22,
    beamWorldZ: 0,
    laserFiring: true,
    beamMode: 'etch',       // 'focus' | 'etch' | 'drill' | 'cut' | 'manual'
    activeDrillPass: 1,
    activeDrillMaxPasses: 24,
    activeDepthUm: 35,

    // Manual interactive overrides
    manualMode: false,      // true when user drags laser spot or galvo mirrors
    manualDwellTime: 0,     // seconds spent drilling in one spot manually
    manualLastU: 0,
    manualLastV: 0,
    manualEtchStrokes: [],  // array of [{u, v}, ...]
    manualDrillCraters: [], // array of {u, v, depthUm, r}

    // Hover / Click Inspection
    hoveredPart: null,      // id string
    lockedPart: null,       // id string or null
    dragAction: null,       // 'orbit' | 'beam' | 'board' | 'focus' | 'galvoX' | 'galvoY' | 'scrub'
    pointerDownPos: null,
    pointerMoved: false,
    lastPointer: { x: 0, y: 0 },
    hasInteracted: false,

    // Live computed optical telemetry
    mirrorXDeg: 0,
    mirrorYDeg: 0,
    incidenceDeg: 0,
    spotDiameterUm: 20,
    fluenceJcm2: 14.8,
    backReflectionRisk: 0,  // 0..1

    // Dynamic particles (plasma sparks & exhaust vapor plumes & falling drill slugs)
    sparks: [],
    plumes: [],
    slugs: []
  };

  // Screen-space hit regions populated every frame for accurate 3D hover/click/drag
  let hitTargets = [];

  // =========================================================================
  // 4. SUBSYSTEM METADATA (Rich Technical Descriptions)
  // =========================================================================
  const PART_INFO = {
    source: {
      tag: 'OPTICAL SOURCE · 355 nm UV',
      title: 'Frequency-Tripled UV Resonator',
      hint: 'Click to inspect · Dbl-click for full lab',
      cam: { yaw: -0.25, pitch: 0.22, zoom: 1.48, x: -102, y: 242, z: 0 },
      desc: 'Starts with an <strong>808 nm</strong> diode pumping an Nd:YVO₄ crystal at <strong>1064 nm (IR)</strong>, then doubles to <strong>532 nm (green)</strong> and triples to <strong>355 nm (UV)</strong>. Each UV photon packs <strong>3.49 eV</strong>—enough to break copper &amp; polymer bonds directly (<em>cold ablation</em>). <a class="inline-deep-link" href="uv-physics.html">Open full UV source &amp; cold-ablation lab →</a>'
    },
    expander: {
      tag: 'BEAM SHAPING OPTICS',
      title: 'Galilean Beam Expander (5×)',
      hint: 'Click to inspect spot physics',
      cam: { yaw: -0.30, pitch: 0.22, zoom: 1.55, x: -56, y: 242, z: 0 },
      desc: 'Expands the raw Ø 2 mm UV beam to <strong>Ø 10 mm</strong> before it hits the galvo mirrors. Counter-intuitively, a <em>wider</em> collimated beam entering the F-theta lens focuses down to a <strong>smaller diffraction-limited spot</strong> (d ∝ λf / D), enabling the F2 Ultra UV’s razor-sharp <strong>20 µm</strong> spot.'
    },
    galvoX: {
      tag: 'X-AXIS GALVANOMETER',
      title: 'High-Speed X-Galvo Mirror',
      hint: 'Drag mirror to steer X · Click to inspect',
      cam: { yaw: -0.58, pitch: 0.26, zoom: 1.65, x: -6, y: 244, z: 0 },
      desc: 'An ultra-low-inertia UV dielectric mirror on a moving-magnet rotor with closed-loop optical feedback. By the law of reflection, tilting the mirror by <strong>Δθ</strong> swings the laser beam by <strong>2·Δθ</strong>—sweeping across copper at thousands of mm/s with zero heavy gantry mass.'
    },
    galvoY: {
      tag: 'Y-AXIS GALVANOMETER',
      title: 'Orthogonal Y-Galvo Mirror',
      hint: 'Drag mirror to steer Y · Click to inspect',
      cam: { yaw: -0.52, pitch: 0.24, zoom: 1.65, x: 4, y: 218, z: 0 },
      desc: 'Mounted at 90° below the X-galvo, this second mirror deflects the UV beam along the Y (front-to-back) axis and down into the F-theta scan lens. Together, both mirrors trace arbitrary isolation curves and rapid circular drill orbits at <strong>0.00133 mm</strong> motion resolution.'
    },
    ftheta: {
      tag: 'FLAT-FIELD SCAN OPTICS',
      title: 'F-Theta Fused-Silica Lens',
      hint: 'Click to compare flat vs curved field',
      cam: { yaw: -0.44, pitch: 0.20, zoom: 1.58, x: 2, y: 165, z: 0 },
      desc: 'A standard lens focuses along a curved sphere, blurring the edges of a flat PCB. The multi-element <strong>F-Theta lens</strong> flattens the focal plane across the entire <strong>200 × 200 mm</strong> bed and linearizes beam position to <strong>x = f · θ</strong> so traces and holes stay dimensionally true.'
    },
    lidar: {
      tag: 'VISION & RANGING',
      title: 'Dual 48 MP Cameras & LiDAR',
      hint: 'Click to inspect auto-focus',
      cam: { yaw: -0.34, pitch: 0.25, zoom: 1.48, x: 18, y: 158, z: 0 },
      desc: 'Before etching, the LiDAR module fires a blue ranging dot at the center of the FR-2 blank to measure exact material height and drive the motorized Z-column so the <strong>20 µm focal waist</strong> lands squarely on the 35 µm copper foil. Dual 48 MP cameras capture the live bed preview.'
    },
    focusCollar: {
      tag: 'MOTORIZED Z-FOCUS STAGE',
      title: 'Focal Waist Height (Drag Up/Down)',
      hint: 'Drag vertically to test defocus · Double-click to reset',
      cam: null,
      desc: 'Drag this Z-stage handle up or down to shift the focal waist off the copper surface. Because a focused UV beam diverges hyperbolically outside its short <strong>Rayleigh length (~1.65 mm)</strong>, just a few millimetres of defocus drops energy fluence below copper’s ablation threshold.'
    },
    exhaust: {
      tag: 'FUME EXTRACTION & OPTICS SAFETY',
      title: 'Active Filter & Off-Center Placement',
      hint: 'Click to inspect back-reflection safety',
      cam: { yaw: -0.36, pitch: 0.28, zoom: 1.20, x: 52, y: 52, z: 0 },
      desc: 'Laminar exhaust airflow pulls vaporized copper and FR-2 phenolic aerosols out through the active carbon/HEPA filter. Placing the FR-2 PCB slightly <strong>off-center toward the exhaust</strong> ensures shiny copper reflects specular UV light safely away from the F-theta optics.'
    },
    pcbEdge: {
      tag: 'FR-2 COPPER-CLAD WORKPIECE',
      title: 'Single-Sided FR-2 Blank (Drag to Slide)',
      hint: 'Drag board left/right across the bed',
      cam: null,
      desc: 'FabLab uses <strong>FR-2 (phenolic paper + 35 µm Cu)</strong>—never fiberglass FR-4—to avoid hazardous glass dust. Try dragging the board to <strong>dead center</strong> to see dangerous specular back-reflection into the lens, or sliding it <strong>slightly off-center</strong> toward the exhaust for safe etching.'
    }
  };

  // =========================================================================
  // 5. 3D CAMERA PROJECTION & RAY-PLANE INTERSECTION
  // =========================================================================
  function getCameraBasis() {
    const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch);
    // Camera looks at (camFocusX, camFocusY, camFocusZ)
    // Right vector in world coords:
    const rx = cy, ry = 0, rz = -sy;
    // Up vector:
    const ux = -sy * sp, uy = cp, uz = -cy * sp;
    // Forward (from target toward camera):
    const fx = sy * cp, fy = sp, fz = cy * cp;
    const dist = 540 / state.zoom;
    const availW = W > 960 ? (W - 390) : W;
    const fov = Math.min(availW * 0.96, H * 0.92);
    // Keep optical train nicely centered in the unobstructed left viewport area
    const cx = W > 960 ? Math.max(250, availW * 0.54) : W * 0.50;
    const cyScr = H * 0.49;
    return { rx, ry, rz, ux, uy, uz, fx, fy, fz, dist, fov, cx, cyScr };
  }

  function project(x, y, z, basis) {
    const b = basis || getCameraBasis();
    const dx = x - state.camFocusX;
    const dy = y - state.camFocusY;
    const dz = z - state.camFocusZ;
    const vx = dx * b.rx + dy * b.ry + dz * b.rz;
    const vy = dx * b.ux + dy * b.uy + dz * b.uz;
    const vz = dx * b.fx + dy * b.fy + dz * b.fz;
    const depth = b.dist - vz;
    if (depth < 12) return { x: b.cx, y: b.cyScr, scale: 0.001, depth, visible: false };
    const scale = b.fov / depth;
    return {
      x: b.cx + vx * scale,
      y: b.cyScr - vy * scale,
      scale,
      depth,
      visible: true
    };
  }

  // Exact ray intersection with horizontal plane Y = planeY (for dragging beam or board in 3D!)
  function screenToHorizontalPlane(sx, sy, planeY) {
    const b = getCameraBasis();
    // Camera eye position in world coords
    const eyeX = state.camFocusX + b.fx * b.dist;
    const eyeY = state.camFocusY + b.fy * b.dist;
    const eyeZ = state.camFocusZ + b.fz * b.dist;

    const ndcX = (sx - b.cx) / b.fov;
    const ndcY = (b.cyScr - sy) / b.fov;

    // Ray direction in world coords: ndcX * R + ndcY * U - 1 * F
    const dirX = ndcX * b.rx + ndcY * b.ux - b.fx;
    const dirY = ndcX * b.ry + ndcY * b.uy - b.fy;
    const dirZ = ndcX * b.rz + ndcY * b.uz - b.fz;

    if (Math.abs(dirY) < 1e-4) return null;
    const t = (planeY - eyeY) / dirY;
    if (t <= 0) return null;
    return {
      x: eyeX + dirX * t,
      y: planeY,
      z: eyeZ + dirZ * t
    };
  }

  // =========================================================================
  // 6. PROCESS TIMELINE & OPTICAL KINEMATICS
  // =========================================================================
  function getPhaseFromProgress(p) {
    if (p < 0.14) return 'focus';
    if (p < 0.56) return 'etch';
    if (p < 0.84) return 'drill';
    return 'cut';
  }

  function updateSimulation(dt) {
    state.time += dt;

    // Smooth camera damping
    const damp = 1 - Math.exp(-dt * 8.5);
    state.yaw += (state.targetYaw - state.yaw) * damp;
    state.pitch += (state.targetPitch - state.pitch) * damp;
    state.zoom += (state.targetZoom - state.zoom) * damp;
    state.camFocusX += (state.targetCamX - state.camFocusX) * damp;
    state.camFocusY += (state.targetCamY - state.camFocusY) * damp;
    state.camFocusZ += (state.targetCamZ - state.camFocusZ) * damp;

    // Advance automatic fabrication timeline when playing & not manually steering
    if (state.playing && !state.manualMode && state.dragAction !== 'scrub') {
      // Slightly slower during drill & etch so details are clearly readable
      const phase = getPhaseFromProgress(state.progress);
      const speed = phase === 'focus' ? 0.032 : phase === 'etch' ? 0.032 : phase === 'drill' ? 0.026 : 0.026;
      state.progress += dt * speed;
      if (state.progress >= 1.0) state.progress -= 1.0;
    }

    // Compute active beam target (world X, Z) & process state
    if (!state.manualMode) {
      const p = state.progress;
      const phase = getPhaseFromProgress(p);
      state.beamMode = phase;

      if (phase === 'focus') {
        // LiDAR auto-focus scan near center of board
        const localT = p / 0.14;
        const scanU = Math.sin(localT * Math.PI * 2) * 8;
        const scanV = Math.cos(localT * Math.PI * 2) * 4;
        state.beamWorldX = state.boardOffsetX + scanU;
        state.beamWorldZ = state.boardOffsetZ + scanV;
        state.laserFiring = false; // Blue LiDAR dot instead of high-power UV ablation
        state.activeDepthUm = 0;
        state.activeDrillPass = 0;
      } else if (phase === 'etch') {
        const localT = (p - 0.14) / 0.42;
        const targetDist = localT * ETCH_DATA.total;
        let seg = ETCH_DATA.segs[ETCH_DATA.segs.length - 1];
        for (let i = 0; i < ETCH_DATA.segs.length; i++) {
          if (targetDist <= ETCH_DATA.segs[i].endLen) {
            seg = ETCH_DATA.segs[i];
            break;
          }
        }
        const frac = seg.len > 0 ? Math.max(0, Math.min(1, (targetDist - seg.startLen) / seg.len)) : 0;
        // Subtle high-frequency raster hatch perpendicular to moat (shows 0.55 mm moat width!)
        const dx = seg.b[0] - seg.a[0], dy = seg.b[1] - seg.a[1];
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len, ny = dx / len;
        const wobble = Math.sin(state.time * 58) * 0.45;
        const u = seg.a[0] + dx * frac + nx * wobble;
        const v = seg.a[1] + dy * frac + ny * wobble;
        state.beamWorldX = state.boardOffsetX + u;
        state.beamWorldZ = state.boardOffsetZ + v;
        state.laserFiring = true;
        state.activeDepthUm = 35;
        state.activeDrillPass = 1;
      } else if (phase === 'drill') {
        const localT = (p - 0.56) / 0.28;
        const holeFloat = localT * PCB_PADS.length;
        const holeIdx = Math.min(PCB_PADS.length - 1, Math.floor(holeFloat));
        const holeFrac = holeFloat - holeIdx;
        const pad = PCB_PADS[holeIdx];

        // Multi-pass circular trepanning! Beam orbits rapidly around the hole perimeter
        const totalPasses = state.activeDrillMaxPasses;
        const passFloat = holeFrac * totalPasses;
        const passNum = Math.min(totalPasses, Math.floor(passFloat) + 1);
        const orbitAngle = passFloat * Math.PI * 2;
        const trepanR = pad.drill * 0.52;
        const u = pad.u + Math.cos(orbitAngle) * trepanR;
        const v = pad.v + Math.sin(orbitAngle) * trepanR;

        state.beamWorldX = state.boardOffsetX + u;
        state.beamWorldZ = state.boardOffsetZ + v;
        state.laserFiring = true;
        state.activeDrillPass = passNum;
        state.activeDepthUm = Math.round(35 + holeFrac * 1500);

        // Spawn a falling FR-2 slug when a hole finishes drilling!
        if (holeFrac > 0.94 && state.playing && Math.random() < 0.25) {
          spawnSlug(state.boardOffsetX + pad.u, state.boardOffsetZ + pad.v, pad.drill * 0.45);
        }
      } else {
        // Phase 4: Perimeter cutout (Edge.Cuts multi-pass)
        const localT = (p - 0.84) / 0.16;
        const cutPasses = 4;
        const passPos = (localT * cutPasses) % 1;
        const distAlong = passPos * CUT_PERIM;
        const [u, v] = sampleCutPerimeter(distAlong);
        state.beamWorldX = state.boardOffsetX + u;
        state.beamWorldZ = state.boardOffsetZ + v;
        state.laserFiring = true;
        state.activeDrillPass = Math.min(24, Math.floor(localT * 24) + 1);
        state.activeDepthUm = Math.round(35 + localT * 1500);
      }
    } else {
      // Manual beam steering mode: check if user is dwelling in one spot to drill!
      const u = state.beamWorldX - state.boardOffsetX;
      const v = state.beamWorldZ - state.boardOffsetZ;
      const onBoard = Math.abs(u) <= BOARD_W * 0.5 && Math.abs(v) <= BOARD_D * 0.5;
      state.laserFiring = true;

      const moved = Math.hypot(u - state.manualLastU, v - state.manualLastV);
      if (onBoard && state.dragAction === 'beam' && moved < 1.1) {
        state.manualDwellTime = Math.min(3.5, state.manualDwellTime + dt);
      } else {
        state.manualDwellTime = Math.max(0, state.manualDwellTime - dt * 2.5);
      }
      state.manualLastU = u;
      state.manualLastV = v;

      if (onBoard && state.manualDwellTime > 0.45 && Math.abs(state.zDefocus) < 3.2) {
        state.beamMode = 'drill';
        const drillFrac = Math.min(1, (state.manualDwellTime - 0.45) / 2.2);
        state.activeDrillPass = Math.max(1, Math.round(drillFrac * 24));
        state.activeDepthUm = Math.round(35 + drillFrac * 1500);
        // Record or deepen crater
        let crater = state.manualDrillCraters.find(c => Math.hypot(c.u - u, c.v - v) < 2.2);
        if (!crater) {
          crater = { u, v, depthUm: 35, r: 0.95 };
          state.manualDrillCraters.push(crater);
        }
        crater.depthUm = Math.max(crater.depthUm, state.activeDepthUm);
      } else {
        state.beamMode = 'etch';
        state.activeDepthUm = Math.abs(state.zDefocus) < 2.6 ? 35 : 0;
        state.activeDrillPass = 1;
      }
    }

    // Optical Physics Calculations
    // F-Theta relation: x = f * theta_beam  =>  theta_mirror = x / (2 * f)
    const thetaBeamXRad = state.beamWorldX / FOCAL_LENGTH_MM;
    const thetaBeamYRad = state.beamWorldZ / FOCAL_LENGTH_MM;
    state.mirrorXDeg = (thetaBeamXRad * 0.5) * (180 / Math.PI);
    state.mirrorYDeg = (thetaBeamYRad * 0.5) * (180 / Math.PI);

    const radialDist = Math.hypot(state.beamWorldX, state.beamWorldZ);
    state.incidenceDeg = Math.atan2(radialDist, FOCAL_LENGTH_MM) * (180 / Math.PI);

    // Gaussian beam spot diameter at copper surface: w(z) = w0 * sqrt(1 + (z/zR)^2)
    const defocusRatio = state.zDefocus / RAYLEIGH_MM;
    const waistFactor = Math.sqrt(1 + defocusRatio * defocusRatio);
    state.spotDiameterUm = SPOT_MIN_UM * waistFactor;
    // Peak fluence scales inversely with spot area (w^2)
    const baseFluence = state.beamMode === 'drill' || state.beamMode === 'cut' ? 18.5 : 14.8;
    state.fluenceJcm2 = baseFluence / (waistFactor * waistFactor);

    // Specular back-reflection hazard when copper is right under the optical axis (0, 0)
    const onBoardNow = Math.abs(state.beamWorldX - state.boardOffsetX) <= BOARD_W * 0.5 &&
                       Math.abs(state.beamWorldZ - state.boardOffsetZ) <= BOARD_D * 0.5;
    if (onBoardNow && state.laserFiring && radialDist < 13) {
      state.backReflectionRisk = Math.max(0, 1 - radialDist / 13);
    } else {
      state.backReflectionRisk = 0;
    }

    // Spawn sparks & vapor plumes when actively ablating in-focus on the PCB
    const effectivelyAblating = state.laserFiring && onBoardNow && state.fluenceJcm2 > 3.8;
    if (effectivelyAblating) {
      const sparkCount = state.beamMode === 'drill' ? 3 : 2;
      for (let i = 0; i < sparkCount; i++) {
        if (state.sparks.length < 75) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 18 + Math.random() * 44;
          state.sparks.push({
            x: state.beamWorldX,
            y: BOARD_THICK + 0.5,
            z: state.beamWorldZ,
            vx: Math.cos(ang) * spd + 14, // slight pull toward exhaust (+X)
            vy: 26 + Math.random() * 52,
            vz: Math.sin(ang) * spd,
            life: 1.0,
            decay: 2.2 + Math.random() * 2.0,
            color: state.beamMode === 'drill' ? '#fde047' : (Math.random() < 0.5 ? '#e9d5ff' : '#7dd3fc')
          });
        }
      }
      if (Math.random() < 0.55 && state.plumes.length < 48) {
        state.plumes.push({
          x: state.beamWorldX,
          y: BOARD_THICK + 1.5,
          z: state.beamWorldZ,
          vx: 36 + Math.random() * 24, // pulled smoothly into right-side exhaust
          vy: 14 + Math.random() * 14,
          vz: (Math.random() - 0.5) * 14,
          life: 1.0,
          r: 2.5 + Math.random() * 3.5
        });
      }
    }

    // Update particles
    for (let i = state.sparks.length - 1; i >= 0; i--) {
      const sp = state.sparks[i];
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;
      sp.vy -= 140 * dt;
      sp.life -= sp.decay * dt;
      if (sp.life <= 0 || sp.y < -8) state.sparks.splice(i, 1);
    }
    for (let i = state.plumes.length - 1; i >= 0; i--) {
      const pl = state.plumes[i];
      // Curve gently toward exhaust duct at X=+126, Y=36, Z=0
      pl.vx += (126 - pl.x) * 0.45 * dt;
      pl.vy += (36 - pl.y) * 0.35 * dt;
      pl.vz += (0 - pl.z) * 0.65 * dt;
      pl.x += pl.vx * dt;
      pl.y += pl.vy * dt;
      pl.z += pl.vz * dt;
      pl.r += 7 * dt;
      pl.life -= 0.72 * dt;
      if (pl.life <= 0 || pl.x > 130) state.plumes.splice(i, 1);
    }
    for (let i = state.slugs.length - 1; i >= 0; i--) {
      const sl = state.slugs[i];
      sl.y += sl.vy * dt;
      sl.vy -= 160 * dt;
      sl.life -= 1.2 * dt;
      if (sl.life <= 0 || sl.y < -22) state.slugs.splice(i, 1);
    }
  }

  function spawnSlug(x, z, r) {
    if (state.slugs.length > 16) return;
    state.slugs.push({ x, y: 0, z, r, vy: -12, life: 1.0 });
  }

  function sampleCutPerimeter(dist) {
    let rem = ((dist % CUT_PERIM) + CUT_PERIM) % CUT_PERIM;
    for (let i = 0; i < 4; i++) {
      const a = CUT_CORNERS[i], b = CUT_CORNERS[i + 1];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (rem <= segLen) {
        const f = rem / segLen;
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      }
      rem -= segLen;
    }
    return CUT_CORNERS[0];
  }

  // =========================================================================
  // 7. 3D DRAWING HELPERS
  // =========================================================================
  function poly3D(ctx, pts3, basis, fill, stroke, lineWidth = 1) {
    const pts2 = pts3.map(p => project(p[0], p[1], p[2], basis));
    if (pts2.some(p => !p.visible)) return null;
    ctx.beginPath();
    ctx.moveTo(pts2[0].x, pts2[0].y);
    for (let i = 1; i < pts2.length; i++) ctx.lineTo(pts2[i].x, pts2[i].y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
    return pts2;
  }

  function drawBox3D(ctx, cx, cy, cz, sx, sy, sz, basis, colors, stroke = 'rgba(148,163,184,0.22)') {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const v = [
      [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
      [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
      [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz],
      [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz]
    ];
    const faces = [
      { idx: [4, 5, 6, 7], col: colors.front },
      { idx: [0, 3, 2, 1], col: colors.back || colors.front },
      { idx: [3, 7, 6, 2], col: colors.top },
      { idx: [0, 1, 5, 4], col: colors.bottom || colors.side },
      { idx: [1, 2, 6, 5], col: colors.right || colors.side },
      { idx: [0, 4, 7, 3], col: colors.left || colors.side }
    ];
    // Sort faces back-to-front by average projected depth
    const sorted = faces.map(f => {
      const pts = f.idx.map(i => v[i]);
      const avgD = pts.reduce((acc, p) => acc + project(p[0], p[1], p[2], basis).depth, 0) / 4;
      return { pts, col: f.col, avgD };
    }).sort((a, b) => b.avgD - a.avgD);

    for (const f of sorted) {
      poly3D(ctx, f.pts, basis, f.col, stroke, 0.9);
    }
  }

  function drawCylinderY(ctx, cx, y0, y1, cz, r, basis, fillSide, fillTop, stroke) {
    const N = 20;
    const topPts = [], botPts = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const x = cx + Math.cos(a) * r;
      const z = cz + Math.sin(a) * r;
      topPts.push(project(x, y1, z, basis));
      botPts.push(project(x, y0, z, basis));
    }
    // Side ribbon (draw back-to-front quads)
    const quads = [];
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const avgD = (topPts[i].depth + topPts[j].depth + botPts[i].depth + botPts[j].depth) * 0.25;
      quads.push({ i, j, avgD });
    }
    quads.sort((a, b) => b.avgD - a.avgD);
    for (const q of quads) {
      ctx.beginPath();
      ctx.moveTo(topPts[q.i].x, topPts[q.i].y);
      ctx.lineTo(topPts[q.j].x, topPts[q.j].y);
      ctx.lineTo(botPts[q.j].x, botPts[q.j].y);
      ctx.lineTo(botPts[q.i].x, botPts[q.i].y);
      ctx.closePath();
      ctx.fillStyle = fillSide;
      ctx.fill();
    }
    // Top & bottom rims
    for (const ring of [botPts, topPts]) {
      ctx.beginPath();
      ring.forEach((p, idx) => idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
      ctx.closePath();
      if (ring === topPts && fillTop) {
        ctx.fillStyle = fillTop;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }
  }

  function drawGlowingBeam(ctx, p0, p1, wCore, wGlow, colorCore, colorGlow) {
    if (!p0.visible || !p1.visible) return;
    ctx.save();
    ctx.lineCap = 'round';
    // Outer soft halo
    ctx.strokeStyle = colorGlow;
    ctx.lineWidth = wGlow;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    // Crisp bright filament core
    ctx.strokeStyle = colorCore;
    ctx.lineWidth = wCore;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    ctx.restore();
  }

  function registerHitCircle(id, sx, sy, r, priority = 1) {
    hitTargets.push({ id, x: sx, y: sy, r, priority });
  }

  // =========================================================================
  // 8. MAIN 3D OPTICAL CUTAWAY SCENE RENDERER
  // =========================================================================
  function drawScene() {
    sctx.clearRect(0, 0, W, H);
    hitTargets = [];
    const b = getCameraBasis();

    // Vertical shift of the optical head when user drags the Focus Z collar!
    // Visual amplification so defocus height change is super clear
    const headZShift = state.zDefocus * 3.0;
    const Y_FT_BOT = 166 + headZShift;
    const Y_FT_TOP = 194 + headZShift;
    const Y_GALVO_Y = 228 + headZShift;
    const Y_GALVO_X = 258 + headZShift;

    // -----------------------------------------------------------------------
    // A. WORKBED CHASSIS, BLACK BED FINS & 200x200 mm SCAN FIELD
    // -----------------------------------------------------------------------
    // Subtle dark optical-table base plane
    poly3D(sctx, [
      [-136, -13, -108], [136, -13, -108], [136, -13, 108], [-136, -13, 108]
    ], b, 'rgba(10, 15, 25, 0.85)', 'rgba(148, 163, 184, 0.14)', 1);

    // 200x200 mm working scan area outline (scaled neatly to ±100 mm)
    poly3D(sctx, [
      [-100, -0.3, -86], [100, -0.3, -86], [100, -0.3, 86], [-100, -0.3, 86]
    ], b, null, 'rgba(56, 189, 248, 0.16)', 1);

    // Black anodized bed fins (debris/slugs drop between them!)
    for (let z = -80; z <= 80; z += 16) {
      drawBox3D(sctx, 0, -6.5, z, 212, 12, 2.2, b, {
        top: '#1f2937',
        front: '#111827',
        side: '#0f172a'
      }, 'rgba(148, 163, 184, 0.1)');
    }

    // Dead-center optical axis reticle on bed (shows where NOT to park reflective copper!)
    const axisPt = project(0, 0.2, 0, b);
    if (axisPt.visible) {
      const danger = state.backReflectionRisk > 0.05;
      sctx.save();
      sctx.strokeStyle = danger ? 'rgba(248, 113, 113, 0.85)' : 'rgba(56, 189, 248, 0.35)';
      sctx.lineWidth = danger ? 1.6 : 1;
      sctx.setLineDash([3, 3]);
      const rPx = 11 * axisPt.scale;
      sctx.beginPath();
      sctx.ellipse(axisPt.x, axisPt.y, rPx, rPx * Math.max(0.28, Math.sin(Math.abs(state.pitch))), 0, 0, Math.PI * 2);
      sctx.stroke();
      sctx.restore();
    }

    // -----------------------------------------------------------------------
    // B. FUME EXHAUST GRILLE (Back-Right) + LAMINAR AIRFLOW STREAMLINES
    // -----------------------------------------------------------------------
    const exHover = state.hoveredPart === 'exhaust' || state.lockedPart === 'exhaust';
    drawBox3D(sctx, 128, 30, 0, 14, 72, 92, b, {
      top: exHover ? '#26364d' : '#1a2333',
      front: '#131b29',
      left: exHover ? '#1e3a5f' : '#101827',
      side: '#111827'
    }, exHover ? 'rgba(56, 189, 248, 0.8)' : 'rgba(148, 163, 184, 0.22)');

    // Slotted exhaust intake louvers
    for (let ly = 6; ly <= 54; ly += 8) {
      const a = project(120.8, ly, -34, b);
      const c = project(120.8, ly, 34, b);
      sctx.strokeStyle = exHover ? 'rgba(56, 189, 248, 0.7)' : 'rgba(56, 189, 248, 0.28)';
      sctx.lineWidth = 1.6;
      sctx.beginPath();
      sctx.moveTo(a.x, a.y);
      sctx.lineTo(c.x, c.y);
      sctx.stroke();
    }
    // Animated airflow streamlines entering exhaust
    for (let k = 0; k < 5; k++) {
      const flowT = ((state.time * 0.7 + k * 0.2) % 1);
      const xStart = 72 + flowT * 46;
      const xEnd = xStart + 14;
      const zOff = (k - 2) * 14;
      const yOff = 12 + k * 9;
      const pA = project(xStart, yOff, zOff, b);
      const pB = project(xEnd, yOff + 3, zOff * 0.8, b);
      sctx.strokeStyle = `rgba(56, 189, 248, ${Math.sin(flowT * Math.PI) * 0.35})`;
      sctx.lineWidth = 1.3;
      sctx.beginPath();
      sctx.moveTo(pA.x, pA.y);
      sctx.lineTo(pB.x, pB.y);
      sctx.stroke();
    }
    const exHit = project(124, 30, 0, b);
    registerHitCircle('exhaust', exHit.x, exHit.y, Math.max(24, 32 * exHit.scale), 2);

    // -----------------------------------------------------------------------
    // C. FR-2 COPPER-CLAD PCB WORKPIECE (Vector-Projected Live Ablation!)
    // -----------------------------------------------------------------------
    drawFR2Board(b);

    // Falling FR-2 drill slugs dropping between bed fins
    for (const sl of state.slugs) {
      const p = project(sl.x, sl.y, sl.z, b);
      if (p.visible) {
        sctx.fillStyle = `rgba(124, 92, 62, ${sl.life})`;
        sctx.beginPath();
        sctx.arc(p.x, p.y, Math.max(1.8, sl.r * p.scale), 0, Math.PI * 2);
        sctx.fill();
      }
    }

    // -----------------------------------------------------------------------
    // D. MOTORIZED Z-COLUMN & CUTAWAY OPTICAL HEAD FRAME
    // -----------------------------------------------------------------------
    // Vertical Z-column at back-left
    drawBox3D(sctx, -112, 136, -68, 22, 296, 22, b, {
      top: '#243044',
      front: '#151d2b',
      side: '#101724'
    }, 'rgba(148, 163, 184, 0.2)');
    // Vertical leadscrew line on Z-column
    const zs0 = project(-100.5, 4, -68, b);
    const zs1 = project(-100.5, 276, -68, b);
    sctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
    sctx.lineWidth = 2;
    sctx.beginPath();
    sctx.moveTo(zs0.x, zs0.y);
    sctx.lineTo(zs1.x, zs1.y);
    sctx.stroke();

    // Interactive Z-Focus Carriage Collar (Drag vertically to shift focal height!)
    const fcHover = state.hoveredPart === 'focusCollar' || state.dragAction === 'focus';
    const fcY = 205 + headZShift;
    drawBox3D(sctx, -112, fcY, -68, 30, 22, 28, b, {
      top: fcHover ? '#38bdf8' : '#2a3a54',
      front: fcHover ? '#0284c7' : '#1d293d',
      side: fcHover ? '#0369a1' : '#162032'
    }, fcHover ? '#7dd3fc' : 'rgba(56, 189, 248, 0.5)');
    // Up/down grip pill on focus collar
    const fcCenter = project(-126, fcY, -68, b);
    if (fcCenter.visible) {
      sctx.save();
      sctx.fillStyle = fcHover ? 'rgba(2, 132, 199, 0.92)' : 'rgba(11, 16, 27, 0.84)';
      sctx.strokeStyle = fcHover ? '#7dd3fc' : 'rgba(56, 189, 248, 0.55)';
      sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.roundRect(fcCenter.x - 18, fcCenter.y - 9, 36, 18, 9);
      sctx.fill();
      sctx.stroke();
      sctx.fillStyle = fcHover ? '#ffffff' : '#bae6fd';
      sctx.font = '600 10px Inter, system-ui, sans-serif';
      sctx.textAlign = 'center';
      sctx.fillText('⇅ Z', fcCenter.x, fcCenter.y + 3.5);
      sctx.restore();
      registerHitCircle('focusCollar', fcCenter.x, fcCenter.y, 24, 5);
    }

    // Translucent cutaway optical-head frame connecting Z-column to galvo block
    poly3D(sctx, [
      [-168, 286 + headZShift, -32], [44, 286 + headZShift, -32],
      [44, 186 + headZShift, -32], [-168, 186 + headZShift, -32]
    ], b, 'rgba(15, 23, 42, 0.34)', 'rgba(148, 163, 184, 0.16)', 1);

    // -----------------------------------------------------------------------
    // E. SUBSYSTEM 1: 355 nm DPSS UV LASER CAVITY (Top-Left)
    // -----------------------------------------------------------------------
    const srcHover = state.hoveredPart === 'source' || state.lockedPart === 'source';
    drawBox3D(sctx, -134, Y_GALVO_X, 0, 56, 30, 32, b, {
      top: srcHover ? '#2d234a' : '#1c2334',
      front: 'rgba(20, 27, 42, 0.62)',
      side: '#151c2c'
    }, srcHover ? '#c084fc' : 'rgba(168, 85, 247, 0.45)');

    // Internal crystals: 1064 nm (red-orange) -> 532 nm SHG (green) -> 355 nm THG (violet)
    drawBox3D(sctx, -148, Y_GALVO_X, 0, 12, 11, 11, b, {
      top: '#ef4444', front: 'rgba(239,68,68,0.65)', side: '#b91c1c'
    }, 'rgba(252,165,165,0.6)');
    drawBox3D(sctx, -133, Y_GALVO_X, 0, 10, 11, 11, b, {
      top: '#22c55e', front: 'rgba(34,197,94,0.65)', side: '#15803d'
    }, 'rgba(134,239,172,0.6)');
    drawBox3D(sctx, -118, Y_GALVO_X, 0, 10, 11, 11, b, {
      top: '#a855f7', front: 'rgba(168,85,247,0.75)', side: '#7e22ce'
    }, 'rgba(216,180,254,0.8)');

    const srcHit = project(-134, Y_GALVO_X, 0, b);
    registerHitCircle('source', srcHit.x, srcHit.y, Math.max(24, 30 * srcHit.scale), 3);

    // -----------------------------------------------------------------------
    // F. SUBSYSTEM 2: GALILEAN BEAM EXPANDER (5×)
    // -----------------------------------------------------------------------
    const expHover = state.hoveredPart === 'expander' || state.lockedPart === 'expander';
    drawBox3D(sctx, -68, Y_GALVO_X, 0, 42, 22, 22, b, {
      top: 'rgba(30, 58, 95, 0.35)',
      front: 'rgba(14, 116, 144, 0.16)',
      side: 'rgba(30, 41, 59, 0.45)'
    }, expHover ? '#38bdf8' : 'rgba(125, 211, 252, 0.45)');
    // Two internal fused-silica lenses (small entrance concave + large exit convex)
    poly3D(sctx, [
      [-82, Y_GALVO_X - 6, -6], [-82, Y_GALVO_X + 6, -6],
      [-82, Y_GALVO_X + 6, 6], [-82, Y_GALVO_X - 6, 6]
    ], b, 'rgba(125, 211, 252, 0.35)', '#7dd3fc', 1.2);
    poly3D(sctx, [
      [-52, Y_GALVO_X - 9.5, -9.5], [-52, Y_GALVO_X + 9.5, -9.5],
      [-52, Y_GALVO_X + 9.5, 9.5], [-52, Y_GALVO_X - 9.5, 9.5]
    ], b, 'rgba(125, 211, 252, 0.35)', '#7dd3fc', 1.2);

    const expHit = project(-68, Y_GALVO_X, 0, b);
    registerHitCircle('expander', expHit.x, expHit.y, Math.max(20, 24 * expHit.scale), 3);

    // -----------------------------------------------------------------------
    // G. SUBSYSTEM 3 & 4: DUAL GALVO SCANNERS (X-GALVO & Y-GALVO)
    // -----------------------------------------------------------------------
    // Visual tilt amplification (1.9x) so mirror motion is unmistakable at a glance
    const mxRad = (state.mirrorXDeg * 1.9) * Math.PI / 180;
    const myRad = (state.mirrorYDeg * 1.9) * Math.PI / 180;

    // X-Galvo motor housing (mounted behind mirror along -Z)
    const gxHover = state.hoveredPart === 'galvoX' || state.lockedPart === 'galvoX' || state.dragAction === 'galvoX';
    drawBox3D(sctx, -6, Y_GALVO_X, -22, 16, 16, 22, b, {
      top: gxHover ? '#3b2b63' : '#243044',
      front: '#192233',
      side: '#131b29'
    }, gxHover ? '#d8b4fe' : 'rgba(148, 163, 184, 0.32)');
    // X-Galvo tilting mirror quad (nominal 45° reflecting +X beam downward to -Y)
    const gxAngle = -Math.PI / 4 + mxRad;
    const gxmLen = 11.5, gxmW = 8.5;
    const dxX = Math.cos(gxAngle) * gxmLen, dyX = Math.sin(gxAngle) * gxmLen;
    poly3D(sctx, [
      [-4 - dxX, Y_GALVO_X - dyX, -gxmW],
      [-4 + dxX, Y_GALVO_X + dyX, -gxmW],
      [-4 + dxX, Y_GALVO_X + dyX,  gxmW],
      [-4 - dxX, Y_GALVO_X - dyX,  gxmW]
    ], b, gxHover ? 'rgba(216, 180, 254, 0.52)' : 'rgba(186, 230, 253, 0.42)',
       gxHover ? '#e9d5ff' : '#bae6fd', 1.6);
    const gxHit = project(-4, Y_GALVO_X, 0, b);
    registerHitCircle('galvoX', gxHit.x, gxHit.y, Math.max(20, 22 * gxHit.scale), 4);

    // Y-Galvo motor housing (mounted along +X side)
    const gyHover = state.hoveredPart === 'galvoY' || state.lockedPart === 'galvoY' || state.dragAction === 'galvoY';
    drawBox3D(sctx, 22, Y_GALVO_Y, 0, 22, 15, 15, b, {
      top: gyHover ? '#3b2b63' : '#243044',
      front: '#192233',
      side: '#131b29'
    }, gyHover ? '#d8b4fe' : 'rgba(148, 163, 184, 0.32)');
    // Y-Galvo tilting mirror quad (rotates around X axis to steer beam in Z)
    const gyAngle = Math.PI / 4 + myRad;
    const gymLen = 11.5, gymW = 9.0;
    const dzY = Math.cos(gyAngle) * gymLen, dyY = Math.sin(gyAngle) * gymLen;
    poly3D(sctx, [
      [-gymW, Y_GALVO_Y - dyY * 0.45, -dzY],
      [ gymW, Y_GALVO_Y - dyY * 0.45, -dzY],
      [ gymW, Y_GALVO_Y + dyY * 0.45,  dzY],
      [-gymW, Y_GALVO_Y + dyY * 0.45,  dzY]
    ], b, gyHover ? 'rgba(216, 180, 254, 0.52)' : 'rgba(186, 230, 253, 0.42)',
       gyHover ? '#e9d5ff' : '#bae6fd', 1.6);
    const gyHit = project(0, Y_GALVO_Y, 0, b);
    registerHitCircle('galvoY', gyHit.x, gyHit.y, Math.max(20, 22 * gyHit.scale), 4);

    // -----------------------------------------------------------------------
    // H. SUBSYSTEM 5: F-THETA FLAT-FIELD SCAN LENS & SUBSYSTEM 6: CAMERAS/LiDAR
    // -----------------------------------------------------------------------
    const ftHover = state.hoveredPart === 'ftheta' || state.lockedPart === 'ftheta';
    drawCylinderY(sctx, 0, Y_FT_BOT, Y_FT_TOP, 0, 25, b,
      ftHover ? 'rgba(56, 189, 248, 0.24)' : 'rgba(30, 41, 59, 0.42)',
      'rgba(125, 211, 252, 0.16)',
      ftHover ? '#7dd3fc' : 'rgba(125, 211, 252, 0.42)'
    );
    // Internal stacked glass elements inside F-theta barrel
    drawCylinderY(sctx, 0, Y_FT_BOT + 5, Y_FT_BOT + 10, 0, 21, b,
      'rgba(125, 211, 252, 0.18)', 'rgba(186, 230, 253, 0.22)', 'rgba(125, 211, 252, 0.5)');
    drawCylinderY(sctx, 0, Y_FT_BOT + 16, Y_FT_BOT + 21, 0, 19, b,
      'rgba(125, 211, 252, 0.18)', 'rgba(186, 230, 253, 0.22)', 'rgba(125, 211, 252, 0.5)');

    const ftHit = project(0, (Y_FT_BOT + Y_FT_TOP) * 0.5, 0, b);
    registerHitCircle('ftheta', ftHit.x, ftHit.y, Math.max(24, 28 * ftHit.scale), 3);

    // Dual 48 MP Cameras & LiDAR Ranging Pod flanking F-Theta barrel
    const lidHover = state.hoveredPart === 'lidar' || state.lockedPart === 'lidar';
    drawBox3D(sctx, 40, Y_FT_BOT + 14, 0, 18, 16, 24, b, {
      top: lidHover ? '#1e3a5f' : '#1b2436',
      front: '#131b2b',
      side: '#101724'
    }, lidHover ? '#38bdf8' : 'rgba(56, 189, 248, 0.4)');
    drawCylinderY(sctx, 40, Y_FT_BOT + 3, Y_FT_BOT + 7, -5, 4.2, b,
      'rgba(56, 189, 248, 0.4)', 'rgba(56, 189, 248, 0.6)', '#38bdf8');
    drawCylinderY(sctx, 40, Y_FT_BOT + 3, Y_FT_BOT + 7, 5, 4.2, b,
      'rgba(148, 163, 184, 0.35)', 'rgba(148, 163, 184, 0.5)', '#94a3b8');
    const lidHit = project(40, Y_FT_BOT + 12, 0, b);
    registerHitCircle('lidar', lidHit.x, lidHit.y, Math.max(18, 22 * lidHit.scale), 3);

    // -----------------------------------------------------------------------
    // I. LIVE TRACED 355 nm UV LASER BEAM + SPECULAR REFLECTION RAY
    // -----------------------------------------------------------------------
    drawLaserRays(b, Y_GALVO_X, Y_GALVO_Y, Y_FT_TOP, Y_FT_BOT);

    // -----------------------------------------------------------------------
    // J. VAPOR PLUMES & PLASMA SPARKS
    // -----------------------------------------------------------------------
    for (const pl of state.plumes) {
      const p = project(pl.x, pl.y, pl.z, b);
      if (!p.visible) continue;
      const rad = Math.max(2, pl.r * p.scale);
      const grad = sctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      grad.addColorStop(0, `rgba(192, 132, 252, ${pl.life * 0.22})`);
      grad.addColorStop(0.5, `rgba(148, 163, 184, ${pl.life * 0.14})`);
      grad.addColorStop(1, 'rgba(148, 163, 184, 0)');
      sctx.fillStyle = grad;
      sctx.beginPath();
      sctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      sctx.fill();
    }
    for (const sp of state.sparks) {
      const p = project(sp.x, sp.y, sp.z, b);
      if (!p.visible) continue;
      sctx.fillStyle = sp.color;
      sctx.globalAlpha = Math.max(0, Math.min(1, sp.life));
      sctx.beginPath();
      sctx.arc(p.x, p.y, Math.max(1.2, 1.8 * p.scale), 0, Math.PI * 2);
      sctx.fill();
    }
    sctx.globalAlpha = 1;

    // -----------------------------------------------------------------------
    // K. CLEAN SUBTLE CALLOUT LABELS ON KEY SUBSYSTEMS
    // -----------------------------------------------------------------------
    drawSubtleLabels(b, Y_GALVO_X, Y_GALVO_Y, Y_FT_BOT);
  }

  function drawFR2Board(b) {
    const ox = state.boardOffsetX;
    const oz = state.boardOffsetZ;
    const hw = BOARD_W * 0.5;
    const hd = BOARD_D * 0.5;
    const edgeHover = state.hoveredPart === 'pcbEdge' || state.dragAction === 'board';

    // 1. FR-2 Phenolic 1.5 mm substrate block
    drawBox3D(sctx, ox, BOARD_THICK * 0.5, oz, BOARD_W, BOARD_THICK, BOARD_D, b, {
      top: '#6b4e34',
      front: '#5c4129',
      back: '#4a331f',
      side: '#4d3520'
    }, edgeHover ? '#38bdf8' : 'rgba(217, 119, 69, 0.35)');

    // 2. Top 35 µm Metallic Copper Foil Sheet
    const cTop = [
      [ox - hw + 0.6, BOARD_THICK + 0.15, oz - hd + 0.6],
      [ox + hw - 0.6, BOARD_THICK + 0.15, oz - hd + 0.6],
      [ox + hw - 0.6, BOARD_THICK + 0.15, oz + hd - 0.6],
      [ox - hw + 0.6, BOARD_THICK + 0.15, oz + hd - 0.6]
    ];
    const p0 = project(cTop[0][0], cTop[0][1], cTop[0][2], b);
    const p2 = project(cTop[2][0], cTop[2][1], cTop[2][2], b);
    const cuGrad = sctx.createLinearGradient(p0.x, p0.y, p2.x, p2.y);
    cuGrad.addColorStop(0, '#c66d3d');
    cuGrad.addColorStop(0.45, '#e89563');
    cuGrad.addColorStop(0.75, '#cf7645');
    cuGrad.addColorStop(1, '#a9552c');
    poly3D(sctx, cTop, b, cuGrad, edgeHover ? '#7dd3fc' : 'rgba(254, 215, 170, 0.45)', edgeHover ? 1.8 : 1.0);

    // Subtle preview ghost of full PCB circuit (shows operator where design sits before etching)
    const p = state.progress;
    const etchedDist = p < 0.14 ? 0 : p < 0.56 ? ((p - 0.14) / 0.42) * ETCH_DATA.total : ETCH_DATA.total;

    // Draw faint guide outline of planned moats
    sctx.save();
    sctx.lineCap = 'round';
    sctx.lineJoin = 'round';
    for (const seg of ETCH_DATA.segs) {
      const a = project(ox + seg.a[0], BOARD_THICK + 0.25, oz + seg.a[1], b);
      const c = project(ox + seg.b[0], BOARD_THICK + 0.25, oz + seg.b[1], b);
      if (!a.visible || !c.visible) continue;
      if (seg.startLen < etchedDist) {
        // Actively etched! Dark exposed FR-2 phenolic substrate channel!
        const frac = seg.endLen <= etchedDist ? 1 : (etchedDist - seg.startLen) / (seg.len || 1);
        const bx = seg.a[0] + (seg.b[0] - seg.a[0]) * frac;
        const bz = seg.a[1] + (seg.b[1] - seg.a[1]) * frac;
        const cPart = project(ox + bx, BOARD_THICK + 0.25, oz + bz, b);
        sctx.strokeStyle = '#3f2c1b';
        sctx.lineWidth = Math.max(1.4, seg.width * a.scale);
        sctx.beginPath();
        sctx.moveTo(a.x, a.y);
        sctx.lineTo(cPart.x, cPart.y);
        sctx.stroke();
      } else {
        // Unetched faint CAM target preview
        sctx.strokeStyle = 'rgba(254, 2, 2, 0.14)';
        sctx.lineWidth = Math.max(0.7, 0.5 * a.scale);
        sctx.beginPath();
        sctx.moveTo(a.x, a.y);
        sctx.lineTo(c.x, c.y);
        sctx.stroke();
      }
    }

    // Bright copper trace & pad highlights (so the isolated circuit pops cleanly!)
    for (const tr of PCB_TRACES) {
      sctx.strokeStyle = 'rgba(253, 186, 116, 0.42)';
      sctx.beginPath();
      tr.pts.forEach((pt, idx) => {
        const sp = project(ox + pt[0], BOARD_THICK + 0.26, oz + pt[1], b);
        if (idx === 0) {
          sctx.lineWidth = Math.max(1.2, tr.width * 0.72 * sp.scale);
          sctx.moveTo(sp.x, sp.y);
        } else {
          sctx.lineTo(sp.x, sp.y);
        }
      });
      sctx.stroke();
    }

    // Manual freehand laser-etched copper channels drawn by dragging the beam!
    for (const stroke of state.manualEtchStrokes) {
      if (stroke.length < 2) continue;
      sctx.strokeStyle = '#3a2717';
      sctx.beginPath();
      stroke.forEach((pt, idx) => {
        const sp = project(ox + pt.u, BOARD_THICK + 0.27, oz + pt.v, b);
        if (idx === 0) {
          sctx.lineWidth = Math.max(1.6, 1.35 * sp.scale);
          sctx.moveTo(sp.x, sp.y);
        } else {
          sctx.lineTo(sp.x, sp.y);
        }
      });
      sctx.stroke();
    }

    // Through-hole pads & progressive multi-pass laser-drilled holes!
    const drillProgress = p < 0.56 ? 0 : p < 0.84 ? (p - 0.56) / 0.28 : 1;
    for (let i = 0; i < PCB_PADS.length; i++) {
      const pad = PCB_PADS[i];
      const padCenter = project(ox + pad.u, BOARD_THICK + 0.28, oz + pad.v, b);
      if (!padCenter.visible) continue;

      const holeStatus = Math.max(0, Math.min(1, drillProgress * PCB_PADS.length - i));
      const rPx = Math.max(1.5, pad.drill * 0.52 * padCenter.scale);
      const tiltRatio = Math.max(0.32, Math.sin(Math.abs(state.pitch)));

      if (holeStatus > 0.02) {
        // Annular kerf darkening to deep through-hole showing dark bed below!
        sctx.fillStyle = holeStatus > 0.92 ? '#05080f' : (holeStatus > 0.35 ? '#26190e' : '#4a331f');
        sctx.beginPath();
        sctx.ellipse(padCenter.x, padCenter.y, rPx, rPx * tiltRatio, 0, 0, Math.PI * 2);
        sctx.fill();
        sctx.strokeStyle = holeStatus > 0.92 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(192, 132, 252, 0.65)';
        sctx.lineWidth = 1;
        sctx.stroke();
      } else {
        // Un-drilled faint blue drill target (#2366FF)
        sctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
        sctx.lineWidth = 0.9;
        sctx.beginPath();
        sctx.ellipse(padCenter.x, padCenter.y, rPx, rPx * tiltRatio, 0, 0, Math.PI * 2);
        sctx.stroke();
      }
    }

    // Manual laser-drilled craters
    for (const c of state.manualDrillCraters) {
      const pc = project(ox + c.u, BOARD_THICK + 0.28, oz + c.v, b);
      if (!pc.visible) continue;
      const rPx = Math.max(2, c.r * pc.scale);
      const tiltRatio = Math.max(0.32, Math.sin(Math.abs(state.pitch)));
      sctx.fillStyle = c.depthUm > 1350 ? '#05080f' : '#2d1e12';
      sctx.beginPath();
      sctx.ellipse(pc.x, pc.y, rPx, rPx * tiltRatio, 0, 0, Math.PI * 2);
      sctx.fill();
    }

    // Edge.Cuts perimeter cutout trench
    const cutFrac = p < 0.84 ? 0 : (p - 0.84) / 0.16;
    if (cutFrac > 0.01) {
      sctx.strokeStyle = cutFrac > 0.75 ? '#05080f' : '#2b1d10';
      const firstP = project(ox + CUT_CORNERS[0][0], BOARD_THICK + 0.3, oz + CUT_CORNERS[0][1], b);
      sctx.lineWidth = Math.max(1.5, (0.9 + cutFrac * 0.9) * firstP.scale);
      sctx.beginPath();
      CUT_CORNERS.forEach((pt, idx) => {
        const sp = project(ox + pt[0], BOARD_THICK + 0.3, oz + pt[1], b);
        if (idx === 0) sctx.moveTo(sp.x, sp.y); else sctx.lineTo(sp.x, sp.y);
      });
      sctx.stroke();
    } else {
      // Subtle dashed Edge.Cuts blue preview
      sctx.setLineDash([4, 4]);
      sctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
      sctx.lineWidth = 1;
      sctx.beginPath();
      CUT_CORNERS.forEach((pt, idx) => {
        const sp = project(ox + pt[0], BOARD_THICK + 0.3, oz + pt[1], b);
        if (idx === 0) sctx.moveTo(sp.x, sp.y); else sctx.lineTo(sp.x, sp.y);
      });
      sctx.stroke();
      sctx.setLineDash([]);
    }
    sctx.restore();

    // Subtle tactile drag-handle pill on front edge of FR-2 board (to slide board off-center!)
    const gripPt = project(ox, BOARD_THICK + 0.6, oz + hd + 2.2, b);
    if (gripPt.visible) {
      sctx.save();
      sctx.fillStyle = edgeHover ? 'rgba(56, 189, 248, 0.95)' : 'rgba(148, 163, 184, 0.45)';
      sctx.beginPath();
      sctx.roundRect(gripPt.x - 22, gripPt.y - 3, 44, 6, 3);
      sctx.fill();
      sctx.restore();
      registerHitCircle('pcbEdge', gripPt.x, gripPt.y, 24, 5);
    }
  }

  function drawLaserRays(b, yGX, yGY, yFTTop, yFTBot) {
    // 1. Intracavity frequency conversion (IR -> Green -> UV)
    const pIR0 = project(-154, yGX, 0, b);
    const pIR1 = project(-138, yGX, 0, b);
    const pGR1 = project(-122, yGX, 0, b);
    const pUV0 = project(-108, yGX, 0, b);
    const pExpIn = project(-82, yGX, 0, b);
    const pExpOut = project(-52, yGX, 0, b);
    const pGX = project(-4, yGX, 0, b);
    const pGY = project(0, yGY, 0, b);

    // Beam entry offset at F-theta top proportional to galvo deflection
    const fEntryX = state.beamWorldX * 0.14;
    const fEntryZ = state.beamWorldZ * 0.14;
    const pFTIn = project(fEntryX, yFTTop, fEntryZ, b);
    const pFTOut = project(fEntryX * 1.45, yFTBot, fEntryZ * 1.45, b);

    // True focal waist height shifts by zDefocus*3.0 in visual scene space
    const waistY = BOARD_THICK + 0.3 + state.zDefocus * 3.0;
    const pSpot = project(state.beamWorldX, BOARD_THICK + 0.3, state.beamWorldZ, b);

    // Internal cavity colors always glowing when system powered
    drawGlowingBeam(sctx, pIR0, pIR1, 1.5, 5, '#fca5a5', 'rgba(239, 68, 68, 0.32)');
    drawGlowingBeam(sctx, pIR1, pGR1, 1.5, 5, '#86efac', 'rgba(34, 197, 94, 0.35)');
    drawGlowingBeam(sctx, pGR1, pExpIn, 1.4, 5.5, '#f3e8ff', 'rgba(168, 85, 247, 0.42)');

    // Expanding UV beam cone through Galilean expander (Ø2 -> Ø10 mm)
    if (pExpIn.visible && pExpOut.visible) {
      sctx.save();
      const grad = sctx.createLinearGradient(pExpIn.x, pExpIn.y, pExpOut.x, pExpOut.y);
      grad.addColorStop(0, 'rgba(168, 85, 247, 0.48)');
      grad.addColorStop(1, 'rgba(168, 85, 247, 0.24)');
      sctx.fillStyle = grad;
      sctx.beginPath();
      sctx.moveTo(pExpIn.x, pExpIn.y - 2);
      sctx.lineTo(pExpOut.x, pExpOut.y - 6.5);
      sctx.lineTo(pExpOut.x, pExpOut.y + 6.5);
      sctx.lineTo(pExpIn.x, pExpIn.y + 2);
      sctx.closePath();
      sctx.fill();
      sctx.restore();
    }

    if (state.beamMode === 'focus' && !state.manualMode) {
      // Blue LiDAR auto-focus ranging beam from LiDAR pod to FR-2 center
      const pLid = project(40, yFTBot + 3, -5, b);
      drawGlowingBeam(sctx, pLid, pSpot, 1.6, 8, '#e0f2fe', 'rgba(56, 189, 248, 0.45)');
      // Blue ranging dot on board
      if (pSpot.visible) {
        const g = sctx.createRadialGradient(pSpot.x, pSpot.y, 0, pSpot.x, pSpot.y, 14);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, 'rgba(56, 189, 248, 0.9)');
        g.addColorStop(1, 'rgba(56, 189, 248, 0)');
        sctx.fillStyle = g;
        sctx.beginPath();
        sctx.arc(pSpot.x, pSpot.y, 14, 0, Math.PI * 2);
        sctx.fill();
      }
      // Faint standby UV beam to mirrors
      drawGlowingBeam(sctx, pExpOut, pGX, 1.0, 5, 'rgba(233,213,255,0.45)', 'rgba(168,85,247,0.16)');
      drawGlowingBeam(sctx, pGX, pGY, 1.0, 5, 'rgba(233,213,255,0.45)', 'rgba(168,85,247,0.16)');
      return;
    }

    // Active 355 nm UV optical path: Expander -> X-Galvo -> Y-Galvo -> F-Theta -> PCB!
    drawGlowingBeam(sctx, pExpOut, pGX, 2.1, 11, '#f5d0fe', 'rgba(168, 85, 247, 0.34)');
    drawGlowingBeam(sctx, pGX, pGY, 2.1, 11, '#f5d0fe', 'rgba(168, 85, 247, 0.34)');
    drawGlowingBeam(sctx, pGY, pFTIn, 2.0, 10, '#f5d0fe', 'rgba(168, 85, 247, 0.32)');
    drawGlowingBeam(sctx, pFTIn, pFTOut, 1.8, 9, '#e9d5ff', 'rgba(168, 85, 247, 0.28)');

    // Converging UV cone from F-Theta exit lens down to PCB surface!
    if (pFTOut.visible && pSpot.visible) {
      // Draw subtle translucent converging Gaussian envelope
      const lensHalfPx = Math.max(4, 6.5 * pFTOut.scale);
      const defocusSpotPx = Math.max(1.2, (state.spotDiameterUm / 20) * 1.4);
      sctx.save();
      const coneGrad = sctx.createLinearGradient(pFTOut.x, pFTOut.y, pSpot.x, pSpot.y);
      coneGrad.addColorStop(0, 'rgba(168, 85, 247, 0.16)');
      coneGrad.addColorStop(0.75, 'rgba(192, 132, 252, 0.34)');
      coneGrad.addColorStop(1, 'rgba(243, 232, 255, 0.65)');
      sctx.fillStyle = coneGrad;
      sctx.beginPath();
      sctx.moveTo(pFTOut.x - lensHalfPx, pFTOut.y);
      sctx.lineTo(pFTOut.x + lensHalfPx, pFTOut.y);
      sctx.lineTo(pSpot.x + defocusSpotPx, pSpot.y);
      sctx.lineTo(pSpot.x - defocusSpotPx, pSpot.y);
      sctx.closePath();
      sctx.fill();
      sctx.restore();

      // Core beam filament
      drawGlowingBeam(sctx, pFTOut, pSpot, 1.7, 7.5, '#ffffff', 'rgba(192, 132, 252, 0.55)');

      // If defocused significantly, highlight where the floating focal waist actually sits!
      if (Math.abs(state.zDefocus) > 1.8) {
        const pWaist = project(state.beamWorldX, Math.max(-10, waistY), state.beamWorldZ, b);
        if (pWaist.visible) {
          sctx.save();
          sctx.strokeStyle = '#fb923c';
          sctx.lineWidth = 1.4;
          sctx.setLineDash([2, 2]);
          sctx.beginPath();
          sctx.arc(pWaist.x, pWaist.y, 6, 0, Math.PI * 2);
          sctx.stroke();
          sctx.fillStyle = '#fdba74';
          sctx.font = '600 10px Inter, system-ui, sans-serif';
          sctx.fillText('Focal waist', pWaist.x + 10, pWaist.y + 3);
          sctx.restore();
        }
      }
    }

    // Specular Reflection Ray off reflective copper!
    const onBoard = Math.abs(state.beamWorldX - state.boardOffsetX) <= BOARD_W * 0.5 &&
                    Math.abs(state.beamWorldZ - state.boardOffsetZ) <= BOARD_D * 0.5;
    if (onBoard && pSpot.visible) {
      // Incident vector from F-theta exit to spot: (dx, -dy, dz)
      // Specular reflection off horizontal copper flips Y -> (dx, +dy, dz)
      const dx = state.beamWorldX - fEntryX * 1.45;
      const dz = state.beamWorldZ - fEntryZ * 1.45;
      const dy = yFTBot - (BOARD_THICK + 0.3);
      const refEndX = state.beamWorldX + dx * 0.85;
      const refEndZ = state.beamWorldZ + dz * 0.85;
      const refEndY = BOARD_THICK + 0.3 + dy * 0.85;
      const pRefEnd = project(refEndX, refEndY, refEndZ, b);

      if (state.backReflectionRisk > 0.08) {
        // WARNING! Specular ray shoots straight back up into F-Theta optics!
        const pulse = 0.65 + 0.35 * Math.sin(state.time * 14);
        drawGlowingBeam(sctx, pSpot, pFTOut, 2.2, 12,
          `rgba(254, 215, 170, ${pulse})`,
          `rgba(239, 68, 68, ${state.backReflectionRisk * 0.68 * pulse})`
        );
      } else {
        // Safe angled deflection away from optics!
        sctx.save();
        sctx.setLineDash([4, 5]);
        sctx.strokeStyle = 'rgba(52, 211, 153, 0.32)';
        sctx.lineWidth = 1.3;
        sctx.beginPath();
        sctx.moveTo(pSpot.x, pSpot.y);
        sctx.lineTo(pRefEnd.x, pRefEnd.y);
        sctx.stroke();
        sctx.restore();
      }
    }

    // Bright UV plasma contact flare on PCB + interactive grab ring!
    if (pSpot.visible) {
      const flareR = state.fluenceJcm2 > 3.8 ? (state.beamMode === 'drill' ? 16 : 13) : Math.min(24, state.spotDiameterUm * 0.14);
      const flare = sctx.createRadialGradient(pSpot.x, pSpot.y, 0, pSpot.x, pSpot.y, flareR);
      if (state.fluenceJcm2 > 3.8) {
        flare.addColorStop(0, '#ffffff');
        flare.addColorStop(0.28, 'rgba(233, 213, 255, 0.95)');
        flare.addColorStop(0.6, 'rgba(168, 85, 247, 0.45)');
        flare.addColorStop(1, 'rgba(168, 85, 247, 0)');
      } else {
        // Defocused wide dim purple spot (not enough fluence to ablate copper)
        flare.addColorStop(0, 'rgba(216, 180, 254, 0.5)');
        flare.addColorStop(0.65, 'rgba(168, 85, 247, 0.22)');
        flare.addColorStop(1, 'rgba(168, 85, 247, 0)');
      }
      sctx.fillStyle = flare;
      sctx.beginPath();
      sctx.arc(pSpot.x, pSpot.y, flareR, 0, Math.PI * 2);
      sctx.fill();

      // Subtle interactive target reticle when beam is hovered or steered
      if (state.hoveredPart === 'beam' || state.dragAction === 'beam') {
        sctx.strokeStyle = '#e9d5ff';
        sctx.lineWidth = 1.3;
        sctx.beginPath();
        sctx.arc(pSpot.x, pSpot.y, 13, 0, Math.PI * 2);
        sctx.stroke();
      }
      registerHitCircle('beam', pSpot.x, pSpot.y, 20, 6);
    }
  }

  function drawSubtleLabels(b, yGX, yGY, yFTBot) {
    const specs = [
      { id: 'source',   text: '355 nm UV Source', anchor: [-134, yGX + 15, 0],   dx: -16, dy: -22 },
      { id: 'expander', text: '5× Beam Expander', anchor: [-68,  yGX + 12, 0],   dx: 0,   dy: -24 },
      { id: 'galvoX',   text: 'X-Galvo',          anchor: [-4,   yGX + 12, -8],  dx: 14,  dy: -24 },
      { id: 'galvoY',   text: 'Y-Galvo',          anchor: [24,   yGY + 4,  0],   dx: 32,  dy: -6 },
      { id: 'ftheta',   text: 'F-Theta Lens',     anchor: [-22,  yFTBot + 14, 0],dx: -48, dy: 4 },
      { id: 'lidar',    text: 'LiDAR + 48 MP',    anchor: [46,   yFTBot + 16, 0],dx: 44,  dy: -6 },
      { id: 'exhaust',  text: 'Fume Exhaust',     anchor: [124,  66, 0],         dx: 4,   dy: -16 }
    ];

    sctx.save();
    sctx.font = '550 10.5px Inter, system-ui, sans-serif';
    const placed = [];

    for (const lb of specs) {
      const a = project(lb.anchor[0], lb.anchor[1], lb.anchor[2], b);
      if (!a.visible) continue;
      const tw = sctx.measureText(lb.text).width + 14;
      const th = 19;
      let lx = a.x + lb.dx;
      let ly = a.y + lb.dy;
      // Keep inside left-side safe viewport bounds
      const maxX = (W > 960 ? W - 404 : W - 16) - tw * 0.5;
      lx = Math.max(16 + tw * 0.5, Math.min(maxX, lx));
      ly = Math.max(76, Math.min(H - 96, ly));

      // Simple screen-space collision avoidance against previously placed pills
      for (let iter = 0; iter < 5; iter++) {
        for (const prev of placed) {
          const overlapX = Math.abs(lx - prev.x) < (tw + prev.w) * 0.5 + 4;
          const overlapY = Math.abs(ly - prev.y) < (th + prev.h) * 0.5 + 3;
          if (overlapX && overlapY) {
            ly += (ly >= prev.y ? 1 : -1) * (th + 4);
          }
        }
      }
      placed.push({ id: lb.id, text: lb.text, ax: a.x, ay: a.y, x: lx, y: ly, w: tw, h: th });
    }

    for (const p of placed) {
      const active = state.hoveredPart === p.id || state.lockedPart === p.id;
      // Subtle leader line connecting pill to component
      sctx.strokeStyle = active ? 'rgba(216, 180, 254, 0.72)' : 'rgba(148, 163, 184, 0.24)';
      sctx.lineWidth = active ? 1.2 : 0.9;
      sctx.beginPath();
      sctx.moveTo(p.ax, p.ay);
      sctx.lineTo(p.x, p.y);
      sctx.stroke();

      // Clean dark glass pill so label never washes out over bright wireframes
      sctx.fillStyle = active ? 'rgba(26, 18, 44, 0.92)' : 'rgba(7, 11, 19, 0.76)';
      sctx.strokeStyle = active ? 'rgba(192, 132, 252, 0.75)' : 'rgba(148, 163, 184, 0.22)';
      sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.roundRect(p.x - p.w * 0.5, p.y - p.h * 0.5, p.w, p.h, 9);
      sctx.fill();
      sctx.stroke();

      sctx.fillStyle = active ? '#f8fafc' : 'rgba(226, 232, 240, 0.84)';
      sctx.textAlign = 'center';
      sctx.fillText(p.text, p.x, p.y + 3.5);
    }
    sctx.restore();
  }

  // =========================================================================
  // 9. DYNAMIC MICRO-SCALE CROSS-SECTION & SUBSYSTEM DIAGRAMS (Right Panel)
  // =========================================================================
  function getActiveInspectorKey() {
    if (state.hoveredPart && PART_INFO[state.hoveredPart]) return state.hoveredPart;
    if (state.lockedPart && PART_INFO[state.lockedPart]) return state.lockedPart;
    if (Math.abs(state.zDefocus) > 1.8 && state.dragAction === 'focus') return 'focus';
    return state.beamMode; // 'focus' | 'etch' | 'drill' | 'cut'
  }

  function updateInspectorContent() {
    const key = getActiveInspectorKey();

    if (PART_INFO[key]) {
      const info = PART_INFO[key];
      inspectorTag.textContent = info.tag;
      inspectorTitle.textContent = info.title;
      inspectorDesc.innerHTML = info.desc;
    } else if (key === 'focus') {
      inspectorTag.textContent = 'PHASE 01 · LIDAR AUTO-FOCUS';
      inspectorTitle.textContent = 'Gaussian Beam Waist Locking';
      inspectorDesc.innerHTML = 'The LiDAR sensor measures FR-2 surface height and drives the Z-stage so the <strong>20 µm focal waist</strong> sits right on the 35 µm copper foil. Drag the <strong>⇅ Z handle</strong> on the left column to test defocus.';
    } else if (key === 'etch') {
      inspectorTag.textContent = state.manualMode ? 'MANUAL GALVO STEERING · ETCH' : 'PHASE 02 · ISOLATION ETCHING';
      inspectorTitle.textContent = '355 nm Cold Copper Ablation';
      inspectorDesc.innerHTML = 'Galvo mirrors zip the <strong>20 µm UV spot</strong> across a <strong>0.55 mm isolation moat</strong> (<code>FR2 Traces</code>). High-energy UV photons vaporize just the <strong>35 µm copper foil</strong> cleanly without charring the FR-2 paper core. <em>Hold beam still on board to drill!</em>';
    } else if (key === 'drill') {
      inspectorTag.textContent = state.manualMode ? 'MANUAL GALVO STEERING · DRILL' : 'PHASE 03 · LASER DRILLING';
      inspectorTitle.textContent = 'Multi-Pass Helical Trepanning';
      inspectorDesc.innerHTML = 'A 20 µm beam does not blast a 1 mm hole in one shot. Instead, the galvos orbit rapidly around the hole perimeter (<strong>trepanning</strong>) for 20+ passes—cutting copper first, then deepening an annular trench through <strong>1.5 mm FR-2</strong> until the center slug drops out.';
    } else {
      inspectorTag.textContent = 'PHASE 04 · BOARD CUTOUT';
      inspectorTitle.textContent = 'Perimeter Multi-Pass Cut (Edge.Cuts)';
      inspectorDesc.innerHTML = 'Using the <code>FR2 Cut</code> preset, the galvo mirrors trace multiple high-fluence passes around the board perimeter, slicing through both copper foil and FR-2 substrate cleanly so the finished PCB frees itself from the 100 × 75 mm blank.';
    }

    inspectorEl.classList.toggle('locked', Boolean(state.lockedPart));
    inspectorLock.textContent = state.lockedPart ? 'Pinned · click to release' : (state.manualMode ? 'Manual beam · dbl-click PCB' : 'Hover parts to inspect');
    inspectorLock.title = state.lockedPart ? 'Click to release pinned subsystem' : '';

    // Update live physics telemetry strip
    const reflClass = state.backReflectionRisk > 0.25 ? 'danger' : (state.incidenceDeg > 11 ? 'warn' : 'ok');
    const spotClass = state.spotDiameterUm > 45 ? 'warn' : 'uv';
    telemetryGrid.innerHTML = `
      <div class="metric">
        <span class="metric-k">Galvo θx / θy</span>
        <span class="metric-v cyan">${state.mirrorXDeg >= 0 ? '+' : ''}${state.mirrorXDeg.toFixed(1)}° / ${state.mirrorYDeg >= 0 ? '+' : ''}${state.mirrorYDeg.toFixed(1)}°</span>
      </div>
      <div class="metric">
        <span class="metric-k">Spot Ø / Fluence</span>
        <span class="metric-v ${spotClass}">${Math.round(state.spotDiameterUm)} µm · ${state.fluenceJcm2.toFixed(1)} J/cm²</span>
      </div>
      <div class="metric">
        <span class="metric-k">${state.beamMode === 'drill' ? 'Pass / Depth' : 'Incidence Angle'}</span>
        <span class="metric-v ${state.beamMode === 'drill' ? 'copper' : reflClass}">
          ${state.beamMode === 'drill'
            ? `#${state.activeDrillPass} · ${state.activeDepthUm} µm`
            : `${state.incidenceDeg.toFixed(1)}° ${state.backReflectionRisk > 0.25 ? '⚠' : '✓'}`}
        </span>
      </div>
    `;

    // Update dynamic optical alerts (only shown when relevant!)
    if (state.backReflectionRisk > 0.25) {
      opticsAlert.className = 'optics-alert danger visible';
      opticsAlert.innerHTML = '<strong>Specular Back-Reflection Risk!</strong> Copper at dead center (0, 0) reflects 355 nm UV straight back into the F-Theta lens. Drag the FR-2 board slightly off-center toward the exhaust.';
    } else if (Math.abs(state.zDefocus) > 2.2) {
      opticsAlert.className = 'optics-alert warn visible';
      opticsAlert.innerHTML = `<strong>Out of Focus (${state.zDefocus > 0 ? '+' : ''}${state.zDefocus.toFixed(1)} mm)</strong> — Spot widened to ${Math.round(state.spotDiameterUm)} µm. Peak fluence (${state.fluenceJcm2.toFixed(1)} J/cm²) dropped below copper ablation threshold. Double-click ⇅ Z to re-lock LiDAR focus.`;
    } else if (Math.abs(state.boardOffsetX) > 48) {
      opticsAlert.className = 'optics-alert info visible';
      opticsAlert.innerHTML = `<strong>Steep Edge Incidence (${state.incidenceDeg.toFixed(1)}°)</strong> — Far from optical axis, the tilted beam elongates into an oval and can fail to cut all the way through 1.5 mm FR-2.`;
    } else {
      opticsAlert.className = 'optics-alert';
    }

    drawMicroDiagram(key);
  }

  function drawMicroDiagram(key) {
    const mw = 360, mh = 196;
    mctx.clearRect(0, 0, mw, mh);

    // Subtle dark optical grid backdrop
    mctx.fillStyle = '#070b13';
    mctx.fillRect(0, 0, mw, mh);
    mctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    mctx.lineWidth = 1;
    for (let x = 20; x < mw; x += 24) {
      mctx.beginPath(); mctx.moveTo(x, 0); mctx.lineTo(x, mh); mctx.stroke();
    }
    for (let y = 20; y < mh; y += 24) {
      mctx.beginPath(); mctx.moveTo(0, y); mctx.lineTo(mw, y); mctx.stroke();
    }

    if (key === 'source') {
      drawMicroSource(mw, mh);
    } else if (key === 'expander') {
      drawMicroExpander(mw, mh);
    } else if (key === 'galvoX' || key === 'galvoY') {
      drawMicroGalvo(mw, mh, key === 'galvoX');
    } else if (key === 'ftheta') {
      drawMicroFTheta(mw, mh);
    } else if (key === 'lidar') {
      drawMicroLidar(mw, mh);
    } else if (key === 'exhaust' || key === 'pcbEdge') {
      drawMicroReflectionSafety(mw, mh);
    } else if (key === 'focus' || key === 'focusCollar') {
      drawMicroFocusWaist(mw, mh);
    } else if (key === 'drill') {
      drawMicroTrepanningCrossSection(mw, mh);
    } else if (key === 'cut') {
      drawMicroCutCrossSection(mw, mh);
    } else {
      drawMicroEtchCrossSection(mw, mh);
    }
  }

  // --- Micro Diagram 1: 35 µm Copper Isolation Ablation Cross-Section ---
  function drawMicroEtchCrossSection(w, h) {
    const cuTop = 94, cuBot = 112, frBot = 166;
    const moatL = 122, moatR = 238;

    // FR-2 phenolic substrate
    mctx.fillStyle = '#5c4129';
    mctx.fillRect(16, cuBot, w - 32, frBot - cuBot);
    // Subtle paper-fiber texture in FR-2
    mctx.strokeStyle = 'rgba(255, 228, 196, 0.08)';
    for (let y = cuBot + 8; y < frBot; y += 9) {
      mctx.beginPath(); mctx.moveTo(16, y); mctx.lineTo(w - 16, y); mctx.stroke();
    }

    // Left & Right intact Copper traces (35 µm)
    const cg = mctx.createLinearGradient(0, cuTop, 0, cuBot);
    cg.addColorStop(0, '#f59e6b');
    cg.addColorStop(1, '#b4532a');
    mctx.fillStyle = cg;
    mctx.fillRect(16, cuTop, moatL - 16, cuBot - cuTop);
    mctx.fillRect(moatR, cuTop, w - 16 - moatR, cuBot - cuTop);

    // Animated UV scanning beam sweeping across the 0.55 mm isolation moat
    const sweep = (Math.sin(state.time * 4.2) * 0.5 + 0.5);
    const beamX = moatL + 8 + sweep * (moatR - moatL - 16);
    const tiltOffset = Math.max(-24, Math.min(24, state.beamWorldX * 0.45));
    const spotPx = Math.max(4, Math.min(28, (state.spotDiameterUm / 20) * 4.5));

    // Remaining un-etched copper right of scan pass (shows live progressive clearing)
    const remainingX = Math.min(moatR, beamX + 4);
    if (state.fluenceJcm2 > 3.8 && remainingX < moatR - 4) {
      mctx.fillStyle = 'rgba(217, 119, 69, 0.35)';
      mctx.fillRect(remainingX, cuTop + 4, moatR - remainingX, cuBot - cuTop - 4);
    }

    // Converging UV beam cone
    const bg = mctx.createLinearGradient(beamX - tiltOffset, 6, beamX, cuBot);
    bg.addColorStop(0, 'rgba(168, 85, 247, 0.14)');
    bg.addColorStop(0.85, 'rgba(192, 132, 252, 0.45)');
    bg.addColorStop(1, 'rgba(255, 255, 255, 0.92)');
    mctx.fillStyle = bg;
    mctx.beginPath();
    mctx.moveTo(beamX - tiltOffset - 16, 6);
    mctx.lineTo(beamX - tiltOffset + 16, 6);
    mctx.lineTo(beamX + spotPx * 0.5, cuBot);
    mctx.lineTo(beamX - spotPx * 0.5, cuBot);
    mctx.closePath();
    mctx.fill();

    // Vaporized cold-ablation plasma plume drifting right toward exhaust
    if (state.fluenceJcm2 > 3.8) {
      for (let i = 0; i < 6; i++) {
        const pt = ((state.time * 2.2 + i * 0.17) % 1);
        const px = beamX + pt * 36;
        const py = cuBot - 2 - pt * 46;
        mctx.fillStyle = `rgba(216, 180, 254, ${(1 - pt) * 0.65})`;
        mctx.beginPath();
        mctx.arc(px, py, 2 + pt * 3.5, 0, Math.PI * 2);
        mctx.fill();
      }
      // Micro spark core
      mctx.fillStyle = '#ffffff';
      mctx.beginPath();
      mctx.arc(beamX, cuBot - 2, 3.5, 0, Math.PI * 2);
      mctx.fill();
    }

    // Annotations
    mctx.font = '600 10px Inter, system-ui, sans-serif';
    mctx.fillStyle = '#fed7aa';
    mctx.fillText('35 µm Cu Trace', 24, cuTop - 6);
    mctx.fillText('35 µm Cu Pad', moatR + 10, cuTop - 6);
    mctx.fillStyle = 'rgba(7, 11, 19, 0.82)';
    mctx.beginPath();
    mctx.roundRect(w * 0.5 - 102, 6, 204, 18, 6);
    mctx.fill();
    mctx.fillStyle = '#d8b4fe';
    mctx.textAlign = 'center';
    mctx.fillText('0.55 mm Isolation Moat (FR2 Traces)', w * 0.5, 18);
    mctx.fillStyle = '#cbd5e1';
    mctx.fillText('FR-2 Phenolic Paper (1.5 mm) — Intact', w * 0.5, frBot - 18);
    mctx.fillStyle = '#38bdf8';
    mctx.font = '500 9.5px Inter, system-ui, sans-serif';
    mctx.fillText('Exhaust pulls vapor →', w - 68, 52);
    mctx.textAlign = 'left';
  }

  // --- Micro Diagram 2: Multi-Pass Helical Trepanning Drilling Cross-Section ---
  function drawMicroTrepanningCrossSection(w, h) {
    const cuTop = 58, cuBot = 70, frBot = 152;
    const holeL = 132, holeR = 228;
    const depthFrac = Math.max(0.05, Math.min(1, state.activeDepthUm / 1535));
    const kerfY = cuTop + depthFrac * (frBot - cuTop);

    // Black bed fins beneath PCB
    mctx.fillStyle = '#1e293b';
    mctx.fillRect(24, frBot + 4, 58, 22);
    mctx.fillRect(w - 82, frBot + 4, 58, 22);

    // Outer FR-2 & Copper walls
    mctx.fillStyle = '#5c4129';
    mctx.fillRect(16, cuBot, holeL - 16, frBot - cuBot);
    mctx.fillRect(holeR, cuBot, w - 16 - holeR, frBot - cuBot);
    mctx.fillStyle = '#e08654';
    mctx.fillRect(16, cuTop, holeL - 16, cuBot - cuTop);
    mctx.fillRect(holeR, cuTop, w - 16 - holeR, cuBot - cuTop);

    // Center FR-2 slug being trepanned out! Drops down when depthFrac > 0.94!
    const slugDrop = depthFrac > 0.94 ? ((depthFrac - 0.94) / 0.06) * 28 : 0;
    const kerfW = 11;
    // Center island copper + FR-2
    mctx.fillStyle = '#5c4129';
    mctx.fillRect(holeL + kerfW, cuBot + slugDrop, (holeR - holeL) - kerfW * 2, frBot - cuBot);
    mctx.fillStyle = '#d97745';
    mctx.fillRect(holeL + kerfW, cuTop + slugDrop, (holeR - holeL) - kerfW * 2, cuBot - cuTop);

    // Un-cut FR-2 bridge below the annular trench until final pass breaks through
    if (depthFrac < 0.95) {
      mctx.fillStyle = '#5c4129';
      mctx.fillRect(holeL, kerfY, kerfW, frBot - kerfY);
      mctx.fillRect(holeR - kerfW, kerfY, kerfW, frBot - kerfY);
    }

    // Active trepanning laser beam alternating left/right wall (projected circular orbit!)
    const orbitSin = Math.sin(state.time * 12);
    const beamX = (holeL + holeR) * 0.5 + orbitSin * ((holeR - holeL) * 0.5 - kerfW * 0.5);
    const hitY = Math.abs(orbitSin) > 0.65 ? kerfY : cuTop + 4;

    // Dotted helical orbit indicator at top of hole
    mctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    mctx.lineWidth = 1.2;
    mctx.beginPath();
    mctx.ellipse((holeL + holeR) * 0.5, cuTop - 8, (holeR - holeL) * 0.45, 7, 0, 0, Math.PI * 2);
    mctx.stroke();

    // Converging UV laser beam
    const bg = mctx.createLinearGradient(beamX, 4, beamX, hitY);
    bg.addColorStop(0, 'rgba(168, 85, 247, 0.16)');
    bg.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
    mctx.fillStyle = bg;
    mctx.beginPath();
    mctx.moveTo(beamX - 9, 4);
    mctx.lineTo(beamX + 9, 4);
    mctx.lineTo(beamX + 2.5, hitY);
    mctx.lineTo(beamX - 2.5, hitY);
    mctx.closePath();
    mctx.fill();

    // Glowing plasma dot at kerf bottom
    mctx.fillStyle = '#fef08a';
    mctx.beginPath();
    mctx.arc(beamX, hitY, 3.2, 0, Math.PI * 2);
    mctx.fill();

    // Labels
    mctx.font = '600 10px Inter, system-ui, sans-serif';
    mctx.fillStyle = '#38bdf8';
    mctx.textAlign = 'center';
    mctx.fillText(`Helical Trepanning · Pass ${state.activeDrillPass} / ${state.activeDrillMaxPasses}`, w * 0.5, 20);
    mctx.fillStyle = '#e2e8f0';
    mctx.fillText(depthFrac > 0.94 ? 'Center slug drops between bed fins!' : `Annular kerf depth: ${state.activeDepthUm} / 1535 µm`, w * 0.5, h - 10);
    mctx.textAlign = 'left';
    mctx.fillStyle = '#fed7aa';
    mctx.fillText('Cu', 22, cuTop - 5);
    mctx.fillStyle = '#cbd5e1';
    mctx.fillText('FR-2', 22, 114);
  }

  // --- Micro Diagram 3: Focus Waist & Fluence Threshold ---
  function drawMicroFocusWaist(w, h) {
    const copperY = 126;
    // Copper + FR-2
    mctx.fillStyle = '#5c4129';
    mctx.fillRect(20, copperY + 10, w - 40, 44);
    mctx.fillStyle = '#e08654';
    mctx.fillRect(20, copperY, w - 40, 10);

    // Gaussian waist center shifts vertically with state.zDefocus!
    const waistY = copperY - state.zDefocus * 5.2;
    const cx = w * 0.44;
    const zR = 26;
    const w0 = 3.2;

    // Draw hyperbolic Gaussian envelope
    mctx.fillStyle = 'rgba(168, 85, 247, 0.28)';
    mctx.strokeStyle = '#c084fc';
    mctx.lineWidth = 1.5;
    mctx.beginPath();
    for (let y = 12; y <= h - 14; y += 3) {
      const dz = (y - waistY) / zR;
      const hw = w0 * Math.sqrt(1 + dz * dz);
      if (y === 12) mctx.moveTo(cx - hw, y); else mctx.lineTo(cx - hw, y);
    }
    for (let y = h - 14; y >= 12; y -= 3) {
      const dz = (y - waistY) / zR;
      const hw = w0 * Math.sqrt(1 + dz * dz);
      mctx.lineTo(cx + hw, y);
    }
    mctx.closePath();
    mctx.fill();
    mctx.stroke();

    // Dashed focal waist plane line
    mctx.strokeStyle = '#38bdf8';
    mctx.setLineDash([4, 3]);
    mctx.beginPath();
    mctx.moveTo(36, waistY);
    mctx.lineTo(w - 110, waistY);
    mctx.stroke();
    mctx.setLineDash([]);

    // Fluence meter bar on right
    const barX = w - 82, barY = 28, barW = 24, barH = 124;
    mctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    mctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
    mctx.fillRect(barX, barY, barW, barH);
    mctx.strokeRect(barX, barY, barW, barH);
    const flFrac = Math.min(1, state.fluenceJcm2 / 18);
    const ablateOk = state.fluenceJcm2 > 3.8;
    mctx.fillStyle = ablateOk ? '#34d399' : '#f87171';
    mctx.fillRect(barX + 2, barY + barH * (1 - flFrac), barW - 4, barH * flFrac);

    // Threshold line
    const thY = barY + barH * (1 - 3.8 / 18);
    mctx.strokeStyle = '#fbbf24';
    mctx.beginPath(); mctx.moveTo(barX - 6, thY); mctx.lineTo(barX + barW + 6, thY); mctx.stroke();

    mctx.font = '600 10px Inter, system-ui, sans-serif';
    mctx.fillStyle = '#38bdf8';
    mctx.fillText('Waist (20 µm)', 26, Math.max(22, Math.min(copperY - 7, waistY - 6)));
    mctx.fillStyle = '#fed7aa';
    mctx.fillText('Cu / FR-2 Surface', 26, copperY + 24);
    mctx.fillStyle = '#e2e8f0';
    mctx.textAlign = 'center';
    mctx.fillText('Fluence', barX + barW * 0.5, 20);
    mctx.fillStyle = ablateOk ? '#34d399' : '#f87171';
    mctx.fillText(ablateOk ? 'ABLATES' : 'TOO WEAK', barX + barW * 0.5, barY + barH + 16);
    mctx.textAlign = 'left';
  }

  // --- Micro Diagram 4: Perimeter Cutout ---
  function drawMicroCutCrossSection(w, h) {
    const cuTop = 58, cuBot = 70, frBot = 152;
    const cutFrac = state.progress >= 0.84 ? (state.progress - 0.84) / 0.16 : 0.7;
    const trenchY = cuTop + cutFrac * (frBot - cuTop);
    const cx = w * 0.5;

    mctx.fillStyle = '#5c4129';
    mctx.fillRect(20, cuBot, cx - 28, frBot - cuBot);
    mctx.fillRect(cx + 8, cuBot, w - 20 - (cx + 8), frBot - cuBot);
    mctx.fillStyle = '#e08654';
    mctx.fillRect(20, cuTop, cx - 28, cuBot - cuTop);
    mctx.fillRect(cx + 8, cuTop, w - 20 - (cx + 8), cuBot - cuTop);

    if (cutFrac < 0.96) {
      mctx.fillStyle = '#5c4129';
      mctx.fillRect(cx - 8, trenchY, 16, frBot - trenchY);
    }

    // Beam in kerf
    mctx.fillStyle = 'rgba(192, 132, 252, 0.5)';
    mctx.beginPath();
    mctx.moveTo(cx - 10, 10); mctx.lineTo(cx + 10, 10);
    mctx.lineTo(cx + 3, trenchY); mctx.lineTo(cx - 3, trenchY);
    mctx.closePath(); mctx.fill();
    mctx.fillStyle = '#ffffff';
    mctx.beginPath(); mctx.arc(cx, trenchY, 3.2, 0, Math.PI * 2); mctx.fill();

    mctx.font = '600 10px Inter, system-ui, sans-serif';
    mctx.fillStyle = '#d8b4fe';
    mctx.textAlign = 'center';
    mctx.fillText('Edge.Cuts Multi-Pass Cut (FR2 Cut)', cx, 24);
    mctx.fillStyle = '#cbd5e1';
    mctx.fillText('Finished PCB', 76, 114);
    mctx.fillText('Waste FR-2 Margin', w - 78, 114);
    mctx.textAlign = 'left';
  }

  // --- Micro Diagram 5: 355 nm THG Frequency Tripling ---
  function drawMicroSource(w, h) {
    const cy = 78;
    const stages = [
      { x: 26,  w: 44, label: '808 nm', sub: 'Pump', col: '#ef4444' },
      { x: 96,  w: 50, label: '1064 nm', sub: 'Nd:YVO₄', col: '#f97316' },
      { x: 172, w: 48, label: '532 nm', sub: 'SHG (2×)', col: '#22c55e' },
      { x: 246, w: 48, label: '355 nm', sub: 'THG (3×)', col: '#a855f7' }
    ];
    // Animated beam pulse traveling across stages
    const pulseX = 26 + ((state.time * 130) % (w - 50));

    // Draw connecting beam segments + traveling photon packet BEHIND crystal boxes
    for (let i = 0; i < stages.length; i++) {
      const s = stages[i];
      const nextX = i < stages.length - 1 ? stages[i + 1].x : w - 18;
      mctx.strokeStyle = s.col;
      mctx.lineWidth = 3.5;
      mctx.beginPath();
      mctx.moveTo(s.x + s.w, cy);
      mctx.lineTo(nextX, cy);
      mctx.stroke();
    }
    mctx.fillStyle = '#ffffff';
    mctx.beginPath();
    mctx.arc(pulseX, cy, 3.8, 0, Math.PI * 2);
    mctx.fill();

    // Draw crystal boxes cleanly on top so text stays crisp
    for (let i = 0; i < stages.length; i++) {
      const s = stages[i];
      mctx.fillStyle = '#0c1322';
      mctx.strokeStyle = s.col;
      mctx.lineWidth = 1.6;
      mctx.beginPath();
      mctx.roundRect(s.x, cy - 22, s.w, 44, 6);
      mctx.fill();
      mctx.stroke();

      mctx.fillStyle = '#f8fafc';
      mctx.font = '600 9.5px Inter, system-ui, sans-serif';
      mctx.textAlign = 'center';
      mctx.fillText(s.label, s.x + s.w * 0.5, cy - 2);
      mctx.fillStyle = '#94a3b8';
      mctx.font = '500 8.5px Inter, system-ui, sans-serif';
      mctx.fillText(s.sub, s.x + s.w * 0.5, cy + 12);
    }

    // Photon Energy Comparison Bar (Cold UV vs Thermal IR)
    mctx.textAlign = 'left';
    mctx.font = '600 9.5px Inter, system-ui, sans-serif';
    mctx.fillStyle = '#d8b4fe';
    mctx.fillText('355 nm UV · 3.49 eV  (Direct Cold Bond Breaking)', 26, 134);
    mctx.fillStyle = '#a855f7';
    mctx.fillRect(26, 140, 278, 8);
    mctx.fillStyle = '#94a3b8';
    mctx.fillText('1064 nm IR · 1.16 eV  (Thermal Melting / Heat Zone)', 26, 168);
    mctx.fillStyle = '#f97316';
    mctx.fillRect(26, 174, 92, 8);
  }

  // --- Micro Diagram 6: Beam Expander ---
  function drawMicroExpander(w, h) {
    const cy = 92;
    const x1 = 104, x2 = 226;
    // Narrow input beam (Ø2 mm) -> expanding -> wide output beam (Ø10 mm)
    mctx.fillStyle = 'rgba(168, 85, 247, 0.34)';
    mctx.fillRect(18, cy - 6, x1 - 18, 12);
    mctx.beginPath();
    mctx.moveTo(x1, cy - 6); mctx.lineTo(x2, cy - 28);
    mctx.lineTo(x2, cy + 28); mctx.lineTo(x1, cy + 6);
    mctx.closePath(); mctx.fill();
    mctx.fillRect(x2, cy - 28, w - 18 - x2, 56);

    // Concave entrance lens
    mctx.strokeStyle = '#7dd3fc';
    mctx.fillStyle = 'rgba(125, 211, 252, 0.25)';
    mctx.lineWidth = 1.6;
    mctx.beginPath();
    mctx.moveTo(x1 - 5, cy - 16); mctx.quadraticCurveTo(x1 + 1, cy, x1 - 5, cy + 16);
    mctx.lineTo(x1 + 5, cy + 16); mctx.quadraticCurveTo(x1 - 1, cy, x1 + 5, cy - 16);
    mctx.closePath(); mctx.fill(); mctx.stroke();

    // Convex exit lens
    mctx.beginPath();
    mctx.moveTo(x2, cy - 36); mctx.quadraticCurveTo(x2 + 12, cy, x2, cy + 36);
    mctx.quadraticCurveTo(x2 - 12, cy, x2, cy - 36);
    mctx.fill(); mctx.stroke();

    mctx.font = '600 10px Inter, system-ui, sans-serif';
    mctx.fillStyle = '#e2e8f0';
    mctx.textAlign = 'center';
    mctx.fillText('Ø 2 mm', 58, cy - 14);
    mctx.fillText('Ø 10 mm Collimated (5×)', 294, cy - 36);
    mctx.fillStyle = '#d8b4fe';
    mctx.fillText('Smaller focused spot:  d_spot ≈ 4·λ·f / (π·D)  →  20 µm', w * 0.5, h - 16);
    mctx.textAlign = 'left';
  }

  // --- Micro Diagram 7: Galvo Mirror 2× Optical Angle Doubling ---
  function drawMicroGalvo(w, h, isX) {
    const cx = 148, cy = 104;
    const deg = isX ? state.mirrorXDeg : state.mirrorYDeg;
    const mRad = (deg * 2.2) * Math.PI / 180;

    // Galvo servo rotor ring
    mctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    mctx.lineWidth = 2;
    mctx.beginPath();
    mctx.arc(cx, cy, 42, 0, Math.PI * 2);
    mctx.stroke();

    // Incoming horizontal beam
    mctx.strokeStyle = '#c084fc';
    mctx.lineWidth = 2.6;
    mctx.beginPath(); mctx.moveTo(22, cy); mctx.lineTo(cx, cy); mctx.stroke();

    // Nominal 90° reference ray (dashed)
    mctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    mctx.setLineDash([4, 4]);
    mctx.lineWidth = 1.2;
    mctx.beginPath(); mctx.moveTo(cx, cy); mctx.lineTo(cx, 182); mctx.stroke();
    mctx.setLineDash([]);

    // Deflected ray at 2 * mirror angle!
    const outAng = Math.PI * 0.5 + 2 * mRad;
    const ox = cx + Math.cos(outAng) * 76;
    const oy = cy + Math.sin(outAng) * 76;
    mctx.strokeStyle = '#e9d5ff';
    mctx.lineWidth = 3;
    mctx.beginPath(); mctx.moveTo(cx, cy); mctx.lineTo(ox, oy); mctx.stroke();

    // Rotating mirror plate
    const mirAng = -Math.PI * 0.25 + mRad;
    mctx.strokeStyle = '#7dd3fc';
    mctx.lineWidth = 5;
    mctx.beginPath();
    mctx.moveTo(cx - Math.cos(mirAng) * 28, cy - Math.sin(mirAng) * 28);
    mctx.lineTo(cx + Math.cos(mirAng) * 28, cy + Math.sin(mirAng) * 28);
    mctx.stroke();

    // Live angle readouts
    mctx.font = '600 10.5px Inter, system-ui, sans-serif';
    mctx.fillStyle = '#7dd3fc';
    mctx.fillText(`Mirror Δθ: ${deg >= 0 ? '+' : ''}${deg.toFixed(2)}°`, 210, 62);
    mctx.fillStyle = '#d8b4fe';
    mctx.fillText(`Beam 2·Δθ: ${deg >= 0 ? '+' : ''}${(deg * 2).toFixed(2)}°`, 210, 82);
    mctx.fillStyle = '#94a3b8';
    mctx.font = '500 9.5px Inter, system-ui, sans-serif';
    mctx.fillText('Optical lever doubles', 210, 112);
    mctx.fillText('deflection speed with', 210, 126);
    mctx.fillText('tiny rotor inertia.', 210, 140);
  }

  // --- Micro Diagram 8: F-Theta Flat Field vs Curved Spherical Lens ---
  function drawMicroFTheta(w, h) {
    const cx = w * 0.5, lensY = 48, bedY = 148;

    // Multi-element F-Theta glass icon
    mctx.fillStyle = 'rgba(125, 211, 252, 0.22)';
    mctx.strokeStyle = '#7dd3fc';
    mctx.lineWidth = 1.5;
    mctx.beginPath();
    mctx.roundRect(cx - 56, lensY - 12, 112, 24, 10);
    mctx.fill(); mctx.stroke();

    // Flat PCB copper plane
    mctx.fillStyle = '#e08654';
    mctx.fillRect(36, bedY, w - 72, 8);

    // Curved spherical-lens focal arc (dashed amber warning — blurry edges!)
    mctx.strokeStyle = 'rgba(251, 146, 60, 0.65)';
    mctx.setLineDash([4, 3]);
    mctx.lineWidth = 1.4;
    mctx.beginPath();
    mctx.moveTo(46, bedY - 26);
    mctx.quadraticCurveTo(cx, bedY + 26, w - 46, bedY - 26);
    mctx.stroke();
    mctx.setLineDash([]);

    // Fan of rays landing sharply on flat plane (x = f * theta)
    const offsets = [-115, -58, 0, 58, 115];
    for (const dx of offsets) {
      const topX = cx + dx * 0.34;
      mctx.strokeStyle = 'rgba(192, 132, 252, 0.72)';
      mctx.lineWidth = 1.5;
      mctx.beginPath();
      mctx.moveTo(topX, lensY + 12);
      mctx.lineTo(cx + dx, bedY);
      mctx.stroke();
      mctx.fillStyle = '#ffffff';
      mctx.beginPath();
      mctx.arc(cx + dx, bedY, 2.4, 0, Math.PI * 2);
      mctx.fill();
    }

    mctx.font = '600 9.5px Inter, system-ui, sans-serif';
    mctx.textAlign = 'center';
    mctx.fillStyle = '#7dd3fc';
    mctx.fillText('Multi-Element F-Theta Lens  (x = f · θ)', cx, 22);
    mctx.fillStyle = 'rgba(7, 11, 19, 0.82)';
    mctx.beginPath();
    mctx.roundRect(cx - 82, bedY - 40, 164, 16, 5);
    mctx.fill();
    mctx.fillStyle = '#fb923c';
    mctx.fillText('Standard lens (curved focus)', cx, bedY - 29);
    mctx.fillStyle = '#34d399';
    mctx.fillText('F-Theta Flat Focal Plane across 200 × 200 mm', cx, h - 14);
    mctx.textAlign = 'left';
  }

  // --- Micro Diagram 9: Dual 48 MP Cameras & LiDAR Ranging ---
  function drawMicroLidar(w, h) {
    const cx = w * 0.5, bedY = 148;
    mctx.fillStyle = '#5c4129'; mctx.fillRect(58, bedY, w - 116, 16);
    mctx.fillStyle = '#e08654'; mctx.fillRect(58, bedY - 4, w - 116, 4);

    // Left & right 48MP cameras + center LiDAR
    mctx.fillStyle = '#1e293b'; mctx.strokeStyle = '#38bdf8'; mctx.lineWidth = 1.3;
    mctx.fillRect(cx - 84, 24, 34, 18); mctx.strokeRect(cx - 84, 24, 34, 18);
    mctx.fillRect(cx + 50, 24, 34, 18); mctx.strokeRect(cx + 50, 24, 34, 18);
    mctx.fillStyle = '#0284c7';
    mctx.fillRect(cx - 18, 22, 36, 20);

    // Camera FOV cones
    mctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
    mctx.beginPath(); mctx.moveTo(cx - 67, 42); mctx.lineTo(58, bedY - 4); mctx.lineTo(w - 58, bedY - 4); mctx.closePath(); mctx.fill();
    mctx.beginPath(); mctx.moveTo(cx + 67, 42); mctx.lineTo(58, bedY - 4); mctx.lineTo(w - 58, bedY - 4); mctx.closePath(); mctx.fill();

    // Animated LiDAR ToF pulse going down and bouncing back up
    const tof = (state.time * 1.4) % 1;
    const py = tof < 0.5 ? 42 + (tof * 2) * (bedY - 46) : bedY - 4 - ((tof - 0.5) * 2) * (bedY - 46);
    mctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
    mctx.lineWidth = 2;
    mctx.beginPath(); mctx.moveTo(cx, 42); mctx.lineTo(cx, bedY - 4); mctx.stroke();
    mctx.fillStyle = '#ffffff';
    mctx.beginPath(); mctx.arc(cx, py, 3.8, 0, Math.PI * 2); mctx.fill();

    mctx.font = '600 9.5px Inter, system-ui, sans-serif';
    mctx.textAlign = 'center';
    mctx.fillStyle = '#e0f2fe';
    mctx.fillText('LiDAR Z-Ranging Pulse (Blue Dot)', cx, 16);
    mctx.fillStyle = '#94a3b8';
    mctx.fillText('Measures FR-2 height → locks 20 µm focal plane', cx, h - 10);
    mctx.textAlign = 'left';
  }

  // --- Micro Diagram 10: Off-Center Specular Back-Reflection Safety ---
  function drawMicroReflectionSafety(w, h) {
    const lensX = w * 0.42, lensY = 34, bedY = 148;
    // F-theta lens barrel
    mctx.fillStyle = 'rgba(125, 211, 252, 0.22)';
    mctx.strokeStyle = '#7dd3fc';
    mctx.fillRect(lensX - 28, lensY - 10, 56, 16);
    mctx.strokeRect(lensX - 28, lensY - 10, 56, 16);

    // Exhaust duct on right
    mctx.fillStyle = '#1e293b';
    mctx.strokeStyle = '#38bdf8';
    mctx.fillRect(w - 30, 74, 18, 78);
    mctx.strokeRect(w - 30, 74, 18, 78);

    // PCB position live-linked to state.boardOffsetX!
    const pcbCenterX = lensX + state.boardOffsetX * 1.45;
    mctx.fillStyle = '#5c4129';
    mctx.fillRect(pcbCenterX - 42, bedY, 84, 12);
    mctx.fillStyle = '#e08654';
    mctx.fillRect(pcbCenterX - 42, bedY - 4, 84, 4);

    // Incident UV ray from lens to PCB center
    const hitX = Math.max(40, Math.min(w - 44, lensX + state.beamWorldX * 1.45));
    mctx.strokeStyle = '#c084fc';
    mctx.lineWidth = 2.2;
    mctx.beginPath(); mctx.moveTo(lensX, lensY + 6); mctx.lineTo(hitX, bedY - 4); mctx.stroke();

    // Reflected specular ray!
    const dx = hitX - lensX;
    const danger = state.backReflectionRisk > 0.2;
    mctx.strokeStyle = danger ? '#ef4444' : '#34d399';
    mctx.lineWidth = danger ? 2.6 : 1.8;
    mctx.setLineDash(danger ? [] : [4, 3]);
    mctx.beginPath();
    mctx.moveTo(hitX, bedY - 4);
    mctx.lineTo(hitX + dx * 0.95, lensY + 8);
    mctx.stroke();
    mctx.setLineDash([]);

    mctx.font = '600 10px Inter, system-ui, sans-serif';
    mctx.textAlign = 'center';
    mctx.fillStyle = danger ? '#f87171' : '#34d399';
    mctx.fillText(
      danger ? '⚠ Reflected UV hits F-Theta Lens! Slide PCB right →' : '✓ Safe off-center offset deflects specular copper glare',
      w * 0.5, h - 12
    );
    mctx.fillStyle = '#94a3b8';
    mctx.fillText(`Board Offset: ${state.boardOffsetX >= 0 ? '+' : ''}${Math.round(state.boardOffsetX)} mm`, w * 0.5, 16);
    mctx.textAlign = 'left';
  }

  // =========================================================================
  // 10. TIMELINE SCRUB UI SYNC
  // =========================================================================
  function updateScrubUI() {
    const pct = (state.progress * 100).toFixed(2) + '%';
    scrubFill.style.width = pct;
    scrubThumb.style.left = pct;
    scrubTrack.setAttribute('aria-valuenow', Math.round(state.progress * 100));

    const phase = getPhaseFromProgress(state.progress);
    const phaseTitles = {
      focus: '01 · LiDAR Auto-Focus (Locking 20 µm Waist)',
      etch:  '02 · Isolation Etching (FR2 Traces · 35 µm Cu)',
      drill: '03 · Multi-Pass Trepanning Drilling (FR2 Cut)',
      cut:   '04 · Perimeter Cutout (Edge.Cuts · 1.5 mm FR-2)'
    };
    scrubPhaseLabel.textContent = state.manualMode
      ? `Manual Galvo Control · ${state.beamMode === 'drill' ? 'Drilling FR-2' : 'Etching Copper'}`
      : phaseTitles[phase];
    scrubModeHint.textContent = state.manualMode
      ? 'Double-click PCB to resume demo'
      : (state.playing ? 'Space to pause · Drag bar to scrub' : 'Paused · Space to play · Drag bar to scrub');

    for (const seg of scrubSegs) {
      const s = parseFloat(seg.dataset.start);
      const e = parseFloat(seg.dataset.end);
      seg.classList.toggle('active', !state.manualMode && state.progress >= s && state.progress < e + 0.001);
    }
  }

  // =========================================================================
  // 11. DIRECT MOUSE & POINTER EXPLORATION (NO BUTTON CLUTTER!)
  // =========================================================================
  function hitTest3D(mx, my) {
    let best = null;
    for (const t of hitTargets) {
      const d = Math.hypot(mx - t.x, my - t.y);
      if (d <= t.r) {
        if (!best || t.priority > best.priority || (t.priority === best.priority && d < best.dist)) {
          best = { id: t.id, dist: d, priority: t.priority };
        }
      }
    }
    if (best) return best.id;

    // Check if cursor is directly over the copper surface of the FR-2 PCB!
    const planePt = screenToHorizontalPlane(mx, my, BOARD_THICK + 0.2);
    if (planePt) {
      const u = planePt.x - state.boardOffsetX;
      const v = planePt.z - state.boardOffsetZ;
      if (Math.abs(u) <= BOARD_W * 0.5 && Math.abs(v) <= BOARD_D * 0.5) {
        // Near outer rim = slide board; inside copper = steer laser beam!
        if (Math.abs(u) > BOARD_W * 0.5 - 4.5 || Math.abs(v) > BOARD_D * 0.5 - 4.5) {
          return 'pcbEdge';
        }
        return 'beam';
      }
    }
    return null;
  }

  function updateCursorAndTooltip(mx, my, hitId) {
    sceneCanvas.className = '';
    if (state.dragAction) {
      sceneCanvas.classList.add('dragging');
      partTooltip.classList.remove('visible');
      return;
    }
    if (!hitId) {
      partTooltip.classList.remove('visible');
      return;
    }

    let label = '', hint = '';
    if (hitId === 'beam') {
      sceneCanvas.classList.add('hover-beam');
      label = 'UV Laser Spot (20 µm)';
      hint = 'Drag to etch · Hold to drill';
    } else if (hitId === 'pcbEdge') {
      sceneCanvas.classList.add('hover-board');
      label = 'FR-2 PCB Blank';
      hint = 'Drag left/right across bed';
    } else if (hitId === 'focusCollar') {
      sceneCanvas.classList.add('hover-focus');
      label = 'Z-Focus Stage';
      hint = 'Drag up/down to defocus';
    } else if (hitId === 'galvoX' || hitId === 'galvoY') {
      sceneCanvas.classList.add('hover-mirror');
      label = PART_INFO[hitId].title;
      hint = 'Drag to tilt · Click to inspect';
    } else if (PART_INFO[hitId]) {
      sceneCanvas.classList.add('hover-part');
      label = PART_INFO[hitId].title;
      hint = state.lockedPart === hitId ? 'Click to unpin' : PART_INFO[hitId].hint;
    }

    partTooltip.innerHTML = `${label}<span class="hint">${hint}</span>`;
    partTooltip.style.left = Math.min(W - 260, mx + 12) + 'px';
    partTooltip.style.top = Math.max(24, my) + 'px';
    partTooltip.classList.add('visible');
  }

  function markInteracted() {
    if (!state.hasInteracted) {
      state.hasInteracted = true;
      gestureHint.classList.add('dimmed');
    }
  }

  sceneCanvas.addEventListener('pointerdown', (e) => {
    markInteracted();
    sceneCanvas.setPointerCapture(e.pointerId);
    const rect = sceneCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    state.pointerDownPos = { x: mx, y: my };
    state.lastPointer = { x: mx, y: my };
    state.pointerMoved = false;

    const hitId = hitTest3D(mx, my);
    if (hitId === 'beam') {
      state.dragAction = 'beam';
      state.manualMode = true;
      state.manualDwellTime = 0;
      const pt = screenToHorizontalPlane(mx, my, BOARD_THICK + 0.2);
      if (pt) {
        state.beamWorldX = Math.max(-95, Math.min(95, pt.x));
        state.beamWorldZ = Math.max(-80, Math.min(80, pt.z));
        const u = state.beamWorldX - state.boardOffsetX;
        const v = state.beamWorldZ - state.boardOffsetZ;
        if (Math.abs(u) <= BOARD_W * 0.5 && Math.abs(v) <= BOARD_D * 0.5 && state.fluenceJcm2 > 3.8) {
          state.manualEtchStrokes.push([{ u, v }]);
        }
      }
    } else if (hitId === 'pcbEdge') {
      state.dragAction = 'board';
    } else if (hitId === 'focusCollar') {
      state.dragAction = 'focus';
    } else if (hitId === 'galvoX') {
      state.dragAction = 'galvoX';
    } else if (hitId === 'galvoY') {
      state.dragAction = 'galvoY';
    } else {
      state.dragAction = 'orbit';
    }
    updateCursorAndTooltip(mx, my, hitId);
  });

  sceneCanvas.addEventListener('pointermove', (e) => {
    const rect = sceneCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const dx = mx - state.lastPointer.x;
    const dy = my - state.lastPointer.y;
    state.lastPointer = { x: mx, y: my };

    if (state.pointerDownPos && Math.hypot(mx - state.pointerDownPos.x, my - state.pointerDownPos.y) > 4) {
      state.pointerMoved = true;
    }

    if (state.dragAction === 'orbit') {
      state.targetYaw -= dx * 0.0068;
      state.targetPitch = Math.max(0.06, Math.min(1.28, state.targetPitch + dy * 0.0062));
    } else if (state.dragAction === 'beam') {
      const pt = screenToHorizontalPlane(mx, my, BOARD_THICK + 0.2);
      if (pt) {
        state.beamWorldX = Math.max(-96, Math.min(96, pt.x));
        state.beamWorldZ = Math.max(-80, Math.min(80, pt.z));
        const u = state.beamWorldX - state.boardOffsetX;
        const v = state.beamWorldZ - state.boardOffsetZ;
        if (Math.abs(u) <= BOARD_W * 0.5 && Math.abs(v) <= BOARD_D * 0.5 && state.fluenceJcm2 > 3.8) {
          let cur = state.manualEtchStrokes[state.manualEtchStrokes.length - 1];
          if (!cur) { cur = []; state.manualEtchStrokes.push(cur); }
          const prev = cur[cur.length - 1];
          if (!prev || Math.hypot(u - prev.u, v - prev.v) > 0.7) {
            cur.push({ u, v });
          }
        }
      }
    } else if (state.dragAction === 'board') {
      const pt = screenToHorizontalPlane(mx, my, BOARD_THICK + 0.2);
      if (pt) {
        const nextX = Math.max(-44, Math.min(56, pt.x));
        const deltaX = nextX - state.boardOffsetX;
        state.boardOffsetX = nextX;
        if (state.manualMode) state.beamWorldX += deltaX;
      }
    } else if (state.dragAction === 'focus') {
      state.zDefocus = Math.max(-10, Math.min(10, state.zDefocus - dy * 0.09));
    } else if (state.dragAction === 'galvoX') {
      state.manualMode = true;
      state.beamWorldX = Math.max(-95, Math.min(95, state.beamWorldX + dx * 0.75));
    } else if (state.dragAction === 'galvoY') {
      state.manualMode = true;
      state.beamWorldZ = Math.max(-80, Math.min(80, state.beamWorldZ + dy * 0.75));
    } else {
      const hitId = hitTest3D(mx, my);
      state.hoveredPart = hitId;
      updateCursorAndTooltip(mx, my, hitId);
    }
  });

  sceneCanvas.addEventListener('pointerup', (e) => {
    const rect = sceneCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    // Click (without dragging) pins/unpins a subsystem and smoothly frames it!
    let clickedPin = false;
    if (!state.pointerMoved) {
      const hitId = hitTest3D(mx, my);
      if (hitId && PART_INFO[hitId] && PART_INFO[hitId].cam) {
        clickedPin = true;
        if (state.lockedPart === hitId) {
          releaseLock();
        } else {
          state.lockedPart = hitId;
          const c = PART_INFO[hitId].cam;
          state.targetYaw = c.yaw;
          state.targetPitch = c.pitch;
          state.targetZoom = c.zoom;
          state.targetCamX = c.x;
          state.targetCamY = c.y;
          state.targetCamZ = c.z;
        }
      } else if (!hitId) {
        releaseLock();
      }
    }

    state.dragAction = null;
    state.pointerDownPos = null;
    if (clickedPin) {
      partTooltip.classList.remove('visible');
    } else {
      updateCursorAndTooltip(mx, my, hitTest3D(mx, my));
    }
  });

  sceneCanvas.addEventListener('dblclick', (e) => {
    const rect = sceneCanvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const hitId = hitTest3D(mx, my);

    if (hitId === 'focusCollar') {
      state.zDefocus = 0; // Snap back to LiDAR Auto-Focus!
    } else if (hitId === 'source') {
      window.location.href = 'uv-physics.html';
    } else if (hitId === 'beam' || hitId === 'pcbEdge') {
      // Double-click PCB: clear manual strokes & resume automatic fabrication cycle
      state.manualMode = false;
      state.manualEtchStrokes = [];
      state.manualDrillCraters = [];
      state.playing = true;
    } else {
      // Double-click empty space: smooth reset camera framing
      releaseLock();
    }
  });

  sceneCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    markInteracted();
    const factor = Math.exp(-e.deltaY * 0.0012);
    state.targetZoom = Math.max(0.58, Math.min(2.9, state.targetZoom * factor));
  }, { passive: false });

  function releaseLock() {
    state.lockedPart = null;
    state.targetYaw = -0.46;
    state.targetPitch = 0.34;
    state.targetZoom = 1.04;
    state.targetCamX = 8;
    state.targetCamY = 96;
    state.targetCamZ = 0;
  }

  inspectorLock.addEventListener('click', () => {
    if (state.lockedPart) {
      releaseLock();
    } else if (state.manualMode) {
      state.manualMode = false;
      state.manualEtchStrokes = [];
      state.manualDrillCraters = [];
    }
  });

  // Bottom Scrub Track interaction (drag anywhere to scrub through Focus -> Etch -> Drill -> Cut!)
  function scrubFromClientX(clientX) {
    const rect = scrubTrack.getBoundingClientRect();
    const frac = Math.max(0, Math.min(0.999, (clientX - rect.left) / rect.width));
    state.progress = frac;
    state.manualMode = false;
  }

  scrubTrack.addEventListener('pointerdown', (e) => {
    markInteracted();
    scrubTrack.setPointerCapture(e.pointerId);
    state.dragAction = 'scrub';
    scrubFromClientX(e.clientX);
  });
  scrubTrack.addEventListener('pointermove', (e) => {
    if (state.dragAction === 'scrub') scrubFromClientX(e.clientX);
  });
  scrubTrack.addEventListener('pointerup', () => {
    if (state.dragAction === 'scrub') state.dragAction = null;
  });

  // Space to pause/resume, R to gently reset camera
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') {
      e.preventDefault();
      state.manualMode = false;
      state.playing = !state.playing;
    } else if (e.key === 'r' || e.key === 'R') {
      releaseLock();
      state.zDefocus = 0;
      state.boardOffsetX = 22;
      state.manualMode = false;
      state.manualEtchStrokes = [];
      state.manualDrillCraters = [];
    }
  });

  // =========================================================================
  // 12. MAIN ANIMATION LOOP
  // =========================================================================
  let lastTs = performance.now();
  function frame(ts) {
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;

    updateSimulation(dt);
    drawScene();
    updateInspectorContent();
    updateScrubUI();

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
