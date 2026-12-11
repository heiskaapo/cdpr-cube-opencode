# CDPR Cube — Project Context & SSH Development Handoff

This repository (`cdpr-cube-opencode`, Git branch `main`) contains the firmware, host control CLIs/web apps, 3D-printable mechanical CAD, KiCad 10 PCB designs + Aalto FabLab xTool F2 Ultra UV laser generators, and workspace skills (`.agents/skills/`) for the 8-motor Cable-Driven Parallel Robot (CDPR) cube prototype.

## Current Status & Active Next Task (PCB Prototyping on SSH Server)

The immediate next goal is designing an **easy-to-solder single-sided FR-2 PCB hosting 2× Allegro `A4982SLPT` SMT stepper drivers + 1× Seeed XIAO RP2040** (`pcb/xiao_a4982_2ch_1s/`), replacing the TMC2208 StepStick modules used on `pcb/xiao_2ch_1s/`.

### 1. Physically Verified Aalto FabLab SMT Motor Drivers (`Active Components Cabinet, 1.1 Upper Left Section`)

| Cabinet Slot | Bin Label | Physical IC Top Marking | Actual Part & Package | Fit for CDPR (`12 V` Bipolar Stepper, `STEP/DIR`) |
| --- | --- | --- | --- | --- |
| **Row 4, Col 3** | `Motor Driver A4982` | `A4982SLPT 1627 790U` | **Allegro `A4982SLPTR-T`**, `24-pin eTSSOP` (`LP`, `0.65 mm` gull-wing pitch + `3.00 × 4.32 mm` exposed thermal pad) | **SELECTED.** `8–35 V`, `±2 A` peak, `3.3 V` logic, built-in `STEP/DIR` translator (`1, 1/2, 1/4, 1/16` microsteps). |
| Row 6, Col 2 | `MOTOR DRIVER DRV8428EP 35V 1A BIPOLAR STEPPER` | `8428E 09KG4 A09R` | **TI `DRV8428EPWP`**, `HTSSOP-16` EP | **REJECTED.** `DRV8428E` is the **`PH/EN`** dual H-bridge variant (**no `STEP/DIR` indexer**), needs 4 GPIOs/motor + custom commutation, and caps at `0.7 A` RMS. |
| Row 4, Col 1 | `Motor Driver A4985` | *(not checked)* | Allegro `A4985` (`±1 A` peak, `1/8` max) | **SKIP.** Lower-current sibling of `A4982SLPT` sitting two bins away (not pin-compatible). |
| Other bins (`4,2`, `5,2`, `6,1`, `6,3`, `6,4`, `8,4`, `9,2`) | `1.8-6V`, `8SOIC DMOS`, `16-DIP`, `TB67H451FNG`, `A4953`, `DRV8838`, `BLDC` | — | Low-voltage, single H-bridges, THT, or BLDC | **NOT SUITABLE** as single-chip `12 V` bipolar stepper `STEP/DIR` drivers. |

### 2. Design Spec for Next PCB: `pcb/xiao_a4982_2ch_1s/` (1× XIAO RP2040 + 2× `A4982SLPT`, Single-Sided FR-2)

- **Target board envelope:** Strictly `< 95 × 70 mm` (e.g., `88.0 × 66.0 mm`, `2.5 mm` corner chamfers, 4× M3 mounting holes) for Aalto FabLab `100 × 75 mm` single-sided FR-2 blanks on the xTool F2 Ultra UV laser.
- **Single-sided `B.Cu` copper only (`0` vias):**
  - **Bottom copper (`B.Cu`):** Both `A4982SLPT` ICs + `1206` (and `0805` `VREG`) SMD passives soldered first while the board is completely flat.
  - **Top non-copper side:** All THT parts inserted from top and soldered on `B.Cu` with oversized FR-2 pads (`Seeed_XIAO_DIP14` 2× 7-pin sockets at `3.20 × 1.95 mm`, `J1`/`J2` 4-pin motor headers, `J3` 12 V 5.0 mm screw terminal at `3.60 mm`, radial electrolytic bulk caps at `2.60 × 3.00 mm`, `RV1`/`RV2` trimmers, and straight `22 AWG` top-side solid-wire jumpers at `2.80 mm`).
- **XIAO RP2040 pinout (matches `stepper_control/stepper_control.ino`):**
  - `M1` (`A1`, right): `EN = D0` (pin 1), `STEP = D1` (pin 2), `DIR = D2` (pin 3).
  - `M2` (`A2`, left): `DIR = D7` (pin 8), `STEP = D8` (pin 9), `EN = D9` (pin 10).
  - Note: `A4982` `MS1=MS2=HIGH` runs at **`1/16` microstepping** (3,200 pulses/rev on 200-step NEMA 17, 2× the TMC2208's `1/8` setting). Keep XIAO RP2040 `STEP` outputs at `OUTPUT_12MA` and `>= 10 µs` pulse width (see `AGENTS.md`).
- **Verified `A4982SLPT` (`LP` 24-eTSSOP) Pinout & Easy-Solder Strategy:**
  - `1: CP1`, `2: CP2` (`0.1 µF 1206` between CP1 & CP2), `3: VCP` (`0.1 µF 1206` to `VMOT`), `4: VREG` (`0.2 µF` / `0.22 µF` to `GND`).
  - **`5: MS1`, `6: MS2`, `7: RESET`, `8: ROSC`, `9: SLEEP`, `10: VDD` — tie all six adjacent pins directly to `+3V3`** (`1/16` microstepping, awake, out of reset, internal `t_OFF = 30 µs` automatic mixed decay, zero external `ROSC` resistor, and accidental solder bridges across pins `5–10` are completely harmless!).
  - `11: STEP`, `12: VREF` (`0.1 µF` to `GND`, fed from `+3V3` → `10 kΩ` → `10 kΩ` trimmer → `GND`, giving `0–1.65 V` → `0–2.06 A` peak with `R_S = 0.1 Ω` since `I_trip = VREF / (8 × R_S)`).
  - `13: GND`, `14: DIR`, `15: OUT1B`, `16: VBB1`, `17: SENSE1` (`0.1 Ω 1206` → `GND`), `18: OUT1A`, `19: OUT2A`, `20: SENSE2` (`0.1 Ω 1206` → `GND`), `21: VBB2`, `22: OUT2B`, `23: ENABLE` (`10 kΩ` pull-up to `+3V3`), `24: GND`, `25: Exposed Thermal Pad` (`GND`).
  - **Easy-solder `eTSSOP-24` footprint:** `0.65 mm` pitch, `0.38 mm` pad width (`0.27 mm` laser isolation gap), extended `1.80 mm` gull-wing toe pads (`±3.10 mm` center, extending `0.80 mm` past lead tips for iron access), and a `2.80 × 4.60 mm` exposed thermal pad (`pad 25`, `0.80 mm` clear of pin inner edges) containing a **`2.0 mm` thru-hole drill** in its center so the thermal belly pad can be sweat-soldered from the top with a regular iron if hot-air reflow is unavailable.
  - **Verified KiCad 10 `B.Cu` orientation:** In KiCad `.kicad_pcb`, pad `(at px py)` inside a `(layer "B.Cu")` footprint is NOT auto-negated by KiCad (`cad kicad_pcb` reads `(cx + px, cy + py)` directly). To match physical CCW `1→24` when viewing `B.Cu` copper-side up (`x_svg = BOARD_W - x_kicad`), place pins `13..24` left→right on the top edge and `12..1` left→right on the bottom edge in KiCad top-down coordinates — this aligns `15:OUT1B, 18:OUT1A, 19:OUT2A, 22:OUT2B` straight up into `J1`/`J2` (`1B, 1A, 2A, 2B`) with zero coil crossings.

### 3. FabLab Storage Double-Check Checklist (2× `A4982SLPT` Board — Verify Stock Before Building)

Some FabLab bins may be empty; verify these slots in person (backup bins included):

| Qty | Part & Role | Primary FabLab Location (`makerspace_inventory.csv`) | Backup / Fallback if Empty |
| ---: | --- | --- | --- |
| 2 | `A4982SLPT` (`24-eTSSOP` EP) stepper driver | Active Components Cabinet · `1.1 Upper Left` · Row 4, Col 3 (`Motor Driver A4982`) *(already verified)* | — |
| 1 | Seeed XIAO RP2040 MCU | Active Components Cabinet · `1.7 Lower (Blue Bins)` · Row 1, Col 3 (`XIAO BOARDS`) | Already on hand from rig |
| 4 | `0.1 Ω` `1206` SMD current-sense resistor (`RS1–RS4`) | Rotating Tower · `Side 4 Top` · Row 1, Col 2 (`RES 0.1 OHM 1% 1/2W 1206`) | Rotating Tower · `Side 3 Center` · Row 2, Col 1 (`RES 0.1 OHM 5% 1W 1206`) |
| 11 | `0.1 µF` `1206` SMD ceramic cap (`CP`, `VCP`, `VDD`, `VREF`, `VBB` ×2 + XIAO `3V3`) | Rotating Tower · `Side 4 Top` · Row 9, Col 1 (`CAP 0.1UF 100V 1206`) | Rotating Tower · `Side 4 Top` · Row 9, Col 2 (`CAPACITOR 0.1UF 250V 1206 SMD`) |
| 2 | `0.2 µF` (`0.22 µF` nom.) SMD ceramic cap (`VREG`, `>= 16 V`) | Rotating Tower · `Side 3 Center` · Row 4, Col 2 (`GCM219R71C204JA37J 0805 0.2UF 16V`) | Rotating Tower · `Side 4 Top` · Row 12, Col 2 (`CAP CER 0.39UF 50V SMD 1206` — make pad fit `0805`/`1206`) |
| 4 | `10 kΩ` `1206` SMD resistor (`2× EN` pull-up + `2× VREF` upper divider) | Rotating Tower · `Side 4 Top` · Row 3, Col 4 (`RESISTOR 10.0K 1206 SMD`) | Rotating Tower · `Side 4 Center` · Row 6, Col 3 (`RES THT 10-30 K OHM`) |
| 2 | `10 kΩ` THT trimmer pot (`VREF` current limit) | Rotating Tower · `Side 4 Top` · Row 6, Col 2 (`TRIMMER 10K OHM 0.25W`) | `Side 4 Top` · Row 6, Col 4 (`POT 10K SMD`), or fixed `1206` `2.94K` (Row 5, Col 3 → `0.94 A` pk) / `4.99K` (Row 3, Col 3 → `1.37 A` pk) soldered across `2.54 mm` trimmer wiper–GND pads |
| 2 | `100 µF` or `220 µF` (`>= 25 V`) radial electrolytic bulk cap (`VMOT`) | Rotating Tower · `Side 4 Center` · Row 1, Col 4 (`CAPACITOR 220uF`) — verify `>= 25 V` | Rotating Tower · `Side 4 Top` · Row 10, Col 1 (`CAP ALUM 100uF SMD`) or existing rig caps |
| 2× 7-pin | `2.54 mm` female pin sockets (XIAO RP2040) | Rotating Tower · `Side 1 Top` · Row 6, Col 4 (`PIN SOCKET THT P2.54 VERT`) | Snap from longer female header strips |
| 2× 4-pin | `2.54 mm` male pin headers (M1/M2 motor outputs) | Rotating Tower · `Side 1 Top` · Row 3, Col 4 (`PIN HEADER THT P2.54 40 PINS`) | Active Cabinet · `1.3 Upper Right` · Row 5, Col 1 |
| 1 | `2-pin 5.0 mm` THT screw terminal (`12 V VMOT` input) | Rotating Tower · `Side 1 Top` · Row 12, Col 3 (`WIRE TO BOARD TERM THT 2 POS P5mm`) | `Side 1 Top` · Row 12, Col 1 (`3.5 mm` pitch — update footprint if used) |
| 1 | `100 × 75 mm` single-sided **FR-2** copper-clad blank + `22 AWG` solid wire | FabLab PCB area (FR-2 ONLY — never FR-4!) | Ask FabLab staff |

---

## Repository Map & Reference PCB Workflow (SSH-Ready)

| Path | Purpose |
| --- | --- |
| [`AGENTS.md`](AGENTS.md) | Mandatory workspace rules (auto git commit/push, `.agents/skills/`, TMC2208 comp-up & `PDN_UART`, oversized FR-2 pads/traces, RP2040 `OUTPUT_12MA` + `>= 10 µs`, `A4982SLPT` vs `DRV8428E`). |
| [`pcb/README.md`](pcb/README.md) | Guide to all existing PCB variants (`pcb/`, `compact_1sided`, `compact_2sided`, `esp32s3_controller_1s`, `driver_4ch_1s`, `xiao_2ch_1s`, `xiao_2ch_2s`). |
| [`pcb/xiao_2ch_1s/scripts/build_xiao_2ch_1s.py`](pcb/xiao_2ch_1s/scripts/build_xiao_2ch_1s.py) | Reference Python generator for native KiCad 10.0 self-contained projects (`parts.pretty/`, `parts.kicad_sym`, `.kicad_pro`, `.kicad_sch`, `.kicad_pcb`). Best template for `pcb/xiao_a4982_2ch_1s/`. |
| [`pcb/xiao_2ch_1s/scripts/generate_f2_uv_svg.py`](pcb/xiao_2ch_1s/scripts/generate_f2_uv_svg.py) | Headless xTool F2 Ultra UV `.svg` generator (`#FE0002` `FR2 Traces` Engrave, `#2366FF` `FR2 Cut`, horizontal `B.Cu` mirror, zero-short & `0.00 mm` drill checks). |
| [`pcb/xiao_2ch_1s/scripts/cdpr_xiao_2ch_1s_3d.py`](pcb/xiao_2ch_1s/scripts/cdpr_xiao_2ch_1s_3d.py) | Reference `build123d` populated 3D PCB model script (`cad run ...`). |
| [`.agents/skills/pcb-manufacturing/SKILL.md`](.agents/skills/pcb-manufacturing/SKILL.md) | Complete Aalto FabLab PCB workflow & xTool F2 Ultra UV guide. |
| [`.agents/skills/fablab-finder/references/makerspace_inventory.csv`](.agents/skills/fablab-finder/references/makerspace_inventory.csv) | 606-row Aalto FabLab component inventory snapshot. |
| [`stepper_control/stepper_control.ino`](stepper_control/stepper_control.ino) | Shared XIAO SAMD21/RP2040 dual-motor firmware (`HELLO`/`LIVE`/`PING`/`JOG`/`RAMP`/`SET`/`STOP`, `OUTPUT_12MA`, `10 µs` pulses). |
| [`stepper_cli_four.js`](stepper_cli_four.js), [`FOUR_MOTOR_CLI.md`](FOUR_MOTOR_CLI.md) | Four-motor keyboard CLI and operating guide (`node --test stepper_cli_four.test.js`). |
| [`microstep_demo/`](microstep_demo/), [`reactor_criticality_demo/`](reactor_criticality_demo/), [`motor_control/`](motor_control/), [`rig_app/`](rig_app/) | Interactive browser demos and local serial web interfaces. |
| [`cdpr_sim/`](cdpr_sim/README.md) | Interactive 4/8-wire CDPR 3030 studio simulation with CAD meshes, phone payload and wrench-constrained pose controls. Serve with `python -m http.server 8775 -b 127.0.0.1 -d cdpr_sim`. Double-click parts to inspect, `B` switches modes, `R` resets. |
| [`cad/`](cad/) | 3D-printable NEMA 17 mounts, spools, and corner pulley CAD (`build123d`/FreeCAD/STL/3MF). |

### Headless PCB Commands (Works Over SSH)

```bash
# 1. Generate native KiCad 10.0 schematic + PCB from script
python pcb/xiao_a4982_2ch_1s/scripts/build_xiao_a4982_2ch_1s.py

# 2. ERC, DRC, Gerber + Drill export, and raytraced renders via cad (bundles headless kicad-cli)
cad kicad_sch erc pcb/xiao_a4982_2ch_1s/kicad/cdpr_xiao_a4982_2ch_1s.kicad_sch
cad kicad_pcb drc pcb/xiao_a4982_2ch_1s/kicad/cdpr_xiao_a4982_2ch_1s.kicad_pcb
cad run kicad-cli pcb export gerbers -o pcb/xiao_a4982_2ch_1s/fab/gerbers/ pcb/xiao_a4982_2ch_1s/kicad/cdpr_xiao_a4982_2ch_1s.kicad_pcb
cad run kicad-cli pcb export drill --format excellon --excellon-units mm -o pcb/xiao_a4982_2ch_1s/fab/gerbers/ pcb/xiao_a4982_2ch_1s/kicad/cdpr_xiao_a4982_2ch_1s.kicad_pcb
cad run kicad-cli pcb render --side bottom --quality high -o pcb/xiao_a4982_2ch_1s/fab/render_bottom_bcu.png pcb/xiao_a4982_2ch_1s/kicad/cdpr_xiao_a4982_2ch_1s.kicad_pcb

# 3. Generate pre-mirrored USB-ready xTool F2 Ultra UV SVG + PNG verification
uv run --with shapely --with pillow python pcb/xiao_a4982_2ch_1s/scripts/generate_f2_uv_svg.py
```

---

## Bench Motor Pinout & Firmware Notes

| CLI Motor | Name | Board | STEP | DIR | EN (active-low) |
| --- | --- | --- | --- | --- | --- |
| 1 | oikea | SAMD21 | D2 | D1 | D0 |
| 2 | takana | SAMD21 | D8 | D7 | D9 |
| 3 | edessä | RP2040 | D1 | D2 | D0 |
| 4 | vasemmalla | RP2040 | D8 | D7 | D9 |

- The Node tools use built-in modules (`node --test stepper_cli_four.test.js`, `node stepper_cli_four.js --check`).
- Default TMC2208 conversion is 200 full steps × 8 microsteps = 1,600 pulses/rev; update to **3,200 pulses/rev** when running the `A4982SLPT` prototype at `1/16` microstepping.
- Always follow the `OUTPUT_12MA` + `>= 10 µs` STEP pulse width rule on XIAO RP2040 (`AGENTS.md`) and test unloaded motors first because `STOP` and the `500 ms` `LIVE` watchdog disable drivers and release holding torque.
