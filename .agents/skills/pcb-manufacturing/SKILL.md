---
name: pcb-manufacturing
description: >-
  End-to-end PCB manufacturing workflow for Aalto FabLab using KiCad,
  EasyTrace5000 (EasyCAM5000), and the xTool F2 Ultra UV laser on FR2
  copper-clad boards. Use when the user asks how to manufacture, engrave,
  laser-cut, or fabricate a PCB at FabLab, export KiCad Gerbers/drills for UV
  laser engraving, convert Gerbers to SVG in EasyTrace5000, configure xTool
  Studio presets (FR2 Traces/Cut/Silkscreen), or troubleshoot the xTool F2 Ultra
  UV setup (E-stop, VPN, focus, placement, air filter).
---

# PCB Manufacturing (xTool F2 Ultra UV — Aalto FabLab)

Guided runbook for fabricating FR2 PCBs from KiCad designs on the Aalto FabLab **xTool F2 Ultra UV** laser. Detailed reference, troubleshooting, and exact UI labels are in [xtool-f2-ultra-uv-guide.md](./references/xtool-f2-ultra-uv-guide.md).

## Safety Rules (Always Enforce)

Include these warnings whenever guiding a live laser run:

- **Laser hazard:** Keep the enclosure properly closed before and during processing. Never open it while running.
- **Supervision:** Never leave the machine unattended while processing. Press the **Emergency Stop** only in an actual emergency (never as a power switch).
- **Pre-run interlocks:** Air filter must be running (speed ~20) and the machine **safety key** must be inserted (ask FabLab staff if missing).
- **Optics protection:** After measuring focus in the center, always move the FR2 board slightly **off-center toward the exhaust** before engraving/cutting so the reflective copper does not bounce the UV beam back into the optics.

## End-to-End Workflow

### 1. Export Gerbers & Drills from KiCad

In KiCad PCB Editor (**File → Plot**):

- **Plot format:** `Gerber`
- **Include Layers:** `F.Cu` and `Edge.Cuts` (plus `F.Silkscreen` if engraving silkscreen)
- **Plot on All Layers:** leave **everything unchecked**
- Click **Plot** to export Gerbers.
- If the board has holes: click **Generate Drill Files** → **Generate**.

> If automating from a `.kicad_pcb` in the repo with `kicad-cli` installed, you can export `F.Cu,Edge.Cuts` (and optionally `F.Silkscreen`) via `kicad-cli pcb export gerbers` and drills via `kicad-cli pcb export drill`, then verify the output directory contains the `.gbr` and `.drl` files before handing them to EasyTrace5000.

### 2. Generate Colour-Grouped SVG in EasyTrace5000

1. Open [https://cam.eltryus.design/](https://cam.eltryus.design/) and launch **EasyTrace5000** (or run locally from `https://github.com/RicardoJCMarques/EasyCAM5000` with `python3 -m http.server`).
2. Click **Start with Laser** → **Select UV**.
3. Assign KiCad files to operations and click **Process Files**:
   - `F.Cu` Gerber → **Isolation Routing**
   - `Edge.Cuts` Gerber → **Board Cutout**
   - Drill file (`.drl`) → **Drilling**
   - `F.Silkscreen` Gerber (optional) → **Copper Clearing**
4. Under **Machine Settings** (right panel): set **SVG Grouping** to **Colour**. If engraving silkscreen, set **Clearing** under **Layer Colours** to a unique colour.
5. Generate laser paths for each operation:
   - **Isolation Routing:** set an appropriate **Isolation Width** for the board → **Generate Laser Paths**
   - **Drilling** (if applicable): **Generate Drill Marks**
   - **Board Cutout:** **Generate Laser Cut Path**
   - **Copper Clearing** (optional silkscreen): **Generate Laser Paths**
6. Open **Export Manager**, name the output, check **Export as single file**, and click **Export Files** to save the `.svg`.

### 3. Prepare the xTool F2 Ultra UV & xTool Studio

1. **Power on** with the silver power button (light ring illuminates). If it will not turn on and the red LED is lit, release the E-stop by twisting clockwise, press the **reset** button at the top of the black bar until the green LED lights up, then press the silver power button.
2. Open **xTool Studio** on the FabLab PC and create a new project.
3. **Disconnect Aalto VPN** (Cisco VPN client in the taskbar tray → **Disconnect**). Confirm xTool Studio shows **Ready** (if not, re-check VPN or use **Connect device → Connect**).
4. Turn **Auto mode** off and set mode to **Process on flat surface**.
5. Select material: click **Unknown Material** → choose **FR2** → **Apply**.
6. **Focus:** place the FR2 board in the center so the blue laser dot lands on it, close the enclosure, and click **Auto-measure**.
7. **Reposition off-center:** open the enclosure, move the FR2 board slightly off-center toward the exhaust (avoid dead center to prevent optics reflection damage; avoid too far back so cuts go through), close the enclosure, and click **Refresh background**.

### 4. Configure Layers & Run the Job

1. Click **Import** and load the `.svg` from EasyTrace5000; position it on the board in the camera view (away from dead center).
2. Open **Layer and object list** (bottom-left) and assign presets by colour layer:
   - Traces → **Engrave** → `FR2 Traces`
   - Board cutout & drill holes → **Cut** → `FR2 Cut`
   - Silkscreen (optional) → **Engrave** → `FR2 Silkscreen Dark` or `FR2 Silkscreen Light` (can also be overridden per individual object/text)
3. Deselect all objects (`◀️` or click empty canvas) to verify the layer settings overview.
4. Click **Process** → optionally **Preview Processing Path** → click **Start** to send the job to the machine.
5. **Turn on the air filter** via remote (`+` to check; if `--` appears press Power; if `AU` appears press `+` again; set speed to ~`20`).
6. Confirm the **4-point pre-run checklist**: air filter running, enclosure fully closed, safety key present, operator staying at the machine.
7. Press the **orange xTool button** on the controller to start engraving/cutting and stay by the machine until it beeps and xTool Studio reports finished.

### 5. Post-Run Cleanup & Shutdown

- Remove the board and wipe it clean.
- Clear debris/bits left between the black bed fins.
- Power off using the **silver power button** (never the E-stop).

## How to Assist the User

- **Design-to-fab check:** When the user has a KiCad project in the workspace, check layer readiness (`F.Cu`, `Edge.Cuts`, optional `F.Silkscreen`, drill holes) and offer exact export steps or `kicad-cli` export if available.
- **Step-by-step guidance:** Walk through one stage at a time (KiCad → EasyTrace5000 → xTool Studio → Run) if the user is at the machine, always surfacing the off-center placement and air-filter/enclosure safety checks before they press Start.
- **Troubleshooting:** Consult [references/xtool-f2-ultra-uv-guide.md](./references/xtool-f2-ultra-uv-guide.md) for E-stop recovery, VPN connection issues, incomplete cuts, and air filter remote states.
