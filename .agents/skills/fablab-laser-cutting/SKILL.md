---
name: fablab-laser-cutting
description: >-
  Aalto FabLab laser cutting and engraving guide covering the Epilog Fusion Pro
  48 CO2 laser cutter, approved/prohibited laser materials, xTool F2 Ultra 60W
  MOPA laser engraver, and xTool F2 Ultra UV laser engraver. Use when the user
  asks how to laser cut or engrave at Aalto FabLab, checks whether a material is
  safe to laser cut, sets up Epilog Fusion Pro 48 or xTool F2 Ultra, or needs
  FabLab laser safety and fume-extraction procedures. For PCB engraving on
  xTool F2 Ultra UV/MOPA, also see the pcb-manufacturing skill.
---

# Aalto FabLab Laser Cutting & Engraving

Category runbook for laser cutting and engraving machines at Aalto FabLab. Read the specific reference file before answering machine-specific questions.

## Machine & Reference Index

| Machine / Topic | Reference | Best For |
|---|---|---|
| **Epilog Fusion Pro 48** | [epilog-fusion-pro-48.md](./references/epilog-fusion-pro-48.md) | Sheet cutting & engraving (wood, plywood, acrylic, cardboard, paper, leather) |
| **Laser Cutter Materials** | [laser-cutter-materials.md](./references/laser-cutter-materials.md) | Checking safe vs. strictly prohibited materials before cutting |
| **xTool F2 Ultra 60W MOPA** | [xtool-f2-ultra-mopa.md](./references/xtool-f2-ultra-mopa.md) | Fiber/MOPA metal & plastic engraving/marking (and MOPA PCB engraving) |
| **xTool F2 Ultra UV** | [xtool-f2-ultra-uv.md](./references/xtool-f2-ultra-uv.md) | UV cold-marking, delicate materials, FR2 PCB engraving |

For full PCB fabrication (KiCad → EasyTrace5000 → xTool F2 Ultra UV/MOPA), use the `pcb-manufacturing` skill.

## Mandatory Safety Rules

- **Never cut prohibited materials** (always verify in [laser-cutter-materials.md](./references/laser-cutter-materials.md)): **PVC / vinyl / pleather / artificial leather** (chlorine gas destroys optics and is toxic), **ABS** (melts / cyanide), **thick (>1 mm) polycarbonate / Lexan** (catches fire), **HDPE** (melts / catches fire), fiberglass/FR4, and unknown plastics.
- **Fume extraction first:** On Epilog Fusion Pro 48, turn the fume extraction rotary timer switch clockwise to max before starting. On xTool F2 Ultra (MOPA & UV), turn on the active air filter unit before processing.
- **Never leave unattended:** Unattended laser operation is prohibited. On Epilog, confirm presence on the FabMan safety device every ~5 minutes when it blinks/beeps.
- **Interlocks & keys:** Epilog requires unlocking FabMan with the attached card and turning the physical key; xTool F2 Ultra requires the **safety USB key** (ask staff if missing) and a closed enclosure.

## Core Workflows

### Epilog Fusion Pro 48
1. Turn on fume extraction (rotary timer max) → unlock FabMan card → turn on laser physical key.
2. Load approved flat sheet material and focus the laser.
3. Log into the lab computer, prepare vector cut lines and raster engraving in Adobe Illustrator, and send to Epilog software with material-appropriate power/speed/frequency.
4. Stay at the machine, confirm FabMan presence prompts, and clean the bed after finishing.

### xTool F2 Ultra (60W MOPA & UV)
1. Log into the adjacent lab computer, **disable Aalto VPN**, and ensure connection to FabLab WiFi / device.
2. Open **xTool Studio**, connect to the laser device, and create a new project.
3. Verify the safety USB key is inserted, turn on the active air filter, keep the enclosure closed during processing, and stay by the machine.
