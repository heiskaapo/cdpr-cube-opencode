'use strict';

// CLI driver for Direct-From-Motor 3D Spatial Calibration (no hooks assumed).
// Talks to the running CDPR 3D Pilot Game server on http://127.0.0.1:8785.

const BASE = process.env.GAME_URL || 'http://127.0.0.1:8785';

function parseArgs(argv) {
  const opts = { pullMm: 12, rpm: 45, cycles: 3 };
  for (const a of argv) {
    if (a.startsWith('--pull=')) opts.pullMm = Number(a.slice(7)) || 12;
    else if (a.startsWith('--rpm=')) opts.rpm = Number(a.slice(6)) || 45;
    else if (a.startsWith('--cycles=')) opts.cycles = Number(a.slice(9)) || 3;
  }
  return opts;
}

async function getJson(url) {
  const res = await fetch(url);
  return res.json();
}

async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let st;
  try {
    st = await getJson(`${BASE}/api/state`);
  } catch {
    console.error(`Error: CDPR 3D Pilot Game server is not running at ${BASE}. Start it with: cdpr-game`);
    process.exit(1);
  }

  if (!st.rig.connected) {
    console.log('Motors not connected yet — connecting & locking all 8 motors...');
    await postJson(`${BASE}/api/rig/connect`);
    for (let i = 0; i < 15; i++) {
      await sleep(600);
      st = await getJson(`${BASE}/api/state`);
      if (st.rig.connected) break;
    }
    if (!st.rig.connected) {
      console.error(`Failed to connect motors: ${st.rig.error || 'timeout'}`);
      process.exit(1);
    }
  }

  if (!st.phone.imuOnline) {
    const url = st.tunnelUrl ? `${st.tunnelUrl}/phone` : `${st.lanUrl}/phone`;
    console.log(`Waiting for phone IMU stream... Open ${url} on your phone and tap Start Camera + IMU.`);
    while (true) {
      await sleep(800);
      st = await getJson(`${BASE}/api/state`);
      if (st.phone.imuOnline) break;
    }
  }

  console.log(`Connected: ${st.motors.length} motors HELD · Phone IMU ${st.phone.sampleRateHz} Hz`);
  console.log(`Starting direct-spool 3D calibration (${opts.pullMm} mm out-and-back × ${opts.cycles} cycles @ ${opts.rpm} RPM)...`);
  await postJson(`${BASE}/api/calibrate`, opts);

  let lastMsg = '';
  while (true) {
    await sleep(500);
    st = await getJson(`${BASE}/api/state`);
    if (st.pilot.status !== lastMsg) {
      lastMsg = st.pilot.status;
      console.log(`  ${lastMsg}`);
    }
    if (!st.cal.running && (st.cal.stage === 'done' || st.cal.stage === 'error')) break;
  }

  if (st.cal.stage !== 'done' || !st.cal.summary) {
    console.error('Calibration did not complete.');
    process.exit(1);
  }

  console.log('\n=== Measured Direct-Spool 3D Motor Positions (mm, cube center = [0, 0, 270]) ===');
  for (const id of Object.keys(st.cal.summary.motors).map(Number).sort((a, b) => a - b)) {
    const r = st.cal.summary.motors[id];
    const [x, y, z] = r.anchorMm;
    const [ux, uy, uz] = r.unit;
    console.log(
      `  M${id} [${r.label.padEnd(6)}]  Anchor=(${String(x).padStart(4)}, ${String(y).padStart(4)}, ${String(z).padStart(3)}) mm  ` +
      `Dir=(${ux.toFixed(2)}, ${uy.toFixed(2)}, ${uz.toFixed(2)})  Peak=${r.peakAccel} m/s²  Repeat=${r.consistencyPct}%`
    );
  }

  console.log('\n=== Closed-Loop 3-Axis Flight Verification ===');
  for (const ax of ['X', 'Y', 'Z']) {
    const t = st.cal.summary.axisTest[ax];
    if (!t) continue;
    console.log(`  Axis +${ax}: error = ${t.errorDeg}°  measured=(${t.measured.join(', ')})  peak=${t.peakAccel} m/s²`);
  }
  console.log('\nSaved to motor_cli/boards.json and applied live to CDPR 3D Pilot Arena!');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
