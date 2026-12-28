'use strict';

// Isolated Operational Motor Worker for Gemini Live Agent.
// Sole owner of rig.js, cdpr_kinematics.js, xiao_boards.js, boards.json, and
// the 4 XIAO USB serial bridges.

const {
  Rig, clamp,
  MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S,
} = require('./rig');

const args = process.argv.slice(2);
const SIM = !args.includes('--live');
const rig = new Rig({ sim: SIM });

let activeCtrl = null;
let closing = false;

function sendMsg(msg) {
  if (typeof process.send === 'function' && process.connected) {
    try { process.send(msg); } catch {}
  }
}

function pushStatus() {
  try {
    sendMsg({ type: 'status', status: rig.status() });
  } catch {}
}

function getGeometry() {
  return {
    frame: rig.kinCfg.frame,
    endEffector: rig.kinCfg.endEffector,
    pulleys: rig.kinCfg.pulleys,
    bounds: rig.kinCfg.bounds,
    homePos: rig.homePos,
  };
}

async function handleRequest(method, params = {}) {
  switch (method) {
    case 'status':
      return rig.status();
    case 'geometry':
      return getGeometry();
    case 'reloadConfig': {
      const out = rig.reloadConfig();
      pushStatus();
      return out;
    }
    case 'zeroHome': {
      const out = rig.zeroHome();
      pushStatus();
      return out;
    }
    case 'syncPose': {
      const out = rig.syncPoseAtCurrentCables(params.pos, params.rot, { markHomed: Boolean(params.markHomed) });
      pushStatus();
      return out;
    }
    case 'applyCalibratedLengths': {
      const out = rig.applyCalibratedLengths(params.lengthsByPulley, { markHomed: params.markHomed !== false });
      pushStatus();
      return out;
    }
    case 'holdAll': {
      const out = await rig.holdAll(Boolean(params.on));
      pushStatus();
      return out;
    }
    case 'holdMotors': {
      const out = await rig.holdMotors(params.holdByMotorId || {});
      pushStatus();
      return out;
    }
    case 'readStallGuard': {
      const out = await rig.readStallGuard({
        motorId: params.motorId ?? null,
        resetPeak: Boolean(params.resetPeak),
      });
      pushStatus();
      return out;
    }
    case 'microWiggleSense': {
      const out = await rig.microWiggleSense({
        steps: params.steps ?? 12,
        rateHz: params.rateHz ?? 600,
      });
      pushStatus();
      return out;
    }
    case 'resetSgPeaks': {
      const out = rig.resetSgPeaks(params.motorId ?? null);
      pushStatus();
      return { motors: out };
    }
    case 'freeze': {
      if (activeCtrl) { try { activeCtrl.abort(); } catch {} }
      const out = rig.freeze(Boolean(params.release));
      pushStatus();
      return out;
    }
    case 'cancel': {
      if (activeCtrl) { try { activeCtrl.abort(); } catch {} }
      rig.stopMotion();
      pushStatus();
      return { cancelled: true };
    }
    case 'moveTo': {
      const ctrl = new AbortController();
      activeCtrl = ctrl;
      try {
        const res = await rig.moveTo(params.pos, params.rot, {
          speedMmS: clamp(Number(params.speedMmS) || MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S),
          signal: ctrl.signal,
        });
        pushStatus();
        return res;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
        pushStatus();
      }
    }
    case 'moveToIk': {
      const ctrl = new AbortController();
      activeCtrl = ctrl;
      try {
        const res = await rig.moveToIk({
          targetPos: params.targetPos,
          targetRot: params.targetRot,
          startPos: params.startPos,
          startRot: params.startRot,
          startLengthsByPulley: params.startLengthsByPulley,
          extraSlackByPulley: params.extraSlackByPulley || null,
          speedMmS: clamp(Number(params.speedMmS) || 18, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S),
          signal: ctrl.signal,
        });
        pushStatus();
        return res;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
        pushStatus();
      }
    }
    case 'tighten': {
      const ctrl = new AbortController();
      activeCtrl = ctrl;
      try {
        const res = await rig.tighten(
          {
            motorId: params.motorId ?? null,
            amountMm: Number(params.amountMm),
            feedMmS: params.feedMmS != null ? Number(params.feedMmS) : undefined,
          },
          { signal: ctrl.signal }
        );
        pushStatus();
        return res;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
        pushStatus();
      }
    }
    case 'reelCables': {
      const ctrl = new AbortController();
      activeCtrl = ctrl;
      try {
        const res = await rig.reelMotorsMm(params.moves || [], {
          feedMmS: params.feedMmS != null ? Number(params.feedMmS) : undefined,
          sampleSg: Boolean(params.sampleSg),
          signal: ctrl.signal,
        });
        pushStatus();
        return res;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
        pushStatus();
      }
    }
    case 'liveLocalizeMove': {
      const ctrl = new AbortController();
      activeCtrl = ctrl;
      try {
        const res = await rig.liveLocalizeMove(params.specs || [], {
          feedMmS: params.feedMmS != null ? Number(params.feedMmS) : 8,
          signal: ctrl.signal,
        });
        pushStatus();
        return res;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
        pushStatus();
      }
    }
    case 'goHome': {
      const ctrl = new AbortController();
      activeCtrl = ctrl;
      try {
        const res = await rig.goHome({
          speedMmS: clamp(Number(params.speedMmS) || MOVE_DEFAULT_SPEED_MM_S, MOVE_MIN_SPEED_MM_S, MOVE_MAX_SPEED_MM_S),
          signal: ctrl.signal,
        });
        pushStatus();
        return res;
      } finally {
        if (activeCtrl === ctrl) activeCtrl = null;
        pushStatus();
      }
    }
    default:
      throw new Error(`unknown worker method: ${method}`);
  }
}

async function shutdown() {
  if (closing) return;
  closing = true;
  if (activeCtrl) { try { activeCtrl.abort(); } catch {} }
  try { rig.freeze(false); } catch {}
  try { await rig.close(); } catch {}
  process.exit(0);
}

process.on('message', async (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'shutdown') {
    await shutdown();
    return;
  }
  if (msg.type === 'freeze_now') {
    if (activeCtrl) { try { activeCtrl.abort(); } catch {} }
    try { rig.freeze(Boolean(msg.release)); } catch {}
    pushStatus();
    return;
  }
  if (msg.type === 'set_live_pause') {
    try { rig.setLiveMotorPause(msg.pauseMap || {}); } catch {}
    pushStatus();
    return;
  }
  if (msg.type === 'set_live_speed') {
    try { rig.setLiveFeedMmS(msg.feedMmS); } catch {}
    pushStatus();
    return;
  }
  if (msg.type === 'manual_dirs') {
    try { rig.setManualDirs(msg.dirs || {}, msg.feedMmS, msg.xyzDir || null, msg.startPose || null); } catch {}
    return;
  }
  if (msg.type === 'req') {
    try {
      const result = await handleRequest(msg.method, msg.params || {});
      sendMsg({ type: 'res', id: msg.id, ok: true, result });
    } catch (e) {
      sendMsg({
        type: 'res',
        id: msg.id,
        ok: false,
        aborted: Boolean(e && e.aborted),
        error: String((e && e.message) || e),
      });
    }
  }
});

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

(async () => {
  try {
    await rig.connect();
    const st = rig.status();
    sendMsg({ type: 'ready', pid: process.pid, status: st, geometry: getGeometry() });
    setInterval(pushStatus, 150).unref();
  } catch (e) {
    sendMsg({ type: 'fatal', error: String((e && e.message) || e) });
    try { await rig.close(); } catch {}
    process.exit(1);
  }
})();
