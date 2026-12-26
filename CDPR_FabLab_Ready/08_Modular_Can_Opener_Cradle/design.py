"""CDPR 03 · Modular Phone + STS3215 Cradle with Quick-Change Can-Opener Head.

Millimetres, Z-up assembly in the CDPR robot frame:
  - Robot XYZ = (x, -f, -d) where +f is forward (-Y, end-effector side) and +d is downward (-Z).
  - Bare OnePlus 8 (160.2 x 72.9 x 8.0 mm) sits screen-up with rear camera clear at +Y (-f).
  - Eight CDPR cable lugs match nominal coordinates (+/-46, +/-95, +/-5) mm.
  - Feetech STS3215 (SO-100/SO-101) servo drives a permanent quick-change square drive hub
    with full frontal screwdriver access to all four M3x6 horn screws and centre screw.
  - Stationary dock plate exposes twin socket bays for tool-free reaction frames.
  - Head 1 (Can Opener): self-reacting 4-pad chime-rim hold-down saddle + 14 mm thick
    planar pry lever (0..75 deg sweep) that pops and lifts standard Ø66/Ø54 mm beverage can tabs.
  - Head 2 (Proto Adapter): blank rotating arm + stationary mounting plate for custom tools.

Run with:
  uv run --no-project --with build123d python design.py
"""
from pathlib import Path
import json
import math
import build123d as b

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "print"
OUT.mkdir(exist_ok=True)

# Phone (bare OnePlus 8) & tray geometry
W, L, T = 72.9, 160.2, 8.0
GAP = 0.5
SIDE = W / 2 + GAP
END = L / 2 + GAP
BAR = T - 4 + 0.55  # 4.55 mm above Z=0 -> 8.55 mm above tray seat (Z=-4)
BITE = 0.10         # total interference at wide end of printed tapered lock keys

# Servo placement (shifted +4.3 mm forward vs 07_Parallel_Gripper so rear plate clears camera keepout)
AXIS_D = 37.0
# -Y axis: right-hand rule (-y) x (+x) = +z, so +angle lifts +X upward toward +Z (-d)!
AXIS = b.Axis((0, 0, -AXIS_D), (0, -1, 0))
MOTOR_F = -2.0
HORN_FACE = MOTOR_F + 18.7  # +16.7 mm

# Key axial planes along +f (-Y)
REAR_F0, REAR_F1 = -23.1, -18.1
SLEEVE_F0, SLEEVE_F1 = -18.1, 15.9
DOCK_F0, DOCK_F1 = 15.9, 25.9
HUB_BASE_F1 = 26.5          # rear stop shoulder for rotating heads (0.6 mm clear of dock_plate)
HUB_END_F = 40.5            # 14.0 mm engaged quick-change drive length

# Quick-change drive spigot (27 x 27 mm chamfered square, poka-yoke corner, Ø20.6 mm open bore)
SPIGOT_HALF = 13.5
SPIGOT_BORE_R = 10.3        # clears all 4x M3 counterbores (7 + 3.12 = 10.12 mm)
HEAD_CLEAR = 0.28           # per-side FDM sliding clearance

# Twin stationary tool-dock sockets on dock_plate (x=+/-44 leaves r<=36.25 mm 360-deg swing zone!)
SOCK_X = 44.0
SOCK_D = 37.0
SOCK_F1 = 39.9              # 14.0 mm deep forward sockets
TENON_W, TENON_H = 10.0, 14.0

# Reference 330 ml beverage can (ISO 202/206: Ø66 mm body, Ø54 mm chime rim, recessed lid -3 mm)
CAN_X = 26.0
CAN_F = 33.5                # centered in the exact plane of the planar pry lever (f=27.25..39.75)
CAN_D_RIM = 65.0            # 4.5 mm below dock_plate bottom (d=60.5) -> zero cradle collision
CAN_D_LID = 68.0            # 3.0 mm recessed lid panel
CAN_R_RIM = 27.0            # Ø54 mm top chime rim
CAN_R_BODY = 33.0           # Ø66 mm can body
CAN_H = 115.0               # 330 ml can height
SWEEP_MAX = 75.0            # degrees CCW (lifting +X upward)


# Helpers in mechanism frame (x, d, f) -> Robot XYZ = (x, -f, -d)
def box(x0, x1, d0, d1, f0, f1, r=0.0):
    a = b.Box(x1 - x0, f1 - f0, d1 - d0)
    if r:
        a = b.fillet(a.edges().filter_by(b.Axis.Z), r)
    return b.Pos((x0 + x1) / 2, -(f0 + f1) / 2, -(d0 + d1) / 2) * a


def panel(points, f0, f1):
    """Extrude 2D polygon in (x, d) coordinates along +f from f0 to f1."""
    # Check signed area in (x, -d) so normal points along -Y (+f)
    pts = [(x, -d) for x, d in points]
    area2 = sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
                for i in range(len(pts)))
    if area2 < 0:
        pts = list(reversed(pts))
    p = b.Plane.XZ * b.Polygon(*pts, align=None)
    return b.extrude(b.Pos(0, -f0, 0) * p, amount=f1 - f0, dir=(0, -1, 0))


def round_hole(x, d, r, f0, f1):
    return b.Pos(x, -(f0 + f1) / 2, -d) * b.Rot(90, 0, 0) * b.Cylinder(r, f1 - f0)


def plate(x, d, w, h, f0, f1):
    return box(x - w / 2, x + w / 2, d - h / 2, d + h / 2, f0, f1)


def mirror_x(a):
    return a.mirror(b.Plane.YZ)


def chamfered_square_pts(cx, cd, half, c_std=3.5, c_key=6.0):
    """Octagon in (x, d) with one larger poka-yoke chamfer at (-x, -d) top-left."""
    h = half
    return [
        (cx - h + c_key, cd - h),
        (cx + h - c_std, cd - h),
        (cx + h, cd - h + c_std),
        (cx + h, cd + h - c_std),
        (cx + h - c_std, cd + h),
        (cx - h + c_std, cd + h),
        (cx - h, cd + h - c_std),
        (cx - h, cd - h + c_key),
    ]


def tie_holes(a):
    for x in (-44.0, 44.0):
        for d in (19.0, 55.0):
            a -= plate(x, d, 6.45, 6.45, REAR_F0 - 5, DOCK_F1 + 10)
    return a


def towers(a, f0, f1):
    """Vertical mounting towers engaging the tray slots, locked by 4.6 mm deck_lock keys."""
    for x in (-43.0, 43.0):
        a += plate(x, 4.0, 10.0, 21.0, f0, f1)
        # 4.6 mm wide x 3.5 mm tall slot (<= 4.6 mm bridge span in print orientation!)
        a -= box(x - 2.3, x + 2.3, 0.5, 4.0, f0 - 1, f1 + 1)
    return a


# ---------------------------------------------------------------------------
# CORE CRADLE PARTS (print once, shared across all interchangeable heads)
# ---------------------------------------------------------------------------

def deck():
    """OnePlus 8 phone tray with 8 teardrop CDPR cable lugs at (+/-46, +/-95, +/-5)."""
    base = box(-41, 41, 4, 9, -91, 91, 6)
    # Camera window at +Y (-f: -77..-18) and front lightening window
    for f0, f1 in [(-77, -18), (36, 76)]:
        base -= box(-29, 29, 3, 10, f0, f1, 6)
    # Central lead passage & lightening window
    base -= box(-25, 25, 3, 10, -8, 25, 5)

    for s in (-1, 1):
        def side(a):
            return a if s == 1 else mirror_x(a)

        # Side wings carrying the 4 tower pockets
        base += side(box(36, 51, 4, 9, -30, 32, 3))
        for f0, f1 in [(REAR_F0, REAR_F1), (DOCK_F0, DOCK_F1)]:
            base -= side(box(37.7, 48.3, 3, 10, f0 - 0.3, f1 + 0.3))

        for k in (-1, 1):
            def endblock(x0, x1, d0, d1, f0, f1, r=0.0):
                return side(box(x0, x1, d0, d1, *sorted([k * f0, k * f1]), r))

            # End-only side rails (side buttons & USB-C unobstructed)
            base += endblock(SIDE, 43.0, -9.0, 5.0, 58.0, 76.0, 2.0)
            # Phone bar slot: 4.8 mm wide (f: 64.6..69.4) -> < 5.0 mm bridge!
            base -= endblock(35.0, 45.0, -BAR - 3.5, -BAR, 64.6, 69.4)
            # End stops
            base += endblock(17.0, 32.0, -4.0, 5.0, END, END + 4.0, 1.8)
            # Cable lug outriggers
            base += endblock(30.0, 52.0, 4.0, 9.0, 80.0, 101.0, 4.0)
            base += endblock(40.0, 52.0, -9.0, 9.0, 88.0, 101.0, 2.4)
            for d in (-5.0, 5.0):
                # Ø3.10 mm bore with 45-deg pointed teardrop roof (zero overhang!)
                bore = round_hole(46.0, d, 1.55, 77.0, 104.0)
                bore += panel([(44.904, d - 1.096), (46.0, d - 2.192), (47.096, d - 1.096)], 77.0, 104.0)
                base -= side(bore if k == 1 else bore.mirror(b.Plane.XZ))

        # Bus-lead strain-relief slots (3.6 mm wide)
        for f in (40.0, 48.0):
            base -= side(box(31.0, 37.0, 3.0, 10.0, f - 1.8, f + 1.8, 1.0))

    return base


def motor_shell():
    """Feetech STS3215 housing sleeve (prints shaft-face down, zero supports)."""
    a = box(-38.6, 13.6, 21.0, 53.0, SLEEVE_F0, SLEEVE_F1)
    for d in (19.0, 55.0):
        a += plate(0.0, d, 99.0, 11.0, SLEEVE_F1 - 3.2, SLEEVE_F1)
        for x in (-44.0, 44.0):
            a += plate(x, d, 11.0, 11.0, SLEEVE_F0, SLEEVE_F1)
    # Servo cavity (46.0 x 25.5 mm for 45.4 x 24.8 mm SO-101 body)
    a -= box(-35.5, 10.5, 24.25, 49.75, SLEEVE_F0 - 2.0, SLEEVE_F1 - 1.6)
    # Relief for raised cover step + horn boss on output end
    a -= box(-35.4, -7.8, 29.4, 44.6, SLEEVE_F1 - 2.6, SLEEVE_F1 + 2.0)
    a -= round_hole(0.0, AXIS_D, 10.7, SLEEVE_F1 - 2.6, SLEEVE_F1 + 2.0)
    return tie_holes(a)


def rear_plate():
    """Rear servo retainer + rear mounting towers (clears camera keepout f=-71..-25)."""
    a = box(-49.5, 49.5, 12.0, 60.5, REAR_F0, REAR_F1)
    # Clear rear idler boss & 3-pin TTL bus plugs
    a -= box(-31.0, 6.8, 23.0, 51.0, REAR_F0 - 1.0, REAR_F1 + 1.0)
    a -= box(13.0, 38.0, 19.0, 55.0, REAR_F0 - 1.0, REAR_F1 + 1.0)
    return towers(tie_holes(a), REAR_F0, REAR_F1)


def dock_plate():
    """Front modular quick-change dock plate: central hub bore + twin socket bays."""
    # Main structural plate (d=12..60.5 keeps 4.5 mm vertical clearance above can rim at d=65)
    a = box(-49.5, 49.5, 12.0, 60.5, DOCK_F0, DOCK_F1)
    # Local side ears at d=26.5..47.5 support the twin tool sockets at x=+/-44
    a += box(-52.5, 52.5, 26.5, 47.5, DOCK_F0, DOCK_F1)
    # Central bore Ø39.0 mm (r=19.5) clears Ø36 mm drive_hub flange by 1.5 mm radially
    a -= round_hole(0.0, AXIS_D, 19.5, DOCK_F0 - 1.0, DOCK_F1 + 1.0)

    # Twin forward socket bosses at x = +/-44, d = 37 (f = 25.9..39.9; inner wall x=36.25)
    for sx in (-SOCK_X, SOCK_X):
        # Outer socket housing: 15.5 x 20.5 mm (wall >= 2.5 mm all around)
        a += plate(sx, SOCK_D, 15.5, 20.5, DOCK_F1, SOCK_F1)
        # Inner socket bore: 10.56 x 14.56 mm (0.28 mm per-side clearance on 10x14 tenon)
        a -= plate(sx, SOCK_D, TENON_W + 2 * HEAD_CLEAR, TENON_H + 2 * HEAD_CLEAR, DOCK_F1, SOCK_F1 + 1.0)
        # Vertical lock-key slot through socket boss: 4.6 mm wide x 3.5 mm thick -> 4.6 mm bridge!
        a -= box(sx - 2.3, sx + 2.3, SOCK_D - 11.5, SOCK_D + 11.5, 32.0, 35.5)

    # Flush towers at DOCK_F0..DOCK_F1 -> zero bed-side overhang!
    return towers(tie_holes(a), DOCK_F0, DOCK_F1)


def drive_hub():
    """Permanent quick-change output hub bolted to STS3215 Ø20 mm horn.

    Prints horn-face down (f=16.7 on bed, +f up) with zero overhangs and zero bridges.
    Open Ø20.6 mm center bore allows straight-in hex-key access to all 4x M3x6 horn screws
    and the M3 centre retaining screw without removing the hub.
    """
    # Base flange Ø36.0 mm (f=16.7..26.5) spinning inside dock_plate Ø39 mm bore
    a = round_hole(0.0, AXIS_D, 18.0, HORN_FACE, HUB_BASE_F1)
    # Keyed chamfered-square drive spigot (27 x 27 mm, poka-yoke corner, f=26.5..40.5)
    a += panel(chamfered_square_pts(0.0, AXIS_D, SPIGOT_HALF, 3.5, 6.0), HUB_BASE_F1, HUB_END_F)

    # Open frontal screwdriver bore Ø20.6 mm starting above 4.0 mm screw web (f=20.7..41.5)
    a -= round_hole(0.0, AXIS_D, SPIGOT_BORE_R, HORN_FACE + 4.0, HUB_END_F + 2.0)
    # Central retaining screw clearance bore Ø7.1 mm through web
    a -= round_hole(0.0, AXIS_D, 3.55, HORN_FACE - 1.0, HORN_FACE + 5.0)
    # 4 x M3 horn screw holes on Ø14 mm PCD through 4.0 mm web
    for dx, dd in [(7.0, 0.0), (-7.0, 0.0), (0.0, 7.0), (0.0, -7.0)]:
        a -= round_hole(dx, AXIS_D + dd, 1.72, HORN_FACE - 1.0, HORN_FACE + 5.0)

    # Axial retention notch on the TOP flat (d = AXIS_D - SPIGOT_HALF = 23.5) with 45-deg roof
    # When printed with +f up, notch depth 2.0 mm ramps out at 45 deg from f=36.5 to f=38.5 -> zero overhang!
    notch_profile = [
        (33.0, AXIS_D - SPIGOT_HALF - 1.0),
        (36.5, AXIS_D - SPIGOT_HALF - 1.0),
        (36.5, AXIS_D - SPIGOT_HALF + 2.0),
        (33.0, AXIS_D - SPIGOT_HALF + 2.0),
    ]
    # Build notch as prism along X (x = -15..+15) with 45-deg sloped upper ceiling
    # Use YZ plane in robot coords: robot Y = -f, robot Z = -d
    d_top = AXIS_D - SPIGOT_HALF  # 23.5
    notch_pts = [
        (-33.0, -(d_top - 1.0)),
        (-33.0, -(d_top + 2.0)),
        (-36.5, -(d_top + 2.0)),
        (-38.5, -(d_top - 0.0)),
        (-38.5, -(d_top - 1.0)),
    ]
    n_face = b.Plane.YZ * b.Polygon(*notch_pts, align=None)
    notch = b.extrude(b.Pos(-16.0, 0, 0) * n_face, amount=32.0, dir=(1, 0, 0))
    a -= notch
    return a


# ---------------------------------------------------------------------------
# HEAD 1: SELF-REACTING BEVERAGE CAN PULL-TAB OPENER
# ---------------------------------------------------------------------------

def head_hub_socket_cut(half_clear=HEAD_CLEAR):
    """Reusable keyed square socket cutout matching drive_hub + axial lock keyway."""
    pts = chamfered_square_pts(0.0, AXIS_D, SPIGOT_HALF + half_clear, 3.5, 6.0)
    cut = panel(pts, HUB_BASE_F1 - 1.0, HUB_END_F + 1.0)
    return cut


def can_pry_lever():
    """Planar 14 mm thick pry-hook arm (f=26.5..40.5) for standard Ø66/Ø54 mm beverage cans.

    Prints completely flat on f=26.5 with zero overhangs, zero bridges, and continuous
    XY-plane perimeters from the square drive hub straight down into the beveled pry nose.
    """
    # Outer hub collar (36 x 36 mm chamfered, radius ~21.5 mm)
    collar = panel(chamfered_square_pts(0.0, AXIS_D, 18.0, 4.5, 6.0), HUB_BASE_F1, HUB_END_F)

    # Curved pry arm reaching from hub down-right to hook cleanly under pull-tab at (+10, 66.5)
    # Heel stays at x >= +4.0 below d=55 so it clears the rear-left rim saddle pad cleanly.
    # Tip nose is blunted to 1.2 mm (d=65.4..66.6) with a 45-deg upper wedge ramp (zero knife edge!).
    arm_pts = [
        (4.0, 49.0),
        (17.5, 45.0),
        (15.5, 56.5),
        (11.0, 64.0),   # upper shoulder above tab wedge
        (14.6, 66.2),   # 45-deg beveled wedge top corner (r_max = 32.7 mm < 36.25 mm socket wall!)
        (14.6, 67.4),   # 1.2 mm blunted nose (passes FDM no-knife-edge & >=0.8 mm wall rules!)
        (5.5, 67.4),    # flat sole clearing recessed can lid (d_lid=68.0 by 0.6 mm)
        (4.0, 63.5),    # curved heel clear of left chime rim (x=-1.0) and rear-left saddle
        (4.0, 55.0),
    ]
    # Make hub full 14 mm (26.5..40.5) and pry blade 11.0 mm centered-flush on bed side (26.5..37.5)
    # Flush on f=26.5 means zero overhang when printed f=26.5 down!
    # Wait: centered on CAN_F=33.5 means blade f=28.0..39.0 -> if printed f=26.5 down, a step at f=28.0
    # would overhang 1.5 mm! Instead keep the entire blade full 12.0 mm (27.5..39.5) OR full 14.0 mm (26.5..40.5)!
    # A 12.0 mm wide blade centered at f=33.5 fits cleanly under a 15 mm pull-tab ring!
    # Even cleaner: make the ENTIRE can_pry_lever 12.5 mm thick (f=27.25..39.75 -> centered at CAN_F=33.5,
    # 0.75 mm clear of hub shoulder & 0.75 mm shy of hub end) -> 100% FLAT on bed, ZERO steps, ZERO overhangs!
    F0, F1 = 27.25, 39.75
    collar = panel(chamfered_square_pts(0.0, AXIS_D, 18.0, 4.5, 6.0), F0, F1)
    # Extra top boss for the horizontal tangential hub_lock keyway (d = 18.5..24.5)
    boss = box(-12.0, 12.0, 18.0, 24.5, F0, F1)
    arm = panel(arm_pts, F0, F1)
    a = collar + boss + arm

    # Cut keyed square drive socket
    a -= head_hub_socket_cut()

    # Horizontal tangential lock-key slot across the top flat of the drive spigot:
    # Passes through hub notch (d=23.5..25.5, f=33.0..36.5) + boss (d=20.9..23.5) -> total d=20.9..25.5 (4.6 mm wide!)
    # Thickness along f = 3.5 mm (f=33.0..36.5).
    # When printed with f=27.25 on bed (+f up), the ceiling at f=36.5 bridges 4.6 mm (< 5.0 mm strict FDM rule!).
    a -= box(-20.0, 20.0, 20.9, 25.5, 33.0, 36.5)
    return a


def can_rim_saddle():
    """Stationary 4-quadrant can-rim hold-down saddle & alignment yoke.

    Mounts into dock_plate twin sockets at x=+/-44, d=37 (locked by 2x head_lock wedges).
    Presses down directly onto the Ø54 mm chime rim (d=65.0) on all 4 quadrants around the
    pull-tab so the upward prying force closes internally against the can rim (zero net lift!).
    Prints front-face down (f=58.0 on bed, -f pointing +Z up) with ZERO overhangs and <=4.6 mm bridges!
    """
    F_FRONT = 58.0
    F_ARCH0 = 42.5  # 2.0 mm axial clearance in front of drive_hub (40.5) & pry lever (39.75)!

    # 1. Rigid front crossbar bridge (f=42.5..58.0) connecting left & right socket tenons
    # No Z-axis fillets (would become horizontal overhangs when printed front-face down!)
    a = box(-51.0, 51.0, 29.0, 45.0, F_ARCH0, F_FRONT)
    # Central inspection window
    a -= box(-22.0, 22.0, 32.5, 41.5, F_ARCH0 - 1.0, F_FRONT + 1.0)

    # 2. Twin rectangular mounting tenons extending backward into dock_plate sockets (x=+/-44)
    for sx in (-SOCK_X, SOCK_X):
        a += plate(sx, SOCK_D, TENON_W, TENON_H, DOCK_F1, F_ARCH0 + 1.0)
        # Matching vertical wedge-lock slot (4.6 mm wide x 3.5 mm thick -> 4.6 mm bridge!)
        a -= box(sx - 2.3, sx + 2.3, SOCK_D - 8.0, SOCK_D + 8.0, 32.0, 35.5)

    # 3. Left structural leg dropping from left tenon (-44, 37) to front-left chime rim pad (d=65.0)
    left_leg_pts = [
        (-51.0, 40.0),
        (-37.0, 40.0),
        (-9.0, 57.0),
        (16.0, 57.0),   # front-left chime rim pad at x=+10, f=55!
        (16.0, 65.0),   # flat seating face resting on can chime rim (d=65.0)!
        (-9.0, 65.0),
        (-51.0, 48.0),
    ]
    a += panel(left_leg_pts, F_ARCH0, F_FRONT)

    # 4. Right structural leg dropping from right tenon (+44, 37) to front-right chime rim pad (d=65.0)
    right_leg_pts = [
        (37.0, 40.0),
        (51.0, 40.0),
        (60.0, 57.0),
        (60.0, 65.0),
        (36.0, 65.0),   # front-right chime rim pad (x=36..55, f=42.5..58)!
        (36.0, 57.0),
        (37.0, 48.0),
    ]
    a += panel(right_leg_pts, F_ARCH0, F_FRONT)

    # 5. Rear-Right hold-down rail & outer alignment lip (grows straight UP in -f from 58 to 18!)
    # Positioned at x=49.8..60.0, d=61.0..68.5:
    #   - Clears dock_plate (x<=49.5, d<=60.5) & Tie11 (x<=47.0, d<=58.0) & TieClip11 (d<=61.0)!
    #   - Inner seat x=49.8..55.5 rests squarely on right/rear-right chime rim (d=65.0)!
    #   - Outer guide lip x=55.5..60.0 drops to d=68.5 (29.5 mm from can center > 29.1 mm neck R!)
    right_rail_pts = [
        (49.8, 61.2),
        (60.0, 61.2),
        (60.0, 68.5),
        (55.5, 68.5),
        (55.5, 65.0),
        (49.8, 65.0),
    ]
    a += panel(right_rail_pts, 18.0, F_FRONT)

    # 6. Rear-Left hold-down rail & outer alignment lip (grows straight UP in -f from 58 to 18!)
    # Positioned at x=-9.0..+2.0, d=61.2..68.5:
    #   - Clears dock_plate (d<=60.5), Tie01 (d<=58), Sleeve (d<=53), and rotating CanPryLever!
    #   - Inner seat x=-3.5..+2.0 rests squarely on left/rear-left chime rim (d=65.0)!
    #   - Outer guide lip x=-9.0..-3.5 drops to d=68.5 (29.5 mm from can center > 29.1 mm neck R!)
    left_rail_pts = [
        (-9.0, 61.2),
        (2.0, 61.2),
        (2.0, 65.0),
        (-3.5, 65.0),
        (-3.5, 68.5),
        (-9.0, 68.5),
    ]
    a += panel(left_rail_pts, 18.0, F_FRONT)

    return a


# ---------------------------------------------------------------------------
# HEAD 2: UNIVERSAL PROTOTYPING ADAPTER HEAD (proves quick-change modularity)
# ---------------------------------------------------------------------------

def proto_hub_arm():
    """Blank quick-change rotating arm (r<=34 mm clears full 360 deg!) with M3 mounting holes."""
    F0, F1 = 27.25, 39.75
    collar = panel(chamfered_square_pts(0.0, AXIS_D, 18.0, 4.5, 6.0), F0, F1)
    boss = box(-12.0, 12.0, 18.0, 24.5, F0, F1)
    blade = panel([(-10.0, 48.0), (10.0, 48.0), (8.0, 70.0), (-8.0, 70.0)], F0, F1)
    a = collar + boss + blade
    a -= head_hub_socket_cut()
    a -= box(-20.0, 20.0, 20.9, 25.5, 33.0, 36.5)
    # M3 mounting holes (Ø3.3 mm, parallel to print Z -> zero overhang!)
    for d in (57.0, 65.0):
        a -= round_hole(0.0, d, 1.65, F0 - 1.0, F1 + 1.0)
    return a


def proto_dock_bracket():
    """Blank quick-change stationary tool bracket mounting into dock_plate twin sockets."""
    F_ARCH0, F_FRONT = 42.5, 50.5
    a = box(-51.0, 51.0, 28.0, 56.0, F_ARCH0, F_FRONT)
    # Central shaft pass-through opening (42 x 20 mm)
    a -= box(-21.0, 21.0, 27.0, 47.0, F_ARCH0 - 1.0, F_FRONT + 1.0)
    for sx in (-SOCK_X, SOCK_X):
        a += plate(sx, SOCK_D, TENON_W, TENON_H, DOCK_F1, F_ARCH0 + 1.0)
        a -= box(sx - 2.3, sx + 2.3, SOCK_D - 8.0, SOCK_D + 8.0, 32.0, 35.5)
    # Bottom M3 prototyping hole strip (10 mm pitch along X at d=51.5)
    for x in (-30.0, -20.0, -10.0, 0.0, 10.0, 20.0, 30.0):
        a -= round_hole(x, 51.5, 1.65, F_ARCH0 - 1.0, F_FRONT + 1.0)
    return a


# ---------------------------------------------------------------------------
# PRINTED FASTENERS & FIT GAUGE (zero extra metal hardware)
# ---------------------------------------------------------------------------

def tie():
    """Horizontal square tie rod clamping rear_plate + sleeve + dock_plate."""
    a = plate(0.0, 0.0, 6.0, 6.0, REAR_F0, DOCK_F1 + 6.8)
    a += plate(0.0, 0.0, 10.0, 6.0, REAR_F0 - 4.0, REAR_F0)
    # 3.2 mm wide x 3.5 mm slot for tie_lock wedge (bridge = 3.2 mm < 5.0 mm!)
    return a - box(-1.6, 1.6, -4.0, 4.0, DOCK_F1, DOCK_F1 + 3.5)


def wedge(width, run, head, thick=3.20):
    """Tapered press-fit lock key (local X width, D insertion, F thickness)."""
    a = (width + BITE) / 2
    z = (width - 0.35) / 2
    return panel(
        [(-head / 2, -3.0), (head / 2, -3.0), (head / 2, 0.0), (a, 0.0),
         (z, run), (-z, run), (-a, 0.0), (-head / 2, 0.0)],
        0.0,
        thick,
    )


def fit_piece():
    """Quick 15-minute phone + bar cross-section gauge before printing full tray."""
    a = box(-43.0, 43.0, 4.0, 9.0, -9.5, 9.5, 2.0)
    for s in (-1, 1):
        rail = box(SIDE, 43.0, -9.0, 5.0, -9.5, 9.5, 2.0)
        rail -= box(35.0, 45.0, -BAR - 3.5, -BAR, -2.4, 2.4)
        a += rail if s == 1 else mirror_x(rail)
    return a - box(-28.0, 28.0, 3.0, 10.0, -5.0, 5.0, 3.0)


# ---------------------------------------------------------------------------
# REFERENCE ENVELOPES (Phone, STS3215 Servo, 330 ml Beverage Can + Pull-Tab)
# ---------------------------------------------------------------------------

def reference_phone():
    body = box(-W / 2, W / 2, 4 - T, 4, -L / 2, L / 2, 8.5)
    camera = box(-6.5, 6.5, 4, 6, -67, -29, 6)
    controls = box(36.45, 37.25, -1.1, 1.1, -43, -33)
    controls += box(36.45, 37.25, -1.1, 1.1, -22, -8)
    controls += box(-37.25, -36.45, -1.1, 1.1, -38, -13)
    island = box(-14, 14, 4, 7, -71, -25, 4)
    return body, camera, controls, island


def reference_servo():
    mf = MOTOR_F
    motor = box(-35.2, 10.2, 24.6, 49.4, mf - 15.9, mf + 15.9)
    motor += box(-34.51, -8.8, 30.0, 44.0, mf + 15.9, mf + 17.0)
    motor -= round_hole(0.0, AXIS_D, 10.5, mf + 15.9, mf + 18.0)
    motor += box(-30.0, -19.8, 27.7, 46.3, mf - 17.7, mf - 15.9)
    idler = round_hole(0.0, AXIS_D, 3.0, mf - 18.3, mf - 15.9)
    hub = round_hole(0.0, AXIS_D, 10.0, mf + 16.2, HORN_FACE) + round_hole(0.0, AXIS_D, 4.5, mf + 15.9, mf + 16.2)
    return motor, idler, hub


def reference_can():
    """Standard 330 ml beverage can (Ø66 body, tapered neck, Ø54 chime rim, -3 mm lid) + pull-tab."""
    # Main cylindrical body (d = 74..179)
    body = b.Pos(CAN_X, -CAN_F, -(CAN_D_RIM + 10.0 + (CAN_H - 10.0) / 2)) * b.Cylinder(CAN_R_BODY, CAN_H - 10.0)
    # Tapered neck cone (d = 64..74, R=27 -> R=33)
    neck = b.Pos(CAN_X, -CAN_F, -(CAN_D_RIM + 5.0)) * b.Cone(CAN_R_BODY, CAN_R_RIM, 10.0)
    can = body + neck
    # Recessed lid cavity (d = 64..67, R=25)
    can -= b.Pos(CAN_X, -CAN_F, -(CAN_D_RIM + 1.5)) * b.Cylinder(CAN_R_RIM - 2.0, 3.2)

    # Stay-on aluminum pull-tab pivoted about rivet at (CAN_X, CAN_F, CAN_D_LID)
    # Ring extends toward -X from x=CAN_X (26) to x=CAN_X-17 (9), width 14 mm along f (26.5..40.5)
    tab_outer = box(CAN_X - 17.0, CAN_X + 6.0, CAN_D_LID - 1.8, CAN_D_LID - 0.6, CAN_F - 7.0, CAN_F + 7.0, r=4.0)
    # Finger hole in rear ring
    tab_hole = box(CAN_X - 14.5, CAN_X - 5.5, CAN_D_LID - 3.0, CAN_D_LID + 1.0, CAN_F - 4.2, CAN_F + 4.2, r=2.0)
    tab = tab_outer - tab_hole
    return can, tab


def tab_angle_for_servo(theta_deg):
    """Compute approximate pull-tab lift angle (deg) driven by pry tip at servo angle theta."""
    # Initial pry tip upper contact corner at theta=0: (14.6, 66.2)
    dx0, dd0 = 14.6, 66.2 - AXIS_D
    rad = math.radians(theta_deg)
    # CCW rotation in (x, d): x' = dx*cos + dd*sin, d' = AXIS_D + dd*cos - dx*sin
    xt = dx0 * math.cos(rad) + dd0 * math.sin(rad)
    dt = AXIS_D + dd0 * math.cos(rad) - dx0 * math.sin(rad)
    # Rivet at (CAN_X, CAN_D_LID - 1.2)
    rx, rd = CAN_X, CAN_D_LID - 1.2
    if dt >= rd:
        return 0.0
    # Tab angle around rivet pointing -X when flat
    phi = math.degrees(math.atan2(rd - dt, max(rx - xt, 0.5)))
    return min(max(phi, 0.0), 95.0)


def place(item, theta_deg):
    a, _, _, kind = item
    if kind == "turn":
        # AXIS is -Y: right-hand rule +theta_deg lifts +X upward toward +Z (-d)!
        return a.rotate(AXIS, theta_deg)
    if kind == "tab":
        phi = tab_angle_for_servo(theta_deg)
        # Tab ring points -X from rivet: +Y axis right-hand rule lifts -X upward toward +Z (-d)!
        rivet_axis = b.Axis((CAN_X, -CAN_F, -(CAN_D_LID - 1.2)), (0, 1, 0))
        return a.rotate(rivet_axis, phi)
    return a


def make():
    parts = {}
    specs = {}

    def add(name, a, color, explode=(0, 0, 0), kind="fixed", group="core"):
        parts[name] = (a, color, explode, kind, group)

    def printable(name, a, rot_axis_angle, count=1):
        # rot_axis_angle is (ax, ay, az) Euler degrees to lay part flat on print bed
        specs[name] = (a, rot_axis_angle, count)
        return a

    teal = "177c7b"
    blue = "254658"
    gold = "ffc460"
    orange = "ed7038"
    mint = "3aa88b"

    # Core cradle (shared across all heads)
    add("Tray", printable("tray", deck(), (0, 0, 0), 1), teal, (0, 0, 12), "fixed", "core")
    add("Sleeve", printable("sleeve", motor_shell(), (90, 0, 0), 1), blue, (0, 0, -28), "fixed", "core")
    add("Rear", printable("rear", rear_plate(), (90, 0, 0), 1), teal, (0, 70, -28), "fixed", "core")
    add("DockPlate", printable("dock_plate", dock_plate(), (-90, 0, 0), 1), teal, (0, -35, -28), "fixed", "core")
    add("DriveHub", printable("drive_hub", drive_hub(), (-90, 0, 0), 1), gold, (0, -65, -28), "turn", "core")

    # Printed fasteners
    strap = printable("tie", tie(), (0, 0, 0), 4)
    w_tie = printable("tie_lock", wedge(3.2, 9.0, 5.9, 3.20), (90, 0, 0), 4)
    w_deck = printable("deck_lock", wedge(4.6, 56.0, 9.0, 3.20), (90, 0, 0), 2)
    w_bar = printable("phone_bar", wedge(4.8, 89.0, 9.5, 3.15), (90, 0, 0), 2)
    w_head = printable("head_lock", wedge(4.6, 22.0, 9.0, 3.20), (90, 0, 0), 2)
    w_hub = printable("hub_lock", wedge(4.6, 36.4, 7.6, 3.20), (90, 0, 0), 1)

    for i, s in enumerate((-1, 1)):
        for j, d in enumerate((19.0, 55.0)):
            x = s * 44.0
            add(f"Tie{i}{j}", b.Pos(x, 0, -d) * strap, gold, (s * 24, 50, -28), "fixed", "core")
            add(f"TieClip{i}{j}", b.Pos(x, -DOCK_F1, 3.0 - d) * w_tie, gold, (s * 24, -60, -28), "fixed", "core")
        # Long deck_lock keys lock rear & dock_plate towers on top of tray
        add(f"DeckLock{i}", b.Pos(s * 43.0, -REAR_F0, -4.0) * w_deck.rotate(b.Axis.X, -90), gold, (s * 22, 48, 22), "fixed", "core")
        # Phone retention bars slide along +X
        add(f"PhoneBar{i}", b.Pos(-43.0, -s * 67.0, BAR) * w_bar.rotate(b.Axis.Y, -90).rotate(b.Axis.X, -90),
            gold, (-48, 0, 48), "fixed", "core")
        # Quick-change stationary head locks drop vertically into dock_plate twin sockets
        add(f"HeadLock{i}", b.Pos(s * SOCK_X, -32.0, -(SOCK_D - 11.0)) * w_head, gold, (s * 22, -85, 8), "fixed", "core")

    # Quick-change rotating hub lock slides horizontally (+X) across top flat of drive_hub
    add("HubLock", b.Pos(-18.2, -33.0, -23.2) * w_hub.rotate(b.Axis.Y, -90), gold, (-42, -98, -10), "turn", "core")

    # Head 1: Can Opener (default active head)
    add("CanPryLever", printable("can_pry_lever", can_pry_lever(), (-90, 0, 0), 1), orange, (0, -98, -28), "turn", "can")
    add("CanRimSaddle", printable("can_rim_saddle", can_rim_saddle(), (90, 0, 0), 1), orange, (0, -140, -35), "fixed", "can")

    # Head 2: Blank Prototyping Adapter (optional swappable head)
    add("ProtoArm", printable("proto_hub_arm", proto_hub_arm(), (-90, 0, 0), 1), mint, (0, -98, -28), "turn", "proto")
    add("ProtoBracket", printable("proto_dock_bracket", proto_dock_bracket(), (90, 0, 0), 1), mint, (0, -140, -28), "fixed", "proto")

    # Optional trial fit gauge (count=0 in full plate set, exported as standalone STL)
    printable("fit_check", fit_piece(), (0, 0, 0), 0)

    # Reference hardware envelopes
    body, camera, controls, island = reference_phone()
    add("Phone", body, "273442", (0, 0, 38), "fixed", "ref")
    add("Camera", camera, "566578", (0, 0, 38), "fixed", "ref")
    add("Buttons", controls, "768693", (0, 0, 38), "fixed", "ref")
    motor, idler, hub = reference_servo()
    add("Servo", motor, "363d49", (0, 35, -28), "fixed", "ref")
    add("Idler", idler, "70767b", (0, 35, -28), "fixed", "ref")
    add("Horn", hub, "c1cbd2", (0, -15, -28), "turn", "ref")
    can, tab = reference_can()
    add("Can", can, "c93b3b", (0, -140, -85), "fixed", "can_ref")
    add("CanTab", tab, "d4dce2", (0, -140, -85), "tab", "can_ref")

    return parts, specs, island


def orient_for_print(shape, rot_xyz):
    rx, ry, rz = rot_xyz
    obj = shape
    if rx:
        obj = obj.rotate(b.Axis.X, rx)
    if ry:
        obj = obj.rotate(b.Axis.Y, ry)
    if rz:
        obj = obj.rotate(b.Axis.Z, rz)
    bb = obj.bounding_box()
    return b.Pos(-bb.center().X, -bb.center().Y, -bb.min.Z) * obj


def export(parts, specs):
    (ROOT / "counts.json").write_text(json.dumps({n: v[2] for n, v in specs.items()}, indent=2))
    for name, (a, rot_xyz, n) in specs.items():
        assert a.is_valid and len(a.solids()) == 1, (name, a.is_valid, len(a.solids()))
        obj = orient_for_print(a, rot_xyz)
        b.export_stl(obj, OUT / (name + ".stl"), tolerance=0.025, angular_tolerance=0.13)
        bb = obj.bounding_box()
        print(f"{name:18s} qty={n}  {bb.size.X:5.1f}x{bb.size.Y:5.1f}x{bb.size.Z:5.1f} mm  {obj.volume/1000:5.1f} cc", flush=True)

    data = []
    children_can = []
    children_proto = []
    for name, (a, col, delta, kind, group) in parts.items():
        assert a.is_valid, name
        # Assembly STEP shows can-opener head at 20 deg engagement
        if group in ("core", "can", "ref", "can_ref"):
            shape = place((a, col, delta, kind), 20.0)
            shape.label = name
            shape.color = b.Color(*[int(col[i:i + 2], 16) / 255 for i in (0, 2, 4)])
            children_can.append(shape)
        if group in ("core", "proto", "ref"):
            shape_p = place((a, col, delta, kind), 0.0)
            shape_p.label = name
            shape_p.color = b.Color(*[int(col[i:i + 2], 16) / 255 for i in (0, 2, 4)])
            children_proto.append(shape_p)

        verts, tris = a.tessellate(0.04, 0.14)
        data.append([
            name, col, delta, kind, group,
            [round(c, 4) for v in verts for c in v],
            [i for t in tris for i in t],
        ])

    b.export_step(b.Compound(children=children_can), ROOT / "assembly_can_opener.step")
    b.export_step(b.Compound(children=children_proto), ROOT / "assembly_proto_head.step")
    meta = {
        "axis": [0, 0, -AXIS_D],
        "rivet": [CAN_X, -CAN_F, -(CAN_D_LID - 1.2)],
        "sweepMax": SWEEP_MAX,
    }
    (ROOT / "geometry.js").write_text(
        "const meta=" + json.dumps(meta, separators=(",", ":")) +
        ";const models=" + json.dumps(data, separators=(",", ":")) + ";"
    )
    print("Exported STEP, STLs, and geometry.js", flush=True)


if __name__ == "__main__":
    items, prints, _ = make()
    export(items, prints)
