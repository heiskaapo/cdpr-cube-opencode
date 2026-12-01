---
name: fablab-3d-scanning
description: >-
  Aalto FabLab 3D scanning guide covering scanner selection (Artec Leo, Artec
  Eva, RIEGL VZ-400i terrestrial laser scanner, Creality Ferret, Intel
  RealSense D435i), wireless setup, data acquisition, point-cloud extraction,
  and MeshLab meshing. Use when the user asks which 3D scanner to use at Aalto
  FabLab or how to scan, transfer data, or process scans on the Artec Leo,
  RIEGL VZ-400i, or Creality Ferret.
---

# Aalto FabLab 3D Scanning

Category runbook for 3D scanning hardware and post-processing workflows at Aalto FabLab. Read the specific scanner reference for exact parameters and software steps.

## Scanner & Reference Index

| Scanner / Topic | Reference | Best For |
|---|---|---|
| **3D Scanning Overview** | [3d-scanning-overview.md](./references/3d-scanning-overview.md) | Comparing Artec Leo, Artec Eva, RIEGL VZ-400i, Intel RealSense D435i & access rules |
| **Artec Leo** | [artec-leo.md](./references/artec-leo.md) | Wireless handheld medium-to-large object scanning, booking & file storage |
| **RIEGL VZ-400i** | [riegl-vz-400i.md](./references/riegl-vz-400i.md) | Large-scale room/building/outdoor terrestrial LiDAR scanning, point-cloud isolation & MeshLab meshing |
| **Creality Ferret** | [creality-ferret.md](./references/creality-ferret.md) | Compact handheld scanning over wireless connection, preview/scan/optimization |

## Key Operational Notes

- **RIEGL VZ-400i USB transfer warning:** The RIEGL USB port prefers older **USB 2.0 drives with external power supply**; if the scanner ejects your USB drive with a sound effect during transfer, switch to a compatible USB 2.0 drive.
- **Scanner selection:** Match object scale and detail to the scanner (Creality Ferret / Artec Eva for small–medium objects, Artec Leo for untethered medium–large objects, RIEGL VZ-400i for architectural/environmental point clouds).
- **Point cloud to mesh:** For RIEGL VZ-400i scans, validate data, isolate the target object as a point cloud, delete unwanted vertices, and build the final mesh in **MeshLab**.
