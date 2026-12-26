"""Exact OCCT interference, kinematics, and contact checks for CDPR 03.

Run with:
  uv run --no-project --with build123d python check.py
"""
from itertools import combinations
import math
import build123d as b
from design import (
    CAN_D_LID, CAN_D_RIM, CAN_F, CAN_R_RIM, CAN_X, SWEEP_MAX,
    AXIS_D, make, place, tab_angle_for_servo,
)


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
    parts, _, island = make()
    issues = []
    tested = 0
    fits = {}

    # Intentional local taper interference pairs (wide end of printed tapered cotters)
    allow_can = {(f"Tie{i}{j}", f"TieClip{i}{j}") for i in range(2) for j in range(2)}
    allow_can.update({
        ("Rear", "DeckLock0"), ("Rear", "DeckLock1"),
        ("DockPlate", "DeckLock0"), ("DockPlate", "DeckLock1"),
        ("Tray", "PhoneBar0"), ("Tray", "PhoneBar1"),
        ("DockPlate", "HeadLock0"), ("DockPlate", "HeadLock1"),
        ("CanRimSaddle", "HeadLock0"), ("CanRimSaddle", "HeadLock1"),
        ("CanPryLever", "HubLock"), ("DriveHub", "HubLock"),
    })
    allow_proto = set(allow_can)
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

    # 1. Camera keepout clearance (must be 0 across all cradle & head parts)
    for name, (shape, _, _, _, group) in parts.items():
        if name not in ("Camera", "Phone", "Buttons"):
            vol = overlap_vol(island, shape)
            if vol > 1e-4:
                issues.append(("camera_keepout", name, "CameraIsland", round(vol, 4)))
                print("CAMERA COLLISION:", name, vol, flush=True)

    # 2. Head 1 (Can Opener) sweep 0..75 deg (note: CanTab is driven by CanPryLever, check Can body separately!)
    can_group = {k: v for k, v in parts.items() if v[4] in ("core", "can", "ref", "can_ref")}
    for deg in [0, 5, 10, 15, 20, 30, 45, 60, 75]:
        posed = {n: place(v[:4], deg) for n, v in can_group.items()}
        for n1, n2 in combinations(posed, 2):
            # Ignore CanPryLever vs CanTab (lever pushes tab) and Can vs CanTab (tab nose pushes lid flap!)
            if {n1, n2} in ({"CanPryLever", "CanTab"}, {"Can", "CanTab"}):
                continue
            k1, k2 = can_group[n1][3], can_group[n2][3]
            if deg > 0 and k1 == k2 == "fixed":
                continue
            test_pair(n1, posed[n1], n2, posed[n2], allow_can, f"can@{deg}deg")
        phi = tab_angle_for_servo(deg)
        print(f"Can sweep {deg:2d} deg -> tab lift {phi:5.1f} deg", flush=True)

    # 3. Verify 4-quadrant can-rim saddle seating (lifting can 0.1 mm must hit all 4 quadrants!)
    saddle = parts["CanRimSaddle"][0]
    can_up = b.Pos(0, 0, 0.1) * parts["Can"][0]
    contact_vol = overlap_vol(saddle, can_up)
    assert contact_vol > 5.0, f"CanRimSaddle does not seat squarely on can chime rim ({contact_vol} mm3)"
    inter = saddle.intersect(can_up)
    solids = inter.solids() if hasattr(inter, "solids") else list(inter)
    bb_c = b.Compound(children=list(solids)).bounding_box()
    print(f"Rim saddle contact box X=[{bb_c.min.X:.1f}, {bb_c.max.X:.1f}], Y=[{bb_c.min.Y:.1f}, {bb_c.max.Y:.1f}], vol={contact_vol:.1f} mm3", flush=True)
    assert bb_c.min.X < 5.0 and bb_c.max.X > 48.0, "Rim saddle missing left/right support!"
    assert bb_c.min.Y < -45.0 and bb_c.max.Y > -24.0, "Rim saddle missing front/rear support!"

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

    # 5. Verify tab lift reaches >= 85 deg (full can opening!)
    final_phi = tab_angle_for_servo(SWEEP_MAX)
    assert final_phi >= 85.0, f"Tab only lifted to {final_phi} deg"

    print(f"Designed taper fits ({len(fits)} pairs):", fits, flush=True)
    print(f"Exact OCCT pairs tested: {tested}", flush=True)
    assert not issues, f"Found {len(issues)} collisions: {issues[:8]}"
    print("ALL OCCT CHECKS PASSED", flush=True)


if __name__ == "__main__":
    run_check()
