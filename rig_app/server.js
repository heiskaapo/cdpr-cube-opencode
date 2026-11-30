'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const { upgradeWebSocket } = require('./ws');
const { MotorController, listSerialPorts } = require('./motors');
const { ScriptRunner, computePureTiltRpms } = require('./scripts');
const { RobotConfigStore, computeCartesianRpms, computeCableLengths, estimatePoseFromLengths } = require('./kinematics');
const {
  getPublicOpenRouterConfig,
  saveOpenRouterConfig,
  fetchOpenRouterModels,
} = require('./openrouter');

const PUBLIC_DIR = path.join(__dirname, 'public');
const TUNNEL_URL_FILE = path.join(__dirname, '.tunnel_url');

function readSavedTunnelUrl() {
  try {
    if (fs.existsSync(TUNNEL_URL_FILE)) {
      const val = fs.readFileSync(TUNNEL_URL_FILE, 'utf8').trim();
      if (/^https:\/\//i.test(val)) return val;
    }
  } catch {}
  return null;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function parseArgs(argv) {
  const opts = { port: 8780, host: '0.0.0.0', mock: false, tunnel: null };
  for (const arg of argv) {
    if (arg.startsWith('--port=')) opts.port = Number(arg.slice(7));
    else if (arg.startsWith('--host=')) opts.host = arg.slice(7);
    else if (arg.startsWith('--max-rpm=')) {
      opts.maxRpm = Number(arg.slice(10));
      if (!Number.isFinite(opts.maxRpm) || opts.maxRpm < 1) throw new Error('--max-rpm must be at least 1.');
    }
    else if (arg === '--mock') opts.mock = true;
    else if (arg === '--tunnel') opts.tunnel = 'auto';
    else if (arg.startsWith('--tunnel=')) opts.tunnel = arg.slice(9);
  }
  return opts;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function createRigServer(opts = {}) {
  const savedConfig = opts.configStore ?? new RobotConfigStore();
  const capConfig = (cfg) => ({ ...cfg, maxMotorRpm: Math.min(cfg.maxMotorRpm, opts.maxRpm) });
  const configStore = opts.maxRpm == null ? savedConfig : {
    get: () => capConfig(savedConfig.get()),
    update: (patch) => capConfig(savedConfig.update(patch)),
  };
  const initialCfg = configStore.get();
  const motors = opts.motors ?? new MotorController({
    mock: opts.mock,
    maxRpm: initialCfg.maxMotorRpm,
    motorDirs: initialCfg.pulleys.map((p) => p.windSign),
  });
  motors.setMaxRpm(initialCfg.maxMotorRpm);
  motors.setMotorDirs(initialCfg.pulleys.map((p) => p.windSign));
  const phones = new Set();
  const dashboards = new Set();
  let publicUrl = opts.publicUrl ?? readSavedTunnelUrl();
  let lastFrameMeta = { ts: 0, bytes: 0, mode: 'none' };
  let lastJpegFrame = null;
  let lastControllerImu = null;
  let tiltWatchdog = null;

  function applyTiltTarget(pitchDeg, rollDeg, requestedMaxRpm = null, requestedMode = 'auto') {
    const targetP = Math.max(-35, Math.min(35, Number(pitchDeg) || 0));
    const targetR = Math.max(-35, Math.min(35, Number(rollDeg) || 0));
    const imuFresh = Boolean(scripts.imu && Date.now() - scripts.imu.receivedAt < 2500);
    const effectiveMode =
      requestedMode === 'bench' || (requestedMode !== 'closed_loop' && !imuFresh) ? 'bench' : 'closed_loop';

    lastControllerImu = {
      pitchDeg: Number(targetP.toFixed(1)),
      rollDeg: Number(targetR.toFixed(1)),
      mode: effectiveMode,
      active: true,
      ts: Date.now(),
    };
    broadcastDashboards({ type: 'controller_imu', data: lastControllerImu });

    if (!motors.connected) throw new Error('Motors are not connected. Click Connect USB on laptop.');

    const cap = Math.min(
      Number(requestedMaxRpm) > 0 ? Number(requestedMaxRpm) : motors.maxRpmLimit,
      motors.maxRpmLimit
    );
    const map = scripts.profile?.motorMap || [
      { motor: 1, label: 'oikea-takana', dPitch: -1, dRoll: 1 },
      { motor: 2, label: 'oikea-edessä', dPitch: 1, dRoll: 1 },
      { motor: 3, label: 'vasen-takana', dPitch: -1, dRoll: -1 },
      { motor: 4, label: 'vasen-edessä', dPitch: 1, dRoll: -1 },
    ];
    const pulleys = configStore.get().pulleys;

    let cmdP = 0;
    let cmdR = 0;
    let gain = 0.65;

    if (effectiveMode === 'bench') {
      // Bench test (weight in cage, no rig phone): phone tilt directly drives differential rotation speed.
      const deadband = 4.0;
      const shape = (deg) => (Math.abs(deg) <= deadband ? 0 : Math.sign(deg) * (Math.abs(deg) - deadband));
      cmdP = -shape(targetP);
      cmdR = -shape(targetR);
      gain = cap / 28;
    } else {
      if (!scripts.imu) throw new Error('No rig-phone IMU data received yet.');
      const rigP = Number(scripts.imu.pitch) || 0;
      const rigR = Number(scripts.imu.roll) || 0;
      const errP = rigP - targetP;
      const errR = rigR - targetR;
      const deadband = 1.5;
      cmdP = Math.abs(errP) <= deadband ? 0 : errP;
      cmdR = Math.abs(errR) <= deadband ? 0 : errR;
    }

    if (cmdP === 0 && cmdR === 0) {
      motors.stopAll();
      return { rpms: [0, 0, 0, 0], mode: effectiveMode };
    }

    const rpms = computePureTiltRpms(cmdP, cmdR, map, pulleys, gain, cap);
    motors.setAllTargetsRpm(rpms);
    clearTimeout(tiltWatchdog);
    tiltWatchdog = setTimeout(() => {
      motors.stopAll();
    }, 600);
    tiltWatchdog.unref();
    return { rpms, mode: effectiveMode };
  }
  let pendingSnapshot = null;
  const localDashboards = new Set();

  const scripts = opts.scripts ?? new ScriptRunner(motors, {
    configStore,
    captureFrame: captureAiFrame,
    openRouterConfigPath: opts.openRouterConfigPath,
    visionAnalyzer: opts.visionAnalyzer,
  });

  function captureAiFrame(signal) {
    if (phones.size !== 1) throw new Error('Connect exactly one rig phone for AI alignment.');
    if (pendingSnapshot) throw new Error('A camera snapshot is already pending.');
    signal.throwIfAborted();
    const [phone] = phones;
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (error, jpeg) => {
        pendingSnapshot = null;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve({ jpeg, receivedAt: Date.now() });
      };
      const abort = () => finish(new Error('Snapshot cancelled.'));
      const timer = setTimeout(() => finish(new Error('No fresh camera screenshot. Reload the rig-phone page and check that its camera is streaming.')), 4000);
      pendingSnapshot = { id, phone, finish };
      signal.addEventListener('abort', abort, { once: true });
      phone.sendJson({ type: 'ai-snapshot-request', id });
    });
  }

  // Use the dashboard on the laptop for paid calls and their transcript, not
  // the public phone tunnel. The rest of this existing app is not authenticated.
  function isLocalDashboard(req, url) {
    const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
    return loopback.includes(req.socket.remoteAddress) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      (!req.headers.origin || req.headers.origin === url.origin) &&
      !req.headers['x-forwarded-for'] && !req.headers['cf-connecting-ip'];
  }

  const urlWatchTimer = setInterval(() => {
    const saved = readSavedTunnelUrl();
    if (saved && saved !== publicUrl) {
      publicUrl = saved;
      broadcastDashboards({ type: 'public_url', publicUrl });
    }
  }, 3000);
  urlWatchTimer.unref();
  let lastEstimatedPose = { ...initialCfg.homePosMm };
  let agentStopped = false;

  function getEstimatedPose(cfg = configStore.get()) {
    const baseLengths = computeCableLengths(cfg, cfg.homePosMm);
    const mmPerRev = Math.PI * (cfg.spoolDrumMm || 20);
    const stepsPerRev = motors.stepsPerRev || 1600;
    const currentLengths = baseLengths.map((baseL, i) => {
      const sign = cfg.pulleys[i]?.windSign === -1 ? -1 : 1;
      const pulses = motors.totalPulses?.[i] || 0;
      const deltaL = -sign * (pulses / stepsPerRev) * mmPerRev;
      return Math.max(15, baseL + deltaL);
    });
    lastEstimatedPose = estimatePoseFromLengths(cfg, currentLengths, lastEstimatedPose);
    return {
      ...lastEstimatedPose,
      cableLengthsMm: currentLengths.map((l) => Number(l.toFixed(1))),
    };
  }

  function broadcastDashboards(obj) {
    const text = JSON.stringify(obj);
    for (const client of dashboards) {
      if (client.isOpen) client.sendText(text);
    }
  }

  function broadcastDashboardsBinary(buf) {
    lastJpegFrame = buf;
    let sent = 0;
    for (const client of dashboards) {
      if (client.isOpen && client.bufferedAmount < 65536) {
        client.sendBinary(buf);
        sent += 1;
      }
    }
    if (sent === 0) {
      sendToPhone({ type: 'frame-ack' });
    }
  }

  function sendToPhone(obj) {
    const text = JSON.stringify(obj);
    for (const client of phones) {
      if (client.isOpen) client.sendText(text);
    }
  }

  function getOverview() {
    return {
      phoneConnected: phones.size > 0,
      phoneCount: phones.size,
      dashboardCount: dashboards.size,
      publicUrl,
      lastFrameMeta,
      robotConfig: configStore.get(),
      motors: motors.getStatus(),
      pose: getEstimatedPose(),
      scripts: scripts.getState(),
      imu: scripts.imu,
      agentStopped,
    };
  }

  motors.on('state', (state) => {
    broadcastDashboards({ type: 'motor_state', data: state });
    broadcastDashboards({ type: 'pose', data: getEstimatedPose() });
  });
  motors.on('log', (entry) => broadcastDashboards({ type: 'log', source: 'motors', ...entry }));
  scripts.on('state', (state) => broadcastDashboards({ type: 'script_state', data: state }));
  scripts.on('log', (entry) => broadcastDashboards({ type: 'log', source: 'scripts', ...entry }));
  scripts.on('done', (info) => {
    if (info.scriptId === 'ai_align' || info.scriptId === 'wire_tightness') return;
    broadcastDashboards({ type: 'script_done', data: info });
  });
  scripts.on('ai_session', (data) => {
    for (const client of localDashboards) {
      if (client.isOpen) client.sendJson({ type: 'ai_session', data });
    }
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    const sendJson = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };

    try {
      if (pathname.startsWith('/api/ai/') && !isLocalDashboard(req, url)) {
        return sendJson(403, { error: 'Open the laptop dashboard via localhost to use AI.' });
      }
      if (req.method === 'GET' && pathname === '/api/ai/session') {
        return sendJson(200, { session: scripts.aiSession });
      }
      if (req.method === 'GET' && pathname === '/api/ai/config') {
        return sendJson(200, getPublicOpenRouterConfig(opts.openRouterConfigPath));
      }
      if (req.method === 'POST' && pathname === '/api/ai/config') {
        const body = await readJsonBody(req);
        const saved = saveOpenRouterConfig(body, opts.openRouterConfigPath);
        broadcastDashboards({
          type: 'log',
          source: 'ai',
          level: 'sys',
          message: `AI model set to ${saved.model}${saved.hasApiKey ? '' : ' (no API key set)'}.`,
        });
        return sendJson(200, saved);
      }
      if (req.method === 'GET' && pathname === '/api/ai/models') {
        const force = url.searchParams.get('refresh') === '1';
        const visionOnly = url.searchParams.get('visionOnly') === '1';
        let models = await fetchOpenRouterModels({ force, configPath: opts.openRouterConfigPath });
        if (visionOnly) models = models.filter((m) => m.supportsVision);
        return sendJson(200, { count: models.length, models });
      }
      if (req.method === 'GET' && pathname === '/api/status') {
        return sendJson(200, getOverview());
      }
      if (req.method === 'GET' && pathname === '/api/camera.jpg') {
        if (!lastJpegFrame) {
          res.writeHead(404);
          return res.end('No frame yet');
        }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
        return res.end(lastJpegFrame);
      }
      if (req.method === 'GET' && pathname === '/api/config') {
        return sendJson(200, configStore.get());
      }
      if (req.method === 'POST' && pathname === '/api/maneuver/tilt') {
        const body = await readJsonBody(req);
        const resTilt = applyTiltTarget(body.pitchDeg, body.rollDeg, body.maxRpm, body.mode || 'auto');
        return sendJson(200, { rpms: resTilt.rpms, mode: resTilt.mode, motors: motors.getStatus() });
      }
      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        const updated = configStore.update(body);
        motors.setMaxRpm(updated.maxMotorRpm);
        motors.setMotorDirs(updated.pulleys.map((p) => p.windSign));
        broadcastDashboards({ type: 'robot_config', data: updated });
        broadcastDashboards({
          type: 'log',
          source: 'config',
          level: 'sys',
          message: `Saved robot config (max ${updated.maxLinearSpeedMmS} mm/s, cap ${updated.maxMotorRpm} RPM).`,
        });
        return sendJson(200, updated);
      }
      if (req.method === 'POST' && pathname === '/api/maneuver/cartesian') {
        const body = await readJsonBody(req);
        if (scripts.aiSession?.status === 'running') return sendJson(409, { error: 'Stop the AI session before moving the rig manually.' });
        const cfg = configStore.get();
        const rpms = computeCartesianRpms(cfg, body.dir, body.speedFraction ?? 1, getEstimatedPose(cfg));
        motors.setAllTargetsRpm(rpms);
        return sendJson(200, { rpms, motors: motors.getStatus(), pose: getEstimatedPose(cfg) });
      }
      if (req.method === 'POST' && pathname === '/api/pose/reset') {
        const cfg = configStore.get();
        lastEstimatedPose = { ...cfg.homePosMm };
        motors.resetOdometry();
        const pose = getEstimatedPose(cfg);
        broadcastDashboards({ type: 'pose', data: pose });
        return sendJson(200, { pose });
      }
      if (req.method === 'GET' && pathname === '/api/ports') {
        return sendJson(200, { ports: listSerialPorts() });
      }
      if (req.method === 'POST' && pathname === '/api/motors/connect') {
        const body = await readJsonBody(req);
        const status = await motors.connect(body.ports ?? null, Boolean(body.mock));
        return sendJson(200, status);
      }
      if (req.method === 'POST' && pathname === '/api/motors/disconnect') {
        scripts.abort();
        await motors.disconnect();
        return sendJson(200, motors.getStatus());
      }
      if (req.method === 'POST' && pathname === '/api/motors/stop') {
        scripts.abort();
        motors.stopAll();
        return sendJson(200, motors.getStatus());
      }
      if (req.method === 'POST' && pathname === '/api/agent/stop') {
        agentStopped = true;
        scripts.abort();
        motors.stopAll();
        broadcastDashboards({ type: 'agent_control', agentStopped: true });
        broadcastDashboards({ type: 'log', source: 'safety', level: 'err', message: 'AI / external app control STOPPED by user; all motors halted.' });
        return sendJson(200, { agentStopped: true, motors: motors.getStatus() });
      }
      if (req.method === 'POST' && pathname === '/api/agent/resume') {
        agentStopped = false;
        broadcastDashboards({ type: 'agent_control', agentStopped: false });
        broadcastDashboards({ type: 'log', source: 'safety', level: 'sys', message: 'AI / external app control re-enabled by user.' });
        return sendJson(200, { agentStopped: false });
      }
      if (req.method === 'POST' && pathname === '/api/motors/max-speed') {
        const body = await readJsonBody(req);
        const updated = configStore.update({ maxMotorRpm: Number(body.maxMotorRpm) });
        motors.setMaxRpm(updated.maxMotorRpm);
        broadcastDashboards({ type: 'robot_config', data: updated });
        broadcastDashboards({
          type: 'log',
          source: 'motors',
          level: 'sys',
          message: `Max motor speed limit set to ${updated.maxMotorRpm} RPM.`,
        });
        return sendJson(200, { maxMotorRpm: updated.maxMotorRpm, motors: motors.getStatus(), robotConfig: updated });
      }
      if (req.method === 'POST' && pathname === '/api/motors/config') {
        const body = await readJsonBody(req);
        motors.setStepConfig(Number(body.fullSteps), Number(body.microsteps));
        return sendJson(200, motors.getStatus());
      }
      if (req.method === 'POST' && pathname === '/api/motors/target') {
        const body = await readJsonBody(req);
        if (scripts.aiSession?.status === 'running') return sendJson(409, { error: 'Stop the AI session before moving the rig manually.' });
        if (Array.isArray(body.rpms)) {
          motors.setAllTargetsRpm(body.rpms);
        } else {
          motors.setTargetRpm(Number(body.motorIndex), Number(body.rpm));
        }
        return sendJson(200, motors.getStatus());
      }
      if (req.method === 'POST' && pathname === '/api/scripts/run') {
        const body = await readJsonBody(req);
        if (agentStopped) {
          return sendJson(403, { error: 'AI / script control is stopped by user. Click Resume AI to re-enable.' });
        }
        const state = scripts.getState();
        if (!state.scripts.some((s) => s.id === body.scriptId)) return sendJson(400, { error: 'Unknown script.' });
        if (state.running) return sendJson(409, { error: `Script "${state.activeScriptId}" is already running.` });
        const useVision = body.scriptId === 'ai_align' || (body.scriptId === 'wire_tightness' && body.params?.visionAlign !== false);
        if (useVision && !isLocalDashboard(req, url)) {
          return sendJson(403, { error: 'Start AI alignment from the local laptop dashboard.' });
        }
        if (useVision && phones.size !== 1) {
          return sendJson(409, { error: phones.size ? 'Close extra rig-phone pages so only one phone is connected.' :
            'No rig phone connected to this server. Open its /phone page and tap Start.' });
        }
        scripts.run(body.scriptId, body.params || {}).catch(() => {});
        return sendJson(202, { started: true, scriptId: body.scriptId, ...(useVision && { session: scripts.aiSession }) });
      }
      if (req.method === 'POST' && pathname === '/api/scripts/abort') {
        scripts.abort();
        return sendJson(200, scripts.getState());
      }
      if (req.method === 'POST' && pathname === '/api/imu/zero') {
        const zero = scripts.zeroImu();
        return sendJson(200, { zero });
      }

      // Serve static UI files
      let rel = pathname;
      if (rel === '/' || rel === '/dashboard') rel = '/index.html';
      else if (rel === '/phone' || rel === '/rig' || rel === '/operator') rel = '/phone.html';
      else if (rel === '/teleop' || rel === '/controller') rel = '/teleop.html';

      const safePath = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!safePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        return res.end('Forbidden');
      }

      if (fs.existsSync(safePath) && fs.statSync(safePath).isFile()) {
        const ext = path.extname(safePath);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(safePath).pipe(res);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (err) {
      sendJson(400, { error: err.message });
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    const role = url.searchParams.get('role') === 'phone' ? 'phone' : 'dashboard';
    let client;

    client = upgradeWebSocket(req, socket, head, {
      onMessage(payload, isBinary) {
        if (isBinary) {
          if (role === 'phone') {
            lastFrameMeta = { ts: Date.now(), bytes: payload.length, mode: 'relay' };
            broadcastDashboardsBinary(payload);
          }
          return;
        }

        let msg;
        try {
          msg = JSON.parse(payload);
        } catch {
          return;
        }

        if (role === 'phone') {
          if (msg.type === 'ai-snapshot') {
            const pending = pendingSnapshot;
            if (!pending || pending.phone !== client || pending.id !== msg.id) return;
            const jpeg = typeof msg.jpeg === 'string' && msg.jpeg.length <= 450000
              ? Buffer.from(msg.jpeg, 'base64') : null;
            if (jpeg?.length >= 16 && jpeg.readUInt16BE(0) === 0xffd8 && jpeg.readUInt16BE(jpeg.length - 2) === 0xffd9) {
              pending.finish(null, jpeg);
            } else {
              pending.finish(new Error('Rig-phone camera is not ready. Start streaming and keep the camera active.'));
            }
          } else if (msg.type === 'imu' && msg.data && phones.size === 1) {
            const normalized = scripts.updateImu(msg.data);
            broadcastDashboards({ type: 'imu', data: normalized });
          } else if (msg.type === 'phone-log' && msg.message) {
            broadcastDashboards({
              type: 'log',
              source: 'phone',
              level: msg.level || 'sys',
              message: String(msg.message).slice(0, 300),
            });
          } else if (
            msg.type === 'webrtc-offer' ||
            msg.type === 'webrtc-ice' ||
            msg.type === 'phone-status'
          ) {
            if (msg.type === 'phone-status' && msg.mode) {
              lastFrameMeta.mode = msg.mode;
              if (msg.mode === 'idle' && phones.size === 1) {
                scripts.resetImuStream();
                if (pendingSnapshot?.phone === client) pendingSnapshot.finish(new Error('Rig-phone streaming stopped.'));
                if (scripts.aiSession?.status === 'running') scripts.abort();
              }
            }
            broadcastDashboards(msg);
          }
        } else {
          if (
            msg.type === 'webrtc-answer' ||
            msg.type === 'webrtc-ice' ||
            msg.type === 'phone-command' ||
            msg.type === 'frame-ack'
          ) {
            sendToPhone(msg);
          } else if (msg.type === 'motor_targets' && Array.isArray(msg.rpms)) {
            try {
              if (scripts.aiSession?.status === 'running') throw new Error('Stop the AI session before moving the rig manually.');
              motors.setAllTargetsRpm(msg.rpms);
            } catch (err) {
              client.sendJson({ type: 'log', source: 'motors', level: 'err', message: err.message });
            }
          } else if (msg.type === 'cartesian_move' && msg.dir) {
            try {
              if (scripts.aiSession?.status === 'running') throw new Error('Stop the AI session before moving the rig manually.');
              const cfg = configStore.get();
              const rpms = computeCartesianRpms(cfg, msg.dir, msg.speedFraction ?? 1, getEstimatedPose(cfg));
              motors.setAllTargetsRpm(rpms);
            } catch (err) {
              client.sendJson({ type: 'log', source: 'motors', level: 'err', message: err.message });
            }
          } else if (msg.type === 'controller_imu') {
            lastControllerImu = {
              pitchDeg: Number((Number(msg.pitchDeg) || 0).toFixed(1)),
              rollDeg: Number((Number(msg.rollDeg) || 0).toFixed(1)),
              mode: msg.mode || 'idle',
              active: Boolean(msg.active),
              ts: Date.now(),
            };
            broadcastDashboards({ type: 'controller_imu', data: lastControllerImu });
          } else if (msg.type === 'tilt_target') {
            try {
              applyTiltTarget(msg.pitchDeg, msg.rollDeg, msg.maxRpm, msg.mode || 'auto');
            } catch (err) {
              client.sendJson({ type: 'log', source: 'motors', level: 'err', message: err.message });
            }
          } else if (msg.type === 'motor_stop' || msg.type === 'tilt_stop') {
            clearTimeout(tiltWatchdog);
            scripts.abort();
            motors.stopAll();
          }
        }
      },
      onClose() {
        if (role === 'phone') {
          phones.delete(client);
          scripts.resetImuStream();
          if (pendingSnapshot?.phone === client) pendingSnapshot.finish(new Error('Rig phone disconnected.'));
          if (scripts.aiSession?.status === 'running') scripts.abort();
          if (!phones.size) {
            lastJpegFrame = null;
            lastFrameMeta = { ts: 0, bytes: 0, mode: 'none' };
          }
          broadcastDashboards({ type: 'phone_presence', connected: phones.size > 0, count: phones.size });
        } else {
          dashboards.delete(client);
          localDashboards.delete(client);
        }
      },
    });

    if (!client) return;

    if (role === 'phone') {
      if (phones.size) {
        scripts.resetImuStream();
        if (scripts.aiSession?.status === 'running') scripts.abort();
      }
      phones.add(client);
      broadcastDashboards({ type: 'phone_presence', connected: true, count: phones.size });
      client.sendJson({ type: 'welcome', role: 'phone', dashboardCount: dashboards.size });
    } else {
      dashboards.add(client);
      if (isLocalDashboard(req, url)) {
        localDashboards.add(client);
        client.sendJson({ type: 'ai_session', data: scripts.aiSession });
      }
      client.sendJson({ type: 'snapshot', data: getOverview() });
      if (lastJpegFrame && client.isOpen) {
        client.sendBinary(lastJpegFrame);
      }
      if (phones.size > 0) {
        sendToPhone({ type: 'phone-command', command: 'restart-webrtc' });
      }
    }
  });

  // Keep WebSocket connections alive through Cloudflare Quick Tunnels (prevents 100s idle drop)
  const pingInterval = setInterval(() => {
    for (const c of phones) {
      if (c.isOpen) c.ping();
    }
    for (const c of dashboards) {
      if (c.isOpen) c.ping();
    }
  }, 20000);
  if (typeof pingInterval.unref === 'function') pingInterval.unref();
  server.on('close', () => {
    clearInterval(pingInterval);
    clearInterval(urlWatchTimer);
    scripts.abort();
  });

  return {
    server,
    motors,
    scripts,
    configStore,
    setPublicUrl(url) {
      publicUrl = url;
      broadcastDashboards({ type: 'public_url', publicUrl });
    },
  };
}

function stripAnsi(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

function findCloudflaredBin() {
  const candidates = [
    path.join(process.env.USERPROFILE || '', '.local', 'bin', 'cloudflared.exe'),
    'cloudflared',
  ];
  for (const bin of candidates) {
    if (bin.includes(path.sep) && fs.existsSync(bin)) return bin;
  }
  return null;
}

function startTunnel(mode, port, onUrl) {
  let effectiveMode = mode;
  let cloudflaredBin = findCloudflaredBin();
  if (effectiveMode === 'auto') {
    effectiveMode = cloudflaredBin ? 'cloudflared' : 'ssh';
  }
  if (effectiveMode === 'cloudflared' && !cloudflaredBin) {
    cloudflaredBin = 'cloudflared';
  }

  let proc = null;
  let stopped = false;
  let reported = null;

  const launch = () => {
    if (stopped) return;
    if (effectiveMode === 'cloudflared') {
      proc = spawn(cloudflaredBin, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } else if (effectiveMode === 'pinggy') {
      proc = spawn(
        'ssh',
        ['-p', '443', '-T', '-o', 'StrictHostKeyChecking=no', '-o', 'ServerAliveInterval=30', `-R0:127.0.0.1:${port}`, 'a.pinggy.io'],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
    } else {
      proc = spawn(
        'ssh',
        ['-T', '-o', 'StrictHostKeyChecking=no', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-R', `80:127.0.0.1:${port}`, 'nokey@localhost.run'],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
    }

    const scan = (chunk) => {
      const text = stripAnsi(chunk.toString('utf8'));
      const match = text.match(/https:\/\/[a-z0-9.-]+\.(?:trycloudflare\.com|lhr\.life|pinggy\.link|a\.free\.pinggy\.link|ngrok-free\.app)/i);
      if (match && match[0] !== reported) {
        reported = match[0];
        onUrl(reported, effectiveMode);
      }
    };

    proc.stdout.on('data', scan);
    proc.stderr.on('data', scan);
    proc.on('error', (err) => {
      console.error(`[tunnel] failed to start (${effectiveMode}): ${err.message}`);
    });
    proc.on('exit', () => {
      if (!stopped) {
        setTimeout(launch, 2500).unref();
      }
    });
  };

  launch();
  return {
    kill() {
      stopped = true;
      try { proc?.kill(); } catch {}
    },
  };
}

if (require.main === module) {
  const opts = parseArgs(process.argv.slice(2));
  const ctx = createRigServer(opts);
  let tunnelProc = null;

  ctx.server.listen(opts.port, opts.host, async () => {
    console.log(`CDPR Rig App running:`);
    console.log(`  Laptop Dashboard : http://127.0.0.1:${opts.port}/`);
    console.log(`  Rig-Phone WebApp : http://127.0.0.1:${opts.port}/phone`);

    if (opts.mock) {
      await ctx.motors.connect(null, true);
      console.log(`  Motor Mode       : MOCK (simulated 4 motors)`);
    }

    if (opts.tunnel) {
      const mode = opts.tunnel;
      console.log(`  Public Tunnel    : starting (${mode})...`);
      tunnelProc = startTunnel(mode, opts.port, (url, activeMode) => {
        ctx.setPublicUrl(url);
        console.log(`  Public Tunnel    : active (${activeMode})`);
        console.log(`  Public Web URL   : ${url}`);
        console.log(`  Public Phone URL : ${url}/phone`);
      });
    }
  });

  const shutdown = async () => {
    try { tunnelProc?.kill(); } catch {}
    ctx.scripts.abort();
    await ctx.motors.disconnect();
    ctx.server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createRigServer, parseArgs };
