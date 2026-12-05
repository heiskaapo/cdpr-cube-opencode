(() => {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');
  const mapCanvas = document.getElementById('mapCanvas');
  const map = mapCanvas.getContext('2d');
  const $ = id => document.getElementById(id);
  const ui = {
    overlay: $('startOverlay'), start: $('startButton'), pause: $('pauseButton'), pauseIcon: $('pauseIcon'),
    lap: $('lapTime'), best: $('bestLap'), count: $('lapCount'), speed: $('speed'), gear: $('gear'),
    throttle: $('throttleMeter'), brake: $('brakeMeter'), status: $('driveStatus'), statusText: $('statusText'),
    bars: [...document.querySelectorAll('#rpmBars i')]
  };

  // A closed Catmull-Rom spline gives the circuit smooth, continuous corners.
  const anchors = [
    [0, 520], [500, 520], [850, 410], [960, 120], [840, -120],
    [550, -170], [300, -110], [40, -250], [-270, -410],
    [-650, -390], [-900, -220], [-940, 80], [-800, 330], [-480, 500]
  ];
  const points = [];
  const subdivisions = 30;
  for (let i = 0; i < anchors.length; i++) {
    const p0 = anchors[(i - 1 + anchors.length) % anchors.length];
    const p1 = anchors[i];
    const p2 = anchors[(i + 1) % anchors.length];
    const p3 = anchors[(i + 2) % anchors.length];
    for (let j = 0; j < subdivisions; j++) {
      const t = j / subdivisions, t2 = t * t, t3 = t2 * t;
      const coordinate = k => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2*p0[k] - 5*p1[k] + 4*p2[k] - p3[k])*t2 + (-p0[k] + 3*p1[k] - 3*p2[k] + p3[k])*t3);
      points.push({ x: coordinate(0), y: coordinate(1) });
    }
  }
  // One world unit is 7 cm: the 62-unit car is 4.34 m long and the road is 12.6 m wide.
  const metersPerUnit = 0.07;
  const roadWidth = 180;
  const wheelbase = 38 * metersPerUnit;
  const input = { left: false, right: false, accelerate: false, brake: false, handbrake: false };
  let best = null;
  try { const saved = Number(localStorage.getItem('apex-pine-ridge-best-v2')); if (saved > 0 && Number.isFinite(saved)) best = saved; } catch (_) { /* Storage is optional. */ }
  let laps = 0, lapTime = 0, checkpoint = 0, running = false, hasStarted = false, previousTime = 0;
  let cameraX = 0, cameraY = 0, cameraAngle = 0, lastPositionIndex = 0;
  const car = { x: 0, y: 520, angle: 0, speed: 0, lateral: 0, steering: 0 };

  function nearestTrack(x, y) {
    let index = 0, distance2 = Infinity;
    for (let i = 0; i < points.length; i++) {
      const dx = x - points[i].x, dy = y - points[i].y, d = dx*dx + dy*dy;
      if (d < distance2) { distance2 = d; index = i; }
    }
    return { index, distance: Math.sqrt(distance2) };
  }
  function tangent(index) {
    const a = points[(index - 1 + points.length) % points.length], b = points[(index + 1) % points.length];
    return Math.atan2(b.y - a.y, b.x - a.x);
  }
  function resetCar() {
    car.x = points[0].x; car.y = points[0].y; car.angle = tangent(0); car.speed = 0; car.lateral = 0; car.steering = 0;
    cameraX = car.x; cameraY = car.y; cameraAngle = car.angle;
    lapTime = 0; checkpoint = 0; lastPositionIndex = 0;
  }
  resetCar();

  function formatTime(seconds) {
    const ms = Math.floor(seconds * 1000);
    return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  }
  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // Seeded scenery keeps the same landscape on every visit, without image assets.
  let seed = 92413;
  function random() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
  const scenery = [];
  for (let i = 0; i < 1100; i++) {
    const x = random() * 3600 - 1800, y = random() * 2800 - 1400;
    if (nearestTrack(x, y).distance < 155) continue;
    const type = random();
    scenery.push({ x, y, type, size: 4 + random() * (type < .22 ? 25 : 8), shade: Math.floor(random() * 4), rotation: random() * Math.PI * 2 });
  }
  const treeColors = ['#3d593e', '#486448', '#506c4a', '#39543d'];
  function drawScenery() {
    ctx.fillStyle = '#819372'; ctx.fillRect(-3000, -2500, 6000, 5000);
    // Subtle long field bands establish a sense of speed and terrain.
    ctx.save(); ctx.rotate(-.18); ctx.fillStyle = 'rgba(47,79,48,.035)';
    for (let x = -4000; x < 4000; x += 170) ctx.fillRect(x, -4000, 70, 8000);
    ctx.restore();
    for (const s of scenery) {
      if (Math.abs(s.x - cameraX) > 1200 || Math.abs(s.y - cameraY) > 1200) continue;
      ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.rotation);
      if (s.type < .22) {
        ctx.fillStyle = 'rgba(31,49,32,.18)'; ctx.beginPath(); ctx.ellipse(7, 9, s.size * 1.05, s.size * .75, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = treeColors[s.shade]; ctx.beginPath(); ctx.arc(0, 0, s.size, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = 'rgba(205,225,166,.12)'; ctx.beginPath(); ctx.arc(-s.size*.25, -s.size*.27, s.size*.56, 0, Math.PI*2); ctx.fill();
      } else if (s.type < .36) {
        ctx.fillStyle = '#a2aa8c'; ctx.beginPath(); ctx.ellipse(0, 0, s.size, s.size*.55, 0, 0, Math.PI*2); ctx.fill();
      } else {
        ctx.strokeStyle = s.shade % 2 ? '#94a880' : '#718b65'; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(-s.size, 0); ctx.lineTo(s.size, 0); ctx.moveTo(0,-s.size*.45); ctx.lineTo(0,s.size*.45); ctx.stroke();
      }
      ctx.restore();
    }
  }
  function circuitPath() {
    ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
  }
  function strokeCircuit(color, width, dash = []) {
    circuitPath(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.lineJoin = 'round'; ctx.lineCap = 'butt'; ctx.stroke(); ctx.setLineDash([]);
  }
  function drawTrack() {
    strokeCircuit('rgba(36,52,38,.2)', roadWidth + 39);
    strokeCircuit('#c8d0bb', roadWidth + 22);
    strokeCircuit('#bd6151', roadWidth + 22, [24, 24]);
    strokeCircuit('#535c56', roadWidth);
    strokeCircuit('#626b62', roadWidth - 8);
    strokeCircuit('#58615b', roadWidth - 22);
    strokeCircuit('rgba(229,232,210,.6)', roadWidth - 14, [100000, 1]);
    strokeCircuit('#58615b', roadWidth - 18);
    strokeCircuit('rgba(229,232,210,.3)', 1.5, [20, 25]);
    // Start/finish line is perpendicular to the circuit, with a checkered pattern.
    ctx.save(); ctx.translate(points[0].x, points[0].y); ctx.rotate(tangent(0));
    const cell = 10;
    for (let row = 0; row < 2; row++) for (let col = 0; col < 16; col++) {
      ctx.fillStyle = (row + col) % 2 ? '#edf0e2' : '#333d37';
      ctx.fillRect(-10 + row*cell, -80 + col*cell, cell, cell);
    }
    // Starting grid boxes.
    ctx.strokeStyle = 'rgba(239,242,222,.5)'; ctx.lineWidth = 2;
    for (let i = 1; i <= 5; i++) { const x = -i*65; const y = i%2 ? -42 : 17; ctx.strokeRect(x, y, 30, 25); }
    ctx.restore();
  }
  function roundedRect(x, y, width, height, radius, fill) {
    ctx.beginPath(); ctx.roundRect(x, y, width, height, radius); ctx.fillStyle = fill; ctx.fill();
  }
  function drawCar() {
    ctx.save(); ctx.translate(car.x, car.y); ctx.rotate(car.angle);
    // Car points along +X; the shadow and cabin create a readable top-down silhouette.
    ctx.save(); ctx.translate(5, 6); roundedRect(-30, -17, 61, 34, 9, 'rgba(15,26,17,.35)'); ctx.restore();
    roundedRect(-24, -21, 14, 6, 2, '#27332d'); roundedRect(12, -21, 14, 6, 2, '#27332d');
    roundedRect(-24, 15, 14, 6, 2, '#27332d'); roundedRect(12, 15, 14, 6, 2, '#27332d');
    roundedRect(-30, -18, 62, 36, 9, '#d9e6b8');
    roundedRect(-25, -15, 53, 30, 7, '#e6edcd');
    roundedRect(-10, -14, 24, 28, 6, '#60766a');
    roundedRect(-6, -12, 17, 24, 5, '#293e39');
    ctx.fillStyle = 'rgba(205,230,205,.25)'; ctx.beginPath(); ctx.moveTo(0,-11); ctx.lineTo(9,-11); ctx.lineTo(3,11); ctx.lineTo(-4,11); ctx.closePath(); ctx.fill();
    roundedRect(19, -12, 8, 24, 3, '#d5e1b6');
    roundedRect(27, -14, 4, 8, 1, '#f7f3c5'); roundedRect(27, 6, 4, 8, 1, '#f7f3c5');
    roundedRect(-29, -14, 3, 7, 1, input.brake ? '#ff7762' : '#b85f53'); roundedRect(-29, 7, 3, 7, 1, input.brake ? '#ff7762' : '#b85f53');
    ctx.restore();
  }
  function drawMap() {
    map.clearRect(0, 0, mapCanvas.width, mapCanvas.height);
    const scale = .078, ox = 92, oy = 48;
    map.beginPath(); points.forEach((p, i) => { const x = ox + p.x*scale, y = oy + p.y*scale; if (i === 0) map.moveTo(x,y); else map.lineTo(x,y); });
    map.closePath(); map.lineJoin = 'round'; map.lineWidth = 4; map.strokeStyle = '#849584'; map.stroke();
    map.beginPath(); map.arc(ox + car.x*scale, oy + car.y*scale, 4, 0, Math.PI*2); map.fillStyle = '#d3ec87'; map.fill();
    map.beginPath(); map.arc(ox + car.x*scale, oy + car.y*scale, 7, 0, Math.PI*2); map.strokeStyle = 'rgba(211,236,135,.35)'; map.lineWidth = 1; map.stroke();
  }
  function update(dt) {
    const near = nearestTrack(car.x, car.y);
    const onRoad = near.distance < roadWidth/2;
    // Integrate longitudinal forces in m/s, then convert back to world units/s.
    let velocity = car.speed * metersPerUnit;
    const drive = onRoad ? 3.8 : 2.0; // m/s²
    const braking = onRoad ? 7.0 : 4.0;
    if (input.accelerate) velocity += (velocity < 0 ? braking : drive) * dt;
    if (input.brake) velocity -= (velocity > 0.1 ? braking : 2.0) * dt;
    const resistance = (onRoad ? 0.18 : 1.8) + 0.0025 * velocity * velocity;
    velocity -= Math.sign(velocity) * Math.min(Math.abs(velocity), resistance * dt);
    if (input.handbrake) velocity -= Math.sign(velocity) * Math.min(Math.abs(velocity), 4 * dt);
    velocity = Math.max(-10, Math.min(34, velocity));
    car.speed = velocity / metersPerUnit;

    // Bicycle-model steering, with a speed-dependent steering limit and tire-grip cap.
    const steer = Number(input.right) - Number(input.left);
    const targetSteering = steer * .48 / (1 + Math.abs(velocity) / 18);
    car.steering += (targetSteering - car.steering) * (1 - Math.exp(-6 * dt));
    const desiredYaw = velocity / wheelbase * Math.tan(car.steering);
    const maxYaw = (input.handbrake ? 3.5 : onRoad ? 8 : 3) / Math.max(Math.abs(velocity), 0.1);
    const turning = Math.max(-maxYaw, Math.min(maxYaw, desiredYaw));
    car.angle += turning * dt;
    // Small sideways drift on loose surfaces and under the handbrake.
    car.lateral += -turning * car.speed * (input.handbrake ? .12 : onRoad ? .015 : .06) * dt;
    car.lateral *= Math.exp(-(onRoad && !input.handbrake ? 6 : 2) * dt);
    car.x += (Math.cos(car.angle)*car.speed - Math.sin(car.angle)*car.lateral) * dt;
    car.y += (Math.sin(car.angle)*car.speed + Math.cos(car.angle)*car.lateral) * dt;
    car.x = Math.max(-2300, Math.min(2300, car.x)); car.y = Math.max(-1800, Math.min(1800, car.y));
    lapTime += dt;
    const position = nearestTrack(car.x, car.y);
    const n = points.length;
    // Only advance a checkpoint when its boundary is crossed in circuit order on the road.
    if (position.distance < roadWidth/2 && car.speed > 0) {
      const boundary = Math.floor(n * (checkpoint + 1) / 4);
      if (checkpoint < 3 && lastPositionIndex < boundary && position.index >= boundary && position.index < boundary + n/8) checkpoint++;
      if (checkpoint === 3 && lastPositionIndex > n * .9 && position.index < n * .1) {
        laps++;
        if (best === null || lapTime < best) {
          best = lapTime;
          try { localStorage.setItem('apex-pine-ridge-best-v2', String(best)); } catch (_) { /* Storage is optional. */ }
        }
        lapTime = 0; checkpoint = 0;
      }
    }
    lastPositionIndex = position.index;
    // Lock position to the car so scenery displacement matches the speedometer immediately.
    cameraX = car.x; cameraY = car.y;
    const angleDifference = Math.atan2(Math.sin(car.angle - cameraAngle), Math.cos(car.angle - cameraAngle));
    cameraAngle += angleDifference * (1 - Math.exp(-3 * dt));
    ui.status.classList.toggle('off-track', !onRoad);
    ui.statusText.textContent = onRoad ? (Math.abs(car.speed) < 1 ? 'READY TO DRIVE' : 'ENJOY THE DRIVE') : 'OFF TRACK · FIND YOUR WAY BACK';
  }
  function updateUI() {
    const kmh = Math.round(Math.hypot(car.speed, car.lateral) * metersPerUnit * 3.6);
    ui.speed.textContent = kmh;
    ui.gear.textContent = car.speed < -2 ? 'R' : kmh < 2 ? 'N' : String(Math.min(5, 1 + Math.floor(kmh / 48)));
    ui.lap.textContent = formatTime(lapTime); ui.best.textContent = best === null ? '--:--.---' : formatTime(best);
    ui.count.textContent = String(laps).padStart(2, '0');
    ui.throttle.classList.toggle('active', input.accelerate && running); ui.brake.classList.toggle('active', (input.brake || input.handbrake) && running);
    const revs = kmh < 2 ? 1 : Math.min(12, Math.floor((kmh % 48) / 4) + 1);
    ui.bars.forEach((bar, i) => bar.classList.toggle('on', i < revs));
  }
  function render() {
    const rect = canvas.getBoundingClientRect();
    const w = rect.width, h = rect.height;
    ctx.clearRect(0, 0, w, h);
    ctx.save(); ctx.translate(w/2, h*.58);
    const zoom = Math.max(.55, Math.min(.95, w / 1100));
    ctx.scale(zoom, zoom); ctx.rotate(-cameraAngle - Math.PI/2); ctx.translate(-cameraX, -cameraY);
    drawScenery(); drawTrack(); drawCar(); ctx.restore();
    drawMap(); updateUI();
  }
  function frame(time) {
    let dt = previousTime ? Math.min((time - previousTime) / 1000, .25) : 0;
    previousTime = time;
    // Substeps keep handling consistent when rendering is slower than 60 fps.
    if (running) while (dt > 0) { const step = Math.min(dt, 1 / 60); update(step); dt -= step; }
    render(); requestAnimationFrame(frame);
  }
  function clearInput() { Object.keys(input).forEach(key => { input[key] = false; }); document.querySelectorAll('.touch-group button').forEach(button => button.classList.remove('active')); }
  function setRunning(value) {
    running = value; clearInput();
    ui.overlay.classList.toggle('hidden', value);
    ui.pauseIcon.textContent = value ? 'Ⅱ' : '▶';
    ui.pause.setAttribute('aria-label', value ? 'Pause game' : 'Resume game');
    ui.pause.title = value ? 'Pause game' : 'Resume game';
    if (!value && hasStarted) {
      ui.overlay.querySelector('.intro-kicker').innerHTML = '<span></span> SESSION PAUSED';
      ui.overlay.querySelector('h2').innerHTML = 'Take a<br><em>breather.</em>';
      ui.overlay.querySelector('p').textContent = 'Your car is right where you left it. The road can wait.';
      ui.start.innerHTML = 'RESUME DRIVING <span>↗</span>';
    }
    if (value) hasStarted = true;
  }
  ui.start.addEventListener('click', () => setRunning(true));
  ui.pause.addEventListener('click', () => setRunning(!running));
  const keys = { w: 'accelerate', arrowup: 'accelerate', s: 'brake', arrowdown: 'brake', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right', ' ': 'handbrake' };
  window.addEventListener('keydown', event => {
    const key = event.key.toLowerCase();
    if (keys[key]) { event.preventDefault(); if (running) input[keys[key]] = true; }
    if (key === 'r' && running && !event.repeat) resetCar();
    if (key === 'escape' && !event.repeat && hasStarted) setRunning(!running);
  });
  window.addEventListener('keyup', event => { const control = keys[event.key.toLowerCase()]; if (control) { event.preventDefault(); input[control] = false; } });
  window.addEventListener('blur', () => { if (running) setRunning(false); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && running) setRunning(false); });
  document.querySelectorAll('[data-control]').forEach(button => {
    const control = button.dataset.control;
    button.addEventListener('pointerdown', event => { event.preventDefault(); if (!running) return; input[control] = true; button.classList.add('active'); button.setPointerCapture(event.pointerId); });
    const release = () => { input[control] = false; button.classList.remove('active'); };
    button.addEventListener('pointerup', release); button.addEventListener('pointercancel', release); button.addEventListener('lostpointercapture', release);
  });
  requestAnimationFrame(frame);
})();
