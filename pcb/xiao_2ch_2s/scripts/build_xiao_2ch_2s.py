"""Generate the native KiCad 10.0 project for the Easy-Solder CDPR Cube Modular
2-Channel Seeed XIAO RP2040 + 2x TMC2208 Double-Sided FR2 THT Unit
(82.0 x 54.0 mm, 4,428 mm^2, F.Cu + B.Cu, 0 wire jumpers, 14 oversized
hand-solderable 2.60/0.90 mm wire-vias).

Redesigned with oversized hand-solderable THT pads (3.20x1.95 mm elongated ovals
on 2.54 mm headers, 2.8 mm round pads on passives, 2.6x3.0 mm ovals on
electrolytics, 3.6 mm pads on the 12 V terminal block, 2.60/0.90 mm wire-vias)
and wide traces (1.00 mm logic, 1.20 mm +3V3, 1.60 mm motor coils, 2.20 mm VMOT,
1.40-2.00 mm Star GND) while staying well inside Aalto FabLab's <95x70 mm FR2
safe window.

Four identical units plug into a 4-port laptop USB hub to drive all 8 CDPR
motors (2 motors per XIAO RP2040), matching stepper_control/stepper_control.ino:
  M1 (A1, right): STEP=D1, DIR=D2, EN=D0
  M2 (A2, left):  STEP=D8, DIR=D7, EN=D9

Uses mirrored top-side components-up TMC2208 StepStick footprints
(TMC2208_StepStick_DIP16_CompUp, 12.70 mm row pitch, clockwise 1->16 from top).
FabLab non-PTH safety: ZERO F.Cu tracks terminate on any shrouded component pad;
all layer transitions use open 2.60/0.90 mm wire-vias soldered flush first.

Run with:
    python pcb/xiao_2ch_2s/scripts/build_xiao_2ch_2s.py
"""

from __future__ import annotations

import json
import math
import pathlib
import re
import sys
import uuid

ROOT = pathlib.Path(__file__).resolve().parent.parent
KICAD_DIR = ROOT / "kicad"
FP_DIR = KICAD_DIR / "parts.pretty"
REF_DIR = ROOT.parent / "xiao_2ch_1s" / "kicad"

BOARD_W = 82.0
BOARD_H = 54.0
CHAMFER = 2.5

_NS = uuid.UUID("c29f8e1a-4b7d-4e52-a910-8f3c6d2b4e77")


def uid(key: str) -> str:
    return str(uuid.uuid5(_NS, key))


# ---------------------------------------------------------------------------
# Import identical oversized THT footprints & symbols from xiao_2ch_1s builder
# ---------------------------------------------------------------------------
sys.path.insert(0, str(ROOT.parent / "xiao_2ch_1s" / "scripts"))
import build_xiao_2ch_1s as b1s  # noqa: E402


def setup_project_files() -> None:
    KICAD_DIR.mkdir(parents=True, exist_ok=True)
    FP_DIR.mkdir(parents=True, exist_ok=True)
    for old in FP_DIR.glob("*.kicad_mod"):
        old.unlink()

    (FP_DIR / "TMC2208_StepStick_DIP16_CompUp.kicad_mod").write_text(b1s.TMC2208_COMPUP_MOD, encoding="utf-8")
    (FP_DIR / "Seeed_XIAO_DIP14.kicad_mod").write_text(b1s.SEEED_XIAO_MOD, encoding="utf-8")
    (FP_DIR / "Conn_1x04_P2.54mm.kicad_mod").write_text(b1s.CONN_1X04_MOD, encoding="utf-8")
    (FP_DIR / "TerminalBlock_1x02_P5.00mm.kicad_mod").write_text(b1s.TERMINAL_1X02_MOD, encoding="utf-8")
    (FP_DIR / "CP_Radial_D8.0mm_P3.50mm.kicad_mod").write_text(b1s.CP_RADIAL_MOD, encoding="utf-8")
    (FP_DIR / "C_Disc_D5.0mm_P5.08mm.kicad_mod").write_text(b1s.C_DISC_MOD, encoding="utf-8")
    (FP_DIR / "R_Axial_DIN0207_P10.16mm.kicad_mod").write_text(b1s.make_resistor_mod(10.16), encoding="utf-8")
    (FP_DIR / "MountingHole_3.2mm_M3.kicad_mod").write_text(b1s.MOUNTING_HOLE_MOD, encoding="utf-8")

    (KICAD_DIR / "parts.kicad_sym").write_text(b1s.PARTS_SYM, encoding="utf-8")
    (KICAD_DIR / "fp-lib-table").write_text(
        '(fp_lib_table\n  (version 7)\n  (lib (name "parts")(type "KiCad")(uri "${KIPRJMOD}/parts.pretty")(options "")(descr ""))\n)\n',
        encoding="utf-8",
    )
    (KICAD_DIR / "sym-lib-table").write_text(
        '(sym_lib_table\n  (version 7)\n  (lib (name "parts")(type "KiCad")(uri "${KIPRJMOD}/parts.kicad_sym")(options "")(descr ""))\n)\n',
        encoding="utf-8",
    )

    pro = json.loads((REF_DIR / "cdpr_xiao_2ch_1s.kicad_pro").read_text(encoding="utf-8"))
    pro["meta"]["filename"] = "cdpr_xiao_2ch_2s.kicad_pro"
    pro["net_settings"]["netclass_patterns"] = [
        {"netclass": "Power", "pattern": "VMOT"},
        {"netclass": "Power", "pattern": "GND"},
        {"netclass": "Power", "pattern": "M*_1*"},
        {"netclass": "Power", "pattern": "M*_2*"},
        {"netclass": "LogicPower", "pattern": "+3V3*"},
    ]
    (KICAD_DIR / "cdpr_xiao_2ch_2s.kicad_pro").write_text(json.dumps(pro, indent=2) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# Component Placement (82.0 x 54.0 mm, 3-column layout with wide slots)
# ---------------------------------------------------------------------------
COMPONENTS: list[dict] = []


def add_comp(
    ref: str,
    sym: str,
    val: str,
    fp: str,
    x: float,
    y: float,
    rot: float,
    pins: dict[str, str],
    ref_offset: tuple[float, float] | None = None,
    hide_ref: bool = False,
) -> None:
    COMPONENTS.append(
        {
            "ref": ref,
            "sym": sym,
            "val": val,
            "fp": fp,
            "x": x,
            "y": y,
            "rot": rot,
            "pins": pins,
            "ref_offset": ref_offset,
            "hide_ref": hide_ref,
        }
    )


def build_netlist_and_placement() -> None:
    COMPONENTS.clear()

    # 4x M3 corner mounting holes (74.4 x 46.4 mm pitch)
    for ref, (hx, hy) in [
        ("H1", (3.8, 3.8)),
        ("H2", (78.2, 3.8)),
        ("H3", (3.8, 50.2)),
        ("H4", (78.2, 50.2)),
    ]:
        add_comp(ref, "MountingHole", "M3", "parts:MountingHole_3.2mm_M3", hx, hy, 0, {}, hide_ref=True)

    # Center Column (x = 41.0): J3 (12V) -> R2 -> C5 + R1 -> U1 (XIAO RP2040)
    add_comp("J3", "Conn_01x02_Power", "VMOT_12V", "parts:TerminalBlock_1x02_P5.00mm", 41.0, 6.8, 0, {"1": "VMOT", "2": "GND"}, hide_ref=True)
    add_comp("R2", "R", "10k", "parts:R_Axial_DIN0207_P10.16mm", 34.5, 15.0, 0, {"1": "M2_EN", "2": "+3V3"}, hide_ref=True)
    add_comp("C5", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 34.2, 22.0, 0, {"1": "+3V3", "2": "GND"}, hide_ref=True)
    add_comp("R1", "R", "10k", "parts:R_Axial_DIN0207_P10.16mm", 45.8, 22.5, 0, {"1": "+3V3", "2": "M1_EN"}, hide_ref=True)

    add_comp(
        "U1",
        "Seeed_XIAO",
        "XIAO_RP2040",
        "parts:Seeed_XIAO_DIP14",
        41.0,
        42.0,
        180,
        {
            "1": "M1_EN",
            "2": "M1_STEP",
            "3": "M1_DIR",
            "8": "M2_DIR",
            "9": "M2_STEP",
            "10": "M2_EN",
            "12": "+3V3",
            "13": "GND",
        },
        ref_offset=(0.0, 8.2),
    )

    # Left Column: A2 (rot=180, Comp-Up), J2 (rot=90, left edge), C2 (100uF top), C4 (100nF bottom)
    add_comp(
        "A2",
        "TMC2208_StepStick",
        "TMC2208_M2",
        "parts:TMC2208_StepStick_DIP16_CompUp",
        16.0,
        28.0,
        180,
        {
            "1": "M2_EN",
            "2": "GND",
            "3": "GND",
            "7": "M2_STEP",
            "8": "M2_DIR",
            "9": "GND",
            "10": "+3V3",
            "11": "M2_1B",
            "12": "M2_1A",
            "13": "M2_2A",
            "14": "M2_2B",
            "15": "GND",
            "16": "VMOT",
        },
        hide_ref=True,
    )
    add_comp("J2", "Conn_01x04", "M2_MOTOR", "parts:Conn_1x04_P2.54mm", 3.4, 28.0, 90, {"1": "M2_1B", "2": "M2_1A", "3": "M2_2A", "4": "M2_2B"}, hide_ref=True)
    add_comp("C2", "C_Polarized", "100uF_35V", "parts:CP_Radial_D8.0mm_P3.50mm", 16.0, 8.2, 0, {"1": "VMOT", "2": "GND"}, hide_ref=True)
    add_comp("C4", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 16.0, 46.8, 0, {"1": "+3V3", "2": "GND"}, hide_ref=True)

    # Right Column: A1 (rot=0, Comp-Up), J1 (rot=270, right edge), C3 (100nF top), C1 (100uF bottom)
    add_comp(
        "A1",
        "TMC2208_StepStick",
        "TMC2208_M1",
        "parts:TMC2208_StepStick_DIP16_CompUp",
        66.0,
        26.0,
        0,
        {
            "1": "M1_EN",
            "2": "GND",
            "3": "GND",
            "7": "M1_STEP",
            "8": "M1_DIR",
            "9": "GND",
            "10": "+3V3",
            "11": "M1_1B",
            "12": "M1_1A",
            "13": "M1_2A",
            "14": "M1_2B",
            "15": "GND",
            "16": "VMOT",
        },
        hide_ref=True,
    )
    add_comp("J1", "Conn_01x04", "M1_MOTOR", "parts:Conn_1x04_P2.54mm", 78.6, 26.0, 270, {"1": "M1_1B", "2": "M1_1A", "3": "M1_2A", "4": "M1_2B"}, hide_ref=True)
    add_comp("C3", "C", "100nF", "parts:C_Disc_D5.0mm_P5.08mm", 69.8, 8.5, 0, {"1": "+3V3", "2": "GND"}, hide_ref=True)
    add_comp("C1", "C_Polarized", "100uF_35V", "parts:CP_Radial_D8.0mm_P3.50mm", 66.0, 46.5, 180, {"1": "VMOT", "2": "GND"}, hide_ref=True)


def load_fp_pads(fp_name: str) -> dict[str, tuple[float, float]]:
    mod = fp_name.split(":", 1)[1]
    txt = (FP_DIR / f"{mod}.kicad_mod").read_text(encoding="utf-8")
    pads: dict[str, tuple[float, float]] = {}
    for m in re.finditer(r'\(pad\s+"([^"]*)"\s+\S+\s+\S+\s+\(at\s+([-\d.]+)\s+([-\d.]+)', txt):
        if m.group(1):
            pads[m.group(1)] = (float(m.group(2)), float(m.group(3)))
    return pads


def pad_world(ref: str, pin: str) -> tuple[float, float]:
    comp = next(c for c in COMPONENTS if c["ref"] == ref)
    lx, ly = load_fp_pads(comp["fp"])[str(pin)]
    rad = math.radians(comp["rot"])
    wx = comp["x"] + lx * math.cos(rad) + ly * math.sin(rad)
    wy = comp["y"] - lx * math.sin(rad) + ly * math.cos(rad)
    return round(wx, 4), round(wy, 4)


# ---------------------------------------------------------------------------
# Schematic Generator (KiCad 10.0, 0 ERC errors/warnings, 0 jumpers)
# ---------------------------------------------------------------------------
def write_schematic() -> None:
    root_uuid = uid("sch_root")
    lib_text = b1s.PARTS_SYM.strip()
    inner = lib_text[lib_text.find("(symbol ") : -1].strip()
    for sn in [
        "Seeed_XIAO",
        "TMC2208_StepStick",
        "Conn_01x04",
        "Conn_01x02_Power",
        "C_Polarized",
        "C",
        "R",
        "Jumper_0R",
        "MountingHole",
        "PWR_FLAG",
    ]:
        inner = re.sub(rf'\(symbol "{sn}"\n', f'(symbol "parts:{sn}"\n', inner)

    SYM_PINS: dict[str, dict[str, tuple[float, float, int]]] = {
        "Seeed_XIAO": {
            "1": (-12.7, 7.62, 180), "2": (-12.7, 5.08, 180), "3": (-12.7, 2.54, 180), "4": (-12.7, 0.0, 180),
            "5": (-12.7, -2.54, 180), "6": (-12.7, -5.08, 180), "7": (-12.7, -7.62, 180),
            "8": (12.7, -7.62, 0), "9": (12.7, -5.08, 0), "10": (12.7, -2.54, 0), "11": (12.7, 0.0, 0),
            "12": (12.7, 2.54, 0), "13": (12.7, 5.08, 0), "14": (12.7, 7.62, 0),
        },
        "TMC2208_StepStick": {
            "1": (-12.7, 8.89, 180), "2": (-12.7, 6.35, 180), "3": (-12.7, 3.81, 180), "4": (-12.7, 1.27, 180),
            "5": (-12.7, -1.27, 180), "6": (-12.7, -3.81, 180), "7": (-12.7, -6.35, 180), "8": (-12.7, -8.89, 180),
            "9": (12.7, -8.89, 0), "10": (12.7, -6.35, 0), "11": (12.7, -3.81, 0), "12": (12.7, -1.27, 0),
            "13": (12.7, 1.27, 0), "14": (12.7, 3.81, 0), "15": (12.7, 6.35, 0), "16": (12.7, 8.89, 0),
        },
        "Conn_01x04": {"1": (-5.08, 3.81, 180), "2": (-5.08, 1.27, 180), "3": (-5.08, -1.27, 180), "4": (-5.08, -3.81, 180)},
        "Conn_01x02_Power": {"1": (5.08, 1.27, 0), "2": (5.08, -1.27, 0)},
        "C_Polarized": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "C": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "R": {"1": (0.0, 3.81, 90), "2": (0.0, -3.81, 270)},
        "MountingHole": {},
    }

    SCH_POS: dict[str, tuple[float, float]] = {
        "U1": (63.5, 63.5),
        "A2": (152.4, 63.5), "J2": (193.04, 63.5),
        "A1": (241.3, 63.5), "J1": (281.94, 63.5),
        "J3": (45.72, 139.7), "C2": (76.2, 139.7), "C1": (101.6, 139.7),
        "C4": (139.7, 139.7), "C3": (165.1, 139.7), "C5": (190.5, 139.7),
        "R2": (228.6, 139.7), "R1": (254.0, 139.7),
        "H1": (284.48, 132.08), "H2": (304.8, 132.08), "H3": (284.48, 152.4), "H4": (304.8, 152.4),
    }

    lines: list[str] = [
        "(kicad_sch",
        "  (version 20260101)",
        '  (generator "eeschema")',
        '  (generator_version "10.0")',
        f'  (uuid "{root_uuid}")',
        '  (paper "A3")',
        "  (title_block",
        '    (title "CDPR Cube Easy-Solder XIAO RP2040 + 2x TMC2208 Unit (Double-Sided FR2, 82x54mm)")',
        '    (date "2026-12-03")',
        '    (rev "2.0")',
        '    (company "CDPR Cube Project - 4x Units via 4-Port USB Hub = 8 Motors (0 Jumpers, Comp-Up Drivers)")',
        "  )",
        "  (lib_symbols",
        inner,
        "  )",
    ]

    for txt, tx, ty in [
        ("SEEED XIAO RP2040 MCU", 45.72, 33.02),
        ("2x TMC2208 STEPPER DRIVERS (COMPONENTS-UP MIRRORED, 1/8 MICROSTEPPING MS1=MS2=GND)", 132.08, 33.02),
        ("12V VMOT POWER & BULK CAPS", 35.56, 119.38),
        ("3.3V VIO DECOUPLING", 132.08, 119.38),
        ("ACTIVE-LOW EN PULL-UPS", 220.98, 119.38),
        ("MOUNTING HOLES (M3)", 276.86, 119.38),
    ]:
        lines.append(
            f'  (text "{txt}" (exclude_from_sim no) (at {tx:.2f} {ty:.2f} 0) '
            f'(effects (font (size 1.778 1.778) bold) (justify left)) (uuid "{uid("txt_" + txt)}"))'
        )

    for c in COMPONENTS:
        ref = c["ref"]
        sx, sy = SCH_POS[ref]
        su = uid("sch_sym_" + ref)
        sym = c["sym"]
        pin_uuids = "\n".join(f'    (pin "{p}" (uuid "{uid(f"pin_{ref}_{p}")}"))' for p in SYM_PINS[sym])
        y_off = 13.97 if sym in ("TMC2208_StepStick", "Seeed_XIAO") else 5.08
        lines.append(
            f'  (symbol (lib_id "parts:{sym}") (at {sx:.2f} {sy:.2f} 0) (unit 1)\n'
            f'    (in_bom {"no" if sym == "MountingHole" else "yes"}) (on_board yes) (dnp no)\n'
            f'    (uuid "{su}")\n'
            f'    (property "Reference" "{ref}" (at {sx:.2f} {sy - y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Value" "{c["val"]}" (at {sx:.2f} {sy + y_off:.2f} 0) (effects (font (size 1.27 1.27))))\n'
            f'    (property "Footprint" "{c["fp"]}" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f'    (property "Datasheet" "" (at {sx:.2f} {sy:.2f} 0) (effects (font (size 1.27 1.27)) hide))\n'
            f"{pin_uuids}\n"
            f'    (instances (project "cdpr_xiao_2ch_2s" (path "/{root_uuid}" (reference "{ref}") (unit 1))))\n'
            f"  )"
        )
        for pnum, (px, py, pdir) in SYM_PINS[sym].items():
            wx, wy = sx + px, sy - py
            net = c["pins"].get(pnum, "")
            if not net:
                lines.append(f'  (no_connect (at {wx:.2f} {wy:.2f}) (uuid "{uid(f"nc_{ref}_{pnum}")}"))')
            else:
                dx = {0: 5.08, 180: -5.08, 90: 0.0, 270: 0.0}[pdir]
                dy = {0: 0.0, 180: 0.0, 90: -5.08, 270: 5.08}[pdir]
                ex, ey = wx + dx, wy + dy
                lines.append(
                    f'  (wire (pts (xy {wx:.2f} {wy:.2f}) (xy {ex:.2f} {ey:.2f})) '
                    f'(stroke (width 0) (type default)) (uuid "{uid(f"w_{ref}_{pnum}")}"))'
                )
                lrot = 0 if pdir in (0, 180) else 90
                just = "left" if pdir == 0 else ("right" if pdir == 180 else ("left" if pdir == 90 else "right"))
                lines.append(
                    f'  (label "{net}" (at {ex:.2f} {ey:.2f} {lrot}) '
                    f'(effects (font (size 1.143 1.143)) (justify {just} bottom)) (uuid "{uid(f"lbl_{ref}_{pnum}")}"))'
                )

    lines.append('  (sheet_instances (path "/" (page "1")))')
    lines.append(")")
    (KICAD_DIR / "cdpr_xiao_2ch_2s.kicad_sch").write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# Double-Sided Routing (B.Cu for all THT pads + F.Cu bridges via 2.6/0.9mm vias)
# ZERO F.Cu track endpoints on any shrouded component pad!
# ---------------------------------------------------------------------------
def build_tracks_and_vias() -> tuple[list[tuple[str, str, float, list[tuple[float, float]]]], list[tuple[str, float, float]]]:
    tracks: list[tuple[str, str, float, list[tuple[float, float]]]] = []
    vias: list[tuple[str, float, float]] = []

    def tr(layer: str, net: str, w: float, pts: list[tuple[float, float]]) -> None:
        tracks.append((layer, net, w, pts))

    def via(net: str, x: float, y: float) -> tuple[float, float]:
        vias.append((net, x, y))
        return (x, y)

    # 1. 8x Motor Coil tracks (1.60 mm wide, straight horizontal on B.Cu!)
    for aref, jref, ch in [("A2", "J2", 2), ("A1", "J1", 1)]:
        for apin, jpin, suffix in [(11, 1, "1B"), (12, 2, "1A"), (13, 3, "2A"), (14, 4, "2B")]:
            tr("B.Cu", f"M{ch}_{suffix}", 1.60, [pad_world(aref, str(apin)), pad_world(jref, str(jpin))])

    # 2. High-current 12 V VMOT Bus — 100% on B.Cu (ZERO vias on VMOT!)
    j3_1 = pad_world("J3", "1")  # (38.5, 6.8)
    c2_p, a2_v = pad_world("C2", "1"), pad_world("A2", "16")  # (14.25, 8.2), (9.65, 19.11)
    c1_p, a1_v = pad_world("C1", "1"), pad_world("A1", "16")  # (67.75, 46.5), (72.35, 34.89)

    # Top trunk at y=2.2 (2.20 mm): LEFT into C2.1 -> A2.16; RIGHT to x=63.2 -> down A1 center -> C1.1 -> A1.16!
    tr("B.Cu", "VMOT", 2.20, [j3_1, (38.5, 2.2), (14.25, 2.2), c2_p])
    tr("B.Cu", "VMOT", 1.80, [c2_p, (9.65, 12.8), a2_v])
    tr("B.Cu", "VMOT", 2.20, [(38.5, 2.2), (60.2, 2.2), (63.2, 5.2), (63.2, 39.2), (67.75, 43.75), c1_p])
    tr("B.Cu", "VMOT", 1.80, [(67.75, 43.75), (72.35, 39.15), a1_v])

    # 3. Star GND Network (B.Cu solid backbone + F.Cu/B.Cu pours stitched with 2.60/0.90 mm wire-vias)
    j3_2 = pad_world("J3", "2")  # (43.5, 6.8)
    c5_g = pad_world("C5", "2")  # (36.74, 22.0)
    u1_g = pad_world("U1", "13")  # (33.38, 47.08)
    c2_g = pad_world("C2", "2")  # (17.75, 8.2)
    c4_g = pad_world("C4", "2")  # (18.54, 46.8)
    c3_g = pad_world("C3", "2")  # (72.34, 8.5)
    c1_g = pad_world("C1", "2")  # (64.25, 46.5)

    a2_gm, a2_gl, a2_ms1, a2_ms2 = [pad_world("A2", p) for p in ("15", "9", "2", "3")]
    a1_gm, a1_gl, a1_ms1, a1_ms2 = [pad_world("A1", p) for p in ("15", "9", "2", "3")]

    # Center GND spine (J3.2 -> v_gnd_j3; C2.2 -> J3.2 along y=11.0; C5.2 -> v_gnd_u1 -> U1.13 -> C4.2)
    v_gnd_j3 = via("GND", 49.0, 6.8)
    v_gnd_u1 = via("GND", 40.4, 35.0)
    tr("B.Cu", "GND", 2.00, [j3_2, v_gnd_j3])
    tr("B.Cu", "GND", 1.60, [c5_g, (36.74, 23.6), (40.4, 27.26), v_gnd_u1, (40.4, 47.08), u1_g])
    tr("B.Cu", "GND", 1.40, [u1_g, (25.5, 47.08), (25.22, 46.8), c4_g])

    # Left driver A2 vertical Star GND spine (C2.2 -> down A2 center x=16.0 -> A2.15/2/3/9 -> C4.2)
    v_gnd_a2 = via("GND", 16.0, 26.0)
    tr("B.Cu", "GND", 1.60, [c2_g, (17.75, 11.5), (16.0, 13.25), v_gnd_a2, (16.0, 44.26), c4_g])
    tr("B.Cu", "GND", 1.60, [a2_gm, (16.0, a2_gm[1])])
    tr("B.Cu", "GND", 1.40, [a2_ms1, (16.0, a2_ms1[1])])
    tr("B.Cu", "GND", 1.40, [a2_ms2, (16.0, a2_ms2[1])])
    tr("B.Cu", "GND", 1.40, [a2_gl, (16.0, a2_gl[1])])
    # Tie C2.2 RIGHT to J3.2 GND cleanly along y=11.0 (below J3, above R2!)
    tr("B.Cu", "GND", 1.60, [(17.75, 11.0), (43.5, 11.0), j3_2])

    # Right driver A1 GND connections (stitched firmly into F.Cu + B.Cu pours via open 2.60/0.90 mm vias!)
    v_gnd_a1t = via("GND", 72.35, 13.0)
    tr("B.Cu", "GND", 1.40, [c3_g, (72.35, 8.51), v_gnd_a1t, a1_gl])
    v_gnd_a1ms = via("GND", 55.8, 31.08)
    tr("B.Cu", "GND", 1.40, [a1_ms2, (55.8, a1_ms2[1]), v_gnd_a1ms, (55.8, a1_ms1[1]), a1_ms1])
    v_gnd_a1m = via("GND", 68.0, 32.35)
    tr("B.Cu", "GND", 1.60, [a1_gm, v_gnd_a1m])
    # Tie C1.2 cleanly along bottom edge y=52.2 to center GND spine (well clear of M1_EN at y=49.62!)
    tr("B.Cu", "GND", 1.40, [c1_g, (64.25, 52.2), (40.4, 52.2), (40.4, 47.08)])

    # 4. 3.3 V Logic Power (+3V3, 1.20 mm wide!) — F.Cu distribution bus between 4 open 2.60/0.90 mm wire-vias!
    u1_3v3 = pad_world("U1", "12")  # (33.38, 44.54)
    c5_3v3 = pad_world("C5", "1")   # (31.66, 22.0)
    r2_2 = pad_world("R2", "2")     # (39.58, 15.0)
    r1_1 = pad_world("R1", "1")     # (40.72, 22.5)
    c4_1, a2_vio = pad_world("C4", "1"), pad_world("A2", "10")  # (13.46, 46.8), (9.65, 34.35)
    c3_1, a1_vio = pad_world("C3", "1"), pad_world("A1", "10")  # (67.26, 8.5), (72.35, 19.65)

    v_3v3_u1 = via("+3V3", 36.8, 44.54)
    v_3v3_c5 = via("+3V3", 34.0, 18.2)
    v_3v3_a2 = via("+3V3", 9.65, 42.5)
    v_3v3_a1 = via("+3V3", 67.26, 14.5)

    # B.Cu local connections from each via to its pads
    tr("B.Cu", "+3V3", 1.20, [u1_3v3, v_3v3_u1])
    tr("B.Cu", "+3V3", 1.20, [c5_3v3, (31.66, 19.4), (32.86, 18.2), v_3v3_c5, (37.2, 15.0), r2_2])
    tr("B.Cu", "+3V3", 1.20, [r2_2, (40.72, 16.14), r1_1])
    # C4.1 -> v_3v3_a2 -> LEFT outside A2.9 along x=5.4 -> UP to A2.10 (zero crossing with A2.9 GND!)
    tr("B.Cu", "+3V3", 1.20, [c4_1, (12.0, 46.8), (9.65, 44.45), v_3v3_a2, (5.4, 42.5), (5.4, 34.35), a2_vio])
    tr("B.Cu", "+3V3", 1.20, [c3_1, v_3v3_a1, (67.26, 17.6), (69.31, 19.65), a1_vio])

    # F.Cu +3V3 backbone connecting the 4 open vias cleanly (stays clear of U1 pads up to y=31.0 and clear of C5.2!)
    tr("F.Cu", "+3V3", 1.20, [v_3v3_u1, (36.8, 31.0), (34.0, 28.2), v_3v3_c5])
    tr("F.Cu", "+3V3", 1.20, [v_3v3_u1, (36.8, 51.8), (11.5, 51.8), (9.65, 49.95), v_3v3_a2])
    tr("F.Cu", "+3V3", 1.20, [v_3v3_c5, (34.0, 11.4), (64.16, 11.4), v_3v3_a1])

    # 5. Motor 2 Logic (1.00 mm wide! U1 left col -> A2 right col)
    u1_d7, a2_dir = pad_world("U1", "8"), pad_world("A2", "8")   # (33.38, 34.38) -> (22.35, 36.89)
    u1_d8, a2_stp = pad_world("U1", "9"), pad_world("A2", "7")   # (33.38, 36.92) -> (22.35, 34.35)
    u1_d9, a2_en = pad_world("U1", "10"), pad_world("A2", "1")   # (33.38, 39.46) -> (22.35, 19.11)
    r2_1 = pad_world("R2", "1")                                   # (29.42, 15.0)

    # M2_EN: 100% B.Cu (goes RIGHT into U1 corridor x=36.3 -> UP to y=27.6 -> LEFT to x=26.2 -> A2.1 & R2.1)
    tr("B.Cu", "M2_EN", 1.00, [u1_d9, (36.3, 39.46), (36.3, 27.6), (26.2, 27.6), (26.2, 18.22), r2_1])
    tr("B.Cu", "M2_EN", 1.00, [(26.2, 19.11), a2_en])
    # M2_STEP: 100% B.Cu straight through wide slot x=27.2 between U1 and A2!
    tr("B.Cu", "M2_STEP", 1.00, [u1_d8, (27.2, 36.92), (27.2, 34.35), a2_stp])
    # M2_DIR: hops cleanly on F.Cu down the pad-free slot x=27.8 -> BELOW A2.8 (y=41.5) — ZERO pads crossed!
    v_m2d_1 = via("M2_DIR", 30.8, 30.8)
    v_m2d_2 = via("M2_DIR", 22.35, 41.5)
    tr("B.Cu", "M2_DIR", 1.00, [u1_d7, (33.38, 33.38), v_m2d_1])
    tr("F.Cu", "M2_DIR", 1.00, [v_m2d_1, (27.8, 33.8), (27.8, 38.8), (25.1, 41.5), v_m2d_2])
    tr("B.Cu", "M2_DIR", 1.00, [v_m2d_2, a2_dir])

    # 6. Motor 1 Logic (1.00 mm wide! U1 right col -> A1 left col)
    u1_d2, a1_dir = pad_world("U1", "3"), pad_world("A1", "8")   # (48.62, 44.54) -> (59.65, 17.11)
    u1_d1, a1_stp = pad_world("U1", "2"), pad_world("A1", "7")   # (48.62, 47.08) -> (59.65, 19.65)
    u1_d0, a1_en = pad_world("U1", "1"), pad_world("A1", "1")    # (48.62, 49.62) -> (59.65, 34.89)
    r1_2 = pad_world("R1", "2")                                   # (50.88, 22.5)

    # M1_DIR: 100% B.Cu inside U1 corridor (x=44.0) -> UP to y=17.11 (above R1!) -> RIGHT to A1.8!
    tr("B.Cu", "M1_DIR", 1.00, [u1_d2, (44.0, 44.54), (44.0, 17.11), a1_dir])
    # M1_STEP: 100% B.Cu straight up wide slot x=53.3 between R1.2/U1 and v_gnd_a1ms/A1 -> A1.7!
    tr("B.Cu", "M1_STEP", 1.00, [u1_d1, (53.3, 47.08), (53.3, 19.65), a1_stp])
    # M1_EN: U1.1 -> A1.1 on B.Cu, plus R1.2 -> U1.1 via 2 open vias inside U1 corridor on F.Cu (ZERO pads crossed!)
    tr("B.Cu", "M1_EN", 1.00, [u1_d0, (59.65, 49.62), a1_en])
    v_m1e_1 = via("M1_EN", 47.8, 27.2)
    v_m1e_2 = via("M1_EN", 44.2, 49.62)
    tr("B.Cu", "M1_EN", 1.00, [r1_2, (50.88, 24.12), v_m1e_1])
    tr("F.Cu", "M1_EN", 1.00, [v_m1e_1, (44.2, 30.8), v_m1e_2])
    tr("B.Cu", "M1_EN", 1.00, [v_m1e_2, u1_d0])

    return tracks, vias


def embed_footprint(comp: dict, net_id: dict[str, int]) -> str:
    mod = comp["fp"].split(":", 1)[1]
    raw = (FP_DIR / f"{mod}.kicad_mod").read_text(encoding="utf-8")
    lines = raw.strip().splitlines()
    out = [
        f'  (footprint "{comp["fp"]}"',
        '    (layer "F.Cu")',
        f'    (uuid "{uid("fp_" + comp["ref"])}")',
        f'    (at {comp["x"]:.4f} {comp["y"]:.4f}' + (f' {comp["rot"]:.0f}' if comp["rot"] else "") + ")",
    ]
    ref_off = comp["ref_offset"]
    for line in lines[1:-1]:
        s = line.strip()
        if s.startswith(("(version ", "(generator ", "(generator_version ", '(layer "F.Cu")')):
            continue
        if s.startswith('(property "Reference"'):
            rx, ry = ref_off if ref_off else (0.0, -2.5)
            hide_s = " (hide yes)" if comp["hide_ref"] else ""
            out.append(
                f'    (property "Reference" "{comp["ref"]}" (at {rx:.2f} {ry:.2f} {comp["rot"]:.0f}) '
                f'(layer "F.SilkS"){hide_s} (uuid "{uid("ref_" + comp["ref"])}") '
                f'(effects (font (size 1 1) (thickness 0.15))))'
            )
            continue
        if s.startswith('(property "Value"'):
            out.append(
                f'    (property "Value" "{comp["val"]}" (at 0 0 {comp["rot"]:.0f}) '
                f'(layer "F.Fab") (hide yes) (uuid "{uid("val_" + comp["ref"])}") '
                f'(effects (font (size 1 1) (thickness 0.15))))'
            )
            continue
        if s.startswith("(pad "):
            m = re.match(r'\(pad\s+"([^"]*)"(.*)\)$', s)
            assert m
            pnum, rest = m.group(1), m.group(2)
            if comp["rot"]:
                rest = re.sub(
                    r'\(at\s+([-\d.]+)\s+([-\d.]+)\)',
                    rf'(at \1 \2 {comp["rot"]:.0f})',
                    rest,
                    count=1,
                )
            net_str = ""
            if pnum:
                nname = comp["pins"].get(pnum, "")
                if nname:
                    net_str = f' (net {net_id[nname]} "{nname}")'
            out.append(f'    (pad "{pnum}"{rest}{net_str} (uuid "{uid("pad_" + comp["ref"] + "_" + pnum)}"))')
            continue
        out.append("  " + line)
    out.append("  )")
    return "\n".join(out)


def write_pcb() -> None:
    all_nets = sorted({n for c in COMPONENTS for n in c["pins"].values() if n})
    sorted_nets = [""] + all_nets
    net_id = {n: i for i, n in enumerate(sorted_nets)}

    tracks, vias = build_tracks_and_vias()
    for _, n, _, _ in tracks:
        assert n in net_id, f"Track net {n} not in schematic nets!"
    for n, _, _ in vias:
        assert n in net_id, f"Via net {n} not in schematic nets!"

    ref_pcb = (REF_DIR / "cdpr_xiao_2ch_1s.kicad_pcb").read_text(encoding="utf-8")
    header = ref_pcb[: ref_pcb.index("\t(footprint ")]

    lines = [header]
    for i, n in enumerate(sorted_nets):
        lines.append(f'  (net {i} "{n}")')
    for c in COMPONENTS:
        lines.append(embed_footprint(c, net_id))

    c, w, h = CHAMFER, BOARD_W, BOARD_H
    outline = [(c, 0), (w - c, 0), (w, c), (w, h - c), (w - c, h), (c, h), (0, h - c), (0, c)]
    for i in range(len(outline)):
        p0, p1 = outline[i], outline[(i + 1) % len(outline)]
        lines.append(
            f'  (gr_line (start {p0[0]:.3f} {p0[1]:.3f}) (end {p1[0]:.3f} {p1[1]:.3f}) '
            f'(stroke (width 0.1) (type default)) (layer "Edge.Cuts") (uuid "{uid(f"edge_{i}")}"))'
        )

    silk_texts = [
        ("XIAO+2xTMC 2S", 16.0, 52.4, 0.9, 0),
        ("COMP-UP", 66.0, 1.6, 0.9, 0),
    ]
    for txt, tx, ty, sz, rot in silk_texts:
        lines.append(
            f'  (gr_text "{txt}" (at {tx:.2f} {ty:.2f} {rot}) (layer "F.SilkS") '
            f'(uuid "{uid("silk_" + txt)}") (effects (font (size {sz} {sz}) (thickness 0.15))))'
        )

    seg_idx = 0
    for layer, net, width, pts in tracks:
        nid = net_id[net]
        for a, b in zip(pts, pts[1:]):
            if math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-4:
                continue
            lines.append(
                f'  (segment (start {a[0]:.4f} {a[1]:.4f}) (end {b[0]:.4f} {b[1]:.4f}) '
                f'(width {width:.2f}) (layer "{layer}") (net {nid}) (uuid "{uid(f"seg_{seg_idx}")}"))'
            )
            seg_idx += 1

    # Oversized hand-solderable 2.60/0.90 mm wire-vias (0.85 mm annular ring!)
    for idx, (net, vx, vy) in enumerate(vias):
        lines.append(
            f'  (via (at {vx:.4f} {vy:.4f}) (size 2.60) (drill 0.9) (layers "F.Cu" "B.Cu") '
            f'(net {net_id[net]}) (uuid "{uid(f"via_{idx}")}"))'
        )

    # Dual-sided GND pours (F.Cu + B.Cu, island_removal_mode 0, 0.70 mm thermal spokes)
    m, cm = 0.7, 3.3
    zpts = [(cm, m), (w - cm, m), (w - m, cm), (w - m, h - cm), (w - cm, h - m), (cm, h - m), (m, h - cm), (m, cm)]
    pts_str = " ".join(f"(xy {x:.2f} {y:.2f})" for x, y in zpts)
    for zlay in ("F.Cu", "B.Cu"):
        lines.append(
            f'  (zone (net {net_id["GND"]}) (net_name "GND") (layer "{zlay}") (uuid "{uid("zone_" + zlay)}")\n'
            f'    (hatch edge 0.5)\n'
            f'    (connect_pads (clearance 0.55))\n'
            f'    (min_thickness 0.45)\n'
            f'    (filled_areas_thickness no)\n'
            f'    (fill yes (thermal_gap 0.55) (thermal_bridge_width 0.70) (island_removal_mode 0))\n'
            f'    (polygon (pts {pts_str}))\n'
            f'  )'
        )

    lines.append(")")
    (KICAD_DIR / "cdpr_xiao_2ch_2s.kicad_pcb").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    setup_project_files()
    build_netlist_and_placement()
    write_schematic()
    write_pcb()
    print(f"Wrote easy-solder 2-sided KiCad 10.0 project ({BOARD_W}x{BOARD_H} mm, 0 jumpers) to {KICAD_DIR}")


if __name__ == "__main__":
    main()
