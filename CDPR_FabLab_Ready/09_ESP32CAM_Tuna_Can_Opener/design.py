"""CDPR 04 · Compact ESP32-CAM + STS3215 Modular Tuna-Can Opener Cradle.

Millimetres, Z-up assembly in the CDPR robot frame:
  - Robot XYZ = (x, -f, -d) where +f is forward (-Y, end-effector side) and +d is downward (-Z).
  - Compact open-front deck with 8 teardrop CDPR cable lugs at (+/-46, +/-62, +/-5) mm
    (104 x 136 mm footprint — fits both Prusa MK4 and Prusa MINI beds, cuts mass to ~215 g total!).
  - Rear electronics bay houses an Aalto FabLab AI-Thinker ESP32-CAM (40.5 x 27.0 mm) looking
    straight down (-Z) through an unobstructed 20 x 20 mm OV2640 lens aperture, plus an optional
    FabLab Adafruit STEMMA QT IMU pad (LSM6DSOX / LSM6DS3TR, 25.4 x 17.8 mm).
  - Open-front deck bay (x in [-37.5, +37.5], f > 12) gives full 0..185 deg overhead clearance
    for the rotating peel hook and curling tuna can lid.
  - Feetech STS3215 (SO-100/SO-101) servo drives a permanent quick-change square drive hub
    with open frontal hex-key access to all 4x M3x6 horn screws and centre screw.
  - Head 1 (Finnish Tuna Can Opener): symmetric 4-quadrant Ø85.5 mm chime-rim hold-down saddle
    (open sky above the Ø79 mm lid!) + 46-deg gusseted J-hook peel arm sweeping 0..185 deg to
    pop the ring-pull score seam and peel back a standard 307x109/113 (Ø85.5 x 40 mm) tuna can.
  - Head 2 (Proto Adapter): blank rotating arm + stationary M3 mounting grid bar.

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

# Compact CDPR cable lug coordinates (+/-46, +/-62, +/-5) mm
LUG_X = 46.0
LUG_F = 62.0
BITE = 0.10  # total interference at wide end of printed tapered lock keys

# AI-Thinker ESP32-CAM (40.5 x 27.0 x 4.5 mm, 22.86 mm DIP header row spacing)
CAM_W, CAM_L, CAM_T = 27.0, 40.5, 4.5
CAM_F_CENTER = -36.0        # rear half of deck (antenna at f=-56.25, lens at f=-34)
CAM_CLEAR = 0.40

# Servo placement (SO-100 / SO-101 Feetech STS3215)
AXIS_D = 37.0
# -Y axis: right-hand rule (-y) x (+x) = +z, so +angle lifts +X upward toward +Z (-d)!
AXIS = b.Axis((0, 0, -AXIS_D), (0, -1, 0))
MOTOR_F = -2.0
HORN_FACE = MOTOR_F + 18.7  # +16.7 mm

# Axial planes along +f (-Y)
REAR_F0, REAR_F1 = -23.1, -18.1
SLEEVE_F0, SLEEVE_F1 = -18.1, 15.9
DOCK_F0, DOCK_F1 = 15.9, 25.9
HUB_BASE_F1 = 26.5
HUB_END_F = 40.5

# Quick-change drive spigot (27 x 27 mm chamfered square, poka-yoke corner, Ø20.6 mm open bore)
SPIGOT_HALF = 13.5
SPIGOT_BORE_R = 10.3
HEAD_CLEAR = 0.28

# Twin stationary tool-dock sockets on dock_plate (x = +/-44 leaves r <= 36.25 mm 360-deg swing zone!)
SOCK_X = 44.0
SOCK_D = 37.0
SOCK_F1 = 39.9
TENON_W, TENON_H = 10.0, 14.0

# Reference Finnish Tuna Can (307x109 / 185 g FA-EOE ring-pull: Ø85.5 seam, Ø83 body, 40 mm tall)
CAN_X = 0.0                 # 100% laterally symmetric!
CAN_F = 81.5                # Ø79 mm lid spans f=[42.0, 121.0] -> 100% clear in front of drive_hub (40.5) & deck (68)!
CAN_D_RIM = 65.0            # top chime rim (4.5 mm below dock_plate bottom d=60.5)
CAN_D_LID = 67.5            # 2.5 mm recessed lid panel
CAN_R_RIM = 42.75           # Ø85.5 mm outer double-seam chime rim
CAN_R_BODY = 41.5           # Ø83.0 mm can body
CAN_R_LID = 39.5            # Ø79.0 mm inner score-line lid panel
CAN_H = 40.0                # 40 mm shallow tuna can height
RIVET_X = CAN_X + 29.0      # rivet near right edge of lid (+29 mm)
SWEEP_MAX = 185.0           # degrees CCW: 0..55 pop score, 55..185 peel lid to 90 deg vertical!


# Helpers in mechanism frame (x, d, f) -> Robot XYZ = (x, -f, -d)
def box(x0, x1, d0, d1, f0, f1, r=0.0):
    a = b.Box(x1 - x0, f1 - f0, d1 - d0)
    if r:
        a = b.fillet(a.edges().filter_by(b.Axis.Z), r)
    return b.Pos((x0 + x1) / 2, -(f0 + f1) / 2, -(d0 + d1) / 2) * a


def panel(points, f0, f1):
    """Extrude 2D polygon in (x, d) coordinates along +f from f0 to f1."""
    pts = [(x, -d) for x, d in points]
    area2 = sum(
        pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
        for i in range(len(pts))
    )
    if area2 < 0:
        pts = list(reversed(pts))
    p = b.Plane.XZ * b.Polygon(*pts, align=None)
    return b.extrude(b.Pos(0, -f0, 0) * p, amount=f1 - f0, dir=(0, -1, 0))


def prism_x(points_fd, x0, x1):
    """Extrude 2D polygon in (f, d) coordinates along +X from x0 to x1."""
    # In robot YZ plane, Y = -f, Z = -d
    pts = [(-f, -d) for f, d in points_fd]
    area2 = sum(
        pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1]
        for i in range(len(pts))
    )
    if area2 < 0:
        pts = list(reversed(pts))
    face = b.Plane.YZ * b.Polygon(*pts, align=None)
    return b.extrude(b.Pos(x0, 0, 0) * face, amount=x1 - x0, dir=(1, 0, 0))


def round_hole(x, d, r, f0, f1):
    return b.Pos(x, -(f0 + f1) / 2, -d) * b.Rot(90, 0, 0) * b.Cylinder(r, f1 - f0)


def vert_hole(x, f, r, d0, d1):
    return b.Pos(x, -f, -(d0 + d1) / 2) * b.Cylinder(r, d1 - d0)


def plate(x, d, w, h, f0, f1):
    return box(x - w / 2, x + w / 2, d - h / 2, d + h / 2, f0, f1)


def mirror_x(a):
    return a.mirror(b.Plane.YZ)


def chamfered_square_pts(cx, cd, half, c_std=3.5, c_key=6.0):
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
    for x in (-43.0, 43.0):
        a += plate(x, 4.0, 10.0, 21.0, f0, f1)
        a -= box(x - 2.3, x + 2.3, 0.5, 4.0, f0 - 1, f1 + 1)
    return a


# ---------------------------------------------------------------------------
# CORE CRADLE: COMPACT OPEN-FRONT ESP32-CAM DECK + SERVO CASSETTE & QUICK HUB
# ---------------------------------------------------------------------------

def deck():
    """Compact open-front ESP32-CAM deck with 8 teardrop CDPR cable lugs at (+/-46, +/-62, +/-5).

    Front center (x in [-37.5, +37.5], f > 12) is completely open so the tuna peel hook
    and curling lid can sweep freely up to 185 deg overhead.
    """
    # Rear electronics bridge plate (f = -62..+12, x = -41..+41, d = 4..9 -> 5 mm thick)
    base = box(-41.0, 41.0, 4.0, 9.0, -62.0, 12.0, r=5.0)
    # Central servo wire passage & lightening window in mid-deck (f = -10..+8)
    base -= box(-24.0, 24.0, 3.0, 10.0, -10.0, 8.0, r=4.0)

    # ESP32-CAM bay on rear center (centered x=0, f=-36; PCB 27.0 x 40.5 mm)
    cw = CAM_W / 2 + CAM_CLEAR   # 13.9
    cl = CAM_L / 2 + CAM_CLEAR   # 20.65
    # Raised perimeter walls around ESP32-CAM (d = -4.5..+4.0)
    cam_wall = box(-(cw + 3.5), cw + 3.5, -4.5, 4.5, CAM_F_CENTER - cl - 3.0, CAM_F_CENTER + cl + 3.0, r=2.0)
    cam_wall -= box(-cw, cw, -5.5, 4.2, CAM_F_CENTER - cl, CAM_F_CENTER + cl)
    # Rear antenna & microSD open cutout at -f end (f = -56.65..-61)
    cam_wall -= box(-10.0, 10.0, -5.5, 4.2, CAM_F_CENTER - cl - 4.0, CAM_F_CENTER - cl + 1.0)
    # Front power/UART cable notch at +f end (f = -15.35..-11)
    cam_wall -= box(-8.0, 8.0, -5.5, 4.2, CAM_F_CENTER + cl - 1.0, CAM_F_CENTER + cl + 4.0)
    # Transverse slot for tapered printed cam_clip bar (4.8 mm wide -> < 5.0 mm bridge!)
    cam_wall -= box(-(cw + 5.0), cw + 5.0, -4.0, -0.8, CAM_F_CENTER - 2.4, CAM_F_CENTER + 2.4)
    base += cam_wall

    # Unobstructed downward OV2640 camera lens aperture (22 x 22 mm centered at f=-34 -> clears 20x20 FOV)
    base -= box(-11.0, 11.0, 3.0, 10.0, -45.0, -23.0, r=3.0)
    # Twin DIP pin-header clearance trenches at x = +/-11.43 mm (22.86 mm row pitch!)
    for sx in (-11.43, 11.43):
        base -= box(sx - 1.5, sx + 1.5, 3.0, 10.0, CAM_F_CENTER - 13.0, CAM_F_CENTER + 13.0)

    # Optional FabLab Adafruit STEMMA QT IMU pad (LSM6DSOX / LSM6DS3TR, 25.4 x 17.8 mm) on +X rear flank
    # Two vertical M2.5 mounting holes (Ø2.7 mm, 20.3 mm pitch along f)
    for df in (-10.15, 10.15):
        base -= vert_hole(28.0, CAM_F_CENTER + df, 1.35, 3.0, 10.0)
    # Wiring slot on -X rear flank for servo bus / 5 V power tether strain relief
    for f in (-42.0, -30.0):
        base -= box(-32.0, -24.0, 3.0, 10.0, f - 1.8, f + 1.8, r=1.0)

    # Symmetric side stringers carrying the 4 tower pockets & all 8 CDPR cable lugs
    for s in (-1, 1):
        def side(a):
            return a if s == 1 else mirror_x(a)

        # Continuous side beam from rear lug to front lug (x = 39.5..51.5, f = -68..+68)
        base += side(box(39.5, 51.5, 4.0, 9.0, -68.0, 68.0, r=3.0))
        # Front & rear tower pockets (inner face trimmed to 37.7 locally around towers)
        base += side(box(36.5, 51.5, 4.0, 9.0, -28.0, 30.0, r=3.0))
        # Front & rear tower pockets
        for f0, f1 in [(REAR_F0, REAR_F1), (DOCK_F0, DOCK_F1)]:
            base -= side(box(37.7, 48.3, 3.0, 10.0, f0 - 0.3, f1 + 0.3))

        # Front & rear cable lug towers at (+/-46, +/-62, +/-5) mm
        for k in (-1, 1):
            f_lug = k * LUG_F
            lug = box(40.0, 52.0, -9.0, 9.0, f_lug - 6.0, f_lug + 6.0, r=2.4)
            base += side(lug)
            for d in (-5.0, 5.0):
                # Ø3.10 mm bore with 45-deg pointed teardrop roof (zero overhang!)
                bore = round_hole(LUG_X, d, 1.55, f_lug - 10.0, f_lug + 10.0)
                bore += panel(
                    [(LUG_X - 1.096, d - 1.096), (LUG_X, d - 2.192), (LUG_X + 1.096, d - 1.096)],
                    f_lug - 10.0, f_lug + 10.0,
                )
                base -= side(bore)

    return base


def motor_shell():
    """Feetech STS3215 housing sleeve (prints shaft-face down, zero supports)."""
    a = box(-38.6, 13.6, 21.0, 53.0, SLEEVE_F0, SLEEVE_F1)
    for d in (19.0, 55.0):
        a += plate(0.0, d, 99.0, 11.0, SLEEVE_F1 - 3.2, SLEEVE_F1)
        for x in (-44.0, 44.0):
            a += plate(x, d, 11.0, 11.0, SLEEVE_F0, SLEEVE_F1)
    a -= box(-35.5, 10.5, 24.25, 49.75, SLEEVE_F0 - 2.0, SLEEVE_F1 - 1.6)
    a -= box(-35.4, -7.8, 29.4, 44.6, SLEEVE_F1 - 2.6, SLEEVE_F1 + 2.0)
    a -= round_hole(0.0, AXIS_D, 10.7, SLEEVE_F1 - 2.6, SLEEVE_F1 + 2.0)
    return tie_holes(a)


def rear_plate():
    """Rear servo retainer + rear mounting towers (f = -23.1..-18.1, clear of ESP32-CAM lens)."""
    a = box(-49.5, 49.5, 12.0, 60.5, REAR_F0, REAR_F1)
    a -= box(-31.0, 6.8, 23.0, 51.0, REAR_F0 - 1.0, REAR_F1 + 1.0)
    a -= box(13.0, 38.0, 19.0, 55.0, REAR_F0 - 1.0, REAR_F1 + 1.0)
    return towers(tie_holes(a), REAR_F0, REAR_F1)


def dock_plate():
    """Front modular quick-change dock plate: central hub bore + twin socket bays at x=+/-44."""
    a = box(-49.5, 49.5, 12.0, 60.5, DOCK_F0, DOCK_F1)
    a += box(-52.5, 52.5, 26.5, 47.5, DOCK_F0, DOCK_F1)
    a -= round_hole(0.0, AXIS_D, 19.5, DOCK_F0 - 1.0, DOCK_F1 + 1.0)
    for sx in (-SOCK_X, SOCK_X):
        a += plate(sx, SOCK_D, 15.5, 20.5, DOCK_F1, SOCK_F1)
        a -= plate(sx, SOCK_D, TENON_W + 2 * HEAD_CLEAR, TENON_H + 2 * HEAD_CLEAR, DOCK_F1, SOCK_F1 + 1.0)
        a -= box(sx - 2.3, sx + 2.3, SOCK_D - 11.5, SOCK_D + 11.5, 32.0, 35.5)
    return towers(tie_holes(a), DOCK_F0, DOCK_F1)


def drive_hub():
    """Permanent quick-change output hub bolted to STS3215 Ø20 mm horn."""
    a = round_hole(0.0, AXIS_D, 18.0, HORN_FACE, HUB_BASE_F1)
    a += panel(chamfered_square_pts(0.0, AXIS_D, SPIGOT_HALF, 3.5, 6.0), HUB_BASE_F1, HUB_END_F)
    a -= round_hole(0.0, AXIS_D, SPIGOT_BORE_R, HORN_FACE + 4.0, HUB_END_F + 2.0)
    a -= round_hole(0.0, AXIS_D, 3.55, HORN_FACE - 1.0, HORN_FACE + 5.0)
    for dx, dd in [(7.0, 0.0), (-7.0, 0.0), (0.0, 7.0), (0.0, -7.0)]:
        a -= round_hole(dx, AXIS_D + dd, 1.72, HORN_FACE - 1.0, HORN_FACE + 5.0)
    d_top = AXIS_D - SPIGOT_HALF
    notch = prism_x(
        [(33.0, d_top - 1.0), (33.0, d_top + 2.0), (36.5, d_top + 2.0), (38.5, d_top), (38.5, d_top - 1.0)],
        -16.0, 16.0,
    )
    a -= notch
    return a


def head_hub_socket_cut(half_clear=HEAD_CLEAR):
    pts = chamfered_square_pts(0.0, AXIS_D, SPIGOT_HALF + half_clear, 3.5, 6.0)
    return panel(pts, HUB_BASE_F1 - 1.0, HUB_END_F + 1.0)


# ---------------------------------------------------------------------------
# HEAD 1: FINNISH TUNA CAN (Ø85.5 x 40 mm FA-EOE) POP-AND-PEEL OPENER
# ---------------------------------------------------------------------------

def tuna_peel_hook():
    """Rotary J-hook pop-and-peel arm reaching forward to CAN_F=81.5 with 55-deg self-supporting gusset.

    Prints flat on rear collar face (f=27.25 on Z=0, +f up) with ZERO overhangs and <=4.6 mm bridges.
    Sweeps 0..185 deg:
      - 0..55 deg: beveled wedge slides under & inside the pull-ring, lifting to pop the score seam
      - 55..185 deg: concave J-hook captures the pull-ring and peels the Ø79 mm lid back to 90 deg!
    """
    F0, F1 = 27.25, 39.75
    collar = panel(chamfered_square_pts(0.0, AXIS_D, 18.0, 4.5, 6.0), F0, F1)
    boss = box(-12.0, 12.0, 18.0, 24.5, F0, F1)

    # Vertical (along +f) boom rising straight up from collar into lid centerline (f = 27.25..87.5)
    boom = box(2.5, 14.5, 48.0, 56.5, F0, 87.5)

    # 45.7-deg self-supporting gusset (zero steep overhang AND zero acute <45-deg knife edge!)
    gusset_fd = [
        (61.5, 48.0),
        (87.5, 48.0),
        (87.5, 67.2),
        (74.0, 67.2),
        (61.5, 55.0),
    ]
    jhook_pts = [
        (2.5, 55.0),
        (12.0, 55.0),
        (12.0, 60.5),
        (9.2, 62.5),    # concave ring-capture pocket (>= 50 deg corners)
        (12.5, 63.4),   # inner barb lip
        (15.0, 65.9),   # 45-deg beveled wedge entry top corner
        (15.0, 67.2),   # 1.3 mm blunted nose (zero knife edge!)
        (4.5, 67.2),    # flat sole clearing recessed lid (d=67.5)
        (2.5, 65.2),    # 45-deg chamfered rear heel
    ]
    hook_raw = panel(jhook_pts, 61.5, 87.5)
    hook_mask = prism_x(gusset_fd, 0.0, 20.0)
    hook_clean = hook_raw.intersect(hook_mask)

    a = collar + boss + boom + hook_clean
    a -= head_hub_socket_cut()
    a -= box(-20.0, 20.0, 20.9, 25.5, 33.0, 36.5)
    return a


def tuna_rim_saddle():
    """Symmetric 4-quadrant Ø85.5 mm tuna-can chime-rim hold-down horseshoe with OPEN TOP SKY.

    Mounts into dock_plate twin sockets at x=+/-44, d=37 (locked by 2x head_lock wedges).
    Leaves the ENTIRE Ø79 mm lid area (x in [-39.5, +39.5], f in [42.0, 121.0]) completely open
    above d=65 so the peeled lid lifts cleanly to 90 deg vertical!
    Prints front-face down (f=129.5 on bed, -f pointing +Z up) with ZERO steep overhangs!
    """
    F_FRONT = 129.5
    F_BRIDGE0 = 121.5

    # 1. Front rim-bridge & outer alignment bumper (lies flat on bed Z_print = 0..8 mm!)
    front_seat = box(-52.0, 52.0, 61.2, 65.0, F_BRIDGE0, F_FRONT)
    front_bumper = box(-52.0, 52.0, 64.5, 68.5, 126.0, F_FRONT)
    a = front_seat + front_bumper

    # 2. Symmetric left & right rim hold-down rails + 51-deg self-supporting struts up to twin tenons!
    for s in (-1, 1):
        def side(sh):
            return sh if s == 1 else mirror_x(sh)

        # Rim rail growing vertically in -f from F_FRONT=129.5 to f=38.0 (clears TieClip f<=29.1!):
        #   - Inner hold-down seat x=40.2..44.5 at d=65.0 presses on Ø85.5 chime rim (x=42.75)
        #   - Outer guide lip x=44.5..52.0 drops to d=68.5 (1.75 mm radial clearance outside R_rim=42.75)
        rail_pts = [
            (40.2, 61.2),
            (52.0, 61.2),
            (52.0, 68.5),
            (44.5, 68.5),
            (44.5, 65.0),
            (40.2, 65.0),
        ]
        rail = panel(rail_pts, 38.0, F_FRONT)

        # 51-deg self-supporting structural strut climbing from rail (f=84, d=61.2) up to socket tenon
        # Starts at f=40.3 (0.4 mm clear in front of dock_plate socket face SOCK_F1=39.9!)
        strut_fd = [
            (40.3, 30.0),
            (46.0, 30.0),
            (84.0, 61.2),   # 50.6 deg from horizontal -> ZERO steep overhangs!
            (84.0, 65.0),
            (66.5, 65.0),
            (40.3, 44.0),   # 51.3 deg on inner edge too!
        ]
        strut = prism_x(strut_fd, 40.2, 50.0)

        tenon = plate(SOCK_X, SOCK_D, TENON_W, TENON_H, DOCK_F1, 41.5)
        key_slot = box(SOCK_X - 2.3, SOCK_X + 2.3, SOCK_D - 8.0, SOCK_D + 8.0, 32.0, 35.5)

        a += side((rail + strut + tenon) - key_slot)

    return a


# ---------------------------------------------------------------------------
# HEAD 2: UNIVERSAL PROTOTYPING ADAPTER HEAD (proves quick-change modularity)
# ---------------------------------------------------------------------------

def proto_hub_arm():
    F0, F1 = 27.25, 39.75
    collar = panel(chamfered_square_pts(0.0, AXIS_D, 18.0, 4.5, 6.0), F0, F1)
    boss = box(-12.0, 12.0, 18.0, 24.5, F0, F1)
    blade = panel([(-10.0, 48.0), (10.0, 48.0), (8.0, 70.0), (-8.0, 70.0)], F0, F1)
    a = collar + boss + blade
    a -= head_hub_socket_cut()
    a -= box(-20.0, 20.0, 20.9, 25.5, 33.0, 36.5)
    for d in (57.0, 65.0):
        a -= round_hole(0.0, d, 1.65, F0 - 1.0, F1 + 1.0)
    return a


def proto_dock_bracket():
    F_ARCH0, F_FRONT = 42.5, 50.5
    a = box(-51.0, 51.0, 28.0, 56.0, F_ARCH0, F_FRONT)
    a -= box(-21.0, 21.0, 27.0, 47.0, F_ARCH0 - 1.0, F_FRONT + 1.0)
    for sx in (-SOCK_X, SOCK_X):
        a += plate(sx, SOCK_D, TENON_W, TENON_H, DOCK_F1, F_ARCH0 + 1.0)
        a -= box(sx - 2.3, sx + 2.3, SOCK_D - 8.0, SOCK_D + 8.0, 32.0, 35.5)
    for x in (-30.0, -20.0, -10.0, 0.0, 10.0, 20.0, 30.0):
        a -= round_hole(x, 51.5, 1.65, F_ARCH0 - 1.0, F_FRONT + 1.0)
    return a


# ---------------------------------------------------------------------------
# PRINTED FASTENERS (zero extra metal hardware)
# ---------------------------------------------------------------------------

def tie():
    a = plate(0.0, 0.0, 6.0, 6.0, REAR_F0, DOCK_F1 + 6.8)
    a += plate(0.0, 0.0, 10.0, 6.0, REAR_F0 - 4.0, REAR_F0)
    return a - box(-1.6, 1.6, -4.0, 4.0, DOCK_F1, DOCK_F1 + 3.5)


def wedge(width, run, head, thick=3.20):
    a = (width + BITE) / 2
    z = (width - 0.35) / 2
    return panel(
        [(-head / 2, -3.0), (head / 2, -3.0), (head / 2, 0.0), (a, 0.0),
         (z, run), (-z, run), (-a, 0.0), (-head / 2, 0.0)],
        0.0,
        thick,
    )


# ---------------------------------------------------------------------------
# REFERENCE ENVELOPES (ESP32-CAM + OV2640, Optional IMU, STS3215, Finnish Tuna Can)
# ---------------------------------------------------------------------------

def reference_electronics():
    # AI-Thinker ESP32-CAM PCB (27.0 x 40.5 x 1.6 mm) + RF shield on top + OV2640 lens facing down
    pcb = box(-CAM_W / 2, CAM_W / 2, 2.2, 3.8, CAM_F_CENTER - CAM_L / 2, CAM_F_CENTER + CAM_L / 2)
    shield = box(-9.0, 9.0, -0.4, 2.2, CAM_F_CENTER - 13.0, CAM_F_CENTER + 4.0)
    # OV2640 sensor square & downward lens barrel (protruding into the 20x20 deck aperture!)
    lens = box(-4.2, 4.2, 3.8, 7.5, -38.2, -29.8) + vert_hole(0.0, -34.0, 3.8, 7.5, 10.2)
    # Optional FabLab Adafruit STEMMA QT IMU (LSM6DSOX 25.4 x 17.8 x 2.0 mm)
    imu = box(19.1, 36.9, 2.0, 4.0, CAM_F_CENTER - 12.7, CAM_F_CENTER + 12.7, r=2.0)
    # Conservative downward camera FOV keepout cone/column (20x20 mm below lens)
    fov_keepout = box(-10.0, 10.0, 4.0, 18.0, -44.0, -24.0)
    return pcb, shield, lens, imu, fov_keepout


def reference_servo():
    mf = MOTOR_F
    motor = box(-35.2, 10.2, 24.6, 49.4, mf - 15.9, mf + 15.9)
    motor += box(-34.51, -8.8, 30.0, 44.0, mf + 15.9, mf + 17.0)
    motor -= round_hole(0.0, AXIS_D, 10.5, mf + 15.9, mf + 18.0)
    motor += box(-30.0, -19.8, 27.7, 46.3, mf - 17.7, mf - 15.9)
    idler = round_hole(0.0, AXIS_D, 3.0, mf - 18.3, mf - 15.9)
    hub = round_hole(0.0, AXIS_D, 10.0, mf + 16.2, HORN_FACE) + round_hole(0.0, AXIS_D, 4.5, mf + 15.9, mf + 16.2)
    return motor, idler, hub


def reference_tuna_can():
    """Finnish 185 g shallow tuna can (307x109: Ø85.5 chime seam, Ø83 body, 40 mm tall) + lid + ring."""
    # Main shallow body (Ø83.0, d = 67.5..105.0)
    body = b.Pos(CAN_X, -CAN_F, -(CAN_D_RIM + 2.5 + (CAN_H - 2.5) / 2)) * b.Cylinder(CAN_R_BODY, CAN_H - 2.5)
    # Top double-seam chime rim (Ø85.5, d = 65.0..68.0)
    chime = b.Pos(CAN_X, -CAN_F, -(CAN_D_RIM + 1.5)) * b.Cylinder(CAN_R_RIM, 3.0)
    can = body + chime
    # Recessed lid cavity (Ø79.0, d = 65.0..67.5)
    can -= b.Pos(CAN_X, -CAN_F, -(CAN_D_RIM + 1.3)) * b.Cylinder(CAN_R_LID, 2.8)

    # Full-aperture scored tinplate lid panel (Ø78.4, 0.5 mm thick) — peels back around hinge at x=-38!
    lid = b.Pos(CAN_X, -CAN_F, -(CAN_D_LID - 0.25)) * b.Cylinder(CAN_R_LID - 0.4, 0.5)

    # Ring-pull tab riveted at x=+29, lying flat pointing -X to x=+6 (23 x 17 mm with 14 x 11 mm loop)
    ring = box(RIVET_X - 23.0, RIVET_X + 5.0, CAN_D_LID - 1.6, CAN_D_LID - 0.5, CAN_F - 8.5, CAN_F + 8.5, r=5.0)
    ring -= box(RIVET_X - 20.0, RIVET_X - 6.0, CAN_D_LID - 3.0, CAN_D_LID + 1.0, CAN_F - 5.5, CAN_F + 5.5, r=3.0)
    return can, lid, ring


def peel_kinematics(theta_deg):
    """Return (ring_angle_deg, lid_peel_deg, peel_arc_mm) for servo angle theta in [0, 185]."""
    # Stage 1 (0..55 deg): ring pops upward 0..90 deg around rivet at x=+29
    # Stage 2 (55..185 deg): ring stays captured on hook and peels the Ø79 mm lid smoothly to 90 deg vertical!
    if theta_deg <= 55.0:
        ring_deg = min(90.0, max(0.0, theta_deg * (90.0 / 50.0)))
        lid_deg = max(0.0, (theta_deg - 30.0) * 0.4)
    else:
        ring_deg = 90.0
        lid_deg = min(90.0, 10.0 + (theta_deg - 55.0) * (80.0 / 130.0))
    peel_mm = 32.5 * math.radians(max(0.0, theta_deg - 20.0))
    return ring_deg, lid_deg, peel_mm


def place(item, theta_deg):
    a, _, _, kind = item
    if kind == "turn":
        return a.rotate(AXIS, theta_deg)
    if kind == "ring":
        ring_deg, lid_deg, _ = peel_kinematics(theta_deg)
        # First pivot ring around rivet (+Y lifts -X ring upward), then follow peeling lid around rear hinge (-X)!
        rivet_ax = b.Axis((RIVET_X, -CAN_F, -(CAN_D_LID - 1.0)), (0, 1, 0))
        hinge_ax = b.Axis((CAN_X - CAN_R_LID + 1.0, -CAN_F, -(CAN_D_LID - 0.5)), (0, -1, 0))
        return a.rotate(rivet_ax, ring_deg).rotate(hinge_ax, lid_deg)
    if kind == "lid":
        _, lid_deg, _ = peel_kinematics(theta_deg)
        # Lid peels back around the far (-X) hinge edge of the Ø79 mm lid!
        hinge_ax = b.Axis((CAN_X - CAN_R_LID + 1.0, -CAN_F, -(CAN_D_LID - 0.5)), (0, -1, 0))
        return a.rotate(hinge_ax, lid_deg)
    return a


def make():
    parts = {}
    specs = {}

    def add(name, a, color, explode=(0, 0, 0), kind="fixed", group="core"):
        parts[name] = (a, color, explode, kind, group)

    def printable(name, a, rot_xyz, count=1):
        specs[name] = (a, rot_xyz, count)
        return a

    teal = "177c7b"
    blue = "254658"
    gold = "ffc460"
    orange = "ed7038"
    mint = "3aa88b"

    # Core cradle (compact ESP32-CAM deck + STS3215 cassette + quick-change hub & dock)
    add("Deck", printable("deck", deck(), (0, 0, 0), 1), teal, (0, 0, 16), "fixed", "core")
    add("Sleeve", printable("sleeve", motor_shell(), (90, 0, 0), 1), blue, (0, 0, -28), "fixed", "core")
    add("Rear", printable("rear", rear_plate(), (90, 0, 0), 1), teal, (0, 65, -28), "fixed", "core")
    add("DockPlate", printable("dock_plate", dock_plate(), (-90, 0, 0), 1), teal, (0, -32, -28), "fixed", "core")
    add("DriveHub", printable("drive_hub", drive_hub(), (-90, 0, 0), 1), gold, (0, -64, -28), "turn", "core")

    # Printed fasteners
    strap = printable("tie", tie(), (0, 0, 0), 4)
    w_tie = printable("tie_lock", wedge(3.2, 9.0, 5.9, 3.20), (90, 0, 0), 4)
    w_deck = printable("deck_lock", wedge(4.6, 56.0, 9.0, 3.20), (90, 0, 0), 2)
    w_cam = printable("cam_clip", wedge(4.8, 38.0, 9.0, 3.00), (90, 0, 0), 1)
    w_head = printable("head_lock", wedge(4.6, 22.0, 9.0, 3.20), (90, 0, 0), 2)
    w_hub = printable("hub_lock", wedge(4.6, 36.4, 7.6, 3.20), (90, 0, 0), 1)

    for i, s in enumerate((-1, 1)):
        for j, d in enumerate((19.0, 55.0)):
            x = s * 44.0
            add(f"Tie{i}{j}", b.Pos(x, 0, -d) * strap, gold, (s * 22, 48, -28), "fixed", "core")
            add(f"TieClip{i}{j}", b.Pos(x, -DOCK_F1, 3.0 - d) * w_tie, gold, (s * 22, -55, -28), "fixed", "core")
        add(f"DeckLock{i}", b.Pos(s * 43.0, -REAR_F0, -4.0) * w_deck.rotate(b.Axis.X, -90), gold, (s * 22, 42, 24), "fixed", "core")
        add(f"HeadLock{i}", b.Pos(s * SOCK_X, -32.0, -(SOCK_D - 11.0)) * w_head, gold, (s * 22, -88, 10), "fixed", "core")

    # ESP32-CAM retention bar sliding across top of PCB along +X
    add("CamClip", b.Pos(-18.5, -CAM_F_CENTER, 0.9) * w_cam.rotate(b.Axis.Y, -90).rotate(b.Axis.X, -90),
        gold, (-36, 15, 42), "fixed", "core")
    add("HubLock", b.Pos(-18.2, -33.0, -23.2) * w_hub.rotate(b.Axis.Y, -90), gold, (-42, -96, -10), "turn", "core")

    # Head 1: Finnish Tuna Can Pop-and-Peel Opener
    add("TunaPeelHook", printable("tuna_peel_hook", tuna_peel_hook(), (-90, 0, 0), 1), orange, (0, -105, -28), "turn", "tuna")
    add("TunaRimSaddle", printable("tuna_rim_saddle", tuna_rim_saddle(), (90, 0, 0), 1), orange, (0, -155, -36), "fixed", "tuna")

    # Head 2: Blank Prototyping Adapter
    add("ProtoArm", printable("proto_hub_arm", proto_hub_arm(), (-90, 0, 0), 1), mint, (0, -100, -28), "turn", "proto")
    add("ProtoBracket", printable("proto_dock_bracket", proto_dock_bracket(), (90, 0, 0), 1), mint, (0, -140, -28), "fixed", "proto")

    # Reference hardware envelopes
    pcb, shield, lens, imu, fov_keepout = reference_electronics()
    add("ESP32_PCB", pcb, "1f4d3a", (0, 12, 36), "fixed", "ref")
    add("ESP32_Shield", shield, "b8c4cc", (0, 12, 36), "fixed", "ref")
    add("OV2640_Lens", lens, "20262e", (0, 12, 36), "fixed", "ref")
    add("FabLab_IMU", imu, "1d3a6e", (14, 12, 36), "fixed", "ref")

    motor, idler, hub = reference_servo()
    add("Servo", motor, "363d49", (0, 32, -28), "fixed", "ref")
    add("Idler", idler, "70767b", (0, 32, -28), "fixed", "ref")
    add("Horn", hub, "c1cbd2", (0, -15, -28), "turn", "ref")

    can, lid, ring = reference_tuna_can()
    add("TunaCan", can, "2e69a8", (0, -155, -72), "fixed", "tuna_ref")
    add("TunaLid", lid, "cad3da", (0, -155, -72), "lid", "tuna_ref")
    add("TunaRing", ring, "dfe6ec", (0, -155, -72), "ring", "tuna_ref")

    return parts, specs, fov_keepout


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
    children_tuna = []
    children_proto = []
    for name, (a, col, delta, kind, group) in parts.items():
        assert a.is_valid, name
        if group in ("core", "tuna", "ref", "tuna_ref"):
            shape = place((a, col, delta, kind), 35.0)
            shape.label = name
            shape.color = b.Color(*[int(col[i:i + 2], 16) / 255 for i in (0, 2, 4)])
            children_tuna.append(shape)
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

    b.export_step(b.Compound(children=children_tuna), ROOT / "assembly_tuna_opener.step")
    b.export_step(b.Compound(children=children_proto), ROOT / "assembly_proto_head.step")
    meta = {
        "axis": [0, 0, -AXIS_D],
        "rivet": [RIVET_X, -CAN_F, -(CAN_D_LID - 1.0)],
        "hinge": [CAN_X - CAN_R_LID + 1.0, -CAN_F, -(CAN_D_LID - 0.5)],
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
