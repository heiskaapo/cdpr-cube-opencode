# KiCad Build Guide — CDPR Cube 4× TMC2208 Driver Board (Rev 2.0)

This guide explains how to build the **Rev 2.0 (2026-11-28)** single-sided, all-through-hole (THT) **CDPR Cube 4× TMC2208 Driver Board** in KiCad (KiCad 8/9 or KiCad 10), matching the verified project files in `pcb/kicad/` (`cdpr_driver_board.kicad_sch`, `cdpr_driver_board.kicad_pcb`, `parts.kicad_sym`, and `parts.pretty/`).

> **Note on existing files:** The project files in `pcb/kicad/` (`cdpr_driver_board.kicad_pro`, `cdpr_driver_board.kicad_sch`, `cdpr_driver_board.kicad_pcb`, `parts.kicad_sym`, and `parts.pretty/`) are saved in **KiCad 10.0** format and open directly in **KiCad 10.0.8** (as well as the live `cad` viewer). See [`README.md`](./README.md) for a plain-English map of every folder and fabrication file in `pcb/`. Follow the steps below if you also want to understand or recreate the design from scratch.

---

## 1. Design Specifications

| Parameter | Specification |
|---|---|
| **Board Size** | `120.0 × 92.0 mm` with `2.5 mm` corner chamfers (fits FabLab FR2 / `127 × 101 mm` 1-sided blank for xTool F2 Ultra UV) |
| **Copper Layers** | **Single-sided (`B.Cu` only)** — `0` vias, `0` `F.Cu` tracks/zones, `0` SMD parts |
| **Mounting Holes** | 4× M3 (`3.2 mm` NPTH) at `110 × 82 mm` pitch (`5 mm` from edges) |
| **Microcontrollers** | 2× Seeed XIAO RP2040 (`U1` Board 1 `COM11` for M1/M2; `U2` Board 2 `COM7` for M3/M4; drop-in SAMD21 compatible) |
| **Stepper Drivers** | 4× TMC2208 StepStick (`A1`–`A4`), `MS1`/`MS2` tied to `GND` (fixed 1/8 microstepping = 1,600 pulses/rev) |
| **Power Input** | Single 12 V DC PSU via 2-pin 5.0 mm screw terminal (`J5`), star-routed `VMOT` (`2.0/1.5 mm`) + Star `GND` (`2.2/2.0 mm` + `B.Cu` pour) |
| **Single-Sided Bridges** | 7× top-side `10.16 mm` THT wire jumpers (`JP1`–`JP7`, 0 Ω or 22 AWG solid wire) strictly on `<20 mA` 3.3 V logic rails |

---

## 2. Step 1 — Create the KiCad Project & Design Rules

1. Open **KiCad** → **File → New Project…**, name it `cdpr_driver_board`.
2. Open the **PCB Editor**, then go to **File → Board Setup…**:
   - **Board Stackup → Physical Stackup**: Set Copper Layers to `2` (KiCad standard), but route **strictly on `B.Cu`** (or disable `F.Cu` in **Board Stackup → Board Editor Layers** if desired).
   - **Design Rules → Constraints**:
     - Minimum clearance: `0.35 mm`
     - Minimum track width: `0.40 mm`
     - Copper to edge clearance: `0.50 mm`
     - Copper to hole clearance: `0.35 mm`
     - Hole to hole clearance: `0.35 mm`
     - Minimum through hole: `0.70 mm`
   - **Design Rules → Net Classes**: Create three net classes and assign patterns:

| Net Class | Track Width | Clearance | Net Patterns |
|---|---|---|---|
| `Default` | `0.50 mm` | `0.40 mm` | Logic signals (`M*_STEP`, `M*_DIR`, `M*_EN`) |
| `LogicPower` | `0.60 mm` | `0.40 mm` | `/+3V3*` |
| `Power` | `1.20 mm` | `0.40 mm` | `/VMOT`, `/GND`, `/M*_1*`, `/M*_2*` |

*(Hand-route the main `VMOT` bus at `2.0 mm` with `1.5 mm` drops, and the Star `GND` spine at `2.2 mm` / `2.0 mm`.)*

---

## 3. Step 2 — Bill of Materials & Through-Hole Footprints (36 Parts)

Every component is through-hole (THT) and uses generous pads/drills suitable for both CNC milling and fab-house manufacturing:

| Qty | Reference(s) | Value | Local Footprint (`parts.pretty/`) | Standard KiCad 8/9 Equivalent / Key Dimensions |
|---:|---|---|---|---|
| 2 | `U1`, `U2` | `XIAO_RP2040_B1`, `XIAO_RP2040_B2` | `Seeed_XIAO_DIP14` | Custom 2×7 DIP, **15.24 mm** (0.6") row spacing, 2.54 mm pitch, `2.0×1.75 mm` oval pads, `1.0 mm` drill (use 2× 7-pin female sockets) |
| 4 | `A1`–`A4` | `TMC2208_M1`..`M4` | `TMC2208_StepStick_DIP16` | Custom 2×8 DIP, **12.70 mm** (0.5") row spacing, 2.54 mm pitch, `2.0×1.75 mm` oval pads, `1.0 mm` drill (use 2× 8-pin female sockets) |
| 4 | `J1`–`J4` | `M1_OIKEA_TAKANA`..`M4_VASEN_EDESSA` | `Conn_1x04_P2.54mm` | `Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical` (`1.0 mm` drill) |
| 1 | `J5` | `VMOT_12V` | `TerminalBlock_1x02_P5.00mm` | `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2_1x02_P5.00mm_Horizontal` (`2.8 mm` pads, `1.3 mm` drill) |
| 4 | `C1`–`C4` | `100uF_35V` (or `220uF`) | `CP_Radial_D8.0mm_P3.50mm` | `Capacitor_THT:CP_Radial_D8.0mm_P3.50mm` (`2.0 mm` pads, `0.9 mm` drill) |
| 6 | `C5`–`C10` | `100nF` | `C_Disc_D5.0mm_P5.08mm` | `Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm` (`1.9 mm` pads, `0.8 mm` drill) |
| 4 | `R1`–`R4` | `10k` | `R_Axial_DIN0207_P10.16mm` | `Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal` (`1.9 mm` pads, `0.8 mm` drill) |
| 7 | `JP1`–`JP7` | `0R_JMP` | `Jumper_Axial_P10.16mm` | `Jumper:SolderJumper` is SMD — use `Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal` or a 10.16 mm 2-pin wire jumper (`1.9 mm` pads, `0.9 mm` drill) |
| 4 | `H1`–`H4` | `M3` | `MountingHole_3.2mm_M3` | `MountingHole:MountingHole_3.2mm_M3` (NPTH) |

> **Critical footprint check:** Do **not** use 15.24 mm spacing for the TMC2208 StepStick! Real Pololu/StepStick drivers have **12.70 mm (0.50 in)** between the two 8-pin rows, while the Seeed XIAO has **15.24 mm (0.60 in)** between its two 7-pin rows.

---

## 4. Step 3 — Custom Symbol & Footprint Pinouts

If you create `Seeed_XIAO` and `TMC2208_StepStick` in KiCad's **Symbol Editor** and **Footprint Editor** (instead of importing `parts.kicad_sym` and `parts.pretty/`):

### Seeed XIAO RP2040 / SAMD21 (`15.24 mm` row pitch, top view, USB-C at top in 0° orientation)
- **Left column (top → bottom, `x = -7.62 mm`):** `1=D0`, `2=D1`, `3=D2`, `4=D3`, `5=D4`, `6=D5`, `7=D6`
- **Right column (bottom → top, `x = +7.62 mm`):** `8=D7`, `9=D8`, `10=D9`, `11=D10`, `12=3V3` (`power_out`), `13=GND` (`power_in`), `14=5V` (`power_in`)

### TMC2208 StepStick (`12.70 mm` row pitch, top view, EN at top-left in 0° orientation)
- **Left column (top → bottom, `x = -6.35 mm`):** `1=EN`, `2=MS1`, `3=MS2`, `4=PDN`, `5=NC`, `6=CLK`, `7=STEP`, `8=DIR`
- **Right column (bottom → top, `x = +6.35 mm`):** `9=GND_L`, `10=VIO` (`power_in`), `11=M1B`, `12=M1A`, `13=M2A`, `14=M2B`, `15=GND_M`, `16=VMOT` (`power_in`)

---

## 5. Step 4 — Schematic Capture (Schematic Editor)

1. Open **File → Page Settings…**: choose **A3** (Landscape) and fill in the Title Block (`CDPR Cube 4x TMC2208 Driver Board (Single-Sided THT)`, Rev `2.0`).
2. Place all 36 symbols and wire them using net labels (shortcut `L`) as listed below:

### A. Power, Bulk & Decoupling Capacitors, and `EN` Pull-Ups
- **12 V Power Terminal (`J5`):** Pin 1 → `VMOT`, Pin 2 → `GND`.
- **Bulk Electrolytic Caps (`C1`–`C4`, `100uF_35V`):** Pin 1 (+) → `VMOT`, Pin 2 (-) → `GND`.
- **3.3 V Decoupling Caps (`C5`–`C10`, `100nF`):** Pin 2 → `GND`; Pin 1 →
  - `C5`: `+3V3_A_M1`, `C6`: `+3V3_A_M2`, `C7`: `+3V3_B_M3`, `C8`: `+3V3_B_M4`, `C9`: `+3V3_A`, `C10`: `+3V3_B`.
- **Active-Low `EN` Pull-Ups (`R1`–`R4`, `10k`):**
  - `R1`: `+3V3_A_MID` ↔ `M1_EN`
  - `R2`: `+3V3_A` ↔ `M2_EN`
  - `R3`: `+3V3_B_MID` ↔ `M3_EN`
  - `R4`: `+3V3_B` ↔ `M4_EN`

### B. Top-Side 3.3 V Logic Wire Jumpers (`JP1`–`JP7`) & `PWR_FLAG`
To route 100% single-sided with zero vias while keeping power/motor traces uninterrupted, split the 3.3 V logic rail across seven `0R_JMP` jumpers:

| Jumper | Pin 1 Net | Pin 2 Net | Purpose |
|---|---|---|---|
| `JP1` | `+3V3_A` | `+3V3_A_MID` | Hops over `M2_EN`/`STEP`/`DIR` on right half |
| `JP2` | `+3V3_A_MID` | `+3V3_A_M2` | Hops over `A2`–`A1` `GND` backbone to `A2.VIO` |
| `JP3` | `+3V3_A_MID` | `+3V3_A_M1` | Hops over `M1_EN`/`STEP`/`DIR` to right corridor → `A1.VIO` |
| `JP4` | `+3V3_B` | `+3V3_B_MID` | Hops over `M4_EN`/`STEP`/`DIR` on left half |
| `JP5` | `+3V3_B_MID` | `+3V3_B_M4` | Hops over `A4`–`A3` `GND` backbone to `A4.VIO` |
| `JP6` | `+3V3_B_MID` | `+3V3_B_M3A` | Hops over `M3_EN`/`STEP`/`DIR` |
| `JP7` | `+3V3_B_M3A` | `+3V3_B_M3` | Hops over `A3`–`J5` `GND` backbone to `A3.VIO` |

- Place **4× `power:PWR_FLAG`** symbols on `+3V3_A_M1`, `+3V3_A_M2`, `+3V3_B_M3`, `+3V3_B_M4` (plus `VMOT` and `GND` if your `J5` pins are passive) so KiCad ERC knows the jumped `VIO` power-input pins are driven.

### C. Microcontrollers (`U1`, `U2`) — Canonical Dual-RP2040 Pinout
- **Board 1 (`U1`, Right — M1/M2):**
  - Pin 1 (`D0`) → `M1_EN`, Pin 2 (`D1`) → `M1_STEP`, Pin 3 (`D2`) → `M1_DIR`
  - Pin 8 (`D7`) → `M2_DIR`, Pin 9 (`D8`) → `M2_STEP`, Pin 10 (`D9`) → `M2_EN`
  - Pin 12 (`3V3`) → `+3V3_A`, Pin 13 (`GND`) → `GND`
  - Place **No-Connect (`Q`)** flags on pins `4, 5, 6, 7, 11, 14`.
- **Board 2 (`U2`, Left — M3/M4):**
  - Pin 1 (`D0`) → `M3_EN`, Pin 2 (`D1`) → `M3_STEP`, Pin 3 (`D2`) → `M3_DIR`
  - Pin 8 (`D7`) → `M4_DIR`, Pin 9 (`D8`) → `M4_STEP`, Pin 10 (`D9`) → `M4_EN`
  - Pin 12 (`3V3`) → `+3V3_B`, Pin 13 (`GND`) → `GND`
  - Place **No-Connect (`Q`)** flags on pins `4, 5, 6, 7, 11, 14`.

### D. Stepper Drivers (`A1`–`A4`) & Motor Headers (`J1`–`J4`)
For each channel `k ∈ {1, 2, 3, 4}` (`A1`/`J1` uses `+3V3_A_M1`, `A2`/`J2` uses `+3V3_A_M2`, `A3`/`J3` uses `+3V3_B_M3`, `A4`/`J4` uses `+3V3_B_M4`):
- `Ak.1 (EN)` → `Mk_EN`, `Ak.2 (MS1)` → `GND`, `Ak.3 (MS2)` → `GND`
- `Ak.4 (PDN)`, `Ak.5 (NC)`, `Ak.6 (CLK)` → **No-Connect (`Q`)** *(StepStick ties `CLK` onboard; leaving NC prevents shorting `INDEX`/`DIAG` on TMC2209 variants)*
- `Ak.7 (STEP)` → `Mk_STEP`, `Ak.8 (DIR)` → `Mk_DIR`
- `Ak.9 (GND_L)` → `GND`, `Ak.10 (VIO)` → `+3V3_*_Mk`
- `Ak.11` → `Mk_1B` → `Jk.1` *(NEMA 17 JST-PH #3)*
- `Ak.12` → `Mk_1A` → `Jk.2` *(NEMA 17 JST-PH #1)*
- `Ak.13` → `Mk_2A` → `Jk.3` *(NEMA 17 JST-PH #4)*
- `Ak.14` → `Mk_2B` → `Jk.4` *(NEMA 17 JST-PH #6)*
- `Ak.15 (GND_M)` → `GND`, `Ak.16 (VMOT)` → `VMOT`

### E. Run ERC
- Run **Inspect → Electrical Rules Checker (ERC)** and confirm **0 errors, 0 warnings**.

---

## 6. Step 5 — PCB Layout (PCB Editor)

### A. Import Netlist & Draw Board Outline
1. Open the **PCB Editor** and press **`F8`** (**Tools → Update PCB from Schematic**).
2. Switch to the **`Edge.Cuts`** layer and draw the `120.0 × 92.0 mm` chamfered rectangle (`2.5 mm` corner chamfers) connecting these 8 vertices in order:
   `(2.5, 0) → (117.5, 0) → (120, 2.5) → (120, 89.5) → (117.5, 92) → (2.5, 92) → (0, 89.5) → (0, 2.5) → (2.5, 0)`.

### B. Exact Component Placement Table
Press **`E`** on each footprint to enter its exact `X`, `Y` (mm, top-left board corner = `0, 0`), and `Orientation` (degrees CCW in KiCad):

| Ref | X (mm) | Y (mm) | Rot (°) | Placement Rationale |
|---|---:|---:|---:|---|
| `H1`–`H4` | `5, 115, 5, 115` | `5, 5, 87, 87` | `0` | Corner M3 mounting holes (`110 × 82 mm` pitch) |
| `J5` | `60.0` | `11.5` | `0` | Top-center 12 V PSU terminal block |
| `J4`, `J3`, `J2`, `J1` | `18.0, 44.0, 76.0, 102.0` | `11.5` | `180` | Top-edge motor headers; `180°` aligns `1B,1A,2A,2B` straight above drivers |
| `A4`, `A3`, `A2`, `A1` | `18.0, 44.0, 76.0, 102.0` | `35.5` | `90` | `90°` puts motor/power row on top (`y=29.15`) and logic row on bottom (`y=41.85`) |
| `C4`, `C3`, `C2`, `C1` | `9.5, 35.5, 67.5, 93.5` | `21.5` | `0` | 100 µF bulk caps directly above each driver's `VMOT`/`GND_M` pins |
| `C8`, `C7`, `C6`, `C5` | `26.89, 52.89, 84.89, 110.89` | `21.5` | `270` | 100 nF VIO caps (`pad 1` at `y=18.96`, `pad 2 GND` aligned above `GND_L`) |
| `U2`, `U1` | `31.0, 89.0` | `78.5` | `180` | Bottom-edge XIAO RP2040s; `180°` points USB-C cleanly out the bottom edge |
| `C10`, `C9` | `17.5, 75.5` | `82.3` | `270` | 100 nF 3.3 V decoupling caps directly beside XIAO `3V3`/`GND` pins |
| `R4`, `R2` | `10.5, 68.5` | `53.0` | `90` | 10 kΩ `EN` pull-ups for M4 & M2 |
| `R3`, `R1` | `31.0, 89.0` | `50.0` | `0` | 10 kΩ `EN` pull-ups for M3 & M1 |
| `JP4`, `JP1` | `21.0, 79.0` | `61.5` | `0` | Horizontal jumpers hopping `3V3` over M4/M2 control bus |
| `JP5`, `JP2` | `31.0, 89.0` | `36.0` | `90` | Vertical jumpers hopping `3V3` over `GND` backbone to `A4`/`A2` `VIO` |
| `JP6`, `JP3` | `34.5, 92.5` | `60.5` | `0` | Horizontal jumpers hopping `3V3` over M3/M1 control bus |
| `JP7` | `56.5` | `36.0` | `90` | Vertical jumper hopping `3V3` over `A3`–`J5` `GND` backbone to `A3` `VIO` |

### C. Single-Sided Routing Order (`B.Cu` Only, 0 Vias)
Select **`B.Cu`** as the active layer and route in this exact order (45° bends only):

1. **Motor coils (`1.2 mm`, 16 traces):** Straight vertical tracks from `A1..A4` pins `11, 12, 13, 14` directly up to `J1..J4` pins `1, 2, 3, 4`.
2. **`VMOT` high-current bus (`2.0 mm` trunk, `1.5 mm` drops):**
   - Run a horizontal `2.0 mm` trunk along the top at `y = 4.5 mm` from `x = 10.5 mm` to `x = 93.5 mm`, tapped directly from `J5.1`.
   - Drop `1.5 mm` vertical branches down into `C1..C4` pin 1 (`+`), then into `A1..A4` pin 16 (`VMOT`). *(For `C4+` at `x=7.75`, jog 45° from `x=10.5` so it stays well clear of mounting hole `H1`.)*
3. **Star `GND` backbone (`2.2 mm` spine, `2.0 mm` driver bar, `1.0–1.5 mm` taps):**
   - Route `J5.2` down to the center spine (`x = 60.0 mm`, `2.2 mm` wide) running vertically down to `y = 86.0 mm`.
   - Route a horizontal `2.0 mm` bar at `y = 35.5 mm` through the center of `A4`–`A3`–`A2`–`A1`, tapping each driver's `GND_M` (15), `MS1` (2), `MS2` (3), `GND_L` (9), `C_bulk-`, and `C_vio-`.
   - From `(60.0, 86.0)`, branch `1.5 mm` right to `C9.2` and along the bottom corridor (`y = 89.6 mm`) left to `C10.2`. Exit `U1.13`/`U2.13` (`GND`) horizontally left at `y = 83.58 mm` before dropping to `C9.2`/`C10.2` so you maintain `>1.1 mm` clearance from the adjacent `5V` pad (pin 14).
4. **3.3 V VIO jumper outputs (`0.6 mm`):**
   - Route `JP5.2 → C8.1 → A4.10`, `JP7.2 → C7.1 → A3.10`, `JP2.2 → C6.1 → A2.10`, `JP3.2` around the right edge (`x = 115.5 mm`) up to `C5.1 → A1.10`, and `JP6.2 → JP7.1`.
5. **Logic power & control signals (`0.6 mm` for `+3V3_*`, `0.5 mm` for `DIR`/`STEP`/`EN`):**
   - Route `+3V3_A_MID` / `+3V3_A` (right half) and `+3V3_B_MID` / `+3V3_B` (left half) first so jumper pockets stay open.
   - Route `DIR`, then `STEP`, then `EN` (innermost-first) from `U1` → `A1`/`A2` and `U2` → `A3`/`A4`.

### D. Bottom Ground Pour, Silkscreen & DRC
1. **Add Filled Zone (`Ctrl+Shift+Z`)** on **`B.Cu`**, net `GND`:
   - Clearance: `0.50 mm`, Min width: `0.40 mm`, Pad connection: `Thermal reliefs` (`0.50 mm` gap / `0.50 mm` spoke), Remove islands: `Always`.
   - Trace the zone `0.8 mm` inside the board edges (`3.5 mm` corner chamfers around `H1`–`H4`), then press **`B`** to fill.
2. Add **`F.Silkscreen`** labels (`CDPR CUBE 4x TMC2208 DRIVER REV 2.0 (1-SIDED THT)`, `M4 VASEN-EDESSA`, `M3 VASEN-TAKANA`, `M2 OIKEA-EDESSA`, `M1 OIKEA-TAKANA`, `12V IN`, `RP2040 B2 (M3/M4)`, `RP2040 B1 (M1/M2)`) and nudge any overlapping reference text (`A1`–`A4` to `y = 45.3 mm`, `JP2`/`JP5`/`JP7` below pad 1).
3. Run **Inspect → Design Rules Checker (DRC)** and verify **0 errors, 0 warnings**, **0 vias**, and **0 `F.Cu` copper items**.

---

## 7. Step 6 — Manufacturing (Aalto FabLab xTool F2 Ultra UV) & Assembly

Follow the Aalto FabLab **xTool F2 Ultra UV** laser workflow on **FR2** copper-clad boards (see `.agents/skills/pcb-manufacturing/SKILL.md`):

### A. Export Gerbers & Drills from KiCad
1. In the PCB Editor, open **File → Plot…**:
   - **Plot format:** `Gerber`
   - **Include Layers:** `B.Cu` and `Edge.Cuts` *(this single-sided THT design places all copper on `B.Cu` so components mount on the top and solder on the bottom; if engraving optional silkscreen on the copper side, include `B.Silkscreen`)*
   - **Plot on All Layers:** leave **everything unchecked**
   - Click **Plot**.
2. Click **Generate Drill Files…** → **Generate** to create the `.drl` drill file.

### B. Convert Gerbers to Colour-Grouped SVG in EasyTrace5000
1. Open [https://cam.eltryus.design/](https://cam.eltryus.design/) (EasyTrace5000 / EasyCAM5000) → **Start with Laser** → **Select UV**.
2. Assign the exported KiCad files and click **Process Files**:
   - `B.Cu` Gerber → **Isolation Routing**
   - `Edge.Cuts` Gerber → **Board Cutout**
   - `.drl` file → **Drilling**
   - Optional silkscreen Gerber → **Copper Clearing**
3. Under **Machine Settings**, set **SVG Grouping** to **Colour** (and assign a unique colour to **Clearing** if used).
4. Generate paths for each operation: set **Isolation Width** (e.g., `0.4 mm` clearance-safe width) → **Generate Laser Paths**, **Generate Drill Marks**, and **Generate Laser Cut Path**.
5. Open **Export Manager**, check **Export as single file**, and click **Export Files** to save the `.svg`.

### C. Engrave & Cut on the xTool F2 Ultra UV (xTool Studio)
1. **Power on** with the silver power button (if the red LED is on, twist the E-stop clockwise, press the reset button at the top of the black bar until the green LED lights up, then press the silver power button).
2. Open **xTool Studio**, create a new project, and **disconnect Aalto VPN** (Cisco VPN client in the taskbar tray → **Disconnect**) until xTool Studio shows **Ready**.
3. Turn **Auto mode** OFF, set mode to **Process on flat surface**, and select Material → **FR2** → **Apply**.
4. **Focus & off-center placement (optics protection):** Place the FR2 board in the center so the blue laser dot lands on it, close the enclosure, and click **Auto-measure**. Open the enclosure, move the FR2 board **slightly off-center toward the exhaust** (never lase reflective copper at dead center, and not too far back so cuts go through), close the enclosure, and click **Refresh background**.
5. Click **Import** to load the `.svg`, **mirror it horizontally** (required because `B.Cu` is viewed through the board from the top in KiCad and engraved copper-side-up on the laser bed), and position it on the board away from dead center.
6. In **Layer and object list**, assign presets by colour:
   - Traces → **Engrave** → `FR2 Traces`
   - Board cutout & drill holes → **Cut** → `FR2 Cut`
   - Silkscreen (optional) → **Engrave** → `FR2 Silkscreen Dark` or `FR2 Silkscreen Light`
7. **Safety & Run:** Turn on the **air filter** via remote (speed ~`20`; press Power if `--`, press `+` again if `AU`), verify all four interlocks (**air filter running**, **enclosure fully closed**, **safety key inserted**, **operator stays at machine — never leave unattended**), click **Process → Start**, and press the **orange xTool button**.
8. **Cleanup & shutdown:** Wipe the board clean, clear debris from between the black bed fins, and power off using the **silver power button** (never the E-stop).

### D. External PCB Fab House (Optional Alternative)
- Export `F.Cu` (empty), `B.Cu`, `F.Mask`, `B.Mask`, `F.Silkscreen`, `B.Silkscreen`, `Edge.Cuts`, plus Excellon drill files, and zip them for JLCPCB / PCBWay.

### E. Soldering & Power-Up Safety Checklist
1. Solder low-profile parts first: `JP1`–`JP7` (22 AWG wire jumpers) → `R1`–`R4` → `C5`–`C10` → 2.54 mm female sockets for `U1`/`U2` and `A1`–`A4` → `J1`–`J4` → `C1`–`C4` (check polarity!) → `J5`.
2. Insert `U1`/`U2` with **USB-C facing the bottom edge** and `A1`–`A4` with **VMOT/GND_M facing the top edge** (trimpot toward bottom-right).
3. **Power safety:** Connect only **one** 12 V PSU to `J5` (`Pin 1 = +12V`, `Pin 2 = GND`). Never tie two independent 12 V PSU `+` rails together at `J5`.
