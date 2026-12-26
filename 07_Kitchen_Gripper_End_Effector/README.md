# CDPR 05 · Minimal 100%-Printed 8-Cable Kitchen Gripper System

Minimum-part, **100% 3D-printed** end-effector, monolithic dual-can desk dock, and narrow-jar kitchen tools for `cdpr-robot`. Uses **zero non-printed hardware** beyond your existing **Feetech STS3215** (+ kit horn) and **AI-Thinker ESP32-CAM**, while keeping the exact `(±46, ±62, ±5) mm` 8-cable deck and `22°`-tilted ESP32-CAM sight-line unchanged.

[Open offline 3D viewer](preview.html) (`Assembly`, translucent `Drive / Action`, `Top Plan`, live **`ESP32-CAM POV`**, `Explode`, and mode switcher: `Tuna Can`, `Tall Tin Can`, `Knife`, `Jar Spoon`, `Whisk`).

---

## Visual Verification Renders

### 1-Piece Dual-Can Dock & 8-Cable Assembly
![CDPR Assembly View](renders/assembly.png)

### Vertical 8-Cable Pull-Tab Peel & ESP32-CAM Pull-Tab POV
![Action Peel View](renders/action_peel.png)
![ESP32-CAM Pull-Tab POV](renders/espcam_pulltab.png)

### Narrow Finnish Pesto / Santa Maria Jar Spoon (`22 mm` wide, `118 mm` reach)
![Jar Spoon Inside Ø44 mm Pesto Jar](renders/spoon_pesto_jar.png)
![ESP32-CAM Jar Spoon POV](renders/espcam_spoon.png)

### 1-Piece Printed Serrated Knife, Tall Tin Can Mode & Exploded Stack
![Serrated Knife Lock](renders/tool_knife_lock.png)
![Tall Tin Can In Dual Dock](renders/tall_tin.png)
![Exploded Assembly](renders/explode.png)

---

## Minimal 3D-Printable Part Set (`print/`, 5 Core + 3 Tools = 8 STLs)

All parts are oriented for PETG (`0.4 mm` nozzle, `0.2 mm` layers, 4 perimeters; fits `180 × 180 mm` Prusa MINI bed). **No supports ever touch sliding dovetails or 6-DOF locking faces.**

| STL File | Group | Function | Orientation & Support Note |
|---|---|---|---|
| [`print/01_cdpr_deck.stl`](print/01_cdpr_deck.stl) | Core (1/5) | 1-piece `104×136 mm` 8-cable deck (`±46, ±62, ±5`) with **high-load 100%-printed corner bollard tie-offs** (dual vertical `Ø 3.5 mm` bores + 45° flared fairleads + knot pockets — zero metal rings/inserts, `>450 N` XY-fiber load capacity), ESP32-CAM snap bay & C-dovetail tracks | Upside-down on `Z = 0`; **0 supports on dovetail tracks** (light bed support on exterior camera underside only) |
| [`print/02_drive_pinion.stl`](print/02_drive_pinion.stl) | Core (2/5) | Printed M2.5 10T spur pinion (`R_p = 12.5 mm`, bolts to STS3215 Ø 20 horn; meshes front & rear racks) | Flat on `Z = 0`, 100% infill, **0 supports** |
| [`print/03_jaw_right.stl`](print/03_jaw_right.stl) | Core (3/5) | 1-piece front C-dovetail slider + **M2.5 linear rack teeth** + concave cradle + 6-DOF keyway + printed pry tip | Outer wall flat on `Z = 0`, 40% infill, **0 supports on sliding/locking faces** |
| [`print/04_jaw_left.stl`](print/04_jaw_left.stl) | Core (4/5) | 1-piece rear C-dovetail slider + **M2.5 linear rack teeth** + tie beam + concave cradle + 6-DOF keyway + printed pry tip | Outer wall flat on `Z = 0`, 40% infill, **0 supports on sliding/locking faces** |
| [`print/05_desk_can_dock_dual.stl`](print/05_desk_can_dock_dual.stl) | Core (5/5) | **Monolithic 1-piece dual-tier dock:** holds `Ø 83–85.5 × 40 mm` tuna cans, `Ø 73 × 110 mm` tall tin cans, and centers `Ø 66 mm` pesto/salsa jars (no separate risers or rings) | Flat on `Z = 0`, 25% infill; tree support under static upper/lower rim hooks only |
| [`print/06_tool_jar_spoon.stl`](print/06_tool_jar_spoon.stl) | Tool (1/3) | 1-piece narrow spoon (`22 × 34 mm` bowl, `118 mm` reach below jaws, T-ribbed stem) — clears `Ø 44 mm` pesto jars (`+11 mm/side`) and `Ø 54 mm` Santa Maria salsa jars (`+16 mm/side`) | Side flat on `Z = 0`, 40% infill; tree support under exterior bowl only (**0 supports on 6-DOF wings**) |
| [`print/07_tool_serrated_knife.stl`](print/07_tool_serrated_knife.stl) | Tool (2/3) | 1-piece printed serrated PETG knife (stiffened spine + 7 scalloped teeth) | Side flat on `Z = 0`, 40% infill, **0 supports on 6-DOF wings** |
| [`print/08_tool_printed_whisk.stl`](print/08_tool_printed_whisk.stl) | Tool (3/3) | 1-piece printed 4-tine PETG cage whisk (`3.2 mm` oval hoops, zero steel wire) | Coupler flat on `Z = 0`, 40% infill; exterior tree supports on upper hoop tips |
| [`assembly.step`](assembly.step) | CAD | Complete multi-part assembly (STEP) | Reference / editing |

---

## Exact B-Rep Verification (`design.py`)

All **27/27** OpenCASCADE boolean checks passed at **`0.0000 mm³`** ([verification_report.json](verification_report.json)), including **10 multi-angle M2.5 10T rack-and-pinion mesh checks** (`s = 0.2, 13.0, 24.0, 36.6, 46.0 mm`), 6-DOF lock on all 3 tools, tuna & tall tin cans in the monolithic dual dock, CDPR insertion clearance, and **spoon dipped to bottom of a `Ø 44 mm` inner-neck Finnish pesto jar** (`+11.0 mm/side` neck clearance).
- **Estimated mass:** **`206.3 g`** total suspended (`141 g` PETG + `55 g` STS3215 + `10 g` ESP32-CAM); **`69.0 g`** PETG for the monolithic dual-tier desk dock.

## Practical Limits (100%-Printed Material Trade-Offs)

- **Printed serrated knife:** Slices soft produce/cheese (banana, cucumber, tomato, avocado, feta); will not slice dense raw root vegetables or meat like steel.
- **Printed pry tips:** PETG pry wedges open pull-tab cans cleanly for bench demos (~10–30 cans) before tip rounding; reprint `03_jaw_right.stl`/`04_jaw_left.stl` when worn.
- **Dock anchoring:** Secure `05_desk_can_dock_dual.stl` to the table via its 4× M4 holes or double-sided mounting tape to react `25–45 N` pull-tab peel forces.
