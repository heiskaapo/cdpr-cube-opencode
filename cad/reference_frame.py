"""Reference geometry of the 30x30 aluminum extrusion frame and NEMA 17 motor.

Used for visual verification and interference checking — NOT printed.
"""

import build123d as bd
import params as P


def extrusion_3030(length: float) -> bd.Part:
    """Realistic 30x30 Slot-8 (B-type) aluminum extrusion centered on X/Y, extruded along +Z.

    Accurate T-slot cavity geometry:
      - 8.0 mm opening through 2.5 mm outer lip
      - 16.5 mm wide undercut cavity from depth 2.5 mm to 6.3 mm (3.8 mm tall)
      - 8.0 mm inner relief slot from depth 6.3 mm to 9.0 mm
      - Solid diagonal webs connecting center core to all 4 corners
    """
    s = P.RAIL_SIZE / 2.0      # 15.0 mm
    lip = P.SLOT_LIP_T         # 2.5 mm
    undercut_d = 6.3           # Wide undercut cavity stops at 6.3 mm (leaves 8.7 mm > 8.25 mm!)
    dep = P.SLOT_DEPTH         # 9.0 mm

    with bd.BuildSketch() as sk:
        bd.Rectangle(P.RAIL_SIZE, P.RAIL_SIZE)
        bd.fillet(sk.vertices(), radius=1.8)
        for angle in (0, 90, 180, 270):
            with bd.Locations(bd.Rot(0, 0, angle)):
                # Outer neck + deep relief (8 mm wide from outer face down to depth 9 mm)
                with bd.Locations((0, s - dep / 2.0)):
                    bd.Rectangle(P.SLOT_W, dep + 0.4, mode=bd.Mode.SUBTRACT)
                # Wide T-slot undercut cavity (16.5 mm wide, from depth 2.5 to 6.3 mm)
                cavity_h = undercut_d - lip
                with bd.Locations((0, s - lip - cavity_h / 2.0)):
                    bd.Rectangle(P.SLOT_INNER_W, cavity_h, mode=bd.Mode.SUBTRACT)
        # Center M8 tap bore
        bd.Circle(3.4, mode=bd.Mode.SUBTRACT)

    part = bd.extrude(sk.sketch, amount=length)
    part.color = bd.Color(0.76, 0.78, 0.80, 1.0)
    return part


def corner_gusset_3030() -> bd.Part:
    """28x28x28 mm cast aluminum 3030 corner gusset keep-out volume."""
    size = 28.0
    width = 28.0
    with bd.BuildSketch() as sk:
        bd.Polygon([(0, 0), (size, 0), (0, size)])
    part = bd.extrude(sk.sketch, amount=width)
    part.color = bd.Color(0.55, 0.56, 0.58, 1.0)
    return part


def reference_top_corner() -> bd.Compound:
    """Top cube corner with vertical post, two horizontal 3030 rails, and 3 inner gussets.

    Coordinate convention:
      - Top face of the cube is Z = 0.
      - Inner corner where the 3 extrusions meet is (X=0, Y=0, Z=0).
      - Vertical post: X in [-30, 0], Y in [-30, 0], Z in [-130, 0].
      - Horizontal Rail X: X in [0, 115], Y in [-30, 0], Z in [-30, 0].
      - Horizontal Rail Y: X in [-30, 0], Y in [0, 115], Z in [-30, 0].
      - Cube interior is (+X, +Y, -Z).
    """
    post = extrusion_3030(130.0).moved(bd.Pos(-15.0, -15.0, -130.0))
    post.label = "ref_vertical_post"

    rail_x = extrusion_3030(115.0).moved(bd.Pos(0.1, -15.0, -15.0) * bd.Rot(0, 90, 0))
    rail_x.label = "ref_rail_x"

    rail_y = extrusion_3030(115.0).moved(bd.Pos(-15.0, 0.1, -15.0) * bd.Rot(-90, 0, 0))
    rail_y.label = "ref_rail_y"

    # Horizontal inner corner gusset (Z in [-29, -1], X in [0.1, 28.1], Y in [0.1, 28.1])
    gusset_h = corner_gusset_3030().moved(bd.Pos(0.1, 0.1, -29.0))
    gusset_h.label = "ref_gusset_horizontal"

    # Vertical gusset under Rail X: X in [0.1, 28.1], Z in [-58.1, -30.1], Y in [-29, -1]
    with bd.BuildSketch(bd.Plane.XZ) as gvx_sk:
        bd.Polygon([(0.1, -30.1), (28.1, -30.1), (0.1, -58.1)])
    gusset_vx = bd.extrude(gvx_sk.sketch, amount=28.0).moved(bd.Pos(0, -1.0, 0))
    gusset_vx.color = bd.Color(0.55, 0.56, 0.58, 1.0)
    gusset_vx.label = "ref_gusset_vert_x"

    # Vertical gusset under Rail Y: Y in [0.1, 28.1], Z in [-58.1, -30.1], X in [-29, -1]
    with bd.BuildSketch(bd.Plane.YZ) as gvy_sk:
        bd.Polygon([(0.1, -30.1), (28.1, -30.1), (0.1, -58.1)])
    gusset_vy = bd.extrude(gvy_sk.sketch, amount=28.0).moved(bd.Pos(-29.0, 0, 0))
    gusset_vy.color = bd.Color(0.55, 0.56, 0.58, 1.0)
    gusset_vy.label = "ref_gusset_vert_y"

    return bd.Compound(
        children=[post, rail_x, rail_y, gusset_h, gusset_vx, gusset_vy],
        label="ref_3030_top_corner",
    )


def reference_bottom_rail(length: float = 160.0) -> bd.Part:
    """Horizontal 3030 rail running along X, centered at Y=0, top face at Z=0."""
    rail = extrusion_3030(length).moved(bd.Pos(-length / 2.0, 0.0, -15.0) * bd.Rot(0, 90, 0))
    rail.label = "ref_bottom_rail_3030"
    return rail


def reference_nema17(body_length: float = P.MOTOR_LEN) -> bd.Compound:
    """Shenli SL42S247A NEMA 17 stepper motor with front face at Y=0, body to -Y, shaft along +Y.

    Centered on X=0, Z=0 (motor shaft centerline), with the label / 6-pin JST PH
    connector and shaft D-flat facing +Z (top).
    Non-overlapping subparts for clean assembly interference checking.
    """
    w = P.MOTOR_W
    ch = P.MOTOR_CHAMFER

    # Plane.XZ normal is -Y, so positive extrude goes toward -Y!
    with bd.BuildSketch(bd.Plane.XZ) as sk:
        bd.Rectangle(w, w)
        bd.chamfer(sk.vertices(), length=ch)

    endcap_t = 8.0
    stator_len = body_length - 2.0 * endcap_t

    # Front silver endcap (Y from 0 to -8)
    front_cap = bd.extrude(sk.sketch, amount=endcap_t)
    front_cap.color = bd.Color(0.75, 0.77, 0.80, 1.0)
    front_cap.label = "nema17_front_cap"

    # Black laminated stator stack (Y from -8.05 to -(L-8.05))
    stator = bd.extrude(sk.sketch, amount=stator_len - 0.1).moved(bd.Pos(0, -endcap_t - 0.05, 0))
    stator.color = bd.Color(0.14, 0.14, 0.16, 1.0)
    stator.label = "nema17_stator"

    # Rear silver endcap (Y from -(L-8) to -L)
    rear_cap = bd.extrude(sk.sketch, amount=endcap_t).moved(bd.Pos(0, -(endcap_t + stator_len), 0))
    rear_cap.color = bd.Color(0.75, 0.77, 0.80, 1.0)
    rear_cap.label = "nema17_rear_cap"

    # Raised Ø22 mm pilot boss on front face (Y from +0.05 to +2.0)
    boss = bd.Cylinder(
        P.MOTOR_BOSS_D / 2.0,
        P.MOTOR_BOSS_H - 0.05,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0, 0.05, 0) * bd.Rot(-90, 0, 0))
    boss.color = bd.Color(0.75, 0.77, 0.80, 1.0)
    boss.label = "nema17_pilot_boss"

    # Ø5 mm D-cut motor shaft (protruding MOTOR_SHAFT_LEN=22 mm past front face,
    # D-flat on +Z side matching the SL42S247A label/connector orientation)
    shaft_len = P.MOTOR_SHAFT_LEN - P.MOTOR_BOSS_H
    d_flat_len = max(shaft_len - 3.0, 15.0)
    shaft_r = P.MOTOR_SHAFT_D / 2.0
    shaft = bd.Cylinder(
        shaft_r,
        shaft_len,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    )
    # Cut 0.5 mm D-flat (5.0 -> 4.5 mm) on local -Y side, which Rot(-90, 0, 0) maps to +Z
    flat_cutter = bd.Box(
        2.0 * P.MOTOR_SHAFT_D,
        P.MOTOR_SHAFT_D,
        d_flat_len + 1.0,
        align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.MIN),
    ).moved(bd.Pos(0.0, -(P.MOTOR_SHAFT_FLAT - shaft_r), shaft_len - d_flat_len))
    shaft = (shaft - flat_cutter).moved(bd.Pos(0, P.MOTOR_BOSS_H + 0.05, 0) * bd.Rot(-90, 0, 0))
    shaft.color = bd.Color(0.62, 0.64, 0.67, 1.0)
    shaft.label = "nema17_shaft"

    # Top-rear 6-pin JST PH 2.0 mm shrouded header (14.5 x 6.5 mm footprint,
    # rising 6.0 mm above top face to Z ~ 53.8 mm, plus rear PCB/silver shield lip)
    conn = bd.Box(
        14.5,
        8.0,
        6.0,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0, -body_length + 1.5, w / 2.0 + 0.05))
    conn.color = bd.Color(0.92, 0.92, 0.90, 1.0)
    conn.label = "nema17_connector"

    return bd.Compound(
        children=[front_cap, stator, rear_cap, boss, shaft, conn],
        label="ref_nema17_motor",
    )
