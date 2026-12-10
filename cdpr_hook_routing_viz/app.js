'use strict';

/**
 * Minimalistic Visual-First 3D Explorer for the 30x30 8-Cable CDPR
 * with Static Passive Corner J-Hooks (Zero Additional Motors).
 *
 * View 1 ("3D System"): Interactive 3D CDPR + clickable static corner J-hooks + workspace map.
 * View 2 ("Hook / Unhook"): Live 3D 0-motor choreography where the remaining 7 motors fly the
 *   payload around corner C3 to hook & unhook wire C3 over a passive J-hook horn + 3x close-up loupe.
 */
(() => {
  const sceneCanvas = document.getElementById('sceneCanvas');
  const sCtx = sceneCanvas.getContext('2d');
  const sliceCanvas = document.getElementById('sliceCanvas');
  const vCtx = sliceCanvas.getContext('2d');

  // Minimal HUD elements
  const statusDot = document.getElementById('statusDot');
  const statusLine = document.getElementById('statusLine');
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

  const sliderW = document.getElementById('sliderW');
  const sliderD = document.getElementById('sliderD');
  const sliderH = document.getElementById('sliderH');
  const sliderHookZ = document.getElementById('sliderHookZ');
  const sliderHookOut = document.getElementById('sliderHookOut');
  const sliderObsH = document.getElementById('sliderObsH');
  const sliderEeZ = document.getElementById('sliderEeZ');

  const valW = document.getElementById('valW');
  const valD = document.getElementById('valD');
  const valH = document.getElementById('valH');
  const valHookZ = document.getElementById('valHookZ');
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
  const INV_SQRT2 = Math.SQRT1_2;

  const CAM_SYSTEM = { yaw: -0.62, pitch: 0.42, zoom: 0.94 };
  const CAM_PROC = { yaw: -0.82, pitch: 0.34, zoom: 1.06 };
  let cam = { ...CAM_SYSTEM };
  let targetCam = { ...CAM_SYSTEM };

  const state = {
    view: 'system', // 'system' | 'procedure'
    preset: 'wide', // 'wide' | 'cube'
    frame: { w: 1600, d: 1200, h: 450 },
    mode: 'hooked', // 'direct' | 'hooked' | 'auto'
    selectedCorner: 2, // C3
    hookZ: 235,        // Static passive hook mounting height (mm)
    hookOutreach: 90,  // Static cantilever outreach (mm)
    hooked: [false, false, true, false], // Per-corner wire engagement on static hook
    ee: { x: 430, y: 290, z: 255 },
    obs: { x: -240, y: -155, w: 230, d: 230, h: 185 },
    sweeping: false,
    sweepPhase: 0,
    // Procedure choreography timeline [0..1]
    procT: 0.24,
    procPlaying: true,
    procScrubbing: false,
  };

  let lastProj = null;
  let hitPayload = { x: 0, y: 0, r: 32 };
  let hitObstacle = { x: 0, y: 0, r: 36 };
  let hitHooks = [];
  let hoveredTarget = null;
  let drag = null;

  let wsCacheKey = '';
  let wsGrid = null;
  let wsStats = { unlockedPct: 0, activeFreePct: 100, parkedFreePct: 100 };

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function lerp3(a, b, t) {
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
  }

  function smoothstep(a, b, x) {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function cornerCol(i) {
    const c = CORNERS[i];
    return { x: c.sx * (state.frame.w / 2), y: c.sy * (state.frame.d / 2) };
  }

  function cornerDir(i) {
    const c = CORNERS[i];
    return { dx: -c.sx * INV_SQRT2, dy: -c.sy * INV_SQRT2 };
  }

  function getCornerGeom(i) {
    const col = cornerCol(i);
    const dir = cornerDir(i);
    const hz = clamp(state.hookZ, 90, state.frame.h - 55);
    const out = state.hookOutreach;
    // Lateral perpendicular unit vector for rendering the curved J-hook horn
    const lat = { x: -dir.dy, y: dir.dx };

    return {
      col,
      dir,
      lat,
      hz,
      topPulley: { x: col.x + dir.dx * 36, y: col.y + dir.dy * 36, z: state.frame.h - 22 },
      bottomEntry: { x: col.x + dir.dx * 26, y: col.y + dir.dy * 26, z: Z_PARK },
      mountBase: { x: col.x + dir.dx * 18, y: col.y + dir.dy * 18, z: hz },
      hookSeat: { x: col.x + dir.dx * (18 + out), y: col.y + dir.dy * (18 + out), z: hz },
      // Flared side-opening J-hook horn tip (curves slightly upward & laterally to entry side)
      hookHorn: {
        x: col.x + dir.dx * (18 + out + 16) + lat.x * 16,
        y: col.y + dir.dy * (18 + out + 16) + lat.y * 16,
        z: hz + 26,
      },
    };
  }

  function getAttachments(eePos) {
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

  function shouldAutoHook(i, eePos) {
    const g = getCornerGeom(i);
    const att = getAttachments(eePos)[i].bot;
    const directRes = analyzeSegment(g.bottomEntry, att, state.obs);
    if (!directRes.hit && directRes.clearanceMm > 18) return false;
    const hookRes = analyzeSegment(g.hookSeat, att, state.obs);
    return !hookRes.hit || hookRes.clearanceMm > directRes.clearanceMm;
  }

  function computeWorkspaceGrid() {
    const key = [
      state.frame.w, state.frame.d, state.frame.h, state.mode,
      Math.round(state.hookZ), Math.round(state.hookOutreach),
      ...state.hooked.map((b) => (b ? 1 : 0)),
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

    const geoms = CORNERS.map((_, i) => getCornerGeom(i));
    const cells = [];
    let valid = 0;
    let directFree = 0;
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
        let clearD = true;
        let clearA = true;

        for (let i = 0; i < 4; i++) {
          if (analyzeSegment(geoms[i].bottomEntry, atts[i].bot, state.obs).hit) clearD = false;
          const useHook = state.mode === 'auto'
            ? shouldAutoHook(i, testPos)
            : state.mode === 'hooked' && state.hooked[i];
          const anchor = useHook ? geoms[i].hookSeat : geoms[i].bottomEntry;
          if (analyzeSegment(anchor, atts[i].bot, state.obs).hit) clearA = false;
        }

        if (clearD) directFree++;
        if (clearA) activeFree++;
        if (!clearD && clearA) unlocked++;

        if (!clearD && clearA) {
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
      parkedFreePct: Math.round((directFree / d) * 100),
    };
    wsGrid = cells;
    return cells;
  }

  // =========================================================================
  // 0-MOTOR PASSIVE J-HOOK CHOREOGRAPHY (3D PAYLOAD TRAJECTORY AROUND C3)
  // =========================================================================
  function getChoreographyState(t) {
    // Key 3D waypoints around corner C3 (-W/2, -D/2) using ONLY the remaining 7 motors:
    const c3 = cornerCol(2);
    const hMax = Math.max(state.hookZ + 115, state.frame.h - 52);

    // W0: Direct lower working start (near center-left, clear of obstacle)
    const W0 = { x: -160, y: 120, z: 215 };
    // W1: High & close to C3 on OPEN-THROAT side (-Y/+X side of diagonal) -> wire steep above horn
    const W1 = { x: c3.x + 220, y: c3.y + 85, z: hMax };
    // W2: Swept laterally across diagonal over the J-hook horn (+Y side) -> wire drops into throat
    const W2 = { x: c3.x + 110, y: c3.y + 245, z: hMax - 12 };
    // W3: Working far across workspace behind blockage -> wire pulled taut into V-groove seat
    const W3 = { x: 430, y: 290, z: 245 };
    // W4: Return close to C3 & lift high on seated side -> wire lifts off V-groove toward open throat
    const W4 = { x: c3.x + 115, y: c3.y + 240, z: hMax };
    // W5: Reverse lateral sweep back to open-throat side -> wire exits cleanly over horn
    const W5 = { x: c3.x + 235, y: c3.y + 80, z: hMax };

    let pos;
    let phaseIdx = 0;
    if (t < 0.16) {
      phaseIdx = 0;
      pos = lerp3(W0, W1, smoothstep(0.0, 0.16, t));
    } else if (t < 0.32) {
      phaseIdx = 1;
      // Slight upward arc as payload sweeps laterally over the horn
      const u = smoothstep(0.16, 0.32, t);
      pos = lerp3(W1, W2, u);
      pos.z += Math.sin(u * Math.PI) * 18;
    } else if (t < 0.52) {
      phaseIdx = 2;
      pos = lerp3(W2, W3, smoothstep(0.32, 0.48, t));
    } else if (t < 0.68) {
      phaseIdx = 3;
      pos = lerp3(W3, W4, smoothstep(0.52, 0.68, t));
    } else if (t < 0.84) {
      phaseIdx = 4;
      const u = smoothstep(0.68, 0.84, t);
      pos = lerp3(W4, W5, u);
      pos.z += Math.sin(u * Math.PI) * 18;
    } else {
      phaseIdx = 5;
      pos = lerp3(W5, W0, smoothstep(0.84, 1.0, t));
    }

    // Wire capture state on static J-hook C3:
    // Engages smoothly at midpoint of sweep-in (t ~ 0.24..0.33), stays hooked through work & lift,
    // releases cleanly during sweep-out (t ~ 0.74..0.83).
    const engage = smoothstep(0.24, 0.33, t);
    const release = smoothstep(0.73, 0.82, t);
    const hookedBlend = engage * (1 - release);

    const LABELS = [
      { txt: '01 · 7 motors approach high', dot: 'cyan', badge: 'APPROACH' },
      { txt: '02 · Sweep over J-horn', dot: 'clear', badge: 'HOOKING IN' },
      { txt: '03 · Seated · Clears blockage', dot: 'clear', badge: 'SEATED' },
      { txt: '04 · Lift off V-groove', dot: 'hybrid', badge: 'LIFTING' },
      { txt: '05 · Sweep out open throat', dot: 'hybrid', badge: 'UNHOOKING' },
      { txt: '06 · Direct bottom path', dot: 'cyan', badge: 'DIRECT' },
    ];

    return {
      pos,
      hookedBlend,
      phaseIdx,
      meta: LABELS[phaseIdx],
      waypoints: [W0, W1, W2, W3, W4, W5],
    };
  }

  // =========================================================================
  // 3D CAMERA & RENDERING PRIMITIVES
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

  // Draw the static passive J-Hook (boltless 3030 clamp + cantilever truss + curved J-horn + V-groove pulley)
  function drawStaticJHook3D(g, col, basis, w, h, fov, dpr, isSelected, isHover) {
    const trussBot = { x: g.mountBase.x, y: g.mountBase.y, z: g.mountBase.z - 34 };
    // 3030 T-slot static clamp block (zero linear rail, zero motor)
    line3D(g.mountBase, trussBot, basis, w, h, fov, '#cbd5e1', 5.2 * dpr);
    // Cantilever arm & 45-deg gusset rib
    line3D(g.mountBase, g.hookSeat, basis, w, h, fov, col, 3.8 * dpr);
    line3D(trussBot, g.hookSeat, basis, w, h, fov, col, 2.0 * dpr);
    // Flared side-opening J-hook horn curving up from the V-groove pulley seat
    const hornMid = {
      x: (g.hookSeat.x + g.hookHorn.x) * 0.5 + g.dir.dx * 10,
      y: (g.hookSeat.y + g.hookHorn.y) * 0.5 + g.dir.dy * 10,
      z: g.hookSeat.z + 6,
    };
    line3D(g.hookSeat, hornMid, basis, w, h, fov, col, 2.8 * dpr);
    line3D(hornMid, g.hookHorn, basis, w, h, fov, '#fde68a', 2.6 * dpr);

    const pSeat = project(g.hookSeat, basis, w, h, fov);
    const pBase = project(g.mountBase, basis, w, h, fov);

    sCtx.save();
    if (isSelected || isHover) {
      sCtx.strokeStyle = isHover ? '#ffffff' : 'rgba(56, 189, 248, 0.7)';
      sCtx.lineWidth = (isHover ? 2.2 : 1.4) * dpr;
      sCtx.beginPath();
      sCtx.arc(pSeat.x, pSeat.y, 12.5 * dpr, 0, Math.PI * 2);
      sCtx.stroke();
    }
    // Passive V-groove pulley wheel
    sCtx.fillStyle = '#070c16';
    sCtx.strokeStyle = col;
    sCtx.lineWidth = 2.2 * dpr;
    sCtx.beginPath();
    sCtx.arc(pSeat.x, pSeat.y, 6 * dpr, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.stroke();
    sCtx.fillStyle = '#38bdf8';
    sCtx.beginPath();
    sCtx.arc(pSeat.x, pSeat.y, 2 * dpr, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.restore();

    return { pSeat, pBase };
  }

  // =========================================================================
  // 3x MAGNIFIED PASSIVE J-HOOK CLOSE-UP LOUPE (ZERO MOVING PARTS!)
  // =========================================================================
  function renderJHookLoupe(dpr, w, h, choreo, pSeatC3) {
    if (w < 680 * dpr) return;
    const loupeR = Math.min(w * 0.145, h * 0.225);
    const lx = w - loupeR - 30 * dpr;
    const ly = loupeR + 48 * dpr;

    // Subtle leader lines from 3D C3 J-hook -> 3x close-up loupe
    sCtx.save();
    sCtx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
    sCtx.lineWidth = 1.1 * dpr;
    sCtx.setLineDash([4 * dpr, 4 * dpr]);
    sCtx.beginPath();
    sCtx.moveTo(pSeatC3.x, pSeatC3.y);
    sCtx.lineTo(lx - loupeR * 0.72, ly + loupeR * 0.62);
    sCtx.stroke();
    sCtx.restore();

    const t = state.procT;
    const S = loupeR / 108;
    const isSeated = choreo.hookedBlend > 0.5;

    // Loupe circle backdrop
    sCtx.save();
    sCtx.beginPath();
    sCtx.arc(lx, ly, loupeR, 0, Math.PI * 2);
    sCtx.fillStyle = 'rgba(6, 11, 20, 0.92)';
    sCtx.fill();
    sCtx.strokeStyle = isSeated ? 'rgba(52, 211, 153, 0.62)' : 'rgba(56, 189, 248, 0.45)';
    sCtx.lineWidth = 2 * dpr;
    sCtx.stroke();
    sCtx.clip();

    // Subtle grid inside loupe
    sCtx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    sCtx.lineWidth = 1 * dpr;
    sCtx.beginPath();
    sCtx.moveTo(lx - loupeR, ly); sCtx.lineTo(lx + loupeR, ly);
    sCtx.moveTo(lx, ly - loupeR); sCtx.lineTo(lx, ly + loupeR);
    sCtx.stroke();

    // Cantilever support arm from right-back 3030 Z-column
    sCtx.fillStyle = '#0f1f30';
    sCtx.strokeStyle = '#64748b';
    sCtx.lineWidth = 2 * S;
    sCtx.beginPath();
    sCtx.moveTo(lx + 115 * S, ly - 18 * S);
    sCtx.lineTo(lx + 24 * S, ly - 18 * S);
    sCtx.lineTo(lx + 24 * S, ly + 22 * S);
    sCtx.lineTo(lx + 115 * S, ly + 42 * S);
    sCtx.closePath();
    sCtx.fill();
    sCtx.stroke();

    // Passive V-Groove Pulley Wheel (rotates when wire feeds under tension)
    const wheelSpin = smoothstep(0.32, 0.52, t) * 4.5 - smoothstep(0.52, 0.68, t) * 4.5;
    sCtx.save();
    sCtx.translate(lx, ly + 10 * S);
    sCtx.fillStyle = '#0b1322';
    sCtx.strokeStyle = '#38bdf8';
    sCtx.lineWidth = 3 * S;
    sCtx.beginPath();
    sCtx.arc(0, 0, 27 * S, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.stroke();
    // Inner V-groove track
    sCtx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    sCtx.lineWidth = 2 * S;
    sCtx.beginPath();
    sCtx.arc(0, 0, 18 * S, 0, Math.PI * 2);
    sCtx.stroke();
    sCtx.rotate(wheelSpin);
    sCtx.strokeStyle = '#64748b';
    sCtx.lineWidth = 2.2 * S;
    for (let a = 0; a < 3; a++) {
      const ang = (a * Math.PI) / 3;
      sCtx.beginPath();
      sCtx.moveTo(Math.cos(ang) * -15 * S, Math.sin(ang) * -15 * S);
      sCtx.lineTo(Math.cos(ang) * 15 * S, Math.sin(ang) * 15 * S);
      sCtx.stroke();
    }
    sCtx.fillStyle = '#e2e8f0';
    sCtx.beginPath();
    sCtx.arc(0, 0, 5 * S, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.restore();

    // 100% STATIC PASSIVE J-HOOK / SHEPHERD'S-CROOK HORN (Solid printed body, zero moving parts!)
    // Wraps cleanly around right & bottom of pulley, curls up on the left into a flared retention horn,
    // leaving a narrow top-left entry slot that faces away from the working pull!
    sCtx.save();
    sCtx.strokeStyle = '#e2e8f0';
    sCtx.lineWidth = 9 * S;
    sCtx.lineCap = 'round';
    sCtx.lineJoin = 'round';
    sCtx.beginPath();
    // Spine on right -> under pulley saddle -> up left side -> curved J-horn lip
    sCtx.moveTo(lx + 40 * S, ly - 30 * S);
    sCtx.lineTo(lx + 40 * S, ly + 18 * S);
    sCtx.arc(lx, ly + 10 * S, 40 * S, 0.18, Math.PI * 1.06, false);
    // Curved upper entry horn tip flaring outward to catch sweeping wire
    sCtx.quadraticCurveTo(lx - 44 * S, ly - 32 * S, lx - 22 * S, ly - 38 * S);
    sCtx.stroke();

    // Highlighted amber horn guide tip
    sCtx.strokeStyle = '#fbbf24';
    sCtx.lineWidth = 4.5 * S;
    sCtx.beginPath();
    sCtx.moveTo(lx - 39 * S, ly - 8 * S);
    sCtx.quadraticCurveTo(lx - 44 * S, ly - 32 * S, lx - 22 * S, ly - 38 * S);
    sCtx.stroke();
    sCtx.restore();

    // Wire cross-section path gliding over the horn and into/out of the V-groove!
    // Define exact 2D arc points inside the loupe:
    // P_out (entry side, outside horn) -> P_over (above horn) -> P_throat (top slot) -> P_seat (V-groove roller)
    const P_out = { x: lx - 66 * S, y: ly - 16 * S };
    const P_over = { x: lx - 36 * S, y: ly - 60 * S };
    const P_throat = { x: lx + 4 * S, y: ly - 44 * S };
    const P_seat = { x: lx, y: ly - 8 * S };

    // Draw subtle dotted sweep guide arc inside loupe
    sCtx.save();
    sCtx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    sCtx.lineWidth = 1.4 * S;
    sCtx.setLineDash([3 * S, 3 * S]);
    sCtx.beginPath();
    sCtx.moveTo(P_out.x, P_out.y);
    sCtx.quadraticCurveTo(P_over.x, P_over.y, P_throat.x, P_throat.y);
    sCtx.lineTo(P_seat.x, P_seat.y);
    sCtx.stroke();
    sCtx.restore();

    let wx, wy;
    if (t < 0.16) {
      // Approaching high on entry side
      const u = smoothstep(0.0, 0.16, t);
      wx = lerp(lx - 78 * S, P_out.x, u);
      wy = lerp(ly + 42 * S, P_out.y, u);
    } else if (t < 0.26) {
      // Sweeping up and over the curved J-horn lip
      const u = smoothstep(0.16, 0.26, t);
      const qx = lerp(P_out.x, P_over.x, u);
      const qy = lerp(P_out.y, P_over.y, u);
      const rx = lerp(P_over.x, P_throat.x, u);
      const ry = lerp(P_over.y, P_throat.y, u);
      wx = lerp(qx, rx, u);
      wy = lerp(qy, ry, u);
    } else if (t < 0.36) {
      // Dropping into V-groove seat
      const u = smoothstep(0.26, 0.36, t);
      wx = lerp(P_throat.x, P_seat.x, u);
      wy = lerp(P_throat.y, P_seat.y, u);
    } else if (t < 0.56) {
      // Locked tightly in V-groove seat during far work
      wx = P_seat.x;
      wy = P_seat.y;
    } else if (t < 0.68) {
      // Lifting up out of V-groove seat toward open throat
      const u = smoothstep(0.56, 0.68, t);
      wx = lerp(P_seat.x, P_throat.x, u);
      wy = lerp(P_seat.y, P_throat.y, u);
    } else if (t < 0.84) {
      // Reverse sweep out over the J-horn lip
      const u = smoothstep(0.68, 0.84, t);
      const qx = lerp(P_throat.x, P_over.x, u);
      const qy = lerp(P_throat.y, P_over.y, u);
      const rx = lerp(P_over.x, P_out.x, u);
      const ry = lerp(P_over.y, P_out.y, u);
      wx = lerp(qx, rx, u);
      wy = lerp(qy, ry, u);
    } else {
      // Dropping clear back to direct bottom-corner routing
      const u = smoothstep(0.84, 1.0, t);
      wx = lerp(P_out.x, lx - 78 * S, u);
      wy = lerp(P_out.y, ly + 42 * S, u);
    }

    // Wire line entering from bottom corner & glowing cross-section bead
    const wireCol = isSeated ? '#34d399' : '#fbbf24';
    sCtx.save();
    sCtx.strokeStyle = wireCol;
    sCtx.lineWidth = 3.2 * S;
    sCtx.beginPath();
    sCtx.moveTo(lx + 10 * S, ly + loupeR);
    sCtx.lineTo(wx, wy);
    sCtx.stroke();

    // Glowing wire bead + tension direction arrow when seated
    sCtx.fillStyle = '#ffffff';
    sCtx.strokeStyle = wireCol;
    sCtx.lineWidth = 2.4 * S;
    sCtx.beginPath();
    sCtx.arc(wx, wy, 5.2 * S, 0, Math.PI * 2);
    sCtx.fill();
    sCtx.stroke();
    sCtx.restore();

    sCtx.restore(); // End clip

    // Clean unclipped 2-word labels outside the circular loupe
    sCtx.save();
    sCtx.font = `700 ${10 * dpr}px "JetBrains Mono", monospace`;
    sCtx.textAlign = 'center';
    sCtx.fillStyle = '#94a3b8';
    sCtx.fillText('3× PASSIVE J-HOOK', lx, ly - loupeR - 11 * dpr);
    sCtx.fillStyle = isSeated ? '#6ee7b7' : '#fde68a';
    sCtx.fillText(choreo.meta.badge, lx, ly + loupeR + 18 * dpr);
    sCtx.restore();
  }

  // =========================================================================
  // MAIN 3D SCENE RENDERER (POWERS BOTH "3D SYSTEM" & "HOOK / UNHOOK")
  // =========================================================================
  function renderScene3D(dpr, w, h) {
    sCtx.clearRect(0, 0, w, h);
    const bg = sCtx.createRadialGradient(w * 0.46, h * 0.46, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.68);
    bg.addColorStop(0, '#101b30');
    bg.addColorStop(0.62, '#070c16');
    bg.addColorStop(1, '#04070d');
    sCtx.fillStyle = bg;
    sCtx.fillRect(0, 0, w, h);

    const isProc = state.view === 'procedure';
    const choreo = isProc ? getChoreographyState(state.procT) : null;
    const activeEe = isProc ? choreo.pos : state.ee;

    const fw = state.frame.w;
    const fd = state.frame.d;
    const fh = state.frame.h;
    const hw = fw / 2;
    const hd = fd / 2;
    const span = Math.max(fw, fd, fh * 1.45);
    const camCenter = isProc ? { x: -130, y: -40, z: fh * 0.42 } : { x: 0, y: 0, z: fh * 0.34 };
    const basis = buildBasis(camCenter, span);
    const fov = Math.min(w, h) * 1.42;
    lastProj = { basis, w, h, fov, dpr };

    // 1. Floor plate & grid
    poly3D(
      [{ x: -hw, y: -hd, z: 0 }, { x: hw, y: -hd, z: 0 }, { x: hw, y: hd, z: 0 }, { x: -hw, y: hd, z: 0 }],
      basis, w, h, fov, 'rgba(13, 20, 34, 0.54)', 'rgba(56, 189, 248, 0.14)', 1 * dpr
    );
    const step = fw > 1200 ? 200 : 100;
    for (let gx = -Math.floor(hw / step) * step; gx <= hw; gx += step) {
      line3D({ x: gx, y: -hd, z: 0 }, { x: gx, y: hd, z: 0 }, basis, w, h, fov, 'rgba(56,189,248,0.06)', 1 * dpr);
    }
    for (let gy = -Math.floor(hd / step) * step; gy <= hd; gy += step) {
      line3D({ x: -hw, y: gy, z: 0 }, { x: hw, y: gy, z: 0 }, basis, w, h, fov, 'rgba(56,189,248,0.06)', 1 * dpr);
    }

    // 2. Floor workspace recovery heatmap (System view)
    if (!isProc) {
      for (const c of computeWorkspaceGrid()) {
        poly3D(
          [{ x: c.x0, y: c.y0, z: 1 }, { x: c.x1, y: c.y0, z: 1 }, { x: c.x1, y: c.y1, z: 1 }, { x: c.x0, y: c.y1, z: 1 }],
          basis, w, h, fov,
          c.status === 'unlocked' ? 'rgba(16, 185, 129, 0.24)' : 'rgba(239, 68, 68, 0.18)',
          c.status === 'unlocked' ? 'rgba(52, 211, 153, 0.18)' : 'rgba(239, 68, 68, 0.12)',
          0.6 * dpr
        );
      }
    }

    // 3. 3D Choreography Trajectory Ribbon (Hook / Unhook view)
    if (isProc) {
      const sampleRibbon = (t0, t1, color, width) => {
        sCtx.save();
        sCtx.strokeStyle = color;
        sCtx.lineWidth = width * dpr;
        sCtx.beginPath();
        for (let k = 0; k <= 36; k++) {
          const tt = lerp(t0, t1, k / 36);
          const p = project(getChoreographyState(tt).pos, basis, w, h, fov);
          if (k === 0) sCtx.moveTo(p.x, p.y);
          else sCtx.lineTo(p.x, p.y);
        }
        sCtx.stroke();
        sCtx.restore();
      };
      // Hook-in ribbon (emerald) vs Unhook-out ribbon (amber)
      sampleRibbon(0.0, 0.50, state.procT < 0.52 ? 'rgba(52, 211, 153, 0.65)' : 'rgba(52, 211, 153, 0.18)', 2.4);
      sampleRibbon(0.52, 1.0, state.procT >= 0.52 ? 'rgba(245, 158, 11, 0.65)' : 'rgba(245, 158, 11, 0.18)', 2.4);
    }

    // 4. 3030 aluminum frame
    const topC = CORNERS.map((_, i) => ({ ...cornerCol(i), z: fh }));
    const botC = CORNERS.map((_, i) => ({ ...cornerCol(i), z: 0 }));
    for (const [a, b] of [[0, 1], [1, 3], [3, 2], [2, 0]]) {
      line3D(botC[a], botC[b], basis, w, h, fov, 'rgba(100,116,139,0.5)', 3.2 * dpr);
      line3D(topC[a], topC[b], basis, w, h, fov, 'rgba(148,163,184,0.58)', 3.8 * dpr);
    }

    // Analyze all 4 bottom cables
    const atts = getAttachments(activeEe);
    const analyses = CORNERS.map((_, i) => {
      const g = getCornerGeom(i);
      const isEngaged = isProc
        ? (i === 2 && choreo.hookedBlend > 0.5)
        : state.mode === 'auto'
          ? shouldAutoHook(i, activeEe)
          : state.mode === 'hooked' && state.hooked[i];
      const anchor = isEngaged ? g.hookSeat : g.bottomEntry;
      return {
        g,
        isEngaged,
        active: analyzeSegment(anchor, atts[i].bot, state.obs),
        direct: analyzeSegment(g.bottomEntry, atts[i].bot, state.obs),
      };
    });

    // Depth-sorted 3030 Z-columns + static passive J-hooks
    hitHooks = [];
    let pSeatC3 = { x: w * 0.25, y: h * 0.5 };
    const order = [0, 1, 2, 3].sort((a, b) =>
      project({ ...cornerCol(b), z: fh * 0.5 }, basis, w, h, fov).depth -
      project({ ...cornerCol(a), z: fh * 0.5 }, basis, w, h, fov).depth
    );

    for (const i of order) {
      const { g, isEngaged, active } = analyses[i];
      const selected = isProc ? i === 2 : i === state.selectedCorner;
      const hoverHook = !isProc && hoveredTarget?.kind === 'hook' && hoveredTarget.index === i;

      // 3030 Z-column
      line3D({ x: g.col.x, y: g.col.y, z: 0 }, { x: g.col.x, y: g.col.y, z: fh }, basis, w, h, fov,
        selected ? 'rgba(186,230,253,0.86)' : 'rgba(148,163,184,0.65)', 5.8 * dpr);

      // Bottom NEMA 17 stepper block
      box3D(g.col.x - g.dir.dx * 22, g.col.y - g.dir.dy * 22, 4, 42, 42, 46, basis, w, h, fov, {
        top: 'rgba(148,163,184,0.78)', bot: 'rgba(30,41,59,0.9)',
        sideA: 'rgba(30,41,59,0.9)', sideB: 'rgba(51,65,85,0.9)', stroke: 'rgba(148,163,184,0.38)', lw: 0.8,
      }, dpr);

      // Top corner swivel pulley
      const pTop = project(g.topPulley, basis, w, h, fov);
      line3D({ x: g.col.x, y: g.col.y, z: fh }, g.topPulley, basis, w, h, fov, '#64748b', 2.6 * dpr);
      sCtx.save();
      sCtx.fillStyle = '#0f172a';
      sCtx.strokeStyle = '#38bdf8';
      sCtx.lineWidth = 1.6 * dpr;
      sCtx.beginPath();
      sCtx.arc(pTop.x, pTop.y, 4.4 * dpr, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.stroke();
      sCtx.restore();

      // Static Passive J-Hook on Z-column (NO linear rail, NO extra motor!)
      const isHybrid = isEngaged && g.hz >= atts[i].bot.z;
      const hookCol = active.hit
        ? '#ef4444'
        : isEngaged
          ? (isHybrid ? '#f59e0b' : '#34d399')
          : '#64748b';

      const { pSeat, pBase } = drawStaticJHook3D(g, hookCol, basis, w, h, fov, dpr, selected, hoverHook);
      if (i === 2) pSeatC3 = pSeat;

      hitHooks.push({
        index: i,
        x: (pBase.x + pSeat.x) * 0.5,
        y: (pBase.y + pSeat.y) * 0.5,
        r: Math.max(24 * dpr, Math.hypot(pSeat.x - pBase.x, pSeat.y - pBase.y) * 0.68 + 14 * dpr),
      });

      if (selected || isEngaged || hoverHook) {
        sCtx.save();
        sCtx.font = `700 ${10 * dpr}px "JetBrains Mono", monospace`;
        sCtx.fillStyle = isEngaged ? '#6ee7b7' : '#94a3b8';
        sCtx.textAlign = 'left';
        sCtx.textBaseline = 'middle';
        sCtx.fillText(`${CORNERS[i].id}`, pSeat.x + 11 * dpr, pSeat.y - 2 * dpr);
        sCtx.restore();
      }
    }

    // 5. Blockage 3D box
    const anyHit = analyses.some((a) => a.active.hit);
    const hoverObs = !isProc && hoveredTarget?.kind === 'obstacle';
    box3D(state.obs.x, state.obs.y, 0, state.obs.w, state.obs.d, state.obs.h, basis, w, h, fov, anyHit
      ? { top: 'rgba(239,68,68,0.42)', bot: 'rgba(127,29,29,0.5)', sideA: 'rgba(185,28,28,0.34)', sideB: 'rgba(153,27,27,0.42)', stroke: '#f87171', strokeTop: '#fecaca', lw: hoverObs ? 2.2 : 1.5 }
      : { top: 'rgba(245,158,11,0.28)', bot: 'rgba(120,53,15,0.4)', sideA: 'rgba(180,83,9,0.26)', sideB: 'rgba(146,64,14,0.34)', stroke: hoverObs ? '#fde68a' : 'rgba(245,158,11,0.78)', strokeTop: '#fcd34d', lw: hoverObs ? 2.2 : 1.4 },
    dpr);

    const pObs = project({ x: state.obs.x, y: state.obs.y, z: state.obs.h * 0.55 }, basis, w, h, fov);
    hitObstacle = { x: pObs.x, y: pObs.y, r: Math.max(30 * dpr, state.obs.w * 0.44 * pObs.scale) };

    // 6. All 8 cables
    for (let i = 0; i < 4; i++) {
      const { g, isEngaged, active, direct } = analyses[i];

      // Upper 4 cables (driving payload in 3D)
      line3D(g.topPulley, atts[i].top, basis, w, h, fov, 'rgba(56,189,248,0.62)', 1.6 * dpr);

      // Blocked direct ghost line when hooked and clearing the blockage
      if (isEngaged && direct.hit) {
        line3D(g.bottomEntry, atts[i].bot, basis, w, h, fov, 'rgba(239,68,68,0.52)', 1.5 * dpr, [6 * dpr, 5 * dpr]);
        if (direct.hitPoint) {
          const ph = project(direct.hitPoint, basis, w, h, fov);
          sCtx.save();
          sCtx.strokeStyle = '#ef4444';
          sCtx.lineWidth = 2 * dpr;
          const r = 4.6 * dpr;
          sCtx.beginPath();
          sCtx.moveTo(ph.x - r, ph.y - r); sCtx.lineTo(ph.x + r, ph.y + r);
          sCtx.moveTo(ph.x + r, ph.y - r); sCtx.lineTo(ph.x - r, ph.y + r);
          sCtx.stroke();
          sCtx.restore();
        }
      }

      // Smooth morph of wire C3 over the J-hook horn during Hook/Unhook choreography
      if (isProc && i === 2 && choreo.hookedBlend > 0.01 && choreo.hookedBlend < 0.99) {
        // Wire bends smoothly over the horn tip into the seat
        const bendPt = lerp3(
          lerp3(g.bottomEntry, atts[2].bot, 0.42),
          g.hookSeat,
          choreo.hookedBlend
        );
        line3D(g.bottomEntry, bendPt, basis, w, h, fov, '#34d399', 2.6 * dpr);
        line3D(bendPt, atts[2].bot, basis, w, h, fov, '#34d399', 2.6 * dpr);
      } else {
        const isHybrid = isEngaged && g.hz >= atts[i].bot.z;
        const wCol = active.hit
          ? '#ef4444'
          : isEngaged
            ? (isHybrid ? '#fbbf24' : '#34d399')
            : (isProc && i === 2 ? '#fbbf24' : 'rgba(245, 158, 11, 0.72)');

        if (isEngaged) {
          line3D(g.bottomEntry, g.hookSeat, basis, w, h, fov, wCol, 2.5 * dpr);
          line3D(g.hookSeat, atts[i].bot, basis, w, h, fov, wCol, 2.7 * dpr);
        } else {
          line3D(g.bottomEntry, atts[i].bot, basis, w, h, fov, wCol, (active.hit || (isProc && i === 2) ? 2.6 : 1.9) * dpr);
        }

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
    }

    // 7. End-effector payload
    line3D({ x: activeEe.x, y: activeEe.y, z: 0 }, { x: activeEe.x, y: activeEe.y, z: activeEe.z - 12 }, basis, w, h, fov, 'rgba(56,189,248,0.26)', 1.1 * dpr, [4 * dpr, 4 * dpr]);
    const hoverEe = !isProc && hoveredTarget?.kind === 'payload';
    box3D(activeEe.x, activeEe.y, activeEe.z - 12, 124, 84, 22, basis, w, h, fov, {
      top: hoverEe ? 'rgba(56,189,248,0.58)' : 'rgba(56,189,248,0.36)',
      bot: 'rgba(15,23,42,0.9)', sideA: 'rgba(30,64,175,0.62)', sideB: 'rgba(14,116,144,0.68)',
      stroke: hoverEe ? '#ffffff' : '#7dd3fc', strokeTop: '#bae6fd', lw: hoverEe ? 2 : 1.4,
    }, dpr);

    const pEe = project(activeEe, basis, w, h, fov);
    hitPayload = { x: pEe.x, y: pEe.y, r: Math.max(30 * dpr, 72 * pEe.scale) };

    // 8. In Hook / Unhook view, overlay the synchronized 3x Close-Up Loupe!
    if (isProc) {
      renderJHookLoupe(dpr, w, h, choreo, pSeatC3);
      statusDot.className = 'status-dot ' + choreo.meta.dot;
      statusLine.textContent = choreo.meta.txt;
      const pct = (state.procT * 100).toFixed(2) + '%';
      scrubFill.style.width = pct;
      scrubThumb.style.left = pct;
      scrubTrack.setAttribute('aria-valuenow', String(Math.round(state.procT * 100)));
    }

    return analyses;
  }

  // Compact 2D slice (3D System view)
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
    const { g, isEngaged, active, direct } = analyses[i];
    const att = getAttachments(state.ee)[i].bot;

    const padL = 20 * dpr;
    const padR = 14 * dpr;
    const padT = 10 * dpr;
    const padB = 12 * dpr;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const dx = att.x - g.col.x;
    const dy = att.y - g.col.y;
    const span = Math.max(220, Math.hypot(dx, dy));
    const maxZ = state.frame.h * 1.08;
    const mx = (s) => padL + (s / span) * plotW;
    const mz = (z) => padT + plotH - (z / maxZ) * plotH;

    // Floor + 3030 Z-column
    vCtx.strokeStyle = '#334155';
    vCtx.lineWidth = 1.4 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(padL - 8 * dpr, mz(0));
    vCtx.lineTo(w - padR + 6 * dpr, mz(0));
    vCtx.stroke();

    vCtx.fillStyle = '#475569';
    vCtx.fillRect(mx(0) - 6 * dpr, mz(state.frame.h), 6 * dpr, mz(0) - mz(state.frame.h));

    const ux = dx / span;
    const uy = dy / span;
    const sHook = Math.max(0, (g.hookSeat.x - g.col.x) * ux + (g.hookSeat.y - g.col.y) * uy);
    const sBot = Math.max(0, (g.bottomEntry.x - g.col.x) * ux + (g.bottomEntry.y - g.col.y) * uy);

    const cross = active.crossesXY ? active : direct;
    if (cross.crossesXY) {
      const baseS = active.crossesXY && isEngaged ? sHook : sBot;
      const spanS = span - baseS;
      const ox0 = mx(baseS + cross.txyMin * spanS);
      const ox1 = mx(baseS + cross.txyMax * spanS);
      vCtx.fillStyle = active.hit ? 'rgba(239,68,68,0.28)' : 'rgba(245,158,11,0.22)';
      vCtx.strokeStyle = active.hit ? '#ef4444' : '#f59e0b';
      vCtx.lineWidth = 1.3 * dpr;
      vCtx.fillRect(ox0, mz(state.obs.h), Math.max(5 * dpr, ox1 - ox0), mz(0) - mz(state.obs.h));
      vCtx.strokeRect(ox0, mz(state.obs.h), Math.max(5 * dpr, ox1 - ox0), mz(0) - mz(state.obs.h));
    }

    // Static J-hook arm
    vCtx.strokeStyle = isEngaged ? '#34d399' : '#64748b';
    vCtx.lineWidth = 2 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(mx(0), mz(g.hz));
    vCtx.lineTo(mx(sHook), mz(g.hz));
    vCtx.stroke();

    if (isEngaged) {
      vCtx.save();
      vCtx.strokeStyle = direct.hit ? 'rgba(239,68,68,0.68)' : 'rgba(148,163,184,0.28)';
      vCtx.lineWidth = 1.2 * dpr;
      vCtx.setLineDash([4 * dpr, 3 * dpr]);
      vCtx.beginPath();
      vCtx.moveTo(mx(sBot), mz(Z_PARK));
      vCtx.lineTo(mx(span), mz(att.z));
      vCtx.stroke();
      vCtx.restore();
    }

    const isHybrid = isEngaged && g.hz >= att.z;
    const col = active.hit ? '#ef4444' : isEngaged ? (isHybrid ? '#f59e0b' : '#34d399') : '#f59e0b';
    vCtx.strokeStyle = col;
    vCtx.lineWidth = 2.2 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(mx(sBot), mz(Z_PARK));
    if (isEngaged) vCtx.lineTo(mx(sHook), mz(g.hz));
    vCtx.lineTo(mx(span), mz(att.z));
    vCtx.stroke();

    vCtx.fillStyle = '#050911';
    vCtx.strokeStyle = isEngaged ? col : '#64748b';
    vCtx.beginPath();
    vCtx.arc(mx(sHook), mz(g.hz), 3.4 * dpr, 0, Math.PI * 2);
    vCtx.fill();
    vCtx.stroke();

    vCtx.fillStyle = 'rgba(56,189,248,0.35)';
    vCtx.strokeStyle = '#38bdf8';
    vCtx.lineWidth = 1.4 * dpr;
    vCtx.fillRect(mx(span) - 9 * dpr, mz(att.z) - 5 * dpr, 18 * dpr, 9 * dpr);
    vCtx.strokeRect(mx(span) - 9 * dpr, mz(att.z) - 5 * dpr, 18 * dpr, 9 * dpr);
  }

  function updateSystemHud(analyses) {
    const blocked = analyses.map((a, i) => (a.active.hit ? CORNERS[i].id : null)).filter(Boolean);
    const anyHybrid = analyses.some((a, i) => a.isEngaged && a.g.hz >= getAttachments(state.ee)[i].bot.z);
    const sel = state.selectedCorner;
    const { g, isEngaged, active } = analyses[sel];
    const attZ = getAttachments(state.ee)[sel].bot.z;

    statusDot.className = 'status-dot ' + (blocked.length ? 'blocked' : anyHybrid ? 'hybrid' : 'clear');
    const clrTxt = active.crossesXY ? `${Math.round(active.clearanceMm) >= 0 ? '+' : ''}${Math.round(active.clearanceMm)} mm` : 'clear';

    if (blocked.length) statusLine.textContent = `${blocked.join(', ')} blocked · click hook to route`;
    else if (isEngaged) statusLine.textContent = `${clrTxt} clear · +${wsStats.unlockedPct}% area`;
    else statusLine.textContent = `direct clear · ${(Math.max(state.frame.w, state.frame.d) / state.frame.h).toFixed(1)}:1`;

    sliceTag.textContent = CORNERS[sel].id;
    sliceRegime.className = 'slice-pill ' + (active.hit ? 'danger' : !isEngaged ? 'warn' : g.hz >= attZ ? 'warn' : 'ok');
    sliceRegime.textContent = active.hit ? 'Blocked' : !isEngaged ? 'Direct' : g.hz >= attZ ? 'Hybrid' : 'Hooked';

    statClear.textContent = clrTxt;
    statClear.className = active.hit ? 'danger' : 'ok';
    statUnlock.textContent = `+${wsStats.unlockedPct}% area`;
    statUnlock.className = wsStats.unlockedPct > 0 ? 'ok' : '';
  }

  // =========================================================================
  // ANIMATION LOOP
  // =========================================================================
  let lastT = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    if (!drag || drag.kind !== 'orbit') {
      cam.yaw += (targetCam.yaw - cam.yaw) * 0.12;
      cam.pitch += (targetCam.pitch - cam.pitch) * 0.12;
      cam.zoom += (targetCam.zoom - cam.zoom) * 0.12;
    }

    if (state.view === 'system' && state.sweeping) {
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

    if (state.view === 'procedure' && state.procPlaying && !state.procScrubbing) {
      state.procT = (state.procT + dt * 0.085) % 1;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = sceneCanvas.getBoundingClientRect();
    const tw = Math.max(320, Math.round(rect.width * dpr));
    const th = Math.max(320, Math.round(rect.height * dpr));
    if (sceneCanvas.width !== tw || sceneCanvas.height !== th) {
      sceneCanvas.width = tw;
      sceneCanvas.height = th;
    }

    const analyses = renderScene3D(dpr, tw, th);
    if (state.view === 'system') {
      renderSlice(analyses);
      updateSystemHud(analyses);
    }

    requestAnimationFrame(tick);
  }

  // =========================================================================
  // INTERACTIONS (Click static hooks, drag payload/blockage, orbit in BOTH views)
  // =========================================================================
  function getPt(ev) {
    const rect = sceneCanvas.getBoundingClientRect();
    const dpr = sceneCanvas.width / Math.max(1, rect.width);
    const cx = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const cy = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return { x: (cx - rect.left) * dpr, y: (cy - rect.top) * dpr, dpr };
  }

  function pick(pt) {
    if (state.view === 'procedure') return null;
    for (const h of hitHooks) {
      if (Math.hypot(pt.x - h.x, pt.y - h.y) <= h.r) return { kind: 'hook', index: h.index };
    }
    if (Math.hypot(pt.x - hitPayload.x, pt.y - hitPayload.y) <= hitPayload.r) return { kind: 'payload' };
    if (Math.hypot(pt.x - hitObstacle.x, pt.y - hitObstacle.y) <= hitObstacle.r) return { kind: 'obstacle' };
    return null;
  }

  function setCursor() {
    sceneCanvas.classList.remove('dragging', 'hover-target', 'hover-hook');
    if (drag) sceneCanvas.classList.add('dragging');
    else if (hoveredTarget?.kind === 'hook') sceneCanvas.classList.add('hover-hook');
    else if (hoveredTarget) sceneCanvas.classList.add('hover-target');
  }

  sceneCanvas.addEventListener('mousedown', (ev) => {
    const pt = getPt(ev);
    const hit = pick(pt);
    if (hit?.kind === 'hook') {
      state.selectedCorner = hit.index;
      if (state.mode !== 'hooked') setMode('hooked');
      state.hooked[hit.index] = !state.hooked[hit.index];
      ev.preventDefault();
      return;
    }
    if (hit?.kind === 'payload') {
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
      updateScrub(ev.clientX);
      return;
    }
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
    ev.preventDefault();
    targetCam.zoom = clamp(targetCam.zoom * (ev.deltaY > 0 ? 0.92 : 1.08), 0.52, 2.2);
    cam.zoom = targetCam.zoom;
  }, { passive: false });

  // Scrub rail controls
  function updateScrub(clientX) {
    const rect = scrubTrack.getBoundingClientRect();
    state.procT = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 0.999);
  }

  scrubTrack.addEventListener('mousedown', (ev) => {
    state.procScrubbing = true;
    state.procPlaying = false;
    syncProcPlay();
    updateScrub(ev.clientX);
    ev.preventDefault();
  });

  function syncProcPlay() {
    btnProcPlay.textContent = state.procPlaying ? '⏸' : '▶';
    btnProcPlay.classList.toggle('active', state.procPlaying);
  }

  btnProcPlay.addEventListener('click', () => {
    state.procPlaying = !state.procPlaying;
    syncProcPlay();
  });

  window.addEventListener('keydown', (ev) => {
    if (ev.code === 'Space' && document.activeElement?.tagName !== 'INPUT') {
      ev.preventDefault();
      if (state.view === 'procedure') {
        state.procPlaying = !state.procPlaying;
        syncProcPlay();
      } else {
        setSweep(!state.sweeping);
      }
    }
  });

  function setView(v) {
    state.view = v;
    tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    const isSys = v === 'system';
    sliceHud.hidden = !isSys;
    systemDock.hidden = !isSys;
    procedureDock.hidden = isSys;
    targetCam = isSys ? { ...CAM_SYSTEM } : { ...CAM_PROC };
    setCursor();
  }

  tabBtns.forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

  function setMode(m) {
    state.mode = m;
    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === m));
    if (m === 'hooked' && !state.hooked.some(Boolean)) state.hooked[state.selectedCorner] = true;
  }

  function setSweep(on) {
    state.sweeping = Boolean(on);
    btnSweep.classList.toggle('active', state.sweeping);
    btnSweep.textContent = state.sweeping ? '⏸' : '▶';
    if (state.sweeping && state.mode === 'direct') setMode('auto');
  }

  function syncDrawer() {
    sliderW.value = String(state.frame.w); valW.textContent = `${state.frame.w} mm`;
    sliderD.value = String(state.frame.d); valD.textContent = `${state.frame.d} mm`;
    sliderH.value = String(state.frame.h); valH.textContent = `${state.frame.h} mm`;
    sliderHookZ.max = String(Math.max(160, state.frame.h - 55));
    state.hookZ = clamp(state.hookZ, 90, Number(sliderHookZ.max));
    sliderHookZ.value = String(state.hookZ); valHookZ.textContent = `${state.hookZ} mm`;
    sliderHookOut.value = String(state.hookOutreach); valHookOut.textContent = `${state.hookOutreach} mm`;
    sliderObsH.max = String(Math.max(180, state.frame.h - 55));
    state.obs.h = clamp(state.obs.h, 50, Number(sliderObsH.max));
    sliderObsH.value = String(state.obs.h); valObsH.textContent = `${state.obs.h} mm`;
    sliderEeZ.max = String(Math.max(120, state.frame.h - 45));
    state.ee.z = clamp(state.ee.z, 45, Number(sliderEeZ.max));
    sliderEeZ.value = String(state.ee.z); valEeZ.textContent = `${state.ee.z} mm`;
    btnRatio.textContent = `${(Math.max(state.frame.w, state.frame.d) / state.frame.h).toFixed(1)}:1`;
  }

  modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  btnSweep.addEventListener('click', () => setSweep(!state.sweeping));

  btnRatio.addEventListener('click', () => {
    setSweep(false);
    if (state.preset === 'wide') {
      state.preset = 'cube';
      state.frame = { w: 500, d: 500, h: 450 };
      state.hookZ = 225;
      state.hookOutreach = 55;
      state.ee = { x: 110, y: 105, z: 245 };
      state.obs = { x: -65, y: -55, w: 120, d: 120, h: 170 };
    } else {
      state.preset = 'wide';
      state.frame = { w: 1600, d: 1200, h: 450 };
      state.hookZ = 235;
      state.hookOutreach = 90;
      state.ee = { x: 430, y: 290, z: 255 };
      state.obs = { x: -240, y: -155, w: 230, d: 230, h: 185 };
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
  sliderHookZ.addEventListener('input', () => { state.hookZ = Number(sliderHookZ.value); syncDrawer(); });
  sliderHookOut.addEventListener('input', () => { state.hookOutreach = Number(sliderHookOut.value); syncDrawer(); });
  sliderObsH.addEventListener('input', () => { state.obs.h = Number(sliderObsH.value); syncDrawer(); });
  sliderEeZ.addEventListener('input', () => { state.ee.z = Number(sliderEeZ.value); syncDrawer(); });

  syncDrawer();
  setView('system');
  requestAnimationFrame(tick);
})();
