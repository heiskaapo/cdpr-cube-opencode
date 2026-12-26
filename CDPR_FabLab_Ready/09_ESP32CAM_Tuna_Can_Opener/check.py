"""Exact OCCT interference, 0..185 deg peel-sweep, and rim-seating checks for CDPR 04.

Run with:
  uv run --no-project --with build123d python check.py
"""
from itertools import combinations
import build123d as b
from design import SWEEP_MAX, make, peel_kinematics, place


def overlap_vol(a, c):
    bb1, bb2 = a.bounding_box(), c.bounding_box()
    if any(min(u, v) - max(i, j) < 1e-5 for u, v, i, j in zip(bb1.max, bb2.max, bb1.min, bb2.min)):
        return 0.0
    shapes = a.intersect(c)
    if not shapes:
        return 0.0
    solids = shapes.solids() if hasattr(shapes, "solids") else [shapes]
    return sum(abs(s.volume) for s in solids if isinstance(s, b.Solid))


def run_check():
    parts, _, fov_keepout = make()
    issues = []
    tested = 0
    fits = {}

    allow_tuna = {(f"Tie{i}{j}", f"TieClip{i}{j}") for i in range(2) for j in range(2)}
    allow_tuna.update({
        ("Rear", "DeckLock0"), ("Rear", "DeckLock1"),
        ("DockPlate", "DeckLock0"), ("DockPlate", "DeckLock1"),
        ("Deck", "CamClip"),
        ("DockPlate", "HeadLock0"), ("DockPlate", "HeadLock1"),
        ("TunaRimSaddle", "HeadLock0"), ("TunaRimSaddle", "HeadLock1"),
        ("TunaPeelHook", "HubLock"), ("DriveHub", "HubLock"),
    })
    allow_proto = set(allow_tuna)
    allow_proto.update({
        ("ProtoBracket", "HeadLock0"), ("ProtoBracket", "HeadLock1"),
        ("ProtoArm", "HubLock"),
    })

    def test_pair(n1, s1, n2, s2, allow, ctx):
        nonlocal tested
        bb1, bb2 = s1.bounding_box(), s2.bounding_box()
        if any(min(u, v) - max(i, j) < 1e-5 for u, v, i, j in zip(bb1.max, bb2.max, bb1.min, bb2.min)):
            return
        tested += 1
        vol = overlap_vol(s1, s2)
        if vol < 1e-3:
            return
        if (n1, n2) in allow or (n2, n1) in allow:
            key = tuple(sorted((n1, n2)))
            fits[key] = max(fits.get(key, 0.0), round(vol, 4))
            if vol < 12.0:
                return
        issues.append((ctx, n1, n2, round(vol, 4)))
        print("COLLISION:", issues[-1], flush=True)

    # 1. OV2640 downward camera FOV keepout clearance
    for name, (shape, _, _, _, group) in parts.items():
        if name not in ("ESP32_PCB", "ESP32_Shield", "OV2640_Lens"):
            vol = overlap_vol(fov_keepout, shape)
            if vol > 1e-4:
                issues.append(("camera_fov", name, "OV2640_FOV", round(vol, 4)))
                print("CAMERA FOV COLLISION:", name, vol, flush=True)

    # 2. Head 1 (Tuna Opener) sweep 0..185 deg
    tuna_group = {k: v for k, v in parts.items() if v[4] in ("core", "tuna", "ref", "tuna_ref")}
    for deg in [0, 15, 30, 55, 90, 130, 160, 185]:
        posed = {n: place(v[:4], deg) for n, v in tuna_group.items()}
        for n1, n2 in combinations(posed, 2):
            # Ignore TunaPeelHook vs TunaRing/TunaLid (hook drives ring/lid) & TunaCan vs TunaLid/TunaRing (peeling lid!)
            if {n1, n2} & {"TunaLid", "TunaRing"} and ({n1, n2} & {"TunaPeelHook", "TunaCan", "TunaLid", "TunaRing"}):
                if len({n1, n2} - {"TunaPeelHook", "TunaCan", "TunaLid", "TunaRing"}) == 0:
                    continue
            k1, k2 = tuna_group[n1][3], tuna_group[n2][3]
            if deg > 0 and k1 == k2 == "fixed":
                continue
            test_pair(n1, posed[n1], n2, posed[n2], allow_tuna, f"tuna@{deg}deg")
        r_deg, l_deg, p_mm = peel_kinematics(deg)
        print(f"Tuna sweep {deg:3d} deg -> ring {r_deg:4.0f} deg, lid peel {l_deg:5.1f} deg ({p_mm:4.1f} mm)", flush=True)

    # 3. Verify 4-quadrant Ø85.5 mm tuna-can chime rim seating (0.1 mm upward test!)
    saddle = parts["TunaRimSaddle"][0]
    can_up = b.Pos(0, 0, 0.1) * parts["TunaCan"][0]
    contact_vol = overlap_vol(saddle, can_up)
    assert contact_vol > 8.0, f"TunaRimSaddle does not seat squarely on can chime rim ({contact_vol} mm3)"
    inter = saddle.intersect(can_up)
    solids = inter.solids() if hasattr(inter, "solids") else list(inter)
    bb_c = b.Compound(children=list(solids)).bounding_box()
    print(f"Tuna rim saddle contact X=[{bb_c.min.X:.1f}, {bb_c.max.X:.1f}], Y=[{bb_c.min.Y:.1f}, {bb_c.max.Y:.1f}], vol={contact_vol:.1f} mm3", flush=True)
    assert bb_c.min.X < -40.0 and bb_c.max.X > 40.0, "Missing left/right Ø85.5 mm chime rim support!"
    assert bb_c.min.Y < -120.0 and bb_c.max.Y > -75.0, "Missing front/side chime rim support!"

    # 4. Head 2 (Proto Adapter) sweep -45..+45 deg
    proto_group = {k: v for k, v in parts.items() if v[4] in ("core", "proto", "ref")}
    for deg in [-45, 0, 45]:
        posed = {n: place(v[:4], deg) for n, v in proto_group.items()}
        for n1, n2 in combinations(posed, 2):
            k1, k2 = proto_group[n1][3], proto_group[n2][3]
            if deg != 0 and k1 == k2 == "fixed":
                continue
            test_pair(n1, posed[n1], n2, posed[n2], allow_proto, f"proto@{deg}deg")
        print(f"Proto sweep {deg:+3d} deg OK", flush=True)

    print(f"Designed taper fits ({len(fits)} pairs):", fits, flush=True)
    print(f"Exact OCCT pairs tested: {tested}", flush=True)
    assert not issues, f"Found {len(issues)} collisions: {issues[:8]}"
    print("ALL OCCT CHECKS PASSED", flush=True)


if __name__ == "__main__":
    run_check()
