"""Exact OCCT interference checks on the assembled solids. Run with cad run check.py."""
from design import *
from itertools import combinations

def check():
    parts,_,island=make()
    issues=[]
    count=0
    fits={}
    def test(name,a,label,c):
        nonlocal count
        bounds1,bounds2=a.bounding_box(),c.bounding_box()
        if any(min(u,v)-max(i,j)<1e-5 for u,v,i,j in
               zip(bounds1.max,bounds2.max,bounds1.min,bounds2.min)):
            return
        count+=1
        shapes=a.intersect(c)
        vol=sum(abs(s.volume) for s in shapes or [] if isinstance(s,b.Solid) or s.solids())
        if vol<1e-4:
            return
        # The taper only interferes near the wide end of the printed cotters.
        if (name,label) in allow or (label,name) in allow:
            fits[(name,label)]=round(vol,4)
            if vol<6:
                return
        issues.append((name,label,round(vol,4),round(travel,3)))
        print('Collision',issues[-1],flush=True)

    allow={(f'Tie{i}{j}',f'Clip{i}{j}') for i in range(2) for j in range(2)}
    allow.update({('Rear','Pin0'),('Rear','Pin1'),('Tray','Bar0'),('Tray','Bar1'),
                  ('Upper','JawKey1'),('Lower','JawKey0')})
    travel=0
    for name,(a,_,_,kind) in parts.items():
        if name not in ('Camera','Phone'):
            test('Camera clearance',island,name,a)
    for i in [0,-9,9]+[v for v in range(-8,9) if v]:
        travel=i
        posed={name:place(part,i) for name,part in parts.items()}
        for name,label in combinations(posed,2):
            k1,k2=parts[name][-1],parts[label][-1]
            if i and k1==k2:
                continue
            if abs(i) not in [0,9] and 'turn' not in (k1,k2):
                continue
            test(name,posed[name],label,posed[label])
        assert abs(posed['Right'].bounding_box().min.X-posed['Left'].bounding_box().max.X-(19+2*i))<1e-4
        pin=b.Pos(0,-25,-22)*b.Sphere(.01)
        assert abs(place((pin,'',(),'turn'),i).bounding_box().center().X-i)<1e-5
        print('Sweep',i,flush=True)
    for size in (4,12,20,35):
        travel=(size-19)/2
        block=plate(0,76,size,19,33,46)
        for name,item in parts.items():
            test('Block',block,name,place(item,travel))
        for name in ['Left','Right']:
            # 3 mm overlap on either side would constitute a false-positive
            # collision. A 0.02 mm wider test object must touch both flats.
            touching=plate(0,76,size+.02,19,33,46).intersect(place(parts[name],travel))
            assert sum(p.volume for p in touching or [])>.5
    for diameter in (6,8):
        gap=diameter*math.hypot(3,2.5)/3-5
        travel=(gap-19)/2
        rod=round_hole(0,75,diameter/2,24,55)
        for name,item in parts.items():
            test('Rod',rod,name,place(item,travel))
        for name in ['Left','Right']:
            assert round_hole(0,75,diameter/2+.02,24,55).intersect(place(parts[name],travel))
    print('Taper fits (mm3)',fits)
    print('Exact intersections tested',count)
    assert not issues,issues[:8]
    assert len(fits)==len(allow)
    print('Pass')

if __name__=='__main__':
    check()
