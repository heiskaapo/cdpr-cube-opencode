"""CDPR 02 · cad run design.py. Millimetres, assembly in the robot frame."""
from pathlib import Path
import math
import json
import build123d as b

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'print'
OUT.mkdir(exist_ok=True)
W, L, T = 72.9, 160.2, 8.0
GAP = .5
SIDE = W/2 + GAP
END = L/2 + GAP
BAR = T - 4 + .55
R = 15
STROKE = 9
AXIS = b.Axis((0,0,-37),(0,-1,0))
MOTOR_F = -6.3
HORN_FACE = MOTOR_F + 18.7
BITE = .10  # total interference at wide end of printed cotters

# Mechanism drawings use x, d (down), f (front). Robot XYZ = x, -f, -d.
def box(x0,x1,d0,d1,f0,f1,r=0):
    a=b.Box(x1-x0,f1-f0,d1-d0)
    if r:
        a=b.fillet(a.edges().filter_by(b.Axis.Z),r)
    return b.Pos((x0+x1)/2,-(f0+f1)/2,-(d0+d1)/2)*a

def panel(points,f0,f1):
    p=b.Plane.XZ*b.Polygon(*[(x,-d) for x,d in points],align=None)
    return b.extrude(b.Pos(0,-f0,0)*p, amount=f1-f0, dir=(0,-1,0))

def round_hole(x,d,r,f0,f1):
    return b.Pos(x,-(f0+f1)/2,-d)*b.Rot(90,0,0)*b.Cylinder(r,f1-f0)

def plate(x,d,w,h,f0,f1):
    return box(x-w/2,x+w/2,d-h/2,d+h/2,f0,f1)

def mirror_x(a):
    return a.mirror(b.Plane.YZ)

def flip(a):
    return a.rotate(AXIS,180)

def tie_holes(a):
    for x in (-44,44):
        for d in (19,55):
            a-=plate(x,d,6.45,6.45,-30,37)
    return a

def towers(a,f0,f1):
    for x in (-43,43):
        a+=plate(x,4,10,21,f0,f1)
        a-=box(x-2.7,x+2.7,.5,4,f0-1,f1+1)
    return a

def deck():
    base=box(-41,41,4,9,-91,91,6)
    for y0,y1 in [(-77,-18),(32,76)]:
        base-=box(-29,29,3,10,y0,y1,6)
    # Lightening and a central lead passage, clear of the bearing edges.
    base-=box(-25,25,3,10,-10,23,5)
    for s in [-1,1]:
        def side(a):
            return a if s==1 else mirror_x(a)
        base+=side(box(36,51,4,9,-34,31,3))
        for f0,f1 in [(-27.4,-22.4),(12.6,23.6)]:
            base-=side(box(37.7,48.3,3,10,f0-.3,f1+.3))
        for k in [-1,1]:
            # End-only side fences leave the controls and USB unobstructed.
            def endblock(x0,x1,d0,d1,f0,f1,r=0):
                return side(box(x0,x1,d0,d1,*sorted([k*f0,k*f1]),r))
            base+=endblock(SIDE,43,-9,5,57,76,2)
            base-=endblock(35,45,-BAR-3.5,-BAR,63.8,71.2)
            base+=endblock(17,32,-4,5,END,END+4,1.8)
            base+=endblock(30,52,4,9,80,101,4)
            base+=endblock(40,52,-9,9,88,101,2.4)
            for d in (-5,5):
                # Pointed roof over each bore keeps the unsupported crown short.
                bore=round_hole(46,d,1.55,77,104)
                bore+=panel([(44.904,d-1.096),(46,d-2.192),(47.096,d-1.096)],77,104)
                base-=side(bore if k==1 else bore.mirror(b.Plane.XZ))
        for f in (36,44):
            base-=side(box(31,37,3,10,f-1.8,f+1.8,1))
    return base

def motor_shell():
    # Print from the shaft end. The front rim stops the servo body.
    a=box(-38.6,13.6,21,53,-22.4,11.6)
    for d in (19,55):
        a+=plate(0,d,99,11,8.4,11.6)
        for x in (-44,44):
            a+=plate(x,d,11,11,-22.4,11.6)
    a-=box(-35.5,10.5,24.25,49.75,-24,10.0)
    # Relief for the 17 mm high step on the end opposite the spline.
    a-=box(-35.4,-7.8,29.4,44.6,9,13)
    a-=round_hole(0,37,10.7,9,13)
    return tie_holes(a)

def rear():
    a=box(-49.5,49.5,12,62,-27.4,-22.4)
    # Room for rear idler boss and bus plugs. End strips capture the housing.
    a-=box(-31,6.8,23,51,-28,-22)
    a-=box(13,38,19,55,-28,-22)
    return towers(tie_holes(a),-27.4,-22.4)

def bearing():
    # Back of the two linear ways. The rotor recess faces up on the bed.
    a=box(-49.5,49.5,10,64,11.6,23.6)
    a-=round_hole(0,37,20.25,11,20.6)
    for d in (23.5,50.5):
        a-=plate(0,d,25,10,20,24)
    for x in (-31,31):
        a-=plate(x,37,18,27,11,20.6)
        a-=plate(x,37,13,14,20,24)
    return towers(tie_holes(a),12.6,23.6)

def guide():
    a=box(-49.5,49.5,10,64,23.6,30.2)
    for d in (24,50):
        a-=plate(0,d,79,19.5,23,31)
    return tie_holes(a)

def cover():
    a=box(-49.5,49.5,10,64,30.2,34.2)
    slot=box(2.4,36.6,16.6,29.4,29,35)
    a=a-slot-flip(slot)
    # Inspection ports for the cam pins on the inner ends of the sliding blocks.
    window=plate(-18,24,27,10,29,36)
    return tie_holes(a-window-flip(window))

def crank():
    a=round_hole(0,37,12,HORN_FACE,19.5)
    for s in (-1,1):
        cap=panel([(-8,29),(8,29),(4,20),(-4,20)],HORN_FACE,19.5)
        cap+=round_hole(0,22,4.6,HORN_FACE,19.5)
        cap+=round_hole(0,22,2.8,19.5,29)
        a+=cap if s==1 else flip(cap)
    a-=round_hole(0,37,3.55,12,21)
    for x,y in [(7,0),(-7,0),(0,7),(0,-7)]:
        a-=round_hole(x,37+y,1.72,12,21)
        a-=round_hole(x,37+y,3.12,HORN_FACE+4,21)
    return a

def slide():
    a=box(-20,30,14.5,33.5,23.9,29.9)
    # Circular ends contain the drive pin at both extremes.
    slot=box(-3.05,3.05,21.7,25.3,23,31)
    for d in (21.7,25.3):
        slot+=round_hole(0,d,3.05,23,31)
    a-=slot
    a+=box(12,27,17,29,29.9,51)
    a-=box(16.8,22.2,16,30,44.55,48.05)
    return a

def finger(upper):
    d=23 if upper else 51
    # Inner face has a shallow transverse V and two flat grip lands.
    a=panel([(9.5,d-9),(29.5,d-9),(29.5,d+9),(21.5,66),
             (21.5,83),(18.5,86),(9.5,86),(9.5,78),
             (12,75),(9.5,72)],34.55,44.55)
    a-=plate(19.5,d,15.4,12.4,34,45)
    if upper:
        a-=panel([(15,37),(24,37),(19,55),(15,55)],34,45)
    return a if upper else mirror_x(a)

def tie():
    a=plate(0,0,6,6,-27.4,41)
    a+=plate(0,0,10,6,-31.4,-27.4)
    return a-box(-1.6,1.6,-4,4,34.2,37.7)

def wedge(width,run,head,thick=3.25):
    # Local X width, D insertion, F thickness. Taper along the width.
    a=(width+BITE)/2
    z=(width-.35)/2
    return panel([(-head/2,-3),(head/2,-3),(head/2,0),(a,0),
                  (z,run),(-z,run),(-a,0),(-head/2,0)],0,thick)

def reference():
    body=box(-W/2,W/2,4-T,4,-L/2,L/2,8.5)
    camera=box(-6.5,6.5,4,6,-67,-29,6)
    controls=box(36.45,37.25,-1.1,1.1,-43,-33)
    controls+=box(36.45,37.25,-1.1,1.1,-22,-8)
    controls+=box(-37.25,-36.45,-1.1,1.1,-38,-13)
    # Conservative camera keep-out includes the flash and camera measurement error.
    island=box(-14,14,4,7,-71,-25,4)
    return body,camera,controls,island

def fit_piece():
    # Same width, rail and slot section as the tray for a quick bare-phone trial.
    a=box(-43,43,4,9,-9.5,9.5,2)
    for s in [-1,1]:
        rail=box(SIDE,43,-9,5,-9.5,9.5,2)
        rail-=box(35,45,-BAR-3.5,-BAR,-3.7,3.7)
        a+=rail if s==1 else mirror_x(rail)
    return a-box(-28,28,3,10,-5,5,3)

def make():
    # Print coordinates rotate each part onto its largest practical flat face.
    parts={}
    specs={}
    def add(name,a,color,explode=(0,0,0),kind='fixed'):
        parts[name]=(a,color,explode,kind)
    def printable(name,a,angle,count=1):
        specs[name]=(a,angle,count)
        return a
    teal='177c7b'
    blue='254658'
    gold='ffc460'
    orange='ed7038'
    add('Tray',printable('tray',deck(),0),teal)
    add('Shell',printable('sleeve',motor_shell(),90),blue,(0,0,-38))
    add('Rear',printable('rear',rear(),90),teal,(0,90,-38))
    add('Bearing',printable('bearing',bearing(),90),teal,(0,-33,-38))
    add('Rails',printable('rails',guide(),90),blue,(0,-55,-38))
    add('Cover',printable('cover',cover(),90),teal,(0,-80,-38))
    add('Rotor',printable('rotor',crank(),-90),gold,(0,-16,-38),'turn')
    a=printable('slide',slide(),-90,2)
    add('Upper',a,orange,(0,-55,-25),'right')
    add('Lower',flip(a),orange,(0,-55,-51),'left')
    for s,side in [(1,'right'),(-1,'left')]:
        add(side.title(),printable(side,finger(s==1),90),orange,(18*s,-111,-38),side)
    strap=printable('tie',tie(),0,4)
    wedge1=printable('tie_lock',wedge(3.2,9,5.9),90,4)
    wedge2=printable('jaw_lock',wedge(5.4,16,10),90,2)
    longkey=printable('deck_lock',wedge(5.4,56,10),90,2)
    bar=printable('phone_bar',wedge(7.4,89,12,3.15),90,2)
    for i,s in enumerate((-1,1)):
        for j,d in enumerate((19,55)):
            x=s*44
            add(f'Tie{i}{j}',b.Pos(x,0,-d)*strap,gold,(s*24,61,-38))
            add(f'Clip{i}{j}',b.Pos(x,-34.2,3-d)*wedge1,gold,(s*24,-116,-38))
        add(f'Pin{i}',b.Pos(s*43,27.4,-4)*longkey.rotate(b.Axis.X,-90),gold,(s*21,60,8))
        add(f'Bar{i}',b.Pos(-43,-s*67.5,BAR)*bar.rotate(b.Axis.Y,-90).rotate(b.Axis.X,-90),
            gold,(-48,0,56))
        add(f'JawKey{i}',b.Pos(s*19.5,-44.55,-(17 if s>0 else 45))*wedge2,gold,
            (s*18,-130,-12),'right' if s>0 else 'left')
    printable('fit_check',fit_piece(),0,0)
    body,camera,controls,island=reference()
    add('Phone',body,'273442',(0,0,34))
    add('Camera',camera,'566578',(0,0,34))
    add('Buttons',controls,'768693',(0,0,34))
    mf=MOTOR_F
    motor=box(-35.2,10.2,24.6,49.4,mf-15.9,mf+15.9)
    motor+=box(-34.51,-8.8,30,44,mf+15.9,mf+17)
    # Circular recess interrupts the raised cover next to the round output horn.
    motor-=round_hole(0,37,10.5,mf+15.9,mf+18)
    motor+=box(-30,-19.8,27.7,46.3,mf-17.7,mf-15.9)
    add('Servo',motor,'363d49',(0,46,-38))
    add('Idler',round_hole(0,37,3,mf-18.3,mf-15.9),'70767b',(0,46,-38))
    hub=round_hole(0,37,10,mf+16.2,HORN_FACE)+round_hole(0,37,4.5,mf+15.9,mf+16.2)
    add('Horn',hub,'c1cbd2',(0,-7,-38),'turn')
    return parts,specs,island

def place(item,s):
    a,_,_,kind=item
    if kind=='turn':
        return a.rotate(AXIS,-math.degrees(math.asin(s/R)))
    return b.Pos(s*{'right':1,'left':-1,'fixed':0}[kind],0,0)*a

def export(parts,specs):
    (ROOT/'counts.json').write_text(json.dumps({n:v[2] for n,v in specs.items()},indent=2))
    for name,(a,angle,n) in specs.items():
        assert a.is_valid and len(a.solids())==1,name
        obj=a.rotate(b.Axis.X,angle)
        bounds=obj.bounding_box()
        obj=b.Pos(-bounds.center().X,-bounds.center().Y,-bounds.min.Z)*obj
        b.export_stl(obj,OUT/(name+'.stl'),tolerance=.025,angular_tolerance=.13)
        print(name,n,round(obj.volume/1000,1),'cc',flush=True)
    data=[]
    children=[]
    for name,item in parts.items():
        a,col,delta,kind=item
        assert a.is_valid,name
        shape=place(item,0)
        shape.label=name
        shape.color=b.Color(*[int(col[i:i+2],16)/255 for i in (0,2,4)])
        children.append(shape)
        verts,tris=a.tessellate(.04,.14)
        data.append([name,col,delta,kind,[round(c,4) for v in verts for c in v],
                     [i for t in tris for i in t]])
    b.export_step(b.Compound(children=children),ROOT/'assembly.step')
    (ROOT/'geometry.js').write_text('const models='+json.dumps(data,separators=(',',':'))+';')

if __name__=='__main__':
    items,prints,keepout=make()
    export(items,prints)
