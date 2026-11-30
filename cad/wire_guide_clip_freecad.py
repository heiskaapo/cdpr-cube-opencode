"""Parametric FreeCAD 1.0 generator for the 3030 Twist Clip + Elliptical Wire-Guide Ring.

Imports the user's 3030 Twist Clip STEP (internal label: 2020-ziptie-clip.step) and
extends a parametric elliptical torus (constant circular tube cross-section) outwards
from the clip's flush rail-contact face (Y = 0) into the -Y direction, joined by a
flush mounting bridge that stays strictly on the exterior side (Y <= 0) so the clip
still twists 90 degrees into an 8 mm 3030 T-slot without interference.

Run with:
  "C:\Program Files\FreeCAD 1.0\bin\freecadcmd.exe" cad\wire_guide_clip_freecad.py
"""

import math
import os
import sys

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

CLIP_CANDIDATES = [
    os.path.join(ASSETS_DIR, "3030_twist_clip.step"),
    r"C:\Users\aapoh\Downloads\3030 Twist Clip.step",
]


def find_clip_step() -> str:
    for path in CLIP_CANDIDATES:
        if os.path.exists(path):
            return path
    raise FileNotFoundError(f"Could not find clip STEP in: {CLIP_CANDIDATES}")


def build_document(
    suffix: str = "",
    r_len: float = 14.0,
    r_wid: float = 7.0,
    r_tube: float = 3.0,
    bridge_w: float = 8.2,
    bridge_d: float = 4.8,
):
    clip_step = find_clip_step()
    base_name = f"wire_guide_clip{suffix}"
    doc = App.newDocument(base_name)

    # ------------------------------------------------------------------
    # 1. Parametric Spreadsheet (edit any value in FreeCAD & recompute!)
    # ------------------------------------------------------------------
    sheet = doc.addObject("Spreadsheet::Sheet", "Params")
    sheet.Label = "Params"

    params = [
        ("A1", "Parameter", "B1", "Value", "C1", "Notes"),
        ("A2", "EllipseLengthR", "B2", f"{r_len:.1f} mm", "C2", "Semi-major radius extending outwards (-Y); inner length = 2*(LengthR - TubeR)"),
        ("A3", "EllipseWidthR", "B3", f"{r_wid:.1f} mm", "C3", "Semi-minor radius across width (X); inner width = 2*(WidthR - TubeR)"),
        ("A4", "TubeRadius", "B4", f"{r_tube:.1f} mm", "C4", "Constant circular tube cross-section radius (old Torus Radius2)"),
        ("A5", "BridgeWidth", "B5", f"{bridge_w:.1f} mm", "C5", "Flush mounting neck width matching clip Y=0 base"),
        ("A6", "BridgeDepth", "B6", f"{bridge_d:.1f} mm", "C6", "Outward depth of mounting neck into top of elliptical ring"),
    ]
    for c1, v1, c2, v2, c3, v3 in params:
        sheet.set(c1, v1)
        sheet.set(c2, v2)
        sheet.set(c3, v3)

    sheet.setAlias("B2", "EllipseLengthR")
    sheet.setAlias("B3", "EllipseWidthR")
    sheet.setAlias("B4", "TubeRadius")
    sheet.setAlias("B5", "BridgeWidth")
    sheet.setAlias("B6", "BridgeDepth")
    doc.recompute()

    y_center = -(r_len + r_tube)  # outer crown sits flush at Y = 0.0

    # ------------------------------------------------------------------
    # 2. Import Base Twist Clip (keeps exact STEP geometry)
    # ------------------------------------------------------------------
    clip_shape = Part.read(clip_step)
    clip_obj = doc.addObject("Part::Feature", "ClipBase")
    clip_obj.Label = "2020-ziptie-clip"
    clip_obj.Shape = clip_shape

    # ------------------------------------------------------------------
    # 3. Sketch 1: Elliptical Sweep Path on XY Plane (extending along -Y)
    # ------------------------------------------------------------------
    path_sk = doc.addObject("Sketcher::SketchObject", "EllipsePath")
    path_sk.Label = "EllipsePath"
    path_sk.Placement = App.Placement(
        App.Vector(0.0, y_center, 0.0),
        App.Rotation(App.Vector(0, 0, 1), 0),
    )

    # Major axis along +Y (vertical in XY), minor axis along +X
    ellipse = Part.Ellipse(
        App.Vector(0.0, r_len, 0.0),  # point on major axis
        App.Vector(r_wid, 0.0, 0.0),  # point on minor axis
        App.Vector(0.0, 0.0, 0.0),    # center at sketch origin
    )
    e_idx = path_sk.addGeometry(ellipse, False)
    path_sk.exposeInternalGeometry(e_idx)

    # Identify internal major/minor axis line segments created by exposeInternalGeometry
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

    # Lock ellipse center to sketch origin, vertical major axis, and exact radii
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

    # Tie sketch Y position so outer crown of swept tube stays flush at Y = 0
    path_sk.setExpression("Placement.Base.y", "-(Params.EllipseLengthR + Params.TubeRadius)")

    # ------------------------------------------------------------------
    # 4. Sketch 2: Circular Tube Cross-Section (constant 3 mm radius)
    #    Lies on XZ plane at Y = y_center, centered at (EllipseWidthR, 0)
    #    so it is strictly perpendicular to the ellipse tangent!
    # ------------------------------------------------------------------
    prof_sk = doc.addObject("Sketcher::SketchObject", "TubeProfile")
    prof_sk.Label = "TubeProfile"
    prof_sk.Placement = App.Placement(
        App.Vector(0.0, y_center, 0.0),
        App.Rotation(App.Vector(1, 0, 0), 90),
    )

    circ = Part.Circle(App.Vector(r_wid, 0.0, 0.0), App.Vector(0, 0, 1), r_tube)
    c_idx = prof_sk.addGeometry(circ, False)
    prof_sk.addConstraint(Sketcher.Constraint("PointOnObject", c_idx, 3, -1))  # center on local X axis (global Z=0)
    c_off = prof_sk.addConstraint(Sketcher.Constraint("DistanceX", -1, 1, c_idx, 3, r_wid))
    prof_sk.renameConstraint(c_off, "ProfileOffsetX")
    c_rad = prof_sk.addConstraint(Sketcher.Constraint("Radius", c_idx, r_tube))
    prof_sk.renameConstraint(c_rad, "TubeRadius")

    prof_sk.setExpression(f"Constraints[{c_off}]", "Params.EllipseWidthR")
    prof_sk.setExpression(f"Constraints[{c_rad}]", "Params.TubeRadius")
    prof_sk.setExpression("Placement.Base.y", "-(Params.EllipseLengthR + Params.TubeRadius)")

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
    # 6. Flush Mounting Bridge (joins clip Y=0 face solidly into ring crown)
    #    Overlaps +0.2 mm into the solid clip web (below the Y=0.4 U-notch)
    #    for a guaranteed manifold boolean union, and stays strictly inside
    #    the upper outer wall of the ring (never pokes into the inner hole).
    # ------------------------------------------------------------------
    bridge = doc.addObject("Part::Box", "MountingBridge")
    bridge.Label = "MountingBridge"
    bridge.setExpression("Length", "Params.BridgeWidth")
    bridge.setExpression("Width", "Params.BridgeDepth + 0.2 mm")
    bridge.setExpression("Height", "2 * Params.TubeRadius")
    bridge.setExpression("Placement.Base.x", "-Params.BridgeWidth / 2")
    bridge.setExpression("Placement.Base.y", "-Params.BridgeDepth")
    bridge.setExpression("Placement.Base.z", "-Params.TubeRadius")

    # ------------------------------------------------------------------
    # 7. Fuse Everything into One Printable Solid
    # ------------------------------------------------------------------
    fused = doc.addObject("Part::MultiFuse", "WireGuideClip")
    fused.Label = "WireGuideClip"
    fused.Shapes = [clip_obj, sweep, bridge]
    fused.Refine = True

    doc.recompute()

    # Validate geometry
    shape = fused.Shape
    bb = shape.BoundBox
    print("=== WIRE GUIDE CLIP GEOMETRY CHECK ===")
    print(f"Valid:     {shape.isValid()}")
    print(f"Solids:    {len(shape.Solids)}")
    print(f"Volume:    {shape.Volume:.2f} mm^3")
    print(f"BBox X:    {bb.XMin:.2f} .. {bb.XMax:.2f} (len {bb.XLength:.2f} mm)")
    print(f"BBox Y:    {bb.YMin:.2f} .. {bb.YMax:.2f} (len {bb.YLength:.2f} mm)")
    print(f"BBox Z:    {bb.ZMin:.2f} .. {bb.ZMax:.2f} (len {bb.ZLength:.2f} mm)")

    if not shape.isValid() or len(shape.Solids) != 1:
        raise RuntimeError(f"Geometry invalid! isValid={shape.isValid()}, solids={len(shape.Solids)}")

    # Save native parametric FreeCAD document + STEP + STL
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
    # Standard elongated version (34 mm outer / 22 mm inner length, 20 mm outer / 8 mm inner width)
    build_document(suffix="", r_len=14.0, r_wid=7.0, r_tube=3.0, bridge_w=8.2, bridge_d=4.8)
    # Short / low-leverage version (24 mm outer / 12 mm inner length, 18 mm outer / 6 mm inner width)
    build_document(suffix="_short", r_len=9.0, r_wid=6.0, r_tube=3.0, bridge_w=7.6, bridge_d=4.6)


if __name__ in ("__main__", "wire_guide_clip_freecad"):
    build_all()
