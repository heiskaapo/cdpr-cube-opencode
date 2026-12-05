(() => {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  const mapCanvas = document.getElementById('mapCanvas');
  const mapCtx = mapCanvas.getContext('2d');
  const $ = id => document.getElementById(id);
  const ui = {
    overlay: $('startOverlay'), overlayKicker: $('overlayKicker'), overlayTitle: $('overlayTitle'), overlayText: $('overlayText'),
    briefObjectives: $('briefObjectives'), debriefStats: $('debriefStats'), start: $('startButton'), pause: $('pauseButton'), pauseIcon: $('pauseIcon'),
    threatCount: $('threatCount'), hostageCount: $('hostageCount'), missionStatus: $('missionStatus'),
    threatObjective: $('threatObjective'), hostageObjective: $('hostageObjective'),
    healthValue: $('healthValue'), healthFill: $('healthFill'), ammoValue: $('ammoValue'), reserveValue: $('reserveValue'),
    reloadTrack: $('reloadTrack'), reloadFill: $('reloadFill'), prompt: $('interactionPrompt'), toast: $('toast'),
    scenarioToast: $('scenarioToast'), scenarioText: $('scenarioText'), crosshair: $('crosshair'), hitMarker: $('hitMarker'), damageFlash: $('damageFlash'),
    resultTime: $('resultTime'), resultThreats: $('resultThreats'), resultCivilians: $('resultCivilians'), resultGrade: $('resultGrade'), resultBest: $('resultBest')
  };

  const MAP_W = 20;
  const MAP_H = 14;
  const FOV = Math.PI / 3;
  const EYE_HEIGHT = 0.72;
  const WALL_HEIGHT = 2.5;
  const MAG_SIZE = 12;
  const START_RESERVE = 60;
  const MAX_VIEW_DISTANCE = 22;
  const world = Array.from({ length: MAP_H }, (_, y) => Array.from({ length: MAP_W }, (_, x) =>
    x === 0 || y === 0 || x === MAP_W - 1 || y === MAP_H - 1 ? 1 : 0
  ));

  // A short divider separates the dining room from the kitchen; the center opening is the passage.
  for (let y = 1; y < MAP_H - 1; y++) {
    if (y !== 6 && y !== 7) world[y][12] = 2;
  }

  const props = [
    { type: 'table', x: 4.5, y: 3.2, width: 1.05, height: 0.78, blocking: true, radius: 0.49, tone: 0 },
    { type: 'table', x: 7.0, y: 5.2, width: 1.02, height: 0.76, blocking: true, radius: 0.48, tone: 1 },
    { type: 'table', x: 9.3, y: 4.7, width: 1.02, height: 0.76, blocking: true, radius: 0.48, tone: 2 },
    { type: 'table', x: 4.6, y: 10.2, width: 1.08, height: 0.78, blocking: true, radius: 0.5, tone: 1 },
    { type: 'table', x: 7.2, y: 8.9, width: 1.04, height: 0.76, blocking: true, radius: 0.49, tone: 0 },
    { type: 'table', x: 9.1, y: 11.0, width: 1.05, height: 0.78, blocking: true, radius: 0.49, tone: 2 },
    { type: 'chair', x: 3.8, y: 3.5, width: 0.5, height: 0.83, blocking: true, radius: 0.25, tone: 0 },
    { type: 'chair', x: 5.2, y: 10.0, width: 0.48, height: 0.83, blocking: true, radius: 0.24, tone: 1 },
    { type: 'chair', x: 8.0, y: 8.5, width: 0.48, height: 0.83, blocking: true, radius: 0.24, tone: 0 },
    { type: 'counter', x: 14.8, y: 5.0, width: 1.7, height: 0.92, blocking: true, radius: 0.83, tone: 0 },
    { type: 'counter', x: 17.2, y: 5.0, width: 1.6, height: 0.92, blocking: true, radius: 0.78, tone: 1 },
    { type: 'plant', x: 2.1, y: 2.0, width: 0.7, height: 1.2, blocking: true, radius: 0.32, tone: 0 },
    { type: 'plant', x: 18.0, y: 11.5, width: 0.75, height: 1.25, blocking: true, radius: 0.34, tone: 1 },
    { type: 'lamp', x: 5.8, y: 6.3, width: 0.55, height: 0.24, blocking: false, elevation: 2.15 },
    { type: 'lamp', x: 9.4, y: 8.0, width: 0.55, height: 0.24, blocking: false, elevation: 2.15 },
    { type: 'lamp', x: 16.5, y: 7.5, width: 0.55, height: 0.24, blocking: false, elevation: 2.15 }
  ];

  const startingHostages = [
    { x: 7.9, y: 2.8, name: 'MARA', rescued: false, width: 0.48, height: 1.62, kind: 0 },
    { x: 8.45, y: 12.0, name: 'ELI', rescued: false, width: 0.48, height: 1.62, kind: 1 },
    { x: 16.7, y: 2.8, name: 'JULES', rescued: false, width: 0.48, height: 1.62, kind: 2 }
  ];

  const startingThreats = [
    { x: 10.7, y: 2.9, name: 'THREAT 01', width: 0.55, height: 1.75, cooldown: 2.6, alert: 0 },
    { x: 10.7, y: 11.0, name: 'THREAT 02', width: 0.55, height: 1.75, cooldown: 3.3, alert: 0 },
    { x: 17.6, y: 9.6, name: 'THREAT 03', width: 0.55, height: 1.75, cooldown: 3.8, alert: 0 }
  ];

  const input = { forward: false, back: false, left: false, right: false, turnLeft: false, turnRight: false, sprint: false, fire: false };
  let hostages = [];
  let threats = [];
  let player = { x: 2.3, y: 7.0, angle: 0, pitch: 0, health: 100, ammo: MAG_SIZE, reserve: START_RESERVE, reloadTime: 0, fireCooldown: 0, recoil: 0, walkPhase: 0, damageTimer: 0 };
  let running = false;
  let hasStarted = false;
  let overlayMode = 'briefing';
  let timeElapsed = 0;
  let shotsFired = 0;
  let savedBest = null;
  let messageTime = 0;
  let emptyMessageShown = false;
  let hitTimer = 0;
  let muzzleTimer = 0;
  let viewWidth = 0;
  let viewHeight = 0;
  let focalLength = 0;
  let horizon = 0;
  let pixelRatio = 1;
  let depthBuffer = new Float32Array(1);
  let lastFrame = 0;
  let pointerDragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lookPointerId = null;
  let lastLookX = 0;
  let lastLookY = 0;

  try {
    const best = Number(localStorage.getItem('last-order-best-v1'));
    if (best > 0 && Number.isFinite(best)) savedBest = best;
  } catch (_) { /* Storage is optional. */ }

  function cloneScenario() {
    hostages = startingHostages.map(person => ({ ...person }));
    threats = startingThreats.map(threat => ({ ...threat, surrendered: false, engageTime: 0 }));
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.round(rect.width * pixelRatio));
    canvas.height = Math.max(1, Math.round(rect.height * pixelRatio));
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    viewWidth = rect.width;
    viewHeight = rect.height;
    focalLength = viewWidth / (2 * Math.tan(FOV / 2));
    depthBuffer = new Float32Array(Math.ceil(viewWidth));
  }
  window.addEventListener('resize', resize);
  resize();
  cloneScenario();

  function normalizeAngle(angle) {
    while (angle > Math.PI) angle -= Math.PI * 2;
    while (angle < -Math.PI) angle += Math.PI * 2;
    return angle;
  }

  function wallAt(x, y) {
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return 1;
    return world[y][x];
  }

  function castRay(angle) {
    const rayX = Math.cos(angle);
    const rayY = Math.sin(angle);
    let mapX = Math.floor(player.x);
    let mapY = Math.floor(player.y);
    const deltaX = Math.abs(1 / (Math.abs(rayX) < 1e-9 ? 1e-9 : rayX));
    const deltaY = Math.abs(1 / (Math.abs(rayY) < 1e-9 ? 1e-9 : rayY));
    const stepX = rayX < 0 ? -1 : 1;
    const stepY = rayY < 0 ? -1 : 1;
    let sideX = (rayX < 0 ? player.x - mapX : mapX + 1 - player.x) * deltaX;
    let sideY = (rayY < 0 ? player.y - mapY : mapY + 1 - player.y) * deltaY;
    let side = 0;
    let tile = 1;
    let distance = MAX_VIEW_DISTANCE;

    for (let step = 0; step < 64; step++) {
      if (sideX < sideY) {
        sideX += deltaX;
        mapX += stepX;
        side = 0;
        distance = sideX - deltaX;
      } else {
        sideY += deltaY;
        mapY += stepY;
        side = 1;
        distance = sideY - deltaY;
      }
      tile = wallAt(mapX, mapY);
      if (tile > 0 || distance >= MAX_VIEW_DISTANCE) break;
    }

    let wallX = side === 0 ? player.y + distance * rayY : player.x + distance * rayX;
    wallX -= Math.floor(wallX);
    if ((side === 0 && rayX > 0) || (side === 1 && rayY < 0)) wallX = 1 - wallX;
    return { distance: Math.max(0.05, distance), side, tile, wallX };
  }

  function blockedAt(x, y, radius = 0.19) {
    const minX = Math.floor(x - radius);
    const maxX = Math.floor(x + radius);
    const minY = Math.floor(y - radius);
    const maxY = Math.floor(y + radius);
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        if (!wallAt(cx, cy)) continue;
        const nearestX = Math.max(cx, Math.min(x, cx + 1));
        const nearestY = Math.max(cy, Math.min(y, cy + 1));
        if ((x - nearestX) ** 2 + (y - nearestY) ** 2 < radius ** 2) return true;
      }
    }
    for (const prop of props) {
      if (!prop.blocking) continue;
      const r = radius + prop.radius;
      if ((x - prop.x) ** 2 + (y - prop.y) ** 2 < r * r) return true;
    }
    return false;
  }

  function clearLineTo(target) {
    const dx = target.x - player.x;
    const dy = target.y - player.y;
    const distance = Math.hypot(dx, dy);
    const steps = Math.ceil(distance / 0.045);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = player.x + dx * t;
      const y = player.y + dy * t;
      if (wallAt(Math.floor(x), Math.floor(y))) return false;
      for (const prop of props) {
        if (!prop.blocking) continue;
        const d2 = (x - prop.x) ** 2 + (y - prop.y) ** 2;
        if (d2 < prop.radius ** 2 * 0.8) return false;
      }
    }
    return true;
  }

  function movePlayer(dx, dy) {
    const r = 0.2;
    if (!blockedAt(player.x + dx, player.y, r)) player.x += dx;
    if (!blockedAt(player.x, player.y + dy, r)) player.y += dy;
  }

  function resetMission() {
    player = { x: 2.3, y: 7.0, angle: 0, pitch: 0, health: 100, ammo: MAG_SIZE, reserve: START_RESERVE, reloadTime: 0, fireCooldown: 0, recoil: 0, walkPhase: 0, damageTimer: 0 };
    cloneScenario();
    timeElapsed = 0;
    shotsFired = 0;
    hitTimer = 0;
    muzzleTimer = 0;
    emptyMessageShown = false;
    clearInput();
    notify('SCENARIO READY', 'success');
    updateUI();
  }

  function clearInput() {
    for (const key of Object.keys(input)) input[key] = false;
    document.querySelectorAll('[data-control]').forEach(button => button.classList.remove('active'));
  }

  function setOverlay(mode) {
    overlayMode = mode;
    ui.overlay.classList.remove('hidden');
    ui.briefObjectives.hidden = mode !== 'briefing';
    ui.debriefStats.hidden = mode !== 'complete' && mode !== 'failed';
    if (mode === 'briefing') {
      ui.overlayKicker.textContent = 'SIMULATED POLICE SWAT SCENARIO';
      ui.overlayTitle.innerHTML = 'Last <em>Order.</em>';
      ui.overlayText.textContent = 'A quiet evening at the Riverside Grill has turned into a hostage emergency. Secure the room, keep civilians safe, and guide everyone to the exit.';
      ui.start.innerHTML = '<span>BEGIN OPERATION</span><b>↗</b>';
    } else if (mode === 'paused') {
      ui.overlayKicker.textContent = 'SCENARIO ON HOLD';
      ui.overlayTitle.innerHTML = 'Take a <em>breath.</em>';
      ui.overlayText.textContent = 'Your progress is saved for this session. Resume when you are ready.';
      ui.start.innerHTML = '<span>RESUME SCENARIO</span><b>↗</b>';
    } else if (mode === 'complete' || mode === 'failed') {
      ui.overlayKicker.textContent = mode === 'complete' ? 'SCENARIO COMPLETE' : 'SCENARIO INTERRUPTED';
      ui.overlayTitle.innerHTML = mode === 'complete' ? 'Everyone gets <em>home.</em>' : 'Mission <em>interrupted.</em>';
      ui.overlayText.textContent = mode === 'complete'
        ? 'The scene is secure and every civilian has reached safety. This was a simulation focused on calm decisions and civilian protection.'
        : 'The scenario has ended before the evacuation was complete. Reset and try again when you are ready.';
      ui.start.innerHTML = '<span>REPLAY SCENARIO</span><b>↗</b>';
      updateResults();
    }
  }

  function startOrResume() {
    if (overlayMode === 'briefing' || overlayMode === 'complete' || overlayMode === 'failed') resetMission();
    hasStarted = true;
    running = true;
    ui.overlay.classList.add('hidden');
    ui.pauseIcon.textContent = 'Ⅱ';
    ui.pause.setAttribute('aria-label', 'Pause scenario');
    if (!window.matchMedia('(pointer: coarse)').matches && canvas.requestPointerLock) {
      try {
        const request = canvas.requestPointerLock();
        if (request && typeof request.catch === 'function') request.catch(() => { /* Drag-to-aim remains available. */ });
      } catch (_) { /* Drag-to-aim remains available. */ }
    }
  }

  function pauseMission() {
    if (!running) return;
    running = false;
    clearInput();
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    ui.pauseIcon.textContent = '▶';
    ui.pause.setAttribute('aria-label', 'Resume scenario');
    setOverlay('paused');
  }

  function finishMission(success) {
    if (!running) return;
    running = false;
    clearInput();
    if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
    ui.pauseIcon.textContent = '▶';
    ui.pause.setAttribute('aria-label', 'Replay scenario');
    if (success && (savedBest === null || timeElapsed < savedBest)) {
      savedBest = timeElapsed;
      try { localStorage.setItem('last-order-best-v1', String(savedBest)); } catch (_) { /* Storage is optional. */ }
    }
    setOverlay(success ? 'complete' : 'failed');
  }

  function notify(text, kind = 'normal') {
    ui.toast.textContent = text;
    ui.toast.className = `toast active${kind === 'warning' ? ' warning' : kind === 'success' ? ' success' : ''}`;
    messageTime = 2.1;
  }

  function beginReload() {
    if (!running || player.reloadTime > 0 || player.ammo >= MAG_SIZE || player.reserve <= 0) return;
    player.reloadTime = 1.15;
    ui.reloadTrack.classList.add('active');
  }

  function targetIsAimedAt(target) {
    const dx = target.x - player.x;
    const dy = target.y - player.y;
    const distance = Math.hypot(dx, dy);
    const bearing = normalizeAngle(Math.atan2(dy, dx) - player.angle);
    const width = target.width || 0.5;
    const horizontalTolerance = Math.atan2(width * 0.56, distance) + 0.012;
    const bodyCenter = target.surrendered ? 1.22 : target.height * 0.66;
    const verticalError = Math.atan2(bodyCenter - EYE_HEIGHT, distance) + player.pitch;
    const verticalTolerance = Math.atan2(target.type === 'hostage' ? 0.43 : 0.48, distance) + 0.018;
    return Math.abs(bearing) <= horizontalTolerance && Math.abs(verticalError) <= verticalTolerance;
  }

  function fire() {
    if (!running || player.fireCooldown > 0 || player.reloadTime > 0) return;
    player.fireCooldown = 0.22;
    player.recoil = 1;
    muzzleTimer = 0.075;
    if (player.ammo <= 0) {
      if (!emptyMessageShown) notify('MAGAZINE EMPTY · PRESS R TO RELOAD', 'warning');
      emptyMessageShown = true;
      return;
    }

    const candidates = [...hostages.filter(person => !person.rescued).map(person => ({ ...person, type: 'hostage', source: person })),
      ...threats.filter(threat => !threat.surrendered).map(threat => ({ ...threat, type: 'threat', source: threat }))]
      .map(target => ({ ...target, distance: Math.hypot(target.x - player.x, target.y - player.y) }))
      .filter(target => target.distance <= MAX_VIEW_DISTANCE && targetIsAimedAt(target) && clearLineTo(target))
      .sort((a, b) => a.distance - b.distance);

    if (candidates[0] && candidates[0].type === 'hostage') {
      player.fireCooldown = 0.32;
      ui.crosshair.classList.add('caution');
      notify('CIVILIAN IN YOUR SIGHTS · HOLD FIRE', 'warning');
      return;
    }

    player.ammo--;
    shotsFired++;
    if (candidates[0] && candidates[0].type === 'threat') {
      const threat = candidates[0].source;
      threat.surrendered = true;
      threat.engageTime = 0;
      hitTimer = 0.22;
      ui.hitMarker.classList.add('active');
      ui.crosshair.classList.add('hit');
      notify('THREAT SECURED · AREA CHECK', 'success');
    }
  }

  function interact() {
    if (!running) return;
    const person = hostages
      .filter(candidate => !candidate.rescued)
      .map(candidate => ({ candidate, distance: Math.hypot(candidate.x - player.x, candidate.y - player.y) }))
      .filter(item => item.distance < 1.35 && clearLineTo(item.candidate))
      .sort((a, b) => a.distance - b.distance)[0];
    if (!person) return;
    person.candidate.rescued = true;
    notify(`${person.candidate.name} IS SAFE · KEEP MOVING`, 'success');
    updateUI();
  }

  function updateThreats(dt) {
    for (const threat of threats) {
      if (threat.surrendered) continue;
      threat.cooldown -= dt;
      const distance = Math.hypot(threat.x - player.x, threat.y - player.y);
      if (distance < 8.5 && clearLineTo(threat)) {
        threat.engageTime += dt;
        threat.alert = Math.min(1, threat.alert + dt * 0.8);
        if (threat.engageTime > 1.15 && threat.cooldown <= 0) {
          threat.cooldown = 2.5;
          threat.engageTime = 0;
          player.health = Math.max(0, player.health - 13);
          player.damageTimer = 0.34;
          ui.damageFlash.classList.add('active');
          notify('YOU ARE UNDER FIRE · FIND COVER', 'warning');
        }
      } else {
        threat.engageTime = Math.max(0, threat.engageTime - dt * 1.4);
        threat.alert = Math.max(0, threat.alert - dt * 0.6);
      }
    }
  }

  function update(dt) {
    timeElapsed += dt;
    player.fireCooldown = Math.max(0, player.fireCooldown - dt);
    player.recoil = Math.max(0, player.recoil - dt * 6.5);
    player.damageTimer = Math.max(0, player.damageTimer - dt);
    muzzleTimer = Math.max(0, muzzleTimer - dt);
    hitTimer = Math.max(0, hitTimer - dt);
    messageTime = Math.max(0, messageTime - dt);
    if (messageTime <= 0) ui.toast.classList.remove('active');
    if (player.damageTimer <= 0) ui.damageFlash.classList.remove('active');
    if (hitTimer <= 0) {
      ui.hitMarker.classList.remove('active');
      ui.crosshair.classList.remove('hit');
    }

    if (player.reloadTime > 0) {
      player.reloadTime = Math.max(0, player.reloadTime - dt);
      const progress = 1 - player.reloadTime / 1.15;
      ui.reloadFill.style.width = `${Math.round(progress * 100)}%`;
      if (player.reloadTime === 0) {
        const loaded = Math.min(MAG_SIZE - player.ammo, player.reserve);
        player.ammo += loaded;
        player.reserve -= loaded;
        emptyMessageShown = false;
        ui.reloadTrack.classList.remove('active');
        ui.reloadFill.style.width = '0%';
        notify('RELOAD COMPLETE', 'success');
      }
    } else if (input.fire) {
      fire();
    }

    if (input.turnLeft) player.angle -= 1.8 * dt;
    if (input.turnRight) player.angle += 1.8 * dt;

    let forward = Number(input.forward) - Number(input.back);
    let strafe = Number(input.right) - Number(input.left);
    const magnitude = Math.hypot(forward, strafe);
    if (magnitude > 1) { forward /= magnitude; strafe /= magnitude; }
    if (magnitude > 0) {
      const speed = input.sprint ? 3.45 : 2.35;
      const dx = (Math.cos(player.angle) * forward - Math.sin(player.angle) * strafe) * speed * dt;
      const dy = (Math.sin(player.angle) * forward + Math.cos(player.angle) * strafe) * speed * dt;
      movePlayer(dx, dy);
      player.walkPhase += dt * speed * 5;
    }

    updateThreats(dt);
    if (player.health <= 0) {
      finishMission(false);
      return;
    }
    const remaining = threats.filter(threat => !threat.surrendered).length;
    const safeCount = hostages.filter(person => person.rescued).length;
    if (remaining === 0 && safeCount === hostages.length) finishMission(true);
  }

  function drawBackground() {
    const gradient = ctx.createLinearGradient(0, 0, 0, viewHeight);
    gradient.addColorStop(0, '#131a1d');
    gradient.addColorStop(0.42, '#282623');
    gradient.addColorStop(0.58, '#544137');
    gradient.addColorStop(1, '#211b19');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, viewWidth, viewHeight);
    ctx.fillStyle = 'rgba(202, 154, 105, .045)';
    for (let y = 32; y < Math.max(30, horizon); y += 96) {
      ctx.fillRect(0, y, viewWidth, 2);
    }
  }

  function floorColor(worldX, worldY, distance) {
    const tileX = Math.floor(worldX * 1.25);
    const tileY = Math.floor(worldY * 1.25);
    const localX = worldX * 1.25 - tileX;
    const localY = worldY * 1.25 - tileY;
    const grout = Math.min(localX, 1 - localX, localY, 1 - localY) < 0.035;
    const shade = Math.max(0.28, 0.93 - distance * 0.035);
    const variation = ((tileX + tileY) & 1) ? 1 : 0.87;
    if (grout) return `rgb(${Math.round(53 * shade)},${Math.round(49 * shade)},${Math.round(43 * shade)})`;
    const base = variation * shade;
    return `rgb(${Math.round(115 * base)},${Math.round(96 * base)},${Math.round(76 * base)})`;
  }

  function drawFloor() {
    const startY = Math.max(0, Math.floor(horizon + 3));
    const rowStep = 7;
    const columnStep = 10;
    for (let y = startY; y < viewHeight; y += rowStep) {
      const rowDistance = EYE_HEIGHT * focalLength / Math.max(1, y - horizon);
      if (rowDistance > MAX_VIEW_DISTANCE) continue;
      for (let x = 0; x < viewWidth; x += columnStep) {
        const offset = Math.atan((x + columnStep * 0.5 - viewWidth / 2) / focalLength);
        const distance = rowDistance / Math.max(0.1, Math.cos(offset));
        const ray = player.angle + offset;
        const worldX = player.x + Math.cos(ray) * distance;
        const worldY = player.y + Math.sin(ray) * distance;
        ctx.fillStyle = floorColor(worldX, worldY, rowDistance);
        ctx.fillRect(x, y, columnStep + 1, rowStep + 1);
      }
    }
  }

  function wallBase(tile, side, distance) {
    const base = tile === 2 ? [78, 91, 84] : [112, 74, 52];
    const sideShade = side ? 0.78 : 1;
    const distanceShade = Math.max(0.28, 1 - distance / 24);
    return base.map(channel => Math.round(channel * sideShade * distanceShade));
  }

  function drawWalls() {
    const strip = 2;
    for (let x = 0; x < viewWidth; x += strip) {
      const offset = Math.atan((x + strip * 0.5 - viewWidth / 2) / focalLength);
      const angle = player.angle + offset;
      const hit = castRay(angle);
      const distance = Math.max(0.05, hit.distance * Math.cos(offset));
      depthBuffer[x] = distance;
      if (x + 1 < depthBuffer.length) depthBuffer[x + 1] = distance;
      const height = WALL_HEIGHT * focalLength / distance;
      const top = horizon - (WALL_HEIGHT - EYE_HEIGHT) * focalLength / distance;
      const bottom = horizon + EYE_HEIGHT * focalLength / distance;
      const [red, green, blue] = wallBase(hit.tile, hit.side, distance);
      ctx.fillStyle = `rgb(${red},${green},${blue})`;
      ctx.fillRect(x, top, strip + 1, bottom - top);

      // Warm brick courses in the dining room; cooler tile seams in the kitchen passage.
      const rows = hit.tile === 2 ? 10 : 8;
      for (let row = 1; row < rows; row++) {
        const seamY = top + height * row / rows;
        if (seamY > 0 && seamY < viewHeight) {
          ctx.fillStyle = hit.tile === 2 ? 'rgba(196, 202, 179, .14)' : 'rgba(45, 34, 28, .28)';
          ctx.fillRect(x, seamY, strip + 1, Math.max(1, distance > 10 ? 1 : 1.4));
        }
      }
      const mortar = Math.floor(hit.wallX * (hit.tile === 2 ? 3.5 : 2.5));
      if (hit.wallX * (hit.tile === 2 ? 3.5 : 2.5) - mortar < 0.055) {
        ctx.fillStyle = hit.tile === 2 ? 'rgba(26, 36, 34, .24)' : 'rgba(42, 29, 23, .35)';
        ctx.fillRect(x, top, strip + 1, bottom - top);
      }
      ctx.fillStyle = hit.tile === 2 ? 'rgba(222, 218, 190, .13)' : 'rgba(231, 188, 129, .1)';
      ctx.fillRect(x, top, strip, Math.max(1, height * 0.018));
    }
  }

  function drawTable(x, top, width, height, tone) {
    const colors = ['#684932', '#78533a', '#594331'];
    const color = colors[tone % colors.length];
    const face = Math.max(3, height * 0.23);
    ctx.fillStyle = 'rgba(10, 12, 12, .32)';
    ctx.beginPath(); ctx.ellipse(x + width * 0.06, top + height * 0.99, width * 0.58, face * 0.52, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#382a22';
    ctx.fillRect(x - width * 0.36, top + height * 0.48, Math.max(2, width * 0.08), height * 0.47);
    ctx.fillRect(x + width * 0.27, top + height * 0.48, Math.max(2, width * 0.08), height * 0.47);
    ctx.fillStyle = color;
    ctx.fillRect(x - width * 0.52, top + height * 0.23, width * 1.04, height * 0.22);
    ctx.beginPath(); ctx.ellipse(x, top + height * 0.24, width * 0.53, face * 0.56, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(235, 192, 139, .23)'; ctx.lineWidth = Math.max(1, width * 0.018);
    ctx.beginPath(); ctx.ellipse(x - width * 0.02, top + height * 0.22, width * 0.36, face * 0.28, 0, Math.PI * 1.1, Math.PI * 1.87); ctx.stroke();
  }

  function drawChair(x, top, width, height, tone) {
    const colors = ['#53645a', '#846046'];
    ctx.fillStyle = 'rgba(8, 11, 10, .3)';
    ctx.beginPath(); ctx.ellipse(x, top + height, width * 0.48, Math.max(2, height * 0.08), 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#332c27';
    ctx.fillRect(x - width * 0.28, top + height * 0.43, width * 0.1, height * 0.55);
    ctx.fillRect(x + width * 0.18, top + height * 0.43, width * 0.1, height * 0.55);
    ctx.fillStyle = colors[tone % 2];
    ctx.beginPath(); ctx.roundRect(x - width * 0.48, top + height * 0.08, width * 0.96, height * 0.46, width * 0.12); ctx.fill();
    ctx.fillStyle = '#40362e';
    ctx.fillRect(x - width * 0.43, top + height * 0.51, width * 0.86, height * 0.12);
  }

  function drawCounter(x, top, width, height, tone) {
    const colors = ['#625144', '#725c47'];
    ctx.fillStyle = 'rgba(8, 10, 10, .35)';
    ctx.fillRect(x - width * 0.51, top + height * 0.88, width * 1.02, height * 0.1);
    ctx.fillStyle = colors[tone % 2];
    ctx.fillRect(x - width * 0.5, top + height * 0.18, width, height * 0.7);
    ctx.fillStyle = '#a88861';
    ctx.fillRect(x - width * 0.54, top + height * 0.11, width * 1.08, height * 0.12);
    ctx.fillStyle = 'rgba(238, 204, 151, .22)';
    ctx.fillRect(x - width * 0.47, top + height * 0.22, Math.max(2, width * 0.035), height * 0.57);
  }

  function drawPlant(x, top, width, height, tone) {
    const green = tone ? '#526b50' : '#5c7354';
    ctx.fillStyle = 'rgba(8, 10, 10, .32)';
    ctx.beginPath(); ctx.ellipse(x, top + height * 0.96, width * 0.55, height * 0.08, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#80634c';
    ctx.beginPath(); ctx.moveTo(x - width * 0.32, top + height * 0.65); ctx.lineTo(x + width * 0.32, top + height * 0.65); ctx.lineTo(x + width * 0.23, top + height * 0.96); ctx.lineTo(x - width * 0.23, top + height * 0.96); ctx.closePath(); ctx.fill();
    ctx.fillStyle = green;
    for (let i = 0; i < 5; i++) {
      const dx = (i - 2) * width * 0.15;
      ctx.beginPath(); ctx.ellipse(x + dx, top + height * (0.37 + Math.abs(i - 2) * 0.055), width * 0.2, height * 0.27, (i - 2) * 0.2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = 'rgba(183, 203, 139, .35)';
    ctx.beginPath(); ctx.ellipse(x - width * 0.13, top + height * 0.34, width * 0.07, height * 0.12, -.35, 0, Math.PI * 2); ctx.fill();
  }

  function drawLamp(x, top, width, height) {
    ctx.fillStyle = 'rgba(235, 181, 112, .12)';
    ctx.beginPath(); ctx.ellipse(x, top + height * 1.35, width * 2.8, height * 1.05, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#403b34';
    ctx.fillRect(x - width * 0.035, top - height * 0.55, width * 0.07, height * 0.8);
    ctx.fillStyle = '#d7ad73';
    ctx.beginPath(); ctx.moveTo(x - width * 0.53, top); ctx.lineTo(x + width * 0.53, top); ctx.lineTo(x + width * 0.32, top + height * 0.58); ctx.lineTo(x - width * 0.32, top + height * 0.58); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f0d3a0';
    ctx.beginPath(); ctx.ellipse(x, top + height * 0.59, width * 0.25, height * 0.1, 0, 0, Math.PI * 2); ctx.fill();
  }

  function drawPerson(target, x, top, width, height) {
    const isHostage = target.type === 'hostage';
    const surrendered = target.surrendered;
    const skin = '#c79c79';
    const shirt = isHostage ? ['#75918a', '#b07d58', '#687e73'][target.kind % 3] : surrendered ? '#5d776d' : '#303b3d';
    const pants = isHostage ? '#424c49' : '#252e30';
    const headR = width * 0.22;
    const headY = top + height * 0.12;
    const shoulderY = top + height * 0.31;
    const waistY = top + height * 0.68;

    ctx.fillStyle = 'rgba(8, 10, 10, .31)';
    ctx.beginPath(); ctx.ellipse(x + width * 0.06, top + height * 0.99, width * 0.5, Math.max(2, height * 0.075), 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = pants;
    ctx.beginPath(); ctx.moveTo(x - width * 0.27, waistY); ctx.lineTo(x + width * 0.27, waistY); ctx.lineTo(x + width * 0.23, top + height * 0.94); ctx.lineTo(x + width * 0.04, top + height * 0.94); ctx.lineTo(x, top + height * 0.68); ctx.lineTo(x - width * 0.04, top + height * 0.94); ctx.lineTo(x - width * 0.24, top + height * 0.94); ctx.closePath(); ctx.fill();
    ctx.fillStyle = shirt;
    ctx.beginPath(); ctx.moveTo(x - width * 0.27, shoulderY); ctx.lineTo(x - width * 0.2, top + height * 0.27); ctx.lineTo(x + width * 0.2, top + height * 0.27); ctx.lineTo(x + width * 0.29, shoulderY); ctx.lineTo(x + width * 0.21, waistY); ctx.lineTo(x - width * 0.21, waistY); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(220, 225, 211, .14)';
    ctx.fillRect(x - width * 0.04, top + height * 0.3, Math.max(1, width * 0.08), height * 0.32);

    ctx.strokeStyle = shirt;
    ctx.lineWidth = Math.max(2, width * 0.17);
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (isHostage || surrendered) {
      ctx.moveTo(x - width * 0.21, shoulderY + height * 0.04); ctx.lineTo(x - width * 0.33, top + height * 0.16); ctx.lineTo(x - width * 0.29, top + height * 0.035);
      ctx.moveTo(x + width * 0.21, shoulderY + height * 0.04); ctx.lineTo(x + width * 0.33, top + height * 0.16); ctx.lineTo(x + width * 0.29, top + height * 0.035);
    } else {
      ctx.moveTo(x - width * 0.2, shoulderY + height * 0.04); ctx.lineTo(x - width * 0.29, top + height * 0.51);
      ctx.moveTo(x + width * 0.2, shoulderY + height * 0.04); ctx.lineTo(x + width * 0.29, top + height * 0.47);
    }
    ctx.stroke();
    if (isHostage || surrendered) {
      ctx.fillStyle = skin;
      ctx.beginPath(); ctx.arc(x - width * 0.29, top + height * 0.03, Math.max(2, width * 0.09), 0, Math.PI * 2); ctx.arc(x + width * 0.29, top + height * 0.03, Math.max(2, width * 0.09), 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = skin;
    ctx.beginPath(); ctx.arc(x, headY, headR, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = isHostage ? '#514236' : '#252b2b';
    ctx.beginPath(); ctx.arc(x, headY - headR * 0.13, headR * 1.03, Math.PI, Math.PI * 2); ctx.fill();
    if (!isHostage && !surrendered) {
      ctx.fillStyle = '#273033';
      ctx.fillRect(x - width * 0.12, top + height * 0.43, width * 0.52, Math.max(2, height * 0.045));
      ctx.fillStyle = '#d09b75';
      ctx.beginPath(); ctx.arc(x + width * 0.34, top + height * 0.45, Math.max(1.5, width * 0.05), 0, Math.PI * 2); ctx.fill();
    }

    if (target.distance < 10) {
      const markerY = top - Math.max(5, height * 0.09);
      ctx.fillStyle = isHostage ? '#b8dfd2' : surrendered ? '#b8d8b9' : '#e38b74';
      ctx.beginPath();
      if (isHostage) {
        ctx.moveTo(x, markerY - 4); ctx.lineTo(x + 4, markerY); ctx.lineTo(x, markerY + 4); ctx.lineTo(x - 4, markerY); ctx.closePath();
      } else {
        ctx.arc(x, markerY, 3, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

  function drawEntity(entity, x, baseY, width, height) {
    const top = baseY - height;
    if (entity.type === 'table') drawTable(x, top, width, height, entity.tone);
    else if (entity.type === 'chair') drawChair(x, top, width, height, entity.tone);
    else if (entity.type === 'counter') drawCounter(x, top, width, height, entity.tone);
    else if (entity.type === 'plant') drawPlant(x, top, width, height, entity.tone);
    else if (entity.type === 'lamp') drawLamp(x, top, width, height);
    else drawPerson(entity, x, top, width, height);
  }

  function drawEntities() {
    const visible = [];
    for (const prop of props) visible.push({ ...prop, type: prop.type });
    for (const person of hostages) if (!person.rescued) visible.push({ ...person, type: 'hostage' });
    for (const threat of threats) visible.push({ ...threat, type: 'threat' });

    const sprites = [];
    for (const entity of visible) {
      const dx = entity.x - player.x;
      const dy = entity.y - player.y;
      const distance = Math.hypot(dx, dy);
      if (distance > MAX_VIEW_DISTANCE) continue;
      const angle = normalizeAngle(Math.atan2(dy, dx) - player.angle);
      if (Math.abs(angle) > FOV * 0.68 + 0.12) continue;
      const depth = distance * Math.cos(angle);
      if (depth <= 0.05) continue;
      const sx = viewWidth / 2 + Math.tan(angle) * focalLength;
      const scale = focalLength / depth;
      const height = entity.height * scale;
      const width = entity.width * scale;
      const baseY = horizon + (EYE_HEIGHT - (entity.elevation || 0)) * scale;
      sprites.push({ entity: { ...entity, distance }, sx, width, height, baseY, depth });
    }

    sprites.sort((a, b) => b.depth - a.depth);
    for (const sprite of sprites) {
      const left = Math.max(0, Math.floor(sprite.sx - sprite.width * 0.65));
      const right = Math.min(viewWidth, Math.ceil(sprite.sx + sprite.width * 0.65));
      if (right <= left) continue;
      ctx.save();
      ctx.beginPath();
      for (let column = left; column < right; column++) {
        if (depthBuffer[column] + 0.04 >= sprite.depth) ctx.rect(column, 0, 1, viewHeight);
      }
      ctx.clip();
      drawEntity(sprite.entity, sprite.sx, sprite.baseY, sprite.width, sprite.height);
      ctx.restore();
    }
  }

  function drawWeapon() {
    const scale = Math.max(0.72, Math.min(1.15, viewWidth / 1050));
    const x = viewWidth * 0.77;
    const y = viewHeight + 8 + player.recoil * 12;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 15;
    ctx.fillStyle = '#141a1b';
    ctx.beginPath();
    ctx.moveTo(-86, -10); ctx.lineTo(-79, -37); ctx.lineTo(18, -39); ctx.lineTo(36, -30);
    ctx.lineTo(35, -12); ctx.lineTo(4, -9); ctx.lineTo(-2, 3); ctx.lineTo(-22, 8);
    ctx.lineTo(-27, 48); ctx.lineTo(-55, 44); ctx.lineTo(-58, 7); ctx.lineTo(-88, 5); ctx.closePath(); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#303a3b';
    ctx.fillRect(-67, -32, 82, 5);
    ctx.fillRect(-91, -24, 13, 11);
    ctx.fillStyle = '#202728';
    ctx.beginPath(); ctx.moveTo(-46, 4); ctx.lineTo(-20, 4); ctx.lineTo(-29, 45); ctx.lineTo(-52, 41); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(187, 203, 193, .32)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-62, -28); ctx.lineTo(6, -28); ctx.stroke();
    ctx.restore();
    if (muzzleTimer > 0) {
      const flashX = x - 91 * scale;
      const flashY = y - 20 * scale;
      ctx.fillStyle = `rgba(255, 209, 126, ${Math.min(0.75, muzzleTimer * 12)})`;
      ctx.beginPath(); ctx.arc(flashX, flashY, 8 * scale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff0c5';
      ctx.beginPath(); ctx.moveTo(flashX - 2, flashY); ctx.lineTo(flashX - 16 * scale, flashY - 10 * scale); ctx.lineTo(flashX - 11 * scale, flashY); ctx.lineTo(flashX - 16 * scale, flashY + 10 * scale); ctx.closePath(); ctx.fill();
    }
  }

  function render() {
    if (!viewWidth || !viewHeight) return;
    horizon = viewHeight * 0.49 - Math.tan(player.pitch) * focalLength;
    const moving = input.forward || input.back || input.left || input.right;
    const bob = moving && running ? Math.sin(player.walkPhase) * 1.8 : 0;
    horizon += bob;
    ctx.clearRect(0, 0, viewWidth, viewHeight);
    drawBackground();
    drawFloor();
    drawWalls();
    drawEntities();
    drawWeapon();
    drawMinimap();
    updateUI();
  }

  function drawMinimap() {
    const w = mapCanvas.width;
    const h = mapCanvas.height;
    mapCtx.clearRect(0, 0, w, h);
    const scale = Math.min((w - 16) / MAP_W, (h - 12) / MAP_H);
    const ox = (w - MAP_W * scale) / 2;
    const oy = (h - MAP_H * scale) / 2;
    mapCtx.fillStyle = 'rgba(10, 15, 15, .55)';
    mapCtx.fillRect(ox, oy, MAP_W * scale, MAP_H * scale);
    for (let y = 0; y < MAP_H; y++) {
      for (let x = 0; x < MAP_W; x++) {
        if (!world[y][x]) continue;
        mapCtx.fillStyle = world[y][x] === 2 ? '#64756d' : '#89745e';
        mapCtx.fillRect(ox + x * scale + 0.4, oy + y * scale + 0.4, scale - 0.8, scale - 0.8);
      }
    }
    mapCtx.fillStyle = 'rgba(225, 189, 135, .75)';
    mapCtx.beginPath(); mapCtx.arc(ox + (MAP_W - 1.4) * scale, oy + (MAP_H - 1.5) * scale, 2.2, 0, Math.PI * 2); mapCtx.fill();
    const px = ox + player.x * scale;
    const py = oy + player.y * scale;
    mapCtx.fillStyle = 'rgba(190, 221, 185, .2)';
    mapCtx.beginPath(); mapCtx.moveTo(px, py); mapCtx.lineTo(px + Math.cos(player.angle - .45) * 18, py + Math.sin(player.angle - .45) * 18); mapCtx.lineTo(px + Math.cos(player.angle + .45) * 18, py + Math.sin(player.angle + .45) * 18); mapCtx.closePath(); mapCtx.fill();
    mapCtx.fillStyle = '#d4e7c6';
    mapCtx.beginPath(); mapCtx.arc(px, py, 3, 0, Math.PI * 2); mapCtx.fill();
  }

  function formatTime(seconds) {
    const total = Math.floor(seconds);
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  function updateResults() {
    const safeCount = hostages.filter(person => person.rescued).length;
    const securedCount = threats.filter(threat => threat.surrendered).length;
    const grade = overlayMode === 'complete'
      ? (player.health >= 75 && shotsFired <= threats.length + 1 ? 'EXCELLENT' : player.health >= 40 ? 'SECURE' : 'NEEDS REVIEW')
      : 'INCOMPLETE';
    ui.resultTime.textContent = formatTime(timeElapsed);
    ui.resultThreats.textContent = `${securedCount} / ${threats.length}`;
    ui.resultCivilians.textContent = `${safeCount} / ${hostages.length}`;
    ui.resultGrade.textContent = grade;
    ui.resultBest.textContent = savedBest === null ? '--:--' : formatTime(savedBest);
  }

  function nearestHostage() {
    return hostages
      .filter(person => !person.rescued)
      .map(person => ({ person, distance: Math.hypot(person.x - player.x, person.y - player.y) }))
      .filter(item => item.distance < 1.55 && clearLineTo(item.person))
      .sort((a, b) => a.distance - b.distance)[0];
  }

  function updateUI() {
    const activeThreats = threats.filter(threat => !threat.surrendered).length;
    const rescued = hostages.filter(person => person.rescued).length;
    ui.threatCount.textContent = String(activeThreats).padStart(2, '0');
    ui.hostageCount.textContent = `${String(rescued).padStart(2, '0')} / ${String(hostages.length).padStart(2, '0')}`;
    ui.threatObjective.classList.toggle('complete', activeThreats === 0);
    ui.hostageObjective.classList.toggle('complete', rescued === hostages.length);
    ui.missionStatus.textContent = activeThreats === 0 && rescued === hostages.length ? 'AREA SECURE' : activeThreats ? 'LIVE SCENARIO' : 'EVACUATE';
    ui.healthValue.textContent = String(Math.round(player.health));
    ui.healthFill.style.width = `${player.health}%`;
    ui.healthFill.classList.toggle('low', player.health <= 35);
    ui.ammoValue.textContent = String(player.ammo).padStart(2, '0');
    ui.reserveValue.textContent = String(player.reserve).padStart(2, '0');
    ui.scenarioToast.classList.toggle('alert', activeThreats > 0 && threats.some(threat => !threat.surrendered && threat.alert > 0.35));
    ui.scenarioToast.classList.toggle('secure', activeThreats === 0);
    ui.scenarioText.textContent = activeThreats === 0 ? (rescued === hostages.length ? 'SCENE SECURE · ALL CIVILIANS SAFE' : 'THREATS SECURED · GUIDE CIVILIANS OUT') : 'ACTIVE THREATS · CIVILIAN SAFETY FIRST';

    const nearby = nearestHostage();
    ui.prompt.classList.toggle('visible', Boolean(nearby));
    if (nearby) ui.prompt.innerHTML = `<strong>E</strong> &nbsp; GUIDE ${nearby.person.name} TO SAFETY`;
    const hostageInSight = hostages.some(person => !person.rescued && targetIsAimedAt({ ...person, type: 'hostage' }) && clearLineTo(person));
    ui.crosshair.classList.toggle('caution', hostageInSight && !ui.crosshair.classList.contains('hit'));
  }

  function adjustLook(dx, dy) {
    player.angle = normalizeAngle(player.angle + dx * 0.00225);
    player.pitch = Math.max(-0.32, Math.min(0.32, player.pitch + dy * 0.00165));
  }

  ui.start.addEventListener('click', startOrResume);
  ui.pause.addEventListener('click', () => {
    if (running) pauseMission();
    else if (overlayMode === 'paused' || overlayMode === 'complete' || overlayMode === 'failed') startOrResume();
  });

  const keyControls = {
    w: 'forward', arrowup: 'forward', s: 'back', arrowdown: 'back',
    a: 'left', d: 'right', shift: 'sprint', arrowleft: 'turnLeft', arrowright: 'turnRight', ' ': 'fire'
  };
  window.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if (key === 'escape') {
      if (running) pauseMission();
      return;
    }
    if (key === 'e' && !event.repeat) { event.preventDefault(); interact(); return; }
    if (key === 'r' && !event.repeat) { event.preventDefault(); beginReload(); return; }
    const control = keyControls[key];
    if (control) {
      event.preventDefault();
      if (running) input[control] = true;
    }
  });
  window.addEventListener('keyup', event => {
    const control = keyControls[event.key.toLowerCase()];
    if (control) { event.preventDefault(); input[control] = false; }
  });

  canvas.addEventListener('contextmenu', event => event.preventDefault());
  canvas.addEventListener('mousedown', event => {
    if (!running) return;
    if (event.button === 2 && !document.pointerLockElement) {
      pointerDragging = true;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      return;
    }
    if (event.button !== 0) return;
    pointerDragging = !document.pointerLockElement;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    input.fire = true;
  });
  window.addEventListener('mouseup', event => {
    if (event.button === 0) { input.fire = false; pointerDragging = false; }
    if (event.button === 2) pointerDragging = false;
  });
  document.addEventListener('mousemove', event => {
    if (!running) return;
    if (document.pointerLockElement === canvas) adjustLook(event.movementX || 0, event.movementY || 0);
    else if (pointerDragging) {
      adjustLook(event.clientX - lastPointerX, event.clientY - lastPointerY);
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
    }
  });

  canvas.addEventListener('pointerdown', event => {
    if (!running || event.pointerType !== 'touch') return;
    lookPointerId = event.pointerId;
    lastLookX = event.clientX;
    lastLookY = event.clientY;
    try { canvas.setPointerCapture(event.pointerId); } catch (_) { /* Optional on older browsers. */ }
  });
  canvas.addEventListener('pointermove', event => {
    if (!running || event.pointerType !== 'touch' || event.pointerId !== lookPointerId) return;
    adjustLook(event.clientX - lastLookX, event.clientY - lastLookY);
    lastLookX = event.clientX;
    lastLookY = event.clientY;
  });
  const endLook = event => { if (event.pointerId === lookPointerId) lookPointerId = null; };
  canvas.addEventListener('pointerup', endLook);
  canvas.addEventListener('pointercancel', endLook);

  document.querySelectorAll('[data-control]').forEach(button => {
    const control = button.dataset.control;
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      if (!running) return;
      input[control] = true;
      button.classList.add('active');
      try { button.setPointerCapture(event.pointerId); } catch (_) { /* Optional. */ }
    });
    const release = () => { input[control] = false; button.classList.remove('active'); };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
  });
  document.querySelectorAll('[data-action]').forEach(button => {
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      if (button.dataset.action === 'interact') interact();
      if (button.dataset.action === 'reload') beginReload();
    });
  });

  document.addEventListener('pointerlockchange', () => {
    if (running && hasStarted && !document.pointerLockElement && !window.matchMedia('(pointer: coarse)').matches) pauseMission();
  });
  window.addEventListener('blur', () => { if (running) pauseMission(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && running) pauseMission(); });

  function frame(time) {
    const dt = lastFrame ? Math.min((time - lastFrame) / 1000, 0.05) : 0;
    lastFrame = time;
    if (running && dt > 0) update(dt);
    render();
    requestAnimationFrame(frame);
  }

  updateUI();
  requestAnimationFrame(frame);
})();
