# CDPR 03 · Modular Phone + STS3215 Can-Opener Cradle

[Open the offline 3D viewer](preview.html) in a browser from this checkout. Use the dropdown to swap between **Head 1 · Can Opener** and **Head 2 · Proto Adapter**, drag **Servo** to animate the pull-tab lift (`0°–75°`), or select **Can Action**, **Phone**, or **Explode**.

![Modular Can-Opener Cradle Assembly](assembly.png)

## Architecture

- **Core cradle (print once):** Holds a bare **OnePlus 8** (`160.2 × 72.9 × 8.0 mm`, camera window clear at `+Y`, buttons/USB-C unobstructed) with the eight nominal CDPR cable bores at `(±46, ±95, ±5) mm` and a **Feetech STS3215** (SO-100/SO-101) servo.
- **Tool-free quick-change interface (zero extra metal hardware):**
  - **`drive_hub`** bolts permanently onto the STS3215 Ø20 mm round horn (4 × M3×6 on Ø14 mm PCD + Ø7.1 mm centre screw clearance). Its open Ø20.6 mm centre bore allows straight-in hex-key access to all horn screws without removing the hub. Rotating heads slip onto the 27 × 27 mm poka-yoke chamfered square spigot and lock axially with one tapered `hub_lock` key.
  - **`dock_plate`** provides twin 10.56 × 14.56 mm forward socket bays at `X = ±44 mm` (leaving a 72.5 mm diameter clear swing zone around the servo shaft). Stationary reaction frames slide straight in and lock with two tapered `head_lock` keys.
- **Head 1 · Beverage Can Pull-Tab Opener:**
  - **`can_rim_saddle`** mounts in the stationary dock bays and seats squarely on all 4 quadrants of a standard 330/355/500 ml beverage can chime rim (Ø54 mm end / Ø66 mm body, `Z = -65 mm`), reacting the upward prying force internally onto the can rim so the can cannot lift or tip and cable disturbance stays minimal.
  - **`can_pry_lever`** (12.5 mm thick planar PETG arm, 100% infill, continuous XY perimeters, 1.2 mm blunted 45°-beveled wedge nose) sweeps `0° → 75°` at `r ≈ 33 mm` effective radius, lifting the pull-tab to `~89°`.
- **Head 2 · Proto Adapter (`proto_hub_arm` + `proto_dock_bracket`):** Blank rotating arm (360° clear, 2 × M3 holes) and stationary tool bar (7 × M3 holes, 10 mm pitch) sharing the exact same quick-change locks.

![Self-reacting can-opening action](can_action.png)

## FDM Print Set (100% Support-Free)

All 16 STLs were audited for watertightness, zero overhangs > 45° (`0.00 mm²` steep faces), strict horizontal bridge spans `<= 4.80 mm`, zero knife edges (< 45°), and verified in **PrusaSlicer CLI** with `--no-support-material` (PETG, 0.4 mm nozzle, 0.2 mm layers, 4 perimeters, 5 top/bottom layers, 250 × 210 mm Prusa MK4 bed).

| 3MF Plate | Contents | Infill | PETG |
|---|---|---|---:|
| [01 · Tray & Dock](plates/01_tray_and_dock.3mf) | `tray`, `dock_plate`, `rear` (3 pcs) | 25% | 110.4 g |
| [02 · Sleeve & Heads](plates/02_sleeve_and_heads.3mf) | `sleeve`, `can_rim_saddle`, `proto_dock_bracket` (3 pcs) | 25% | 93.4 g |
| [03 · Drive & Locks](plates/03_drive_and_locks_solid.3mf) | `drive_hub`, `can_pry_lever`, `proto_hub_arm`, 4× `tie`, 4× `tie_lock`, 2× `deck_lock`, 2× `phone_bar`, 2× `head_lock`, 1× `hub_lock` (18 pcs) | 100% | 59.3 g |

- **Trial first:** Print [`print/fit_check.stl`](print/fit_check.stl) + one [`print/phone_bar.stl`](print/phone_bar.stl) and [`print/drive_hub.stl`](print/drive_hub.stl) to confirm OnePlus 8 clearance and STS3215 horn fit before committing the full set.
- **Estimated PETG:** ~233 g for Core Cradle + Can-Opener Head (~263 g including Head 2 Proto Adapter).

## Bench Assembly & Head Swap

1. Slide the unpowered STS3215 into `sleeve` from the rear, seat `rear` and `dock_plate`, thread the four `tie` rods from the back, and secure at the front with four `tie_lock` wedges.
2. Bolt the kit Ø20 mm horn onto the servo, then bolt `drive_hub` onto the horn (four M3×6 screws through the open Ø20.6 mm centre bore).
3. Push all four vertical towers up through `tray` and lock with the two long `deck_lock` keys. Route the 3-wire TTL bus lead through the side strain-relief slots clear of the `+Y` camera window.
4. **Install Head 1 (Can Opener):** Slide `can_pry_lever` onto `drive_hub` (poka-yoke chamfer top-left) and insert `hub_lock` from `-X`. Slide `can_rim_saddle` tenons into `dock_plate` and drop both `head_lock` wedges from above.
5. **Swap to Head 2 (Proto Adapter):** Pull the two `head_lock` wedges and one `hub_lock` wedge by hand, slide Head 1 off, slide `proto_hub_arm` + `proto_dock_bracket` on, and re-insert the three lock keys.
6. Verify phone clearance with a dummy mass first, then install bare OnePlus 8 screen-up (camera toward `+Y`) and lock with both `phone_bar` keys.

## Can-Opening Procedure & Limits

1. Approach above a standard Ø66 mm / Ø54 mm-rim beverage can with the pull-tab ring pointing toward `-X` and servo parked at `0°`.
2. Lower the CDPR slightly offset `-6 mm` in X until `can_rim_saddle` seats on the top chime rim (`Z = -65 mm`), then translate `+6 mm` in `+X` so the beveled pry wedge slides beneath the pull-tab ring and the outer rim guides engage.
3. Sweep STS3215 slowly `0° → 35°` to pop the score line and lift the tab to ~85°–90°, then back off to `0°` before lifting.
4. **Do not use old flat-desk homing/tension routines:** The saddle reaches `68.5 mm` below the cable lug origin (`Z = -68.5 mm`). Total suspended mass with OnePlus 8 (180 g) + STS3215 (~55 g) + printed cradle (~233 g) is **~468 g** (exceeding the legacy 225 g assumption) — recalibrate tension and Z-clearances on an open stand before powered motion.

## Reproduce Verification

```powershell
uv run --no-project --with build123d python design.py
uv run --no-project --with build123d python check.py
uv run --no-project --with trimesh --with scipy --with manifold3d python servo_check.py
uv run --no-project --with trimesh --with scipy --with shapely python slice_check.py
uv run --no-project --with trimesh --with scipy python plates.py
```
