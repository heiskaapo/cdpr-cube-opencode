# CDPR 04 · ESP32-CAM + STS3215 Finnish Tuna-Can Opener Cradle

[Open the offline 3D viewer](preview.html) in a browser from this checkout. Switch between **Head 1 · Tuna Opener** and **Head 2 · Proto Adapter**, scrub **Servo** (`0°–185°`) to animate Stage 1 score pop and Stage 2 lid peel-back, or toggle **Tuna Action**, **ESP32-CAM**, and **Explode**.

![ESP32-CAM Tuna-Can Opener Assembly](assembly.png)

## Hardware & FabLab Sourcing

- **Camera:** **AI-Thinker ESP32-CAM** (`40.5 × 27.0 × 4.5 mm`, Aalto FabLab Active Components Cabinet, **Section 1.5 Center-Center, Row 1, Col 3**). Drops into the rear bay with `22.86 mm` DIP pin-header trenches, rear Wi-Fi antenna/microSD cutout, unobstructed `22 × 22 mm` downward OV2640 lens aperture, and a tool-free printed `cam_clip` bar.
- **Optional IMU pad:** Right rear flank includes M2.5 mounting holes (`20.3 mm` pitch) for an **Adafruit STEMMA QT 6-axis IMU (`LSM6DSOX` / `LSM6DS3TR`)** (Active Components Cabinet, **Section 1.1 Upper Left, Row 10, Col 3–4**).
- **Actuator:** **Feetech STS3215** (SO-100/SO-101) with kit Ø20 mm round horn, centre M3 screw, and four M3×6 horn screws. No other metal fasteners are required.
- **Target can:** Standard Finnish **307×109 / 185 g Full-Aperture Easy-Open End (FA-EOE) ring-pull tuna can** (Ø85.5 mm double-seam chime rim, Ø83.0 mm body, Ø79.0 mm scored lid, ~40 mm height — e.g. Abba / Pirkka / Rainbow / John West).

![Two-stage pop-and-peel tuna can action](tuna_action.png)

## Architecture

- **Compact open-front CDPR deck (`104 × 136 mm`):** Replaces the 202 mm phone tray with a compact **8-cable lug pattern at `(±46, ±62, ±5) mm`** (fits Prusa MK4 and Prusa MINI beds, cuts suspended weight to ~260–290 g total, and adds +60 mm Y workspace). The front center (`X ∈ [-39.5, +39.5], Y < -12`) is open air so the peel hook and curling lid sweep freely up to `185°` overhead.
- **Quick-change hub & dock:** Same tool-free `drive_hub` (27 × 27 mm poka-yoke square spigot + open Ø20.6 mm hex-key bore + `hub_lock`) and twin `dock_plate` socket bays (`X = ±44 mm` + two `head_lock` wedges).
- **Head 1 · Tuna-Can Pop-and-Peel Opener (`tuna_peel_hook` + `tuna_rim_saddle`):**
  - `tuna_rim_saddle` wraps the front, left, and right Ø85.5 mm chime rim (`Z = -65 mm`) while leaving **100% open sky above the Ø79 mm lid** (`Y ∈ [-121, -42]`, completely in front of `drive_hub`). Reacts both pop and peel forces internally onto the can rim so the lightweight 185 g can cannot lift.
  - `tuna_peel_hook` uses a 55° self-supporting gusseted boom and concave J-hook (`r ≈ 33 mm`, 1.4 mm blunted 45° entry wedge): `0° → 55°` pops the score seam; `55° → 185°` captures the pull-ring and peels the lid smoothly to `90°` vertical (~94 mm arc travel).
- **Head 2 · Proto Adapter (`proto_hub_arm` + `proto_dock_bracket`):** Swappable blank rotating arm + stationary 7× M3 tool grid.

![Compact ESP32-CAM & IMU deck layout](esp32_cam.png)

## FDM Print Set (100% Support-Free)

All 15 STLs are verified watertight, flat on `Z = 0`, fitting inside a `180 × 180 mm` Prusa MINI bed (`<= 136 mm`), with **`0.00 mm²` overhangs > 45°**, **max horizontal bridge `<= 4.80 mm`**, **0 knife edges**, and verified in **PrusaSlicer CLI** with `--no-support-material` (PETG, 0.4 mm nozzle, 0.2 mm layers, 4 perimeters, 5 top/bottom layers).

| 3MF Plate | Contents | Infill | PETG |
|---|---|---|---:|
| [01 · Deck & Dock](plates/01_deck_and_dock.3mf) | `deck`, `rear`, `dock_plate` (3 pcs) | 25% | 93.6 g |
| [02 · Sleeve & Heads](plates/02_sleeve_and_heads.3mf) | `sleeve`, `tuna_rim_saddle`, `proto_dock_bracket` (3 pcs) | 25% | 91.4 g |
| [03 · Drive & Locks](plates/03_drive_and_locks_solid.3mf) | `drive_hub`, `tuna_peel_hook`, `proto_hub_arm`, 4× `tie`, 4× `tie_lock`, 2× `deck_lock`, 1× `cam_clip`, 2× `head_lock`, 1× `hub_lock` (17 pcs) | 100% | 63.5 g |

- **Estimated PETG:** **218.2 g** for Core Cradle + Tuna-Opener Head (**248.5 g** including Head 2 Proto Adapter). Total suspended mass with ESP32-CAM (~10 g) + STS3215 (~55 g) is **~283 g** (vs ~468 g with the OnePlus 8).

## CDPR Kinematics Update

Update the eight cable lug coordinates in `motor_cli/robot_kinematics.json` from `(±46, ±95, ±5) mm` to **`(±46, ±62, ±5) mm`** (`halfXMm: 46, halfYMm: 62`) and re-weigh the complete cradle before powered flight.

## Reproduce Verification

```powershell
uv run --no-project --with build123d python design.py
uv run --no-project --with build123d python check.py
uv run --no-project --with trimesh --with scipy --with manifold3d python servo_check.py
uv run --no-project --with trimesh --with scipy --with shapely python slice_check.py
uv run --no-project --with trimesh --with scipy python plates.py
```
