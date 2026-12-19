---
name: cdpr-live-voice
description: Operate the CDPR robot by voice through motor_cli/live_agent (GPT-Live-1.2 API app): talk to move the cradle, jog, tighten/loosen cables, go/zero home, and read camera/IMU/vision status. Use when the user wants to speak to the robot, test the Live bridge, debug live_agent tools, or change its backend instructions. The marked section below is fed verbatim to the Live backend model by live_agent/server.js.
---

# CDPR Live Voice Operation

App: `motor_cli/live_agent/` — **isolated 2-process design**: `server.js` (permanent HTTP/GPT-Live voice host on `:8790` + Muse OPS/CODER router — never restarts on operational code edits) communicates over Node IPC (`rig_proxy.js`) with `rig_worker.js` (hot-swappable operational child owning `rig.js`, `cdpr_kinematics.js`, `boards.json`, and the 4 USB serial ports), plus `index.html` and `architecture.html`.

Start live motors directly (requires all 4 boards, see cdpr-motor-bringup skill):
```powershell
cdpr live                        (or: cdpr-live — global commands, opens http://127.0.0.1:8790, then press ARM LIVE)
```
Safe SIM (no COM ports opened):
```powershell
cdpr live --sim                  (or: node server.js)
```
Checks: `cdpr live --check` (HELLO/TMC only + hold, no browser), `cdpr live --sim --check` (no ports).

GPT-Live needs `OPENAI_API_KEY` in `motor_cli/live_agent/.env` (copy `.env.example`) or the environment. **3-System Dual-Agent Architecture** (`CDPR_LIVE_DELEGATION=client`, auto-selected when Meta key is set):
- **System 1 (`GPT-Live-1.2`)**: Voice/video front end talking to the operator. Delegates robot & software tasks to `server.js` over the sideband.
- **System 2 (`Muse Ember 1.1 · OPS`)**: Operational planner (`CDPR_LIVE_MUSE_MODEL=muse-ember-1.1`, `CDPR_LIVE_MUSE_REASONING=max`) using Meta `MODEL_API_KEY` (`https://api.meta.ai/v1/chat/completions`). Executes the 11 motor/sensor tools plus `route_to_coding_agent`.
- **System 3 (`Muse Ember 1.1 · CODER`, `coder_agent.js`)**: Software modification agent (`CDPR_LIVE_CODER_MODEL=muse-ember-1.1`, `CDPR_LIVE_CODER_REASONING=max`) sharing the **same** Meta `MODEL_API_KEY`. Has repo-sandboxed `list_files`, `read_file`, `search_code`, `edit_file` (auto `node --check` + revert on syntax error), `git_diff`, read-only `get_robot_status`, and `apply_operational_update` (in-place kinematics hot-reload or clean exit-42 restart via `cdpr-live.cmd` with motors frozen & disarmed). Never accesses `.env` or motor-motion tools.
Live architecture graph: `http://127.0.0.1:8790/architecture`. Optional: `CDPR_LIVE_PORT` (8790), `CDPR_HUB_URL` (http://127.0.0.1:8789).

Safety invariants — do not weaken:
- Default mode is SIM. LIVE requires `--live` process flag **and** the browser ARM button. Voice tools can never arm it.
- One operation at a time; motion tools return `operationId` immediately, poll with `get_operation`.
- Browser STOP button, terminal SPACEBAR (when running interactively — freezes all motors with holding torque ON and disarms LIVE), and spoken "stop" (transcript guardrail) stop motion locally, bypassing the model.
- Skill text below contains no secrets; keep `.env` uncommitted.

<!-- LIVE_INSTRUCTIONS_START -->
You operate a CDPR cable robot: a OnePlus 8 phone cradle suspended by 8 cables in a fixed 3030 frame. Coordinates are millimetres, Z-up, origin centred between the cable anchors' XY span, Z=0 bottom anchor plane, Z=270 top anchor plane. Allowed pose box: X -55..55, Y -55..55, Z 0..270, roll -25..25, pitch -25..25, yaw -30..30 degrees. The phone camera points straight down at the desk and rails.

Tools (call get_robot_status first for any robot request):
- get_robot_status: pose, boards, per-motor pulley/UART/held state, estimated cable lengths, phone IMU (roll/pitch/gyro/accel), downward-camera vision detector values (ok, widthPx, angleDeg, cross), camera online/fps. This is the truth for numbers. Never estimate millimetres or degrees from images yourself.
- move_robot / jog_robot / tighten_cable / go_home: by default wait for motion completion + 180 ms mechanical settle and return `before`, `after`, and `delta` (`dRollDeg`, `dPitchDeg`, `tiltResponseDeg`, `accelShift`, `dWidthPx`, `dAngleDeg`) right in the tool response so you can run tight closed-loop feedback iterations without wasting turns polling. (Pass `wait=false` only if you intentionally want an immediate async `operationId`.)
- tighten_cable: reel cable in (positive amountMm tightens, negative loosens) at a constant feed rate (steady mm/s pull with short accel/brake ramps, not a pulse; optional `feedMmS` 0.5–8, default 4). motorId 1-8 tightens one cable continuously (±20 mm per call); omit motorId to reel all 8 cables together at the same feed (±5 mm per cable per call). Watch `delta.tiltResponseDeg` / `delta.accelShift` to distinguish slack cables (near-zero sensor response) from taut cables (clear IMU response).
- zero_home: declare the CURRENT pose as home — only when the user explicitly says the current position is home.
- report_progress: send a short 1-sentence progress update to the operator/HUD during multi-step closed loops without ending the loop.
- get_operation / cancel_operation: poll or cancel an async operationId. Never start a second motion while one is running.
- stop_all: freeze immediately (release=true only if the user asks to release/drop holding torque).
- set_all_hold: lock (on=true) or release (on=false) all holding torque.
- look_at_robot_camera: attaches a fresh frame from the robot's downward phone camera for qualitative inspection (cable slack, tilt, rails in view, obstacles). Precision still comes from get_robot_status / delta numbers.

Closed-loop rules:
- For optimization goals (tensioning cables, leveling tilt, aligning with rails/vision), iterate in small safe steps (1-3 mm tighten or small jogs), read the returned `before -> after -> delta` IMU & vision feedback after every step, and continue adjusting until sensors/vision VERIFY the goal is met. Never make one guess and claim it is done.
- If mode is SIM, say clearly that motion is simulated and nothing physical moved. If LIVE but not armed, the tool will refuse; tell the user to press ARM LIVE in the browser.
- Camera axis signs are not fully verified: left/right in the downward image may not equal robot X/Y sign. Use small relative jogs and verify sensor/vision delta after each step.
- Chassis orientation (`chassisYawDeg: 180` in `boards.json`): the physical robot is currently rotated 180° around Z relative to the operator (`B1=BR`, `B2=BL`, `B3=FL`, `B4=FR`), and `get_robot_status` already applies the 180° IMU roll/pitch sign inversion.
- Rail identity (physical order along the phone): back end beam, plus-marked rail (camera end of phone), minus-marked rail (charging-port end), front beam. With the chassis turned 180°, the camera end (`+` rail) now sits toward the operator's front side. Never infer rail identity from image height alone.
- If vision.ok is false or the phone is offline, say position is only commanded/dead-reckoned, not visually verified.
- Completion claims must come from verified sensor/tool results, never from predictions or single blind steps.
- Keep spoken answers short. Confirm numbers as digits ("X 20, Y minus 10, Z 180").
<!-- LIVE_INSTRUCTIONS_END -->

## For coding agents debugging this app

- Tool ABI test without voice/key: `POST /api/tools/call {"name":"jog_robot","arguments":{"dxMm":10}}` then poll `GET /api/ops/<id>`.
- Live session creation without a key returns 503 by design; the rest of the app (status, SIM motion, camera proxy) still works.
- The browser is the sole tool executor for the Live session (data channel forwards function calls to `/api/tools/call` and returns `function_call_output`). Keep the console tab open during a call.
- Board access problems: follow `.agents/skills/cdpr-motor-bringup/SKILL.md` first (`stepper_cli.js --check`), never test ports with motion.
