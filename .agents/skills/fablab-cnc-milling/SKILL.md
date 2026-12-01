---
name: fablab-cnc-milling
description: >-
  Aalto FabLab CNC milling guide covering the Recontech 1312 large-format CNC
  router (2D/2.5D VCarve, Fusion 360 3D milling, FreeCAD 2.5D), the Roland
  Modela MDX-40 desktop mill (3D milling and 4th-axis DeskProto rotary milling),
  and milling wax recycling. Use when the user asks how to CNC mill wood, foam,
  wax, or plastics at Aalto FabLab, calculate feeds and speeds, set up VCarve,
  Fusion 360, or DeskProto toolpaths, or operate the Recontech 1312 or MDX-40.
  For PCB milling on SRM-20, MDX-40, or Bungard CCD, use pcb-manufacturing.
---

# Aalto FabLab CNC Milling

Category runbook for 2D, 2.5D, 3D, and 4th-axis CNC milling at Aalto FabLab. Read the relevant reference file before giving machine-specific setup or CAM steps.

## Machine & Reference Index

| Machine / Workflow | Reference | Covers |
|---|---|---|
| **Recontech 1312 Overview** | [recontech-1312-overview.md](./references/recontech-1312-overview.md) | Specs (max 20,000 RPM), materials, tools, access, 4-step tutorial overview |
| **Recontech 1312 2D / 2.5D Workflow** | [recontech-1312-2d-workflow.md](./references/recontech-1312-2d-workflow.md) | Feed-rate calculation, VCarve (dog-bones, tabs, nesting, toolpaths), machine setup, machining, finishing, FreeCAD 2.5D sample |
| **Recontech 1312 3D & Fusion 360** | [recontech-1312-fusion360-3d.md](./references/recontech-1312-fusion360-3d.md) | Fusion 360 post-processor/plugin, tool library setup, stock, 3D milling operations, simulation, Projects 1 & 2 |
| **Roland Modela MDX-40 (3D & 4th Axis) + Wax** | [roland-mdx-40-3d-milling.md](./references/roland-mdx-40-3d-milling.md) | MDX-40 3D milling, ZCL-40 rotary 4th-axis + VPanel + DeskProto G-code, recycling milling wax (100–110 °C) |

For PCB milling (SRM-20, MDX-40, Bungard CCD/CCD2), use the `pcb-manufacturing` skill.

## Mandatory Safety & Collision Checks

- **Feeds & speeds:** Always calculate and verify feed rate and spindle RPM for your bit and material before cutting; wrong values break bits or eject workpieces.
- **Dust shoe collisions:** CAM simulations (VCarve / Fusion 360) **do not simulate the dust shoe**—verify Z clearance and swivel the dust shoe carefully into place without bumping the endmill.
- **Spoilboard awareness:** Only allow cut depth slightly deeper than material thickness when intentionally cutting into the spoilboard (and never into clamps/fixtures).
- **MDX-40 4th-axis Z clearance:** The ZCL-40 rotary axis significantly reduces Z travel; verify endmill length, stock dimensions, and custom machining area so the spindle/bit never hits the rotary chuck or base.
- **Wax recycling:** Melt milling wax slowly at **100–110 °C** and never exceed **~120 °C** (overheating degrades polymers/machinability).

## Core Workflows

### Recontech 1312 (2D/2.5D via VCarve or 3D via Fusion 360)
1. **Design & CAM:** Calculate feed rate; prepare toolpaths with dog-bones and tabs in VCarve (2D/2.5D) or configure the FabLab tool library and post-processor in Fusion 360 (3D); simulate thoroughly.
2. **Machine setup:** Secure stock to the bed, install the correct collet/bit, set XY and Z origins accurately, and position the dust shoe.
3. **Machining & finishing:** Run the job under supervision, remove tabs/finish parts, vacuum the bed, and return tools.

### Roland MDX-40 (3D & 4th-Axis Rotary)
1. Install stock (or mount the ZCL-40 rotary axis and connect its cable).
2. Configure VPanel (G-code command set and coordinate system) and zero origins.
3. Generate roughing, finishing, and optional detailing toolpaths in DeskProto (be extra careful with tiny detailing bits) and run.
