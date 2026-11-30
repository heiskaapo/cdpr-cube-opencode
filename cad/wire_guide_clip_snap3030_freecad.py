"""Parametric FreeCAD 1.0 generator for the Snap-In Clip3030 + Elliptical Wire-Guide Ring.

Imports the user's Clip3030.3mf snap-in 3030 rail clip, converts it into a clean
manifold B-Rep solid centered at X=0, Y=0 (rail seating flange), Z=0, and extends a
parametric elliptical torus (constant 3.0 mm circular tube cross-section) outwards
from the clip's exterior arch apex (+Y) while keeping the side flex arms unobstructed
so the clip still snaps cleanly into an 8 mm 3030 T-slot.

Run with:
  "C:\Program Files\FreeCAD 1.0\bin\python.exe" cad\wire_guide_clip_snap3030_freecad.py
"""

import os

import FreeCAD as App
import Mesh
import Part
import Sketcher

CAD_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(CAD_DIR, "out")
FC_DIR = os.path.join(OUT_DIR, "freecad")
STL_DIR = os.path.join(OUT_DIR, "stl")
ASSETS_DIR = os.path.join(CAD_DIR, "assets")

os.makedirs(FC_DIR, exist_ok=True)
os.makedirs(STL_DIR, exist_ok=True)
os.makedirs(ASSETS_DIR, exist_ok=True)

CLIP_3MF_CANDIDATES = [
    os.path.join(ASSETS_DIR, "Clip3030.3mf"),
    r"C:\Users\aapoh\Downloads\Clip3030.3mf",
]

# Measured geometry of Clip3030.3mf in its original coordinates:
#   Center X = 90.00 mm, Rail seating flange Y = 90.00 mm, Z = 0.00 .. 7.00 mm
# After shifting by (-90.0, -90.0, -3.5):
#   Snap legs:     Y = -6.17 ..  0.00 mm (insert into 8 mm 3030 T-slot)
#   Rail face:     Y =  0.00 mm
#   Exterior arch: Y =  0.00 .. +6.17 mm (inner arch roof at Y = +4.65 mm)
#   Thickness:     Z = -3.50 .. +3.50 mm (7.00 mm total)
CLIP_SHIFT = App.Vector(-90.0, -90.0, -3.5)
ARCH_APEX_Y = 6.17


def find_clip_3mf() -> str:
    for path in CLIP_3MF_CANDIDATES:
        if os.path.exists(path):
            return path
    raise FileNotFoundError(f"Could not find Clip3030.3mf in: {CLIP_3MF_CANDIDATES}")


def mesh_to_clean_solid(path: str, shift: App.Vector) -> Part.Shape:
    m = Mesh.Mesh(path)
    m.translate(shift.x, shift.y, shift.z)
    shape = Part.Shape()
    shape.makeShapeFromMesh(m.Topology, 0.05)
    solid = Part.makeSolid(shape)
    try:
        refined = solid.removeSplitter()
        if refined.isValid() and len(refined.Solids) == 1:
            return refined
    except Exception:
        pass
    return solid


def build_document(
    suffix: str = "",
    r_len: float = 14.0,
    r_wid: float = 7.0,
    r_tube: float = 3.0,
    ring_start_y: float = 5.8,
    bridge_w: float = 5.0,
    bridge_start_y: float = 5.0,
    bridge_end_y: float = 10.2,
):
    clip_3mf = find_clip_3mf()
    base_name = f"wire_guide_clip_snap3030{suffix}"
    doc = App.newDocument(base_name)

    # ------------------------------------------------------------------
    # 1. Parametric Spreadsheet (edit any value in FreeCAD & recompute!)
    # ------------------------------------------------------------------
    sheet = doc.addObject("Spreadsheet::Sheet", "Params")
    sheet.Label = "Params"

    params = [
        ("A1", "Parameter", "B1", "Value", "C1", "Notes"),
        ("A2", "EllipseLengthR", "B2", f"{r_len:.1f} mm", "C2", "Semi-major radius extending outwards (+Y); inner length = 2*(LengthR - TubeR)"),
        ("A3", "EllipseWidthR", "B3", f"{r_wid:.1f} mm", "C3", "Semi-minor radius across width (X); inner width = 2*(WidthR - TubeR)"),
        ("A4", "TubeRadius", "B4", f"{r_tube:.1f} mm", "C4", "Constant circular tube cross-section radius (matches previous 3 mm torus)"),
        ("A5", "RingStartY", "B5", f"{ring_start_y:.1f} mm", "C5", "Y where outer bottom crown of elliptical ring meets clip arch apex (6.17 mm)"),
        ("A6", "BridgeWidth", "B6", f"{bridge_w:.1f} mm", "C6", "Centered neck width on arch apex (keeps side flex arms free to snap in)"),
        ("A7", "BridgeStartY", "B7", f"{bridge_start_y:.1f} mm", "C7", "Bottom of mounting neck inside solid arch apex (above +4.65 mm inner ceiling)"),
        ("A8", "BridgeEndY", "B8", f"{bridge_end_y:.1f} mm", "C8", "Top of mounting neck embedded inside lower ring wall (below +11.8 mm inner hole)"),
    ]
    for c1, v1, c2, v2, c3, v3 in params:
        sheet.set(c1, v1)
        sheet.set(c2, v2)
        sheet.set(c3, v3)

    sheet.setAlias("B2", "EllipseLengthR")
    sheet.setAlias("B3", "EllipseWidthR")
    sheet.setAlias("B4", "TubeRadius")
    sheet.setAlias("B5", "RingStartY")
    sheet.setAlias("B6", "BridgeWidth")
    sheet.setAlias("B7", "BridgeStartY")
    sheet.setAlias("B8", "BridgeEndY")
    doc.recompute()

    y_center = ring_start_y + r_len + r_tube

    # ------------------------------------------------------------------
    # 2. Import Snap-In Clip3030 Base (centered, rail face at Y = 0)
    # ------------------------------------------------------------------
    clip_solid = mesh_to_clean_solid(clip_3mf, CLIP_SHIFT)
    clip_obj = doc.addObject("Part::Feature", "Clip3030Base")
    clip_obj.Label = "Clip3030"
    clip_obj.Shape = clip_solid

    # ------------------------------------------------------------------
    # 3. Sketch 1: Elliptical Sweep Path on XY Plane (extending along +Y)
    # ------------------------------------------------------------------
    path_sk = doc.addObject("Sketcher::SketchObject", "EllipsePath")
    path_sk.Label = "EllipsePath"
    path_sk.Placement = App.Placement(
        App.Vector(0.0, y_center, 0.0),
        App.Rotation(App.Vector(0, 0, 1), 0),
    )

    ellipse = Part.Ellipse(
        App.Vector(0.0, r_len, 0.0),
        App.Vector(r_wid, 0.0, 0.0),
        App.Vector(0.0, 0.0, 0.0),
    )
    e_idx = path_sk.addGeometry(ellipse, False)
    path_sk.exposeInternalGeometry(e_idx)

    major_line_idx = None
    minor_line_idx = None
    for idx in range(path_sk.GeometryCount):
        if idx == e_idx:
            continue
        geom = path_sk.Geometry[idx]
        if isinstance(geom, Part.LineSegment):
            d = geom.EndPoint - geom.StartPoint
            if abs(d.y) > abs(d.x):
                major_line_idx = idx
            else:
                minor_line_idx = idx

    path_sk.addConstraint(Sketcher.Constraint("Coincident", e_idx, 3, -1, 1))
    if major_line_idx is not None:
        path_sk.addConstraint(Sketcher.Constraint("Vertical", major_line_idx))
        c_len = path_sk.addConstraint(Sketcher.Constraint("Distance", major_line_idx, 2.0 * r_len))
        path_sk.renameConstraint(c_len, "MajorDiameter")
        path_sk.setExpression(f"Constraints[{c_len}]", "2 * Params.EllipseLengthR")
    if minor_line_idx is not None:
        c_wid = path_sk.addConstraint(Sketcher.Constraint("Distance", minor_line_idx, 2.0 * r_wid))
        path_sk.renameConstraint(c_wid, "MinorDiameter")
        path_sk.setExpression(f"Constraints[{c_wid}]", "2 * Params.EllipseWidthR")

    path_sk.setExpression("Placement.Base.y", "Params.RingStartY + Params.EllipseLengthR + Params.TubeRadius")

    # ------------------------------------------------------------------
    # 4. Sketch 2: Circular Tube Cross-Section (constant 3 mm radius)
    # ------------------------------------------------------------------
    prof_sk = doc.addObject("Sketcher::SketchObject", "TubeProfile")
    prof_sk.Label = "TubeProfile"
    prof_sk.Placement = App.Placement(
        App.Vector(0.0, y_center, 0.0),
        App.Rotation(App.Vector(1, 0, 0), 90),
    )

    circ = Part.Circle(App.Vector(r_wid, 0.0, 0.0), App.Vector(0, 0, 1), r_tube)
    c_idx = prof_sk.addGeometry(circ, False)
    prof_sk.addConstraint(Sketcher.Constraint("PointOnObject", c_idx, 3, -1))
    c_off = prof_sk.addConstraint(Sketcher.Constraint("DistanceX", -1, 1, c_idx, 3, r_wid))
    prof_sk.renameConstraint(c_off, "ProfileOffsetX")
    c_rad = prof_sk.addConstraint(Sketcher.Constraint("Radius", c_idx, r_tube))
    prof_sk.renameConstraint(c_rad, "TubeRadius")

    prof_sk.setExpression(f"Constraints[{c_off}]", "Params.EllipseWidthR")
    prof_sk.setExpression(f"Constraints[{c_rad}]", "Params.TubeRadius")
    prof_sk.setExpression("Placement.Base.y", "Params.RingStartY + Params.EllipseLengthR + Params.TubeRadius")

    # ------------------------------------------------------------------
    # 5. Sweep Circle Around Ellipse -> Constant-Radius Elliptical Torus
    # ------------------------------------------------------------------
    sweep = doc.addObject("Part::Sweep", "EllipticalTorus")
    sweep.Label = "EllipticalTorus"
    sweep.Sections = [prof_sk]
    sweep.Spine = (path_sk, ["Edge1"])
    sweep.Solid = True
    sweep.Frenet = True

    # ------------------------------------------------------------------
    # 6. Centered Apex Mounting Bridge (preserves snap-leg spring flex!)
    # ------------------------------------------------------------------
    bridge = doc.addObject("Part::Box", "MountingBridge")
    bridge.Label = "MountingBridge"
    bridge.setExpression("Length", "Params.BridgeWidth")
    bridge.setExpression("Width", "Params.BridgeEndY - Params.BridgeStartY")
    bridge.setExpression("Height", "2 * Params.TubeRadius")
    bridge.setExpression("Placement.Base.x", "-Params.BridgeWidth / 2")
    bridge.setExpression("Placement.Base.y", "Params.BridgeStartY")
    bridge.setExpression("Placement.Base.z", "-Params.TubeRadius")

    # ------------------------------------------------------------------
    # 7. Fuse Everything into One Printable Solid
    # ------------------------------------------------------------------
    fused = doc.addObject("Part::MultiFuse", "WireGuideClipSnap3030")
    fused.Label = "WireGuideClipSnap3030"
    fused.Shapes = [clip_obj, sweep, bridge]
    fused.Refine = False  # Preserve mesh-derived clip faces cleanly without slow splitter pass

    doc.recompute()

    shape = fused.Shape
    verts, _ = shape.tessellate(0.08)
    xs = [v.x for v in verts]
    ys = [v.y for v in verts]
    zs = [v.z for v in verts]
    print("=== SNAP-IN CLIP3030 WIRE GUIDE GEOMETRY CHECK ===")
    print(f"Valid:     {shape.isValid()}")
    print(f"Solids:    {len(shape.Solids)}")
    print(f"Volume:    {shape.Volume:.2f} mm^3")
    print(f"Actual X:  {min(xs):.2f} .. {max(xs):.2f} (len {max(xs) - min(xs):.2f} mm)")
    print(f"Actual Y:  {min(ys):.2f} .. {max(ys):.2f} (len {max(ys) - min(ys):.2f} mm)")
    print(f"Actual Z:  {min(zs):.2f} .. {max(zs):.2f} (len {max(zs) - min(zs):.2f} mm)")

    if not shape.isValid() or len(shape.Solids) != 1:
        raise RuntimeError(f"Geometry invalid! isValid={shape.isValid()}, solids={len(shape.Solids)}")

    fc_path = os.path.join(FC_DIR, f"{base_name}.FCStd")
    step_path = os.path.join(OUT_DIR, f"{base_name}.step")
    stl_path = os.path.join(STL_DIR, f"{base_name}.stl")

    doc.saveAs(fc_path)
    Part.export([fused], step_path)
    Mesh.export([fused], stl_path)

    print(f"Saved FCStd: {fc_path}")
    print(f"Saved STEP:  {step_path}")
    print(f"Saved STL:   {stl_path}")

    App.closeDocument(doc.Name)


def build_all():
    # Standard elongated version (34 mm ring outer / 22 mm inner length, 20 mm outer / 8 mm inner width)
    build_document(
        suffix="",
        r_len=14.0,
        r_wid=7.0,
        r_tube=3.0,
        ring_start_y=5.8,
        bridge_w=5.0,
        bridge_start_y=5.0,
        bridge_end_y=10.2,
    )
    # Short / low-leverage version (24 mm ring outer / 12 mm inner length, 18 mm outer / 6 mm inner width)
    build_document(
        suffix="_short",
        r_len=9.0,
        r_wid=6.0,
        r_tube=3.0,
        ring_start_y=5.8,
        bridge_w=5.0,
        bridge_start_y=5.0,
        bridge_end_y=9.8,
    )


if __name__ in ("__main__", "wire_guide_clip_snap3030_freecad"):
    build_all()
