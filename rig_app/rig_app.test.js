'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');

const { computeAcceptKey, encodeFrame, parseFrames } = require('./ws');
const { selectPorts, slew, formatLiveCommand, MotorController } = require('./motors');
const { ScriptRunner, computePureTiltRpms } = require('./scripts');
const { defaultRobotConfig, computeCartesianRpms, computeCableLengths, estimatePoseFromLengths, RobotConfigStore } = require('./kinematics');
const { createRigServer } = require('./server');
const { analyzeCameraOrientation } = require('./openrouter');
const FAKE_FRAME = Buffer.from('ffd8ffe000104a46494600010100ffd9', 'hex');

function makeMaskedClientFrame(opcode, payloadBuf) {
  const mask = crypto.randomBytes(4);
  const len = payloadBuf.length;
  const header = len < 126
    ? Buffer.from([0x80 | opcode, 0x80 | len])
    : Buffer.from([0x80 | opcode, 0x80 | 126, (len >> 8) & 0xff, len & 0xff]);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

test('WebSocket accept key and frame round-trip', () => {
  assert.equal(
    computeAcceptKey('dGhlIHNhbXBsZSBub25jZQ=='),
    's3pPLMBiTxaQ9kYGzzhZRbK+xOo='
  );

  const serverFrame = encodeFrame(0x1, 'hello rig');
  const parsedServer = parseFrames(serverFrame);
  assert.equal(parsedServer.frames.length, 1);
  assert.equal(parsedServer.frames[0].opcode, 0x1);
  assert.equal(parsedServer.frames[0].payload.toString('utf8'), 'hello rig');

  const clientFrame = makeMaskedClientFrame(0x2, Buffer.from([1, 2, 3, 4]));
  const parsedClient = parseFrames(clientFrame);
  assert.equal(parsedClient.frames.length, 1);
  assert.equal(parsedClient.frames[0].opcode, 0x2);
  assert.deepEqual([...parsedClient.frames[0].payload], [1, 2, 3, 4]);
});

test('Motor port selection and slew-through-zero reversal', () => {
  const ports = selectPorts([
    { address: 'COM9', vid: 0x2e8a, pid: 0x8042 },
    { address: 'COM4', vid: 0x2886, pid: 0x802f },
  ]);
  assert.deepEqual(ports, ['COM4', 'COM9']);

  const dualRp = selectPorts([
    { address: 'COM7', vid: 0x2e8a, pid: 0x000a, serial: '4250304B38353816' },
    { address: 'COM11', vid: 0x2e8a, pid: 0x000a, serial: '4250304B38353817' },
  ]);
  assert.deepEqual(dualRp, ['COM11', 'COM7']);

  assert.equal(slew(200, -400, 100), 100);
  assert.equal(slew(100, -400, 100), 0);
  assert.equal(slew(0, -400, 100), -100);

  assert.equal(formatLiveCommand(0, [250, -150, 300, 450]), 'LIVE 250 -150');
  assert.equal(formatLiveCommand(1, [250, -150, 300, 450]), 'LIVE 300 -450');
  assert.equal(formatLiveCommand(1, [0, 0, -300, -450]), 'LIVE -300 450');
  assert.equal(formatLiveCommand(1, [0, 0, 0, 0]), 'LIVE 0 0');
});

test('ScriptRunner IMU baseline & custom sequence with mock motors', async () => {
  const tmpProfile = path.join(os.tmpdir(), `cdpr-profile-${Date.now()}.json`);
  const motors = new MotorController({ mock: true });
  await motors.connect(null, true);
  const runner = new ScriptRunner(motors, { profilePath: tmpProfile });

  const sample = {
    alpha: 10,
    beta: 2.5,
    gamma: -1.5,
    ax: 0.1,
    ay: -0.05,
    az: 9.81,
    gx: 0,
    gy: 0,
    gz: 0,
  };
  runner.updateImu(sample);
  const feed = setInterval(() => runner.updateImu(sample), 25);

  try {
    const baseline = await runner.run('imu_baseline', { sampleMs: 550 });
    assert.ok(Math.abs(baseline.imuZero.beta - 2.5) < 0.01);
    assert.ok(Math.abs(baseline.imuZero.gamma - -1.5) < 0.01);

    const custom = await runner.run('custom_sequence', {
      steps: [
        { op: 'set_motors', rpms: [10, 10, -10, -10], durationMs: 80 },
        { op: 'stop' },
      ],
    });
    assert.equal(custom.stepsExecuted, 2);
    assert.equal(motors.stopped, true);
  } finally {
    clearInterval(feed);
    await motors.disconnect();
    try { fs.unlinkSync(tmpProfile); } catch {}
  }
});

test('HTTP and WebSocket server relays phone IMU to dashboard', async () => {
  const ctx = createRigServer({ mock: true });
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  const { port } = ctx.server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/status`);
    assert.equal(res.status, 200);
    const status = await res.json();
    assert.equal(status.phoneConnected, false);

    const phoneHtml = await fetch(`http://127.0.0.1:${port}/phone`);
    assert.equal(phoneHtml.status, 200);
    await phoneHtml.text();

    // Connect raw WebSocket client as phone and verify HTTP upgrade succeeds
    await new Promise((resolve, reject) => {
      const sock = net.connect(port, '127.0.0.1', () => {
        const key = crypto.randomBytes(16).toString('base64');
        sock.write(
          `GET /ws?role=phone HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });
      sock.once('data', (chunk) => {
        const head = chunk.toString('utf8');
        assert.match(head, /101 Switching Protocols/);
        const imuMsg = JSON.stringify({
          type: 'imu',
          data: { alpha: 1, beta: 2, gamma: 3, ax: 0, ay: 0, az: 9.81 },
        });
        sock.write(makeMaskedClientFrame(0x1, Buffer.from(imuMsg, 'utf8')));
        // Also send a binary JPEG frame and verify server caches & serves it
        sock.write(makeMaskedClientFrame(0x2, Buffer.from([0xff, 0xd8, 0xff, 0xd9])));
        setTimeout(() => {
          sock.destroy();
          resolve();
        }, 60);
      });
      sock.on('error', reject);
    });

    assert.ok(ctx.scripts.imu);
    assert.equal(ctx.scripts.imu.beta, 2);
    const camRes = await fetch(`http://127.0.0.1:${port}/api/camera.jpg`);
    assert.equal(camRes.status, 200);
    const camBuf = Buffer.from(await camRes.arrayBuffer());
    assert.deepEqual([...camBuf], [0xff, 0xd8, 0xff, 0xd9]);
  } finally {
    await ctx.motors.disconnect();
    ctx.server.closeAllConnections?.();
    ctx.server.close();
  }
});

test('Pulley geometry kinematics and max speed cap', async () => {
  const cfg = defaultRobotConfig();
  cfg.maxLinearSpeedMmS = 200;
  cfg.maxMotorRpm = 20;

  // Moving +X (toward M1 oikea) winds M1 in (+) and lets M4 vasemmalla out (-), capped at 20 RPM
  const rightRpms = computeCartesianRpms(cfg, { x: 1, y: 0, z: 0 }, 1.0);
  assert.ok(rightRpms[0] > 0 && rightRpms[0] <= 20);
  assert.ok(rightRpms[3] < 0 && rightRpms[3] >= -20);
  assert.equal(rightRpms[1], 0);
  assert.equal(rightRpms[2], 0);

  // Moving +Z winds all 4 motors in symmetrically and stays within maxMotorRpm
  const upRpms = computeCartesianRpms(cfg, { x: 0, y: 0, z: 1 }, 1.0);
  assert.ok(upRpms.every((r) => r > 0 && r <= 20));

  // Server config endpoint persists pulley coordinates & enforces MotorController speed cap
  const tmpCfg = path.join(os.tmpdir(), `cdpr-cfg-${Date.now()}.json`);
  const store = new RobotConfigStore(tmpCfg);
  const ctx = createRigServer({ mock: true, configStore: store });
  await ctx.motors.connect(null, true);
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  const { port } = ctx.server.address();

  try {
    const opRes = await fetch(`http://127.0.0.1:${port}/operator`);
    assert.equal(opRes.status, 200);
    await opRes.text();

    const teleopRes = await fetch(`http://127.0.0.1:${port}/teleop`);
    assert.equal(teleopRes.status, 200);
    await teleopRes.text();

    // Bench Test mode works with NO rig-phone IMU (weight in cage!)
    const benchRes = await fetch(`http://127.0.0.1:${port}/api/maneuver/tilt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pitchDeg: 18, rollDeg: -12, maxRpm: 10, mode: 'auto' }),
    });
    assert.equal(benchRes.status, 200);
    const benchData = await benchRes.json();
    assert.equal(benchData.mode, 'bench');
    assert.ok(benchData.rpms.some((r) => Math.abs(r) > 0.5));
    assert.ok(benchData.rpms.every((r) => Math.abs(r) <= 10));

    // Tilt-to-aim closed-loop mode computes pure differential RPMs against rig IMU
    ctx.scripts.updateImu({ alpha: 0, beta: 0, gamma: 0, ax: 0, ay: 0, az: 9.81 });
    const tiltRes = await fetch(`http://127.0.0.1:${port}/api/maneuver/tilt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pitchDeg: 15, rollDeg: -10, maxRpm: 10, mode: 'auto' }),
    });
    assert.equal(tiltRes.status, 200);
    const tiltData = await tiltRes.json();
    assert.equal(tiltData.mode, 'closed_loop');
    assert.ok(tiltData.rpms.some((r) => Math.abs(r) > 0.5));
    assert.ok(tiltData.rpms.every((r) => Math.abs(r) <= 10));

    const saveRes = await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        frame: { widthMm: 600, depthMm: 600, heightMm: 500 },
        maxLinearSpeedMmS: 40,
        maxMotorRpm: 15,
        pulleys: [
          { motor: 1, x: 300, y: 0, z: 500, windSign: 1 },
          { motor: 2, x: 0, y: -300, z: 500, windSign: 1 },
          { motor: 3, x: 0, y: 300, z: 500, windSign: 1 },
          { motor: 4, x: -300, y: 0, z: 500, windSign: 1 },
        ],
      }),
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.maxMotorRpm, 15);
    assert.equal(saved.pulleys[0].x, 300);

    // Off-edge coordinates snap onto the gray cage edge line (300 mm)
    const snapRes = await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pulleys: [
          { motor: 1, rail: '+X', x: 240, y: 120, z: 500, windSign: 1 },
          { motor: 2, rail: '-Y', x: 100, y: -250, z: 500, windSign: 1 },
          { motor: 3, rail: '+Y', x: -100, y: 260, z: 500, windSign: 1 },
          { motor: 4, rail: '-X', x: -240, y: -120, z: 500, windSign: 1 },
        ],
      }),
    });
    const snapped = await snapRes.json();
    assert.equal(snapped.pulleys[0].x, 300);
    assert.equal(snapped.pulleys[1].y, -300);
    assert.equal(snapped.pulleys[2].y, 300);
    assert.equal(snapped.pulleys[3].x, -300);

    // Commanding 100 RPM must be clamped by MotorController to 15 RPM
    ctx.motors.setTargetRpm(0, 100);
    assert.ok(Math.abs(ctx.motors.rateToRpm(ctx.motors.targets[0]) - 15) <= 0.1);

    // Quick max-speed endpoint updates motor cap live
    const speedRes = await fetch(`http://127.0.0.1:${port}/api/motors/max-speed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ maxMotorRpm: 10 }),
    });
    assert.equal(speedRes.status, 200);
    assert.equal(ctx.motors.maxRpmLimit, 10);
  } finally {
    await ctx.motors.disconnect();
    ctx.server.closeAllConnections?.();
    ctx.server.close();
    try { fs.unlinkSync(tmpCfg); } catch {}
  }
});

test('Auto-Home script levels skewed phone (pitch, roll & yaw parallel to Y), obeys max speed, and aborts immediately on STOP ALL', async () => {
  const tmpProfile = path.join(os.tmpdir(), `cdpr-home-${Date.now()}.json`);
  const motors = new MotorController({ mock: true, maxRpm: 12 });
  await motors.connect(null, true);
  const runner = new ScriptRunner(motors, { profilePath: tmpProfile });

  let alpha = 22; // Skewed 22° from Y axis
  let beta = 12;
  let gamma = -10;
  const sim = setInterval(() => {
    // Simple proportional plant: differential motor targets pull beta/gamma/alpha toward 0
    const r0 = motors.rateToRpm(motors.targets[0]);
    const r1 = motors.rateToRpm(motors.targets[1]);
    const r2 = motors.rateToRpm(motors.targets[2]);
    const r3 = motors.rateToRpm(motors.targets[3]);
    assert.ok(Math.max(Math.abs(r0), Math.abs(r1), Math.abs(r2), Math.abs(r3)) <= 12.1);
    beta += (r2 - r1) * 0.08;
    gamma += (r0 - r3) * 0.08;
    alpha += (r0 - r1 - r2 + r3) * 0.08;
    runner.updateImu({ alpha, beta, gamma, ax: 0, ay: 0, az: 9.81 });
  }, 30);
  runner.updateImu({ alpha, beta, gamma, ax: 0, ay: 0, az: 9.81 });

  try {
    const res = await runner.run('home_phone', {
      toleranceDeg: 1.5,
      yawToleranceDeg: 3.0,
      settleHoldMs: 150,
      maxRpm: 30, // Must still be clamped by motors.maxRpmLimit (12)
      maxDurationMs: 6000,
    });
    assert.equal(res.homed, true);
    assert.ok(Math.abs(res.pitchDeg) <= 1.5);
    assert.ok(Math.abs(res.rollDeg) <= 1.5);
    assert.ok(Math.abs(res.yawDeg) <= 3.0);
    assert.equal(motors.stopped, true);

    // Verify abort via STOP ALL halts a running home_phone immediately
    beta = 25;
    gamma = 25;
    runner.updateImu({ alpha: 0, beta, gamma, ax: 0, ay: 0, az: 9.81 });
    const p = runner.run('home_phone', { maxDurationMs: 10000, autoFlipOnDiverge: false });
    await new Promise((r) => setTimeout(r, 120));
    runner.abort();
    await assert.rejects(p, /aborted/i);
    assert.equal(motors.stopped, true);
  } finally {
    clearInterval(sim);
    await motors.disconnect();
    try { fs.unlinkSync(tmpProfile); } catch {}
  }
});

test('Wire tightness script does not attempt vision alignment after a failed cable precheck', async () => {
  const tmpProfile = path.join(os.tmpdir(), `cdpr-tight-${Date.now()}.json`);
  const motors = new MotorController({ mock: true, maxRpm: 10 });
  await motors.connect(null, true);
  let visionCalls = 0;
  const runner = new ScriptRunner(motors, {
    profilePath: tmpProfile,
    captureFrame: async () => ({ jpeg: FAKE_FRAME, receivedAt: Date.now() }),
    visionAnalyzer: async () => {
      visionCalls += 1;
      throw new Error('Unexpected vision request');
    },
  });

  // Simulate M1..M3 responsive, M4 loose (no IMU change when M4 pulses)
  let pitch = 4;
  let roll = -3;
  const sim = setInterval(() => {
    const t0 = motors.rateToRpm(motors.targets[0]);
    const t1 = motors.rateToRpm(motors.targets[1]);
    const t2 = motors.rateToRpm(motors.targets[2]);
    if (Math.abs(t0) > 1 || Math.abs(t1) > 1 || Math.abs(t2) > 1) {
      pitch += 0.25;
      roll -= 0.15;
    }
    runner.updateImu({ alpha: 0, beta: pitch, gamma: roll, ax: 0, ay: 0, az: 9.81 });
  }, 30);
  runner.updateImu({ alpha: 0, beta: pitch, gamma: roll, ax: 0, ay: 0, az: 9.81 });

  try {
    const res = await runner.run('wire_tightness', {
      rpm: 6,
      pulseMs: 160,
      settleMs: 100,
    });
    assert.equal(res.allTight, false);
    assert.equal(res.loose.length, 1);
    assert.match(res.loose[0], /M4/);
    assert.equal(res.vision.ran, false);
    assert.equal(res.vision.aligned, false);
    assert.equal(visionCalls, 0);
    assert.match(runner.aiSession.events.at(-1).text, /Check the cables/);
    assert.equal(motors.stopped, true);
  } finally {
    clearInterval(sim);
    await motors.disconnect();
    try { fs.unlinkSync(tmpProfile); } catch {}
  }
});

test('AI alignment confirms both tolerances with fresh checks and accumulates provider cost', async () => {
  const motors = new MotorController({ mock: true, maxRpm: 3 });
  await motors.connect(null, true);
  let captures = 0;
  let calls = 0;
  let alpha = 9;
  let beta = 4;
  let gamma = -3;
  const runner = new ScriptRunner(motors, {
    profilePath: path.join(os.tmpdir(), `cdpr-ai-${crypto.randomUUID()}.json`),
    captureFrame: async () => {
      captures++;
      return { jpeg: FAKE_FRAME, receivedAt: Date.now() };
    },
    visionAnalyzer: async (jpeg, imu, opts) => {
      assert.ok(motors.stopped, 'never drive motors during analysis');
      assert.equal(captures, ++calls);
      assert.deepEqual(jpeg, FAKE_FRAME);
      assert.ok(opts.samples.length >= 3);
      assert.deepEqual(opts.samples.at(-1).slice(4, 7), [0.01, 0.02, 0.03]);
      opts.onUsage({ cost: 0.002 });
      return { aligned: true, yawAdjustDeg: -opts.pose.yawDeg, confidence: 0.95, reason: 'Cage edge visible' };
    },
  });
  const feed = () => runner.updateImu({ alpha, beta, gamma, orientationAvailable: true, gx: 0.01, gy: 0.02, gz: 0.03 });
  feed();
  const sim = setInterval(() => {
    const [m1, m2, m3, m4] = motors.targets.map((target) => motors.rateToRpm(target));
    assert.ok(Math.max(Math.abs(m1), Math.abs(m2), Math.abs(m3), Math.abs(m4)) <= 3.05);
    beta += (m3 - m2) * 0.14;
    gamma += (m1 - m4) * 0.14;
    alpha += (m1 - m2 - m3 + m4) * 0.17;
    feed();
  }, 30);
  try {
    const result = await runner.run('ai_align', { analyzeOnly: false });
    assert.equal(result.aligned, true, `${result.message} (${beta}, ${gamma}, ${alpha}) ${JSON.stringify(runner.aiSession.events)}`);
    assert.ok(calls >= 3, 'a model claiming yaw is aligned must not bypass IMU leveling');
    assert.ok(Math.abs(beta) <= 1.5 && Math.abs(gamma) <= 1.5 && Math.abs(alpha) <= 3);
    assert.equal(runner.aiSession.pricedRequests, calls);
    assert.equal(runner.aiSession.costUsd, 0.002 * calls);
    assert.equal(motors.stopped, true);
  } finally {
    clearInterval(sim);
    await motors.disconnect();
  }
});

test('Phone WebSocket supplies a fresh AI screenshot in WebRTC mode and dashboard receives session progress', { timeout: 5000 }, async () => {
  const ctx = createRigServer({ mock: true, visionAnalyzer: async (jpeg, _, opts) => {
    assert.deepEqual(jpeg, FAKE_FRAME);
    assert.ok(opts.samples.length > 2);
    opts.onUsage({ cost: 0 });
    return { aligned: true, yawAdjustDeg: 0, confidence: 0.96, reason: 'Rails are square.' };
  } });
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  const addr = `127.0.0.1:${ctx.server.address().port}`;
  const postRun = (headers = {}) => fetch(`http://${addr}/api/scripts/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ scriptId: 'ai_align', params: { analyzeOnly: true } }),
  });
  const disconnected = await postRun();
  assert.equal(disconnected.status, 409);
  assert.match((await disconnected.json()).error, /No rig phone connected/);
  const phone = new WebSocket(`ws://${addr}/ws?role=phone`);
  const dash = new WebSocket(`ws://${addr}/ws?role=dashboard`);
  const messages = [];
  const sendPhone = (obj) => phone.send(JSON.stringify(obj));
  const feed = () => sendPhone({ type: 'imu', data: { alpha: 0, beta: 0, gamma: 0, orientationAvailable: true, gx: 0, gy: 0, gz: 0 } });
  dash.addEventListener('message', ({ data }) => { if (typeof data === 'string') messages.push(JSON.parse(data)); });
  phone.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.type === 'ai-snapshot-request') {
      sendPhone({ type: 'ai-snapshot', id: msg.id, jpeg: FAKE_FRAME.toString('base64') });
    }
  });
  let timer;
  try {
    await Promise.all([phone, dash].map((socket) => new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    })));
    assert.equal((await postRun({ Origin: 'https://outside.example' })).status, 403);
    sendPhone({ type: 'phone-status', mode: 'webrtc' });
    feed();
    timer = setInterval(feed, 35);
    const finished = new Promise((resolve) => ctx.scripts.once('done', resolve));
    const started = await postRun();
    assert.equal(started.status, 202);
    assert.equal((await started.json()).session.status, 'running');
    assert.equal((await postRun()).status, 409);
    assert.equal((await finished).result.aligned, true);
    const status = await fetch(`http://${addr}/api/ai/session`).then((r) => r.json());
    assert.equal(status.session.pricedRequests, 1);
    assert.equal(status.session.costUsd, 0);
    assert.ok(messages.some((msg) => msg.type === 'ai_session' && msg.data?.status === 'aligned'));
    assert.equal((await fetch(`http://${addr}/api/camera.jpg`)).status, 404, 'AI snapshot must not become a relay frame');
    assert.equal(ctx.motors.connected, false, 'analysis works with no motor connection');
  } finally {
    clearInterval(timer);
    phone.close();
    dash.close();
    ctx.server.closeAllConnections();
    ctx.server.close();
  }
});

test('Stopping an AI session cancels an in-flight model call before any motion', async () => {
  const motors = new MotorController({ mock: true });
  await motors.connect(null, true);
  let waiting;
  const enteredModel = new Promise((resolve) => { waiting = resolve; });
  const runner = new ScriptRunner(motors, {
    profilePath: path.join(os.tmpdir(), `cdpr-ai-abort-${crypto.randomUUID()}.json`),
    captureFrame: async () => ({ jpeg: FAKE_FRAME, receivedAt: Date.now() }),
    visionAnalyzer: (_jpeg, _imu, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      waiting();
    }),
  });
  const feed = () => runner.updateImu({ beta: 4, gamma: 0, orientationAvailable: true });
  feed();
  const timer = setInterval(feed, 30);
  try {
    const run = runner.run('ai_align', { analyzeOnly: false });
    const rejected = assert.rejects(run, /aborted/i);
    await Promise.race([enteredModel, rejected]);
    runner.abort();
    await rejected;
    assert.equal(motors.stopped, true);
    assert.equal(runner.aiSession.status, 'cancelled');
    assert.equal(runner.aiSession.requests, 1);
    assert.equal(runner.aiSession.pricedRequests, 0);
    assert.deepEqual(motors.totalPulses, [0, 0, 0, 0]);
  } finally {
    clearInterval(timer);
    await motors.disconnect();
  }
});

test('Motor alignment rejects a flat pitch calibration before any capture or movement', async () => {
  const motors = new MotorController({ mock: true, maxRpm: 6 });
  await motors.connect(null, true);
  const runner = new ScriptRunner(motors, {
    captureFrame: () => assert.fail('Invalid calibration must not reach camera capture'),
    visionAnalyzer: () => assert.fail('Invalid calibration must not reach OpenRouter'),
  });
  runner.profile.motorMap = [1, 0, 0, -1].map((dRoll) => ({ dPitch: 0, dRoll }));
  runner.updateImu({ beta: 3, gamma: 0, orientationAvailable: true });
  try {
    await assert.rejects(runner.run('ai_align', { analyzeOnly: false }), /no independent pitch and roll response/);
    assert.equal(runner.aiSession.requests, 0);
    assert.deepEqual(motors.totalPulses, [0, 0, 0, 0]);
  } finally {
    await motors.disconnect();
  }
});

test('OpenRouter sends multimodal evidence and reports usage even on a malformed answer', async () => {
  const usage = [];
  const opts = {
    config: { apiKey: 'fake-test-key', model: 'test/vision' },
    samples: [[-3, 1, 2, 3, 0.1, 0.2, 0.3, 0, 0, 9.81]],
    onUsage: (data) => usage.push(data),
    fetch: async (_, req) => {
      const body = JSON.parse(req.body);
      const [text, image] = body.messages[0].content;
      assert.equal(body.model, 'test/vision');
      assert.match(text.text, /\[\[-3,1,2,3,0.1,0.2,0.3,0,0,9.81\]\]/);
      assert.equal(image.image_url.url, `data:image/jpeg;base64,${FAKE_FRAME.toString('base64')}`);
      return Response.json({ usage: { cost: 0.00125 }, choices: [{ message: { content: '{"aligned":"false"}' } }] });
    },
  };
  await assert.rejects(analyzeCameraOrientation(FAKE_FRAME, {}, opts), /invalid alignment estimate/);
  assert.equal(usage[0].cost, 0.00125);
});

test('AI settings API persists selected OpenRouter model and masks API key', async () => {
  const tmpAi = path.join(os.tmpdir(), `cdpr-openrouter-${Date.now()}.json`);
  const ctx = createRigServer({ mock: true, openRouterConfigPath: tmpAi });
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  const { port } = ctx.server.address();

  try {
    const saveRes = await fetch(`http://127.0.0.1:${port}/api/ai/config`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'openai/gpt-4o', apiKey: 'sk-or-v1-testsecret9999' }),
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.model, 'openai/gpt-4o');
    assert.equal(saved.hasApiKey, true);
    assert.ok(!JSON.stringify(saved).includes('testsecret'));

    const getRes = await fetch(`http://127.0.0.1:${port}/api/ai/config`);
    assert.equal(getRes.status, 200);
    const got = await getRes.json();
    assert.equal(got.model, 'openai/gpt-4o');
  } finally {
    await ctx.motors.disconnect();
    ctx.server.closeAllConnections?.();
    ctx.server.close();
    try { fs.unlinkSync(tmpAi); } catch {}
  }
});

test('3D pose estimation round-trip, gravity tilt fallback, and /api/pose/reset', async () => {
  const cfg = defaultRobotConfig();
  const targetPose = { x: 45, y: -30, z: 180 };
  const lengths = computeCableLengths(cfg, targetPose);
  const est = estimatePoseFromLengths(cfg, lengths, cfg.homePosMm);
  assert.ok(Math.abs(est.x - targetPose.x) < 2.5);
  assert.ok(Math.abs(est.y - targetPose.y) < 2.5);
  assert.ok(Math.abs(est.z - targetPose.z) < 2.5);

  const ctx = createRigServer({ mock: true });
  await ctx.motors.connect(null, true);
  await new Promise((resolve) => ctx.server.listen(0, '127.0.0.1', resolve));
  const { port } = ctx.server.address();

  try {
    const accelImu = ctx.scripts.updateImu({ alpha: 0, beta: 0, gamma: 0, ax: 0, ay: 4.9, az: 8.49, gx: 0, gy: 0, gz: 0 });
    assert.equal(accelImu.sensorSource, 'accel+gyro');
    assert.ok(accelImu.pitch > 25 && accelImu.pitch < 35, `expected ~30 deg pitch from gravity, got ${accelImu.pitch}`);

    const statusRes = await fetch(`http://127.0.0.1:${port}/api/status`);
    const status = await statusRes.json();
    assert.ok(status.pose && Number.isFinite(status.pose.z));

    const resetRes = await fetch(`http://127.0.0.1:${port}/api/pose/reset`, { method: 'POST' });
    assert.equal(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assert.equal(resetBody.pose.x, cfg.homePosMm.x);
    assert.equal(resetBody.pose.y, cfg.homePosMm.y);
    assert.equal(resetBody.pose.z, cfg.homePosMm.z);
  } finally {
    await ctx.motors.disconnect();
    ctx.server.closeAllConnections?.();
    ctx.server.close();
  }
});

test('Pure Z-plane leveling keeps zero net cable winding and respects windSign', () => {
  const pulleys = [
    { motor: 1, windSign: 1 },
    { motor: 2, windSign: 1 },
    { motor: 3, windSign: 1 },
    { motor: 4, windSign: -1 },
  ];
  const map = [
    { motor: 1, dPitch: -1.75, dRoll: -3.91, windSign: 1 },
    { motor: 2, dPitch: 1.30, dRoll: -0.15, windSign: 1 },
    { motor: 3, dPitch: -1.60, dRoll: 3.33, windSign: 1 },
    { motor: 4, dPitch: -1.94, dRoll: -0.06, windSign: -1 },
  ];

  // Pitch-only error: net winding sum (windSign_i * rpm_i) must be ~0 (no Z/XY drift), capped at 5 RPM
  const pitchRpms = computePureTiltRpms(8, 0, map, pulleys, 0.65, 5);
  const pitchWindSum = pitchRpms.reduce((acc, r, i) => acc + r * pulleys[i].windSign, 0);
  assert.ok(Math.abs(pitchWindSum) < 0.1, `expected ~0 net winding, got ${pitchWindSum}`);
  assert.ok(pitchRpms.every((r) => Math.abs(r) <= 5));
  // M4 has windSign -1 while M2 has windSign +1; both are front (+Y) so their motor RPMs must have opposite signs
  assert.ok(Math.sign(pitchRpms[1]) !== Math.sign(pitchRpms[3]));

  // Roll-only error: net winding sum ~0, M1 (+X) and M3 (-X) dominate while front/back stay balanced
  const rollRpms = computePureTiltRpms(0, 8, map, pulleys, 0.65, 5);
  const rollWindSum = rollRpms.reduce((acc, r, i) => acc + r * pulleys[i].windSign, 0);
  assert.ok(Math.abs(rollWindSum) < 0.1, `expected ~0 net winding, got ${rollWindSum}`);
  assert.ok(rollRpms.every((r) => Math.abs(r) <= 5));
});
