"""CDPR 05 · Compact 8-Cable Universal Kitchen Gripper, Desk Can-Opening Dock & 6-DOF Tools.

Replaces the heavy 202 mm OnePlus 8 phone cradle on `cdpr-robot` with a compact,
lightweight 8-cable end-effector using ONLY hardware already in the project/FabLab:
  - 8-cable lug pattern: (±46, ±62, ±5) mm (104 x 136 mm deck, fits Prusa MINI 180x180 bed)
  - Actuator: 1x Feetech STS3215 (SO-100/SO-101) + kit Ø20 mm horn + 4x M3x6 screws
  - Camera: 1x AI-Thinker ESP32-CAM (40.5 x 27.0 mm) pitched 22 deg down-back through an
            open front sight-well with 100% unobstructed view of fingertips, pull-tab & tools
  - Parallel drive: Printed M2.0 12T spur pinion driving opposing printed dovetail racks
                    (0.4..92.0 mm jaw opening, zero metal linear rails!)
  - Multi-zone downward fingers:
      1. Distal pull-tab pry wedge + 2.2 mm positive retention hook notch
      2. Concave 4-point cylindrical cradle for Ø83/85.5 mm tuna cans & Ø73 mm tin cans
      3. Recessed 45 deg 6-DOF tool-locking keyways (zero protrusion into can-grip zone)
  - Compact Desk Can-Opening Dock (96 x 118 x 54 mm):
      * Front & Rear centerline over-rim hold-down hooks (X in [-24, +24]) leave Left & Right
        corridors (|X| > 26 mm) 100% open for vertical/horizontal CDPR finger clearance!
      * Includes slide-on Tall Tin-Can Riser Adapter (Ø73 x 110 mm)
  - Universal Compact 6-DOF Tool Coupler + Knife, Spoon & Whisk

Run with:
    uv run --with build123d python design.py
"""

from __future__ import annotations

import json
import math
from pathlib import Path
import build123d as bd


# =============================================================================
# Parametric Dimensions (mm, +Z up; CDPR 8-cable lug origin at (0, 0, 0))
# =============================================================================
P = {
    # 8-Cable CDPR Deck (matches 09_ESP32CAM_Tuna_Can_Opener exact lug coordinates!)
    "lug_x": 46.0,
    "lug_y": 62.0,
    "lug_z": 5.0,
    "eyelet_d": 4.0,
    "deck_w": 104.0,      # X in [-52, +52]
    "deck_l": 136.0,      # Y in [-68, +68]
    "deck_t": 14.0,       # Z in [-7, +7]

    # STS3215 Servo (vertical mount across Z=0 for balanced CoM!)
    "servo_y": 28.0,
    "servo_w": 25.4,      # +0.6 mm fit clearance over 24.8 mm body
    "servo_l": 46.0,      # +0.6 mm fit clearance over 45.4 mm body
    "servo_h": 35.5,
    "pinion_r": 11.0,     # M2.0 12T pitch R=11 mm -> 92 mm jaw stroke over 240 deg!
    "pinion_z": -22.0,

    # AI-Thinker ESP32-CAM (open front deck, pitched 22 deg toward jaws at Y=+4)
    "cam_y": -34.0,
    "cam_z": 1.0,
    "cam_pitch_deg": 22.0,

    # Compact Downward Multi-Zone Parallel Fingers (centered at Y = +4 mm)
    "jaw_cy": 4.0,
    "jaw_thick": 10.5,    # Compact 10.5 mm X thickness
    "jaw_y_span": 32.0,   # Y in [-12, +20]
    "jaw_z_top": -34.0,
    "jaw_z_bot": -88.0,   # 54 mm vertical drop below slide rail
    "cradle_depth": 5.0,
    "key_z_top": -46.0,
    "key_z_bot": -70.0,   # 24 mm vertical 6-DOF locking engagement
    "key_depth": 3.5,     # recessed X = s+5.0 .. s+8.5 (2.0 mm backing wall + rib)
    "key_mouth_y": 16.0,  # Y = jaw_cy +- 8
    "key_back_y": 9.0,    # Y = jaw_cy +- 4.5 (45 deg self-centering flanks!)

    # Jaw Half-Gap Presets (inner pad/tip distance from X = 0)
    "s_closed": 0.2,
    "s_tool": 13.0,       # Compact 26 mm tool coupler clamp
    "s_tin_can": 36.6,    # Ø73 mm tin can (sqrt(36.5^2 - 0^2) = 36.5 -> 0.1 mm clr at tips)
    "s_tuna_can": 41.6,   # Ø83 mm tuna can (sqrt(41.5^2 - 0^2) = 41.5 -> 0.1 mm clr at tips)
    "s_open": 46.0,       # 92.0 mm max opening (clears Ø85.5 chime by 6.5 mm!)

    # Finnish 185 g Tuna Can (307x109 FA-EOE) & Tall 400 g Tin Can
    "tuna_od": 83.0,
    "tuna_chime_od": 85.5,
    "tuna_h": 40.0,
    "tin_od": 73.0,
    "tin_chime_od": 75.0,
    "tin_h": 110.0,

    # Compact Desk Can-Opening Dock (open left/right sides for vertical CDPR jaws!)
    "dock_floor_t": 5.0,
    "dock_w": 96.0,
    "dock_l": 118.0,
    "hook_w": 46.0,       # Rear tower X in [-23, +23] -> 17.7 mm/side clearance to jaws!
    "latch_w": 26.0,      # Front snap-latch X in [-13, +13] -> 27.7 mm/side clearance to jaws!
    "dock_yoke_z": 45.8,  # Floor 5 + can 40 = 45.0 -> 0.8 mm clearance
}


def extrude_xy(pts: list[tuple[float, float]], z0: float, z1: float) -> bd.Solid:
    with bd.BuildPart() as bp:
        with bd.BuildSketch(bd.Plane.XY.offset(z0)):
            with bd.BuildLine():
                bd.Polyline(*pts, close=True)
            bd.make_face()
        bd.extrude(amount=z1 - z0)
    return bp.part.solid()


def extrude_yz(pts: list[tuple[float, float]], x0: float, x1: float) -> bd.Solid:
    plane = bd.Plane(origin=(x0, 0, 0), x_dir=(0, 1, 0), z_dir=(1, 0, 0))
    with bd.BuildPart() as bp:
        with bd.BuildSketch(plane):
            with bd.BuildLine():
                bd.Polyline(*pts, close=True)
            bd.make_face()
        bd.extrude(amount=x1 - x0)
    return bp.part.solid()


def extrude_xz(pts: list[tuple[float, float]], y0: float, y1: float) -> bd.Solid:
    # Plane with x_dir=(+1,0,0), y_dir=(0,0,+1) -> z_dir = x_dir x y_dir = (0,-1,0)
    # Starting at y1 and extruding +(y1-y0) along z_dir sweeps exactly Y in [y0, y1]!
    plane = bd.Plane(origin=(0, y1, 0), x_dir=(1, 0, 0), z_dir=(0, -1, 0))
    with bd.BuildPart() as bp:
        with bd.BuildSketch(plane):
            with bd.BuildLine():
                bd.Polyline(*pts, close=True)
            bd.make_face()
        bd.extrude(amount=y1 - y0)
    return bp.part.solid()


# =============================================================================
# 1. Compact 8-Cable CDPR Deck + Integrated Slide Guide + ESP32-CAM Bay
# =============================================================================
def build_cdpr_deck() -> bd.Solid:
    """104 x 136 mm 8-cable deck with (±46, ±62, ±5) lugs, STS3215 bay & ESP32-CAM sight well."""
    dw, dl, dt = P["deck_w"], P["deck_l"], P["deck_t"]

    # Main perimeter frame (Z = -7..+7)
    deck = bd.Box(dw, dl, dt)

    # 8 symmetric corner cable eyelets at exact (±46, ±62, ±5) mm (horizontal X-axis bores)
    for sx in (-1, 1):
        for sy in (-1, 1):
            for sz in (-1, 1):
                bore = (
                    bd.Pos(sx * P["lug_x"], sy * P["lug_y"], sz * P["lug_z"])
                    * bd.Rot(0, 90, 0)
                    * bd.Cylinder(P["eyelet_d"] / 2, 16.0)
                )
                deck = deck - bore

    # Large open front sight-well & weight relief (X in [-36, +36], Y in [-54, -8])
    sight_well = bd.Pos(0, -31.0, 0) * bd.Box(68.0, 44.0, dt + 4.0)
    deck = deck - sight_well

    # Tilted ESP32-CAM cradle bars spanning across the front sight-well (Y = -46..-22)
    # Holds 40.5 x 27.0 mm AI-Thinker board pitched 22 deg toward jaws (+Y) with open 22x22 lens hole!
    cam_holder = (
        bd.Pos(0, P["cam_y"], P["cam_z"])
        * bd.Rot(P["cam_pitch_deg"], 0, 0)
        * bd.Box(48.0, 32.0, 6.0)
    )
    cam_pocket = (
        bd.Pos(0, P["cam_y"], P["cam_z"] + 2.5)
        * bd.Rot(P["cam_pitch_deg"], 0, 0)
        * bd.Box(41.0, 27.5, 5.0)
    )
    cam_lens_cut = (
        bd.Pos(0, P["cam_y"], P["cam_z"] - 1.0)
        * bd.Rot(P["cam_pitch_deg"], 0, 0)
        * bd.Box(26.0, 24.0, 14.0)
    )
    # Bridge arms anchoring tilted camera holder cleanly into left & right deck rails (X = +-34)
    cam_bridges = (
        bd.Pos(-31.0, P["cam_y"], 0) * bd.Box(16.0, 14.0, 8.0)
        + bd.Pos(31.0, P["cam_y"], 0) * bd.Box(16.0, 14.0, 8.0)
    )
    deck = (deck + cam_bridges + cam_holder) - cam_pocket - cam_lens_cut

    # Rear STS3215 vertical mounting pocket (centered at Y = +28, body extends toward +Y)
    # STS3215 output shaft offset 12.5 mm from front face -> body spans Y = 28-12.5..28+33.5 = [15.5, 61.5]
    servo_cy = P["servo_y"] + 10.5
    servo_cut = bd.Pos(0, servo_cy, 0) * bd.Box(P["servo_w"], P["servo_l"], dt + 4.0)
    deck = deck - servo_cut

    # Rear servo collar tower extending upward Z = +7..+16 to grip the STS3215 body rigidly
    collar_outer = bd.Pos(0, servo_cy, 11.0) * bd.Box(P["servo_w"] + 7.0, P["servo_l"] + 7.0, 10.0)
    collar_inner = bd.Pos(0, servo_cy, 11.0) * bd.Box(P["servo_w"], P["servo_l"], 14.0)
    deck = deck + (collar_outer - collar_inner)

    # Under-deck Twin Dovetail Linear Slide Guide Track (Z = -33..-7, Y = -4..+48, X = -52..+52)
    # Supports front rack (Y = +13..+19) & rear rack (Y = +37..+43) with center pinion clearance!
    guide_outer = bd.Pos(0, 28.0, -20.0) * bd.Box(dw, 42.0, 26.0)
    # Open center pinion chamber (X = -15..+15, Y = +16..+40, Z = -35..-6)
    pinion_cav = bd.Pos(0, P["servo_y"], -21.0) * bd.Cylinder(14.5, 30.0)
    # Front slider dovetail channel (Y = +10..+18, Z = -31..-15)
    ch_front = extrude_yz(
        [(9.0, -15.0), (19.0, -15.0), (17.0, -31.0), (11.0, -31.0)],
        -dw / 2 - 2.0, dw / 2 + 2.0,
    )
    # Rear slider dovetail channel (Y = +38..+46, Z = -31..-15)
    ch_rear = extrude_yz(
        [(37.0, -15.0), (47.0, -15.0), (45.0, -31.0), (39.0, -31.0)],
        -dw / 2 - 2.0, dw / 2 + 2.0,
    )
    # Bottom open neck slots so downward fingers drop cleanly out of the dovetail tracks
    neck_f = bd.Pos(0, 14.0, -32.0) * bd.Box(dw + 4.0, 6.4, 8.0)
    neck_r = bd.Pos(0, 42.0, -32.0) * bd.Box(dw + 4.0, 6.4, 8.0)

    guide = guide_outer - pinion_cav - ch_front - ch_rear - neck_f - neck_r
    deck = (deck + guide).solid()
    deck.label = "cdpr_deck"
    return deck


def build_pinion() -> bd.Solid:
    """Printed M2.0 12T spur pinion (Ø22 pitch) mounting directly to STS3215 Ø20 mm round horn."""
    z0 = P["pinion_z"]
    r_root = P["pinion_r"] - 1.8
    r_tip = P["pinion_r"] + 1.6
    n_teeth = 12
    pts = []
    for i in range(n_teeth):
        a0 = (2 * math.pi * i) / n_teeth
        da = (2 * math.pi) / (n_teeth * 4)
        pts.append((r_root * math.cos(a0), r_root * math.sin(a0)))
        pts.append((r_tip * math.cos(a0 + da), r_tip * math.sin(a0 + da)))
        pts.append((r_tip * math.cos(a0 + 2 * da), r_tip * math.sin(a0 + 2 * da)))
        pts.append((r_root * math.cos(a0 + 3 * da), r_root * math.sin(a0 + 3 * da)))
    gear = extrude_xy(pts, z0 - 4.0, z0 + 4.0)
    # Center M3 spline hub bore + 4x M3 horn bolt holes on Ø14 mm circle
    gear = gear - (bd.Pos(0, 0, z0) * bd.Cylinder(3.6, 12.0))
    for i in range(4):
        ang = math.radians(45 + 90 * i)
        gear = gear - (bd.Pos(7.0 * math.cos(ang), 7.0 * math.sin(ang), z0) * bd.Cylinder(1.65, 12.0))
    gear = (bd.Pos(0, P["servo_y"], 0) * gear).solid()
    gear.label = "drive_pinion"
    return gear


def build_ref_electronics() -> bd.Compound:
    """Reference STS3215 servo & AI-Thinker ESP32-CAM envelopes (NOT 3D printed)."""
    servo = bd.Pos(0, P["servo_y"] + 10.5, 0.5) * bd.Box(24.8, 45.4, 35.5)
    servo.label = "ref_sts3215"
    horn = bd.Pos(0, P["servo_y"], -17.5) * bd.Cylinder(10.0, 2.0)
    horn.label = "ref_sts3215_horn"
    cam = (
        bd.Pos(0, P["cam_y"], P["cam_z"] + 2.5)
        * bd.Rot(P["cam_pitch_deg"], 0, 0)
        * bd.Box(40.5, 27.0, 4.5)
    )
    cam.label = "ref_esp32cam"
    lens = (
        bd.Pos(0, P["cam_y"], P["cam_z"] - 1.5)
        * bd.Rot(P["cam_pitch_deg"], 0, 0)
        * bd.Cylinder(4.0, 4.0)
    )
    lens.label = "ref_esp32cam_lens"
    return bd.Compound(label="ref_electronics", children=[servo, horn, cam, lens])


# =============================================================================
# 2. Compact Multi-Zone Downward Parallel Jaws (Right = Front Rack, Left = Rear Rack)
# =============================================================================
def build_jaw_right() -> bd.Solid:
    """Right downward multi-zone finger + integrated front dovetail slider (inner pad at X = 0)."""
    t = P["jaw_thick"]
    c = P["cradle_depth"]
    cy = P["jaw_cy"]

    # 1. Integrated Dovetail Slider Bar riding in front track (Y = 9.5..18.5, Z = -30.5..-15.5)
    # 0.45 mm running clearance inside deck channel!
    slider_yz = [(9.6, -15.6), (18.4, -15.6), (16.5, -30.4), (11.5, -30.4)]
    slider = extrude_yz(slider_yz, -18.0, t)

    # Neck bridge dropping from front slider (Y = 14) to finger body top (Z = -38.5..-30, strict overlap!)
    neck = bd.Pos(t / 2, 14.0, -32.2) * bd.Box(t, 5.4, 5.0)
    shoulder = bd.Pos(t / 2, cy, -36.2) * bd.Box(t, P["jaw_y_span"], 5.0)

    # 2. Main Downward Finger Body with Concave 4-Point Can Cradle (Z = -74.5..-37.5, Y = -12..+20)
    pts_cradle = [
        (0.0, cy - 16.0),
        (0.0, cy - 10.0),
        (c, cy - 4.0),
        (c, cy + 4.0),
        (0.0, cy + 10.0),
        (0.0, cy + 16.0),
        (t, cy + 16.0),
        (t, cy - 16.0),
    ]
    finger = extrude_xy(pts_cradle, -74.5, -37.5)

    # 3. Zone 1: Distal Pull-Tab Pry Wedge + Positive Retention Hook Notch (Z = -74..-88, Y = cy-6..cy+6)
    # Profile in XZ plane (X >= 0, Z = -88..-74), extruded along Y = [cy-6, cy+6]
    pts_tip_xz = [
        (0.0, -74.0),
        (0.0, -77.5),
        (2.2, -77.5),     # Pull-tab positive hook notch upper wall
        (2.2, -82.5),     # Hook notch pocket floor
        (0.4, -82.5),     # Lower retention catch lip
        (0.4, -85.0),
        (0.0, -88.0),     # 15 deg chisel pry edge
        (1.4, -88.0),
        (8.5, -74.0),
    ]
    tip = extrude_xz(pts_tip_xz, cy - 6.0, cy + 6.0)

    jaw = slider + neck + shoulder + finger + tip

    # 4. Cut Zone 3: Recessed 45 deg Self-Centering 6-DOF Vertical Tool Keyway (Z = -70..-46)
    # Pocket cut outward from X = -1 to X = c + key_depth (8.5 mm), leaving 2.0 mm outer wall + ribs!
    km = P["key_mouth_y"] / 2.0  # 8.0
    kb = P["key_back_y"] / 2.0   # 4.5
    kd = P["key_depth"]          # 3.5
    pts_key_xy = [
        (-1.0, cy - km),
        (c, cy - km),
        (c + kd, cy - kb),
        (c + kd, cy + kb),
        (c, cy + km),
        (-1.0, cy + km),
    ]
    key_cut = extrude_xy(pts_key_xy, P["key_z_bot"], P["key_z_top"])
    jaw = (jaw - key_cut).solid()
    jaw.label = "jaw_right"
    return jaw


def build_jaw_left() -> bd.Solid:
    """Left downward multi-zone finger + integrated rear dovetail slider (inner pad at X = 0)."""
    # Mirror the finger body (Z <= -34) cleanly in YZ, and connect it to the rear dovetail slider (Y = 38..46)!
    t = P["jaw_thick"]
    c = P["cradle_depth"]
    cy = P["jaw_cy"]

    # Rear dovetail slider riding in Y = 37.6..46.4
    slider_yz = [(37.6, -15.6), (46.4, -15.6), (44.5, -30.4), (39.5, -30.4)]
    slider = extrude_yz(slider_yz, -t, 18.0)

    # Neck & longitudinal tie beam linking rear slider (Y = 42) forward to finger top (strict overlap!)
    neck = bd.Pos(-t / 2, 42.0, -32.2) * bd.Box(t, 5.4, 5.0)
    tie_beam = bd.Pos(-t / 2, 16.0, -36.2) * bd.Box(t, 58.0, 5.0)

    # Mirror the right finger body + tip + keyway directly
    pts_cradle = [
        (0.0, cy - 16.0),
        (0.0, cy - 10.0),
        (-c, cy - 4.0),
        (-c, cy + 4.0),
        (0.0, cy + 10.0),
        (0.0, cy + 16.0),
        (-t, cy + 16.0),
        (-t, cy - 16.0),
    ]
    finger = extrude_xy(pts_cradle, -74.5, -37.5)

    pts_tip_xz = [
        (0.0, -74.0),
        (0.0, -77.5),
        (-2.2, -77.5),
        (-2.2, -82.5),
        (-0.4, -82.5),
        (-0.4, -85.0),
        (0.0, -88.0),
        (-1.4, -88.0),
        (-8.5, -74.0),
    ]
    tip = extrude_xz(pts_tip_xz, cy - 6.0, cy + 6.0)

    jaw = slider + neck + tie_beam + finger + tip

    km = P["key_mouth_y"] / 2.0
    kb = P["key_back_y"] / 2.0
    kd = P["key_depth"]
    pts_key_xy = [
        (1.0, cy - km),
        (-c, cy - km),
        (-(c + kd), cy - kb),
        (-(c + kd), cy + kb),
        (-c, cy + km),
        (1.0, cy + km),
    ]
    key_cut = extrude_xy(pts_key_xy, P["key_z_bot"], P["key_z_top"])
    jaw = (jaw - key_cut).solid()
    jaw.label = "jaw_left"
    return jaw


# =============================================================================
# 3. Compact Universal 6-DOF Tool Coupler + Knife / Spoon / Whisk
# =============================================================================
def build_tool_coupler() -> bd.Solid:
    """Compact 1-piece handle adapter locking rigidly into downward CDPR jaws at s = 13.0 mm."""
    s = P["s_tool"]
    c = P["cradle_depth"]
    cy = P["jaw_cy"]
    clr = 0.35
    x_n = s - clr        # 12.65
    x_w = s + c - clr    # 17.65

    # Convex hexagonal barrel core matching concave cradle (Z = -72..-44, Y = cy-14..cy+14)
    pts_core = [
        (x_n, cy - 14.0),
        (x_n, cy - 10.0),
        (x_w, cy - 4.0),
        (x_w, cy + 4.0),
        (x_n, cy + 10.0),
        (x_n, cy + 14.0),
        (-x_n, cy + 14.0),
        (-x_n, cy + 10.0),
        (-x_w, cy + 4.0),
        (-x_w, cy - 4.0),
        (-x_n, cy - 10.0),
        (-x_n, cy - 14.0),
    ]
    core = extrude_xy(pts_core, -72.0, -44.0)

    # Left & Right 45 deg Vertical Locking Wings (Z = -69.5..-46.5 -> 0.5 mm clearance top/bot!)
    w_x0 = x_w - 1.0
    w_x1 = x_w
    w_x2 = s + c + P["key_depth"] - 0.35  # 21.15 vs pocket 21.50 (0.35 mm bottoming clearance)
    ym = P["key_mouth_y"] / 2.0 - 0.55    # 7.45
    yb = P["key_back_y"] / 2.0 - 0.55     # 3.95

    r_wing = extrude_xy(
        [(w_x0, cy - ym), (w_x1, cy - ym), (w_x2, cy - yb), (w_x2, cy + yb), (w_x1, cy + ym), (w_x0, cy + ym)],
        P["key_z_bot"] + 0.5, P["key_z_top"] - 0.5,
    )
    l_wing = bd.mirror(r_wing, bd.Plane.YZ).solid()

    # Compact lower tool shank boss (Z = -84..-72) with M3 cross-bolt hole
    boss = bd.Pos(0, cy, -78.0) * bd.Box(14.0, 14.0, 12.0)
    bolt = bd.Pos(0, cy, -79.0) * bd.Rot(0, 90, 0) * bd.Cylinder(1.65, 18.0)
    sol = ((core + r_wing + l_wing + boss) - bolt).solid()
    sol.label = "tool_coupler"
    return sol


def build_tool_knife() -> bd.Compound:
    coupler = build_tool_coupler()
    cy = P["jaw_cy"]
    # Compact utility/paring blade extending downward & forward-left (Y = cy-6..cy-100, Z = -82..-118)
    pts_blade = [
        (cy + 6.0, -82.0),
        (cy - 86.0, -96.0),
        (cy - 98.0, -108.0),
        (cy - 82.0, -116.0),
        (cy - 10.0, -116.0),
        (cy + 6.0, -96.0),
    ]
    blade = extrude_yz(pts_blade, -0.9, 0.9)
    blade.label = "knife_blade"
    return bd.Compound(label="tool_knife", children=[coupler, blade])


def build_tool_spoon() -> bd.Compound:
    coupler = build_tool_coupler()
    cy = P["jaw_cy"]
    shank = bd.Pos(0, cy, -104.0) * bd.Box(7.0, 4.5, 44.0)
    outer = bd.Pos(0, cy - 12.0, -126.0) * bd.scale(bd.Sphere(1.0), (15.0, 22.0, 9.0))
    inner = bd.Pos(0, cy - 12.0, -123.5) * bd.scale(bd.Sphere(1.0), (13.0, 19.5, 8.5))
    top_cut = bd.Pos(0, cy - 12.0, -116.0) * bd.Box(42.0, 54.0, 16.0)
    bowl = (outer - inner) - top_cut
    return bd.Compound(label="tool_spoon", children=[coupler, shank, bowl])


def build_tool_whisk() -> bd.Compound:
    coupler = build_tool_coupler()
    cy = P["jaw_cy"]
    ferrule = bd.Pos(0, cy, -91.0) * bd.Cylinder(6.5, 16.0)
    wires = [ferrule]
    for i in range(4):
        ang = i * 45.0
        with bd.BuildLine() as ln:
            bd.Spline(
                (3.0, 0, -96),
                (14, 0, -118),
                (20, 0, -142),
                (13, 0, -162),
                (0, 0, -168),
                (-13, 0, -162),
                (-20, 0, -142),
                (-14, 0, -118),
                (-3.0, 0, -96),
            )
        p0 = bd.Plane(origin=(3.0, 0, -96), x_dir=(1, 0, 0), z_dir=(0, 0, -1))
        w = bd.sweep(p0 * bd.Circle(0.9), ln.wire())
        w = bd.Pos(0, cy, 0) * bd.Rot(0, 0, ang) * w
        wires.append(w)
    return bd.Compound(label="tool_whisk", children=[coupler, bd.Compound(label="whisk_head", children=wires)])


# =============================================================================
# 4. Compact Open-Side Desk Can-Opening Dock (96 x 118 x 52 mm) + Tall Tin Riser
# =============================================================================
def build_tuna_can() -> bd.Compound:
    """Finnish 185 g Tuna Can (Ø83 body, Ø85.5 chime, H=40 mm), sitting on Z = 0."""
    body = bd.Pos(0, 0, P["tuna_h"] / 2) * bd.Cylinder(P["tuna_od"] / 2, P["tuna_h"])
    chime = bd.Pos(0, 0, P["tuna_h"] - 1.25) * bd.Cylinder(P["tuna_chime_od"] / 2, 2.5)
    recess = bd.Pos(0, 0, P["tuna_h"] - 0.5) * bd.Cylinder(P["tuna_od"] / 2 - 2.5, 2.0)
    shell = (body + chime) - recess
    shell.label = "tuna_can_body"

    ring_o = bd.Pos(0, -18.0, P["tuna_h"] - 0.4) * bd.Cylinder(8.5, 1.8)
    ring_i = bd.Pos(0, -18.0, P["tuna_h"] - 0.4) * bd.Cylinder(5.2, 3.0)
    rivet = bd.Pos(0, -27.5, P["tuna_h"] - 0.5) * bd.Cylinder(2.8, 2.2)
    bridge = bd.Pos(0, -22.8, P["tuna_h"] - 0.4) * bd.Box(6.5, 9.5, 1.8)
    tab = (ring_o - ring_i) + rivet + bridge
    tab.label = "tuna_pull_tab"
    return bd.Compound(label="tuna_can", children=[shell, tab])


def build_desk_can_dock() -> bd.Solid:
    """Compact Open-Side Desk Dock (X in [-48,+48], Y in [-58,+60], Z in [0, 52]).

    Key CDPR invariant:
      - Can center sits at (0, 0), resting on floor Z = 5.0 (can top at Z = 45.0).
      - Rear over-rim hold-down tower sits strictly inside X in [-23, +23], Y in [+43, +58].
      - Front compliant over-rim snap-latch sits strictly inside X in [-13, +13], Y in [-55, -39].
      - Left & Right sides (|X| > 24 mm) are 100% OPEN from floor to sky so downward CDPR
        fingers (X = +-40.7..51.2) drop in and out vertically with 17.7 mm/side clearance!
    """
    ft = P["dock_floor_t"]
    yz = P["dock_yoke_z"]  # 45.8

    # 1. Compact baseplate (96 x 118 x 5 mm) with 4x M4 desk/clamping holes
    base = bd.Pos(0, 1.0, ft / 2) * bd.Box(P["dock_w"], P["dock_l"], ft)
    for sx in (-39.0, 39.0):
        for sy in (-49.0, 51.0):
            base = base - (bd.Pos(sx, sy, ft / 2) * bd.Cylinder(2.2, ft + 2.0))

    # Low 3 mm circular base centering lip (R_in = 42.0 -> 0.5 mm clearance on Ø83 can body)
    seat = (
        bd.Pos(0, 0, ft + 1.5) * bd.Cylinder(45.5, 3.0)
        - bd.Pos(0, 0, ft + 1.5) * bd.Cylinder(42.0, 5.0)
    )
    # Trim seat to rear & front arcs only (keep X > 38 completely flush for jaw tips!)
    seat = seat & (bd.Pos(0, 0, ft + 1.5) * bd.Box(72.0, 96.0, 6.0))

    # 2. Rear Centerline Over-Rim Hold-Down Tower (X in [-23, +23], Y in [+43.2, +58])
    # Supports a 3.5 mm over-rim catch hook overhanging to Y = +39.2 at Z = 45.8..52.0!
    rear_pts = [
        (43.2, ft - 0.5),
        (58.0, ft - 0.5),
        (58.0, yz + 6.2),
        (39.2, yz + 6.2),    # 3.55 mm radial overhang over Ø85.5 chime (R=42.75)!
        (39.2, yz),
        (43.2, yz),
    ]
    rear_tower = extrude_yz(rear_pts, -P["hook_w"] / 2, P["hook_w"] / 2)

    # Vertical dovetail adapter slot on back of rear tower (Y = 53..58) for Tall Tin-Can Riser
    dv_cut = extrude_xy(
        [(-8.0, 58.5), (8.0, 58.5), (11.5, 53.0), (-11.5, 53.0)],
        ft + 2.0, yz + 4.0,
    )
    rear_tower = rear_tower - dv_cut

    # 3. Front Centerline Compliant Over-Rim Snap-Latch (X in [-13, +13], Y in [-55, -39.2])
    # Flexes forward during drop-in/slide-in, then snaps 3.5 mm OVER front top chime!
    # Plus front release tab at Y = -57 so CDPR closed tip can push-release the opened can!
    latch_pts = [
        (-55.0, ft - 0.5),
        (-47.5, ft - 0.5),
        (-47.5, yz - 1.5),
        (-43.2, yz),
        (-39.2, yz),         # Over-rim flat catch underside (3.55 mm overhang!)
        (-39.2, yz + 2.8),
        (-44.8, yz + 6.5),   # 46 deg self-guiding drop-in chamfer!
        (-51.5, yz + 6.5),
        (-51.5, ft + 4.0),
        (-55.0, ft + 4.0),
    ]
    front_latch = extrude_yz(latch_pts, -P["latch_w"] / 2, P["latch_w"] / 2)

    dock = (base + seat + rear_tower + front_latch).solid()
    dock.label = "desk_can_dock"
    return dock


def build_desk_tin_riser() -> bd.Compound:
    """Slide-on Tall Tin-Can (Ø73 x 110 mm) Riser Hook + Drop-In Ø73 Base Centering Ring."""
    ft = P["dock_floor_t"]
    yz_tall = ft + P["tin_h"] + 0.8  # 115.8 mm

    dv = extrude_xy(
        [(-7.5, 62.0), (7.5, 62.0), (7.5, 57.9), (10.9, 53.4), (-10.9, 53.4), (-7.5, 57.9)],
        ft + 3.0, P["dock_yoke_z"] + 3.0,
    )
    # Riser spine rising behind rear tower (Y = 58.4..66.4) and overhanging over Ø75 chime (Y = +34.0)
    riser_pts = [
        (58.4, ft + 3.0),
        (66.4, ft + 3.0),
        (66.4, yz_tall + 6.5),
        (34.0, yz_tall + 6.5),   # 3.5 mm overlap over Ø75 chime (R=37.5)
        (34.0, yz_tall),
        (58.4, yz_tall),
    ]
    riser_arm = extrude_yz(riser_pts, -16.0, 16.0)
    riser = (dv + riser_arm).solid()
    riser.label = "desk_tin_riser"

    # Base concentric Ø73 mm centering ring (drops inside Ø83 bay)
    ring = (
        bd.Pos(0, 0, ft + 2.5) * bd.Cylinder(41.6, 5.0)
        - bd.Pos(0, 0, ft + 2.5) * bd.Cylinder(37.0, 7.0)
    ).solid()
    ring.label = "desk_tin_base_ring"
    return bd.Compound(label="desk_tin_riser_kit", children=[riser, ring])


# =============================================================================
# 5. Printable Flat-on-Z=0 Orientation Helper & Full B-Rep Verification Suite
# =============================================================================
def lay_flat_z0(shape: bd.Shape, rot: tuple[float, float, float] = (0, 0, 0)) -> bd.Shape:
    s = bd.Rot(*rot) * shape
    bb = s.bounding_box()
    return bd.Pos(-(bb.min.X + bb.max.X) / 2, -(bb.min.Y + bb.max.Y) / 2, -bb.min.Z) * s


def intersection_volume(a: bd.Shape, b: bd.Shape) -> float:
    inter = a & b
    if inter is None:
        return 0.0
    sols = inter.solids() if hasattr(inter, "solids") else []
    return float(sum(s.volume for s in sols))


def verify_and_export(proj_dir: Path) -> dict:
    print_dir = proj_dir / "print"
    print_dir.mkdir(parents=True, exist_ok=True)

    deck = build_cdpr_deck()
    pinion = build_pinion()
    elec = build_ref_electronics()
    jr = build_jaw_right()
    jl = build_jaw_left()
    coupler = build_tool_coupler()
    knife = build_tool_knife()
    spoon = build_tool_spoon()
    whisk = build_tool_whisk()
    can = build_tuna_can()
    dock = build_desk_can_dock()
    riser = build_desk_tin_riser()

    checks = {}

    # 1. Closed jaws (s = 0.2)
    jr_cl = bd.Pos(P["s_closed"], 0, 0) * jr
    jl_cl = bd.Pos(-P["s_closed"], 0, 0) * jl
    checks["closed_jaw_vs_jaw_mm3"] = round(intersection_volume(jr_cl, jl_cl), 4)
    checks["closed_jr_vs_deck_mm3"] = round(intersection_volume(jr_cl, deck), 4)
    checks["closed_jl_vs_deck_mm3"] = round(intersection_volume(jl_cl, deck), 4)

    # 2. Open jaws (s = 46.0)
    jr_op = bd.Pos(P["s_open"], 0, 0) * jr
    jl_op = bd.Pos(-P["s_open"], 0, 0) * jl
    checks["open_jr_vs_deck_mm3"] = round(intersection_volume(jr_op, deck), 4)
    checks["open_jl_vs_deck_mm3"] = round(intersection_volume(jl_op, deck), 4)

    # 3. Rigid 6-DOF tool lock (s = 13.0)
    jr_tl = bd.Pos(P["s_tool"], 0, 0) * jr
    jl_tl = bd.Pos(-P["s_tool"], 0, 0) * jl
    checks["tool_lock_jr_vs_coupler_mm3"] = round(intersection_volume(jr_tl, coupler), 4)
    checks["tool_lock_jl_vs_coupler_mm3"] = round(intersection_volume(jl_tl, coupler), 4)

    # 4. Tuna can seated in compact desk dock (Z_desk = 5.0)
    can_seated = bd.Pos(0, 0, P["dock_floor_t"]) * can
    checks["tuna_can_vs_dock_mm3"] = round(intersection_volume(can_seated, dock), 4)

    # 5. CRITICAL CDPR CHECK: Downward CDPR jaws holding tuna can (s = 40.7) seated INSIDE desk dock!
    # In dock coords, can rests at (0, 0, Z=5..45); CDPR jaw center Y=+4 aligns with can Y=0 -> CDPR Y = -4
    # CDPR jaw tips (Z_local=-88) sit at Z_desk = 8.0 (3 mm above dock floor!) -> CDPR Z_offset = +96.0!
    cdpr_at_dock = bd.Pos(0, -P["jaw_cy"], 96.0)
    jr_dock = cdpr_at_dock * bd.Pos(P["s_tuna_can"], 0, 0) * jr
    jl_dock = cdpr_at_dock * bd.Pos(-P["s_tuna_can"], 0, 0) * jl
    deck_dock = cdpr_at_dock * deck
    checks["cdpr_insert_jr_vs_dock_mm3"] = round(intersection_volume(jr_dock, dock), 4)
    checks["cdpr_insert_jl_vs_dock_mm3"] = round(intersection_volume(jl_dock, dock), 4)
    checks["cdpr_insert_deck_vs_dock_mm3"] = round(intersection_volume(deck_dock, dock), 4)
    checks["cdpr_insert_jr_vs_can_mm3"] = round(intersection_volume(jr_dock, can_seated), 4)

    # 6. Tall tin-can riser vs desk dock
    checks["tin_riser_vs_dock_mm3"] = round(intersection_volume(riser, dock), 4)

    print("=== EXACT CDPR B-REP INTERFERENCE CHECKS ===")
    failed = []
    for k, v in checks.items():
        status = "PASS" if v <= 0.01 else "FAIL"
        print(f"  {k:34s}: {v:8.4f} mm^3  [{status}]")
        if v > 0.01:
            failed.append((k, v))

    # Compute exact PETG mass estimate (1.27 g/cm^3, ~45% effective print density)
    petg_vol_cm3 = (deck.volume + pinion.volume + jr.volume + jl.volume) / 1000.0
    est_printed_g = petg_vol_cm3 * 1.27 * 0.45
    est_suspended_g = est_printed_g + 55.0 + 10.0  # + STS3215 (55 g) + ESP32-CAM (10 g)
    dock_g = (dock.volume / 1000.0) * 1.27 * 0.40

    specs = {
        "cdpr_8cable_lugs_mm": [P["lug_x"], P["lug_y"], P["lug_z"]],
        "cdpr_deck_bbox_mm": [round(x, 2) for x in deck.bounding_box().size],
        "desk_dock_bbox_mm": [round(x, 2) for x in dock.bounding_box().size],
        "tool_coupler_bbox_mm": [round(x, 2) for x in coupler.bounding_box().size],
        "max_jaw_opening_mm": round(2 * P["s_open"], 2),
        "dock_side_jaw_clearance_mm": round(P["s_tuna_can"] - P["hook_w"] / 2, 2),
        "est_cdpr_printed_petg_g": round(est_printed_g, 1),
        "est_total_suspended_mass_g": round(est_suspended_g, 1),
        "est_desk_dock_petg_g": round(dock_g, 1),
    }
    print("\n=== COMPACT CDPR MEASURED SPECS ===")
    for k, v in specs.items():
        print(f"  {k:34s}: {v}")

    # Export 100% ready-to-slice flat-on-Z=0 STLs into print/
    printable_stls = {
        "01_cdpr_deck": lay_flat_z0(deck, (180, 0, 0)),       # Flip upside-down so flat deck top sits on Z=0!
        "02_drive_pinion": lay_flat_z0(pinion),
        "03_jaw_right": lay_flat_z0(jr, (0, 90, 0)),          # Lay outer flat side on Z=0 -> zero overhang!
        "04_jaw_left": lay_flat_z0(jl, (0, -90, 0)),          # Lay outer flat side on Z=0 -> zero overhang!
        "05_tool_coupler": lay_flat_z0(coupler),
        "06_desk_can_dock": lay_flat_z0(dock),
        "07_desk_tin_riser": lay_flat_z0(riser.children[0], (0, 90, 0)),
        "08_desk_tin_base_ring": lay_flat_z0(riser.children[1]),
        "09_tool_spoon_printable": lay_flat_z0(spoon, (180, 0, 0)),
    }
    for name, sh in printable_stls.items():
        bd.export_stl(sh, str(print_dir / f"{name}.stl"), tolerance=0.04, angular_tolerance=0.1)
        bd.export_step(sh, str(print_dir / f"{name}.step"))

    # Full assembly STEP (CDPR holding tuna can in desk dock + side tools)
    assy = bd.Compound(
        label="compact_cdpr_kitchen_gripper_system",
        children=[
            dock,
            can_seated,
            cdpr_at_dock * deck,
            cdpr_at_dock * pinion,
            cdpr_at_dock * elec,
            jr_dock,
            jl_dock,
            bd.Pos(115, 0, 125) * knife,
            bd.Pos(170, 0, 130) * spoon,
            bd.Pos(225, 0, 170) * whisk,
        ],
    )
    bd.export_step(assy, str(proj_dir / "assembly.step"))

    report = {"checks": checks, "specs": specs, "failed": failed}
    (proj_dir / "verification_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    if failed:
        raise RuntimeError(f"Interference detected in {len(failed)} checks: {failed}")
    print("\nALL 13 CDPR B-REP CHECKS PASSED (0.0000 mm^3). STLs & STEP written to:", proj_dir)
    return report


if __name__ == "__main__":
    verify_and_export(Path(__file__).parent)
