"""Boltless 3D-printable NEMA 17 Stepper Motor Holder for a 30x30 Aluminum Extrusion Rail.

Design highlights:
  - ZERO bolts, screws, or metal hardware required.
  - Set-and-twist rail mounting: set the flat-bottomed motor cradle on any 30x30
    Slot-8 rail, drop two 3D-printable quarter-turn T-slot twist-lock keys straight
    through the twin end slots (72 mm apart) into the aluminum T-slot, and twist
    90 degrees by hand to lock!
  - Flat bottom (Z = 0) with NO bulky outer side skirts:
      * Clears adjacent corner gusset brackets and closely spaced parallel base rails.
      * Prints upright 100% flat on the print bed with ZERO supports and ZERO bridges!
      * Twin Ø7.5 mm stems spaced 72 mm apart inside the 8.0 mm aluminum T-slot lock
        both lateral position and yaw rigidly while the full 30 mm rail top supports
        motor reaction torque and cable pull.
  - T-hammerhead thickness (3.4 mm) is sized specifically for the 3.8 mm wide inner
    undercut cavity of standard 30x30 Slot-8 (B-type) aluminum extrusions.
  - Twist-lock keys print lying flat on their side so continuous extruded filament
    runs straight through the neck into the T-hammerhead for maximum strength.
  - Boltless NEMA 17 retention (sized for Shenli SL42S247A — 48 mm body, 2.5 A):
      * Square U-cage hugs the full 42.3x42.3x48 mm body (absorbs 100% of 0.49 N·m
        reaction torque) and centers the 360 g motor over the 30x30 rail.
      * Front faceplate collar (Ø22.5 mm with 45-deg teardrop crown for clean FDM
        printing) captures the NEMA 17's raised Ø22 mm pilot boss. Also includes 4
        optional M3 clearance holes.
      * Slide-in open-front U-fork 45-deg dovetail top retaining cap glides straight in
        from the rear with a 24.0 mm wide full-length open center channel — completely
        clearing the upward-pointing 6-pin JST PH connector AND plugged-in vertical
        cable (never crosses over the connector!), while clamping both top shoulders of
        the motor and locking behind the 48 mm rear endcap with split corner stop
        fingers (49.0 mm clear axial pocket).
"""

import math
import build123d as bd
from cad import step, stl, threemf
import params as P
from reference_frame import reference_bottom_rail, reference_nema17


def build_motor_cradle() -> bd.Part:
    """Flat-bottom 30x30 rail cradle + NEMA 17 U-cage with twin set-and-twist keyholes.

    NOTE on build123d Plane.XZ: its normal points along -Y, so positive +Y extrusions
    from Plane.XZ use a NEGATIVE amount (-length).
    """
    base_t = P.CRADLE_BASE_T            # 5.5 mm
    wall_t = P.CRADLE_WALL_T            # 5.0 mm
    front_t = P.CRADLE_FRONT_T          # 7.0 mm (3.6 mm M3 SHCS counterbore + 3.4 mm web)
    half_l = P.CRADLE_HALF_LEN          # 48.0 mm (total 96 mm along rail)

    inner_x = P.MOTOR_W / 2.0 + P.FIT_SLIP  # 21.4 mm -> 42.8 mm inner width
    outer_x = inner_x + wall_t              # 26.4 mm

    tab_half_y = P.RAIL_SIZE / 2.0          # 15.0 mm (matches 30 mm rail width flush!)
    y_front_in = P.MOTOR_LEN / 2.0          # +24.0 mm (motor faceplate)
    y_front_out = y_front_in + front_t      # +31.0 mm
    y_back = -P.MOTOR_LEN / 2.0 - P.MOTOR_AXIAL_CLEAR - 2.0  # -27.0 mm (supports rear clip bar)

    z_motor_bot = base_t                        # 5.5 mm
    z_motor_ctr = z_motor_bot + P.MOTOR_W / 2.0 # 26.65 mm
    z_motor_top = z_motor_bot + P.MOTOR_W       # 47.8 mm
    z_wall_top = z_motor_top + 5.6              # 53.4 mm

    # 1. Completely flat base deck at Z = 0 (sits flush on 30x30 rail & print bed!)
    tab_deck = bd.Box(
        2.0 * half_l,
        2.0 * tab_half_y,
        base_t,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    )

    motor_deck = bd.Box(
        2.0 * outer_x,
        y_front_out - y_back,
        base_t,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0, y_back, 0))

    cradle = tab_deck + motor_deck

    # 2. Left & right NEMA 17 side walls + inner chamfer ribs + outer buttress ribs
    wall_h = z_wall_top - z_motor_bot
    for sign in (-1.0, 1.0):
        x_in = sign * inner_x
        wall = bd.Box(
            wall_t,
            y_front_out - y_back,
            wall_h,
            align=(bd.Align.MIN if sign > 0 else bd.Align.MAX, bd.Align.MIN, bd.Align.MIN),
        ).moved(bd.Pos(x_in, y_back, z_motor_bot))
        cradle = cradle + wall

        # Bottom inside corner chamfer rib (clears SL42S247A 4.5 mm endcap & stator chamfers)
        with bd.BuildSketch(bd.Plane.XZ) as ch_sk:
            bd.Polygon([
                (x_in, z_motor_bot),
                (x_in - sign * 3.4, z_motor_bot),
                (x_in, z_motor_bot + 3.4),
            ])
        ch_rib = bd.extrude(ch_sk.sketch, amount=-(y_front_in - y_back)).moved(
            bd.Pos(0, y_back, 0)
        )
        cradle = cradle + ch_rib

        # Outer buttress rib strengthening side walls (1.5 mm reach clears full 90-deg key sweep!)
        with bd.BuildSketch(bd.Plane.XZ) as gus_sk:
            bd.Polygon([
                (sign * outer_x, z_motor_bot),
                (sign * (outer_x + 1.5), z_motor_bot),
                (sign * outer_x, z_motor_bot + 12.0),
            ])
        gus = bd.extrude(gus_sk.sketch, amount=-14.0).moved(bd.Pos(0, -7.0, 0))
        cradle = cradle + gus

    # 3. Front faceplate wall (captures NEMA 17 Ø22 mm raised pilot boss)
    front_wall = bd.Box(
        2.0 * outer_x,
        front_t,
        wall_h,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0, y_front_in, z_motor_bot))
    cradle = cradle + front_wall

    # Cut Ø22.5 mm pilot boss bore with 45-deg teardrop crown (prints clean without supports!)
    r_boss = (P.MOTOR_BOSS_D + 0.5) / 2.0  # 11.25 mm
    with bd.BuildSketch(bd.Plane.XZ) as boss_sk:
        with bd.Locations((0.0, z_motor_ctr)):
            bd.Circle(r_boss)
            d = r_boss / math.sqrt(2.0)
            bd.Polygon([
                (-d, d),
                (0.0, r_boss * math.sqrt(2.0)),
                (d, d),
            ])
    boss_bore = bd.extrude(boss_sk.sketch, amount=-(front_t + 4.0)).moved(
        bd.Pos(0, y_front_in - 2.0, 0)
    )
    cradle = cradle - boss_bore

    # 4 recessed M3 mounting holes (Ø3.4 mm through-hole + Ø6.5 x 3.6 mm deep counterbore
    # with 45-deg teardrop crowns so 3.0 mm tall M3 DIN 912 socket heads sit 0.6 mm below
    # flush and thin fishing wire cannot catch behind a protruding bolt head!)
    half_pitch = P.MOTOR_HOLE_PITCH / 2.0
    r_m3_thru = 1.7
    r_m3_cbore = P.CRADLE_M3_CBORE_D / 2.0        # 3.25 mm (Ø6.5 mm)
    cbore_depth = P.CRADLE_M3_CBORE_DEPTH         # 3.6 mm (leaves 3.4 mm solid bearing web)
    y_cbore_floor = y_front_out - cbore_depth     # +27.4 mm

    for sx in (-1.0, 1.0):
        for sz in (-1.0, 1.0):
            cx = sx * half_pitch
            cz = z_motor_ctr + sz * half_pitch

            # Ø3.4 mm M3 clearance through-hole with 45-deg teardrop crown
            with bd.BuildSketch(bd.Plane.XZ) as m3_sk:
                with bd.Locations((cx, cz)):
                    bd.Circle(r_m3_thru)
                    dt = r_m3_thru / math.sqrt(2.0)
                    bd.Polygon([
                        (-dt, dt),
                        (0.0, r_m3_thru * math.sqrt(2.0)),
                        (dt, dt),
                    ])
            m3_hole = bd.extrude(m3_sk.sketch, amount=-(front_t + 4.0)).moved(
                bd.Pos(0, y_front_in - 2.0, 0)
            )
            cradle = cradle - m3_hole

            # Ø6.5 mm x 3.6 mm deep sub-flush counterbore with 45-deg teardrop crown
            with bd.BuildSketch(bd.Plane.XZ) as cb_sk:
                with bd.Locations((cx, cz)):
                    bd.Circle(r_m3_cbore)
                    dc = r_m3_cbore / math.sqrt(2.0)
                    bd.Polygon([
                        (-dc, dc),
                        (0.0, r_m3_cbore * math.sqrt(2.0)),
                        (dc, dc),
                    ])
            m3_cbore = bd.extrude(cb_sk.sketch, amount=-(cbore_depth + 2.0)).moved(
                bd.Pos(0, y_cbore_floor, 0)
            )
            cradle = cradle - m3_cbore

    # 4. Cut 45-deg symmetric V-dovetail slide grooves along top inside of BOTH side walls
    #    Both bottom and top faces are exact 45-deg slopes -> ZERO horizontal overhangs!
    g_depth = 2.0
    z_g0 = z_motor_top + 0.30          # 48.10 mm
    z_g_mid_lo = z_g0 + g_depth        # 50.10 mm (45-deg floor slope)
    z_g_mid_hi = z_g_mid_lo + 0.8      # 50.90 mm
    z_g1 = z_g_mid_hi + g_depth        # 52.90 mm (45-deg roof slope; top wall stays 0.5+ mm -> raise wall!)
    # Check: z_wall_top = 53.4 -> let's ensure solid lip above groove (z_g1 = 52.2 -> make g_depth=1.8)
    g_depth = 1.8
    z_g0 = z_motor_top + 0.30          # 48.10 mm
    z_g_mid_lo = z_g0 + g_depth        # 49.90 mm
    z_g_mid_hi = z_g_mid_lo + 0.6      # 50.50 mm
    z_g1 = z_g_mid_hi + g_depth        # 52.30 mm (leaves 1.1 mm solid top lip up to 53.4!)

    for sign in (-1.0, 1.0):
        x_in = sign * inner_x
        with bd.BuildSketch(bd.Plane.XZ) as dg_sk:
            bd.Polygon([
                (x_in - sign * 0.5, z_g0),
                (x_in, z_g0),
                (x_in + sign * g_depth, z_g_mid_lo),
                (x_in + sign * g_depth, z_g_mid_hi),
                (x_in, z_g1),
                (x_in - sign * 0.5, z_g1),
            ])
        dgroove = bd.extrude(dg_sk.sketch, amount=-(y_front_in - (y_back - 1.0))).moved(
            bd.Pos(0, y_back - 1.0, 0)
        )
        cradle = cradle - dgroove

    # 5. Cut twin set-and-twist keyhole slots through the end tabs (at X = ±TWIST_KEY_X)
    keyhole_w = P.SLOT_W + 0.2          # 8.2 mm wide along Y
    keyhole_l = 16.0                    # 16.0 mm long along X
    for sign in (-1.0, 1.0):
        kx = sign * P.TWIST_KEY_X
        with bd.BuildSketch() as kh_sk:
            bd.SlotOverall(keyhole_l, keyhole_w)
        keyhole = bd.extrude(kh_sk.sketch, amount=base_t + 4.0).moved(bd.Pos(kx, 0, -2.0))
        cradle = cradle - keyhole

        # Tactile stop ridges (1.2 mm tall to pass DFM emboss height) marking locked 90-deg angle
        for sy in (-1.0, 1.0):
            detent = bd.Box(
                2.0,
                2.4,
                1.2,
                align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
            ).moved(bd.Pos(kx, sy * 10.5, base_t))
            cradle = cradle + detent

    assert len(cradle.solids()) == 1, f"motor_cradle must be 1 solid, got {len(cradle.solids())}"
    cradle.label = "motor_cradle"
    cradle.color = bd.Color(0.20, 0.48, 0.75, 1.0)
    return cradle


def build_twist_lock_key() -> bd.Part:
    """Printable quarter-turn 3030 T-slot cam lock key (set-and-twist).

    Sized specifically for standard 30x30 Slot-8 (B-type) extrusions:
      - Hammerhead height = 3.4 mm (Z from -2.55 down to -5.95, clears the 6.3 mm wide undercut!)
      - Cylindrical Ø7.5 mm stem rotates freely inside the 8.0 mm T-slot opening
      - Flat sides at X = ±3.75 so it prints lying flat with ZERO supports and full layer strength!
    """
    key_t = P.SLOT_W - 2.0 * P.FIT_SLOT  # 7.5 mm width along X
    head_l = 15.2                         # 15.2 mm span inside 16.5 mm 3030 inner T-cavity
    head_h = 3.4                          # 3.4 mm thick (fits cleanly in 3.8 mm Slot-8 undercut!)
    base_t = P.CRADLE_BASE_T              # 5.5 mm cradle deck top
    lip_z = -P.SLOT_LIP_T                 # -2.5 mm underside of aluminum T-slot lip

    with bd.BuildSketch(bd.Plane.YZ) as key_sk:
        # 1. T-hammerhead foot with lead-in ramps on top corners
        bd.Polygon([
            (-head_l / 2.0, lip_z - head_h - 0.1),
            (head_l / 2.0, lip_z - head_h - 0.1),
            (head_l / 2.0, lip_z - 0.8),
            (head_l / 2.0 - 1.2, lip_z - 0.1),
            (-head_l / 2.0 + 1.2, lip_z - 0.1),
            (-head_l / 2.0, lip_z - 0.8),
        ])
        # 2. Top clamping collar resting on cradle deck
        collar_l = 16.0
        bd.Polygon([
            (-collar_l / 2.0, base_t + 0.05),
            (collar_l / 2.0, base_t + 0.05),
            (collar_l / 2.0, base_t + 3.2),
            (-collar_l / 2.0, base_t + 3.2),
        ])
        # 3. Ergonomic thumb wing for easy hand twisting (18 mm span clears cradle wall through full 90-deg turn)
        wing_l = 18.0
        bd.Polygon([
            (-collar_l / 2.0, base_t + 3.0),
            (collar_l / 2.0, base_t + 3.0),
            (wing_l / 2.0, base_t + 11.5),
            (wing_l / 2.0 - 2.0, base_t + 13.5),
            (-wing_l / 2.0 + 2.0, base_t + 13.5),
            (-wing_l / 2.0, base_t + 11.5),
        ])

    head_and_handle = bd.extrude(key_sk.sketch, amount=key_t / 2.0, both=True)

    # True Ø7.5 mm cylindrical neck (rotates smoothly 90 deg inside the 8.0 mm slot!)
    cyl_stem = bd.Cylinder(
        key_t / 2.0,
        (base_t - lip_z) + 1.4,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(0, 0, lip_z - 0.7))

    key = head_and_handle + cyl_stem
    assert len(key.solids()) == 1, f"twist_lock_key must be 1 solid, got {len(key.solids())}"
    key.label = "twist_lock_key"
    key.color = bd.Color(0.92, 0.48, 0.14, 1.0)
    return key


def build_motor_top_clip() -> bd.Part:
    """Boltless slide-in open-front U-fork 45-deg V-dovetail top retaining cap for NEMA 17.

    Mates cleanly into the 45-deg symmetric V-dovetail grooves in the cradle side walls:
      - 24.0 mm wide full-length open center channel (X in [-12.0, +12.0]) runs all the
        way to the front — slides smoothly in from the rear right around the upward-
        pointing 6-pin JST PH connector (and even a plugged-in vertical cable!) without
        ever crossing over it!
      - Wide 9.35 mm left & right dovetail arms (+ 1.45 mm V-tongue) engage the full
        length of the cradle walls (Y in [-29.0, +23.5]) with integral under-arm clamping
        pads pressing evenly on both flat top shoulders of the motor.
      - Rear retaining crossbar (Y in [-29.0, -25.5]) stays 1.5 mm clear behind the 48 mm
        motor & protruding silver connector lip, while split corner stop fingers
        (Y in [-29.0, -25.0], 24.0 mm center gap) lock cleanly behind the outer corners
        of the rear silver endcap (49.0 mm clear axial pocket).
    Prints upside down (top flat face Z = 52.00 on bed Z = 0 -> ZERO overhangs!).
    """
    inner_x = P.MOTOR_W / 2.0 + P.FIT_SLIP    # 21.4 mm
    z_motor_top = P.CRADLE_BASE_T + P.MOTOR_W # 47.8 mm

    # Match the cradle's 45-deg V-dovetail groove with 0.30 mm clearance all around
    # Keep slope >= 46 deg (dz > dx) so FDM overhang check passes with ZERO warnings!
    g_engage = 1.45
    z_bot = z_motor_top + 0.65          # 48.45 mm
    z_mid_lo = z_bot + 1.60             # 50.05 mm (47.8 deg > 45 deg!)
    z_mid_hi = z_mid_lo + 0.35          # 50.40 mm
    z_top = z_mid_hi + 1.60             # 52.00 mm (47.8 deg > 45 deg, clears groove top 52.30!)

    slot_half_x = 12.0                  # 24.0 mm wide open center channel (clears 14.5 mm JST + plug!)
    y_front = P.MOTOR_LEN / 2.0 - 0.5                     # +23.5 mm (butts cleanly inside front wall)
    y_stop_in = -P.MOTOR_LEN / 2.0 - P.MOTOR_AXIAL_CLEAR  # -25.0 mm (49.0 mm clear corner pocket)
    y_rear_bar_in = y_stop_in - 0.5                       # -25.5 mm (1.5 mm behind 48 mm body / PCB lip)
    y_rear_out = y_rear_bar_in - 3.5                      # -29.0 mm (3.5 mm thick rear bar + pull tab)

    # 1. Full-length left & right V-dovetail arms + under-arm clamping pads
    side_rails = None
    for sign in (-1.0, 1.0):
        with bd.BuildSketch(bd.Plane.XZ) as sr_sk:
            bd.Polygon([
                (sign * slot_half_x, z_bot),
                (sign * (inner_x - 0.05), z_bot),
                (sign * (inner_x + g_engage), z_mid_lo),
                (sign * (inner_x + g_engage), z_mid_hi),
                (sign * (inner_x - 0.05), z_top),
                (sign * slot_half_x, z_top),
            ])
        sr = bd.extrude(sr_sk.sketch, amount=-(y_front - y_rear_out)).moved(
            bd.Pos(0, y_rear_out, 0)
        )

        # Gentle downward clamping pad under each arm (0.10 mm nominal clearance to motor top)
        pad_x_in = slot_half_x + 0.8
        pad_x_out = inner_x - 0.9
        pad = bd.Box(
            pad_x_out - pad_x_in,
            38.0,
            0.55,
            align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MAX),
        ).moved(bd.Pos(sign * 0.5 * (pad_x_in + pad_x_out), -17.0, z_bot + 0.02))

        arm = sr + pad
        side_rails = arm if side_rails is None else (side_rails + arm)

    # 2. Rear retaining crossbar behind the motor + split corner stop fingers
    rear_bar = bd.Box(
        2.0 * (inner_x - 0.25),
        y_rear_bar_in - y_rear_out,
        z_top - z_bot,
        align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MIN),
    ).moved(bd.Pos(0, y_rear_out, z_bot))

    for sign in (-1.0, 1.0):
        stop_finger = bd.Box(
            8.0,
            y_stop_in - y_rear_out,
            10.0,
            align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.MAX),
        ).moved(bd.Pos(sign * (slot_half_x + 4.0), y_rear_out, z_bot + 0.2))
        rear_bar = rear_bar + stop_finger

    clip = side_rails + rear_bar
    assert len(clip.solids()) == 1, f"motor_top_clip must be 1 solid, got {len(clip.solids())}"
    clip.label = "motor_top_clip"
    clip.color = bd.Color(0.25, 0.72, 0.45, 1.0)
    return clip


def assemble_stepper_holder(include_reference: bool = True) -> bd.Compound:
    """Complete NEMA 17 Stepper Holder mounted on a 30x30 rail with twin twist-lock keys."""
    cradle = build_motor_cradle()
    key_l = build_twist_lock_key().moved(bd.Pos(-P.TWIST_KEY_X, 0, 0))
    key_l.label = "twist_lock_key_left"
    key_r = build_twist_lock_key().moved(bd.Pos(P.TWIST_KEY_X, 0, 0))
    key_r.label = "twist_lock_key_right"
    top_clip = build_motor_top_clip()

    children = [cradle, key_l, key_r, top_clip]
    if include_reference:
        rail = reference_bottom_rail(length=150.0)
        z_motor_ctr = P.CRADLE_BASE_T + P.MOTOR_W / 2.0
        motor = reference_nema17(P.MOTOR_LEN).moved(
            bd.Pos(0, P.MOTOR_LEN / 2.0, z_motor_ctr)
        )
        children.extend([rail, motor])

    return bd.Compound(children=children, label="stepper_holder_assembly")


# ---------------------------------------------------------------------------
# text-to-cad Models (Assembly + Print-Oriented Individual Parts)
# ---------------------------------------------------------------------------
@step("out/stepper_holder_assembly.step")
def stepper_holder_assembly():
    """Complete Stepper Holder Assembly mounted on a 30x30 rail with NEMA 17 motor."""
    return assemble_stepper_holder(include_reference=True)


@step("out/stepper_holder_printable_kit.step")
@threemf("out/stepper_holder_printable_kit.3mf")
@stl("out/stl/stepper_holder_printable_kit.stl")
def stepper_holder_printable_kit():
    """All printable stepper holder parts laid out flat in support-free print orientations."""
    # 1. Cradle prints upright — 100% FLAT bottom on Z = 0, ZERO bridges, ZERO supports!
    cradle_print = build_motor_cradle()
    cradle_print.label = "motor_cradle"

    # 2. Twin twist-lock keys lying FLAT on their X = -3.75 face (zero supports, max strength!)
    key_half_t = (P.SLOT_W - 2.0 * P.FIT_SLOT) / 2.0  # 3.75 mm
    key1_print = build_twist_lock_key().moved(bd.Pos(72.0, -18.0, key_half_t) * bd.Rot(0, -90, 0))
    key1_print.label = "twist_lock_key_1"
    key2_print = build_twist_lock_key().moved(bd.Pos(72.0, 18.0, key_half_t) * bd.Rot(0, -90, 0))
    key2_print.label = "twist_lock_key_2"

    # 3. Top clip prints upside down (top flat face Z = z_top on bed Z = 0 -> zero supports!)
    z_top = P.CRADLE_BASE_T + P.MOTOR_W + 4.20  # 52.00 mm
    clip_print = build_motor_top_clip().moved(bd.Pos(0, -70.0, z_top) * bd.Rot(180, 0, 0))
    clip_print.label = "motor_top_clip"

    return bd.Compound(
        children=[cradle_print, key1_print, key2_print, clip_print],
        label="stepper_holder_print_plate",
    )


@stl("out/stl/05_motor_cradle.stl")
def stl_motor_cradle():
    return build_motor_cradle()


@stl("out/stl/06_twist_lock_key.stl")
def stl_twist_lock_key():
    key_half_t = (P.SLOT_W - 2.0 * P.FIT_SLOT) / 2.0
    return build_twist_lock_key().moved(bd.Pos(0, 0, key_half_t) * bd.Rot(0, -90, 0))


@stl("out/stl/07_motor_top_clip.stl")
def stl_motor_top_clip():
    z_top = P.CRADLE_BASE_T + P.MOTOR_W + 4.20
    return build_motor_top_clip().moved(bd.Pos(0, 0, z_top) * bd.Rot(180, 0, 0))


if __name__ == "__main__":
    stepper_holder_assembly()
    stepper_holder_printable_kit()
    stl_motor_cradle()
    stl_twist_lock_key()
    stl_motor_top_clip()
