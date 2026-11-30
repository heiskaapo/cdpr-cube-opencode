'use strict';

/**
 * Lightweight zero-dependency 3D Cage & Phone Visualizer + Interactive 3D Maneuvering.
 * Coordinate frame (mm): X right (+X oikea), Y front (+Y edessä), Z up (+Z).
 */
window.createCage3D = function createCage3D(canvas, callbacks = {}) {
  const ctx = canvas.getContext('2d');

  const PRESETS = {
    iso: { yaw: -0.68, pitch: 0.46, zoom: 1.0, ortho: false },
    top: { yaw: 0, pitch: Math.PI / 2, zoom: 1.05, ortho: true },
    front: { yaw: 0, pitch: 0, zoom: 1.0, ortho: true },
    side: { yaw: -Math.PI / 2, pitch: 0, zoom: 1.0, ortho: true },
  };

  let cam = { ...PRESETS.iso };
  let config = null;
  let pose = { x: 0, y: 0, z: 220 };
  let imuTarget = { pitch: 0, roll: 0, yaw: 0, ax: 0, ay: 0, az: 9.81, sensorSource: 'idle' };
  let imuSmooth = { pitch: 0, roll: 0, yaw: 0 };
  let motorRates = [0, 0, 0, 0];

  let projectedPhone = { x: 0, y: 0, r: 42 };
  let projectedPulleys = [];
  let hoveredPulley = -1;
  let snapHooksToRails = true;
  let dragState = null; // { mode: 'orbit'|'move'|'pulley', ... }
  let activeMoveTimer = null;
  let lastViewProj = null;

  function setConfig(nextCfg) {
    config = nextCfg;
  }

  function setPose(nextPose) {
    if (!nextPose) return;
    pose = {
      x: Number(nextPose.x) || 0,
      y: Number(nextPose.y) || 0,
      z: Number(nextPose.z) || 0,
    };
  }

  function setImu(nextImu) {
    if (!nextImu) return;
    imuTarget = {
      pitch: Number(nextImu.pitch) || 0,
      roll: Number(nextImu.roll) || 0,
      yaw: Number(nextImu.yaw) || 0,
      ax: Number(nextImu.ax) || 0,
      ay: Number(nextImu.ay) || 0,
      az: Number(nextImu.az) || 9.81,
      sensorSource: nextImu.sensorSource || 'idle',
    };
  }

  function setMotors(rates) {
    if (Array.isArray(rates)) motorRates = rates.slice(0, 4);
  }

  function setView(name) {
    if (PRESETS[name]) cam = { ...PRESETS[name] };
    return cam.ortho;
  }

  function setOrtho(enabled) {
    cam.ortho = Boolean(enabled);
    return cam.ortho;
  }

  function isOrtho() {
    return Boolean(cam.ortho);
  }

  function setSnapHooks(enabled) {
    snapHooksToRails = Boolean(enabled);
  }

  function deg2rad(d) {
    return (d * Math.PI) / 180;
  }

  function wrapAngleLerp(cur, target, t) {
    let diff = ((target - cur + 540) % 360) - 180;
    return cur + diff * t;
  }

  // Rotate local phone point by IMU (roll around Y, pitch around X, yaw around Z)
  function rotatePhoneLocal(lx, ly, lz, pitchDeg, rollDeg, yawDeg) {
    const rx = deg2rad(pitchDeg);
    const ry = deg2rad(rollDeg);
    const rz = deg2rad(yawDeg);

    // 1. Roll around local Y
    const cy = Math.cos(ry);
    const sy = Math.sin(ry);
    const x1 = lx * cy + lz * sy;
    const y1 = ly;
    const z1 = -lx * sy + lz * cy;

    // 2. Pitch around X
    const cx = Math.cos(rx);
    const sx = Math.sin(rx);
    const x2 = x1;
    const y2 = y1 * cx - z1 * sx;
    const z2 = y1 * sx + z1 * cx;

    // 3. Yaw around Z
    const cz = Math.cos(rz);
    const sz = Math.sin(rz);
    return {
      x: x2 * cz - y2 * sz,
      y: x2 * sz + y2 * cz,
      z: z2,
    };
  }

  function buildCameraBasis(center, span) {
    const cy = Math.cos(cam.yaw);
    const sy = Math.sin(cam.yaw);
    const cp = Math.cos(cam.pitch);
    const sp = Math.sin(cam.pitch);

    // Camera basis without gimbal lock at pitch = ±90° (Top view)
    const forward = { x: sy * cp, y: cy * cp, z: -sp };
    const right = { x: cy, y: -sy, z: 0 };
    const up = {
      x: right.y * forward.z - right.z * forward.y,
      y: right.z * forward.x - right.x * forward.z,
      z: right.x * forward.y - right.y * forward.x,
    };

    const dist = span * 2.15 / Math.max(0.45, Math.min(2.4, cam.zoom));
    const camPos = {
      x: center.x - forward.x * dist,
      y: center.y - forward.y * dist,
      z: center.z - forward.z * dist,
    };

    return { camPos, right, up, forward, dist };
  }

  function project(pt, basis, w, h, fovScale) {
    const vx = pt.x - basis.camPos.x;
    const vy = pt.y - basis.camPos.y;
    const vz = pt.z - basis.camPos.z;
    const cx = vx * basis.right.x + vy * basis.right.y + vz * basis.right.z;
    const cy = vx * basis.up.x + vy * basis.up.y + vz * basis.up.z;
    const cz = vx * basis.forward.x + vy * basis.forward.y + vz * basis.forward.z;
    const s = cam.ortho ? (fovScale / basis.dist) : (fovScale / Math.max(20, cz));
    return {
      x: w / 2 + cx * s,
      y: h / 2 - cy * s,
      depth: cz,
      scale: s,
    };
  }

  function drawLine3D(a, b, basis, w, h, fov, color, width = 1.5, dash = null) {
    const pa = project(a, basis, w, h, fov);
    const pb = project(b, basis, w, h, fov);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
    ctx.restore();
    return { pa, pb };
  }

  function resizeIfNeeded() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const tw = Math.max(300, Math.round(rect.width * dpr));
    const th = Math.max(240, Math.round(rect.height * dpr));
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }
    return { w: canvas.width, h: canvas.height, dpr };
  }

  function render() {
    const { w, h, dpr } = resizeIfNeeded();
    ctx.clearRect(0, 0, w, h);

    // Smooth IMU interpolation
    imuSmooth.pitch += (imuTarget.pitch - imuSmooth.pitch) * 0.25;
    imuSmooth.roll += (imuTarget.roll - imuSmooth.roll) * 0.25;
    imuSmooth.yaw = wrapAngleLerp(imuSmooth.yaw, imuTarget.yaw, 0.25);

    const cfg = config || {
      frame: { widthMm: 500, depthMm: 500, heightMm: 450, inwardOffsetMm: 0 },
      homePosMm: { x: 0, y: 0, z: 220 },
      pulleys: [
        { motor: 1, label: 'oikea', x: 250, y: 0, z: 450 },
        { motor: 2, label: 'takana', x: 0, y: -250, z: 450 },
        { motor: 3, label: 'edessä', x: 0, y: 250, z: 450 },
        { motor: 4, label: 'vasemmalla', x: -250, y: 0, z: 450 },
      ],
    };

    const fw = cfg.frame?.widthMm || 500;
    const fd = cfg.frame?.depthMm || 500;
    const fh = cfg.frame?.heightMm || 450;
    const hw = fw / 2;
    const hd = fd / 2;
    const span = Math.max(fw, fd, fh);
    const center = { x: 0, y: 0, z: fh * 0.48 };
    const basis = buildCameraBasis(center, span);
    const fov = Math.min(w, h) * 1.42;
    lastViewProj = { basis, w, h, fov };

    // Subtle radial backdrop
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
    bgGrad.addColorStop(0, '#0f1726');
    bgGrad.addColorStop(1, '#070b12');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Floor grid (Z = 0)
    const steps = 4;
    for (let i = -steps / 2; i <= steps / 2; i++) {
      const gx = (i / (steps / 2)) * hw;
      const gy = (i / (steps / 2)) * hd;
      drawLine3D({ x: gx, y: -hd, z: 0 }, { x: gx, y: hd, z: 0 }, basis, w, h, fov, 'rgba(56, 189, 248, 0.08)', 1 * dpr);
      drawLine3D({ x: -hw, y: gy, z: 0 }, { x: hw, y: gy, z: 0 }, basis, w, h, fov, 'rgba(56, 189, 248, 0.08)', 1 * dpr);
    }

    // Cage edges (30x30 aluminum frame)
    const c = [
      { x: -hw, y: -hd, z: 0 },
      { x: hw, y: -hd, z: 0 },
      { x: hw, y: hd, z: 0 },
      { x: -hw, y: hd, z: 0 },
      { x: -hw, y: -hd, z: fh },
      { x: hw, y: -hd, z: fh },
      { x: hw, y: hd, z: fh },
      { x: -hw, y: hd, z: fh },
    ];
    const edges = [
      [0, 1], [1, 2], [2, 3], [3, 0], // bottom
      [4, 5], [5, 6], [6, 7], [7, 4], // top
      [0, 4], [1, 5], [2, 6], [3, 7], // posts
    ];
    // Phone rendered centered in 3D space (orientation only)
    const centerPose = { x: 0, y: 0, z: fh / 2 };

    // Cardinal floor labels
    ctx.save();
    ctx.font = `600 ${11 * dpr}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labels = [
      { pt: { x: hw + 28, y: 0, z: 0 }, txt: '+X oikea', col: '#94a3b8' },
      { pt: { x: -hw - 28, y: 0, z: 0 }, txt: '-X vasen', col: '#94a3b8' },
      { pt: { x: 0, y: hd + 24, z: 0 }, txt: '+Y edessä', col: '#94a3b8' },
      { pt: { x: 0, y: -hd - 24, z: 0 }, txt: '-Y takana', col: '#94a3b8' },
    ];
    for (const lb of labels) {
      const p = project(lb.pt, basis, w, h, fov);
      ctx.fillStyle = lb.col;
      ctx.fillText(lb.txt, p.x, p.y);
    }
    ctx.restore();

    const pCenter = project(centerPose, basis, w, h, fov);

    // Phone 3D geometry (mm)
    const phoneW = Math.min(110, span * 0.22);
    const phoneD = Math.min(180, span * 0.36);
    const phoneH = Math.min(16, span * 0.032);
    const hwP = phoneW / 2;
    const hdP = phoneD / 2;
    const hhP = phoneH / 2;

    const toWorld = (lx, ly, lz) => {
      const r = rotatePhoneLocal(lx, ly, lz, imuSmooth.pitch, imuSmooth.roll, imuSmooth.yaw);
      return { x: centerPose.x + r.x, y: centerPose.y + r.y, z: centerPose.z + r.z };
    };

    projectedPulleys = [];

    // Phone 3D box vertices (8 corners)
    const boxVerts = [
      toWorld(-hwP, -hdP, -hhP),
      toWorld(hwP, -hdP, -hhP),
      toWorld(hwP, hdP, -hhP),
      toWorld(-hwP, hdP, -hhP),
      toWorld(-hwP, -hdP, hhP),
      toWorld(hwP, -hdP, hhP),
      toWorld(hwP, hdP, hhP),
      toWorld(-hwP, hdP, hhP),
    ];
    const projVerts = boxVerts.map((v) => project(v, basis, w, h, fov));

    const faces = [
      { idx: [4, 5, 6, 7], col: 'rgba(56, 189, 248, 0.34)', stroke: '#7dd3fc' }, // top screen
      { idx: [0, 3, 2, 1], col: 'rgba(30, 41, 59, 0.85)', stroke: '#475569' },   // bottom
      { idx: [0, 1, 5, 4], col: 'rgba(51, 65, 85, 0.82)', stroke: '#64748b' },   // -Y back
      { idx: [2, 3, 7, 6], col: 'rgba(14, 165, 233, 0.38)', stroke: '#38bdf8' }, // +Y front
      { idx: [1, 2, 6, 5], col: 'rgba(71, 85, 105, 0.80)', stroke: '#64748b' },  // +X right
      { idx: [3, 0, 4, 7], col: 'rgba(71, 85, 105, 0.80)', stroke: '#64748b' },  // -X left
    ];
    faces
      .map((f) => ({
        ...f,
        depth: f.idx.reduce((acc, k) => acc + projVerts[k].depth, 0) / 4,
      }))
      .sort((a, b) => b.depth - a.depth)
      .forEach((f) => {
        ctx.save();
        ctx.fillStyle = f.col;
        ctx.strokeStyle = f.stroke;
        ctx.lineWidth = 1.4 * dpr;
        ctx.beginPath();
        f.idx.forEach((k, idx) => {
          const p = projVerts[k];
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      });

    // Forward (+Y) nose indicator & camera lens dot on top of phone
    const noseStart = toWorld(0, 0, hhP + 2);
    const noseTip = toWorld(0, hdP * 0.72, hhP + 2);
    const camDot = project(toWorld(0, hdP * 0.82, hhP + 2), basis, w, h, fov);
    drawLine3D(noseStart, noseTip, basis, w, h, fov, '#22c55e', 2.6 * dpr);
    ctx.save();
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(camDot.x, camDot.y, 3.8 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Update phone screen hit target
    const maxCornerDist = Math.max(
      28 * dpr,
      ...projVerts.map((v) => Math.hypot(v.x - pCenter.x, v.y - pCenter.y))
    );
    projectedPhone = { x: pCenter.x, y: pCenter.y, r: maxCornerDist + 10 * dpr };

    // Active drag-to-maneuver 3D vector arrow
    if (dragState && dragState.mode === 'move' && dragState.dirVec) {
      const mag = Math.hypot(dragState.dirVec.x, dragState.dirVec.y, dragState.dirVec.z);
      if (mag > 0.01) {
        const lenMm = 35 + dragState.frac * 85;
        const tip = {
          x: pose.x + (dragState.dirVec.x / mag) * lenMm,
          y: pose.y + (dragState.dirVec.y / mag) * lenMm,
          z: pose.z + (dragState.dirVec.z / mag) * lenMm,
        };
        drawLine3D(pose, tip, basis, w, h, fov, '#fbbf24', 3.4 * dpr);
        const pt = project(tip, basis, w, h, fov);
        ctx.save();
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 6 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fde68a';
        ctx.font = `700 ${11 * dpr}px system-ui, sans-serif`;
        ctx.fillText(`${Math.round(dragState.frac * 100)}%`, pt.x + 9 * dpr, pt.y - 6 * dpr);
        ctx.restore();
      }
    }

    requestAnimationFrame(render);
  }

  function pointerToCanvas(ev) {
    const rect = canvas.getBoundingClientRect();
    const dpr = canvas.width / Math.max(1, rect.width);
    const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
    const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
    return {
      x: (clientX - rect.left) * dpr,
      y: (clientY - rect.top) * dpr,
      dpr,
    };
  }

  function startMoveLoop() {
    stopMoveLoop();
    activeMoveTimer = setInterval(() => {
      if (dragState && dragState.mode === 'move' && dragState.dirVec && dragState.frac > 0.08) {
        callbacks.onMove?.(dragState.dirVec, dragState.frac);
      }
    }, 65);
  }

  function stopMoveLoop() {
    if (activeMoveTimer) {
      clearInterval(activeMoveTimer);
      activeMoveTimer = null;
    }
  }

  function snapToNearestRail(wx, wy, cfg) {
    const halfW = Math.max(40, (cfg.frame?.widthMm || 500) / 2);
    const halfD = Math.max(40, (cfg.frame?.depthMm || 500) / 2);
    const clamp = (v, lim) => Math.round(Math.max(-lim, Math.min(lim, v)));
    const cx = clamp(wx, halfW);
    const cy = clamp(wy, halfD);
    const candidates = [
      { rail: '+X', x: Math.round(halfW), y: cy, dist: Math.abs(wx - halfW) },
      { rail: '-X', x: Math.round(-halfW), y: cy, dist: Math.abs(wx + halfW) },
      { rail: '+Y', x: cx, y: Math.round(halfD), dist: Math.abs(wy - halfD) },
      { rail: '-Y', x: cx, y: Math.round(-halfD), dist: Math.abs(wy + halfD) },
    ];
    candidates.sort((a, b) => a.dist - b.dist);
    return { rail: candidates[0].rail, x: candidates[0].x, y: candidates[0].y };
  }

  function findHitPulley(pt) {
    let best = -1;
    let bestDist = Infinity;
    for (const p of projectedPulleys) {
      const d = Math.hypot(pt.x - p.x, pt.y - p.y);
      if (d <= p.r && d < bestDist) {
        bestDist = d;
        best = p.index;
      }
    }
    return best;
  }

  function onPointerDown(ev) {
    const pt = pointerToCanvas(ev);
    const hitPulley = findHitPulley(pt);
    if (hitPulley >= 0 && config?.pulleys?.[hitPulley]) {
      const orig = config.pulleys[hitPulley];
      dragState = {
        mode: 'pulley',
        index: hitPulley,
        startX: pt.x,
        startY: pt.y,
        dpr: pt.dpr,
        shift: Boolean(ev.shiftKey),
        origPulley: {
          rail: orig.rail,
          x: Number(orig.x) || 0,
          y: Number(orig.y) || 0,
          z: Number(orig.z ?? config.frame?.heightMm ?? 450),
        },
        curPulley: null,
      };
      canvas.style.cursor = 'grabbing';
      ev.preventDefault();
      return;
    }

    const distToPhone = Math.hypot(pt.x - projectedPhone.x, pt.y - projectedPhone.y);
    if (distToPhone <= projectedPhone.r) {
      dragState = {
        mode: 'move',
        startX: pt.x,
        startY: pt.y,
        curX: pt.x,
        curY: pt.y,
        dpr: pt.dpr,
        shift: Boolean(ev.shiftKey),
        dirVec: { x: 0, y: 0, z: 0 },
        frac: 0,
      };
      canvas.style.cursor = 'grabbing';
      startMoveLoop();
      ev.preventDefault();
    } else {
      dragState = {
        mode: 'orbit',
        startX: pt.x,
        startY: pt.y,
        startYaw: cam.yaw,
        startPitch: cam.pitch,
        dpr: pt.dpr,
      };
      canvas.style.cursor = 'move';
      ev.preventDefault();
    }
  }

  function onPointerMove(ev) {
    const pt = pointerToCanvas(ev);
    if (!dragState) {
      hoveredPulley = findHitPulley(pt);
      const overPhone = Math.hypot(pt.x - projectedPhone.x, pt.y - projectedPhone.y) <= projectedPhone.r;
      canvas.style.cursor = hoveredPulley >= 0 || overPhone ? 'grab' : 'default';
      return;
    }

    ev.preventDefault();
    if (dragState.mode === 'orbit') {
      const dx = (pt.x - dragState.startX) / dragState.dpr;
      const dy = (pt.y - dragState.startY) / dragState.dpr;
      cam.yaw = dragState.startYaw + dx * 0.0075;
      cam.pitch = Math.max(-0.2, Math.min(Math.PI / 2, dragState.startPitch + dy * 0.0075));
      return;
    }

    if (dragState.mode === 'pulley' && lastViewProj && config) {
      const fh = config.frame?.heightMm || 450;
      const orig = dragState.origPulley;
      let next = { ...orig };

      if (ev.shiftKey || dragState.shift) {
        const dy = (pt.y - dragState.startY) / dragState.dpr;
        next.z = Math.round(Math.max(40, Math.min(fh, orig.z - dy * 1.8)));
      } else {
        const { basis, w, h, fov } = lastViewProj;
        let wx = orig.x;
        let wy = orig.y;

        if (cam.ortho) {
          const s = fov / basis.dist;
          const ox = (pt.x - w / 2) / s;
          const oy = (h / 2 - pt.y) / s;
          const rox = basis.camPos.x + basis.right.x * ox + basis.up.x * oy;
          const roy = basis.camPos.y + basis.right.y * ox + basis.up.y * oy;
          const roz = basis.camPos.z + basis.right.z * ox + basis.up.z * oy;
          if (Math.abs(basis.forward.z) > 0.08) {
            const t = (orig.z - roz) / basis.forward.z;
            wx = rox + basis.forward.x * t;
            wy = roy + basis.forward.y * t;
          } else {
            const dx = (pt.x - dragState.startX) / dragState.dpr;
            wx = orig.x + basis.right.x * dx * 1.8;
            wy = orig.y + basis.right.y * dx * 1.8;
          }
        } else {
          const cxNorm = (pt.x - w / 2) / fov;
          const cyNorm = (h / 2 - pt.y) / fov;
          const rdx = basis.forward.x + basis.right.x * cxNorm + basis.up.x * cyNorm;
          const rdy = basis.forward.y + basis.right.y * cxNorm + basis.up.y * cyNorm;
          const rdz = basis.forward.z + basis.right.z * cxNorm + basis.up.z * cyNorm;
          const rLen = Math.hypot(rdx, rdy, rdz) || 1;
          const dz = rdz / rLen;

          if (Math.abs(dz) > 0.08) {
            const t = (orig.z - basis.camPos.z) / dz;
            if (t > 0) {
              wx = basis.camPos.x + (rdx / rLen) * t;
              wy = basis.camPos.y + (rdy / rLen) * t;
            }
          } else {
            const dx = (pt.x - dragState.startX) / dragState.dpr;
            wx = orig.x + basis.right.x * dx * 1.8;
            wy = orig.y + basis.right.y * dx * 1.8;
          }
        }

        const snapped = snapToNearestRail(wx, wy, config);
        next.rail = snapped.rail;
        next.x = snapped.x;
        next.y = snapped.y;
      }

      dragState.curPulley = next;
      callbacks.onPulleyChange?.(dragState.index, next, false);
      return;
    }

    if (dragState.mode === 'move' && lastViewProj) {
      dragState.curX = pt.x;
      dragState.curY = pt.y;
      const dx = (pt.x - dragState.startX) / dragState.dpr;
      const dy = (pt.y - dragState.startY) / dragState.dpr;
      const dist = Math.hypot(dx, dy);
      if (dist < 8) {
        dragState.dirVec = { x: 0, y: 0, z: 0 };
        dragState.frac = 0;
        return;
      }

      const frac = Math.min(1, (dist - 8) / 90);
      dragState.frac = frac;

      if (ev.shiftKey || dragState.shift) {
        dragState.dirVec = { x: 0, y: 0, z: dy < 0 ? 1 : -1 };
      } else {
        // Project screen drag onto world XY or 3D camera right/up vectors
        const b = lastViewProj.basis;
        const wx = b.right.x * dx - b.up.x * dy;
        const wy = b.right.y * dx - b.up.y * dy;
        const wz = b.right.z * dx - b.up.z * dy;
        const wMag = Math.hypot(wx, wy, wz) || 1;
        dragState.dirVec = {
          x: Number((wx / wMag).toFixed(3)),
          y: Number((wy / wMag).toFixed(3)),
          z: Number((wz / wMag).toFixed(3)),
        };
      }
      callbacks.onMove?.(dragState.dirVec, dragState.frac);
    }
  }

  function onPointerUp() {
    if (!dragState) return;
    const wasMove = dragState.mode === 'move';
    const wasPulley = dragState.mode === 'pulley';
    const pulleyIdx = dragState.index;
    const finalPulley = dragState.curPulley;
    dragState = null;
    stopMoveLoop();
    canvas.style.cursor = 'default';
    if (wasMove) callbacks.onStop?.();
    if (wasPulley && finalPulley) callbacks.onPulleyChange?.(pulleyIdx, finalPulley, true);
  }

  function onWheel(ev) {
    ev.preventDefault();
    cam.zoom = Math.max(0.55, Math.min(2.2, cam.zoom * (ev.deltaY > 0 ? 0.92 : 1.08)));
  }

  canvas.addEventListener('mousedown', onPointerDown);
  canvas.addEventListener('touchstart', onPointerDown, { passive: false });
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('touchmove', onPointerMove, { passive: false });
  window.addEventListener('mouseup', onPointerUp);
  window.addEventListener('touchend', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  requestAnimationFrame(render);

  return {
    setConfig,
    setPose,
    setImu,
    setMotors,
    setView,
    setOrtho,
    isOrtho,
    setSnapHooks,
  };
};
