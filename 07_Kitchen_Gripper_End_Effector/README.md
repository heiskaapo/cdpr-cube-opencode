# CDPR 05 · Compact 8-Cable Universal Kitchen Gripper & Desk Dock

Replaces the `202 mm` OnePlus 8 phone cradle on `cdpr-robot` with a compact, lightweight 8-cable universal parallel-jaw gripper (**~208 g total suspended mass**, down from ~468 g) that handles cans, opens pull-tab tuna/tin cans via a compact open-side desk dock, and locks rigidly in 6-DOF onto custom-handled kitchen tools (**Knife, Spoon, Whisk**).

[Open offline 3D studio viewer](preview.html) (`Assembly`, translucent `Drive / Action`, `Top Plan`, live **`ESP32-CAM POV`**, `Explode`, mode switcher, and kinematic scrub bar).

---

## Visual Verification Renders

### 8-Cable Assembly & Open-Side Desk Can-Opening Dock
![CDPR Assembly View](renders/assembly.png)

### Drive Internals & 8-Cable Vertical Pull-Tab Peel
![Action Peel View](renders/action_peel.png)

### Live ESP32-CAM OV2640 Sight-Lines (Pull-Tab & Knife Blade)
![ESP32-CAM Pull-Tab POV](renders/espcam_pulltab.png)
![ESP32-CAM Knife POV](renders/espcam_knife.png)

### Top Plan, 6-DOF Tool Lock, Tall Tin Riser & Exploded View
![Top Plan View](renders/top_plan.png)
![Knife 6-DOF Lock](renders/tool_knife_lock.png)
![Tall Tin Can Adapter](renders/tall_tin.png)
![Exploded Assembly](renders/explode.png)

---

## Hardware & CDPR Integration Specs

- **8-Cable Lug Coordinates:** `(±46.0, ±62.0, ±5.0) mm` (`104 × 136 mm` deck — identical to `09_ESP32CAM_Tuna_Can_Opener`; update `halfXMm: 46, halfYMm: 62` in `motor_cli/robot_kinematics.json`).
- **Actuator:** `1×` Feetech **STS3215** mounted vertically across `Z = 0` for balanced CoM, using only the supplied Ø 20 mm horn + 4× M3×6 screws to drive a printed `M2.0 12T` pinion and opposing dovetail racks (`0.4–92.0 mm` jaw opening, zero metal linear rails).
- **Camera:** `1×` **AI-Thinker ESP32-CAM** (`40.5 × 27.0 mm`) in the open front bay pitched `22°` toward the jaws — unobstructed view of fingertips, pull-tab, can rim, and tool tips.
- **Mass Estimate:** `142.7 g` PETG + `55 g` STS3215 + `10 g` ESP32-CAM ≈ **`207.7 g` suspended** (desk dock: `47.4 g` PETG, `96 × 118 × 52.3 mm`).
- **Open-Side Desk Dock:** Front compliant over-rim snap-latch (`X ∈ [-13, +13]`) + rear over-rim hold-down hook (`X ∈ [-23, +23]`) leave Left/Right sides 100% open (`18.6 mm/side` clearance for downward CDPR jaws).

---

## Exact B-Rep Verification (`design.py`)

All **13/13** OpenCASCADE boolean interference checks passed at **`0.0000 mm³`** ([verification_report.json](verification_report.json)):
- Closed/open jaw strokes vs deck and opposing jaw: `0.0000 mm³`
- Rigid 6-DOF tool lock (`s = 13.0 mm`): `0.0000 mm³`
- Tuna can seated in dock & downward CDPR jaw insertion (`s = 41.6 mm`): `0.0000 mm³`
- Tall tin-can riser vs desk dock: `0.0000 mm³`

---

## 3D-Printable Files (`print/`, Flat on Z = 0)

All parts are oriented flat on `Z = 0` for support-free PETG printing (`0.4 mm` nozzle, `0.2 mm` layers, 4 perimeters; fits `180 × 180 mm` Prusa MINI bed):

| File | Qty | Part | Suggested Infill |
|---|---:|---|---:|
| [`print/01_cdpr_deck.stl`](print/01_cdpr_deck.stl) | 1 | 8-cable deck + dovetail slide tracks + ESP32-CAM bay | 25% |
| [`print/02_drive_pinion.stl`](print/02_drive_pinion.stl) | 1 | M2.0 12T spur pinion (bolts to STS3215 Ø 20 horn) | 100% |
| [`print/03_jaw_right.stl`](print/03_jaw_right.stl) | 1 | Right multi-zone finger + front dovetail slider | 40% |
| [`print/04_jaw_left.stl`](print/04_jaw_left.stl) | 1 | Left multi-zone finger + rear dovetail slider | 40% |
| [`print/05_tool_coupler.stl`](print/05_tool_coupler.stl) | 3 | Universal 6-DOF tool handle adapter (Knife / Spoon / Whisk) | 40% |
| [`print/06_desk_can_dock.stl`](print/06_desk_can_dock.stl) | 1 | Open-side desk can-opening dock (Ø 83–85.5 mm tuna can) | 25% |
| [`print/07_desk_tin_riser.stl`](print/07_desk_tin_riser.stl) | 1 | Optional tall tin-can riser hook (Ø 73 × 110 mm) | 25% |
| [`print/08_desk_tin_base_ring.stl`](print/08_desk_tin_base_ring.stl) | 1 | Optional tall tin-can Ø 73 mm base centering ring | 25% |
| [`print/09_tool_spoon_printable.stl`](print/09_tool_spoon_printable.stl) | 1 | 1-piece test mixing spoon with integrated coupler | 40% |
| [`assembly.step`](assembly.step) | — | Complete multi-part CAD assembly (STEP) | — |

---

## Engineering Caveats

- **Pull-tab cans only:** Seam-sealed non-pull-tab cans still require a cutting opener.
- **Pry-tip reinforcement:** Bolt a `0.8 mm` beveled stainless-steel strip onto the distal pry tips so aluminum pull-tabs do not wear plastic edges.
- **Desk anchoring:** Bolt or clamp `06_desk_can_dock.stl` via its four M4 base holes to react `25–45 N` vertical peel forces.
- **Cable/servo clearance:** Rack teeth are modeled as simplified functional envelopes on the pinion; verify mesh backlash in a quick print of `02_drive_pinion.stl` + `03_jaw_right.stl` before powered STS3215 operation.
