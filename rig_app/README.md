# CDPR Rig Web App (2-Layer Remote Control & Telemetry)

Zero-dependency Node.js application connecting:

1. **Layer 1 — Rig-Phone WebApp (`/phone`)**: Streams live camera video (WebRTC P2P with automatic WebSocket-JPEG relay fallback) and gyroscope/accelerometer telemetry (`DeviceOrientation` + `DeviceMotion`) to the laptop.
2. **Layer 2 — Laptop Dashboard (`/`)**: Displays the live rig-phone video with an artificial horizon HUD, real-time IMU charts, 4-motor coordinated maneuvering across both USB-connected XIAO boards (SAMD21 + RP2040), and IMU-driven configuration scripts.

## Quick Start (Local)

```powershell
node rig_app/server.js
```

- Laptop Dashboard: `http://127.0.0.1:8780/`
- Rig-Phone WebApp: `http://127.0.0.1:8780/phone`
- Add `--mock` to test without the 2 XIAO boards plugged in.
- Add `--host=127.0.0.1` to listen only on the laptop (also works with a local tunnel client).
- Add `--max-rpm=6` to enforce a 6 RPM ceiling for this server process, without changing the saved speed limit on startup.

## Accessing from Any Network (Public HTTPS Web Address)

Mobile browsers require **HTTPS** for camera (`getUserMedia`) and gyroscope/accelerometer (`DeviceMotion` / `DeviceOrientation`) access. To use the rig-phone and laptop dashboard from different networks via a public web address:

### Option A — Built-in Tunnel Flag

Uses `ssh` (built into Windows) via `localhost.run`, or `cloudflared` if installed:

```powershell
# Using built-in Windows OpenSSH:
node rig_app/server.js --tunnel

# Or using Cloudflare Quick Tunnel (if cloudflared is installed):
node rig_app/server.js --tunnel=cloudflared
```

When the tunnel connects, the server prints the public `https://...` URL and updates the **Rig-Phone Web Address** bar in the dashboard automatically. Open `https://<your-tunnel-url>/phone` on the rig phone and `https://<your-tunnel-url>/` (or `http://127.0.0.1:8780/`) on the laptop.

### Option B — Manual Tunnel

Run any HTTPS tunnel pointing at `127.0.0.1:8780`:

```powershell
cloudflared tunnel --url http://127.0.0.1:8780
```

The app's existing phone, telemetry, and motor routes are not authenticated. Do not expose them through an unrestricted public tunnel. Use a trusted, access-controlled HTTPS connection for the phone. Keep the dashboard on the laptop at `http://127.0.0.1:8780/` for AI settings, runs, and transcripts.

## AI Z-plane leveling and X–Y orientation

1. Reload `/phone`, tap **Start**, and grant camera and motion permissions. Use one phone, keep the page active, and aim at clearly visible cage rails. WebRTC, Auto, and JPEG relay all support AI screenshots.
2. On the laptop dashboard, open **AI** (or press **T**). Under **OpenRouter settings**, save an API key and select a vision-capable model. Environment variables `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` override saved settings if set.
3. Start with **Analyze only**. It sends a fresh JPEG and a short, timestamped IMU sample window, and does not require connected motors. The popup shows capture and analysis progress, the model's evidence summary, the result, and OpenRouter-reported USD cost for the current/last run. It does not show private reasoning or stream full video to OpenRouter. Unreported usage is marked as such; a cancelled request can still be billed.
4. Only after verifying the cable routing, calibration, winding signs, and safe load support, use **Align with motors**. The controller levels from absolute pitch/roll first, then uses camera-based yaw relative to the cage—not the phone's compass heading. It stops between bounded corrections (at most 350 ms and 5 RPM each, subject to the configured cap), and checks again before reporting success. Aligned means pitch and roll within 1.5° and a confident model yaw estimate within 3°. Results are estimates, not a precision calibration. **Stop session** or **STOP ALL** aborts the run. Firmware STOP releases holding torque, so never rely on the motors to hold an unsupported load during the procedure.

If Z is level but yaw is uncertain, make the cage reference clearer or try a different camera angle. Camera images with only symmetrical, unmarked rails may not be enough to distinguish a specific heading from the same heading rotated 90° or 180°. No position or lift correction is attempted by this workflow.

## Configuration Scripts

- **IMU Baseline & Zero**: Samples rig-phone orientation/acceleration for 2s, measures noise floor, and sets the zero-tilt reference.
- **Auto-Map Motors ↔ IMU**: Pulses M1–M4 one at a time while watching rig-phone tilt/acceleration and saves `rig_app/calibration_profile.json`.
- **Auto-Level Trim**: Closed-loop gentle trim using live pitch/roll and the saved motor-to-tilt map.
- **Wire Tightness & Vision XY Align**: Runs the cable response check before optional vision alignment. Skips vision alignment if a cable has insufficient IMU response. Use `visionAlign: false` for a cable check without OpenRouter.
- **Custom JSON Script**: Editable sequence of `zero_imu`, `set_motors`, `wait`, `wait_for_tilt`, and `stop` steps.

## Tests

```powershell
node --test rig_app/rig_app.test.js
```
