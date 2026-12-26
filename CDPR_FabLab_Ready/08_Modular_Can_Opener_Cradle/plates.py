"""Pack three geometry-only 3MF build plates (Prusa MK4 250x210 mm) and validate with PrusaSlicer.

Run with:
  uv run --no-project --with trimesh --with scipy python plates.py
"""
from collections import Counter
import json
import math
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile
import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "plates"
OUT.mkdir(exist_ok=True)
SLICER = sys.argv[1] if len(sys.argv) > 1 else "C:/Program Files/Prusa3D/PrusaSlicer/prusa-slicer-console.exe"

LAYOUT = {
    "01_tray_and_dock": [
        ("tray", 125, 62, 90),
        ("dock_plate", 72, 162, 0),
        ("rear", 184, 162, 0),
    ],
    "02_sleeve_and_heads": [
        ("sleeve", 68, 48, 0),
        ("can_rim_saddle", 180, 48, 0),
        ("proto_dock_bracket", 125, 108, 0),
    ],
    "03_drive_and_locks_solid": [
        ("drive_hub", 35, 35, 0),
        ("can_pry_lever", 85, 42, 0),
        ("proto_hub_arm", 135, 43, 0),
        ("head_lock", 195, 45, 0),
        ("head_lock", 215, 45, 0),
        ("phone_bar", 30, 130, 0),
        ("phone_bar", 50, 130, 0),
        ("deck_lock", 72, 120, 0),
        ("deck_lock", 92, 120, 0),
        ("tie", 114, 120, 0),
        ("tie", 134, 120, 0),
        ("tie", 154, 120, 0),
        ("tie", 174, 120, 0),
        ("hub_lock", 198, 120, 0),
        ("tie_lock", 175, 175, 0),
        ("tie_lock", 192, 175, 0),
        ("tie_lock", 209, 175, 0),
        ("tie_lock", 226, 175, 0),
    ],
}

counts = {k: v for k, v in json.loads((ROOT / "counts.json").read_text()).items() if v > 0}
assert Counter(n for row in LAYOUT.values() for n, *_ in row) == Counter(counts), "Plate counts mismatch!"

for plate_name, row in LAYOUT.items():
    resources = []
    build = []
    boxes = []
    for idx, (name, x, y, angle) in enumerate(row, 1):
        m = trimesh.load_mesh(ROOT / "print" / f"{name}.stl")
        m.apply_transform(trimesh.transformations.rotation_matrix(math.radians(angle), [0, 0, 1]))
        m.apply_translation([x, y, 0.0])
        lo, hi = m.bounds[:, :2]
        assert min(lo) > 6.0 and hi[0] < 244.0 and hi[1] < 204.0, (plate_name, name, lo, hi)
        for a, b in boxes:
            assert np.any(a > hi + 4.0) or np.any(lo > b + 4.0), (plate_name, name, "too close")
        boxes.append((lo, hi))
        verts = "".join(f'<vertex x="{vx:.5f}" y="{vy:.5f}" z="{vz:.5f}"/>' for vx, vy, vz in m.vertices)
        faces = "".join(f'<triangle v1="{f0}" v2="{f1}" v3="{f2}"/>' for f0, f1, f2 in m.faces)
        resources.append(
            f'<object id="{idx}" type="model" name="{name}"><mesh>'
            f"<vertices>{verts}</vertices><triangles>{faces}</triangles></mesh></object>"
        )
        build.append(f'<item objectid="{idx}"/>')

    dest = OUT / f"{plate_name}.3mf"
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>'
            "</Types>",
        )
        z.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Target="/3D/3dmodel.model" Id="r1" '
            'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
        )
        z.writestr(
            "3D/3dmodel.model",
            '<model unit="millimeter" xml:lang="en-US" '
            'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
            f"<resources>{''.join(resources)}</resources><build>{''.join(build)}</build></model>",
        )

    with tempfile.TemporaryDirectory() as temp:
        gcode_path = Path(temp) / "plate.gcode"
        subprocess.run(
            [
                SLICER, "--export-gcode", "--no-support-material", "--no-binary-gcode",
                "--layer-height", "0.2", "--first-layer-height", "0.2", "--nozzle-diameter", "0.4",
                "--filament-diameter", "1.75", "--filament-density", "1.27", "--perimeters", "4",
                "--top-solid-layers", "5", "--bottom-solid-layers", "5", "--skirts", "0",
                "--fill-density", "100%" if plate_name.startswith("03") else "25%",
                "--fill-pattern", "rectilinear",
                "--bed-shape", "0x0,250x0,250x210,0x210", "--center", "125,105",
                "--output", str(gcode_path), str(dest),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        gc = gcode_path.read_text(encoding="utf-8")
        assert "; support_material = 0" in gc and ";TYPE:Support" not in gc and ";LAYER_CHANGE" in gc
        cm3 = [s for s in gc.splitlines() if s.startswith("; filament used [cm3]")]
        grams = [s for s in gc.splitlines() if s.startswith("; filament used [g]")]
        print(f"{plate_name:26s} {len(row):2d} pcs | {cm3[0] if cm3 else ''} | {grams[0] if grams else ''}", flush=True)

print("ALL 3MF PLATES PACKED & SLICED SUPPORT-FREE", flush=True)
