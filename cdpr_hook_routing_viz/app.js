'use strict';

/**
 * Minimalistic Full-Bleed Interactive Visualizer for the 30x30 CDPR
 * with Corner Z-Axis Linear-Rail Outreaching Hooks + Animated Route/Remove Procedure.
 *
 * Coordinate convention (mm): X right (+X), Y front (+Y), Z up (+Z). Floor Z = 0.
 */
(() => {
  const sceneCanvas = document.getElementById('sceneCanvas');
  const sCtx = sceneCanvas.getContext('2d');
  const sliceCanvas = document.getElementById('sliceCanvas');
  const vCtx = sliceCanvas.getContext('2d');

  // HUD elements
  const statusDot = document.getElementById('statusDot');
  const statusLine = document.getElementById('statusLine');
  const gestureLine = document.getElementById('gestureLine');
  const sliceHud = document.getElementById('sliceHud');
  const sliceTag = document.getElementById('sliceTag');
  const sliceRegime = document.getElementById('sliceRegime');
  const statClear = document.getElementById('statClear');
  const statUnlock = document.getElementById('statUnlock');

  const systemDock = document.getElementById('systemDock');
  const procedureDock = document.getElementById('procedureDock');
  const tabBtns = Array.from(document.querySelectorAll('.tab-btn'));

  const btnDrawer = document.getElementById('btnDrawer');
  const settingsDrawer = document.getElementById('settingsDrawer');
  const btnRatio = document.getElementById('btnRatio');
  const btnSweep = document.getElementById('btnSweep');
  const modeBtns = Array.from(document.querySelectorAll('.dock-btn[data-mode]'));

  const btnProcPlay = document.getElementById('btnProcPlay');
  const scrubTrack = document.getElementById('scrubTrack');
  const scrubFill = document.getElementById('scrubFill');
  const scrubThumb = document.getElementById('scrubThumb');
  const procPhaseLabel = document.getElementById('procPhaseLabel');

  const sliderW = document.getElementById('sliderW');
  const sliderD = document.getElementById('sliderD');
  const sliderH = document.getElementById('sliderH');
  const sliderHookOut = document.getElementById('sliderHookOut');
  const sliderObsH = document.getElementById('sliderObsH');
  const sliderEeZ = document.getElementById('sliderEeZ');

  const valW = document.getElementById('valW');
  const valD = document.getElementById('valD');
  const valH = document.getElementById('valH');
  const valHookOut = document.getElementById('valHookOut');
  const valObsH = document.getElementById('valObsH');
  const valEeZ = document.getElementById('valEeZ');

  const CORNERS = [
    { id: 'C1', sx: 1, sy: -1 },
    { id: 'C2', sx: 1, sy: 1 },
    { id: 'C3', sx: -1, sy: -1 },
    { id: 'C4', sx: -1, sy: 1 },
  ];

  const Z_PARK = 35;
  const SAFETY_MARGIN = 32;
  const INV_SQRT2 = Math.SQRT1_2;

  let cam = { yaw: -0.62, pitch: 0.42, zoom: 0.94 };
  let targetCam = { ...cam };

  const state = {
    view: 'system', // 'system' | 'procedure'
    preset: 'wide', // 'wide' | 'cube'
    frame: { w: 1600, d: 1200, h: 450 },
    mode: 'manual', // 'parked' | 'manual' | 'auto'
    selectedCorner: 2,
    hookOutreach: 75,
    railZ: [Z_PARK, Z_PARK, 235, Z_PARK],
    targetRailZ: [Z_PARK, Z_PARK, 235, Z_PARK],
    ee: { x: 430, y: 290, z: 255 },
    obs: { x: -240, y: -155, w: 230, d: 230, h: 185 },
    sweeping: false,
    sweepPhase: 0,
    // Procedure timeline state [0..1]
    procT: 0.22,
    procPlaying: true,
    procScrubbing: false,
  };

  let lastProj = null;
  let hitPayload = { x: 0, y: 0, r: 32 };
  let hitObstacle = { x: 0, y: 0, r: 36 };
  let hitCarriages = [];
  let hoveredTarget = null;
  let drag = null;

  let wsCacheKey = '';
  let wsGrid = null;
  let wsStats = { unlockedPct: 0, activeFreePct: 100, parkedFreePct: 100 };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function maxRailZ() {
    return Math.max(Z_PARK + 40, state.frame.h - 40);
  }

  function cornerCol(i) {
    const c = CORNERS[i];
    return { x: c.sx * (state.frame.w / 2), y: c.sy * (state.frame.d / 2) };
  }

  function cornerDir(i) {
    const c = CORNERS[i];
    return { dx: -c.sx * INV_SQRT2, dy: -c.sy * INV_SQRT2 };
  }

  function getCornerGeom(i, zOverride = null) {
    const col = cornerCol(i);
    const dir = cornerDir(i);
    const rz = clamp(zOverride !== null ? zOverride : state.railZ[i], Z_PARK, maxRailZ());
    const isElevated = rz > Z_PARK + 3;
    const effOut = isElevated ? state.hookOutreach : Math.min(state.hookOutreach, 30);

    return {
      col,
      dir,
      rz,
      isElevated,
      topPulley: { x: col.x + dir.dx * 36, y: col.y + dir.dy * 36, z: state.frame.h - 22 },
      bottomEntry: { x: col.x + dir.dx * 26, y: col.y + dir.dy * 26, z: Z_PARK },
      carriageBase: { x: col.x + dir.dx * 26, y: col.y + dir.dy * 26, z: rz },
      hookTip: { x: col.x + dir.dx * (26 + effOut), y: col.y + dir.dy * (26 + effOut), z: rz },
      parkedAnchor: {
        x: col.x + dir.dx * (26 + Math.min(state.hookOutreach, 30)),
        y: col.y + dir.dy * (26 + Math.min(state.hookOutreach, 30)),
        z: Z_PARK,
      },
    };
  }

  function getAttachments(eePos = state.ee) {
    const hx = 62;
    const hy = 42;
    const topZ = eePos.z + 10;
    const botZ = Math.max(12, eePos.z - 12);
    return CORNERS.map((c) => ({
      top: { x: eePos.x + c.sx * hx, y: eePos.y + c.sy * hy, z: topZ },
      bot: { x: eePos.x + c.sx * (hx * 0.88), y: eePos.y + c.sy * (hy * 0.88), z: botZ },
    }));
  }

  function analyzeSegment(a, b, obs) {
    const minX = obs.x - obs.w / 2;
    const maxX = obs.x + obs.w / 2;
    const minY = obs.y - obs.d / 2;
    const maxY = obs.y + obs.d / 2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;

    let txyMin = 0;
    let txyMax = 1;
    let crossesXY = true;
    for (const [o, d, lo, hi] of [[a.x, dx, minX, maxX], [a.y, dy, minY, maxY]]) {
      if (Math.abs(d) < 1e-8) {
        if (o < lo || o > hi) { crossesXY = false; break; }
      } else {
        let t1 = (lo - o) / d;
        let t2 = (hi - o) / d;
        if (t1 > t2) [t1, t2] = [t2, t1];
        txyMin = Math.max(txyMin, t1);
        txyMax = Math.min(txyMax, t2);
        if (txyMin > txyMax) { crossesXY = false; break; }
      }
    }

    if (!crossesXY) {
      return { hit: false, crossesXY: false, clearanceMm: Infinity, hitPoint: null, txyMin: 0, txyMax: 0 };
    }

    const clearanceMm = Math.min(a.z + dz * txyMin, a.z + dz * txyMax) - obs.h;
    let tMin = txyMin;
    let tMax = txyMax;
    let hit = true;
    if (Math.abs(dz) < 1e-8) {
      if (a.z < 0 || a.z > obs.h) hit = false;
    } else {
      let tz1 = (0 - a.z) / dz;
      let tz2 = (obs.h - a.z) / dz;
      if (tz1 > tz2) [tz1, tz2] = [tz2, tz1];
      tMin = Math.max(tMin, tz1);
      tMax = Math.min(tMax, tz2);
      if (tMin > tMax) hit = false;
    }

    return {
      hit,
      crossesXY: true,
      clearanceMm,
      hitPoint: hit ? { x: a.x + dx * tMin, y: a.y + dy * tMin, z: a.z + dz * tMin } : null,
      txyMin,
      txyMax,
    };
  }

  function computeOptimalRailZ(i, eePos = state.ee) {
    const g = getCornerGeom(i, state.frame.h * 0.5);
    const att = getAttachments(eePos)[i].bot;
    const hookXY = { x: g.hookTip.x, y: g.hookTip.y, z: Z_PARK };
    const rParked = analyzeSegment(g.parkedAnchor, att, state.obs);
    const rHook = analyzeSegment(hookXY, att, state.obs);

    if (!rParked.crossesXY && !rHook.crossesXY) return Z_PARK;
    const res = rHook.crossesXY ? rHook : rParked;
    if (res.clearanceMm >= SAFETY_MARGIN && !rParked.hit && rParked.clearanceMm >= SAFETY_MARGIN) {
      return Z_PARK;
    }

    const targetTop = state.obs.h + SAFETY_MARGIN;
    let zReq = Z_PARK;
    for (const t of [res.txyMin, res.txyMax]) {
      const needed = (targetTop - t * att.z) / Math.max(0.06, 1 - t);
      if (needed > zReq) zReq = needed;
    }
    return clamp(Math.round(zReq), Z_PARK, maxRailZ());
  }

  function computeWorkspaceGrid() {
    const key = [
      state.frame.w, state.frame.d, state.frame.h, state.mode,
      Math.round(state.hookOutreach),
      ...state.railZ.map((z) => Math.round(z / 4)),
      Math.round(state.obs.x / 5), Math.round(state.obs.y / 5),
      Math.round(state.obs.w), Math.round(state.obs.d), Math.round(state.obs.h),
      Math.round(state.ee.z / 4),
    ].join('|');

    if (key === wsCacheKey && wsGrid) return wsGrid;
    wsCacheKey = key;

    const nx = 22;
    const ny = 18;
    const x0 = -state.frame.w / 2 + 75;
    const x1 = state.frame.w / 2 - 75;
    const y0 = -state.frame.d / 2 + 75;
    const y1 = state.frame.d / 2 - 75;
    const dx = (x1 - x0) / nx;
    const dy = (y1 - y0) / ny;

    const parkedAnchors = CORNERS.map((_, i) => getCornerGeom(i, Z_PARK).parkedAnchor);
    const activeAnchors = CORNERS.map((_, i) => getCornerGeom(i).hookTip);

    const cells = [];
    let valid = 0;
    let parkedFree = 0;
    let activeFree = 0;
    let unlocked = 0;

    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) {
        const cx = x0 + (ix + 0.5) * dx;
        const cy = y0 + (iy + 0.5) * dy;
        const insideObs =
          Math.abs(cx - state.obs.x) < state.obs.w / 2 + 30 &&
          Math.abs(cy - state.obs.y) < state.obs.d / 2 + 30 &&
          state.ee.z < state.obs.h + 20;
        if (insideObs) continue;
        valid++;

        const testPos = { x: cx, y: cy, z: state.ee.z };
        const atts = getAttachments(testPos);
        let clearP = true;
        let clearA = true;

        for (let i = 0; i < 4; i++) {
          if (analyzeSegment(parkedAnchors[i], atts[i].bot, state.obs).hit) clearP = false;
          const anchor = state.mode === 'auto'
            ? getCornerGeom(i, computeOptimalRailZ(i, testPos)).hookTip
            : activeAnchors[i];
          if (analyzeSegment(anchor, atts[i].bot, state.obs).hit) clearA = false;
        }

        if (clearP) parkedFree++;
        if (clearA) activeFree++;
        if (!clearP && clearA) unlocked++;

        if (!clearP && clearA) {
          cells.push({ x0: x0 + ix * dx, x1: x0 + (ix + 1) * dx, y0: y0 + iy * dy, y1: y0 + (iy + 1) * dy, status: 'unlocked' });
        } else if (!clearA) {
          cells.push({ x0: x0 + ix * dx, x1: x0 + (ix + 1) * dx, y0: y0 + iy * dy, y1: y0 + (iy + 1) * dy, status: 'blocked' });
        }
      }
    }

    const d = Math.max(1, valid);
    wsStats = {
      unlockedPct: Math.round((unlocked / d) * 100),
      activeFreePct: Math.round((activeFree / d) * 100),
      parkedFreePct: Math.round((parkedFree / d) * 100),
    };
    wsGrid = cells;
    return cells;
  }

  // =========================================================================
  // VIEW 1: FULL-BLEED 3D SYSTEM
  // =========================================================================
  function buildBasis(center, span) {
    const cy = Math.cos(cam.yaw);
    const sy = Math.sin(cam.yaw);
    const cp = Math.cos(cam.pitch);
    const sp = Math.sin(cam.pitch);
    const forward = { x: sy * cp, y: cy * cp, z: -sp };
    const right = { x: cy, y: -sy, z: 0 };
    const up = {
      x: right.y * forward.z - right.z * forward.y,
      y: right.z * forward.x - right.x * forward.z,
      z: right.x * forward.y - right.y * forward.x,
    };
    const dist = (span * 1.92) / clamp(cam.zoom, 0.45, 2.4);
    const camPos = {
      x: center.x - forward.x * dist,
      y: center.y - forward.y * dist,
      z: center.z - forward.z * dist,
    };
    return { camPos, right, up, forward, dist };
  }

  function project(pt, basis, w, h, fov) {
    const vx = pt.x - basis.camPos.x;
    const vy = pt.y - basis.camPos.y;
    const vz = pt.z - basis.camPos.z;
    const cx = vx * basis.right.x + vy * basis.right.y + vz * basis.right.z;
    const cy = vx * basis.up.x + vy * basis.up.y + vz * basis.up.z;
    const cz = vx * basis.forward.x + vy * basis.forward.y + vz * basis.forward.z;
    const s = fov / Math.max(40, cz);
    return { x: w / 2 + cx * s, y: h / 2 - cy * s, depth: cz, scale: s };
  }

  function unprojectZ(px, py, planeZ) {
    if (!lastProj) return null;
    const { basis, w, h, fov } = lastProj;
    const cxN = (px - w / 2) / fov;
    const cyN = (h / 2 - py) / fov;
    const rdx = basis.forward.x + basis.right.x * cxN + basis.up.x * cyN;
    const rdy = basis.forward.y + basis.right.y * cxN + basis.up.y * cyN;
    const rdz = basis.forward.z + basis.right.z * cxN + basis.up.z * cyN;
    if (Math.abs(rdz) < 0.05) return null;
    const t = (planeZ - basis.camPos.z) / rdz;
    if (t <= 0) return null;
    return { x: basis.camPos.x + rdx * t, y: basis.camPos.y + rdy * t, z: planeZ };
  }

  function line3D(a, b, basis, w, h, fov, color, width = 1.5, dash = null) {
    const pa = project(a, basis, w, h, fov);
    const pb = project(b, basis, w, h, fov);
    sCtx.save();
    sCtx.strokeStyle = color;
    sCtx.lineWidth = width;
    sCtx.lineCap = 'round';
    if (dash) sCtx.setLineDash(dash);
    sCtx.beginPath();
    sCtx.moveTo(pa.x, pa.y);
    sCtx.lineTo(pb.x, pb.y);
    sCtx.stroke();
    sCtx.restore();
  }

  function poly3D(pts, basis, w, h, fov, fill, stroke = null, lw = 1) {
    const p = pts.map((pt) => project(pt, basis, w, h, fov));
    sCtx.save();
    sCtx.beginPath();
    p.forEach((pt, idx) => (idx === 0 ? sCtx.moveTo(pt.x, pt.y) : sCtx.lineTo(pt.x, pt.y)));
    sCtx.closePath();
    if (fill) { sCtx.fillStyle = fill; sCtx.fill(); }
    if (stroke) { sCtx.strokeStyle = stroke; sCtx.lineWidth = lw; sCtx.stroke(); }
    sCtx.restore();
  }

  function box3D(cx, cy, z0, sx, sy, sz, basis, w, h, fov, pal, dpr) {
    const hx = sx / 2;
    const hy = sy / 2;
    const v = [
      { x: cx - hx, y: cy - hy, z: z0 },
      { x: cx + hx, y: cy - hy, z: z0 },
      { x: cx + hx, y: cy + hy, z: z0 },
      { x: cx - hx, y: cy + hy, z: z0 },
      { x: cx - hx, y: cy - hy, z: z0 + sz },
      { x: cx + hx, y: cy - hy, z: z0 + sz },
      { x: cx + hx, y: cy + hy, z: z0 + sz },
      { x: cx - hx, y: cy + hy, z: z0 + sz },
    ].map((pt) => project(pt, basis, w, h, fov));

    [
      { idx: [0, 3, 2, 1], f: pal.bot, s: pal.stroke },
      { idx: [4, 5, 6, 7], f: pal.top, s: pal.strokeTop || pal.stroke },
      { idx: [0, 1, 5, 4], f: pal.sideA, s: pal.stroke },
      { idx: [2, 3, 7, 6], f: pal.sideB, s: pal.stroke },
      { idx: [1, 2, 6, 5], f: pal.sideA, s: pal.stroke },
      { idx: [3, 0, 4, 7], f: pal.sideB, s: pal.stroke },
    ]
      .map((face) => ({ ...face, d: face.idx.reduce((a, k) => a + v[k].depth, 0) / 4 }))
      .sort((a, b) => b.d - a.d)
      .forEach((face) => {
        sCtx.save();
        sCtx.beginPath();
        face.idx.forEach((k, idx) => (idx === 0 ? sCtx.moveTo(v[k].x, v[k].y) : sCtx.lineTo(v[k].x, v[k].y)));
        sCtx.closePath();
        sCtx.fillStyle = face.f;
        sCtx.fill();
        if (face.s) { sCtx.strokeStyle = face.s; sCtx.lineWidth = (pal.lw || 1.2) * dpr; sCtx.stroke(); }
        sCtx.restore();
      });
  }

  function render3D(dpr, w, h) {
    sCtx.clearRect(0, 0, w, h);
    const bg = sCtx.createRadialGradient(w * 0.48, h * 0.46, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
    bg.addColorStop(0, '#101a2e');
    bg.addColorStop(0.62, '#070c16');
    bg.addColorStop(1, '#04070d');
    sCtx.fillStyle = bg;
    sCtx.fillRect(0, 0, w, h);

    const fw = state.frame.w;
    const fd = state.frame.d;
    const fh = state.frame.h;
    const hw = fw / 2;
    const hd = fd / 2;
    const span = Math.max(fw, fd, fh * 1.45);
    const basis = buildBasis({ x: 0, y: 0, z: fh * 0.34 }, span);
    const fov = Math.min(w, h) * 1.42;
    lastProj = { basis, w, h, fov, dpr };

    poly3D(
      [{ x: -hw, y: -hd, z: 0 }, { x: hw, y: -hd, z: 0 }, { x: hw, y: hd, z: 0 }, { x: -hw, y: hd, z: 0 }],
      basis, w, h, fov, 'rgba(13, 20, 34, 0.55)', 'rgba(56, 189, 248, 0.14)', 1 * dpr
    );
    const step = fw > 1200 ? 200 : 100;
    for (let gx = -Math.floor(hw / step) * step; gx <= hw; gx += step) {
      line3D({ x: gx, y: -hd, z: 0 }, { x: gx, y: hd, z: 0 }, basis, w, h, fov, 'rgba(56,189,248,0.065)', 1 * dpr);
    }
    for (let gy = -Math.floor(hd / step) * step; gy <= hd; gy += step) {
      line3D({ x: -hw, y: gy, z: 0 }, { x: hw, y: gy, z: 0 }, basis, w, h, fov, 'rgba(56,189,248,0.065)', 1 * dpr);
    }

    for (const c of computeWorkspaceGrid()) {
      poly3D(
        [{ x: c.x0, y: c.y0, z: 1 }, { x: c.x1, y: c.y0, z: 1 }, { x: c.x1, y: c.y1, z: 1 }, { x: c.x0, y: c.y1, z: 1 }],
        basis, w, h, fov,
        c.status === 'unlocked' ? 'rgba(16, 185, 129, 0.24)' : 'rgba(239, 68, 68, 0.18)',
        c.status === 'unlocked' ? 'rgba(52, 211, 153, 0.18)' : 'rgba(239, 68, 68, 0.12)',
        0.6 * dpr
      );
    }

    const topC = CORNERS.map((_, i) => ({ ...cornerCol(i), z: fh }));
    const botC = CORNERS.map((_, i) => ({ ...cornerCol(i), z: 0 }));
    for (const [a, b] of [[0, 1], [1, 3], [3, 2], [2, 0]]) {
      line3D(botC[a], botC[b], basis, w, h, fov, 'rgba(100,116,139,0.52)', 3.4 * dpr);
      line3D(topC[a], topC[b], basis, w, h, fov, 'rgba(148,163,184,0.6)', 4 * dpr);
    }

    const atts = getAttachments(state.ee);
    const analyses = CORNERS.map((_, i) => {
      const g = getCornerGeom(i);
      return {
        g,
        active: analyzeSegment(g.hookTip, atts[i].bot, state.obs),
        parked: analyzeSegment(g.parkedAnchor, atts[i].bot, state.obs),
      };
    });

    hitCarriages = [];
    const order = [0, 1, 2, 3].sort((a, b) =>
      project({ ...cornerCol(b), z: fh * 0.5 }, basis, w, h, fov).depth -
      project({ ...cornerCol(a), z: fh * 0.5 }, basis, w, h, fov).depth
    );

    for (const i of order) {
      const { g, active } = analyses[i];
      const selected = i === state.selectedCorner;
      const hoverCar = hoveredTarget?.kind === 'carriage' && hoveredTarget.index === i;

      line3D({ x: g.col.x, y: g.col.y, z: 0 }, { x: g.col.x, y: g.col.y, z: fh }, basis, w, h, fov,
        selected ? 'rgba(186,230,253,0.85)' : 'rgba(148,163,184,0.68)', 6 * dpr);

      const rBot = { x: g.col.x + g.dir.dx * 22, y: g.col.y + g.dir.dy * 22, z: Z_PARK - 8 };
      const rTop = { x: g.col.x + g.dir.dx * 22, y: g.col.y + g.dir.dy * 22, z: maxRailZ() + 10 };
      line3D(rBot, rTop, basis, w, h, fov, '#0b1220', 4.6 * dpr);
      line3D(rBot, rTop, basis, w, h, fov, selected ? '#38bdf8' : 'rgba(125,211,252,0.58)', 2.1 * dpr);

      box3D(g.col.x - g.dir.dx * 22, g.col.y - g.dir.dy * 22, 4, 42, 42, 46, basis, w, h, fov, {
        top: 'rgba(148,163,184,0.8)', bot: 'rgba(30,41,59,0.9)',
        sideA: 'rgba(30,41,59,0.9)', sideB: 'rgba(51,65,85,0.9)', stroke: 'rgba(148,163,184,0.4)', lw: 0.8,
      }, dpr);

      const pTop = project(g.topPulley, basis, w, h, fov);
      line3D({ x: g.col.x, y: g.col.y, z: fh }, g.topPulley, basis, w, h, fov, '#64748b', 2.8 * dpr);
      sCtx.save();
      sCtx.fillStyle = '#0f172a';
      sCtx.strokeStyle = '#38bdf8';
      sCtx.lineWidth = 1.6 * dpr;
      sCtx.beginPath();
      sCtx.arc(pTop.x, pTop.y, 4.6 * dpr, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.stroke();
      sCtx.restore();

      const isHybrid = g.isElevated && g.rz >= atts[i].bot.z;
      const col = active.hit ? '#ef4444' : g.isElevated ? (isHybrid ? '#f59e0b' : '#34d399') : '#f59e0b';
      const trussBot = { x: g.carriageBase.x, y: g.carriageBase.y, z: Math.max(15, g.carriageBase.z - 26) };
      line3D(g.carriageBase, g.hookTip, basis, w, h, fov, col, 4 * dpr);
      line3D(trussBot, g.hookTip, basis, w, h, fov, col, 2 * dpr);
      line3D(g.carriageBase, trussBot, basis, w, h, fov, '#cbd5e1', 5 * dpr);

      const pCar = project(g.carriageBase, basis, w, h, fov);
      const pTip = project(g.hookTip, basis, w, h, fov);
      hitCarriages.push({
        index: i,
        x: (pCar.x + pTip.x) * 0.5,
        y: (pCar.y + pTip.y) * 0.5,
        r: Math.max(24 * dpr, Math.hypot(pTip.x - pCar.x, pTip.y - pCar.y) * 0.68 + 14 * dpr),
      });

      sCtx.save();
      if (selected || hoverCar) {
        sCtx.strokeStyle = hoverCar ? '#ffffff' : 'rgba(56,189,248,0.68)';
        sCtx.lineWidth = (hoverCar ? 2.2 : 1.4) * dpr;
        sCtx.beginPath();
        sCtx.arc(pTip.x, pTip.y, 12 * dpr, 0, Math.PI * 2);
        sCtx.stroke();
      }
      sCtx.fillStyle = '#0f172a';
      sCtx.strokeStyle = col;
      sCtx.lineWidth = 2 * dpr;
      sCtx.fillRect(pCar.x - 5.5 * dpr, pCar.y - 7.5 * dpr, 11 * dpr, 15 * dpr);
      sCtx.strokeRect(pCar.x - 5.5 * dpr, pCar.y - 7.5 * dpr, 11 * dpr, 15 * dpr);

      sCtx.fillStyle = '#060a12';
      sCtx.beginPath();
      sCtx.arc(pTip.x, pTip.y, 5.8 * dpr, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.stroke();

      if (selected || g.isElevated || hoverCar) {
        sCtx.font = `700 ${10 * dpr}px "JetBrains Mono", monospace`;
        sCtx.fillStyle = col;
        sCtx.textAlign = 'left';
        sCtx.textBaseline = 'middle';
        sCtx.fillText(`${CORNERS[i].id} ${Math.round(g.rz)}mm ↕`, pTip.x + 11 * dpr, pTip.y - 2 * dpr);
      }
      sCtx.restore();
    }

    const anyHit = analyses.some((a) => a.active.hit);
    const hoverObs = hoveredTarget?.kind === 'obstacle';
    box3D(state.obs.x, state.obs.y, 0, state.obs.w, state.obs.d, state.obs.h, basis, w, h, fov, anyHit
      ? { top: 'rgba(239,68,68,0.42)', bot: 'rgba(127,29,29,0.5)', sideA: 'rgba(185,28,28,0.34)', sideB: 'rgba(153,27,27,0.42)', stroke: '#f87171', strokeTop: '#fecaca', lw: hoverObs ? 2.2 : 1.5 }
      : { top: 'rgba(245,158,11,0.28)', bot: 'rgba(120,53,15,0.4)', sideA: 'rgba(180,83,9,0.26)', sideB: 'rgba(146,64,14,0.34)', stroke: hoverObs ? '#fde68a' : 'rgba(245,158,11,0.78)', strokeTop: '#fcd34d', lw: hoverObs ? 2.2 : 1.4 },
    dpr);

    const pObs = project({ x: state.obs.x, y: state.obs.y, z: state.obs.h * 0.55 }, basis, w, h, fov);
    hitObstacle = { x: pObs.x, y: pObs.y, r: Math.max(30 * dpr, state.obs.w * 0.44 * pObs.scale) };

    for (let i = 0; i < 4; i++) {
      const { g, active, parked } = analyses[i];
      line3D(g.topPulley, atts[i].top, basis, w, h, fov, 'rgba(56,189,248,0.62)', 1.6 * dpr);

      if (g.isElevated && parked.hit) {
        line3D(g.parkedAnchor, atts[i].bot, basis, w, h, fov, 'rgba(239,68,68,0.55)', 1.5 * dpr, [6 * dpr, 5 * dpr]);
        if (parked.hitPoint) {
          const ph = project(parked.hitPoint, basis, w, h, fov);
          sCtx.save();
          sCtx.strokeStyle = '#ef4444';
          sCtx.lineWidth = 2 * dpr;
          const r = 4.8 * dpr;
          sCtx.beginPath();
          sCtx.moveTo(ph.x - r, ph.y - r); sCtx.lineTo(ph.x + r, ph.y + r);
          sCtx.moveTo(ph.x + r, ph.y - r); sCtx.lineTo(ph.x - r, ph.y + r);
          sCtx.stroke();
          sCtx.restore();
        }
      }

      const isHybrid = g.isElevated && g.rz >= atts[i].bot.z;
      const wCol = active.hit ? '#ef4444' : g.isElevated ? (isHybrid ? '#fbbf24' : '#34d399') : '#f59e0b';
      if (g.isElevated) {
        line3D(g.bottomEntry, g.carriageBase, basis, w, h, fov, wCol, 2.4 * dpr);
        line3D(g.carriageBase, g.hookTip, basis, w, h, fov, wCol, 2.4 * dpr);
      }
      line3D(g.hookTip, atts[i].bot, basis, w, h, fov, wCol, (g.isElevated || active.hit ? 2.7 : 2) * dpr);

      if (active.hit && active.hitPoint) {
        const ph = project(active.hitPoint, basis, w, h, fov);
        sCtx.save();
        sCtx.fillStyle = 'rgba(239,68,68,0.35)';
        sCtx.strokeStyle = '#ef4444';
        sCtx.lineWidth = 2.2 * dpr;
        sCtx.beginPath();
        sCtx.arc(ph.x, ph.y, 8.5 * dpr, 0, Math.PI * 2);
        sCtx.fill();
        sCtx.stroke();
        sCtx.restore();
      }
    }

    line3D({ x: state.ee.x, y: state.ee.y, z: 0 }, { x: state.ee.x, y: state.ee.y, z: state.ee.z - 12 }, basis, w, h, fov, 'rgba(56,189,248,0.28)', 1.1 * dpr, [4 * dpr, 4 * dpr]);
    const hoverEe = hoveredTarget?.kind === 'payload';
    box3D(state.ee.x, state.ee.y, state.ee.z - 12, 124, 84, 22, basis, w, h, fov, {
      top: hoverEe ? 'rgba(56,189,248,0.58)' : 'rgba(56,189,248,0.36)',
      bot: 'rgba(15,23,42,0.9)', sideA: 'rgba(30,64,175,0.62)', sideB: 'rgba(14,116,144,0.68)',
      stroke: hoverEe ? '#ffffff' : '#7dd3fc', strokeTop: '#bae6fd', lw: hoverEe ? 2 : 1.4,
    }, dpr);

    const pEe = project(state.ee, basis, w, h, fov);
    hitPayload = { x: pEe.x, y: pEe.y, r: Math.max(30 * dpr, 72 * pEe.scale) };

    return analyses;
  }

  function renderSlice(analyses) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = sliceCanvas.getBoundingClientRect();
    if (rect.width < 10) return;
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (sliceCanvas.width !== w || sliceCanvas.height !== h) {
      sliceCanvas.width = w;
      sliceCanvas.height = h;
    }

    vCtx.clearRect(0, 0, w, h);
    const i = state.selectedCorner;
    const { g, active, parked } = analyses[i];
    const att = getAttachments(state.ee)[i].bot;

    const padL = 22 * dpr;
    const padR = 16 * dpr;
    const padT = 12 * dpr;
    const padB = 14 * dpr;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const dx = att.x - g.col.x;
    const dy = att.y - g.col.y;
    const span = Math.max(220, Math.hypot(dx, dy));
    const maxZ = state.frame.h * 1.08;
    const mx = (s) => padL + (s / span) * plotW;
    const mz = (z) => padT + plotH - (z / maxZ) * plotH;

    vCtx.strokeStyle = '#334155';
    vCtx.lineWidth = 1.4 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(padL - 8 * dpr, mz(0));
    vCtx.lineTo(w - padR + 6 * dpr, mz(0));
    vCtx.stroke();

    vCtx.fillStyle = '#475569';
    vCtx.fillRect(mx(0) - 6 * dpr, mz(state.frame.h), 6 * dpr, mz(0) - mz(state.frame.h));

    vCtx.strokeStyle = '#38bdf8';
    vCtx.lineWidth = 2.2 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(mx(0) + 2 * dpr, mz(Z_PARK - 8));
    vCtx.lineTo(mx(0) + 2 * dpr, mz(maxRailZ() + 8));
    vCtx.stroke();

    const ux = dx / span;
    const uy = dy / span;
    const sHook = Math.max(0, (g.hookTip.x - g.col.x) * ux + (g.hookTip.y - g.col.y) * uy);
    const sPark = Math.max(0, (g.parkedAnchor.x - g.col.x) * ux + (g.parkedAnchor.y - g.col.y) * uy);

    const cross = active.crossesXY ? active : parked;
    if (cross.crossesXY) {
      const baseS = active.crossesXY ? sHook : sPark;
      const spanS = span - baseS;
      const ox0 = mx(baseS + cross.txyMin * spanS);
      const ox1 = mx(baseS + cross.txyMax * spanS);
      vCtx.fillStyle = active.hit ? 'rgba(239,68,68,0.28)' : 'rgba(245,158,11,0.22)';
      vCtx.strokeStyle = active.hit ? '#ef4444' : '#f59e0b';
      vCtx.lineWidth = 1.3 * dpr;
      vCtx.fillRect(ox0, mz(state.obs.h), Math.max(5 * dpr, ox1 - ox0), mz(0) - mz(state.obs.h));
      vCtx.strokeRect(ox0, mz(state.obs.h), Math.max(5 * dpr, ox1 - ox0), mz(0) - mz(state.obs.h));
    }

    if (g.isElevated) {
      vCtx.save();
      vCtx.strokeStyle = parked.hit ? 'rgba(239,68,68,0.7)' : 'rgba(148,163,184,0.3)';
      vCtx.lineWidth = 1.2 * dpr;
      vCtx.setLineDash([4 * dpr, 3 * dpr]);
      vCtx.beginPath();
      vCtx.moveTo(mx(sPark), mz(Z_PARK));
      vCtx.lineTo(mx(span), mz(att.z));
      vCtx.stroke();
      vCtx.restore();
    }

    const isHybrid = g.isElevated && g.rz >= att.z;
    const col = active.hit ? '#ef4444' : g.isElevated ? (isHybrid ? '#f59e0b' : '#34d399') : '#f59e0b';
    vCtx.strokeStyle = col;
    vCtx.lineWidth = 2.2 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(mx(0) + 3 * dpr, mz(Z_PARK));
    vCtx.lineTo(mx(0) + 3 * dpr, mz(g.rz));
    vCtx.lineTo(mx(sHook), mz(g.rz));
    vCtx.lineTo(mx(span), mz(att.z));
    vCtx.stroke();

    vCtx.fillStyle = '#050911';
    vCtx.beginPath();
    vCtx.arc(mx(sHook), mz(g.rz), 3.4 * dpr, 0, Math.PI * 2);
    vCtx.fill();
    vCtx.stroke();

    vCtx.fillStyle = 'rgba(56,189,248,0.35)';
    vCtx.strokeStyle = '#38bdf8';
    vCtx.lineWidth = 1.4 * dpr;
    vCtx.fillRect(mx(span) - 9 * dpr, mz(att.z) - 6 * dpr, 18 * dpr, 9 * dpr);
    vCtx.strokeRect(mx(span) - 9 * dpr, mz(att.z) - 6 * dpr, 18 * dpr, 9 * dpr);
  }

  function updateSystemHud(analyses) {
    const blocked = analyses.map((a, i) => (a.active.hit ? CORNERS[i].id : null)).filter(Boolean);
    const anyHybrid = analyses.some((a, i) => a.g.isElevated && a.g.rz >= getAttachments(state.ee)[i].bot.z);
    const sel = state.selectedCorner;
    const { g, active } = analyses[sel];
    const attZ = getAttachments(state.ee)[sel].bot.z;

    statusDot.className = 'status-dot ' + (blocked.length ? 'blocked' : anyHybrid ? 'hybrid' : 'clear');

    const clrTxt = active.crossesXY ? `${Math.round(active.clearanceMm) >= 0 ? '+' : ''}${Math.round(active.clearanceMm)} mm` : 'bypass';
    if (blocked.length) {
      statusLine.textContent = `${blocked.join(', ')} snags blockage · slide rail up to clear`;
    } else if (g.isElevated) {
      statusLine.textContent = `${CORNERS[sel].id} rail ${Math.round(g.rz)} mm · ${clrTxt} clear · +${wsStats.unlockedPct}% unlocked`;
    } else {
      statusLine.textContent = `Clear · parked ${Z_PARK} mm · ${(Math.max(state.frame.w, state.frame.d) / state.frame.h).toFixed(1)}:1`;
    }

    sliceTag.textContent = `${CORNERS[sel].id} SLICE`;
    sliceRegime.className = 'slice-pill ' + (active.hit ? 'danger' : g.rz >= attZ ? 'warn' : 'ok');
    sliceRegime.textContent = active.hit ? 'Blocked' : g.rz >= attZ ? 'Hybrid' : 'Downward';

    statClear.textContent = clrTxt;
    statClear.className = active.hit ? 'danger' : 'ok';
    statUnlock.textContent = `+${wsStats.unlockedPct}%`;
  }

  // =========================================================================
  // VIEW 2: ANIMATED ROUTE & REMOVE HOOK PROCEDURE (FULL-BLEED + 3x LOUPE)
  // =========================================================================
  const PROC_PHASES = [
    { start: 0.00, end: 0.16, title: '01 · Park Low & Soft Slack', short: 'ROUTE · Carriage parked at Z-rail foot beside bottom wire', dot: 'cyan' },
    { start: 0.16, end: 0.34, title: '02 · Snatch-Gate Clip In', short: 'ROUTE · Wire pushes past one-way spring gate into V-groove roller', dot: 'clear' },
    { start: 0.34, end: 0.52, title: '03 · Climb Z-Rail & Feed ΔL', short: 'ROUTE · Carriage climbs while winch feeds coupled ΔL — wire clears blockage', dot: 'clear' },
    { start: 0.52, end: 0.68, title: '04 · Descend & Reel In', short: 'REMOVE · Carriage glides down to park stop while winch reels in ΔL', dot: 'hybrid' },
    { start: 0.68, end: 0.84, title: '05 · Cam-Pin Opens Gate', short: 'REMOVE · Bottom park-stop cam (or thumb tab) pushes spring gate open', dot: 'hybrid' },
    { start: 0.84, end: 1.00, title: '06 · Wire Exits Free', short: 'REMOVE · Wire slips cleanly out open throat back to direct corner path', dot: 'cyan' },
  ];

  function getProcedureKinematics(t) {
    // Rail height normalized 0 (parked at Z=35) -> 1 (elevated at Z=255)
    const climb = smoothstep(0.35, 0.50, t);
    const descend = smoothstep(0.54, 0.67, t);
    const railNorm = climb * (1 - descend);

    // Wire engagement inside hook (0 = outside throat, 1 = seated in V-groove)
    const enterProg = smoothstep(0.18, 0.31, t);
    const exitProg = smoothstep(0.84, 0.96, t);
    const captured = enterProg * (1 - exitProg);

    // Spring keeper gate deflection angle (deg):
    //   Negative = pushed INWARD by wire entering (one-way clip-in)
    //   Positive = pushed OUTWARD by park-stop cam pin / thumb tab to release
    const clipPush = Math.sin(clamp((t - 0.19) / 0.10, 0, 1) * Math.PI);
    const camOpen = smoothstep(0.69, 0.78, t) * (1 - smoothstep(0.95, 1.0, t));
    const gateDeg = -34 * clipPush + 44 * camOpen;

    // Cam release pin engagement (rises slightly when carriage sits at bottom stop during release)
    const camEngage = smoothstep(0.67, 0.77, t) * (1 - smoothstep(0.93, 0.99, t));

    // Pulley wheel rotation (spins smoothly as carriage climbs & descends with wire captured)
    const wheelAngle = railNorm * 5.2;

    // Slack sag during park & unclip moments
    const slack = (Math.sin(clamp((t - 0.04) / 0.16, 0, 1) * Math.PI) * 0.55) +
                  (Math.sin(clamp((t - 0.82) / 0.14, 0, 1) * Math.PI) * 0.35);

    const phase = PROC_PHASES.find((p) => t >= p.start && t < p.end) || PROC_PHASES[PROC_PHASES.length - 1];

    return { railNorm, captured, enterProg, exitProg, gateDeg, camEngage, wheelAngle, slack, phase };
  }

  function renderProcedure(dpr, w, h) {
    sCtx.clearRect(0, 0, w, h);
    const bg = sCtx.createRadialGradient(w * 0.42, h * 0.46, 30, w * 0.5, h * 0.5, Math.max(w, h) * 0.7);
    bg.addColorStop(0, '#101b30');
    bg.addColorStop(0.62, '#070c16');
    bg.addColorStop(1, '#04070d');
    sCtx.fillStyle = bg;
    sCtx.fillRect(0, 0, w, h);

    const t = state.procT;
    const k = getProcedureKinematics(t);

    // Update top HUD & scrub bar
    statusDot.className = 'status-dot ' + k.phase.dot;
    statusLine.textContent = k.phase.short;
    procPhaseLabel.textContent = k.phase.title;
    const pct = (t * 100).toFixed(2) + '%';
    scrubFill.style.width = pct;
    scrubThumb.style.left = pct;
    scrubTrack.setAttribute('aria-valuenow', String(Math.round(t * 100)));

    // Subtle blueprint grid across full canvas
    const gStep = 34 * dpr;
    sCtx.strokeStyle = 'rgba(56, 189, 248, 0.045)';
    sCtx.lineWidth = 1 * dpr;
    for (let x = 0; x < w; x += gStep) {
      sCtx.beginPath(); sCtx.moveTo(x, 0); sCtx.lineTo(x, h); sCtx.stroke();
    }
    for (let y = 0; y < h; y += gStep) {
      sCtx.beginPath(); sCtx.moveTo(0, y); sCtx.lineTo(w, y); sCtx.stroke();
    }

    // Layout: Left Stage (Full Column + Rail + Blockage + Payload), Right Stage (3x Magnified Snatch-Hook Loupe)
    const isNarrow = w < 860 * dpr;
    const stageLeft = w * 0.06;
    const stageRight = isNarrow ? w * 0.94 : w * 0.57;
    const floorY = h * 0.76;
    const topY = h * 0.20;
    const colH = floorY - topY;

    const colX = stageLeft + 52 * dpr;
    const railX = colX + 20 * dpr;
    const parkY = floorY - colH * 0.13;
    const highY = floorY - colH * 0.68;
    const carY = lerp(parkY, highY, k.railNorm);
    const hookX = railX + Math.min(82 * dpr, (stageRight - stageLeft) * 0.17);
    const spoolX = colX - 24 * dpr;
    const spoolY = floorY - 22 * dpr;
    const entryX = railX + 12 * dpr;
    const entryY = floorY - 18 * dpr;
    const eeX = stageRight - 36 * dpr;
    const eeY = floorY - colH * 0.54;

    // 1. Floor line
    sCtx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    sCtx.lineWidth = 2 * dpr;
    sCtx.beginPath();
    sCtx.moveTo(stageLeft - 14 * dpr, floorY);
    sCtx.lineTo(stageRight + 10 * dpr, floorY);
    sCtx.stroke();

    // 2. 3030 Vertical Aluminum Column
    const colGrad = sCtx.createLinearGradient(colX - 18 * dpr, 0, colX + 12 * dpr, 0);
    colGrad.addColorStop(0, '#334155');
    colGrad.addColorStop(0.5, '#94a3b8');
    colGrad.addColorStop(1, '#475569');
    sCtx.fillStyle = colGrad;
    sCtx.fillRect(colX - 14 * dpr, topY, 26 * dpr, colH);
    sCtx.fillStyle = '#0b1220';
    sCtx.fillRect(colX - 4 * dpr, topY, 6 * dpr, colH);

    // 3. MGN12 Linear Rail + Leadscrew
    sCtx.fillStyle = '#0f172a';
    sCtx.fillRect(railX - 4 * dpr, topY + 14 * dpr, 8 * dpr, colH - 26 * dpr);
    sCtx.strokeStyle = '#38bdf8';
    sCtx.lineWidth = 2.6 * dpr;
    sCtx.beginPath();
    sCtx.moveTo(railX, topY + 18 * dpr);
    sCtx.lineTo(railX, floorY - 12 * dpr);
    sCtx.stroke();

    // Bottom park-stop block + Passive Release Cam Pin
    sCtx.fillStyle = '#1e293b';
    sCtx.strokeStyle = '#64748b';
    sCtx.lineWidth = 1.5 * dpr;
    sCtx.fillRect(railX - 6 * dpr, floorY - 16 * dpr, 24 * dpr, 16 * dpr);
    sCtx.strokeRect(railX - 6 * dpr, floorY - 16 * dpr, 24 * dpr, 16 * dpr);

    // Glowing passive cam-release pin on bottom rail stop
    const pinY = parkY + 26 * dpr - k.camEngage * 10 * dpr;
    sCtx.strokeStyle = k.camEngage > 0.1 ? '#fbbf24' : '#64748b';
    sCtx.lineWidth = 3 * dpr;
    sCtx.beginPath();
    sCtx.moveTo(hookX - 10 * dpr, floorY);
    sCtx.lineTo(hookX - 10 * dpr, pinY);
    sCtx.stroke();
    sCtx.fillStyle = k.camEngage > 0.1 ? '#fbbf24' : '#475569';
    sCtx.beginPath();
    sCtx.arc(hookX - 10 * dpr, pinY, 4 * dpr, 0, Math.PI * 2);
    sCtx.fill();

    // 4. Bottom Corner NEMA 17 Winch Spool (rotates synchronously with coupled feed!)
    sCtx.save();
    sCtx.translate(spoolX, spoolY);
    sCtx.fillStyle = '#1e293b';
    sCtx.strokeStyle = '#94a3b8';
    sCtx.lineWidth = 1.6 * dpr;
    sCtx.beginPath();
    sCtx.arc(0, 0, 15 * dpr, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.stroke();
    sCtx.rotate(-k.wheelAngle * 1.4);
    sCtx.strokeStyle = '#38bdf8';
    sCtx.lineWidth = 2 * dpr;
    sCtx.beginPath();
    sCtx.moveTo(-9 * dpr, 0); sCtx.lineTo(9 * dpr, 0);
    sCtx.moveTo(0, -9 * dpr); sCtx.lineTo(0, 9 * dpr);
    sCtx.stroke();
    sCtx.restore();

    // 5. Floor Blockage in the workspace corridor
    const obsX = lerp(hookX, eeX, 0.36);
    const obsW = (eeX - hookX) * 0.24;
    const obsH = colH * 0.42;
    const obsTop = floorY - obsH;

    // Check if unhooked wire currently sits lower than obstacle top
    const wireAtObsX = (obsX - entryX) / (eeX - entryX);
    const directYAtObs = lerp(entryY, eeY, wireAtObsX);
    const hookWireYAtObs = lerp(carY, eeY, (obsX - hookX) / (eeX - hookX));
    const effYAtObs = lerp(directYAtObs, hookWireYAtObs, k.captured);
    const isClearing = effYAtObs < obsTop - 4 * dpr;

    sCtx.fillStyle = isClearing ? 'rgba(245, 158, 11, 0.16)' : 'rgba(239, 68, 68, 0.16)';
    sCtx.strokeStyle = isClearing ? 'rgba(245, 158, 11, 0.72)' : 'rgba(239, 68, 68, 0.65)';
    sCtx.lineWidth = 1.6 * dpr;
    sCtx.beginPath();
    sCtx.roundRect(obsX, obsTop, obsW, obsH, 5 * dpr);
    sCtx.fill();
    sCtx.stroke();

    sCtx.font = `700 ${10 * dpr}px "JetBrains Mono", monospace`;
    sCtx.fillStyle = isClearing ? '#fcd34d' : '#fca5a5';
    sCtx.textAlign = 'center';
    sCtx.fillText('BLOCKAGE', obsX + obsW * 0.5, obsTop + obsH * 0.55);

    // 6. Sliding Linear-Rail Carriage + Outreaching Hook Arm
    const carCol = k.captured > 0.5 ? '#34d399' : '#38bdf8';
    sCtx.fillStyle = '#0f172a';
    sCtx.strokeStyle = carCol;
    sCtx.lineWidth = 2 * dpr;
    sCtx.beginPath();
    sCtx.roundRect(railX - 8 * dpr, carY - 16 * dpr, 16 * dpr, 32 * dpr, 4 * dpr);
    sCtx.fill();
    sCtx.stroke();

    // Cantilever arm
    sCtx.fillStyle = 'rgba(52, 211, 153, 0.16)';
    sCtx.beginPath();
    sCtx.moveTo(railX + 8 * dpr, carY - 8 * dpr);
    sCtx.lineTo(hookX, carY - 6 * dpr);
    sCtx.lineTo(hookX, carY + 6 * dpr);
    sCtx.lineTo(railX + 8 * dpr, carY + 14 * dpr);
    sCtx.closePath();
    sCtx.fill();
    sCtx.stroke();

    // Mini hook tip ring on left stage
    sCtx.fillStyle = '#050911';
    sCtx.beginPath();
    sCtx.arc(hookX, carY, 9 * dpr, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.stroke();

    // 7. Bottom Wire Path (smoothly morphs between free direct path & hooked elevated path!)
    const wireCol = k.captured > 0.5 ? '#34d399' : '#f59e0b';
    sCtx.save();
    sCtx.strokeStyle = wireCol;
    sCtx.lineWidth = 2.8 * dpr;
    sCtx.lineJoin = 'round';
    sCtx.beginPath();
    sCtx.moveTo(spoolX, spoolY);
    sCtx.lineTo(entryX, entryY);
    if (k.captured > 0.02) {
      // Smoothly pull wire midpoint into the hook tip as it clips in/out
      const directMidX = hookX;
      const directMidY = lerp(entryY, eeY, (hookX - entryX) / (eeX - entryX)) + k.slack * 18 * dpr;
      const wx = lerp(directMidX, hookX, k.captured);
      const wy = lerp(directMidY, carY, k.captured);
      const guideX = lerp(entryX, railX + 10 * dpr, k.captured);
      const guideY = lerp(entryY, carY + 6 * dpr, k.captured * k.railNorm);
      sCtx.lineTo(guideX, guideY);
      sCtx.lineTo(wx, wy);
      sCtx.lineTo(eeX, eeY);
    } else {
      const midX = (entryX + eeX) * 0.5;
      const midY = (entryY + eeY) * 0.5 + k.slack * 22 * dpr;
      sCtx.quadraticCurveTo(midX, midY, eeX, eeY);
    }
    sCtx.stroke();
    sCtx.restore();

    // Clearance callout when elevated above blockage
    if (isClearing && k.railNorm > 0.6) {
      const cx = obsX + obsW * 0.5;
      sCtx.strokeStyle = '#34d399';
      sCtx.lineWidth = 1.6 * dpr;
      sCtx.beginPath();
      sCtx.moveTo(cx, effYAtObs + 4 * dpr);
      sCtx.lineTo(cx, obsTop - 3 * dpr);
      sCtx.stroke();
      sCtx.fillStyle = '#6ee7b7';
      sCtx.font = `700 ${10.5 * dpr}px "JetBrains Mono", monospace`;
      sCtx.textAlign = 'center';
      sCtx.fillText('CLEAR OVER BLOCKAGE', cx, effYAtObs - 10 * dpr);
    }

    // 8. Far End-Effector Payload
    sCtx.fillStyle = 'rgba(56, 189, 248, 0.24)';
    sCtx.strokeStyle = '#38bdf8';
    sCtx.lineWidth = 2 * dpr;
    sCtx.beginPath();
    sCtx.roundRect(eeX - 24 * dpr, eeY - 12 * dpr, 48 * dpr, 18 * dpr, 4 * dpr);
    sCtx.fill();
    sCtx.stroke();
    sCtx.fillStyle = '#7dd3fc';
    sCtx.font = `700 ${10 * dpr}px "JetBrains Mono", monospace`;
    sCtx.textAlign = 'center';
    sCtx.fillText('PAYLOAD', eeX, eeY - 20 * dpr);

    // Column motion arrow during climb / descend
    if (t > 0.34 && t < 0.51) {
      drawMotionArrow(sCtx, railX - 28 * dpr, carY + 34 * dpr, railX - 28 * dpr, carY - 34 * dpr, '#34d399', 'CLIMB', dpr);
    } else if (t > 0.53 && t < 0.68) {
      drawMotionArrow(sCtx, railX - 28 * dpr, carY - 34 * dpr, railX - 28 * dpr, carY + 34 * dpr, '#f59e0b', 'PARK', dpr);
    }

    // =======================================================================
    // 9. RIGHT STAGE: 3x MAGNIFIED SNATCH-HOOK CLOSE-UP LOUPE
    // =======================================================================
    if (!isNarrow) {
      const loupeR = Math.min(w * 0.175, h * 0.285);
      const lx = w * 0.78;
      const ly = h * 0.48;

      // Dashed callout leader lines connecting hook tip on left -> magnified loupe on right
      sCtx.save();
      sCtx.strokeStyle = 'rgba(56, 189, 248, 0.26)';
      sCtx.lineWidth = 1.2 * dpr;
      sCtx.setLineDash([5 * dpr, 5 * dpr]);
      sCtx.beginPath();
      sCtx.moveTo(hookX + 8 * dpr, carY - 8 * dpr);
      sCtx.lineTo(lx - loupeR * 0.72, ly - loupeR * 0.72);
      sCtx.moveTo(hookX + 8 * dpr, carY + 8 * dpr);
      sCtx.lineTo(lx - loupeR * 0.72, ly + loupeR * 0.72);
      sCtx.stroke();
      sCtx.restore();

      // Loupe backdrop circle
      sCtx.save();
      sCtx.beginPath();
      sCtx.arc(lx, ly, loupeR, 0, Math.PI * 2);
      sCtx.fillStyle = 'rgba(6, 11, 20, 0.94)';
      sCtx.fill();
      sCtx.strokeStyle = k.captured > 0.5 ? 'rgba(52, 211, 153, 0.55)' : 'rgba(56, 189, 248, 0.45)';
      sCtx.lineWidth = 2 * dpr;
      sCtx.stroke();
      sCtx.clip();

      // Subtle crosshair inside loupe
      sCtx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      sCtx.lineWidth = 1 * dpr;
      sCtx.beginPath();
      sCtx.moveTo(lx - loupeR, ly); sCtx.lineTo(lx + loupeR, ly);
      sCtx.moveTo(lx, ly - loupeR); sCtx.lineTo(lx, ly + loupeR);
      sCtx.stroke();

      // Scale reference inside loupe
      const S = loupeR / 115;

      // Cantilever arm entering from left
      sCtx.fillStyle = '#112233';
      sCtx.strokeStyle = '#34d399';
      sCtx.lineWidth = 2.2 * S;
      sCtx.beginPath();
      sCtx.moveTo(lx - 130 * S, ly - 24 * S);
      sCtx.lineTo(lx - 26 * S, ly - 24 * S);
      sCtx.lineTo(lx - 26 * S, ly + 24 * S);
      sCtx.lineTo(lx - 130 * S, ly + 42 * S);
      sCtx.closePath();
      sCtx.fill();
      sCtx.stroke();

      // Open-Throat C-Hook Shroud (top arch + rear spine; open throat on lower-right!)
      sCtx.strokeStyle = '#94a3b8';
      sCtx.lineWidth = 10 * S;
      sCtx.lineCap = 'round';
      sCtx.beginPath();
      sCtx.arc(lx, ly, 46 * S, Math.PI * 0.72, Math.PI * 2.02, false);
      sCtx.stroke();

      // Rotating V-Groove Pulley Sheave (Ø24-30 mm)
      sCtx.save();
      sCtx.translate(lx, ly);
      sCtx.fillStyle = '#0f172a';
      sCtx.strokeStyle = '#38bdf8';
      sCtx.lineWidth = 3 * S;
      sCtx.beginPath();
      sCtx.arc(0, 0, 30 * S, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.stroke();

      // Inner V-groove track ring
      sCtx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      sCtx.lineWidth = 2 * S;
      sCtx.beginPath();
      sCtx.arc(0, 0, 21 * S, 0, Math.PI * 2);
      sCtx.stroke();

      // Rotating pulley spokes
      sCtx.rotate(k.wheelAngle);
      sCtx.strokeStyle = '#64748b';
      sCtx.lineWidth = 2.4 * S;
      for (let a = 0; a < 3; a++) {
        const ang = (a * Math.PI) / 3;
        sCtx.beginPath();
        sCtx.moveTo(Math.cos(ang) * -18 * S, Math.sin(ang) * -18 * S);
        sCtx.lineTo(Math.cos(ang) * 18 * S, Math.sin(ang) * 18 * S);
        sCtx.stroke();
      }
      // Center axle pin
      sCtx.fillStyle = '#e2e8f0';
      sCtx.beginPath();
      sCtx.arc(0, 0, 5.5 * S, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.restore();

      // Pivoting Spring-Loaded Keeper Gate closing the lower-right throat!
      // Pivot at lower-left of C-hook: angle ~ 0.72*PI -> (lx + 46*cos, ly + 46*sin)
      const pivX = lx + Math.cos(Math.PI * 0.72) * 46 * S;
      const pivY = ly + Math.sin(Math.PI * 0.72) * 46 * S;
      const tipRestX = lx + Math.cos(Math.PI * 0.02) * 46 * S;
      const tipRestY = ly + Math.sin(Math.PI * 0.02) * 46 * S;
      const baseAng = Math.atan2(tipRestY - pivY, tipRestX - pivX);
      const gateLen = Math.hypot(tipRestX - pivX, tipRestY - pivY);
      const curAng = baseAng + (k.gateDeg * Math.PI) / 180;

      // Passive Cam-Release Pin rising from below when removing wire (Phase 05-06)
      if (k.camEngage > 0.01) {
        const camX = pivX + Math.cos(curAng + 0.55) * 26 * S;
        const camTipY = pivY + Math.sin(curAng + 0.55) * 26 * S + (1 - k.camEngage) * 42 * S;
        sCtx.strokeStyle = '#fbbf24';
        sCtx.lineWidth = 6 * S;
        sCtx.lineCap = 'round';
        sCtx.beginPath();
        sCtx.moveTo(camX, ly + loupeR);
        sCtx.lineTo(camX, camTipY);
        sCtx.stroke();
        sCtx.fillStyle = '#fde68a';
        sCtx.font = `700 ${9 * S}px "JetBrains Mono", monospace`;
        sCtx.textAlign = 'left';
        sCtx.fillText('CAM PIN', camX + 8 * S, Math.min(ly + loupeR - 18 * S, camTipY + 18 * S));
      }

      // Draw Spring Keeper Gate + Release Tab
      sCtx.save();
      sCtx.translate(pivX, pivY);
      sCtx.rotate(curAng);
      sCtx.strokeStyle = k.camEngage > 0.1 ? '#fbbf24' : '#f59e0b';
      sCtx.lineWidth = 6 * S;
      sCtx.lineCap = 'round';
      sCtx.beginPath();
      sCtx.moveTo(0, 0);
      sCtx.lineTo(gateLen, 0);
      sCtx.stroke();
      // Small lower release cam tab sticking out behind pivot
      sCtx.lineWidth = 4.5 * S;
      sCtx.beginPath();
      sCtx.moveTo(10 * S, 2 * S);
      sCtx.lineTo(20 * S, 16 * S);
      sCtx.stroke();
      // Torsion spring pivot dot
      sCtx.fillStyle = '#0f172a';
      sCtx.strokeStyle = '#fde68a';
      sCtx.lineWidth = 2 * S;
      sCtx.beginPath();
      sCtx.arc(0, 0, 5.5 * S, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.stroke();
      sCtx.restore();

      // Wire passing through / clipping into / exiting the V-groove roller inside the loupe!
      // Wire seat position: outside throat (lower-right +55,+58) -> inside V-groove (0, -21)
      let wireOffsetX = 0;
      let wireOffsetY = 0;
      if (t < 0.34) {
        const p = smoothstep(0.16, 0.32, t);
        wireOffsetX = lerp(56 * S, 0, p);
        wireOffsetY = lerp(54 * S, -21 * S, p);
      } else if (t > 0.80) {
        const p = smoothstep(0.83, 0.97, t);
        wireOffsetX = lerp(0, 62 * S, p);
        wireOffsetY = lerp(-21 * S, 56 * S, p);
      } else {
        wireOffsetX = 0;
        wireOffsetY = -21 * S;
      }

      const wx = lx + wireOffsetX;
      const wy = ly + wireOffsetY;

      // Draw wire entering from bottom-left (from spool) and exiting right (to payload)
      sCtx.save();
      sCtx.strokeStyle = k.captured > 0.5 ? '#34d399' : '#f59e0b';
      sCtx.lineWidth = 3.4 * S;
      sCtx.beginPath();
      if (k.captured > 0.7) {
        // Wrapped neatly around upper arc of V-groove pulley
        sCtx.moveTo(lx - 21 * S, ly + loupeR);
        sCtx.lineTo(lx - 21 * S, ly);
        sCtx.arc(lx, ly, 21 * S, Math.PI, -Math.PI * 0.44, false);
        sCtx.lineTo(lx + loupeR, ly - 24 * S);
      } else {
        // Passing through throat during clip-in / release
        sCtx.moveTo(lx - 58 * S, ly + loupeR);
        sCtx.quadraticCurveTo(wx, wy, lx + loupeR, ly + 10 * S);
      }
      sCtx.stroke();

      // Highlighted wire cross-section dot at contact point
      sCtx.fillStyle = '#ffffff';
      sCtx.beginPath();
      sCtx.arc(wx, wy, 4.5 * S, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.restore();

      sCtx.restore();

      // Clean unclipped captions above and below the loupe ring
      sCtx.save();
      sCtx.font = `700 ${10.5 * dpr}px "JetBrains Mono", monospace`;
      sCtx.fillStyle = '#94a3b8';
      sCtx.textAlign = 'center';
      sCtx.fillText('3× SNATCH-HOOK CLOSE-UP', lx, ly - loupeR - 14 * dpr);

      const gateStateTxt =
        k.gateDeg < -5 ? 'SPRING GATE DEFLECTS IN' :
        k.gateDeg > 8 ? 'GATE OPEN · WIRE RELEASING' :
        k.captured > 0.5 ? 'LOCKED IN V-GROOVE' : 'STANDBY';
      sCtx.fillStyle = k.gateDeg > 8 ? '#fde68a' : k.captured > 0.5 ? '#6ee7b7' : '#7dd3fc';
      sCtx.fillText(gateStateTxt, lx, ly + loupeR + 22 * dpr);
      sCtx.restore();
    }
  }

  function drawMotionArrow(ctx, x1, y1, x2, y2, color, label, dpr) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2.2 * dpr;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const hl = 8 * dpr;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - hl * Math.cos(ang - 0.45), y2 - hl * Math.sin(ang - 0.45));
    ctx.lineTo(x2 - hl * Math.cos(ang + 0.45), y2 - hl * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();
    ctx.font = `700 ${9.5 * dpr}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.fillText(label, x1 - 7 * dpr, (y1 + y2) * 0.5 + 3 * dpr);
    ctx.restore();
  }

  // =========================================================================
  // MAIN LOOP
  // =========================================================================
  let lastT = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = sceneCanvas.getBoundingClientRect();
    const tw = Math.max(320, Math.round(rect.width * dpr));
    const th = Math.max(320, Math.round(rect.height * dpr));
    if (sceneCanvas.width !== tw || sceneCanvas.height !== th) {
      sceneCanvas.width = tw;
      sceneCanvas.height = th;
    }

    if (state.view === 'system') {
      if (!drag || drag.kind !== 'orbit') {
        cam.yaw += (targetCam.yaw - cam.yaw) * 0.14;
        cam.pitch += (targetCam.pitch - cam.pitch) * 0.14;
        cam.zoom += (targetCam.zoom - cam.zoom) * 0.14;
      }

      if (state.sweeping) {
        state.sweepPhase += dt * 0.65;
        state.ee.x = Math.cos(state.sweepPhase) * (state.frame.w * 0.34);
        state.ee.y = Math.sin(state.sweepPhase * 1.15) * (state.frame.d * 0.32);
        const dxo = state.ee.x - state.obs.x;
        const dyo = state.ee.y - state.obs.y;
        const minC = Math.max(state.obs.w, state.obs.d) * 0.68 + 75;
        const d = Math.hypot(dxo, dyo);
        if (d < minC && d > 1e-3) {
          state.ee.x = clamp(state.obs.x + (dxo / d) * minC, -state.frame.w / 2 + 95, state.frame.w / 2 - 95);
          state.ee.y = clamp(state.obs.y + (dyo / d) * minC, -state.frame.d / 2 + 95, state.frame.d / 2 - 95);
        }
      }

      const zMax = maxRailZ();
      for (let i = 0; i < 4; i++) {
        if (state.mode === 'parked') state.targetRailZ[i] = Z_PARK;
        else if (state.mode === 'auto') state.targetRailZ[i] = computeOptimalRailZ(i, state.ee);
        else state.targetRailZ[i] = clamp(state.targetRailZ[i], Z_PARK, zMax);

        state.railZ[i] += (state.targetRailZ[i] - state.railZ[i]) * Math.min(1, dt * 11);
        if (Math.abs(state.targetRailZ[i] - state.railZ[i]) < 0.25) state.railZ[i] = state.targetRailZ[i];
      }

      const analyses = render3D(dpr, tw, th);
      renderSlice(analyses);
      updateSystemHud(analyses);
    } else {
      if (state.procPlaying && !state.procScrubbing) {
        state.procT = (state.procT + dt * 0.075) % 1;
      }
      renderProcedure(dpr, tw, th);
    }

    requestAnimationFrame(tick);
  }

  // =========================================================================
  // POINTER & KEYBOARD INTERACTIONS
  // =========================================================================
  function getPt(ev) {
    const rect = sceneCanvas.getBoundingClientRect();
    const dpr = sceneCanvas.width / Math.max(1, rect.width);
    const cx = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const cy = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return { x: (cx - rect.left) * dpr, y: (cy - rect.top) * dpr, dpr };
  }

  function pick(pt) {
    let bestCar = null;
    let bestD = Infinity;
    for (const c of hitCarriages) {
      const d = Math.hypot(pt.x - c.x, pt.y - c.y);
      if (d <= c.r && d < bestD) { bestD = d; bestCar = c; }
    }
    if (bestCar) return { kind: 'carriage', index: bestCar.index };
    if (Math.hypot(pt.x - hitPayload.x, pt.y - hitPayload.y) <= hitPayload.r) return { kind: 'payload' };
    if (Math.hypot(pt.x - hitObstacle.x, pt.y - hitObstacle.y) <= hitObstacle.r) return { kind: 'obstacle' };
    return null;
  }

  function setCursor() {
    sceneCanvas.classList.remove('dragging', 'hover-target', 'hover-carriage', 'procedure-cursor');
    if (state.view === 'procedure') {
      sceneCanvas.classList.add('procedure-cursor');
      return;
    }
    if (drag) sceneCanvas.classList.add(drag.kind === 'carriage' ? 'hover-carriage' : 'dragging');
    else if (hoveredTarget?.kind === 'carriage') sceneCanvas.classList.add('hover-carriage');
    else if (hoveredTarget) sceneCanvas.classList.add('hover-target');
  }

  sceneCanvas.addEventListener('mousedown', (ev) => {
    if (state.view !== 'system') return;
    const pt = getPt(ev);
    const hit = pick(pt);
    if (hit?.kind === 'carriage') {
      state.selectedCorner = hit.index;
      setMode('manual');
      drag = { kind: 'carriage', index: hit.index, startY: pt.y, startZ: state.railZ[hit.index], dpr: pt.dpr };
    } else if (hit?.kind === 'payload') {
      setSweep(false);
      drag = { kind: 'payload', shift: Boolean(ev.shiftKey), startY: pt.y, startZ: state.ee.z, dpr: pt.dpr };
    } else if (hit?.kind === 'obstacle') {
      drag = { kind: 'obstacle' };
    } else {
      drag = { kind: 'orbit', startX: pt.x, startY: pt.y, startYaw: cam.yaw, startPitch: cam.pitch, dpr: pt.dpr };
    }
    setCursor();
    ev.preventDefault();
  });

  window.addEventListener('mousemove', (ev) => {
    if (state.procScrubbing) {
      updateScrubFromClientX(ev.clientX);
      return;
    }
    if (state.view !== 'system') return;
    const pt = getPt(ev);
    if (!drag) {
      hoveredTarget = pick(pt);
      setCursor();
      return;
    }
    if (drag.kind === 'orbit') {
      cam.yaw = drag.startYaw + ((pt.x - drag.startX) / drag.dpr) * 0.0075;
      cam.pitch = clamp(drag.startPitch + ((pt.y - drag.startY) / drag.dpr) * 0.0075, 0.04, Math.PI / 2 - 0.01);
      targetCam = { ...cam };
    } else if (drag.kind === 'carriage') {
      const nextZ = clamp(Math.round(drag.startZ + ((drag.startY - pt.y) / drag.dpr) * (state.frame.h / 240)), Z_PARK, maxRailZ());
      state.targetRailZ[drag.index] = nextZ;
      state.railZ[drag.index] = nextZ;
    } else if (drag.kind === 'payload') {
      if (ev.shiftKey || drag.shift) {
        state.ee.z = clamp(Math.round(drag.startZ + ((drag.startY - pt.y) / drag.dpr) * 1.6), 45, state.frame.h - 45);
        syncDrawer();
      } else {
        const wp = unprojectZ(pt.x, pt.y, state.ee.z);
        if (wp) {
          state.ee.x = clamp(wp.x, -state.frame.w / 2 + 85, state.frame.w / 2 - 85);
          state.ee.y = clamp(wp.y, -state.frame.d / 2 + 85, state.frame.d / 2 - 85);
        }
      }
    } else if (drag.kind === 'obstacle') {
      const wp = unprojectZ(pt.x, pt.y, state.obs.h * 0.5);
      if (wp) {
        state.obs.x = clamp(wp.x, -state.frame.w / 2 + state.obs.w / 2 + 45, state.frame.w / 2 - state.obs.w / 2 - 45);
        state.obs.y = clamp(wp.y, -state.frame.d / 2 + state.obs.d / 2 + 45, state.frame.d / 2 - state.obs.d / 2 - 45);
      }
    }
  });

  window.addEventListener('mouseup', () => {
    if (state.procScrubbing) state.procScrubbing = false;
    if (!drag) return;
    drag = null;
    setCursor();
  });

  sceneCanvas.addEventListener('wheel', (ev) => {
    if (state.view !== 'system') return;
    ev.preventDefault();
    targetCam.zoom = clamp(targetCam.zoom * (ev.deltaY > 0 ? 0.92 : 1.08), 0.52, 2.2);
    cam.zoom = targetCam.zoom;
  }, { passive: false });

  // Scrub bar controls (Route / Remove view)
  function updateScrubFromClientX(clientX) {
    const rect = scrubTrack.getBoundingClientRect();
    state.procT = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 0.999);
  }

  scrubTrack.addEventListener('mousedown', (ev) => {
    state.procScrubbing = true;
    state.procPlaying = false;
    syncProcPlayBtn();
    updateScrubFromClientX(ev.clientX);
    ev.preventDefault();
  });

  function syncProcPlayBtn() {
    btnProcPlay.textContent = state.procPlaying ? '⏸' : '▶';
    btnProcPlay.classList.toggle('active', state.procPlaying);
  }

  btnProcPlay.addEventListener('click', () => {
    state.procPlaying = !state.procPlaying;
    syncProcPlayBtn();
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.code === 'Space' && document.activeElement?.tagName !== 'INPUT') {
      ev.preventDefault();
      if (state.view === 'procedure') {
        state.procPlaying = !state.procPlaying;
        syncProcPlayBtn();
      } else {
        setSweep(!state.sweeping);
      }
    }
  });

  // View switching
  function setView(v) {
    state.view = v;
    tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    const isSys = v === 'system';
    sliceHud.hidden = !isSys;
    systemDock.hidden = !isSys;
    procedureDock.hidden = isSys;
    gestureLine.textContent = isSys
      ? 'Drag corner rail ↕ · payload · blockage · space to orbit'
      : 'Scrub timeline to inspect clip-in routing (01–03) & cam-pin removal (04–06)';
    setCursor();
  }

  tabBtns.forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  // System dock & drawer controls
  function setMode(m) {
    state.mode = m;
    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
  }

  function setSweep(on) {
    state.sweeping = Boolean(on);
    btnSweep.classList.toggle('active', state.sweeping);
    btnSweep.textContent = state.sweeping ? '⏸' : '▶';
    if (state.sweeping && state.mode === 'parked') setMode('auto');
  }

  function syncDrawer() {
    sliderW.value = String(state.frame.w); valW.textContent = `${state.frame.w} mm`;
    sliderD.value = String(state.frame.d); valD.textContent = `${state.frame.d} mm`;
    sliderH.value = String(state.frame.h); valH.textContent = `${state.frame.h} mm`;
    sliderHookOut.value = String(state.hookOutreach); valHookOut.textContent = `${state.hookOutreach} mm`;
    sliderObsH.max = String(Math.max(180, state.frame.h - 50));
    state.obs.h = clamp(state.obs.h, 50, Number(sliderObsH.max));
    sliderObsH.value = String(state.obs.h); valObsH.textContent = `${state.obs.h} mm`;
    sliderEeZ.max = String(Math.max(120, state.frame.h - 45));
    state.ee.z = clamp(state.ee.z, 45, Number(sliderEeZ.max));
    sliderEeZ.value = String(state.ee.z); valEeZ.textContent = `${state.ee.z} mm`;
    const r = (Math.max(state.frame.w, state.frame.d) / state.frame.h).toFixed(1);
    btnRatio.textContent = state.preset === 'wide' ? `${r}:1 Wide` : `${r}:1 Cube`;
  }

  modeBtns.forEach((b) => b.addEventListener('click', () => {
    setMode(b.dataset.mode);
    if (b.dataset.mode === 'manual' && state.targetRailZ.every((z) => z <= Z_PARK + 2)) {
      const zOpt = computeOptimalRailZ(state.selectedCorner, state.ee);
      state.targetRailZ[state.selectedCorner] = zOpt > Z_PARK + 5 ? zOpt : Math.round(state.frame.h * 0.52);
    }
  }));

  btnSweep.addEventListener('click', () => setSweep(!state.sweeping));

  btnRatio.addEventListener('click', () => {
    setSweep(false);
    if (state.preset === 'wide') {
      state.preset = 'cube';
      state.frame = { w: 500, d: 500, h: 450 };
      state.hookOutreach = 45;
      state.ee = { x: 110, y: 105, z: 245 };
      state.obs = { x: -65, y: -55, w: 120, d: 120, h: 170 };
      state.targetRailZ = [Z_PARK, Z_PARK, 225, Z_PARK];
    } else {
      state.preset = 'wide';
      state.frame = { w: 1600, d: 1200, h: 450 };
      state.hookOutreach = 75;
      state.ee = { x: 430, y: 290, z: 255 };
      state.obs = { x: -240, y: -155, w: 230, d: 230, h: 185 };
      state.targetRailZ = [Z_PARK, Z_PARK, 235, Z_PARK];
    }
    syncDrawer();
  });

  btnDrawer.addEventListener('click', () => {
    const open = settingsDrawer.hidden;
    settingsDrawer.hidden = !open;
    btnDrawer.classList.toggle('active', open);
    btnDrawer.setAttribute('aria-expanded', String(open));
  });

  sliderW.addEventListener('input', () => { state.frame.w = Number(sliderW.value); state.ee.x = clamp(state.ee.x, -state.frame.w / 2 + 85, state.frame.w / 2 - 85); syncDrawer(); });
  sliderD.addEventListener('input', () => { state.frame.d = Number(sliderD.value); state.ee.y = clamp(state.ee.y, -state.frame.d / 2 + 85, state.frame.d / 2 - 85); syncDrawer(); });
  sliderH.addEventListener('input', () => { state.frame.h = Number(sliderH.value); syncDrawer(); });
  sliderHookOut.addEventListener('input', () => { state.hookOutreach = Number(sliderHookOut.value); syncDrawer(); });
  sliderObsH.addEventListener('input', () => { state.obs.h = Number(sliderObsH.value); syncDrawer(); });
  sliderEeZ.addEventListener('input', () => { state.ee.z = Number(sliderEeZ.value); syncDrawer(); });

  syncDrawer();
  setView('system');
  requestAnimationFrame(tick);
})();
