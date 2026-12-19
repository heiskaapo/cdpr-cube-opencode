# CDPR Calibration, Homing & Tension Specification

Captured on 2026-12-19 via operator alignment (`/grill-me`). Defines the physical ground truth, operational requirements, and known codebase gaps for spatial localization, autonomous homing, and skip-based cable tensioning on the 8-cable CDPR Cube (`motor_cli/`).

## Rail identification (operator update, 2026-12-19)

Physical order along the mounted phone, from back to front:

1. Back end beam, beyond the camera-side marked rail.
2. Plus (+) rail, on the rear camera end of the phone.
3. Minus (-) rail, on the charging port end of the phone.
4. Front beam, beyond the charging-port-side marked rail.

The [reference photo](rail_reference_20261219_162842.jpg) shows a partial minus marking at the lower left. The plus mark is outside this crop. The order above comes from the operator. A cropped view can contain any subset of the beams. Do not assign identity from screen height alone or interpret + and - as coordinate signs. Exact mark coordinates and robot axis signs remain unverified. Keep this photo separate from calibrated home frames.

## 1. Spatial Location & Physical Geometry

- **Anchor geometry (confirmed):** Exact measured wire-exit points are fixed, zero-radius hooks/eyelets (`pulleyRadiusMm = 0`) at a `22.5 × 32 × 27 cm` span (`±112.5, ±160, 0 / 270 mm`) inside the `50 × 50 cm` 3030 aluminum frame, matching [robot_kinematics.json](robot_kinematics.json).
  - *Legacy mismatch:* `cdpr_sim/app.js` and `motor_cli/spatial_cal/server.js` still contain older `50 × 41.2 × 39 cm` coordinates.
- **Phone mounting & optics:** OnePlus 8 lies **flat (screen UP, rear main camera pointing straight DOWN `-Z` toward the desk)** with the phone's long axis along `Y` (`32 cm`).
- **Camera lens offset:** The rear main lens is **offset** toward one end of the phone rather than centered between the 4 cradle lugs (`±46, ±95, ±5 mm`).
- **Image-to-robot axis convention (`homing_frame.jpg`, `384 × 683` portrait):**
  - Left-to-right across the short `384 px` width runs along robot **`X`** (`+X` shifts the blue `+` mark horizontally).
  - Top-to-bottom across the long `683 px` height runs along robot **`Y`** (`+Y` shifts between the two visible horizontal aluminum beams).
  - *To verify during live testing:* An earlier note referred to the two visible rails as the `±X` rails running along `Y`, which conflicts with the portrait-axis mapping (`±Y` rails running along `X`). Confirm axis pair and sign with a single 1-tap `X`/`Y` jog before trusting automated signs.
- **Camera intrinsics & calibration:** Raise the phone camera stream resolution above `384 × 683`, and **auto-calibrate** lens offset and pixel-to-mm scale from controlled robot moves (no manual caliper measurements required).
- **Unverified / skipped mechanical assumptions:**
  - Cable stretch / creep under load
  - Multi-layer spool wrap radius build-up on the `Ø20 mm` drum (`drumRadiusMm = 10`)
  - Center-of-mass asymmetry (e.g., phone camera bump)
  - Presence/drag of any hanging USB cable

## 2. Autonomous Homing Procedure

- **Startup state:** Arbitrary unknown pose—including **resting flat on the desk**, off-center, or tilted—with **zero manual prep**.
- **Blind lift-off from desk:** Keep all 8 cables held and slowly raise all 4 `TOP` cables while paying out all 4 `BOT` cables at an equal rate until the bottom 3030 rails enter camera view.
- **Allowed visual references:** Strictly the existing rig—bare 3030 aluminum rails and the existing plus and minus markings. **No** extra sharpie/tape marks, **no** printed fiducial tags (ArUco/AprilTag), and **no** added electronics/sensors.
- **Target accuracy:** **`±1–2 mm`** position and **`< 0.5°`** orientation.
- **Reference image caveat:** The current `homing_frame.jpg` (captured `2026-12-18T21:59:15Z`) is **not** true physical Home—it came from a failed `H` run that ended at `rollDeg: 5.94`, `pitchDeg: 1.78`, `widthPx: 0`, and `cross.ok: false` (`homing_target.json` / `calibration_report.json`).

## 3. Skip-Based Tension Adjusting

- **Core rule (no current sensing):** Do **not** use TMC2209 StallGuard4 or motor current readings. Reel each cable tight until the NEMA 17 physically **skips steps**—this works uniformly across all 8 motors, including non-UART Board 2 (`COM13`: `M3=BOT_FR` at `1/8`, `M4=TOP_FR` at `1/32`).
- **Torque level & mechanical margin:** Use **full normal running torque** when pulling to skip. The rig (fishing line, knots, `Ø20 mm` D-shaft spools, and 3D-printed cradle) safely withstands NEMA 17 stall torque.
- **Skip detection method:** Use OnePlus 8 **camera motion plateau + IMU together**—detecting when the beam/`+` mark and gyro stop advancing despite commanded reel-in, combined with a vibration/snap check. No microphone permission required.
- **Sequencing & runtime policy:**
  - At startup (and after homing), run **short iterative rounds** across all 8 cables until every cable hits skip (avoids dragging the cradle heavily toward a single corner).
  - During normal motion, rely on calibrated IK + learned reeling correction (`cdpr-learn`), and trigger automatic re-tensioning if IMU/camera detects slack.

## 4. Known Gaps to Address in Code

| Area | Current Code Behavior | Required Update |
| --- | --- | --- |
| Downward camera mapping (`auto_calibrate.js`) | Maps beam `centerY` → `Z`, `angleDeg` → `Roll`, `crossX` → `X` | Camera points `-Z`: decouple `centerY` → **`Y` + `Pitch`**, `crossX` → **`X` + `Roll`**, and use **beam width + inter-rail pixel gap** → **`Z`** |
| Camera resolution & detector reliability (`phone.html`, `spatial_viewer/index.html`) | `384 × 683` compressed MJPEG; lost lock (`widthPx: 0`, `cross.ok: false`) in last `H` run | Increase stream resolution and harden sub-pixel rail-edge + blue `+` tracking across tilt/lighting changes |
| Desk recovery (`auto_calibrate.js`, `kinematics_cli.js`) | Assumes near-center startup (`[0, 0, 132.5]`) and small `±18–20 mm` nudges | Add held 8-cable lift (`TOP` up / `BOT` out equally) until both rails enter view before tensioning/homing |
| Tension detection (`auto_calibrate.js`, `tension_cli.js`) | Reaction-score trim capped at `+10 mm` (or StallGuard4 in `tension_cli.js`) | Replace with iterative pull-to-skip rounds using camera motion plateau + IMU snap/stall sensing at normal torque |
| Legacy geometry (`cdpr_sim/app.js`, `spatial_cal/server.js`) | Still holds `50 × 41.2 × 39 cm` coordinates | Align with `22.5 × 32 × 27 cm` if/when those tools are updated |
