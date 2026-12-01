---
name: fablab-3d-printing
description: >-
  Aalto FabLab 3D printing guide covering FDM printers (Prusa MK series, Prusa
  XL five-head multi-tool, Ultimaker, LulzBot Mini) and SLA resin 3D printing
  (Formlabs workflow, washing, curing, PPE). Use when the user asks how to 3D
  print at Aalto FabLab, book a printer, slice models, choose nozzles/materials
  (including abrasive filaments on Prusa XL), or safely run and wash SLA resin
  prints.
---

# Aalto FabLab 3D Printing (FDM & SLA)

Category runbook for FDM and SLA 3D printing at Aalto FabLab. Read the specific printer reference before giving detailed slicer, booking, or machine steps.

## Printer & Reference Index

| Printer / Process | Reference | Key Notes |
|---|---|---|
| **FDM Overview & Cheat Sheet** | [fdm-overview.md](./references/fdm-overview.md) | Printer list, booking, quiz, general FDM introduction cheat sheet |
| **Prusa FDM & Prusa XL (5-Head)** | [prusa-fdm-and-xl.md](./references/prusa-fdm-and-xl.md) | PrusaSlicer setup, materials, Prusa XL permit/booking/multi-tool config |
| **Ultimaker & LulzBot Mini** | [ultimaker-and-lulzbot.md](./references/ultimaker-and-lulzbot.md) | Ultimaker step-by-step workflow, first-time printing, LulzBot Mini resources |
| **SLA Resin 3D Printing** | [sla-3d-printing.md](./references/sla-3d-printing.md) | Supervised use, permit/print-setup booking, materials, printing, washing & PPE |

*(Note: The Aalto FabLab wiki also has a placeholder page for the Meltio M450 metal 3D printer with no published instructions yet—ask FabLab staff directly for Meltio M450 access.)*

## Mandatory Safety & Equipment Rules

- **SLA Resin PPE:** Always wear **nitrile gloves and safety goggles** when handling uncured resin, removing prints, or operating the wash/cure stations. SLA use follows supervised/print-setup booking rules.
- **Abrasive filaments on Prusa XL:** Use **only 0.6 mm or 0.8 mm nozzles** for abrasive materials (wood-fill, bronze-fill, carbon/glass-filled, etc.)—never standard brass 0.4 mm nozzles.
- **Booking & permits:** Check printer-specific permit/quiz requirements (FDM quiz, Prusa XL permit, SLA print-setup booking) before starting a job.

## Core Workflows

### FDM Printing (Prusa / Prusa XL / Ultimaker / LulzBot)
1. Book the printer and verify filament type/nozzle compatibility.
2. Slice the STL/3MF in the matching slicer (PrusaSlicer for Prusa/XL, Cura for Ultimaker) with FabLab profiles.
3. Inspect the build plate, start the print, and verify the first layer adheres cleanly before leaving.
4. After printing, let the plate cool, remove the part and purge lines, and leave the workspace clean.

### SLA Printing
1. Book a print setup session / confirm permit and account setup.
2. Prepare the job with approved resin (consult staff for custom materials).
3. Put on nitrile gloves and safety goggles before removing the finished print, washing in solvent, and post-curing.
