---
name: pcb-manufacturing
description: >-
  End-to-end PCB manufacturing and soldering workflow for Aalto FabLab covering
  xTool F2 Ultra UV laser engraving (KiCad → EasyTrace5000 → xTool Studio on
  FR2), xTool F2 Ultra 60W MOPA PCB engraving, CNC PCB milling on Roland SRM-20,
  Roland MDX-40, and Bungard CCD / CCD2 (with CopperCAM and RoutePro3000), and
  Aalto FabLab soldering stations. Use when the user asks how to manufacture,
  engrave, mill, laser-cut, fabricate, or solder a PCB at Aalto FabLab, export
  KiCad Gerbers/drills, configure EasyTrace5000/CopperCAM/xTool Studio, or
  troubleshoot any FabLab PCB machine.
---

# PCB Manufacturing & Soldering (Aalto FabLab)

Guided runbook for fabricating and soldering PCBs at Aalto FabLab across UV/MOPA laser engravers and CNC PCB mills. Read the relevant machine reference file before giving detailed machine-specific parameters.

## Machine & Reference Index

| Method / Machine | Reference | Toolchain |
|---|---|---|
| **xTool F2 Ultra UV Laser** *(fastest / default)* | [xtool-f2-ultra-uv-guide.md](./references/xtool-f2-ultra-uv-guide.md) | KiCad → EasyTrace5000 → xTool Studio (`FR2 Traces`, `FR2 Cut`, `FR2 Silkscreen`) |
| **xTool F2 Ultra 60W MOPA Laser** | [xtool-f2-ultra-mopa-pcb.md](./references/xtool-f2-ultra-mopa-pcb.md) | Source bitmaps/vectors → xTool Studio (scoring + engraving settings) |
| **Roland SRM-20 & MDX-40 CNC Mills** | [roland-srm20-mdx40-pcb.md](./references/roland-srm20-mdx40-pcb.md) | Gerbers → CopperCAM → VPanel (XY/Z zeroing, bit swaps) |
| **Bungard CCD & CCD2 PCB Mills** | [bungard-ccd-pcb.md](./references/bungard-ccd-pcb.md) | Gerbers → CopperCAM → RoutePro3000 |
| **Soldering at Aalto FabLab** | [soldering-fablab.md](./references/soldering-fablab.md) | Permanent workbenches, ad-hoc classroom, special soldering gear & consumables |

## Mandatory Safety Rules (All PCB Machines)

- **FR2 ONLY — NEVER mill FR3 or FR4:** Fiberglass (FR4/FR3) dust is hazardous. Use **only FR2** copper-clad stock on FabLab PCB mills and lasers (note: in Bungard CopperCAM settings you may select the FR4 profile in software, but **never physically mill FR4—load FR2 only**).
- **Laser safety (xTool F2 Ultra UV / MOPA):** Keep the enclosure fully closed during processing, never leave the machine unattended, ensure the **air filter** is running (speed ~20) and the **safety key** is inserted, and use the Emergency Stop only in emergencies (never as a power switch).
- **UV optics protection:** After auto-measuring focus in the center on the xTool F2 Ultra UV, always move the FR2 board slightly **off-center toward the exhaust** before engraving/cutting so reflective copper does not damage the optics.
- **Special soldering equipment:** Ask Aalto FabLab staff to be present when using special soldering equipment (reflow/hot-air/specialized stations).

## Primary Workflow: xTool F2 Ultra UV PCB Engraving

1. **Direct Headless SVG Generation (Preferred when `.kicad_pcb` is in the repo — no EasyTrace5000 UI needed):** Instead of using the EasyTrace5000 browser UI (which also hits agent-browser `.svg` download blocks), export the metric Excellon drill file via `kicad-cli pcb export drill` and generate the colour-grouped, `mm`-unit `.svg` directly in Python (`uv run --with shapely --with pillow`, reference implementation: `pcb/generate_f2_uv_svg.py`). Use EasyCAM5000's exact xTool Studio colour palette (`#FE0002` filled `evenodd` for copper isolation → **Engrave `FR2 Traces`**; `#2366FF` hairline stroke for drill circles + `Edge.Cuts` → **Cut `FR2 Cut`**), recover KiCad `filled_polygon` interior holes via antiparallel keyhole-bridge cancellation + odd ray-casting parity, strip outer border-margin and NPTH corner-hole etching (so `FR2 Cut` cuts straight through), pre-mirror horizontally (`x' = board_w - x`) for single-sided `B.Cu` THT boards, verify `0.00 mm` drill alignment + zero net-to-net shorts on the effective copper, and visually verify a rendered PNG preview. See [xtool-f2-ultra-uv-guide.md](./references/xtool-f2-ultra-uv-guide.md) for full details.
2. **Manual UI Alternative — KiCad Export + EasyTrace5000 (`https://cam.eltryus.design/` or local `EasyCAM5000`):** In KiCad (**File → Plot**), export Gerber for `F.Cu` (or `B.Cu` for single-sided THT) and `Edge.Cuts` (plus optional silkscreen) with **Plot on All Layers** unchecked, plus **Generate Drill Files**. In EasyTrace5000: **Start with Laser → Select UV** → map copper to Isolation Routing, `Edge.Cuts` to Board Cutout, `.drl` to Drilling, optional silkscreen to Copper Clearing → **Process Files** → enable **Board Placement → Mirror Geometry → Horizontal** if engraving `B.Cu` → set **Machine Settings → SVG Grouping = Colour** → generate paths → **Export Manager** → check **Export as single file** → **Export Files** (`.svg`).
3. **xTool Studio Prep:** Power on with silver button (if E-stop red LED is lit: twist E-stop clockwise → press reset on top of black bar until green LED lights → press silver button). **Disconnect Aalto VPN** in the Cisco tray client so xTool Studio shows **Ready**. Turn **Auto mode** OFF, set **Process on flat surface**, Material = **FR2**. Place FR2 in center under blue dot → close enclosure → **Auto-measure**. Reposition board slightly **off-center toward exhaust** → close enclosure → **Refresh background**.
4. **Assign Presets & Run:** Import `.svg`, position away from dead center, open **Layer and object list**, assign Traces → Engrave `FR2 Traces`, Cutout/Holes → Cut `FR2 Cut`, optional Silkscreen → Engrave `FR2 Silkscreen Dark` / `FR2 Silkscreen Light`. Review overview → **Process → Start** → turn on air filter (speed ~20) → verify safety key + closed enclosure → press the **orange xTool button** and stay by the machine until finished. Clean debris between the black fins and power off via the silver button.

## Alternative PCB Milling Workflows (Summary)

- **Roland SRM-20 / MDX-40:** Generate toolpaths in **CopperCAM**, secure FR2 flat on the bed, install milling bit, set XY and Z origins (when swapping bits between traces and outline/drills, **reset Z-origin only—never reset XY-origin**). See [roland-srm20-mdx40-pcb.md](./references/roland-srm20-mdx40-pcb.md).
- **Bungard CCD / CCD2:** Generate toolpaths in **CopperCAM**, remove the spindle safety pin before installing bits, load FR2 stock, and run via **RoutePro3000**. See [bungard-ccd-pcb.md](./references/bungard-ccd-pcb.md).
