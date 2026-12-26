"""Cross-check printed parts against the official hash-pinned SO-101 STS3215 STL.

Run with:
  uv run --no-project --with trimesh --with scipy --with manifold3d python servo_check.py
"""
import hashlib
import io
import json
import sys
from pathlib import Path
from urllib.request import urlopen
import numpy as np
import trimesh as tr

ROOT = Path(__file__).resolve().parent
URL = "https://raw.githubusercontent.com/TheRobotStudio/SO-ARM100/main/Simulation/SO101/assets/sts3215_03a_no_horn_v1.stl"
EXPECTED_SHA = "75EF3781B752E4065891AEA855E34DC161A38A549549CD0970CEDD07EAE6F887"

raw = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else urlopen(URL, timeout=30).read()
assert hashlib.sha256(raw).hexdigest().upper() == EXPECTED_SHA, "SO-101 STL hash mismatch!"

motor = tr.load_mesh(io.BytesIO(raw), file_type="stl")
assert motor.is_volume
motor.apply_scale(1000.0)
# Align with design.py: MOTOR_F = -2.0 (so robot Y = -MOTOR_F = +2.0), AXIS_D = 37.0 (Z = -37.0)
motor.apply_transform([
    [1, 0, 0, -12.5],
    [0, 0, -1, 2.0],
    [0, 1, 0, -37.0],
    [0, 0, 0, 1],
])
print("SO-101 STS3215 shell in robot coordinates:", motor.bounds.round(3), flush=True)

text = (ROOT / "geometry.js").read_text(encoding="utf-8")
models = json.loads(text.split("const models=", 1)[1].rstrip(";"))

for name, _, _, kind, group, vertices, triangles in models:
    if name in ("Servo", "Horn", "Idler", "Can", "CanTab"):
        continue
    mesh = tr.Trimesh(np.reshape(vertices, (-1, 3)), np.reshape(triangles, (-1, 3)))
    if np.any(mesh.bounds[0] >= motor.bounds[1]) or np.any(mesh.bounds[1] <= motor.bounds[0]):
        continue
    assert mesh.is_volume, name
    angles = np.linspace(0, 2 * np.pi, 36, endpoint=False) if kind == "turn" else [0.0]
    for theta in angles:
        obj = mesh.copy().apply_transform(
            tr.transformations.rotation_matrix(theta, [0, -1, 0], [0, 0, -37.0])
        )
        inter = tr.boolean.intersection([motor, obj], engine="manifold")
        assert abs(inter.volume) < 0.01, (name, np.degrees(theta), inter.volume)
    print(f"  {name:16s} CLEAR of SO-101 STS3215", flush=True)

print("SO-101 SERVO FIT CHECK PASSED", flush=True)
