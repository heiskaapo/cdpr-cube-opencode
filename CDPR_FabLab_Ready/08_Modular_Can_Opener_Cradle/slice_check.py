"""Strict FDM 3D printing DFM audit + real PrusaSlicer support-free verification.

Checks every exported STL against:
  1. Single connected watertight manifold volume
  2. Flat on Z = 0 build plate
  3. Fits Prusa MK4 build volume (250 x 210 x 210 mm)
  4. Zero unsupported overhang slopes shallower than 45 deg (normal.z in (-0.99999, -0.71))
  5. Strict horizontal bridge short-side <= 5.0 mm (cad FDM ceiling rule)
  6. No sharp convex knife edges (< 45 deg dihedral angle)
  7. Real PrusaSlicer CLI G-code export with --no-support-material (0 support extrusion)

Run with:
  uv run --no-project --with trimesh --with scipy --with shapely python slice_check.py
"""
from pathlib import Path
import json
import re
import subprocess
import sys
import tempfile
import numpy as np
import trimesh
from shapely import Polygon, union_all

ROOT = Path(__file__).resolve().parent
SLICER = sys.argv[1] if len(sys.argv) > 1 else "C:/Program Files/Prusa3D/PrusaSlicer/prusa-slicer-console.exe"
counts = json.loads((ROOT / "counts.json").read_text())

SOLID_PARTS = {
    "drive_hub", "can_pry_lever", "proto_hub_arm", "tie",
    "tie_lock", "deck_lock", "phone_bar", "head_lock", "hub_lock",
}

results = []
for name, qty in counts.items():
    path = ROOT / "print" / f"{name}.stl"
    m = trimesh.load_mesh(path)
    assert m.is_volume and m.body_count == 1 and m.is_watertight, (name, m.is_volume, m.body_count, m.is_watertight)
    assert abs(m.bounds[0, 2]) < 0.02, (name, m.bounds[0, 2])
    assert m.extents[0] < 245 and m.extents[1] < 205 and m.extents[2] < 205, (name, m.extents)

    # 1. Check horizontal bridge / elevated downward ceiling widths
    floors = {}
    for n, tri in zip(m.face_normals, m.triangles):
        if n[2] < -0.9999 and tri[0, 2] > 0.05:
            floors.setdefault(round(float(tri[0, 2]), 2), []).append(Polygon(tri[:, :2]))
    widths = []
    for z_val, group in floors.items():
        u = union_all(group)
        for p in getattr(u, "geoms", [u]):
            x0, y0, x1, y1 = p.bounds
            widths.append((round(min(x1 - x0, y1 - y0), 3), z_val))
    max_bridge = max((w for w, _ in widths), default=0.0)

    # 2. Check down-facing overhang slopes (< 45 deg from horizontal -> normal.z < -0.71)
    slopes = m.face_normals[:, 2]
    steep_mask = (slopes < -0.71) & (slopes > -0.9999)
    steep_count = int(np.count_nonzero(steep_mask))
    steep_area = float(m.area_faces[steep_mask].sum()) if steep_count else 0.0

    # 3. Check convex knife edges (< 45 deg internal wedge angle -> exterior dihedral > 135 deg)
    # In trimesh, face_adjacency_angles is angle between outward normals;
    # a 45 deg material wedge has exterior normal angle 135 deg (pi - pi/4).
    # Convexity: check face_adjacency_convex
    knife_edges = 0
    if len(m.face_adjacency_angles):
        convex_acute = m.face_adjacency_convex & (m.face_adjacency_angles > np.radians(136.0))
        knife_edges = int(np.count_nonzero(convex_acute))

    print(
        f"{name:18s} {m.extents[0]:5.1f}x{m.extents[1]:5.1f}x{m.extents[2]:4.1f} mm | "
        f"max_bridge={max_bridge:4.2f} mm | steep={steep_count} ({steep_area:.2f} mm2) | knife={knife_edges}",
        flush=True,
    )
    assert steep_area < 0.05, (name, steep_count, steep_area)
    assert max_bridge <= 5.05, (name, widths)
    assert knife_edges == 0, (name, knife_edges)

    solid = name in SOLID_PARTS
    with tempfile.TemporaryDirectory() as temp:
        dest = Path(temp) / "sample.gcode"
        args = [
            SLICER, "--export-gcode", "--no-support-material", "--no-binary-gcode",
            "--layer-height", "0.2", "--first-layer-height", "0.2", "--nozzle-diameter", "0.4",
            "--filament-diameter", "1.75", "--filament-density", "1.27", "--perimeters", "4",
            "--top-solid-layers", "5", "--bottom-solid-layers", "5", "--skirts", "0",
            "--fill-density", "100%" if solid else "25%", "--fill-pattern", "rectilinear",
            "--bed-shape", "0x0,250x0,250x210,0x210", "--center", "125,105",
            "--output", str(dest), str(path),
        ]
        proc = subprocess.run(args, capture_output=True, text=True)
        if proc.returncode:
            raise RuntimeError(proc.stderr + proc.stdout)
        gc = dest.read_text(encoding="utf-8")
        assert "; support_material = 0" in gc and ";TYPE:Support" not in gc
        assert ";LAYER_CHANGE" in gc
        vol = float(re.search(r"filament used \[cm3\] = ([0-9.]+)", gc)[1])
        row = dict(
            part=name, qty=qty, size_mm=m.extents.round(2).tolist(), solid=solid,
            layers=gc.count(";LAYER_CHANGE"), max_bridge_mm=round(max_bridge, 2),
            steep_overhang_mm2=round(steep_area, 3), knife_edges=knife_edges,
            grams_each=round(vol * 1.27, 2),
        )
        results.append(row)

core_can_parts = [r for r in results if r["part"] not in ("proto_hub_arm", "proto_dock_bracket")]
print("Core + Can-Opener PETG total (g):", round(sum(r["qty"] * r["grams_each"] for r in core_can_parts), 1))
print("All parts incl. Proto Head PETG total (g):", round(sum(r["qty"] * r["grams_each"] for r in results), 1))
(ROOT / "slice_report.json").write_text(json.dumps(results, indent=2))
print("ALL FDM DFM & PRUSASLICER CHECKS PASSED", flush=True)
