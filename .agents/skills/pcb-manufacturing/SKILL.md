---
name: pcb-manufacturing
description: >-
  End-to-end PCB creation, 3D visualization, manufacturing, and soldering
  workflow for Aalto FabLab covering KiCad schematic/PCB design, populated 3D
  board presentation, headless xTool F2 Ultra UV SVG export on FR2 (or
  EasyTrace5000 → xTool Studio), xTool F2 Ultra 60W MOPA PCB engraving, CNC PCB
  milling on Roland SRM-20, Roland MDX-40, and Bungard CCD / CCD2 (with
  CopperCAM and RoutePro3000), and Aalto FabLab soldering stations. Use whenever
  the user asks to create, design, manufacture, engrave, mill, laser-cut,
  fabricate, or solder a PCB at Aalto FabLab, export KiCad Gerbers/drills/SVGs,
  or troubleshoot any FabLab PCB machine.
---

# PCB Manufacturing & Soldering (Aalto FabLab)

Guided runbook for fabricating and soldering PCBs at Aalto FabLab across UV/MOPA laser engravers and CNC PCB mills. Read the relevant machine reference file before giving detailed machine-specific parameters.

## Default Deliverables When Asked to Create a PCB

Whenever the user asks to **create or design a PCB** (for Aalto FabLab), always deliver all three stages end-to-end unless told otherwise:

1. **KiCad Schematic & PCB (`*.kicad_sch`, `*.kicad_pcb`, `*.kicad_pro`):**
   - Cross-check required components and FR2 stock against FabLab inventory (`fablab-finder` skill) and flag any substitutions upfront.
   - **Target board size under `95 × 70 mm` whenever possible:** Aalto FabLab single-sided FR2 blanks are `100 × 75 mm`, and because the xTool F2 Ultra UV positions boards off-center where the galvo beam arrives at a slight angle, keeping the board outline `< 95 × 70 mm` leaves essential edge margin (~2.5 mm/side) for beam-angle offset and alignment. If a design cannot fit within `95 × 70 mm`, explicitly flag the tradeoff to the user before finalizing the layout.
   - **Default to TMC2209 Components-Down / Heatsink-Up (`TMC2209_StepStick_DIP16_CompDown`) on all new designs:** Standard SilentStepStick TMC2209 modules mount with the IC/SMD component side facing **down** toward the PCB and the exposed orange-gold copper thermal pad, cooling heatsink, and Vref trimpot facing **up**. Use `TMC2209_StepStick_DIP16_CompDown` on `F.Cu` (`12.70 mm` row spacing, `2.54 mm` pitch, standard **counter-clockwise** top-view `1→16` pads: left column `x = -6.35` top→bottom `1:EN .. 8:DIR`; right column `x = +6.35` bottom→top `9:GND_L .. 16:VMOT`). *(Legacy note: only use mirrored clockwise `TMC2208_StepStick_DIP16_CompUp` if explicitly maintaining older TMC2208 hardware.)*
   - **Double-sided FR-2 symmetric flip-pocket option for compact footprints:** When shrinking footprint below single-sided sizes (e.g., `82 × 54 mm`, `4,428 mm²`, 0 wire jumpers), use oversized `2.60/0.90 mm` hand-solderable wire-vias, ensure **0 `F.Cu` tracks touch shrouded THT pads** (route all THT pad connections on `B.Cu` and transition via open wire-vias), and export two paired xTool F2 Ultra UV SVGs (`side1_top_FCu.svg` unmirrored + edge cut with `3.5 mm` pry notch; `side2_bot_BCu.svg` pre-mirrored + green `#00AA00` alignment reference + all drills).
   - **Wire TMC2208 `PDN_UART` (pin 4) for software current restriction & standstill reduction on all new TMC2208 designs:** Never leave `PDN_UART` unconnected in dumb standalone mode—motor/driver heat is a known issue on this rig. Route each TMC2208's `PDN_UART` pin to the MCU (e.g., dedicated half-duplex UART/PIO-UART GPIO per driver on RP2040/ESP32-S3, or standard `TX` → `1 kΩ` series resistor → `PDN_UART` ← `RX` per channel; note TMC2208 has no UART address pins, so multiple TMC2208s require either one GPIO/UART channel each or a mux, unlike TMC2209). Reserve the necessary MCU pins and `1 kΩ` series resistor(s) on the PCB so firmware can configure `IRUN` (software current limit), `IHOLD` / `IHOLDDELAY` / `TPOWERDOWN` (automatic standstill current reduction to stay cool while holding the load), `StealthChop2`/`SpreadCycle` switching, and `DRV_STATUS` thermal/open-load diagnostics. Also document checking the StepStick's `PDN_UART` solder bridge during assembly.
   - **Use `0.35 mm` isolation groove and oversized hand-solderable FR-2 pads, vias, and traces on all new designs:** Always target a **`0.35 mm` copper isolation groove / GND-zone clearance** (empirically verified on a 10-step THT solder test bed as the sweet spot between comfortable hand-soldering and fast xTool F2 UV processing). Never default to tiny fab-house `2.0 × 1.75 mm` pads or `0.50 mm` traces on unmasked, non-PTH FR-2 boards. Size `2.54 mm` headers/sockets to `3.20 × 1.95 mm` elongated ovals (`1.0 mm` drill), passives/jumpers to `>= 2.80 mm`, `3.50 mm`-pitch electrolytics to `2.60 × 3.00 mm`, `5.00 mm` screw terminals to `>= 3.60 mm`, double-sided wire-vias to `>= 2.60/0.90 mm`, thermal spokes to `>= 0.70 mm`, and traces to `>= 1.00 mm` logic / `>= 1.20 mm` logic power / `>= 1.60 mm` motor coils / `>= 2.00–2.20 mm` main power & Star GND (growing the board modestly inside `< 95 × 70 mm` rather than shrinking pads/traces, and expanding `F.SilkS`/`F.CrtYd` outlines to avoid `silk_over_copper` warnings). See [xtool-f2-ultra-uv-guide.md](./references/xtool-f2-ultra-uv-guide.md) for the full sizing table.
   - Verify **0 ERC and 0 DRC violations** in both `cad` and local stable `kicad-cli`; if `cad` writes `10.99` nightly syntax, convert version headers (`20260101` / `10.0`), footprint `(transform ...)` → `(at X Y R)`, and strip `exclude_from_sim` so the project opens cleanly in local stable KiCad (`10.0+`).
   - Serve both schematic and PCB live in the `cad` viewer (`CAD_UPDATE_CHECK=0` on the foreground daemon so it stays running).
2. **Populated 3D & Bare Board Visual Presentation (Auto-Open in Chrome):**
   - Build a `build123d` 3D assembly of the manufactured and populated PCB at exact footprint coordinates (`cad run <board>_3d.py`)—showing TMC2209 drivers with components facing **down** and orange-gold thermal pads/heatsinks facing **up**—and **automatically open** its live `cad` 3D viewer URL in Chrome.
   - **Bare board view (without components):** Run `cad viewer <board>.kicad_pcb` to inspect copper traces, pads, and vias without 3D component bodies and automatically open the viewer tab in Chrome.
   - **Laser SVG preview:** Embed the generated xTool F2 Ultra UV `.svg` file(s) inside a zero-chrome full-viewport HTML preview page and open via `file:///` in Chrome (avoids Chrome raw-`.svg` path issues).
   - **Offline 3D Populated Soldering Website (`fablab-ready/pcb-visualization/index.html`):** Always generate/update a self-contained offline Three.js soldering viewer inside the clean kebab-case `fablab-ready/` folder structure (works directly via `file:///`, zero server required) with `←`/`→` 180° flip between Component Side and 1:1 laser-mapped Copper/Solder Side (right-side-up pinouts underneath every pad), `↑`/`↓` board switching whenever multiple PCB designs exist in the project, `X` X-Ray mode, and a Component-Side-only right-hand hover pop-up explaining each part's purpose and what happens if passive components (resistors, capacitors, transistors, jumpers) are omitted.
   - Render a studio isometric snapshot (`cad model snapshot`) for chat/artifacts.
3. **USB-Ready FabLab xTool F2 Ultra UV `.svg`:**
   - Export Gerbers and metric `.drl` via `kicad-cli`, then generate the single colour-grouped `mm`-unit `.svg` directly via headless Python (`uv run --with shapely --with pillow`, reference: `pcb/scripts/generate_f2_uv_svg.py`)—no EasyTrace5000 browser UI needed.
   - Use xTool Studio's exact palette (`#FE0002` filled `evenodd` for `FR2 Traces` Engrave; `#2366FF` hairline stroke for drills + `Edge.Cuts` `FR2 Cut` Cut), recover KiCad `filled_polygon` holes via keyhole cancellation + odd ray-casting parity, pre-mirror horizontally for single-sided `B.Cu`, strip outer border and NPTH mounting-hole etching, assert `0.00 mm` drill alignment and zero shorts, and visually verify a PNG preview so the user can copy that one `.svg` straight onto a USB stick for the FabLab PC.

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

1. **Direct Headless SVG Generation (Preferred when `.kicad_pcb` is in the repo — no EasyTrace5000 UI needed):** Instead of using the EasyTrace5000 browser UI (which also hits agent-browser `.svg` download blocks), export the metric Excellon drill file via `kicad-cli pcb export drill` and generate the colour-grouped, `mm`-unit `.svg` directly in Python (`uv run --with shapely --with pillow`, reference implementation: `pcb/scripts/generate_f2_uv_svg.py`). Use EasyCAM5000's exact xTool Studio colour palette (`#FE0002` filled `evenodd` for copper isolation → **Engrave `FR2 Traces`**; `#2366FF` hairline stroke for drill circles + `Edge.Cuts` → **Cut `FR2 Cut`**), recover KiCad `filled_polygon` interior holes via antiparallel keyhole-bridge cancellation + odd ray-casting parity, strip outer border-margin and NPTH corner-hole etching (so `FR2 Cut` cuts straight through), pre-mirror horizontally (`x' = board_w - x`) for single-sided `B.Cu` THT boards, verify `0.00 mm` drill alignment + zero net-to-net shorts on the effective copper, and visually verify a rendered PNG preview. See [xtool-f2-ultra-uv-guide.md](./references/xtool-f2-ultra-uv-guide.md) for full details.
2. **Manual UI Alternative — KiCad Export + EasyTrace5000 (`https://cam.eltryus.design/` or local `EasyCAM5000`):** In KiCad (**File → Plot**), export Gerber for `F.Cu` (or `B.Cu` for single-sided THT) and `Edge.Cuts` (plus optional silkscreen) with **Plot on All Layers** unchecked, plus **Generate Drill Files**. In EasyTrace5000: **Start with Laser → Select UV** → map copper to Isolation Routing, `Edge.Cuts` to Board Cutout, `.drl` to Drilling, optional silkscreen to Copper Clearing → **Process Files** → enable **Board Placement → Mirror Geometry → Horizontal** if engraving `B.Cu` → set **Machine Settings → SVG Grouping = Colour** → generate paths → **Export Manager** → check **Export as single file** → **Export Files** (`.svg`).
3. **xTool Studio Prep:** Power on with silver button (if E-stop red LED is lit: twist E-stop clockwise → press reset on top of black bar until green LED lights → press silver button). **Disconnect Aalto VPN** in the Cisco tray client so xTool Studio shows **Ready**. Turn **Auto mode** OFF, set **Process on flat surface**, Material = **FR2**. Place FR2 in center under blue dot → close enclosure → **Auto-measure**. Reposition board slightly **off-center toward exhaust** → close enclosure → **Refresh background**.
4. **Assign Presets & Run:** Import `.svg`, position away from dead center, open **Layer and object list**, assign Traces → Engrave `FR2 Traces`, Cutout/Holes → Cut `FR2 Cut`, optional Silkscreen → Engrave `FR2 Silkscreen Dark` / `FR2 Silkscreen Light`. Review overview → **Process → Start** → turn on air filter (speed ~20) → verify safety key + closed enclosure → press the **orange xTool button** and stay by the machine until finished. Clean debris between the black fins and power off via the silver button.

## Alternative PCB Milling Workflows (Summary)

- **Roland SRM-20 / MDX-40:** Generate toolpaths in **CopperCAM**, secure FR2 flat on the bed, install milling bit, set XY and Z origins (when swapping bits between traces and outline/drills, **reset Z-origin only—never reset XY-origin**). See [roland-srm20-mdx40-pcb.md](./references/roland-srm20-mdx40-pcb.md).
- **Bungard CCD / CCD2:** Generate toolpaths in **CopperCAM**, remove the spindle safety pin before installing bits, load FR2 stock, and run via **RoutePro3000**. See [bungard-ccd-pcb.md](./references/bungard-ccd-pcb.md).
