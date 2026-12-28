"""
Blender 4.4 Procedural 3D Animation:
1.00 m x 0.50 m Inner-Working-Area 8-Cable CDPR Robot Making a Korean Fried Chicken Burger
(Homemade Mayo, Pan-Fried Gochujang-Glazed Chicken, Crunchy Coleslaw, Ready Brioche Buns)

Usage:
  blender --background --python build_and_render.py -- --draft-stills
  blender --background --python build_and_render.py -- --render-all
"""

import math
import os
import random
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

HERE = Path(__file__).resolve().parent
FRAMES_DIR = HERE / "frames"
STILLS_DIR = HERE / "stills"
FRAMES_DIR.mkdir(parents=True, exist_ok=True)
STILLS_DIR.mkdir(parents=True, exist_ok=True)

ARGV = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
DRAFT_STILLS = "--draft-stills" in ARGV
RENDER_ALL = "--render-all" in ARGV

FPS = 24
TOTAL_FRAMES = 432  # 18.0 seconds @ 24 fps (tight, punchy pacing)

# ---------------------------------------------------------------------------
# CDPR Geometry: Exact 1.00 m x 0.50 m Inner Working Area (3030 Aluminum Frame)
# ---------------------------------------------------------------------------
INNER_X = 1.00   # 1.00 m width  (X in [-0.50, +0.50])
INNER_Y = 0.50   # 0.50 m depth  (Y in [-0.25, +0.25])
INNER_Z = 0.56   # 0.56 m inner height
RAIL = 0.030     # 3030 aluminum extrusion (30 mm)

HX = INNER_X / 2.0  # 0.500 m
HY = INNER_Y / 2.0  # 0.250 m

# 8 Corner Pulley Hook Anchors (4 TOP, 4 BOT) right inside the 3030 frame corners
HOOK_Z_TOP = INNER_Z - 0.015  # 0.545 m
HOOK_Z_BOT = 0.042            # 0.042 m
HOOK_X = HX - 0.012           # 0.488 m
HOOK_Y = HY - 0.012           # 0.238 m

HOOKS = [
    ("TOP_FL", Vector((-HOOK_X, -HOOK_Y, HOOK_Z_TOP)), Vector((-0.056, -0.056,  0.012))),
    ("TOP_FR", Vector(( HOOK_X, -HOOK_Y, HOOK_Z_TOP)), Vector(( 0.056, -0.056,  0.012))),
    ("TOP_BR", Vector(( HOOK_X,  HOOK_Y, HOOK_Z_TOP)), Vector(( 0.056,  0.056,  0.012))),
    ("TOP_BL", Vector((-HOOK_X,  HOOK_Y, HOOK_Z_TOP)), Vector((-0.056,  0.056,  0.012))),
    ("BOT_FL", Vector((-HOOK_X, -HOOK_Y, HOOK_Z_BOT)), Vector((-0.056, -0.056, -0.012))),
    ("BOT_FR", Vector(( HOOK_X, -HOOK_Y, HOOK_Z_BOT)), Vector(( 0.056, -0.056, -0.012))),
    ("BOT_BR", Vector(( HOOK_X,  HOOK_Y, HOOK_Z_BOT)), Vector(( 0.056,  0.056, -0.012))),
    ("BOT_BL", Vector((-HOOK_X,  HOOK_Y, HOOK_Z_BOT)), Vector((-0.056,  0.056, -0.012))),
]

# Kitchen Station World Coordinates inside the 1.00 m x 0.50 m inner area
MAYO_POS   = Vector((-0.34, -0.08, 0.00))
SLAW_POS   = Vector((-0.31,  0.11, 0.00))
GLAZE_POS  = Vector((-0.17,  0.14, 0.00))
PAN_POS    = Vector(( 0.00, -0.01, 0.00))
BURGER_POS = Vector(( 0.31, -0.03, 0.018))  # on wooden board
TOPBUN_WAIT = Vector(( 0.36,  0.12, 0.022))  # waiting on ceramic dish
HOME_EE    = Vector(( 0.00,  0.00, 0.36))

# Tool tip vertical offset below the green end-effector center
TOOL_TIP_DZ = -0.105


# ---------------------------------------------------------------------------
# Helpers: Clean Materials & Mesh Builders
# ---------------------------------------------------------------------------
def make_mat(name, color, metallic=0.0, roughness=0.45, coat=0.0, transmission=0.0,
             emission=None, emission_strength=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
    return m


def add_box(name, size, loc, mat, rot=(0, 0, 0), parent=None, bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel > 0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
    obj.data.materials.append(mat)
    if parent:
        obj.parent = parent
    return obj


def add_cyl(name, radius, depth, loc, mat, rot=(0, 0, 0), verts=28, parent=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc, rotation=rot)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def add_sphere(name, radius, loc, mat, scale=(1, 1, 1), segs=24, rings=14, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segs, ring_count=rings, radius=radius, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    if parent:
        obj.parent = parent
    return obj


def make_bowl(name, loc, r_out, height, mat, thick=0.005):
    # Lathe profile for a realistic open kitchen bowl
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm = bmesh.new()
    segs = 32
    prof = [
        (0.0, 0.0),
        (r_out * 0.58, 0.0),
        (r_out * 0.85, height * 0.35),
        (r_out, height),
        (r_out - thick, height),
        (r_out * 0.85 - thick, height * 0.35),
        (r_out * 0.55, thick),
        (0.0, thick),
    ]
    rings = []
    for rad, z in prof:
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm.verts.new((rad * math.cos(a), rad * math.sin(a), z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            try:
                bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
            except ValueError:
                pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def make_crispy_chicken(name, loc, mat):
    # Organic bumpy crispy fried Korean chicken thigh fillet
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.056, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    rng = random.Random(42)
    for v in obj.data.vertices:
        x, y, z = v.co.x, v.co.y, v.co.z
        # Flatten into cutlet shape + craggy crispy batter ridges
        sx = x * 1.18
        sy = y * 0.92
        sz = z * 0.38
        bump = (
            0.0042 * math.sin(x * 95.0 + y * 70.0)
            + 0.0032 * math.cos(y * 110.0 - z * 80.0)
            + rng.uniform(-0.0022, 0.0028)
        )
        n = Vector((sx, sy, sz)).normalized()
        v.co = Vector((sx, sy, sz)) + n * bump
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.use_smooth = True
    return obj


def make_brioche_bun_bottom(name, loc, crust_mat, crumb_mat):
    obj = add_cyl(name, radius=0.056, depth=0.022, loc=(loc.x, loc.y, loc.z + 0.011), mat=crust_mat, verts=32)
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = 0.004
    mod.segments = 3
    crumb = add_cyl(name + "_crumb", radius=0.053, depth=0.003, loc=(0, 0, 0.010), mat=crumb_mat, verts=28, parent=obj)
    return obj


def make_brioche_bun_top(name, loc, crust_mat, sesame_mat):
    # Domed brioche top bun with toasted sesame seeds
    bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=18, radius=0.058, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    for v in obj.data.vertices:
        if v.co.z < 0:
            v.co.z = 0.0
        else:
            v.co.z *= 0.62
    obj.data.materials.append(crust_mat)
    for p in obj.data.polygons:
        p.use_smooth = True

    rng = random.Random(108)
    for i in range(36):
        theta = rng.uniform(0, 2 * math.pi)
        phi = rng.uniform(0.08, 0.92)
        r = 0.058
        sx = r * math.sin(phi) * math.cos(theta)
        sy = r * math.sin(phi) * math.sin(theta)
        sz = r * math.cos(phi) * 0.62 + 0.001
        seed = add_sphere(
            f"{name}_seed_{i}", 0.0022, (sx, sy, sz), sesame_mat,
            scale=(1.6, 0.9, 0.5), segs=8, rings=6, parent=obj
        )
        seed.rotation_euler = (rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3), theta)
    return obj


def make_mayo_swirl(name, loc, mat, radius=0.044):
    curve_data = bpy.data.curves.new(name + "_curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = 0.0048
    curve_data.bevel_resolution = 4
    spline = curve_data.splines.new("POLY")
    pts = 48
    spline.points.add(pts - 1)
    for i in range(pts):
        u = i / (pts - 1)
        ang = u * 2.75 * 2.0 * math.pi
        r = radius * (1.0 - 0.85 * u)
        spline.points[i].co = (r * math.cos(ang), r * math.sin(ang), 0.004 + 0.003 * u, 1.0)
    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    obj.data.materials.append(mat)
    return obj


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def lerp_vec(a, b, t):
    u = smoothstep(t)
    return a.lerp(b, u)


# ---------------------------------------------------------------------------
# Build Entire Scene
# ---------------------------------------------------------------------------
def build_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    scene.frame_end = TOTAL_FRAMES

    # Render Engine: EEVEE Next (crisp studio look, fast frame time)
    scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.eevee.taa_render_samples = 8
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Punchy"
    except Exception:
        pass

    # World lighting: moody warm modern kitchen studio (prevents highlight washout!)
    world = bpy.data.worlds.new("KitchenWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (0.025, 0.032, 0.048, 1.0)
    bg.inputs["Strength"].default_value = 0.22

    # Rich, appetizing PBR Materials Palette
    M = {
        "bench":      make_mat("BenchDarkSlate", (0.035, 0.042, 0.052), roughness=0.35, coat=0.22),
        "table_wood": make_mat("WoodBoard",      (0.24, 0.12, 0.045), roughness=0.42, coat=0.18),
        "alu":        make_mat("Alu3030",        (0.50, 0.54, 0.59), metallic=0.88, roughness=0.26),
        "gusset":     make_mat("CornerBlack",    (0.03, 0.035, 0.04), metallic=0.3, roughness=0.42),
        "motor_blk":  make_mat("NemaBlack",      (0.03, 0.034, 0.042), metallic=0.4, roughness=0.38),
        "pcb_grn":    make_mat("XiaoPcbGreen",   (0.02, 0.22, 0.09), metallic=0.15, roughness=0.30, coat=0.4),
        "led_cyan":   make_mat("LedCyan",        (0.15, 0.88, 1.0), emission=(0.15, 0.88, 1.0), emission_strength=4.5),
        "cradle_grn": make_mat("CradleGreen",    (0.04, 0.44, 0.14), roughness=0.32, coat=0.25),
        "steel":      make_mat("Stainless",      (0.74, 0.78, 0.82), metallic=0.94, roughness=0.18),
        "cable":      make_mat("CableSteel",     (0.12, 0.72, 0.96), metallic=0.55, roughness=0.22, emission=(0.04, 0.28, 0.48), emission_strength=0.55),
        "dim_line":   make_mat("DimGlow",        (0.20, 0.76, 1.0), emission=(0.20, 0.76, 1.0), emission_strength=1.8),
        "glass":      make_mat("GlassBowl",      (0.72, 0.84, 0.92), roughness=0.08, coat=0.8, transmission=0.65),
        "ceramic":    make_mat("CeramicWhite",   (0.76, 0.75, 0.72), roughness=0.24, coat=0.35),
        "cooktop":    make_mat("InductionGlass", (0.015, 0.018, 0.024), roughness=0.08, coat=0.8),
        "coil_glow":  make_mat("InductionGlow",  (1.0, 0.24, 0.03), emission=(1.0, 0.24, 0.03), emission_strength=5.5),
        "cast_iron":  make_mat("CastIron",       (0.028, 0.028, 0.032), metallic=0.68, roughness=0.46),
        "oil":        make_mat("FryingOil",      (0.68, 0.40, 0.03), roughness=0.06, coat=0.9),
        "yolk":       make_mat("EggYolk",        (0.95, 0.42, 0.015), roughness=0.12, coat=0.7),
        "mayo":       make_mat("HomemadeMayo",   (0.94, 0.84, 0.56), roughness=0.18, coat=0.65),
        "gochujang":  make_mat("GochujangGlaze", (0.45, 0.022, 0.008), roughness=0.08, coat=0.95),
        "cab_purp":   make_mat("PurpleCabbage",  (0.28, 0.03, 0.24), roughness=0.34, coat=0.3),
        "cab_grn":    make_mat("GreenCabbage",   (0.22, 0.52, 0.10), roughness=0.34, coat=0.3),
        "carrot":     make_mat("CarrotJulienne", (0.88, 0.26, 0.02), roughness=0.32, coat=0.25),
        "bun_crust":  make_mat("BriocheCrust",   (0.46, 0.19, 0.045), roughness=0.30, coat=0.35),
        "bun_crumb":  make_mat("BriocheCrumb",   (0.84, 0.66, 0.36), roughness=0.72),
        "sesame":     make_mat("SesameSeed",     (0.92, 0.80, 0.54), roughness=0.40),
        "steam":      make_mat("SteamPuff",      (0.95, 0.97, 1.0), roughness=0.95, emission=(0.8, 0.85, 0.95), emission_strength=0.15),
    }
    # Rich animated Korean chicken material (seasoned batter -> crispy golden fried -> glossy crimson gochujang!)
    chicken_mat = make_mat("KoreanChicken", (0.62, 0.42, 0.18), roughness=0.52, coat=0.15)
    M["chicken"] = chicken_mat

    # -----------------------------------------------------------------------
    # 1. Studio Workbench + Kitchen Backdrop
    # -----------------------------------------------------------------------
    add_box("Workbench", (2.8, 1.8, 0.06), (0, 0, -0.03), M["bench"])
    add_box("BackWall", (3.2, 0.04, 1.8), (0, 0.85, 0.85), make_mat("WallSlate", (0.04, 0.05, 0.068), roughness=0.7))

    # Subtle glowing 1.00 m x 0.50 m inner working area border on the bench
    add_box("DimBorderFront", (INNER_X, 0.004, 0.002), (0, -HY, 0.001), M["dim_line"])
    add_box("DimBorderBack",  (INNER_X, 0.004, 0.002), (0,  HY, 0.001), M["dim_line"])
    add_box("DimBorderLeft",  (0.004, INNER_Y, 0.002), (-HX, 0, 0.001), M["dim_line"])
    add_box("DimBorderRight", (0.004, INNER_Y, 0.002), ( HX, 0, 0.001), M["dim_line"])

    # -----------------------------------------------------------------------
    # 2. 1.00 m x 0.50 m 3030 Aluminum CDPR Frame + 4 Corner Motor/XIAO Pods + 8 Green Hooks
    # -----------------------------------------------------------------------
    px = HX + RAIL / 2.0  # 0.515 m
    py = HY + RAIL / 2.0  # 0.265 m
    z_top_bar = INNER_Z + RAIL / 2.0  # 0.575 m

    # 4 Vertical 3030 corner posts
    for sx in (-1, 1):
        for sy in (-1, 1):
            add_box(f"Post_{sx}_{sy}", (RAIL, RAIL, INNER_Z + RAIL), (sx * px, sy * py, (INNER_Z + RAIL) / 2.0), M["alu"], bevel=0.002)
            # Corner NEMA17 dual-motor pod + green XIAO/TMC2209 board mounted outside each corner!
            pod_x = sx * (px + 0.040)
            pod_y = sy * (py + 0.015)
            add_box(f"NemaTop_{sx}_{sy}", (0.042, 0.042, 0.046), (pod_x, pod_y, 0.145), M["motor_blk"], bevel=0.002)
            add_box(f"NemaBot_{sx}_{sy}", (0.042, 0.042, 0.046), (pod_x, pod_y, 0.065), M["motor_blk"], bevel=0.002)
            add_cyl(f"SpoolTop_{sx}_{sy}", 0.015, 0.022, (sx * (px + 0.024), sy * (py - 0.018), 0.145), M["cradle_grn"], rot=(0, math.pi / 2, 0))
            add_cyl(f"SpoolBot_{sx}_{sy}", 0.015, 0.022, (sx * (px + 0.024), sy * (py - 0.018), 0.065), M["cradle_grn"], rot=(0, math.pi / 2, 0))
            add_box(f"XiaoPCB_{sx}_{sy}", (0.008, 0.068, 0.092), (sx * (px + 0.068), pod_y, 0.105), M["pcb_grn"])
            add_sphere(f"XiaoLED_{sx}_{sy}", 0.0035, (sx * (px + 0.074), pod_y, 0.135), M["led_cyan"])

    # Top & bottom horizontal 3030 rails
    for z_rail, tag in ((RAIL / 2.0, "Bot"), (z_top_bar, "Top")):
        for sy in (-1, 1):
            add_box(f"RailX_{tag}_{sy}", (INNER_X, RAIL, RAIL), (0, sy * py, z_rail), M["alu"], bevel=0.002)
        for sx in (-1, 1):
            add_box(f"RailY_{tag}_{sx}", (RAIL, INNER_Y, RAIL), (sx * px, 0, z_rail), M["alu"], bevel=0.002)

    # 8 Signature Green Twist-In Corner Hooks
    for cname, anchor, _ in HOOKS:
        add_sphere(f"Hook_{cname}", 0.009, anchor, M["cradle_grn"])

    # -----------------------------------------------------------------------
    # 3. Signature Green 3D-Printed CDPR End-Effector + Multi-Tool Culinary Head
    # -----------------------------------------------------------------------
    ee_root = bpy.data.objects.new("CDPR_EndEffector", None)
    bpy.context.collection.objects.link(ee_root)
    ee_root.location = HOME_EE

    # Open green cradle chassis (124 x 124 x 20 mm)
    add_box("EE_BarF", (0.124, 0.018, 0.020), (0, -0.053, 0), M["cradle_grn"], parent=ee_root, bevel=0.002)
    add_box("EE_BarB", (0.124, 0.018, 0.020), (0,  0.053, 0), M["cradle_grn"], parent=ee_root, bevel=0.002)
    add_box("EE_BarL", (0.018, 0.124, 0.020), (-0.053, 0, 0), M["cradle_grn"], parent=ee_root, bevel=0.002)
    add_box("EE_BarR", (0.018, 0.124, 0.020), ( 0.053, 0, 0), M["cradle_grn"], parent=ee_root, bevel=0.002)
    add_cyl("EE_Hub", 0.028, 0.030, (0, 0, -0.006), M["gusset"], parent=ee_root)
    add_sphere("EE_StatusLED", 0.005, (0, -0.062, 0.002), M["led_cyan"], parent=ee_root)

    # Tool 1: Motorized Stainless Tongs / Gripper (rotates & opens/closes jaws!)
    tongs_root = bpy.data.objects.new("Tool_Tongs", None)
    bpy.context.collection.objects.link(tongs_root)
    tongs_root.parent = ee_root
    tongs_root.location = (0, 0, -0.022)
    add_cyl("Tongs_Shaft", 0.008, 0.032, (0, 0, -0.014), M["steel"], parent=tongs_root)
    jaw_l = add_box("Jaw_L", (0.006, 0.022, 0.072), (-0.026, 0, -0.056), M["steel"], parent=tongs_root, bevel=0.001)
    jaw_r = add_box("Jaw_R", (0.006, 0.022, 0.072), ( 0.026, 0, -0.056), M["steel"], parent=tongs_root, bevel=0.001)

    # Tool 2: Spinning Balloon Whisk (deployed for mayo & coleslaw!)
    whisk_root = bpy.data.objects.new("Tool_Whisk", None)
    bpy.context.collection.objects.link(whisk_root)
    whisk_root.parent = ee_root
    whisk_root.location = (-0.034, 0, -0.022)
    add_cyl("Whisk_Stem", 0.004, 0.048, (0, 0, -0.024), M["steel"], parent=whisk_root)
    for k in range(4):
        a = k * math.pi / 4.0
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.020, minor_radius=0.0016,
            location=(0, 0, -0.064), rotation=(math.pi / 2, 0, a)
        )
        loop = bpy.context.active_object
        loop.name = f"Whisk_Wire_{k}"
        loop.scale = (0.75, 1.0, 1.25)
        bpy.ops.object.transform_apply(scale=True)
        loop.data.materials.append(M["steel"])
        loop.parent = whisk_root

    # Tool 3: Mayo Piping / Gochujang Glaze Nozzle
    nozzle_root = bpy.data.objects.new("Tool_Nozzle", None)
    bpy.context.collection.objects.link(nozzle_root)
    nozzle_root.parent = ee_root
    nozzle_root.location = (0.034, 0, -0.022)
    add_cyl("Nozzle_Body", 0.011, 0.054, (0, 0, -0.027), M["ceramic"], parent=nozzle_root)
    add_cyl("Nozzle_Tip",  0.004, 0.028, (0, 0, -0.066), M["steel"], parent=nozzle_root)

    # 8 Dynamic Cables (unit cylinders updated every frame via exact 6-DOF lug transforms!)
    cables = []
    for cname, anchor, lug in HOOKS:
        c_obj = add_cyl(f"Cable_{cname}", radius=0.0019, depth=1.0, loc=(0, 0, 0.25), mat=M["cable"], verts=10)
        cables.append((c_obj, anchor, lug))

    # -----------------------------------------------------------------------
    # 4. Kitchen Workcell Props inside 1.00 m x 0.50 m
    # -----------------------------------------------------------------------
    # Zone 1 (Left): Homemade Mayo Glass Bowl + Egg Yolk + Emulsifying Mayo + Coleslaw Bowl + Gochujang Cup
    make_bowl("Bowl_Mayo", MAYO_POS, r_out=0.072, height=0.055, mat=M["glass"])
    yolk_obj = add_sphere("Mayo_Yolk", 0.020, (MAYO_POS.x, MAYO_POS.y, 0.020), M["yolk"], scale=(1.1, 1.1, 0.55))
    mayo_fill = add_cyl("Mayo_Pool", 0.052, 0.024, (MAYO_POS.x, MAYO_POS.y, 0.017), M["mayo"], verts=28)

    make_bowl("Bowl_Coleslaw", SLAW_POS, r_out=0.080, height=0.058, mat=M["ceramic"])
    slaw_bowl_pieces = []
    rng_s = random.Random(7)
    slaw_mats = [M["cab_purp"], M["cab_grn"], M["carrot"], M["mayo"]]
    for i in range(44):
        ang = rng_s.uniform(0, 2 * math.pi)
        rad = rng_s.uniform(0.0, 0.056)
        pz = rng_s.uniform(0.018, 0.048)
        piece = add_box(
            f"SlawBowl_{i}",
            (rng_s.uniform(0.014, 0.028), rng_s.uniform(0.004, 0.007), 0.003),
            (SLAW_POS.x + rad * math.cos(ang), SLAW_POS.y + rad * math.sin(ang), pz),
            slaw_mats[i % len(slaw_mats)],
            rot=(rng_s.uniform(-0.6, 0.6), rng_s.uniform(-0.6, 0.6), ang),
        )
        slaw_bowl_pieces.append((piece, piece.location.copy(), piece.rotation_euler.copy()))

    # Gochujang Korean Chili Glaze Cup
    make_bowl("Cup_Gochujang", GLAZE_POS, r_out=0.042, height=0.038, mat=M["ceramic"])
    add_cyl("Gochujang_Fill", 0.034, 0.020, (GLAZE_POS.x, GLAZE_POS.y, 0.018), M["gochujang"], verts=24)

    # Zone 2 (Center): Induction Cooktop + Cast-Iron Skillet + Oil + Crispy Korean Chicken + Bubbles/Steam
    add_box("Induction_Base", (0.255, 0.255, 0.018), (PAN_POS.x, PAN_POS.y, 0.009), M["cooktop"], bevel=0.003)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.072, minor_radius=0.0028, location=(PAN_POS.x, PAN_POS.y, 0.019))
    coil_ring = bpy.context.active_object
    coil_ring.name = "Induction_CoilGlow"
    coil_ring.data.materials.append(M["coil_glow"])

    make_bowl("CastIron_Skillet", (PAN_POS.x, PAN_POS.y, 0.020), r_out=0.112, height=0.038, mat=M["cast_iron"], thick=0.006)
    add_box("Skillet_Handle", (0.022, 0.090, 0.010), (PAN_POS.x, PAN_POS.y - 0.145, 0.052), M["cast_iron"], rot=(0.14, 0, 0), bevel=0.002)
    add_cyl("Skillet_Oil", 0.094, 0.008, (PAN_POS.x, PAN_POS.y, 0.031), M["oil"], verts=32)

    chicken_start = Vector((PAN_POS.x, PAN_POS.y, 0.044))
    chicken = make_crispy_chicken("Korean_Chicken", chicken_start, M["chicken"])

    # Sizzling oil bubbles & gentle steam puffs above the skillet
    bubbles = []
    for i in range(12):
        a = i * 2 * math.pi / 12
        r = 0.058 + (i % 3) * 0.012
        b = add_sphere(f"OilBubble_{i}", 0.0045, (PAN_POS.x + r * math.cos(a), PAN_POS.y + r * math.sin(a), 0.036), M["oil"], segs=10, rings=8)
        bubbles.append((b, a, r))
    steams = []
    for i in range(6):
        st = add_sphere(f"Steam_{i}", 0.016, (PAN_POS.x, PAN_POS.y, 0.08 + i * 0.025), M["steam"], segs=12, rings=8)
        steams.append(st)

    # Zone 3 (Right): Wooden Assembly Board + Ready Brioche Buns + Assembled Burger Layers
    add_box("Wooden_Board", (0.25, 0.30, 0.018), (0.33, 0.01, 0.009), M["table_wood"], bevel=0.003)
    add_cyl("Bun_Tray", 0.068, 0.006, (TOPBUN_WAIT.x, TOPBUN_WAIT.y, 0.021), M["ceramic"], verts=28)

    bun_bottom = make_brioche_bun_bottom("Ready_Bun_Bottom", BURGER_POS, M["bun_crust"], M["bun_crumb"])
    bun_top = make_brioche_bun_top("Ready_Bun_Top", TOPBUN_WAIT, M["bun_crust"], M["sesame"])

    # Mayo Swirl on Bottom Bun (scales in as CDPR pipes it!)
    mayo_bottom_swirl = make_mayo_swirl("Burger_Mayo_Bottom", (BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.023), M["mayo"], radius=0.044)
    mayo_top_swirl = make_mayo_swirl("Burger_Mayo_Top", (BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.072), M["mayo"], radius=0.036)

    # Richer, overflowing crunchy coleslaw mound on the burger!
    burger_slaw_root = bpy.data.objects.new("Burger_Coleslaw_Mound", None)
    bpy.context.collection.objects.link(burger_slaw_root)
    burger_slaw_root.location = (BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.050)
    rng_bs = random.Random(99)
    for i in range(74):
        ang = rng_bs.uniform(0, 2 * math.pi)
        rad = rng_bs.uniform(0.0, 0.053)
        pz = rng_bs.uniform(0.0, 0.022) * (1.0 - rad / 0.085)
        add_box(
            f"BurgerSlaw_{i}",
            (rng_bs.uniform(0.016, 0.030), rng_bs.uniform(0.0045, 0.0075), 0.0038),
            (rad * math.cos(ang), rad * math.sin(ang), pz),
            slaw_mats[i % len(slaw_mats)],
            rot=(rng_bs.uniform(-0.6, 0.6), rng_bs.uniform(-0.6, 0.6), ang),
            parent=burger_slaw_root,
        )

    # -----------------------------------------------------------------------
    # 5. Warm Balanced Studio 3-Point Lighting + Cinematic Camera
    # -----------------------------------------------------------------------
    def add_area_light(name, loc, rot, energy, size, color=(1, 1, 1)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = size
        ld.color = color
        lo = bpy.data.objects.new(name, ld)
        bpy.context.collection.objects.link(lo)
        lo.location = loc
        lo.rotation_euler = rot
        return lo

    add_area_light("KeyLight",  ( 0.65, -0.95, 1.25), (0.68, 0.15,  0.42), 46, 0.9, (1.0, 0.94, 0.85))
    add_area_light("FillLight", (-0.95, -0.65, 0.95), (0.85, -0.1, -0.82), 18, 1.1, (0.78, 0.88, 1.0))
    add_area_light("RimLight",  ( 0.00,  0.80, 1.05), (-0.75, 0.0,  0.00), 34, 1.2, (1.0, 0.86, 0.70))

    cam_target = bpy.data.objects.new("CameraTarget", None)
    bpy.context.collection.objects.link(cam_target)
    cam_target.location = (0.0, 0.0, 0.20)

    cam_data = bpy.data.cameras.new("MainCamera")
    cam_data.lens = 42
    cam_data.clip_start = 0.02
    cam_data.clip_end = 20.0
    cam_obj = bpy.data.objects.new("MainCamera", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    tr = cam_obj.constraints.new("TRACK_TO")
    tr.target = cam_target
    tr.track_axis = "TRACK_NEGATIVE_Z"
    tr.up_axis = "UP_Y"
    scene.camera = cam_obj

    # -----------------------------------------------------------------------
    # 6. Per-Frame Choreography & Exact 8-Cable Kinematics Updater
    # -----------------------------------------------------------------------
    def update_cables(ee_pos, ee_rot_euler):
        rot_m = ee_rot_euler.to_matrix()
        for c_obj, anchor, lug in cables:
            w_lug = ee_pos + rot_m @ lug
            diff = w_lug - anchor
            dist = max(0.001, diff.length)
            c_obj.location = (anchor + w_lug) * 0.5
            c_obj.scale = (1.0, 1.0, dist)
            c_obj.rotation_mode = "QUATERNION"
            c_obj.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(diff.normalized())

    def set_chicken_look(fs):
        bsdf = chicken_mat.node_tree.nodes.get("Principled BSDF")
        raw_col = Vector((0.62, 0.42, 0.18))
        fry_col = Vector((0.46, 0.19, 0.025))
        glz_col = Vector((0.40, 0.030, 0.008))
        if fs < 180:
            col = raw_col.lerp(fry_col, smoothstep((fs - 90) / 90.0) * 0.45)
            rough, coat = 0.50, 0.16
        elif fs < 275:
            u = smoothstep((fs - 180) / 85.0)
            col = raw_col.lerp(fry_col, 0.45 + 0.55 * u)
            rough = 0.46 - 0.18 * u
            coat = 0.18 + 0.30 * u
        else:
            u = smoothstep((fs - 275) / 34.0)
            col = fry_col.lerp(glz_col, u)
            rough = 0.28 - 0.18 * u
            coat = 0.48 + 0.48 * u
        bsdf.inputs["Base Color"].default_value = (col.x, col.y, col.z, 1.0)
        bsdf.inputs["Roughness"].default_value = rough
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat

    def pose_at_frame(frame_idx):
        # Remap 1..TOTAL_FRAMES (432) cleanly onto our 1..576 choreography keyframes
        f = frame_idx * (576.0 / TOTAL_FRAMES)
        # Defaults
        ee_pos = HOME_EE.copy()
        ee_rot = Euler((0.0, 0.0, 0.0), "XYZ")
        jaw_open = 0.036
        whisk_spin = 0.0

        # Chicken defaults (in skillet)
        chick_pos = chicken_start.copy()
        chick_rot = Euler((0.0, 0.0, 0.2), "XYZ")

        # Top bun defaults (waiting on ceramic dish)
        topbun_pos = TOPBUN_WAIT.copy()

        # Swirls & burger coleslaw visibility/scale
        mayo_bot_scale = 0.001
        mayo_top_scale = 0.001
        burger_slaw_scale = 0.001
        burger_slaw_pos = Vector((BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.056))

        # Mayo bowl emulsification progress (frames 105..175)
        mayo_u = smoothstep((f - 105) / 68.0)
        yolk_obj.scale = (1.0 - 0.92 * mayo_u, 1.0 - 0.92 * mayo_u, 1.0 - 0.92 * mayo_u)
        mayo_fill.scale = (0.72 + 0.30 * mayo_u, 0.72 + 0.30 * mayo_u, 0.35 + 0.75 * mayo_u)
        mayo_fill.location.z = 0.012 + 0.011 * mayo_u

        # Active tool heights (retract unused tools slightly for visual clarity)
        tongs_z, whisk_z, nozzle_z = -0.022, -0.022, -0.022

        # ---------------- CHOREOGRAPHY BY FRAME ----------------
        # Beat 1 (1..84): Establishing intro move over the 1.0 m x 0.50 m workcell
        if f <= 84:
            u = f / 84.0
            ee_pos = Vector((0.12 * math.sin(u * 2 * math.pi), 0.04 * math.cos(u * 2 * math.pi), 0.35 + 0.03 * math.sin(u * math.pi)))
            ee_rot = Euler((0.04 * math.sin(u * 2 * math.pi), 0.05 * math.cos(u * 2 * math.pi), 0.0), "XYZ")

        # Beat 2 (85..180): HOMEMADE MAYO (whisking orbital emulsification in Bowl 1)
        elif f <= 180:
            whisk_z = -0.036
            mayo_hover = Vector((MAYO_POS.x + 0.034, MAYO_POS.y, 0.25))
            mayo_dip   = Vector((MAYO_POS.x + 0.034, MAYO_POS.y, 0.132))
            if f <= 104:
                ee_pos = lerp_vec(HOME_EE, mayo_dip, (f - 84) / 20.0)
            elif f <= 166:
                t = (f - 104) / 62.0
                ang = t * 7.5 * 2 * math.pi
                ee_pos = mayo_dip + Vector((0.020 * math.cos(ang), 0.020 * math.sin(ang), 0.005 * math.sin(ang * 2)))
                ee_rot = Euler((0.06 * math.sin(ang), 0.06 * math.cos(ang), 0.0), "XYZ")
                whisk_spin = t * 28.0 * 2 * math.pi
            else:
                ee_pos = lerp_vec(mayo_dip, mayo_hover, (f - 166) / 14.0)

        # Beat 3 (181..312): PAN-FRIED KOREAN CHICKEN (flip 180 deg + gochujang glaze)
        elif f <= 312:
            pan_hover = Vector((PAN_POS.x, PAN_POS.y, 0.26))
            pan_grab  = Vector((PAN_POS.x, PAN_POS.y, 0.152))
            pan_lift  = Vector((PAN_POS.x, PAN_POS.y, 0.225))
            if f <= 202:
                ee_pos = lerp_vec(Vector((MAYO_POS.x + 0.034, MAYO_POS.y, 0.25)), pan_hover, (f - 180) / 22.0)
            elif f <= 216:
                ee_pos = lerp_vec(pan_hover, pan_grab, (f - 202) / 14.0)
                jaw_open = 0.044 - 0.016 * smoothstep((f - 208) / 8.0)
            elif f <= 238:
                # Lift & flip chicken 180 degrees smoothly in mid-air!
                u = (f - 216) / 22.0
                ee_pos = lerp_vec(pan_grab, pan_lift, math.sin(u * math.pi))
                ee_rot = Euler((0.10 * math.sin(u * math.pi), 0.0, 0.0), "XYZ")
                jaw_open = 0.028
                chick_pos = Vector((ee_pos.x, ee_pos.y, ee_pos.z - 0.105))
                chick_rot = Euler((math.pi * smoothstep(u), 0.0, 0.2), "XYZ")
            elif f <= 254:
                # Release flipped chicken back into sizzling skillet & lift
                chick_rot = Euler((math.pi, 0.0, 0.2), "XYZ")
                jaw_open = 0.028 + 0.018 * smoothstep((f - 238) / 8.0)
                ee_pos = lerp_vec(pan_grab, pan_hover, (f - 238) / 16.0)
            elif f <= 274:
                # Dip nozzle into Gochujang glaze cup
                chick_rot = Euler((math.pi, 0.0, 0.2), "XYZ")
                nozzle_z = -0.034
                glaze_dip = Vector((GLAZE_POS.x - 0.034, GLAZE_POS.y, 0.135))
                ee_pos = lerp_vec(pan_hover, glaze_dip, (f - 254) / 20.0)
            elif f <= 312:
                # Glaze crispy fried chicken with glossy red gochujang in zig-zag sweep!
                chick_rot = Euler((math.pi, 0.0, 0.2), "XYZ")
                nozzle_z = -0.036
                u = (f - 274) / 38.0
                if u < 0.28:
                    ee_pos = lerp_vec(Vector((GLAZE_POS.x - 0.034, GLAZE_POS.y, 0.19)), Vector((PAN_POS.x - 0.034 - 0.035, PAN_POS.y, 0.175)), u / 0.28)
                else:
                    s = (u - 0.28) / 0.72
                    ee_pos = Vector((PAN_POS.x - 0.034 - 0.038 + 0.076 * s, PAN_POS.y + 0.028 * math.sin(s * 3.5 * math.pi), 0.172))
                    ee_rot = Euler((0.0, 0.08 * math.cos(s * 3.5 * math.pi), 0.0), "XYZ")

        # Beat 4 (313..384): COLESLAW TOSS + PIPE HOMEMADE MAYO ONTO READY BOTTOM BUN
        elif f <= 384:
            chick_rot = Euler((math.pi, 0.0, 0.2), "XYZ")
            slaw_dip = Vector((SLAW_POS.x + 0.034, SLAW_POS.y, 0.140))
            bun_pipe_center = Vector((BURGER_POS.x - 0.034, BURGER_POS.y, 0.162))
            if f <= 346:
                # Toss coleslaw briskly
                whisk_z = -0.036
                if f <= 326:
                    ee_pos = lerp_vec(Vector((PAN_POS.x - 0.034, PAN_POS.y, 0.24)), slaw_dip, (f - 312) / 14.0)
                else:
                    t = (f - 326) / 20.0
                    ang = t * 3.0 * 2 * math.pi
                    ee_pos = slaw_dip + Vector((0.022 * math.cos(ang), 0.022 * math.sin(ang), 0.008 * math.sin(ang * 2)))
                    whisk_spin = t * 10.0 * 2 * math.pi
                    # Toss cabbage & carrot ribbons lively!
                    for idx, (pc, base_l, base_r) in enumerate(slaw_bowl_pieces):
                        jump = 0.012 * abs(math.sin(ang + idx * 0.7))
                        pc.location = base_l + Vector((0.005 * math.cos(ang + idx), 0.005 * math.sin(ang + idx), jump))
                        pc.rotation_euler = Euler((base_r.x + 0.4 * math.sin(ang + idx), base_r.y, base_r.z + 0.6 * t), "XYZ")
            elif f <= 360:
                ee_pos = lerp_vec(slaw_dip + Vector((0, 0, 0.09)), bun_pipe_center + Vector((0.04, 0, 0.05)), (f - 346) / 14.0)
            else:
                # Pipe creamy homemade mayo spiral onto ready bottom bun!
                nozzle_z = -0.036
                u = (f - 360) / 24.0
                ang = u * 2.5 * 2 * math.pi
                r = 0.042 * (1.0 - 0.8 * u)
                ee_pos = bun_pipe_center + Vector((r * math.cos(ang), r * math.sin(ang), 0.0))
                mayo_bot_scale = max(0.001, smoothstep(u))

        # Beat 5 (385..492): FULL BURGER ASSEMBLY (Chicken -> Coleslaw -> Mayo Drizzle -> Ready Top Bun!)
        elif f <= 492:
            mayo_bot_scale = 1.0
            chick_rot = Euler((math.pi, 0.0, 0.2), "XYZ")
            chick_on_bun = Vector((BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.036))

            if f <= 428:
                # 5a. Pick glazed pan-fried chicken from skillet & place onto mayo-coated bottom bun!
                pan_pick = Vector((PAN_POS.x, PAN_POS.y, 0.148))
                bun_drop = Vector((BURGER_POS.x, BURGER_POS.y, 0.162))
                if f <= 398:
                    ee_pos = lerp_vec(Vector((BURGER_POS.x - 0.034, BURGER_POS.y, 0.24)), pan_pick, (f - 384) / 14.0)
                    jaw_open = 0.046 - 0.018 * smoothstep((f - 392) / 6.0)
                elif f <= 420:
                    u = (f - 398) / 22.0
                    ee_pos = lerp_vec(pan_pick, bun_drop, u) + Vector((0, 0, 0.11 * math.sin(u * math.pi)))
                    ee_rot = Euler((0.0, -0.09 * math.sin(u * math.pi), 0.0), "XYZ")
                    jaw_open = 0.028
                    chick_pos = Vector((ee_pos.x, ee_pos.y, ee_pos.z - 0.105))
                else:
                    chick_pos = chick_on_bun
                    jaw_open = 0.028 + 0.020 * smoothstep((f - 420) / 6.0)
                    ee_pos = lerp_vec(bun_drop, bun_drop + Vector((0, 0, 0.10)), (f - 420) / 8.0)

            elif f <= 460:
                # 5b. Transfer crunchy coleslaw mound onto the glazed chicken + top mayo drizzle!
                chick_pos = chick_on_bun
                slaw_pick = Vector((SLAW_POS.x, SLAW_POS.y, 0.155))
                slaw_drop = Vector((BURGER_POS.x, BURGER_POS.y, 0.185))
                if f <= 438:
                    ee_pos = lerp_vec(Vector((BURGER_POS.x, BURGER_POS.y, 0.26)), slaw_pick, (f - 428) / 10.0)
                elif f <= 452:
                    u = (f - 438) / 14.0
                    ee_pos = lerp_vec(slaw_pick, slaw_drop, u) + Vector((0, 0, 0.10 * math.sin(u * math.pi)))
                    burger_slaw_scale = max(0.001, smoothstep(u * 1.4))
                    burger_slaw_pos = Vector((ee_pos.x, ee_pos.y, ee_pos.z - 0.105))
                else:
                    burger_slaw_scale = 1.0
                    u = (f - 452) / 8.0
                    mayo_top_scale = max(0.001, smoothstep(u))
                    ee_pos = slaw_drop + Vector((-0.034 + 0.025 * math.cos(u * 4 * math.pi), 0.025 * math.sin(u * 4 * math.pi), 0.01))

            else:
                # 5c. Pick ready sesame top bun from tray & crown the Korean chicken burger!
                chick_pos = chick_on_bun
                burger_slaw_scale = 1.0
                mayo_top_scale = 1.0
                bun_pick = Vector((TOPBUN_WAIT.x, TOPBUN_WAIT.y, 0.160))
                bun_crown = Vector((BURGER_POS.x, BURGER_POS.y, 0.194))
                if f <= 470:
                    ee_pos = lerp_vec(Vector((BURGER_POS.x, BURGER_POS.y, 0.24)), bun_pick, (f - 460) / 10.0)
                    jaw_open = 0.056 - 0.012 * smoothstep((f - 465) / 5.0)
                elif f <= 486:
                    u = (f - 470) / 16.0
                    ee_pos = lerp_vec(bun_pick, bun_crown, u) + Vector((0, 0, 0.065 * math.sin(u * math.pi)))
                    jaw_open = 0.044
                    topbun_pos = Vector((ee_pos.x, ee_pos.y, ee_pos.z - 0.118))
                else:
                    u = (f - 486) / 6.0
                    topbun_pos = Vector((BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.068 - 0.003 * smoothstep(u)))
                    jaw_open = 0.044 + 0.016 * smoothstep(u)
                    ee_pos = lerp_vec(bun_crown, bun_crown + Vector((0, 0, 0.09)), u)

        # Beat 6 (493..576): HERO REVEAL (CDPR retracts cleanly; unobstructed close-up of finished burger!)
        else:
            mayo_bot_scale = 1.0
            mayo_top_scale = 1.0
            burger_slaw_scale = 1.0
            chick_pos = Vector((BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.036))
            chick_rot = Euler((math.pi, 0.0, 0.2), "XYZ")
            topbun_pos = Vector((BURGER_POS.x, BURGER_POS.y, BURGER_POS.z + 0.065))
            u = (f - 492) / 40.0
            ee_pos = lerp_vec(Vector((BURGER_POS.x, BURGER_POS.y, 0.285)), Vector((-0.08, 0.02, 0.42)), min(1.0, u))

        # Apply transforms
        ee_root.location = ee_pos
        ee_root.rotation_euler = ee_rot
        tongs_root.location.z = tongs_z
        whisk_root.location.z = whisk_z
        whisk_root.rotation_euler = Euler((0, 0, whisk_spin), "XYZ")
        nozzle_root.location.z = nozzle_z
        jaw_l.location.x = -jaw_open
        jaw_r.location.x = jaw_open

        chicken.location = chick_pos
        chicken.rotation_euler = chick_rot
        set_chicken_look(f)

        bun_top.location = topbun_pos
        mayo_bottom_swirl.scale = (mayo_bot_scale, mayo_bot_scale, mayo_bot_scale)
        mayo_top_swirl.scale = (mayo_top_scale, mayo_top_scale, mayo_top_scale)
        burger_slaw_root.location = burger_slaw_pos
        burger_slaw_root.scale = (burger_slaw_scale, burger_slaw_scale, burger_slaw_scale)

        # Animate sizzling oil bubbles & rising steam puffs
        for idx, (b, a, r) in enumerate(bubbles):
            phase = ((f * 0.14 + idx * 0.37) % 1.0)
            s = 0.5 + 0.9 * math.sin(phase * math.pi)
            b.scale = (s, s, s)
            b.location.z = 0.035 + 0.005 * phase

        # Hide dithered steam spheres cleanly (keep sizzling golden oil bubbles!)
        for st in steams:
            st.scale = (0.0001, 0.0001, 0.0001)

        # Update all 8 taut cables with exact 6-DOF lug attachment!
        update_cables(ee_pos, ee_rot)

        # Smooth cinematic camera tracking across the full 1.00 m x 0.50 m workcell (zero post obstruction!)
        if f <= 84:
            u = smoothstep(f / 84.0)
            ang = -0.28 + 0.56 * u
            cam_obj.location = Vector((1.42 * math.sin(ang), -1.46 * math.cos(ang), 0.78 - 0.10 * u))
            cam_target.location = Vector((0.0, 0.0, 0.22))
        elif f <= 180:
            u = smoothstep((f - 84) / 32.0)
            cam_obj.location = lerp_vec(Vector((0.39, -1.40, 0.68)), Vector((-0.52, -0.82, 0.45)), u)
            cam_target.location = lerp_vec(Vector((0.0, 0.0, 0.22)), Vector((-0.31, -0.04, 0.10)), u)
        elif f <= 312:
            u = smoothstep((f - 180) / 36.0)
            cam_obj.location = lerp_vec(Vector((-0.52, -0.82, 0.45)), Vector((0.05, -0.86, 0.46)), u)
            cam_target.location = lerp_vec(Vector((-0.31, -0.04, 0.10)), Vector((-0.02, 0.01, 0.11)), u)
        elif f <= 384:
            u = smoothstep((f - 312) / 32.0)
            cam_obj.location = lerp_vec(Vector((0.05, -0.86, 0.46)), Vector((0.18, -1.02, 0.54)), u)
            cam_target.location = lerp_vec(Vector((-0.02, 0.01, 0.11)), Vector((0.08, 0.02, 0.14)), u)
        elif f <= 492:
            u = smoothstep((f - 384) / 36.0)
            cam_obj.location = lerp_vec(Vector((0.18, -1.02, 0.54)), Vector((0.26, -0.78, 0.38)), u)
            cam_target.location = lerp_vec(Vector((0.08, 0.02, 0.14)), Vector((0.26, -0.01, 0.09)), u)
        else:
            # Clean unobstructed hero close-up of finished Korean Chicken Burger + wide workcell reveal!
            u = smoothstep((f - 492) / 84.0)
            if u < 0.58:
                v = smoothstep(u / 0.58)
                cam_obj.location = lerp_vec(Vector((0.26, -0.78, 0.38)), Vector((0.22, -0.44, 0.18)), v)
                cam_target.location = lerp_vec(Vector((0.26, -0.01, 0.09)), Vector((BURGER_POS.x, BURGER_POS.y, 0.068)), v)
            else:
                v = smoothstep((u - 0.58) / 0.42)
                cam_obj.location = lerp_vec(Vector((0.22, -0.44, 0.18)), Vector((0.32, -1.46, 0.72)), v)
                cam_target.location = lerp_vec(Vector((BURGER_POS.x, BURGER_POS.y, 0.068)), Vector((0.02, 0.00, 0.22)), v)

    return scene, pose_at_frame


def main():
    scene, pose_at_frame = build_scene()

    if DRAFT_STILLS:
        # Render key moments (mapped to 432-frame timeline) to verify framing, lighting, cables, and food looks!
        for f, tag in ((18, "01_workcell"), (225, "03_chicken_glaze"), (396, "04_burger_hero")):
            scene.frame_set(f)
            pose_at_frame(f)
            scene.render.filepath = str(STILLS_DIR / f"{tag}.png")
            bpy.ops.render.render(write_still=True)
            print(f"DRAFT_STILL_DONE {tag} (frame {f})", flush=True)
        return

    if RENDER_ALL:
        for f in range(1, TOTAL_FRAMES + 1):
            scene.frame_set(f)
            pose_at_frame(f)
            scene.render.filepath = str(FRAMES_DIR / f"frame_{f:04d}.png")
            bpy.ops.render.render(write_still=True)
            if f % 48 == 0 or f == TOTAL_FRAMES:
                print(f"RENDER_PROGRESS {f}/{TOTAL_FRAMES} ({round(100*f/TOTAL_FRAMES)}%)", flush=True)
        print("RENDER_ALL_DONE", flush=True)


if __name__ == "__main__":
    main()
