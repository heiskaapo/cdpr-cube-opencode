#!/usr/bin/env node
'use strict';

const {
  CableZeroCalibrator,
  DEFAULT_ZERO_ORDER,
  computeClearanceLengthMm,
  LAST_CAL_PATH,
} = require('./calibrator');
const { PULLEY_ORDER } = require('../cdpr_kinematics');

function parseArgs(argv) {
  const opts = {
    mode: null,       // 'check' | 'sim' | 'live'
    corner: null,
    ports: 'auto',
    pullRateHz: null,
    pullIrun: null,
    ihold: null,
    thresh: null,
    hookOffsetMm: null,
    tightenRounds: null,
    imuLevel: null,
    adaptiveSg: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--check') opts.mode = 'check';
    else if (a === '--sim') opts.mode = 'sim';
    else if (a === '--live') opts.mode = 'live';
    else if (a.startsWith('--ports=')) opts.ports = a.slice(8).toUpperCase();
    else if (a.startsWith('--corner=')) opts.corner = a.slice(9).toUpperCase();
    else if (a.startsWith('--rate=')) opts.pullRateHz = Number(a.slice(7));
    else if (a.startsWith('--irun=')) opts.pullIrun = Number(a.slice(7));
    else if (a.startsWith('--ihold=')) opts.ihold = Number(a.slice(8));
    else if (a.startsWith('--thresh=')) opts.thresh = Number(a.slice(9));
    else if (a.startsWith('--hook-offset=')) opts.hookOffsetMm = Number(a.slice(14));
    else if (a.startsWith('--tighten-rounds=')) opts.tightenRounds = Number(a.slice(17));
    else if (a === '--no-tighten') opts.tightenRounds = 0;
    else if (a === '--no-imu') opts.imuLevel = false;
    else if (a === '--no-adaptive') opts.adaptiveSg = false;
  }
  if (!opts.mode) opts.mode = 'check';
  return opts;
}

function printHelp() {
  console.log(`
CDPR 8-Cable Automatic StallGuard4 Zeroing, Centering & Leveling CLI

Usage:
  node calibrate_cli.js --check                  Safe zero-motion check of all 4 boards & 8 UART drivers
  node calibrate_cli.js --sim                    Full 8-cable simulated calibration dry-run (no motion)
  node calibrate_cli.js --live                   Run LIVE full 8-cable calibration, center, level & tighten
  node calibrate_cli.js --live --corner=BOT_FL   Test zeroing a single corner on LIVE hardware

Options:
  --ports=COM7,COM13,COM11,COM17   Override COM ports (default: auto via boards.json)
  --rate=650                       Pull step rate in Hz (default: 650 Hz ~ 25.5 mm/s)
  --irun=12                        Pull current 6..22 (default: 12)
  --ihold=16                       Holding current 8..24 (default: 16)
  --thresh=80                      Global SG_RESULT threshold override (default: per-motor boards.json)
  --hook-offset=0                  Cable length marked at hook contact in mm (default: 0)
  --tighten-rounds=2               Post-center StallGuard4 tighten rounds 0..3 (default: 2)
  --no-tighten                     Skip post-center tightening pass
  --no-imu                         Skip optional Phone Hub (:8789) IMU level check
  --no-adaptive                    Disable host adaptive SG drop detection (hardware threshold only)

During --live execution:
  Press [SPACE] or [Ctrl+C] at any moment for IMMEDIATE EMERGENCY STOP.
  After finishing, motors remain LOCKED holding the cradle centered until you press [Q] or [Ctrl+C].
`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const cal = new CableZeroCalibrator({
    sim: opts.mode === 'sim',
    ports: opts.ports === 'AUTO' ? 'auto' : opts.ports,
  });

  const patch = {};
  if (opts.pullRateHz != null) patch.pullRateHz = opts.pullRateHz;
  if (opts.pullIrun != null) patch.pullIrun = opts.pullIrun;
  if (opts.ihold != null) patch.ihold = opts.ihold;
  if (opts.hookOffsetMm != null) patch.hookOffsetMm = opts.hookOffsetMm;
  if (opts.tightenRounds != null) patch.tightenRounds = opts.tightenRounds;
  if (opts.imuLevel != null) patch.imuLevel = opts.imuLevel;
  if (opts.adaptiveSg != null) patch.adaptiveSg = opts.adaptiveSg;
  if (opts.thresh != null && Number.isFinite(opts.thresh)) {
    patch.sgThreshByCorner = Object.fromEntries(PULLEY_ORDER.map((c) => [c, opts.thresh]));
  }
  cal.updateConfig(patch);

  cal.on('log', (entry) => {
    const tag = entry.level === 'error' ? 'ERR ' : entry.level === 'warn' ? 'WARN' : entry.level === 'ok' ? ' OK ' : 'INFO';
    console.log(`[${entry.at.slice(11, 19)}] [${tag}] ${entry.msg}`);
  });

  if (opts.mode === 'check') {
    await cal.connect({ requireAllFour: false });
    console.log('\n=== Board & Motor Summary (Zero Motion) ===');
    for (const c of DEFAULT_ZERO_ORDER) {
      const cs = cal.state.cables[c];
      console.log(
        `  M${cs.motorId}  ${c.padEnd(7)}  Board ${cs.board} [${String(cs.port).padEnd(5)}] ch${cs.ch}  ` +
        `UART=${cs.uartOnline ? 'OK' : 'OFFLINE'}  1/${cs.mres}  reelDir=${cs.reelDir > 0 ? '+1' : '-1'}  ` +
        `sgThresh=${cs.sgThresh}  center=${cs.centerTargetMm} mm`
      );
    }
    console.log('\n=== Clearance Payout Matrix Preview (worst-case mm) ===');
    for (const target of ['BOT_FR', 'TOP_BL', 'TOP_FL']) {
      const parts = PULLEY_ORDER.filter((o) => o !== target)
        .map((o) => `${o}:${computeClearanceLengthMm(o, target, cal.kinCfg, cal.config)}`);
      console.log(`  Pulling ${target.padEnd(6)} -> ${parts.join('  ')}`);
    }
    console.log(`\nPhone IMU (:8789): ${cal.state.imu.online ? `ONLINE (roll=${cal.state.imu.rollDeg}°, pitch=${cal.state.imu.pitchDeg}°)` : 'offline (kinematic level mode)'}`);
    await cal.disconnect();
    return;
  }

  // Emergency stop key handling for live/sim CLI runs
  let exiting = false;
  const handleExit = async (estop) => {
    if (exiting) return;
    exiting = true;
    if (process.stdin.isTTY) {
      try { process.stdin.setRawMode(false); } catch {}
    }
    if (estop) await cal.emergencyStop().catch(() => {});
    await cal.disconnect().catch(() => {});
    process.exit(estop ? 1 : 0);
  };

  process.on('SIGINT', () => handleExit(true));
  process.on('SIGTERM', () => handleExit(true));

  if (opts.mode === 'live' && process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (key) => {
      if (key === ' ' || key === '\u0003') {
        console.log('\n!!! EMERGENCY STOP PRESSED !!!');
        handleExit(true);
      } else if ((key === 'q' || key === 'Q') && !cal.running) {
        console.log('\nReleasing all 8 motors and disconnecting...');
        handleExit(false);
      }
    });
  }

  try {
    await cal.connect({ requireAllFour: !opts.corner });
    if (opts.corner) {
      const res = await cal.runSingleCornerTest(opts.corner);
      console.log('\nSingle corner result:', JSON.stringify(res, null, 2));
    } else {
      const report = await cal.runFullCalibration();
      console.log('\n=== Final Calibrated Cable Table ===');
      for (const c of DEFAULT_ZERO_ORDER) {
        const cs = report.cables[c];
        console.log(
          `  M${cs.motorId}  ${c.padEnd(7)}  hookPull=${String(cs.pulledToHookMm).padStart(6)} mm  ` +
          `SG=${String(cs.sgTrip ?? '-').padStart(3)}/${cs.sgThresh} (base=${cs.sgBaseline ?? '-'})  ` +
          `len=${String(cs.lengthMm).padStart(6)} mm  target=${cs.centerTargetMm} mm  ` +
          `trim=${(cs.tightenTrimMm >= 0 ? '+' : '') + cs.tightenTrimMm.toFixed(1)} mm  ${cs.held ? 'HELD' : 'FREE'}`
        );
      }
      console.log(`\nSaved report -> ${LAST_CAL_PATH}`);
    }

    if (opts.mode === 'live') {
      console.log('\nAll 8 motors are LOCKED (HOLD ON) keeping the cradle centered, leveled & tight.');
      console.log('Press [Q] to release motors & exit, or [SPACE]/[Ctrl+C] for emergency stop.');
    } else {
      await cal.disconnect();
    }
  } catch (err) {
    console.error('\nCalibration error:', err.message);
    await handleExit(true);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
