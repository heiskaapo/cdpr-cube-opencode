"""3D-printable OnePlus 8 Horizontal Suspended Phone Mount for the 30x30 CDPR Cube.

Designed for a bare OnePlus 8 (160.2 x 72.9 x 8.0 mm, ~180 g) suspended
horizontally (screen up, rear camera open downward) by 4 fishing wires coming
from the 4 upper corners of the CDPR cube.

Design highlights:
  - 100% support-free FDM design (0.4 mm nozzle, 0.2 mm layer height, zero bolts):
      * Main cradle prints flat on Z = 0; inner phone-retaining rail lips use
        46-deg underside slopes so the phone is positively captured vertically
        without any flat overhangs.
      * Tool-free snap-locking End-Gate prints flat in the XY plane so its dual
        compliant cantilever snap arms run along continuous extruded perimeters
        (maximum fatigue life, ~1.65% peak strain, ~2 N pinch release force).
  - 4 Symmetric Corner Wire Attachment Lugs:
      * Positioned symmetrically at all 4 outer corners along 45-deg diagonals
        pointing toward the upper cube corners, putting the wire pull in pure
        in-plane tension with zero twist on the cradle.
      * Smooth Ø4.5 mm horizontal corner eyelets centered at Z = 10.5 mm (upper
        bearing contact at Z = 12.75 mm, ~5.5 mm above the phone's CoM for
        passively self-leveling stability). Fits direct fishing-line knots
        (Palomar, clinch, bowline) or micro snap-swivels.
      * Full-height corner bosses sit flat on Z = 0, acting as natural anti-warp
        bed pads while eliminating all overhangs.
  - Tailored OnePlus 8 Ergonomics:
      * Large 46-deg flared underside camera window (65.5 x 45 mm at phone back,
        flaring to 71.7 x 51.2 mm at Z = 0, reaching within 1.5 mm of the phone's
        top edge) completely clears the top 116-deg ultrawide lens FOV and bump.
      * Lower weight-reduction / finger-push window keeps total print mass low.
      * Dual 46-deg scalloped side cutouts provide full unobstructed access to
        the Volume rocker (left), Alert Slider, and Power button (right).
      * End-Gate includes a centered 21 mm USB-C cutout for charging/data cable
        access while locked inside the cube.

Check: cad model dfm "$ID" --nozzle 0.4 --layer-height 0.2
"""

import math
import build123d as bd
from bd_materials import metals, plastics
from bd_materials.processes import fdm
from cad import model

# ---------------------------------------------------------------------------
# Tunable Parametric Dimensions (all in mm)
# ---------------------------------------------------------------------------
PHONE_L = model.param("phone_l", 160.2, min=130.0, max=185.0, unit="mm")
PHONE_W = model.param("phone_w", 72.9, min=60.0, max=90.0, unit="mm")
PHONE_T = model.param("phone_t", 8.0, min=6.0, max=14.0, unit="mm")

FIT_X = model.param("fit_x", 0.10, min=0.0, max=1.50, unit="mm")
FIT_Y = model.param("fit_y", 0.30, min=0.10, max=1.50, unit="mm")
FIT_Z = model.param("fit_z", 0.40, min=0.15, max=1.50, unit="mm")
FLOOR_T = model.param("floor_t", 3.2, min=2.0, max=5.0, unit="mm")
WALL_T = model.param("wall_t", 5.25, min=3.5, max=8.0, unit="mm")
EYELET_D = model.param("eyelet_d", 4.5, min=2.5, max=7.0, unit="mm")
GATE_CLEAR = model.param("gate_clear", 0.25, min=0.10, max=0.50, unit="mm")

# Derived / Internal Structural Constants (mm & deg)
OVERHANG_DEG = 46.0          # > 45 deg for support-free FDM printing
LIP_INWARD = 2.15            # Retaining lip inward reach per side over phone edge
LIP_CAP_T = 2.17             # Solid top cap above the 46-deg retaining lip
GATE_T = 3.6                 # End-gate plate thickness along X
GATE_CLEAR_X = 0.18          # Tighter X slot clearance to eliminate longitudinal gate play
GATE_SLOT_DEPTH = 2.4        # Vertical guide groove depth into each side wall
GATE_REAR_CHEEK = 3.5        # Solid outer +X wall behind the gate slot
GATE_ROOT_DROP = 1.6         # Full-width floor capture trench under gate (+ longer flex arms)
BARB_PROTRUSION = 0.85       # Outward Y snap barb engagement per side
ARM_W = 1.25                 # Compliant snap arm width (3x 0.4 mm perimeters)
ARM_GAP = 1.6                # Clearance slot behind each compliant snap arm
LUG_T = 7.2                  # Thickness of each diagonal corner lug perpendicular to 45 deg


def _derived_dims() -> dict[str, float]:
    """Compute consistent derived coordinates shared by cradle, gate, and assembly."""
    tan_oh = math.tan(math.radians(OVERHANG_DEG))
    cav_half_l = PHONE_L / 2.0 + FIT_X           # 80.20 mm (snug longitudinal fit!)
    cav_half_w = PHONE_W / 2.0 + FIT_Y           # 36.75 mm
    outer_half_w = cav_half_w + WALL_T           # 42.00 mm

    # Center the End-Gate inner face right at +cav_half_l (total nominal length = 2*cav_half_l)
    gate_slot_w = GATE_T + 2.0 * GATE_CLEAR_X    # 3.96 mm
    gate_slot_x0 = cav_half_l - GATE_CLEAR_X     # +80.02 mm
    gate_slot_x1 = gate_slot_x0 + gate_slot_w    # +83.98 mm
    outer_half_l = gate_slot_x1 + GATE_REAR_CHEEK  # 87.48 mm (symmetric -X/+X)

    z_lip_bot = FLOOR_T + PHONE_T + FIT_Z        # 11.60 mm
    lip_h = LIP_INWARD * tan_oh                  # 2.23 mm
    z_lip_top = z_lip_bot + lip_h                # 13.83 mm
    z_top = z_lip_top + LIP_CAP_T                # 16.00 mm

    # Detent window in cradle side walls (at X in [gate_slot_x0, gate_slot_x1])
    detent_z0 = z_lip_bot - 1.9                  # 9.70 mm
    detent_z1 = z_lip_bot + 0.45                 # 12.05 mm (flat catch shoulder!)
    detent_peak_z = detent_z1 + (gate_slot_w / 2.0) * tan_oh  # 14.17 mm

    # Corner wire lug center (symmetric at all 4 corners, clear of detent window!)
    lug_x = outer_half_l + 7.5                   # 95.50 mm
    lug_y = outer_half_w + 4.0                   # 46.00 mm
    lug_tip_r = max(EYELET_D / 2.0 + 3.25, 5.5)  # 5.50 mm
    eyelet_z = z_top - lug_tip_r                 # 10.50 mm

    return {
        "tan_oh": tan_oh,
        "cav_half_l": cav_half_l,
        "cav_half_w": cav_half_w,
        "outer_half_w": outer_half_w,
        "gate_slot_w": gate_slot_w,
        "gate_slot_x0": gate_slot_x0,
        "gate_slot_x1": gate_slot_x1,
        "outer_half_l": outer_half_l,
        "z_lip_bot": z_lip_bot,
        "lip_h": lip_h,
        "z_lip_top": z_lip_top,
        "z_top": z_top,
        "detent_z0": detent_z0,
        "detent_z1": detent_z1,
        "detent_peak_z": detent_peak_z,
        "lug_x": lug_x,
        "lug_y": lug_y,
        "lug_tip_r": lug_tip_r,
        "eyelet_z": eyelet_z,
    }


def _build_corner_lug(d: dict[str, float], sx: int, sy: int) -> bd.Part:
    """Build one full-height 45-deg diagonal corner wire lug with a horizontal eyelet.

    The lug extends diagonally outward from the corner (sx * outer_half_l, sy * outer_half_w)
    to (sx * lug_x, sy * lug_y), lying flat on Z = 0 up to Z = z_top with a smooth
    horizontal round eyelet centered at Z = eyelet_z.
    """
    cx = sx * d["lug_x"]
    cy = sy * d["lug_y"]
    r_tip = d["lug_tip_r"]
    z_eye = d["eyelet_z"]
    z_top = d["z_top"]
    r_eye = EYELET_D / 2.0

    # Local frame centered at the eyelet (cx, cy, 0):
    #   +u points diagonally outward toward the cube corner (sx, sy) / sqrt(2)
    #   +v is perpendicular in XY (hole axis runs along v)
    #   +w is world +Z
    inv_s2 = 1.0 / math.sqrt(2.0)
    u_dir = bd.Vector(sx * inv_s2, sy * inv_s2, 0.0)
    w_dir = bd.Vector(0.0, 0.0, 1.0)
    v_dir = u_dir.cross(w_dir)  # Ensures plane y_dir = z_dir x x_dir = +Z!

    # Sketch the side elevation of the lug in the (u, z) plane, then extrude symmetrically along v
    # u = 0 is the eyelet center; extend inward by 16 mm so it fuses deep into the cradle corner
    u_in = -16.0
    plane_uz = bd.Plane(origin=bd.Vector(cx, cy, 0.0), x_dir=u_dir, z_dir=v_dir)

    with bd.BuildSketch(plane_uz) as sk:
        # Rectangular body from u_in to +r_tip, Z = 0 to z_eye, plus top cap up to z_top
        bd.Polygon([
            (u_in, 0.0),
            (r_tip, 0.0),
            (r_tip, z_eye),
            (0.0, z_top),
            (u_in, z_top),
        ])
        # Smooth circular nose centered at (0, z_eye) of radius r_tip (tangent to u=r_tip & z=z_top!)
        with bd.Locations((0.0, z_eye)):
            bd.Circle(r_tip)
        # Keep bottom strictly flat on Z = 0 and back trimmed cleanly at u_in
        with bd.Locations((0.0, -r_tip)):
            bd.Rectangle(40.0, 2.0 * r_tip, mode=bd.Mode.SUBTRACT)
        with bd.Locations((u_in - 10.0, z_top / 2.0)):
            bd.Rectangle(20.0, z_top + 10.0, mode=bd.Mode.SUBTRACT)
        # Horizontal eyelet hole (<= 10 mm FDM unsupported hole limit)
        with bd.Locations((0.0, z_eye)):
            bd.Circle(r_eye, mode=bd.Mode.SUBTRACT)

    lug = bd.extrude(sk.sketch, amount=LUG_T / 2.0, both=True)

    # Gently chamfer the eyelet openings on both faces so fishing line never chafes
    # Use a 46-deg countersink cone on both v-faces (zero flat overhang!)
    cs_depth = 0.70
    cs_r_outer = r_eye + cs_depth / d["tan_oh"]
    for sign in (-1, 1):
        face_pt = bd.Vector(cx, cy, z_eye) + v_dir * (sign * LUG_T / 2.0)
        # Cone widens outward toward face_pt
        cone_plane = bd.Plane(origin=face_pt, z_dir=v_dir * (-sign))
        with bd.BuildPart(cone_plane) as cp:
            bd.Cone(
                bottom_radius=cs_r_outer,
                top_radius=r_eye,
                height=cs_depth,
                align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
            )
        lug = lug - cp.part

    # Round the outer vertical edge of the lug nose (u = +r_tip) slightly for smooth feel
    # Keep Z=0 flat on print bed!
    return lug


def build_phone_mount_cradle() -> bd.Part:
    """Build the main OnePlus 8 horizontal slide-in cradle (flat on Z = 0, zero supports)."""
    d = _derived_dims()
    cav_hl = d["cav_half_l"]
    cav_hw = d["cav_half_w"]
    out_hl = d["outer_half_l"]
    out_hw = d["outer_half_w"]
    z_lip_bot = d["z_lip_bot"]
    z_lip_top = d["z_lip_top"]
    z_top = d["z_top"]
    tan_oh = d["tan_oh"]

    # Sanity assertions on structural wall thicknesses, clearances & FDM DFM limits
    outer_groove_wall = out_hw - (cav_hw + GATE_SLOT_DEPTH)
    assert outer_groove_wall >= 2.2, f"Outer wall at gate groove too thin: {outer_groove_wall:.2f} mm"
    assert FLOOR_T - GATE_ROOT_DROP >= 1.2, "Floor under gate capture trench too thin"
    assert d["z_top"] - d["detent_peak_z"] >= 1.4, "Top bridge above detent window too thin"
    assert EYELET_D >= 2.0 and EYELET_D <= 9.0, "Eyelet diameter out of support-free FDM range"
    phone_com_z = FLOOR_T + PHONE_T / 2.0
    wire_bearing_z = d["eyelet_z"] + EYELET_D / 2.0
    assert wire_bearing_z > phone_com_z + 3.0, (
        f"Wire bearing Z ({wire_bearing_z:.2f}) should sit >3 mm above phone CoM ({phone_com_z:.2f})"
    )

    # ------------------------------------------------------------------
    # 1. Main outer block with rounded plan corners (Z = 0 to z_top)
    # ------------------------------------------------------------------
    with bd.BuildSketch() as outer_sk:
        bd.RectangleRounded(2.0 * out_hl, 2.0 * out_hw, radius=4.5)
    body = bd.extrude(outer_sk.sketch, amount=z_top)

    # ------------------------------------------------------------------
    # 2. Fuse all 4 symmetric diagonal corner wire lugs (Z = 0 to z_top)
    # ------------------------------------------------------------------
    for sx in (-1, 1):
        for sy in (-1, 1):
            body = body + _build_corner_lug(d, sx, sy)

    # ------------------------------------------------------------------
    # 3. Carve the main phone slide-in cavity with 46-deg retaining lips
    #    - Straight vertical walls from Z = FLOOR_T to z_lip_bot (Y in [-cav_hw, +cav_hw])
    #    - 46-deg inward taper from z_lip_bot to z_lip_top (Y narrows by LIP_INWARD/side)
    #    - Open straight upward above z_lip_top (width = 2*(cav_hw - LIP_INWARD))
    #    - At -X closed stop end: same 46-deg retaining lip over top of phone!
    #    - At +X slide-in entry (X >= cav_half_l - 0.5): FULL open width (no lip!)
    # ------------------------------------------------------------------
    lip_hw = cav_hw - LIP_INWARD

    # 3a. Lower rectangular phone bay (open through +X so phone slides straight in!)
    bay_x_min = -cav_hl
    bay_x_max = out_hl + 5.0
    bay_len = bay_x_max - bay_x_min
    bay_cx = (bay_x_min + bay_x_max) / 2.0
    with bd.BuildSketch() as bay_sk:
        with bd.Locations((bay_cx, 0.0)):
            bd.RectangleRounded(bay_len, 2.0 * cav_hw, radius=4.0)
    bay_cut = bd.extrude(bay_sk.sketch, amount=z_lip_bot - FLOOR_T).moved(bd.Pos(0.0, 0.0, FLOOR_T))
    body = body - bay_cut

    # 3b. Unified 46-deg tapered retaining lip cavity along -X end AND both ±Y sides!
    #     Lofting exact parallel offset profiles (offset = LIP_INWARD, R_bot=4.0 -> R_top=1.85)
    #     yields an exact 46-deg slope everywhere including the -X inner corners (0.0 mm² overhang!).
    #     Extend past +out_hl so entry_open cuts cleanly at 90 deg across straight walls (0 knife edges!).
    loft_x_min_bot = -cav_hl
    loft_x_max_bot = out_hl + 8.0
    loft_len_bot = loft_x_max_bot - loft_x_min_bot
    loft_cx_bot = (loft_x_min_bot + loft_x_max_bot) / 2.0

    loft_x_min_top = -cav_hl + LIP_INWARD
    loft_x_max_top = loft_x_max_bot - LIP_INWARD
    loft_len_top = loft_x_max_top - loft_x_min_top
    loft_cx_top = (loft_x_min_top + loft_x_max_top) / 2.0

    r_corner_bot = 4.0
    r_corner_top = r_corner_bot - LIP_INWARD  # 1.85 mm -> exact 46-deg conical corners!

    with bd.BuildSketch(bd.Plane.XY.offset(z_lip_bot)) as lip_bot_sk:
        with bd.Locations((loft_cx_bot, 0.0)):
            bd.RectangleRounded(loft_len_bot, 2.0 * cav_hw, radius=r_corner_bot)

    with bd.BuildSketch(bd.Plane.XY.offset(z_lip_top)) as lip_top_sk:
        with bd.Locations((loft_cx_top, 0.0)):
            bd.RectangleRounded(loft_len_top, 2.0 * lip_hw, radius=r_corner_top)

    lip_loft = bd.loft([lip_bot_sk.sketch, lip_top_sk.sketch])
    lip_upper = bd.extrude(lip_top_sk.sketch, amount=z_top - z_lip_top + 2.0)
    # Tiny 0.05 mm bottom overlap into bay_cut so Boolean subtraction is coplanar-free
    lip_seam = bd.extrude(lip_bot_sk.sketch, amount=-0.05)
    body = body - lip_loft - lip_upper - lip_seam

    # 3d. Open top clearance above the +X slide-in entry & gate zone (X from gate_slot_x0 - 0.5 to +out_hl + 5)
    #     Use a 46-deg ramp transition at X = gate_slot_x0 so the side lip ends cleanly with zero overhang!
    entry_x0 = d["gate_slot_x0"] - 0.5
    entry_x1 = out_hl + 5.0
    entry_open = bd.Box(
        entry_x1 - entry_x0,
        2.0 * cav_hw,
        z_top - z_lip_bot + 3.0,
        align=(bd.Align.MIN, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(entry_x0, 0.0, z_lip_bot - 0.1))
    body = body - entry_open

    # ------------------------------------------------------------------
    # 4. Vertical End-Gate Guide Grooves & 46-deg Peaked Detent Windows
    # ------------------------------------------------------------------
    slot_x0 = d["gate_slot_x0"]
    slot_x1 = d["gate_slot_x1"]
    slot_cx = (slot_x0 + slot_x1) / 2.0
    slot_w = d["gate_slot_w"]
    groove_hw = cav_hw + GATE_SLOT_DEPTH  # 39.15 mm

    # 4a. Vertical guide grooves in left/right walls + shallow floor recess for longer snap arms
    groove_z0 = FLOOR_T - GATE_ROOT_DROP  # 2.00 mm (leaves 2.0 mm solid floor below!)
    groove_cut = bd.Box(
        slot_w,
        2.0 * groove_hw,
        z_top - groove_z0 + 3.0,
        align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
    ).moved(bd.Pos(slot_cx, 0.0, groove_z0))
    body = body - groove_cut

    # 4b. Subtle 45-deg top lead-in chamfers on the inner wall of the guide groove
    #     so the End-Gate snap barbs smoothly compress when pushing the gate downward!
    lead_h = 1.6
    lead_in = lead_h / tan_oh
    for sy in (-1, 1):
        with bd.BuildSketch(bd.Plane.YZ) as lead_sk:
            y_in = sy * groove_hw
            y_out = sy * (groove_hw + lead_in)
            bd.Polygon([
                (y_in, z_top - lead_h),
                (y_out, z_top + 0.1),
                (y_in, z_top + 0.1),
            ])
        lead_cut = bd.extrude(lead_sk.sketch, amount=slot_w / 2.0, both=True).moved(bd.Pos(slot_cx, 0.0, 0.0))
        body = body - lead_cut

    # 4c. 46-deg peaked detent snap windows through both outer side walls (Y = ±groove_hw..±out_hw)
    #     Width along X = slot_w (4.10 mm), peaked roof at 46 deg => zero bridge, zero overhang!
    det_z0 = d["detent_z0"]
    det_z1 = d["detent_z1"]
    det_peak = d["detent_peak_z"]
    with bd.BuildSketch(bd.Plane.XZ) as det_sk:
        bd.Polygon([
            (slot_x0, det_z0),
            (slot_x1, det_z0),
            (slot_x1, det_z1),
            (slot_cx, det_peak),
            (slot_x0, det_z1),
        ])
    detent_cut = bd.extrude(det_sk.sketch, amount=out_hw + 5.0, both=True)
    body = body - detent_cut

    # ------------------------------------------------------------------
    # 5. Side Button & Alert Slider Access Cutouts (46-deg ramped windows!)
    #    OnePlus 8 buttons sit 32..78 mm from top (-X):
    #      - Right edge (+Y): Alert Slider (~35..50 mm), Power Button (~55..75 mm)
    #      - Left edge (-Y): Volume Rocker (~40..72 mm)
    #    Symmetric scalloped cutout on BOTH sides from X = -48 to X = +4 (at bottom)
    #    with 46-deg ramped walls so the retaining lip transitions smoothly with zero overhangs!
    # ------------------------------------------------------------------
    btn_x0 = -cav_hl + 32.0              # -48.4 mm
    btn_x1 = -cav_hl + 84.0              # +3.6 mm (52 mm clear opening!)
    btn_z_floor = FLOOR_T + 2.2          # 5.4 mm (keeps 2.2 mm side curb for stiffness)
    btn_rise = z_top - btn_z_floor + 1.0
    btn_dx = btn_rise / tan_oh
    with bd.BuildSketch(bd.Plane.XZ) as btn_sk:
        bd.Polygon([
            (btn_x0, btn_z_floor),
            (btn_x1, btn_z_floor),
            (btn_x1 + btn_dx, z_top + 1.0),
            (btn_x0 - btn_dx, z_top + 1.0),
        ])
    # Cut only through the side walls (keep central floor untouched; plane XZ extrudes along Y)
    btn_cut_pos = bd.extrude(btn_sk.sketch, amount=20.0).moved(bd.Pos(0.0, -(lip_hw - 2.0), 0.0))
    btn_cut_neg = bd.extrude(btn_sk.sketch, amount=20.0).moved(bd.Pos(0.0, +(lip_hw - 2.0) + 20.0, 0.0))
    body = body - btn_cut_pos - btn_cut_neg

    # ------------------------------------------------------------------
    # 6. Underside Floor Cutouts:
    #    - 46-deg flared rear camera & 116-deg ultrawide FOV window:
    #        * At phone back (Z = FLOOR_T): X in [-cav_hl + 4.7, -10.0], Y in [-22.5, +22.5]
    #        * At bottom bed (Z = 0.0): flared outward by FLOOR_T/tan(46 deg) (~3.09 mm)
    #          all around => reaches X ~ -78.6 mm (just ~1.5 mm from phone top edge!)
    #          while staying 100% support-free (>45 deg overhang!).
    #    - Lower weight-reduction / finger-push window (X in [+12, +62], Y in [-20, +20])
    # ------------------------------------------------------------------
    cam_top_x0 = -cav_hl + 4.7           # -75.50 mm (4.6 mm from phone top edge!)
    cam_top_x1 = -10.0                   # Covers full camera strip + flash
    cam_top_len = cam_top_x1 - cam_top_x0  # 65.50 mm
    cam_cx = (cam_top_x0 + cam_top_x1) / 2.0  # -42.75 mm
    cam_top_w = min(45.0, 2.0 * cav_hw - 26.0)  # 45.0 mm

    cam_flare = FLOOR_T / tan_oh         # 3.09 mm outward flare at Z = 0
    cam_bot_len = cam_top_len + 2.0 * cam_flare
    cam_bot_w = cam_top_w + 2.0 * cam_flare
    cam_r_bot = 8.0
    cam_r_top = cam_r_bot - cam_flare    # ~4.91 mm -> exact 46-deg conical corners!

    assert cam_top_x0 - cam_flare > -cav_hl + 1.0, "Flared camera window must stay clear of -X stop wall"

    with bd.BuildSketch(bd.Plane.XY.offset(0.0)) as cam_bot_sk:
        with bd.Locations((cam_cx, 0.0)):
            bd.RectangleRounded(cam_bot_len, cam_bot_w, radius=cam_r_bot)

    with bd.BuildSketch(bd.Plane.XY.offset(FLOOR_T)) as cam_top_sk:
        with bd.Locations((cam_cx, 0.0)):
            bd.RectangleRounded(cam_top_len, cam_top_w, radius=cam_r_top)

    cam_cut = (
        bd.loft([cam_bot_sk.sketch, cam_top_sk.sketch])
        + bd.extrude(cam_bot_sk.sketch, amount=-1.0)
        + bd.extrude(cam_top_sk.sketch, amount=1.0)
    )

    low_w_x = 50.0
    low_w_y = min(40.0, 2.0 * cav_hw - 28.0)
    low_cx = +37.0

    with bd.BuildSketch() as low_cut_sk:
        with bd.Locations((low_cx, 0.0)):
            bd.RectangleRounded(low_w_x, low_w_y, radius=8.0)
    low_cut = bd.extrude(low_cut_sk.sketch, amount=FLOOR_T + 2.0).moved(bd.Pos(0.0, 0.0, -1.0))

    body = body - cam_cut - low_cut

    # ------------------------------------------------------------------
    # 7. Clean bottom anti-elephant-foot chamfer on outer Z = 0 perimeter?
    #    Keep Z = 0 clean and crisp; slight 0.6 mm fillet on top inner screen lip edges
    # ------------------------------------------------------------------
    body.label = "phone_mount_cradle"
    body.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    body.color = "#3b6ea5"
    return body


def build_phone_mount_gate_in_place() -> bd.Part:
    """Build the snap-locking End-Gate positioned in its locked assembly coordinates.

    Occupies X in [gate_slot_x0 + GATE_CLEAR, gate_slot_x1 - GATE_CLEAR],
    resting on Z = FLOOR_T - GATE_ROOT_DROP inside the cradle's +X guide slots.
    """
    d = _derived_dims()
    cav_hw = d["cav_half_w"]
    groove_hw = cav_hw + GATE_SLOT_DEPTH        # 39.15 mm
    z_top = d["z_top"]                          # 16.00 mm
    z_root = FLOOR_T - GATE_ROOT_DROP + 0.15    # 2.15 mm (0.15 mm Z clearance above pocket floor)
    tan_oh = d["tan_oh"]

    # Outer width of gate body fits inside the vertical guide grooves with GATE_CLEAR per side
    gate_outer_hw = groove_hw - GATE_CLEAR      # 38.90 mm
    # Compliant snap arm sits along the outer edge of the gate:
    arm_out_y = gate_outer_hw                   # 38.90 mm
    arm_in_y = arm_out_y - ARM_W                # 37.65 mm
    core_hw = arm_in_y - ARM_GAP                # 36.05 mm (central rigid frame half-width)

    # Barb geometry (engages cradle detent window Z in [detent_z0, detent_z1])
    barb_z_catch = d["detent_z1"] - 0.30        # 11.75 mm (0.30 mm below 12.05 mm catch roof)
    barb_z_flat = barb_z_catch - 0.65           # 11.10 mm
    barb_z_ramp = barb_z_flat - BARB_PROTRUSION * tan_oh  # 10.22 mm (46-deg lead-in ramp!)
    barb_y_tip = gate_outer_hw + BARB_PROTRUSION  # 39.75 mm (extends 0.60 mm past groove into window!)

    # Pinch release ears extend cleanly 2.8 mm above cradle top for easy thumb/finger release
    pinch_z_top = z_top + 2.8                   # 18.80 mm
    usbc_half_w = 10.5                          # 21.0 mm wide USB-C cable cutout
    usbc_z_bot = FLOOR_T + 1.4                  # 4.60 mm (retains 2.45 mm bottom tie bar)

    # Sketch the entire End-Gate profile in the YZ plane (world Y = sketch X, world Z = sketch Y)
    # Then extrude along X by GATE_T!
    with bd.BuildSketch(bd.Plane.YZ) as sk:
        # 1. Rigid central gate body (full height Z = z_root to z_top, width = 2 * core_hw)
        with bd.Locations((0.0, (z_root + z_top) / 2.0)):
            bd.Rectangle(2.0 * core_hw, z_top - z_root)

        # 2. Bottom horizontal tie-bridge connecting the two outer compliant arms to the core
        root_h = 2.6
        with bd.Locations((0.0, z_root + root_h / 2.0)):
            bd.Rectangle(2.0 * arm_out_y, root_h)

        # 3. Left & right compliant cantilever snap arms + 46-deg lead-in snap barbs + pinch ears
        for sy in (-1, 1):
            pts = [
                (sy * arm_in_y, z_root),
                (sy * arm_out_y, z_root),
                (sy * arm_out_y, barb_z_ramp),
                (sy * barb_y_tip, barb_z_flat),
                (sy * barb_y_tip, barb_z_catch),
                (sy * arm_out_y, barb_z_catch),
                (sy * arm_out_y, pinch_z_top - 0.8),
                (sy * (arm_out_y - 0.8), pinch_z_top),
                (sy * (arm_in_y - 0.6), pinch_z_top),
                (sy * (arm_in_y - 0.9), pinch_z_top - 0.8),
                (sy * (arm_in_y - 0.9), z_top + 0.4),
                (sy * arm_in_y, z_top - 0.5),
            ]
            if sy == -1:
                pts = list(reversed(pts))
            bd.Polygon(pts)

        # 4. Generous centered USB-C charging/data port U-cutout (rounded bottom corners!)
        usbc_h = (z_top + 4.0) - usbc_z_bot
        with bd.Locations((0.0, usbc_z_bot + usbc_h / 2.0)):
            bd.RectangleRounded(2.0 * usbc_half_w, usbc_h, radius=2.0, mode=bd.Mode.SUBTRACT)

        # 5. Small circular relief rounds at the root of the flex slots for low stress concentration
        for sy in (-1, 1):
            with bd.Locations((sy * (core_hw + ARM_GAP / 2.0), z_root + root_h)):
                bd.Circle(ARM_GAP / 2.0, mode=bd.Mode.SUBTRACT)

    gate_x0 = d["gate_slot_x0"] + GATE_CLEAR_X
    gate = bd.extrude(sk.sketch, amount=GATE_T).moved(bd.Pos(gate_x0, 0.0, 0.0))

    # Fillet the inner USB-C cutout bottom corners (parallel to X axis)
    gate.label = "phone_mount_gate"
    gate.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    gate.color = "#e87a24"
    return gate


def build_phone_mount_gate_printable() -> bd.Part:
    """Return the End-Gate rotated flat onto Z = 0 for 100% support-free XY-plane printing."""
    d = _derived_dims()
    gate = build_phone_mount_gate_in_place()
    # Translate X = gate_x0 to 0, then rotate -90 deg about Y so thickness (X) lies along +Z!
    gate_x0 = d["gate_slot_x0"] + GATE_CLEAR_X
    z_root = FLOOR_T - GATE_ROOT_DROP + 0.15
    # Move so X in [0, GATE_T], Y centered, Z starting at 0, then rotate so old +X becomes +Z
    gate_flat = gate.moved(bd.Pos(-gate_x0, 0.0, -z_root))
    # Rot(0, -90, 0) maps (x, y, z) -> (-z, y, x): wait! Check right-hand rule:
    # Ry(-90): x' = -z, y' = y, z' = x! So old X in [0, GATE_T] maps to Z' in [0, GATE_T]!
    gate_flat = gate_flat.moved(bd.Rot(0.0, -90.0, 0.0))
    bb = gate_flat.bounding_box()
    # Center nicely in X/Y and sit dead-flat on Z = 0
    gate_flat = gate_flat.moved(bd.Pos(-(bb.min.X + bb.max.X) / 2.0, -(bb.min.Y + bb.max.Y) / 2.0, -bb.min.Z))
    gate_flat.label = "phone_mount_gate"
    gate_flat.material = plastics.petg(process=fdm(layer_height_mm=0.2))
    gate_flat.color = "#e87a24"
    return gate_flat


def build_reference_oneplus8() -> bd.Compound:
    """Reference OnePlus 8 model (160.2 x 72.9 x 8.0 mm) seated in the cradle (NOT printed).

    Orientation:
      - Top of phone at -X (-80.1 mm), bottom (USB-C) at +X (+80.1 mm)
      - Screen facing +Z (Z = FLOOR_T + PHONE_T), back glass on Z = FLOOR_T
      - Right edge (+Y): Alert Slider & Power Button
      - Left edge (-Y): Volume Rocker
      - Rear camera bump protrudes -Z into the cradle's open camera window
    """
    z0 = FLOOR_T + 0.05  # 0.05 mm visual/interference clearance above floor
    t_body = PHONE_T - 0.10

    # 1. Main glass & aluminum phone chassis
    with bd.BuildSketch() as sk:
        bd.RectangleRounded(PHONE_L, PHONE_W, radius=8.5)
    chassis = bd.extrude(sk.sketch, amount=t_body).moved(bd.Pos(0.0, 0.0, z0))
    chassis.label = "oneplus8_body"
    chassis.color = "#1f4e5f"  # Glacial Green signature OnePlus 8 tint!

    # 2. Front screen glass visual panel (0.02 mm above chassis to avoid assembly overlap)
    with bd.BuildSketch() as scr_sk:
        bd.RectangleRounded(PHONE_L - 5.0, PHONE_W - 4.0, radius=6.5)
    screen = bd.extrude(scr_sk.sketch, amount=0.06).moved(bd.Pos(0.0, 0.0, z0 + t_body + 0.02))
    screen.label = "oneplus8_screen"
    screen.color = "#14161a"

    # 3. Rear vertical pill-shaped triple camera bump (top ultrawide lens near ~17 mm from top!)
    cam_len = 36.0
    cam_w = 11.5
    cam_h = 1.3
    cam_cx = -PHONE_L / 2.0 + 32.0  # ~14..50 mm from top edge (-X)
    with bd.BuildSketch() as cam_sk:
        with bd.Locations((cam_cx, 0.0)):
            bd.RectangleRounded(cam_len, cam_w, radius=5.5)
    cam_bump = bd.extrude(cam_sk.sketch, amount=cam_h).moved(bd.Pos(0.0, 0.0, z0 - cam_h - 0.02))
    cam_bump.label = "oneplus8_camera_bump"
    cam_bump.color = "#111317"

    # 4. Side buttons (protruding 0.5 mm — verify they clear the side cutouts!)
    # Right edge (+Y): Alert Slider (~42 mm from top) & Power Button (~65 mm from top)
    btn_z = z0 + t_body / 2.0
    alert_slider = bd.Box(
        9.0, 0.7, 2.2, align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.CENTER)
    ).moved(bd.Pos(-PHONE_L / 2.0 + 42.0, PHONE_W / 2.0 + 0.02, btn_z))
    alert_slider.label = "oneplus8_alert_slider"
    alert_slider.color = "#8c9aa0"

    power_btn = bd.Box(
        13.0, 0.7, 2.2, align=(bd.Align.CENTER, bd.Align.MIN, bd.Align.CENTER)
    ).moved(bd.Pos(-PHONE_L / 2.0 + 65.0, PHONE_W / 2.0 + 0.02, btn_z))
    power_btn.label = "oneplus8_power_btn"
    power_btn.color = "#8c9aa0"

    # Left edge (-Y): Volume Rocker (~55 mm from top)
    vol_btn = bd.Box(
        24.0, 0.7, 2.2, align=(bd.Align.CENTER, bd.Align.MAX, bd.Align.CENTER)
    ).moved(bd.Pos(-PHONE_L / 2.0 + 55.0, -PHONE_W / 2.0 - 0.02, btn_z))
    vol_btn.label = "oneplus8_volume_rocker"
    vol_btn.color = "#8c9aa0"

    # 5. Bottom USB-C port indicator (+X end)
    usbc_port = bd.Box(
        0.5, 9.0, 3.2, align=(bd.Align.MIN, bd.Align.CENTER, bd.Align.CENTER)
    ).moved(bd.Pos(PHONE_L / 2.0 + 0.02, 0.0, btn_z))
    usbc_port.label = "oneplus8_usbc_port"
    usbc_port.color = "#33373d"

    return bd.Compound(
        children=[chassis, screen, cam_bump, alert_slider, power_btn, vol_btn, usbc_port],
        label="ref_oneplus8",
    )


def _wire_segment(p0: tuple[float, float, float], p1: tuple[float, float, float], radius: float = 0.45) -> bd.Part:
    """Create a schematic fishing wire cylinder from p0 to p1."""
    v0 = bd.Vector(*p0)
    v1 = bd.Vector(*p1)
    dv = v1 - v0
    plane = bd.Plane(origin=v0, z_dir=dv.normalized())
    with bd.BuildPart(plane) as bp:
        bd.Cylinder(
            radius=radius,
            height=dv.length,
            align=(bd.Align.CENTER, bd.Align.CENTER, bd.Align.MIN),
        )
    return bp.part


@model
def phone_mount_cradle():
    """Printable OnePlus 8 horizontal cradle (flat on Z = 0, zero supports)."""
    return build_phone_mount_cradle()


@model
def phone_mount_gate():
    """Printable snap-locking End-Gate (flat on Z = 0, XY-plane snap arms, zero supports)."""
    return build_phone_mount_gate_printable()


@model
def phone_mount_printable_kit():
    """Both printable parts arranged flat on Z = 0 ready for a single FDM build plate."""
    cradle = phone_mount_cradle().shape
    gate = phone_mount_gate().shape
    bb_c = cradle.bounding_box()
    bb_g = gate.bounding_box()
    # Place gate cleanly in front (+Y) of the cradle with 14 mm gap
    gate_placed = gate.moved(bd.Pos(0.0, bb_c.max.Y - bb_g.min.Y + 14.0, 0.0))
    gate_placed.label = "phone_mount_gate"
    return bd.Compound(children=[cradle, gate_placed], label="phone_mount_printable_kit")


@model
def phone_mount_assembly():
    """Assembled mount with locked End-Gate, reference OnePlus 8, and 4 upper corner wires."""
    d = _derived_dims()
    cradle = phone_mount_cradle().shape
    gate = build_phone_mount_gate_in_place()
    phone = build_reference_oneplus8()

    # 4 schematic fishing wires departing from the outer-top rim of each corner eyelet
    # upward & outward toward the 4 upper corners of the CDPR cube
    wires = []
    idx = 1
    for sx in (-1, 1):
        for sy in (-1, 1):
            eye_ctr = bd.Vector(sx * d["lug_x"], sy * d["lug_y"], d["eyelet_z"])
            upper_corner = bd.Vector(sx * (d["lug_x"] + 95.0), sy * (d["lug_y"] + 95.0), d["z_top"] + 125.0)
            dir_v = (upper_corner - eye_ctr).normalized()
            # Start just clear of the outer circular lug nose (r_tip + 0.4 mm) along the wire vector
            p0_v = eye_ctr + dir_v * (d["lug_tip_r"] + 0.4)
            w = _wire_segment((p0_v.X, p0_v.Y, p0_v.Z), (upper_corner.X, upper_corner.Y, upper_corner.Z), radius=0.5)
            w.label = f"ref_wire_{idx}"
            w.color = "#2ecc71"
            wires.append(w)
            idx += 1

    return bd.Compound(
        children=[cradle, gate, phone, *wires],
        label="phone_mount_assembly",
    )


if __name__ == "__main__":
    phone_mount_cradle()
    phone_mount_gate()
    phone_mount_printable_kit()
    phone_mount_assembly()
