'use strict';

/**
 * Persistent CDPR Phone Connection Hub (`cdpr-hub`)
 *
 * Keeps the phone camera, gyroscope/IMU, Cloudflare HTTPS tunnel, `/cam` 3D viewer,
 * and `/api/*` vision/calibration endpoints alive PERMANENTLY in their own process.
 *
 * Restart or update `cdpr` (kinematics_cli.js) or `cdpr-learn` (box_learner.js)
 * as often as you want — the phone connection NEVER drops!
 */

const { PhoneImuBridge, renderQrTerminal } = require('./phone_imu_bridge');

const PORT = Number(process.env.CDPR_IMU_PORT || 8789);
const NO_TUNNEL = process.argv.includes('--no-tunnel') || process.env.NO_TUNNEL === '1';
const OPEN_VIEWER = process.argv.includes('--open');

async function main() {
  const bridge = new PhoneImuBridge(PORT, { enableTunnel: !NO_TUNNEL });
  const ok = await bridge.start();
  if (!ok) {
    console.error(`Failed to bind phone hub on port ${PORT}.`);
    process.exit(1);
  }
  const snap = bridge.getSnapshot();
  console.log(`CDPR Phone Hub running permanently on port ${bridge.port}`);
  console.log(`  WLAN phone URL:  ${snap.localUrl}`);
  console.log(`  3D + Cam viewer: ${snap.camViewerUrl}`);
  console.log(`  Waiting for Cloudflare HTTPS tunnel...`);

  if (OPEN_VIEWER) bridge.openCameraWindow();

  let printedTunnel = false;
  const check = setInterval(() => {
    const s = bridge.getSnapshot();
    if (!printedTunnel && s.tunnelUrl) {
      printedTunnel = true;
      try { console.log(renderQrTerminal(s.tunnelUrl).join('\n')); } catch {}
      console.log(`  HTTPS phone URL: ${s.tunnelUrl}`);
    }
  }, 500);

  const shutdown = () => {
    clearInterval(check);
    bridge.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
