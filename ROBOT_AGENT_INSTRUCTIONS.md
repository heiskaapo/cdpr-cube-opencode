# CDPR Cube Robot — AI Agent Control & Voice Interface Instructions

This document gives an AI agent everything it needs to perceive, reason about, and safely maneuver the 4-cable CDPR (Cable-Driven Parallel Robot) cube rig using the rig phone's live camera stream, gyroscope/accelerometer telemetry, and the local Node.js control server (`http://127.0.0.1:8780`).

---

## 1. Physical Rig & Coordinate System

- **Frame:** 3030 aluminum extrusion cube (default `500 × 500 × 450 mm`), Ø20 mm motor spools (`~62.8 mm` cable per revolution), `200` full steps/rev × configurable microstepping (`8` or `16`).
- **Axes (looking from above):**
  - `+X`: right (`oikea`) · `-X`: left (`vasen`)
  - `+Y`: front (`edessä`) · `-Y`: back (`takana`)
  - `+Z`: up (shortening cables) · `-Z`: down (paying out cables)
- **Motors & USB XIAO Boards (`LIVE4` firmware, 500 ms hardware watchdog):**
  - **Board 1 (`COM11`, RP2040):** `M1 oikea-takana` (`+X, -Y`), `M2 oikea-edessä` (`+X, +Y`)
  - **Board 2 (`COM7`, RP2040):** `M3 vasen-takana` (`-X, -Y`), `M4 vasen-edessä` (`-X, +Y`)
  - Per-motor direction signs (`windSign: +1 | -1`) and upper-rail coordinates live in [`rig_app/robot_config.json`](rig_app/robot_config.json).

---

## 2. Perception & Actuation API (`http://127.0.0.1:8780`)

### Read Live State & Camera
- **`GET /api/status`** — Returns JSON with:
  - `phoneConnected`, `publicUrl`
  - `imu`: `{ pitch, roll, yaw, alpha, beta, gamma, ax, ay, az, gx, gy, gz, accelMag, receivedAt }`
  - `motors`: `{ connected, stopped, maxRpmLimit, boards, motors: [{ id, label, rpm, targetRpm }] }`
  - `robotConfig`: `{ frame, spoolDrumMm, maxLinearSpeedMmS, maxMotorRpm, homePosMm, pulleys }`
  - `scripts`: `{ running, activeScriptId, scripts, profile }`
- **`GET /api/camera.jpg`** — Returns the latest raw JPEG frame from the suspended rig phone (`Content-Type: image/jpeg`).

### Command Motion & Built-In Scripts
- **`POST /api/motors/stop`** — **Emergency STOP.** Immediately aborts any running script and stops all 4 motors.
- **`POST /api/motors/max-speed`** — Body: `{ "maxMotorRpm": 10 }`. Hard-clamps all manual, Cartesian, and script motor speeds.
- **`POST /api/maneuver/cartesian`** — Body: `{ "dir": { "x": 1, "y": 0, "z": 0 }, "speedFraction": 0.5 }`. Computes inverse-kinematics spool RPMs from the configured pulley coordinates while respecting `maxLinearSpeedMmS` and `maxMotorRpm`.
- **`POST /api/motors/target`** — Body: `{ "rpms": [m1, m2, m3, m4] }` or `{ "motorIndex": 0, "rpm": 5 }`.
- **`POST /api/scripts/run`** — Body: `{ "scriptId": "<id>", "params": { ... } }`:
  - `ai_align` (AI popup, hotkey `T` opens it): On-demand camera screenshots plus recent IMU samples. Defaults to `analyzeOnly: true`; `analyzeOnly: false` enables bounded corrections. Read current/last progress and cost at `GET /api/ai/session` from the local dashboard host.
  - `wire_tightness`: Pulses each motor to check IMU response, then attempts the same AI alignment only if all cables respond. Pass `visionAlign: false` to skip AI.
  - `home_phone`: Closed-loop Z-plane leveling (`0°` pitch, `0°` roll) + Y-axis yaw alignment (`0°` yaw) with divergence protection.
  - `imu_baseline`: Samples resting IMU for 2 s and updates zero reference.
  - `custom_sequence`: Runs a finite JSON step array (`zero_imu`, `set_motors`, `wait`, `wait_for_tilt`, `stop`).
- **`POST /api/config`** — Updates pulley positions, `windSign`, `maxLinearSpeedMmS`, or `maxMotorRpm`.

---

## 3. Mandatory Safety & Closed-Loop Rules for AI Agents

1. **Always check health before moving:** Call `GET /api/status` and verify `motors.connected === true` and `scripts.imuFresh === true`.
2. **Use short move–stop–observe pulses:** Never leave continuous motion running while waiting for an LLM/vision call. Pattern:
   1. Set a conservative cap (`POST /api/motors/max-speed` with `5–15 RPM`).
   2. Command a short move (`POST /api/maneuver/cartesian` or `/api/motors/target`) for `300–700 ms`.
   3. Call `POST /api/motors/stop` and wait `300 ms` for the phone to settle.
   4. Fetch `GET /api/camera.jpg` and `GET /api/status` (IMU) before deciding the next pulse.
3. **Keep the phone leveled:** If `|pitch| > 6°` or `|roll| > 6°`, run `home_phone` or apply balanced differential trim before further translation.
4. **Immediate voice/user override:** Any "stop", "halt", "freeze", or `Space`/`Esc` command MUST immediately call `POST /api/motors/stop` without waiting for model reasoning.
5. **OpenRouter credentials:** Stored locally in [`rig_app/openrouter.json`](rig_app/openrouter.json) (`"apiKey"`) or the `OPENROUTER_API_KEY` environment variable.

---

## 4. Recommended Tool Schema for an AI Voice Agent

Expose these minimal function-calling tools to the voice/multimodal model:

- `get_robot_state()` → `GET /api/status` + latest `/api/camera.jpg`
- `move_pulse(dx, dy, dz, duration_ms, speed_fraction)` → `POST /api/maneuver/cartesian`, sleep `min(duration_ms, 1200)`, then `POST /api/motors/stop`
- `level_and_align()` → `POST /api/scripts/run` with `scriptId: "home_phone"`
- `check_wires_and_vision_align()` → `POST /api/scripts/run` with `scriptId: "wire_tightness"`
- `set_max_speed(max_rpm)` → `POST /api/motors/max-speed`
- `emergency_stop()` → `POST /api/motors/stop`

---

## 5. Voice-Based Control Architecture Options

1. **Zero Extra Keys (OpenRouter + Browser Speech API — Recommended First Step):**
   - Use the browser's built-in `SpeechRecognition` (voice → text) and `speechSynthesis` (spoken confirmation) right inside the laptop dashboard, sending the transcript + `/api/camera.jpg` + `/api/status` to **OpenRouter** (`google/gemini-2.5-flash` or `openai/gpt-4o`) with tool calling. Works immediately with your existing OpenRouter key.
2. **Real-Time Conversational Voice + Live Video (Direct Live APIs):**
   - **OpenAI Realtime API (`gpt-4o-realtime-preview`)**: Excellent ultra-low-latency bidirectional voice + function calling over WebRTC/WebSocket; pair with `get_robot_state()` tool calls to feed camera frames & IMU. Requires a direct OpenAI API key (OpenRouter does not proxy Realtime WebRTC sessions).
   - **Google Gemini Live API (`gemini-2.5-flash-native-audio-preview`)**: Streams *both* live microphone audio *and* live camera JPEG frames natively over a single WebSocket with built-in function calling—ideal when you want the agent continuously watching the camera while you talk. Requires a direct Gemini API key.
