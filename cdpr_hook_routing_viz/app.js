'use strict';

/**
 * Interactive 3D & 2D Engineering Simulator for a 30x30 Aluminum Extrusion 8-Cable CDPR
 * with Modifiable Corner Z-Axis Linear-Rail Outreaching Routing Hooks.
 *
 * Grounded in repository hardware:
 *  - cad/params.py (3030 Slot-8 rails, Ø30 mm V-groove swivel pulleys, Shenli NEMA 17)
 *  - rig_app/robot_config.json & kinematics.js (4 corner labels, coordinate convention)
 *
 * Coordinate convention (mm):
 *   X right (+X oikea), Y front (+Y edessä), Z up (+Z). Floor is Z = 0.
 */
(() => {
  const sceneCanvas = document.getElementById('sceneCanvas');
  const sCtx = sceneCanvas.getContext('2d');
  const sliceCanvas = document.getElementById('sliceCanvas');
  const vCtx = sliceCanvas.getContext('2d');

  // UI elements
  const statusPill = document.getElementById('statusPill');
  const statusText = document.getElementById('statusText');
  const ratioBadge = document.getElementById('ratioBadge');
  const sliceCornerName = document.getElementById('sliceCornerName');
  const sliceRegimeBadge = document.getElementById('sliceRegimeBadge');
  const selectedCornerTag = document.getElementById('selectedCornerTag');

  const metricClearance = document.getElementById('metricClearance');
  const metricClearanceSub = document.getElementById('metricClearanceSub');
  const metricWorkspace = document.getElementById('metricWorkspace');
  const metricWorkspaceSub = document.getElementById('metricWorkspaceSub');
  const metricDeltaL = document.getElementById('metricDeltaL');
  const metricAngleSub = document.getElementById('metricAngleSub');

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

  const chkSyncAll = document.getElementById('chkSyncAll');
  const chkWorkspaceMap = document.getElementById('chkWorkspaceMap');
  const chkGhostDirect = document.getElementById('chkGhostDirect');
  const btnToggleSweep = document.getElementById('btnToggleSweep');

  const modeBtns = Array.from(document.querySelectorAll('.mode-btn'));
  const cornerChips = Array.from(document.querySelectorAll('.corner-chip'));
  const presetBtns = Array.from(document.querySelectorAll('.preset-btn'));
  const viewBtns = Array.from(document.querySelectorAll('.view-btn[data-view]'));

  // Constants matching repo corner convention (rig_app/robot_config.json)
  const CORNERS = [
    { id: 'C1', label: 'oikea-takana', sx: 1, sy: -1 },
    { id: 'C2', label: 'oikea-edessä', sx: 1, sy: 1 },
    { id: 'C3', label: 'vasen-takana', sx: -1, sy: -1 },
    { id: 'C4', label: 'vasen-edessä', sx: -1, sy: 1 },
  ];

  const Z_PARK = 35; // Parked bottom-corner exit height (mm)
  const SAFETY_MARGIN = 32; // Auto Z-track clearance margin over blockage (mm)
  const INV_SQRT2 = Math.SQRT1_2;

  // Camera presets (framed with generous margin so wide 1800 mm frames never clip labels)
  const VIEW_PRESETS = {
    iso: { yaw: -0.62, pitch: 0.42, zoom: 0.88, ortho: false },
    side: { yaw: -Math.PI / 2, pitch: 0.05, zoom: 0.90, ortho: true },
    front: { yaw: 0, pitch: 0.05, zoom: 0.90, ortho: true },
    top: { yaw: 0, pitch: Math.PI / 2 - 0.001, zoom: 0.92, ortho: true },
  };

  let cam = { ...VIEW_PRESETS.iso };
  let targetCam = { ...VIEW_PRESETS.iso };

  // Simulation state
  const state = {
    frame: { w: 1600, d: 1200, h: 450 },
    mode: 'manual', // 'parked' | 'manual' | 'auto'
    selectedCorner: 2, // C3 (-X/-Y)
    syncAll: false,
    hookOutreach: 75, // mm inward along 45-deg corner diagonal
    railZ: [Z_PARK, Z_PARK, 265, Z_PARK], // Current smoothed carriage heights (mm)
    targetRailZ: [Z_PARK, Z_PARK, 265, Z_PARK], // User/mode target carriage heights (mm)
    ee: { x: 420, y: 290, z: 225 },
    obs: { x: -240, y: -155, w: 230, d: 230, h: 190 },
    showWorkspaceMap: true,
    showGhostDirect: true,
    sweeping: false,
    sweepPhase: 0,
  };

  // Interactive hit targets updated each frame
  let lastProj = null;
  let hitPayload = { x: 0, y: 0, r: 32 };
  let hitObstacle = { x: 0, y: 0, r: 36 };
  let hitCarriages = []; // [{ index, x, y, r }]
  let hoveredTarget = null; // { kind: 'carriage'|'payload'|'obstacle', index? }
  let drag = null;

  // Cached workspace grid to keep 60fps silky smooth
  let workspaceCacheKey = '';
  let workspaceGrid = null;
  let workspaceStats = { unlockedPct: 0, activeFreePct: 100, parkedFreePct: 100 };

  // -------------------------------------------------------------------------
  // GEOMETRY HELPERS
  // -------------------------------------------------------------------------
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function maxRailZ() {
    return Math.max(Z_PARK + 40, state.frame.h - 40);
  }

  function cornerColumnPos(i) {
    const c = CORNERS[i];
    return { x: c.sx * (state.frame.w / 2), y: c.sy * (state.frame.d / 2) };
  }

  function cornerInwardDir(i) {
    const c = CORNERS[i];
    return { dx: -c.sx * INV_SQRT2, dy: -c.sy * INV_SQRT2 };
  }

  function getCornerGeometry(i, railZOverride = null) {
    const col = cornerColumnPos(i);
    const dir = cornerInwardDir(i);
    const zMax = maxRailZ();
    const rz = clamp(railZOverride !== null ? railZOverride : state.railZ[i], Z_PARK, zMax);

    // Top corner swivel pulley (cad/corner_pulley.py offset ~38 mm inward, -22 mm drop)
    const topPulley = {
      x: col.x + dir.dx * 36,
      y: col.y + dir.dy * 36,
      z: state.frame.h - 22,
    };

    // Bottom corner fixed entry sheave near the NEMA 17 winch
    const bottomEntry = {
      x: col.x + dir.dx * 26,
      y: col.y + dir.dy * 26,
      z: Z_PARK,
    };

    // Linear rail track point on the inward face of the 3030 Z-column
    const carriageBase = {
      x: col.x + dir.dx * 26,
      y: col.y + dir.dy * 26,
      z: rz,
    };

    // Outreaching hook tip (swivel V-groove fairlead)
    // When parked at Z_PARK, keep the hook tip close to the column; extend smoothly as it climbs or use outreach
    const isElevated = rz > Z_PARK + 3;
    const effOutreach = isElevated ? state.hookOutreach : Math.min(state.hookOutreach, 30);
    const hookTip = {
      x: col.x + dir.dx * (26 + effOutreach),
      y: col.y + dir.dy * (26 + effOutreach),
      z: rz,
    };

    // Parked floor-level anchor for comparison
    const parkedAnchor = {
      x: col.x + dir.dx * (26 + Math.min(state.hookOutreach, 30)),
      y: col.y + dir.dy * (26 + Math.min(state.hookOutreach, 30)),
      z: Z_PARK,
    };

    return {
      col,
      dir,
      rz,
      isElevated,
      topPulley,
      bottomEntry,
      carriageBase,
      hookTip,
      parkedAnchor,
    };
  }

  function getPayloadAttachments(eePos = state.ee) {
    // Grounded in OnePlus 8 horizontal cradle dimensions (160 x 73 mm scaled gracefully for visual clarity)
    const halfX = 64;
    const halfY = 44;
    const topZ = eePos.z + 10;
    const botZ = Math.max(12, eePos.z - 12);
    return CORNERS.map((c) => ({
      top: { x: eePos.x + c.sx * halfX, y: eePos.y + c.sy * halfY, z: topZ },
      bot: { x: eePos.x + c.sx * (halfX * 0.88), y: eePos.y + c.sy * (halfY * 0.88), z: botZ },
    }));
  }

  function dist3(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }

  /**
   * Segment vs 3D AABB intersection + exact vertical clearance over obstacle top.
   */
  function analyzeSegmentObstacle(a, b, obs) {
    const minX = obs.x - obs.w / 2;
    const maxX = obs.x + obs.w / 2;
    const minY = obs.y - obs.d / 2;
    const maxY = obs.y + obs.d / 2;
    const minZ = 0;
    const maxZ = obs.h;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;

    // 1. First test 2D XY slab intersection to see if cable crosses over/through obstacle footprint
    let txyMin = 0;
    let txyMax = 1;
    let crossesXY = true;

    const slabsXY = [
      [a.x, dx, minX, maxX],
      [a.y, dy, minY, maxY],
    ];
    for (const [orig, dir, lo, hi] of slabsXY) {
      if (Math.abs(dir) < 1e-8) {
        if (orig < lo || orig > hi) {
          crossesXY = false;
          break;
        }
      } else {
        let t1 = (lo - orig) / dir;
        let t2 = (hi - orig) / dir;
        if (t1 > t2) [t1, t2] = [t2, t1];
        txyMin = Math.max(txyMin, t1);
        txyMax = Math.min(txyMax, t2);
        if (txyMin > txyMax) {
          crossesXY = false;
          break;
        }
      }
    }

    if (!crossesXY) {
      return {
        hit: false,
        crossesXY: false,
        clearanceMm: Infinity,
        hitPoint: null,
        txyMin: 0,
        txyMax: 0,
      };
    }

    // Evaluate cable Z at entry & exit of XY footprint
    const zAtEntry = a.z + dz * txyMin;
    const zAtExit = a.z + dz * txyMax;
    const minCableZOverObs = Math.min(zAtEntry, zAtExit);
    const clearanceMm = minCableZOverObs - maxZ;

    // 2. Full 3D slab test for exact first hit point
    let tMin = txyMin;
    let tMax = txyMax;
    let hit = true;
    if (Math.abs(dz) < 1e-8) {
      if (a.z < minZ || a.z > maxZ) hit = false;
    } else {
      let tz1 = (minZ - a.z) / dz;
      let tz2 = (maxZ - a.z) / dz;
      if (tz1 > tz2) [tz1, tz2] = [tz2, tz1];
      tMin = Math.max(tMin, tz1);
      tMax = Math.min(tMax, tz2);
      if (tMin > tMax) hit = false;
    }

    const hitPoint = hit
      ? { x: a.x + dx * tMin, y: a.y + dy * tMin, z: a.z + dz * tMin }
      : null;

    return {
      hit,
      crossesXY: true,
      clearanceMm,
      hitPoint,
      txyMin,
      txyMax,
      zAtEntry,
      zAtExit,
    };
  }

  /**
   * Compute optimal minimum linear-rail carriage height Z for corner i to clear the blockage
   * with SAFETY_MARGIN while staying as low as possible for maximum downward tension.
   */
  function computeOptimalRailZ(i, eePos = state.ee) {
    const g = getCornerGeometry(i, state.frame.h * 0.5);
    const att = getPayloadAttachments(eePos)[i].bot;
    const hookXY = { x: g.hookTip.x, y: g.hookTip.y, z: Z_PARK };

    // Test both parked anchor and elevated hook XY footprint against obstacle
    const resParked = analyzeSegmentObstacle(g.parkedAnchor, att, state.obs);
    const resHook = analyzeSegmentObstacle(hookXY, att, state.obs);

    if (!resParked.crossesXY && !resHook.crossesXY) return Z_PARK;
    const res = resHook.crossesXY ? resHook : resParked;
    if (res.clearanceMm >= SAFETY_MARGIN && !resParked.hit && resParked.clearanceMm >= SAFETY_MARGIN) {
      return Z_PARK;
    }

    const targetTop = state.obs.h + SAFETY_MARGIN;
    // Cable height along t in [txyMin, txyMax]: z(t) = (1 - t)*zHook + t*att.z >= targetTop
    let zReq = Z_PARK;
    for (const t of [res.txyMin, res.txyMax]) {
      const denom = Math.max(0.06, 1 - t);
      const needed = (targetTop - t * att.z) / denom;
      if (needed > zReq) zReq = needed;
    }

    return clamp(Math.round(zReq), Z_PARK, maxRailZ());
  }

  // -------------------------------------------------------------------------
  // FLOOR WORKSPACE RECOVERY HEATMAP
  // -------------------------------------------------------------------------
  function computeWorkspaceGrid() {
    const key = [
      state.frame.w, state.frame.d, state.frame.h,
      state.mode,
      Math.round(state.hookOutreach),
      ...state.railZ.map((z) => Math.round(z / 4)),
      Math.round(state.obs.x / 5), Math.round(state.obs.y / 5),
      Math.round(state.obs.w), Math.round(state.obs.d), Math.round(state.obs.h),
      Math.round(state.ee.z / 4),
    ].join('|');

    if (key === workspaceCacheKey && workspaceGrid) return workspaceGrid;
    workspaceCacheKey = key;

    const nx = 22;
    const ny = 18;
    const marginX = 75;
    const marginY = 75;
    const x0 = -state.frame.w / 2 + marginX;
    const x1 = state.frame.w / 2 - marginX;
    const y0 = -state.frame.d / 2 + marginY;
    const y1 = state.frame.d / 2 - marginY;
    const dx = (x1 - x0) / nx;
    const dy = (y1 - y0) / ny;

    const parkedAnchors = CORNERS.map((_, i) => getCornerGeometry(i, Z_PARK).parkedAnchor);
    const activeAnchors = CORNERS.map((_, i) => getCornerGeometry(i).hookTip);

    const cells = [];
    let validCells = 0;
    let parkedFree = 0;
    let activeFree = 0;
    let unlockedCount = 0;

    for (let ix = 0; ix < nx; ix++) {
      for (let iy = 0; iy < ny; iy++) {
        const cx = x0 + (ix + 0.5) * dx;
        const cy = y0 + (iy + 0.5) * dy;

        // Skip cells directly inside the obstacle footprint if payload is below obstacle top
        const insideObs =
          Math.abs(cx - state.obs.x) < state.obs.w / 2 + 30 &&
          Math.abs(cy - state.obs.y) < state.obs.d / 2 + 30 &&
          state.ee.z < state.obs.h + 20;

        if (insideObs) continue;
        validCells++;

        const testPos = { x: cx, y: cy, z: state.ee.z };
        const atts = getPayloadAttachments(testPos);

        let clearParked = true;
        let clearActive = true;

        for (let i = 0; i < 4; i++) {
          if (analyzeSegmentObstacle(parkedAnchors[i], atts[i].bot, state.obs).hit) {
            clearParked = false;
          }
          if (state.mode === 'auto') {
            const zOpt = computeOptimalRailZ(i, testPos);
            const optAnchor = getCornerGeometry(i, zOpt).hookTip;
            if (analyzeSegmentObstacle(optAnchor, atts[i].bot, state.obs).hit) {
              clearActive = false;
            }
          } else {
            if (analyzeSegmentObstacle(activeAnchors[i], atts[i].bot, state.obs).hit) {
              clearActive = false;
            }
          }
        }

        if (clearParked) parkedFree++;
        if (clearActive) activeFree++;
        if (!clearParked && clearActive) unlockedCount++;

        let status = 'free';
        if (!clearParked && clearActive) status = 'unlocked';
        else if (!clearActive) status = 'blocked';

        if (status !== 'free') {
          cells.push({
            x0: x0 + ix * dx,
            x1: x0 + (ix + 1) * dx,
            y0: y0 + iy * dy,
            y1: y0 + (iy + 1) * dy,
            status,
          });
        }
      }
    }

    const denom = Math.max(1, validCells);
    workspaceStats = {
      unlockedPct: Math.round((unlockedCount / denom) * 100),
      activeFreePct: Math.round((activeFree / denom) * 100),
      parkedFreePct: Math.round((parkedFree / denom) * 100),
    };

    workspaceGrid = cells;
    return cells;
  }

  // -------------------------------------------------------------------------
  // 3D CAMERA & PROJECTION
  // -------------------------------------------------------------------------
  function buildCameraBasis(center, span) {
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

    const dist = (span * 1.95) / clamp(cam.zoom, 0.45, 2.5);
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
    const s = cam.ortho ? fov / basis.dist : fov / Math.max(40, cz);
    return {
      x: w / 2 + cx * s,
      y: h / 2 - cy * s,
      depth: cz,
      scale: s,
    };
  }

  function unprojectToPlaneZ(px, py, planeZ) {
    if (!lastProj) return null;
    const { basis, w, h, fov } = lastProj;
    if (cam.ortho) {
      const s = fov / basis.dist;
      const ox = (px - w / 2) / s;
      const oy = (h / 2 - py) / s;
      const rox = basis.camPos.x + basis.right.x * ox + basis.up.x * oy;
      const roy = basis.camPos.y + basis.right.y * ox + basis.up.y * oy;
      const roz = basis.camPos.z + basis.right.z * ox + basis.up.z * oy;
      if (Math.abs(basis.forward.z) < 0.06) return null;
      const t = (planeZ - roz) / basis.forward.z;
      return { x: rox + basis.forward.x * t, y: roy + basis.forward.y * t, z: planeZ };
    }
    const cxN = (px - w / 2) / fov;
    const cyN = (h / 2 - py) / fov;
    const rdx = basis.forward.x + basis.right.x * cxN + basis.up.x * cyN;
    const rdy = basis.forward.y + basis.right.y * cxN + basis.up.y * cyN;
    const rdz = basis.forward.z + basis.right.z * cxN + basis.up.z * cyN;
    if (Math.abs(rdz) < 0.05) return null;
    const t = (planeZ - basis.camPos.z) / rdz;
    if (t <= 0) return null;
    return {
      x: basis.camPos.x + rdx * t,
      y: basis.camPos.y + rdy * t,
      z: planeZ,
    };
  }

  // -------------------------------------------------------------------------
  // 3D DRAWING PRIMITIVES
  // -------------------------------------------------------------------------
  function drawLine3D(ctx, a, b, basis, w, h, fov, color, width = 1.5, dash = null) {
    const pa = project(a, basis, w, h, fov);
    const pb = project(b, basis, w, h, fov);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
    ctx.restore();
    return { pa, pb };
  }

  function drawPoly3D(ctx, pts, basis, w, h, fov, fill, stroke = null, lineWidth = 1) {
    const proj = pts.map((p) => project(p, basis, w, h, fov));
    ctx.save();
    ctx.beginPath();
    proj.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
    ctx.restore();
    return proj;
  }

  function drawBox3D(ctx, cx, cy, z0, sx, sy, sz, basis, w, h, fov, palette, dpr = 1) {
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
    ];
    const pv = v.map((pt) => project(pt, basis, w, h, fov));
    const faces = [
      { idx: [0, 3, 2, 1], fill: palette.bot, stroke: palette.stroke },
      { idx: [4, 5, 6, 7], fill: palette.top, stroke: palette.strokeTop || palette.stroke },
      { idx: [0, 1, 5, 4], fill: palette.sideA, stroke: palette.stroke },
      { idx: [2, 3, 7, 6], fill: palette.sideB, stroke: palette.stroke },
      { idx: [1, 2, 6, 5], fill: palette.sideC || palette.sideA, stroke: palette.stroke },
      { idx: [3, 0, 4, 7], fill: palette.sideD || palette.sideB, stroke: palette.stroke },
    ];

    faces
      .map((f) => ({ ...f, depth: f.idx.reduce((s, k) => s + pv[k].depth, 0) / 4 }))
      .sort((a, b) => b.depth - a.depth)
      .forEach((f) => {
        ctx.save();
        ctx.beginPath();
        f.idx.forEach((k, idx) => {
          if (idx === 0) ctx.moveTo(pv[k].x, pv[k].y);
          else ctx.lineTo(pv[k].x, pv[k].y);
        });
        ctx.closePath();
        ctx.fillStyle = f.fill;
        ctx.fill();
        if (f.stroke) {
          ctx.strokeStyle = f.stroke;
          ctx.lineWidth = (palette.lineWidth || 1.2) * dpr;
          ctx.stroke();
        }
        ctx.restore();
      });

    return pv;
  }

  // -------------------------------------------------------------------------
  // MAIN 3D SCENE RENDERER
  // -------------------------------------------------------------------------
  function render3D(dpr, w, h) {
    sCtx.clearRect(0, 0, w, h);

    // Background glow
    const bg = sCtx.createRadialGradient(w * 0.48, h * 0.44, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.68);
    bg.addColorStop(0, '#111d34');
    bg.addColorStop(0.65, '#070c16');
    bg.addColorStop(1, '#04070d');
    sCtx.fillStyle = bg;
    sCtx.fillRect(0, 0, w, h);

    const fw = state.frame.w;
    const fd = state.frame.d;
    const fh = state.frame.h;
    const hw = fw / 2;
    const hd = fd / 2;
    const span = Math.max(fw, fd, fh * 1.45);
    const center = { x: 0, y: 0, z: fh * 0.36 };
    const basis = buildCameraBasis(center, span);
    const fov = Math.min(w, h) * 1.44;
    lastProj = { basis, w, h, fov, dpr };

    // 1. Floor Base Plate & Grid (Z = 0)
    drawPoly3D(
      sCtx,
      [
        { x: -hw, y: -hd, z: 0 },
        { x: hw, y: -hd, z: 0 },
        { x: hw, y: hd, z: 0 },
        { x: -hw, y: hd, z: 0 },
      ],
      basis, w, h, fov,
      'rgba(15, 23, 42, 0.55)',
      'rgba(56, 189, 248, 0.14)',
      1 * dpr
    );

    const gridStep = fw > 1200 ? 200 : 100;
    for (let gx = -Math.floor(hw / gridStep) * gridStep; gx <= hw; gx += gridStep) {
      drawLine3D(sCtx, { x: gx, y: -hd, z: 0 }, { x: gx, y: hd, z: 0 }, basis, w, h, fov, 'rgba(56,189,248,0.075)', 1 * dpr);
    }
    for (let gy = -Math.floor(hd / gridStep) * gridStep; gy <= hd; gy += gridStep) {
      drawLine3D(sCtx, { x: -hw, y: gy, z: 0 }, { x: hw, y: gy, z: 0 }, basis, w, h, fov, 'rgba(56,189,248,0.075)', 1 * dpr);
    }

    // 2. Floor Reachability / Workspace Recovery Heatmap
    const cells = computeWorkspaceGrid();
    if (state.showWorkspaceMap) {
      for (const cell of cells) {
        const fill = cell.status === 'unlocked'
          ? 'rgba(16, 185, 129, 0.25)'
          : 'rgba(239, 68, 68, 0.19)';
        const stroke = cell.status === 'unlocked'
          ? 'rgba(52, 211, 153, 0.22)'
          : 'rgba(239, 68, 68, 0.14)';
        drawPoly3D(
          sCtx,
          [
            { x: cell.x0, y: cell.y0, z: 1 },
            { x: cell.x1, y: cell.y0, z: 1 },
            { x: cell.x1, y: cell.y1, z: 1 },
            { x: cell.x0, y: cell.y1, z: 1 },
          ],
          basis, w, h, fov, fill, stroke, 0.7 * dpr
        );
      }
    }

    // Floor cardinal labels
    sCtx.save();
    sCtx.font = `600 ${11 * dpr}px "JetBrains Mono", system-ui, monospace`;
    sCtx.textAlign = 'center';
    sCtx.textBaseline = 'middle';
    const cardinals = [
      { pt: { x: hw + 58, y: 0, z: 0 }, txt: '+X oikea' },
      { pt: { x: -hw - 58, y: 0, z: 0 }, txt: '-X vasen' },
      { pt: { x: 0, y: hd + 44, z: 0 }, txt: '+Y edessä' },
      { pt: { x: 0, y: -hd - 44, z: 0 }, txt: '-Y takana' },
    ];
    sCtx.fillStyle = '#64748b';
    for (const lb of cardinals) {
      const p = project(lb.pt, basis, w, h, fov);
      sCtx.fillText(lb.txt, p.x, p.y);
    }
    sCtx.restore();

    // 3. 30x30 Aluminum Extrusion Frame (Bottom rails, Top rails, 4 Vertical Z-Columns)
    const beamColor = 'rgba(148, 163, 184, 0.58)';
    const beamHighlight = 'rgba(226, 232, 240, 0.42)';
    const topC = CORNERS.map((_, i) => ({ ...cornerColumnPos(i), z: fh }));
    const botC = CORNERS.map((_, i) => ({ ...cornerColumnPos(i), z: 0 }));

    // Horizontal rails (bottom & top)
    const ringPairs = [[0, 1], [1, 3], [3, 2], [2, 0]];
    for (const [a, b] of ringPairs) {
      drawLine3D(sCtx, botC[a], botC[b], basis, w, h, fov, 'rgba(100, 116, 139, 0.55)', 3.6 * dpr);
      drawLine3D(sCtx, topC[a], topC[b], basis, w, h, fov, beamColor, 4.2 * dpr);
      drawLine3D(sCtx, topC[a], topC[b], basis, w, h, fov, beamHighlight, 1.2 * dpr);
    }

    // 4 Vertical 30x30 Z-Columns + Corner Linear Rails + Bottom NEMA 17 Winches + Top Swivel Pulleys
    hitCarriages = [];
    const attachments = getPayloadAttachments(state.ee);
    const cableAnalyses = [];

    // Analyze all 4 lower cables first
    for (let i = 0; i < 4; i++) {
      const g = getCornerGeometry(i);
      const activeRes = analyzeSegmentObstacle(g.hookTip, attachments[i].bot, state.obs);
      const parkedRes = analyzeSegmentObstacle(g.parkedAnchor, attachments[i].bot, state.obs);
      cableAnalyses.push({ g, activeRes, parkedRes });
    }

    // Depth-sort corner columns so back columns draw before front columns
    const cornerOrder = [0, 1, 2, 3].sort((a, b) => {
      const da = project({ ...cornerColumnPos(a), z: fh * 0.5 }, basis, w, h, fov).depth;
      const db = project({ ...cornerColumnPos(b), z: fh * 0.5 }, basis, w, h, fov).depth;
      return db - da;
    });

    for (const i of cornerOrder) {
      const { g, activeRes } = cableAnalyses[i];
      const isSelected = i === state.selectedCorner;
      const isHoverCar = hoveredTarget?.kind === 'carriage' && hoveredTarget.index === i;

      // 3030 Vertical Aluminum Column
      drawLine3D(
        sCtx,
        { x: g.col.x, y: g.col.y, z: 0 },
        { x: g.col.x, y: g.col.y, z: fh },
        basis, w, h, fov,
        isSelected ? 'rgba(186, 230, 253, 0.85)' : 'rgba(148, 163, 184, 0.7)',
        6.5 * dpr
      );

      // Corner Linear Rail Strip (MGN12 profile running vertically on inner corner face)
      const railOffset = 22;
      const railBot = { x: g.col.x + g.dir.dx * railOffset, y: g.col.y + g.dir.dy * railOffset, z: Z_PARK - 10 };
      const railTop = { x: g.col.x + g.dir.dx * railOffset, y: g.col.y + g.dir.dy * railOffset, z: maxRailZ() + 12 };
      drawLine3D(sCtx, railBot, railTop, basis, w, h, fov, '#0f172a', 4.8 * dpr);
      drawLine3D(
        sCtx,
        railBot,
        railTop,
        basis, w, h, fov,
        isSelected ? '#38bdf8' : 'rgba(125, 211, 252, 0.65)',
        2.2 * dpr
      );

      // Rail end blocks (top & bottom bearing mounts)
      const pRailBot = project(railBot, basis, w, h, fov);
      const pRailTop = project(railTop, basis, w, h, fov);
      sCtx.save();
      sCtx.fillStyle = '#1e293b';
      sCtx.strokeStyle = '#64748b';
      sCtx.lineWidth = 1.2 * dpr;
      for (const ep of [pRailBot, pRailTop]) {
        sCtx.fillRect(ep.x - 4.5 * dpr, ep.y - 3 * dpr, 9 * dpr, 6 * dpr);
        sCtx.strokeRect(ep.x - 4.5 * dpr, ep.y - 3 * dpr, 9 * dpr, 6 * dpr);
      }
      sCtx.restore();

      // Bottom Corner NEMA 17 Stepper Block (Shenli SL42S247A)
      drawBox3D(
        sCtx,
        g.col.x - g.dir.dx * 22,
        g.col.y - g.dir.dy * 22,
        4,
        42, 42, 46,
        basis, w, h, fov,
        {
          top: 'rgba(148,163,184,0.85)',
          bot: 'rgba(30,41,59,0.9)',
          sideA: 'rgba(30,41,59,0.92)',
          sideB: 'rgba(51,65,85,0.92)',
          stroke: 'rgba(148,163,184,0.45)',
          lineWidth: 0.9,
        },
        dpr
      );

      // Top Corner Boltless Swivel Pulley Saddle (cad/corner_pulley.py)
      const pTopPulley = project(g.topPulley, basis, w, h, fov);
      drawLine3D(
        sCtx,
        { x: g.col.x, y: g.col.y, z: fh },
        g.topPulley,
        basis, w, h, fov,
        '#64748b',
        3 * dpr
      );
      sCtx.save();
      sCtx.fillStyle = '#0f172a';
      sCtx.strokeStyle = '#38bdf8';
      sCtx.lineWidth = 1.8 * dpr;
      sCtx.beginPath();
      sCtx.arc(pTopPulley.x, pTopPulley.y, 5.2 * dpr, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.stroke();
      sCtx.restore();

      // Corner Label near top of column
      const pTopLbl = project({ x: g.col.x, y: g.col.y, z: fh + 32 }, basis, w, h, fov);
      sCtx.save();
      sCtx.font = `700 ${11.5 * dpr}px "JetBrains Mono", monospace`;
      sCtx.textAlign = 'center';
      sCtx.fillStyle = isSelected ? '#7dd3fc' : '#94a3b8';
      sCtx.fillText(CORNERS[i].id, pTopLbl.x, pTopLbl.y);
      sCtx.restore();

      // Sliding Linear-Rail Carriage + Outreaching Cantilever Hook Arm
      const isHybrid = g.isElevated && g.rz >= attachments[i].bot.z;
      const carColor = activeRes.hit
        ? '#ef4444'
        : g.isElevated
          ? (isHybrid ? '#f59e0b' : '#34d399')
          : '#f59e0b';

      // Cantilever truss arm from linear rail carriage base -> outreaching hook tip
      const trussBottom = { x: g.carriageBase.x, y: g.carriageBase.y, z: Math.max(15, g.carriageBase.z - 28) };
      drawLine3D(sCtx, g.carriageBase, g.hookTip, basis, w, h, fov, carColor, 4.2 * dpr);
      drawLine3D(sCtx, trussBottom, g.hookTip, basis, w, h, fov, carColor, 2.2 * dpr);
      drawLine3D(sCtx, g.carriageBase, trussBottom, basis, w, h, fov, '#cbd5e1', 5.5 * dpr);

      // Carriage Block visual on rail
      const pCar = project(g.carriageBase, basis, w, h, fov);
      const pTip = project(g.hookTip, basis, w, h, fov);
      hitCarriages.push({
        index: i,
        x: (pCar.x + pTip.x) * 0.5,
        y: (pCar.y + pTip.y) * 0.5,
        r: Math.max(22 * dpr, Math.hypot(pTip.x - pCar.x, pTip.y - pCar.y) * 0.65 + 14 * dpr),
      });

      sCtx.save();
      // Selection / Hover halo
      if (isSelected || isHoverCar) {
        sCtx.strokeStyle = isHoverCar ? '#ffffff' : 'rgba(56, 189, 248, 0.75)';
        sCtx.lineWidth = (isHoverCar ? 2.4 : 1.6) * dpr;
        sCtx.beginPath();
        sCtx.arc(pTip.x, pTip.y, 12.5 * dpr, 0, Math.PI * 2);
        sCtx.stroke();
      }
      // Sliding carriage block
      sCtx.fillStyle = '#0f172a';
      sCtx.strokeStyle = carColor;
      sCtx.lineWidth = 2 * dpr;
      sCtx.fillRect(pCar.x - 6 * dpr, pCar.y - 8 * dpr, 12 * dpr, 16 * dpr);
      sCtx.strokeRect(pCar.x - 6 * dpr, pCar.y - 8 * dpr, 12 * dpr, 16 * dpr);

      // Swivel V-groove fairlead hook tip
      sCtx.fillStyle = '#070c16';
      sCtx.strokeStyle = carColor;
      sCtx.lineWidth = 2.4 * dpr;
      sCtx.beginPath();
      sCtx.arc(pTip.x, pTip.y, 6.2 * dpr, 0, Math.PI * 2);
      sCtx.fill();
      sCtx.stroke();
      sCtx.fillStyle = carColor;
      sCtx.beginPath();
      sCtx.arc(pTip.x, pTip.y, 2.2 * dpr, 0, Math.PI * 2);
      sCtx.fill();

      // Live Z-height pill next to elevated or selected carriage
      if (isSelected || g.isElevated || isHoverCar) {
        const tag = `${CORNERS[i].id} Z:${Math.round(g.rz)}mm ↕`;
        sCtx.font = `700 ${10 * dpr}px "JetBrains Mono", monospace`;
        const tw = sCtx.measureText(tag).width + 10 * dpr;
        const tx = pTip.x + 12 * dpr;
        const ty = pTip.y - 10 * dpr;
        sCtx.fillStyle = 'rgba(7, 12, 22, 0.86)';
        sCtx.strokeStyle = carColor;
        sCtx.lineWidth = 1 * dpr;
        sCtx.beginPath();
        sCtx.roundRect(tx, ty - 9 * dpr, tw, 17 * dpr, 4 * dpr);
        sCtx.fill();
        sCtx.stroke();
        sCtx.fillStyle = '#e2e8f0';
        sCtx.textAlign = 'left';
        sCtx.textBaseline = 'middle';
        sCtx.fillText(tag, tx + 5 * dpr, ty);
      }
      sCtx.restore();
    }

    // 4. Floor Blockage / Obstacle 3D Box
    const anyHit = cableAnalyses.some((c) => c.activeRes.hit);
    const isHoverObs = hoveredTarget?.kind === 'obstacle';
    const obsPalette = anyHit
      ? {
          top: 'rgba(239, 68, 68, 0.42)',
          bot: 'rgba(127, 29, 29, 0.5)',
          sideA: 'rgba(185, 28, 28, 0.36)',
          sideB: 'rgba(153, 27, 27, 0.44)',
          stroke: '#f87171',
          strokeTop: '#fecaca',
          lineWidth: isHoverObs ? 2.4 : 1.7,
        }
      : {
          top: 'rgba(245, 158, 11, 0.30)',
          bot: 'rgba(120, 53, 15, 0.42)',
          sideA: 'rgba(180, 83, 9, 0.28)',
          sideB: 'rgba(146, 64, 14, 0.36)',
          stroke: isHoverObs ? '#fde68a' : 'rgba(245, 158, 11, 0.82)',
          strokeTop: '#fcd34d',
          lineWidth: isHoverObs ? 2.4 : 1.5,
        };

    drawBox3D(
      sCtx,
      state.obs.x, state.obs.y, 0,
      state.obs.w, state.obs.d, state.obs.h,
      basis, w, h, fov, obsPalette, dpr
    );

    const pObsCenter = project({ x: state.obs.x, y: state.obs.y, z: state.obs.h * 0.55 }, basis, w, h, fov);
    const pObsTop = project({ x: state.obs.x, y: state.obs.y, z: state.obs.h + 16 }, basis, w, h, fov);
    hitObstacle = { x: pObsCenter.x, y: pObsCenter.y, r: Math.max(30 * dpr, state.obs.w * 0.45 * pObsCenter.scale) };

    sCtx.save();
    sCtx.font = `700 ${10.5 * dpr}px "JetBrains Mono", monospace`;
    sCtx.textAlign = 'center';
    sCtx.fillStyle = anyHit ? '#fecaca' : '#fde68a';
    sCtx.fillText(`BLOCKAGE (${state.obs.h} mm)`, pObsTop.x, pObsTop.y);
    sCtx.restore();

    // 5. All 8 Cables (4 Upper + 4 Lower with Vertical Column Feed + Blocked Direct Ghost Comparison)
    for (let i = 0; i < 4; i++) {
      const { g, activeRes, parkedRes } = cableAnalyses[i];

      // Upper cable (top swivel pulley -> upper payload lug)
      drawLine3D(sCtx, g.topPulley, attachments[i].top, basis, w, h, fov, 'rgba(56, 189, 248, 0.72)', 1.8 * dpr);

      // Ghost comparison wire: if carriage is elevated AND parked wire would have hit the obstacle
      if (state.showGhostDirect && g.isElevated && parkedRes.hit) {
        drawLine3D(
          sCtx,
          g.parkedAnchor,
          attachments[i].bot,
          basis, w, h, fov,
          'rgba(239, 68, 68, 0.65)',
          1.8 * dpr,
          [6 * dpr, 5 * dpr]
        );
        if (parkedRes.hitPoint) {
          const ph = project(parkedRes.hitPoint, basis, w, h, fov);
          sCtx.save();
          sCtx.strokeStyle = '#ef4444';
          sCtx.lineWidth = 2.2 * dpr;
          const r = 5.5 * dpr;
          sCtx.beginPath();
          sCtx.moveTo(ph.x - r, ph.y - r);
          sCtx.lineTo(ph.x + r, ph.y + r);
          sCtx.moveTo(ph.x + r, ph.y - r);
          sCtx.lineTo(ph.x - r, ph.y + r);
          sCtx.stroke();
          sCtx.restore();
        }
      }

      // Active Lower Cable:
      // Segment 1: Vertical feed along column from bottom entry sheave up to carriage base -> hook tip
      const isHybrid = g.isElevated && g.rz >= attachments[i].bot.z;
      const wireCol = activeRes.hit
        ? '#ef4444'
        : g.isElevated
          ? (isHybrid ? '#fbbf24' : '#34d399')
          : '#f59e0b';

      if (g.isElevated) {
        drawLine3D(sCtx, g.bottomEntry, g.carriageBase, basis, w, h, fov, wireCol, 2.5 * dpr);
        drawLine3D(sCtx, g.carriageBase, g.hookTip, basis, w, h, fov, wireCol, 2.5 * dpr);
      }

      // Segment 2: Active workspace span from hookTip -> payload bottom lug
      drawLine3D(
        sCtx,
        g.hookTip,
        attachments[i].bot,
        basis, w, h, fov,
        wireCol,
        (g.isElevated || activeRes.hit ? 2.8 : 2.1) * dpr
      );

      // Active collision marker X if current wire actually hits the obstacle
      if (activeRes.hit && activeRes.hitPoint) {
        const ph = project(activeRes.hitPoint, basis, w, h, fov);
        sCtx.save();
        sCtx.fillStyle = 'rgba(239, 68, 68, 0.35)';
        sCtx.strokeStyle = '#ef4444';
        sCtx.lineWidth = 2.6 * dpr;
        sCtx.beginPath();
        sCtx.arc(ph.x, ph.y, 9.5 * dpr, 0, Math.PI * 2);
        sCtx.fill();
        sCtx.stroke();
        sCtx.strokeStyle = '#ffffff';
        sCtx.lineWidth = 2.2 * dpr;
        const r = 4.8 * dpr;
        sCtx.beginPath();
        sCtx.moveTo(ph.x - r, ph.y - r);
        sCtx.lineTo(ph.x + r, ph.y + r);
        sCtx.moveTo(ph.x + r, ph.y - r);
        sCtx.lineTo(ph.x - r, ph.y + r);
        sCtx.stroke();
        sCtx.restore();
      }
    }

    // 6. Suspended End-Effector Platform (OnePlus 8 Horizontal Cradle + Manipulator Indicator)
    const pFloorDrop = project({ x: state.ee.x, y: state.ee.y, z: 0 }, basis, w, h, fov);
    drawLine3D(
      sCtx,
      { x: state.ee.x, y: state.ee.y, z: 0 },
      { x: state.ee.x, y: state.ee.y, z: state.ee.z - 12 },
      basis, w, h, fov,
      'rgba(56, 189, 248, 0.35)',
      1.2 * dpr,
      [4 * dpr, 4 * dpr]
    );
    sCtx.save();
    sCtx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    sCtx.lineWidth = 1.5 * dpr;
    sCtx.beginPath();
    sCtx.arc(pFloorDrop.x, pFloorDrop.y, 7 * dpr, 0, Math.PI * 2);
    sCtx.stroke();
    sCtx.restore();

    const isHoverEe = hoveredTarget?.kind === 'payload';
    drawBox3D(
      sCtx,
      state.ee.x, state.ee.y, state.ee.z - 12,
      128, 88, 22,
      basis, w, h, fov,
      {
        top: isHoverEe ? 'rgba(56, 189, 248, 0.58)' : 'rgba(56, 189, 248, 0.38)',
        bot: 'rgba(15, 23, 42, 0.92)',
        sideA: 'rgba(30, 64, 175, 0.65)',
        sideB: 'rgba(14, 116, 144, 0.7)',
        stroke: isHoverEe ? '#ffffff' : '#7dd3fc',
        strokeTop: '#bae6fd',
        lineWidth: isHoverEe ? 2.2 : 1.5,
      },
      dpr
    );

    const pEe = project(state.ee, basis, w, h, fov);
    hitPayload = { x: pEe.x, y: pEe.y, r: Math.max(30 * dpr, 76 * pEe.scale) };

    sCtx.save();
    sCtx.font = `700 ${11 * dpr}px "JetBrains Mono", monospace`;
    sCtx.textAlign = 'center';
    sCtx.fillStyle = '#e0f2fe';
    sCtx.fillText(`PAYLOAD (${Math.round(state.ee.x)}, ${Math.round(state.ee.y)}, Z:${Math.round(state.ee.z)})`, pEe.x, pEe.y - 24 * dpr);
    sCtx.restore();

    return cableAnalyses;
  }

  // -------------------------------------------------------------------------
  // SYNCHRONIZED 2D VERTICAL ELEVATION CUTAWAY (Corner -> Payload)
  // -------------------------------------------------------------------------
  function renderVerticalSlice(cableAnalyses) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = sliceCanvas.getBoundingClientRect();
    const tw = Math.max(320, Math.round(rect.width * dpr));
    const th = Math.max(150, Math.round(rect.height * dpr));
    if (sliceCanvas.width !== tw || sliceCanvas.height !== th) {
      sliceCanvas.width = tw;
      sliceCanvas.height = th;
    }

    const w = tw;
    const h = th;
    vCtx.clearRect(0, 0, w, h);
    vCtx.fillStyle = '#060b14';
    vCtx.fillRect(0, 0, w, h);

    const i = state.selectedCorner;
    const { g, activeRes, parkedRes } = cableAnalyses[i];
    const att = getPayloadAttachments(state.ee)[i].bot;

    const padL = 34 * dpr;
    const padR = 24 * dpr;
    const padT = 18 * dpr;
    const padB = 22 * dpr;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const dxColToEe = att.x - g.col.x;
    const dyColToEe = att.y - g.col.y;
    const totalHoriz = Math.max(250, Math.hypot(dxColToEe, dyColToEe));
    const maxZ = state.frame.h * 1.08;

    const mapX = (s) => padL + (s / totalHoriz) * plotW;
    const mapZ = (z) => padT + plotH - (z / maxZ) * plotH;

    // Subtle horizontal height gridlines
    vCtx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    vCtx.lineWidth = 1 * dpr;
    for (let z = 0; z <= state.frame.h; z += 150) {
      const y = mapZ(z);
      vCtx.beginPath();
      vCtx.moveTo(padL, y);
      vCtx.lineTo(w - padR, y);
      vCtx.stroke();
    }

    // Floor line
    vCtx.strokeStyle = '#334155';
    vCtx.lineWidth = 1.6 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(padL - 12 * dpr, mapZ(0));
    vCtx.lineTo(w - padR + 8 * dpr, mapZ(0));
    vCtx.stroke();

    // 3030 Z-Column on left
    const colX = mapX(0);
    vCtx.fillStyle = '#475569';
    vCtx.fillRect(colX - 8 * dpr, mapZ(state.frame.h), 8 * dpr, mapZ(0) - mapZ(state.frame.h));

    // Linear rail strip on inner face of Z-column
    vCtx.strokeStyle = '#38bdf8';
    vCtx.lineWidth = 2.6 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(colX + 2 * dpr, mapZ(Z_PARK - 10));
    vCtx.lineTo(colX + 2 * dpr, mapZ(maxRailZ() + 10));
    vCtx.stroke();

    // Horizontal projection of hookTip & parkedAnchor along the slice axis
    const ux = dxColToEe / totalHoriz;
    const uy = dyColToEe / totalHoriz;
    const sHook = Math.max(0, (g.hookTip.x - g.col.x) * ux + (g.hookTip.y - g.col.y) * uy);
    const sParked = Math.max(0, (g.parkedAnchor.x - g.col.x) * ux + (g.parkedAnchor.y - g.col.y) * uy);

    // Obstacle cross-section if the cable crosses its XY footprint
    const crossInfo = activeRes.crossesXY ? activeRes : parkedRes;
    if (crossInfo.crossesXY) {
      const baseS = activeRes.crossesXY ? sHook : sParked;
      const spanS = totalHoriz - baseS;
      const ox0 = mapX(baseS + crossInfo.txyMin * spanS);
      const ox1 = mapX(baseS + crossInfo.txyMax * spanS);
      const oyTop = mapZ(state.obs.h);
      const oyBot = mapZ(0);

      vCtx.fillStyle = activeRes.hit ? 'rgba(239, 68, 68, 0.28)' : 'rgba(245, 158, 11, 0.22)';
      vCtx.strokeStyle = activeRes.hit ? '#ef4444' : '#f59e0b';
      vCtx.lineWidth = 1.4 * dpr;
      vCtx.fillRect(ox0, oyTop, Math.max(6 * dpr, ox1 - ox0), oyBot - oyTop);
      vCtx.strokeRect(ox0, oyTop, Math.max(6 * dpr, ox1 - ox0), oyBot - oyTop);

      vCtx.fillStyle = activeRes.hit ? '#fca5a5' : '#fde68a';
      vCtx.font = `700 ${9 * dpr}px "JetBrains Mono", monospace`;
      vCtx.textAlign = 'center';
      vCtx.fillText('OBS', (ox0 + ox1) * 0.5, (oyTop + oyBot) * 0.5 + 3 * dpr);
    }

    // Blocked Parked Ghost Line
    if (g.isElevated) {
      vCtx.save();
      vCtx.strokeStyle = parkedRes.hit ? 'rgba(239, 68, 68, 0.72)' : 'rgba(148, 163, 184, 0.35)';
      vCtx.lineWidth = 1.4 * dpr;
      vCtx.setLineDash([4 * dpr, 4 * dpr]);
      vCtx.beginPath();
      vCtx.moveTo(mapX(sParked), mapZ(Z_PARK));
      vCtx.lineTo(mapX(totalHoriz), mapZ(att.z));
      vCtx.stroke();
      vCtx.restore();
    }

    // Active Sliding Carriage + Outreach Arm + Cable
    const isHybrid = g.isElevated && g.rz >= att.z;
    const wireCol = activeRes.hit ? '#ef4444' : g.isElevated ? (isHybrid ? '#f59e0b' : '#34d399') : '#f59e0b';

    // Carriage block & cantilever arm
    vCtx.fillStyle = '#0f172a';
    vCtx.strokeStyle = wireCol;
    vCtx.lineWidth = 1.8 * dpr;
    vCtx.fillRect(colX - 2 * dpr, mapZ(g.rz) - 7 * dpr, 9 * dpr, 14 * dpr);
    vCtx.strokeRect(colX - 2 * dpr, mapZ(g.rz) - 7 * dpr, 9 * dpr, 14 * dpr);

    // Vertical feed + cantilever + span wire
    vCtx.strokeStyle = wireCol;
    vCtx.lineWidth = 2.4 * dpr;
    vCtx.beginPath();
    vCtx.moveTo(colX + 4 * dpr, mapZ(Z_PARK));
    vCtx.lineTo(colX + 4 * dpr, mapZ(g.rz));
    vCtx.lineTo(mapX(sHook), mapZ(g.rz));
    vCtx.lineTo(mapX(totalHoriz), mapZ(att.z));
    vCtx.stroke();

    // Hook tip dot
    vCtx.fillStyle = '#060b14';
    vCtx.strokeStyle = wireCol;
    vCtx.lineWidth = 2 * dpr;
    vCtx.beginPath();
    vCtx.arc(mapX(sHook), mapZ(g.rz), 4 * dpr, 0, Math.PI * 2);
    vCtx.fill();
    vCtx.stroke();

    // Payload box at right end
    const px = mapX(totalHoriz);
    const py = mapZ(att.z);
    vCtx.fillStyle = 'rgba(56, 189, 248, 0.32)';
    vCtx.strokeStyle = '#38bdf8';
    vCtx.lineWidth = 1.6 * dpr;
    vCtx.fillRect(px - 12 * dpr, py - 8 * dpr, 24 * dpr, 12 * dpr);
    vCtx.strokeRect(px - 12 * dpr, py - 8 * dpr, 24 * dpr, 12 * dpr);

    // Axis labels
    vCtx.fillStyle = '#94a3b8';
    vCtx.font = `600 ${9.5 * dpr}px "JetBrains Mono", monospace`;
    vCtx.textAlign = 'left';
    vCtx.fillText(`H=${state.frame.h}mm`, colX + 8 * dpr, mapZ(state.frame.h) + 8 * dpr);
    vCtx.textAlign = 'right';
    vCtx.fillText(`Span ${Math.round(totalHoriz)}mm`, w - padR, h - 6 * dpr);
    vCtx.textAlign = 'left';
    vCtx.fillStyle = wireCol;
    vCtx.fillText(`Z_rail=${Math.round(g.rz)}mm`, padL + 6 * dpr, h - 6 * dpr);
  }

  // -------------------------------------------------------------------------
  // HUD & TELEMETRY UPDATES
  // -------------------------------------------------------------------------
  function updateTelemetry(cableAnalyses) {
    const ratio = (Math.max(state.frame.w, state.frame.d) / state.frame.h).toFixed(2);
    ratioBadge.textContent = `Ratio ${ratio} : 1`;

    // Update corner chips
    cornerChips.forEach((chip, idx) => {
      const { g, activeRes } = cableAnalyses[idx];
      chip.classList.toggle('selected', idx === state.selectedCorner);
      chip.classList.toggle('active', g.isElevated && !activeRes.hit);
      chip.classList.toggle('blocked', activeRes.hit);
      const st = chip.querySelector('.c-state');
      if (activeRes.hit) {
        st.textContent = `HIT · Z=${Math.round(g.rz)}mm`;
      } else if (g.isElevated) {
        st.textContent = `RAIL Z=${Math.round(g.rz)}mm`;
      } else {
        st.textContent = `PARKED ${Z_PARK}mm`;
      }
    });

    // Overall status banner
    const blockedIndices = cableAnalyses
      .map((c, idx) => (c.activeRes.hit ? CORNERS[idx].id : null))
      .filter(Boolean);
    const elevatedIndices = cableAnalyses
      .map((c, idx) => (c.g.isElevated ? CORNERS[idx].id : null))
      .filter(Boolean);
    const anyHybrid = cableAnalyses.some((c, idx) => {
      const attZ = getPayloadAttachments(state.ee)[idx].bot.z;
      return c.g.isElevated && c.g.rz >= attZ;
    });

    statusPill.classList.remove('status-clear', 'status-blocked', 'status-hybrid');
    if (blockedIndices.length > 0) {
      statusPill.classList.add('status-blocked');
      statusText.textContent = `BLOCKED — ${blockedIndices.join(', ')} cable snags! Slide Z-rail carriage UP to clear`;
    } else if (anyHybrid) {
      statusPill.classList.add('status-hybrid');
      statusText.textContent = `CLEAR (Hybrid Tension) — ${elevatedIndices.join(', ')} Z-rail above payload to clear tall blockage`;
    } else if (elevatedIndices.length > 0) {
      statusPill.classList.add('status-clear');
      statusText.textContent = `CLEAR (Full 8-Cable Tension) — ${elevatedIndices.join(', ')} Z-rail clears blockage`;
    } else {
      statusPill.classList.add('status-clear');
      statusText.textContent = 'CLEAR — Direct bottom-corner path unobstructed';
    }

    // Selected corner telemetry
    const i = state.selectedCorner;
    const { g, activeRes, parkedRes } = cableAnalyses[i];
    const att = getPayloadAttachments(state.ee)[i].bot;

    sliceCornerName.textContent = CORNERS[i].id;
    selectedCornerTag.textContent = CORNERS[i].id;

    // Tension regime badge
    if (activeRes.hit) {
      sliceRegimeBadge.textContent = 'Cable Blocked';
      sliceRegimeBadge.style.color = '#fca5a5';
      sliceRegimeBadge.style.borderColor = 'rgba(239,68,68,0.45)';
    } else if (g.rz >= att.z) {
      sliceRegimeBadge.textContent = 'Hybrid (Z_rail ≥ Z_ee)';
      sliceRegimeBadge.style.color = '#fde68a';
      sliceRegimeBadge.style.borderColor = 'rgba(245,158,11,0.45)';
    } else {
      sliceRegimeBadge.textContent = 'Downward Tension';
      sliceRegimeBadge.style.color = '#6ee7b7';
      sliceRegimeBadge.style.borderColor = 'rgba(52,211,153,0.45)';
    }

    // Clearance metric
    metricClearance.className = 'metric-val';
    if (activeRes.crossesXY) {
      const cVal = Math.round(activeRes.clearanceMm);
      metricClearance.textContent = `${cVal >= 0 ? '+' : ''}${cVal} mm`;
      metricClearance.classList.add(cVal < 0 ? 'danger' : 'ok');
    } else {
      metricClearance.textContent = 'Bypassed';
      metricClearance.classList.add('ok');
    }

    if (parkedRes.crossesXY) {
      const pVal = Math.round(parkedRes.clearanceMm);
      metricClearanceSub.textContent = `Parked: ${pVal >= 0 ? '+' : ''}${pVal} mm${pVal < 0 ? ' (hit)' : ''}`;
    } else {
      metricClearanceSub.textContent = 'Parked: clear horizontally';
    }

    // Workspace recovery metric
    metricWorkspace.textContent = `+${workspaceStats.unlockedPct}%`;
    metricWorkspaceSub.textContent = `Free: ${workspaceStats.activeFreePct}% (vs ${workspaceStats.parkedFreePct}%)`;

    // Cable length delta & angle
    const lDirect = dist3(g.parkedAnchor, att);
    const lActive = g.isElevated
      ? dist3(g.bottomEntry, g.carriageBase) + dist3(g.carriageBase, g.hookTip) + dist3(g.hookTip, att)
      : lDirect;
    const deltaL = Math.round(lActive - lDirect);
    const horizSpan = Math.max(1, Math.hypot(att.x - g.hookTip.x, att.y - g.hookTip.y));
    const angleDeg = (Math.atan2(g.hookTip.z - att.z, horizSpan) * 180) / Math.PI;

    metricDeltaL.textContent = `${deltaL >= 0 ? '+' : ''}${deltaL} mm`;
    metricAngleSub.textContent = `Pull pitch: ${angleDeg >= 0 ? '+' : ''}${angleDeg.toFixed(1)}°`;

    // Keep selected carriage slider synced if in auto mode or dragging in 3D
    const curZ = Math.round(state.railZ[i]);
    if (document.activeElement !== sliderHookZ) {
      sliderHookZ.max = String(maxRailZ());
      sliderHookZ.value = String(curZ);
    }
    const pct = Math.round((curZ / state.frame.h) * 100);
    valHookZ.textContent = `${curZ} mm (${pct}%)`;
  }

  // -------------------------------------------------------------------------
  // ANIMATION LOOP
  // -------------------------------------------------------------------------
  let lastTime = performance.now();

  function tick(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    // Smooth camera preset interpolation when not orbiting
    if (!drag || drag.kind !== 'orbit') {
      cam.yaw += (targetCam.yaw - cam.yaw) * 0.14;
      cam.pitch += (targetCam.pitch - cam.pitch) * 0.14;
      cam.zoom += (targetCam.zoom - cam.zoom) * 0.14;
      cam.ortho = targetCam.ortho;
    }

    // Optional Auto-Sweep manipulation path behind the blockage
    if (state.sweeping) {
      state.sweepPhase += dt * 0.65;
      const rx = state.frame.w * 0.34;
      const ry = state.frame.d * 0.32;
      state.ee.x = Math.cos(state.sweepPhase) * rx;
      state.ee.y = Math.sin(state.sweepPhase * 1.15) * ry;
      // Gently stay away from obstacle center in XY
      const dxo = state.ee.x - state.obs.x;
      const dyo = state.ee.y - state.obs.y;
      const minClear = Math.max(state.obs.w, state.obs.d) * 0.68 + 75;
      const dObs = Math.hypot(dxo, dyo);
      if (dObs < minClear && dObs > 1e-3) {
        state.ee.x = clamp(state.obs.x + (dxo / dObs) * minClear, -state.frame.w / 2 + 95, state.frame.w / 2 - 95);
        state.ee.y = clamp(state.obs.y + (dyo / dObs) * minClear, -state.frame.d / 2 + 95, state.frame.d / 2 - 95);
      }
    }

    // Update target rail heights based on mode
    const zMax = maxRailZ();
    if (state.mode === 'parked') {
      for (let i = 0; i < 4; i++) state.targetRailZ[i] = Z_PARK;
    } else if (state.mode === 'auto') {
      for (let i = 0; i < 4; i++) state.targetRailZ[i] = computeOptimalRailZ(i, state.ee);
    } else {
      for (let i = 0; i < 4; i++) state.targetRailZ[i] = clamp(state.targetRailZ[i], Z_PARK, zMax);
    }

    // Smooth physical linear-rail carriage glide
    for (let i = 0; i < 4; i++) {
      state.railZ[i] += (state.targetRailZ[i] - state.railZ[i]) * Math.min(1, dt * 11);
      if (Math.abs(state.targetRailZ[i] - state.railZ[i]) < 0.25) {
        state.railZ[i] = state.targetRailZ[i];
      }
    }

    // Resize 3D canvas crisply
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = sceneCanvas.getBoundingClientRect();
    const tw = Math.max(320, Math.round(rect.width * dpr));
    const th = Math.max(320, Math.round(rect.height * dpr));
    if (sceneCanvas.width !== tw || sceneCanvas.height !== th) {
      sceneCanvas.width = tw;
      sceneCanvas.height = th;
    }

    const analyses = render3D(dpr, tw, th);
    renderVerticalSlice(analyses);
    updateTelemetry(analyses);

    requestAnimationFrame(tick);
  }

  // -------------------------------------------------------------------------
  // POINTER INTERACTIONS (Drag Z-Carriages ↕, Drag Payload, Drag Blockage, Orbit)
  // -------------------------------------------------------------------------
  function getPointer(ev) {
    const rect = sceneCanvas.getBoundingClientRect();
    const dpr = sceneCanvas.width / Math.max(1, rect.width);
    const cx = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const cy = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return { x: (cx - rect.left) * dpr, y: (cy - rect.top) * dpr, dpr };
  }

  function pickTarget(pt) {
    // 1. Check Z-rail carriages first (so user can grab any corner carriage directly!)
    let bestCar = null;
    let bestCarDist = Infinity;
    for (const c of hitCarriages) {
      const d = Math.hypot(pt.x - c.x, pt.y - c.y);
      if (d <= c.r && d < bestCarDist) {
        bestCarDist = d;
        bestCar = c;
      }
    }
    if (bestCar) return { kind: 'carriage', index: bestCar.index };

    // 2. Payload
    if (Math.hypot(pt.x - hitPayload.x, pt.y - hitPayload.y) <= hitPayload.r) {
      return { kind: 'payload' };
    }

    // 3. Obstacle
    if (Math.hypot(pt.x - hitObstacle.x, pt.y - hitObstacle.y) <= hitObstacle.r) {
      return { kind: 'obstacle' };
    }

    return null;
  }

  function updateCursor() {
    sceneCanvas.classList.remove('dragging', 'hover-target', 'hover-carriage');
    if (drag) {
      sceneCanvas.classList.add(drag.kind === 'carriage' ? 'hover-carriage' : 'dragging');
      return;
    }
    if (hoveredTarget?.kind === 'carriage') sceneCanvas.classList.add('hover-carriage');
    else if (hoveredTarget) sceneCanvas.classList.add('hover-target');
  }

  sceneCanvas.addEventListener('mousedown', (ev) => {
    const pt = getPointer(ev);
    const hit = pickTarget(pt);

    if (hit?.kind === 'carriage') {
      state.selectedCorner = hit.index;
      setMode('manual');
      drag = {
        kind: 'carriage',
        index: hit.index,
        startY: pt.y,
        startZ: state.railZ[hit.index],
        dpr: pt.dpr,
      };
    } else if (hit?.kind === 'payload') {
      setSweeping(false);
      drag = {
        kind: 'payload',
        shift: Boolean(ev.shiftKey),
        startY: pt.y,
        startZ: state.ee.z,
        dpr: pt.dpr,
      };
    } else if (hit?.kind === 'obstacle') {
      drag = { kind: 'obstacle' };
    } else {
      drag = {
        kind: 'orbit',
        startX: pt.x,
        startY: pt.y,
        startYaw: cam.yaw,
        startPitch: cam.pitch,
        dpr: pt.dpr,
      };
      viewBtns.forEach((b) => b.classList.remove('active'));
    }

    updateCursor();
    ev.preventDefault();
  });

  window.addEventListener('mousemove', (ev) => {
    const pt = getPointer(ev);
    if (!drag) {
      hoveredTarget = pickTarget(pt);
      updateCursor();
      return;
    }

    if (drag.kind === 'orbit') {
      const dx = (pt.x - drag.startX) / drag.dpr;
      const dy = (pt.y - drag.startY) / drag.dpr;
      cam.yaw = drag.startYaw + dx * 0.0075;
      cam.pitch = clamp(drag.startPitch + dy * 0.0075, 0.03, Math.PI / 2 - 0.005);
      cam.ortho = false;
      targetCam = { ...cam };
      return;
    }

    if (drag.kind === 'carriage') {
      const dy = (drag.startY - pt.y) / drag.dpr;
      const mmPerPx = (state.frame.h / 240);
      const nextZ = clamp(Math.round(drag.startZ + dy * mmPerPx), Z_PARK, maxRailZ());
      if (state.syncAll) {
        for (let i = 0; i < 4; i++) {
          state.targetRailZ[i] = nextZ;
          state.railZ[i] = nextZ;
        }
      } else {
        state.targetRailZ[drag.index] = nextZ;
        state.railZ[drag.index] = nextZ;
      }
      return;
    }

    if (drag.kind === 'payload') {
      if (ev.shiftKey || drag.shift) {
        const dy = (drag.startY - pt.y) / drag.dpr;
        state.ee.z = clamp(Math.round(drag.startZ + dy * 1.6), 45, state.frame.h - 45);
        sliderEeZ.value = String(state.ee.z);
        valEeZ.textContent = `${state.ee.z} mm`;
      } else {
        const worldPt = unprojectToPlaneZ(pt.x, pt.y, state.ee.z);
        if (worldPt) {
          state.ee.x = clamp(worldPt.x, -state.frame.w / 2 + 85, state.frame.w / 2 - 85);
          state.ee.y = clamp(worldPt.y, -state.frame.d / 2 + 85, state.frame.d / 2 - 85);
        }
      }
      return;
    }

    if (drag.kind === 'obstacle') {
      const worldPt = unprojectToPlaneZ(pt.x, pt.y, state.obs.h * 0.5);
      if (worldPt) {
        state.obs.x = clamp(worldPt.x, -state.frame.w / 2 + state.obs.w / 2 + 45, state.frame.w / 2 - state.obs.w / 2 - 45);
        state.obs.y = clamp(worldPt.y, -state.frame.d / 2 + state.obs.d / 2 + 45, state.frame.d / 2 - state.obs.d / 2 - 45);
      }
    }
  });

  window.addEventListener('mouseup', () => {
    if (!drag) return;
    drag = null;
    updateCursor();
  });

  sceneCanvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 0.92 : 1.08;
    targetCam.zoom = clamp(targetCam.zoom * factor, 0.52, 2.3);
    cam.zoom = targetCam.zoom;
  }, { passive: false });

  // -------------------------------------------------------------------------
  // UI CONTROL BINDINGS & PRESETS
  // -------------------------------------------------------------------------
  function setMode(mode) {
    state.mode = mode;
    modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  }

  function setSweeping(on) {
    state.sweeping = Boolean(on);
    btnToggleSweep.classList.toggle('active', state.sweeping);
    btnToggleSweep.textContent = state.sweeping ? '⏸ Pause' : '▶ Sweep';
  }

  function syncSlidersFromState() {
    sliderW.value = String(state.frame.w);
    valW.textContent = `${state.frame.w} mm`;

    sliderD.value = String(state.frame.d);
    valD.textContent = `${state.frame.d} mm`;

    sliderH.value = String(state.frame.h);
    valH.textContent = `${state.frame.h} mm`;

    sliderHookZ.max = String(maxRailZ());
    const rz = Math.round(state.targetRailZ[state.selectedCorner]);
    sliderHookZ.value = String(rz);
    valHookZ.textContent = `${rz} mm (${Math.round((rz / state.frame.h) * 100)}%)`;

    sliderHookOut.value = String(state.hookOutreach);
    valHookOut.textContent = `${state.hookOutreach} mm`;

    sliderObsH.max = String(Math.max(200, state.frame.h - 50));
    state.obs.h = clamp(state.obs.h, 50, Number(sliderObsH.max));
    sliderObsH.value = String(state.obs.h);
    valObsH.textContent = `${state.obs.h} mm`;

    sliderEeZ.max = String(Math.max(120, state.frame.h - 45));
    state.ee.z = clamp(state.ee.z, 45, Number(sliderEeZ.max));
    sliderEeZ.value = String(state.ee.z);
    valEeZ.textContent = `${state.ee.z} mm`;
  }

  function applyPreset(name) {
    presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.preset === name));
    setSweeping(false);

    if (name === 'wide-blockage') {
      state.frame = { w: 1600, d: 1200, h: 450 };
      state.hookOutreach = 75;
      state.ee = { x: 430, y: 290, z: 255 };
      state.obs = { x: -240, y: -155, w: 230, d: 230, h: 185 };
      state.selectedCorner = 2;
      state.targetRailZ = [Z_PARK, Z_PARK, 235, Z_PARK];
      setMode('manual');
      targetCam = { ...VIEW_PRESETS.iso };
    } else if (name === 'current-cube') {
      state.frame = { w: 500, d: 500, h: 450 };
      state.hookOutreach = 45;
      state.ee = { x: 110, y: 105, z: 245 };
      state.obs = { x: -65, y: -55, w: 120, d: 120, h: 170 };
      state.selectedCorner = 2;
      state.targetRailZ = [Z_PARK, Z_PARK, 225, Z_PARK];
      setMode('manual');
      targetCam = { ...VIEW_PRESETS.iso };
    } else if (name === 'tall-wall') {
      state.frame = { w: 1800, d: 1200, h: 500 };
      state.hookOutreach = 90;
      state.ee = { x: 520, y: 260, z: 190 };
      state.obs = { x: -160, y: -90, w: 170, d: 340, h: 270 };
      state.selectedCorner = 2;
      state.targetRailZ = [Z_PARK, Z_PARK, 385, Z_PARK];
      setMode('manual');
      targetCam = { yaw: -0.54, pitch: 0.36, zoom: 0.86, ortho: false };
    } else if (name === 'auto-sweep') {
      state.frame = { w: 1800, d: 1300, h: 475 };
      state.hookOutreach = 80;
      state.ee = { x: 450, y: 220, z: 235 };
      state.obs = { x: -120, y: -60, w: 240, d: 240, h: 200 };
      state.selectedCorner = 2;
      setMode('auto');
      setSweeping(true);
      targetCam = { yaw: -0.62, pitch: 0.42, zoom: 0.84, ortho: false };
    }

    syncSlidersFromState();
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setMode(btn.dataset.mode);
      if (btn.dataset.mode === 'manual' && state.targetRailZ.every((z) => z <= Z_PARK + 2)) {
        // Helpful lift on selected corner when switching from parked -> manual
        state.targetRailZ[state.selectedCorner] = computeOptimalRailZ(state.selectedCorner, state.ee);
        if (state.targetRailZ[state.selectedCorner] <= Z_PARK + 5) {
          state.targetRailZ[state.selectedCorner] = Math.round(state.frame.h * 0.56);
        }
      }
      syncSlidersFromState();
    });
  });

  cornerChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      state.selectedCorner = Number(chip.dataset.corner);
      syncSlidersFromState();
    });
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  viewBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      if (VIEW_PRESETS[v]) {
        targetCam = { ...VIEW_PRESETS[v] };
        viewBtns.forEach((b) => b.classList.toggle('active', b === btn));
      }
    });
  });

  btnToggleSweep.addEventListener('click', () => setSweeping(!state.sweeping));

  sliderHookZ.addEventListener('input', () => {
    const z = Number(sliderHookZ.value);
    setMode('manual');
    if (state.syncAll) {
      for (let i = 0; i < 4; i++) state.targetRailZ[i] = z;
    } else {
      state.targetRailZ[state.selectedCorner] = z;
    }
    valHookZ.textContent = `${z} mm (${Math.round((z / state.frame.h) * 100)}%)`;
  });

  sliderHookOut.addEventListener('input', () => {
    state.hookOutreach = Number(sliderHookOut.value);
    valHookOut.textContent = `${state.hookOutreach} mm`;
  });

  chkSyncAll.addEventListener('change', () => {
    state.syncAll = chkSyncAll.checked;
    if (state.syncAll) {
      const z = state.targetRailZ[state.selectedCorner];
      for (let i = 0; i < 4; i++) state.targetRailZ[i] = z;
    }
  });

  sliderW.addEventListener('input', () => {
    state.frame.w = Number(sliderW.value);
    state.ee.x = clamp(state.ee.x, -state.frame.w / 2 + 85, state.frame.w / 2 - 85);
    state.obs.x = clamp(state.obs.x, -state.frame.w / 2 + state.obs.w / 2 + 40, state.frame.w / 2 - state.obs.w / 2 - 40);
    valW.textContent = `${state.frame.w} mm`;
  });

  sliderD.addEventListener('input', () => {
    state.frame.d = Number(sliderD.value);
    state.ee.y = clamp(state.ee.y, -state.frame.d / 2 + 85, state.frame.d / 2 - 85);
    state.obs.y = clamp(state.obs.y, -state.frame.d / 2 + state.obs.d / 2 + 40, state.frame.d / 2 - state.obs.d / 2 - 40);
    valD.textContent = `${state.frame.d} mm`;
  });

  sliderH.addEventListener('input', () => {
    state.frame.h = Number(sliderH.value);
    for (let i = 0; i < 4; i++) {
      state.targetRailZ[i] = clamp(state.targetRailZ[i], Z_PARK, maxRailZ());
    }
    syncSlidersFromState();
  });

  sliderObsH.addEventListener('input', () => {
    state.obs.h = Number(sliderObsH.value);
    valObsH.textContent = `${state.obs.h} mm`;
  });

  sliderEeZ.addEventListener('input', () => {
    state.ee.z = Number(sliderEeZ.value);
    valEeZ.textContent = `${state.ee.z} mm`;
  });

  chkWorkspaceMap.addEventListener('change', () => {
    state.showWorkspaceMap = chkWorkspaceMap.checked;
  });

  chkGhostDirect.addEventListener('change', () => {
    state.showGhostDirect = chkGhostDirect.checked;
  });

  // Boot with Wide Area + Blockage preset
  applyPreset('wide-blockage');
  requestAnimationFrame(tick);
})();
