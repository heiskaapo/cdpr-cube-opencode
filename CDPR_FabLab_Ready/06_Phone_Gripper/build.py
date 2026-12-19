"""Run with uv run --no-project --with cadquery==2.8.0 --with trimesh python build.py"""
from pathlib import Path
import json
import cadquery as cq
import trimesh

ROOT = Path(__file__).parent
OUT = ROOT / 'print'
OUT.mkdir(exist_ok=True)
W, L, T = 72.9, 160.2, 8.0
SW, SH, SD = 45.23, 24.73, 32
X, Z = 12.5, -24.75
HORN = 20.5  # distance from case midplane to horn mating face, verify on unit
OPEN = 46
FIT = 0.30  # per side for sliding tabs
P = cq.Workplane

def box(x,y,z,a,b,c,r=0):
    v=P('XY').box(a,b,c)
    if r:
        v=v.edges('|Z').fillet(r)
    return v.translate((x,y,z))

def slab(x1,x2,y1,y2,z1,z2):
    return box((x1+x2)/2,(y1+y2)/2,(z1+z2)/2,x2-x1,y2-y1,z2-z1)

def face(pts,y,depth):
    return P('XZ',origin=(0,y,0)).polyline(pts).close().extrude(depth)

def bore(x,z,r,y=30,h=70):
    return P('XZ',origin=(x,y,z)).circle(r).extrude(h)

def turn(a,deg):
    return a.rotate((X,0,Z),(X,-1,Z),deg)

# Apertures leave the upper camera strip and the USB end unobstructed.
tray=box(0,0,-6,83,183,4,7)
for y,dy in [(53,66),(-58,56)]:
    tray=tray.cut(box(0,y,-6,61,dy,8,6))
for s in [-1,1]:
    # Shallow rails with a break at the side buttons.
    for y in [-54,59]:
        tray=tray.union(box(s*39.35,y,0,4.3,44,10,1))
    tray=tray.union(box(s*42.5,0,-6,17,45,4,3))
    tray=tray.cut(box(s*43,0,-6,8+2*FIT,26+2*FIT,9))
    for k in [-1,1]:
        tray=tray.union(box(s*26,k*83,0,15,4.4,10,1.5))
        tray=tray.union(box(s*39.7,k*68,2,5,16,16,1.5))
        tray=tray.cut(box(s*40,k*68,6.35,12,8.35,3.55))
        tray=tray.union(box(s*43,k*90,-6,18,21,4,4))
        lug=box(s*46,k*95,0.5,12,12,17,2)
        tray=tray.union(lug)
        for z in [-5,5]:
            tray=tray.cut(bore(s*46,z,1.65,k*95+18,36))
# Two lacing slots for the TTL lead at the non-camera end.
for x in [-6,6]:
    tray=tray.cut(box(x,-24,-6,4,8,10,1))

# Removable motor cassette. Both side towers bear on the tray underside.
case=slab(-27,27,-16.4,16.4,-42,-8)
case=case.cut(box(0,0,Z,SW+0.77,40,SH+0.77))
case=case.cut(box(-2,0,-40,24,40,8))
for s in [-1,1]:
    wing=face([(25,-8),(49,-8),(49,-13),(27,-28),(25,-28)],13,26)
    if s<0:
        wing=wing.mirror('YZ')
    case=case.union(wing).union(box(s*43,0,-2,8,26,18))
    case=case.cut(box(s*43,0,-2.25,5.4,30,3.5))
# Rear keeper through a pair of projecting ears.
for z in [-10,-39.75]:
    case=case.union(box(-17.5,18,z,15,10,4 if z==-10 else 4.5,1.5))
case=case.cut(box(-17.5,18.3,-25,8.4,3.8,40))
# Fixed jaw and axial stop on the non-output end of the servo.
fixed=[(-27,-8),(-15,-8),(-15,-36),(-21,-47),(-21,-58),
       (-14,-63),(-14,-78),(-25,-78),(-32,-56),(-32,-22)]
case=case.union(face(fixed,-16.4,14))
case=case.cut(bore(-24,-31,4,-15,18))

# Flat horn face, four recessed screws on the Feetech 14 mm pitch circle.
jaw=bore(X,Z,12,-HORN,8).union(face(
    [(2,-19),(21,-31),(3,-60),(-4,-77.5),(-13.5,-77.5),
     (-13.5,-63),(-9,-48)],-HORN,8))
jaw=jaw.cut(bore(X,Z,3.55))
for dx,dz in [(7,0),(-7,0),(0,7),(0,-7)]:
    jaw=jaw.cut(bore(X+dx,Z+dz,1.7)).cut(bore(X+dx,Z+dz,3.05,-HORN-4,5))
jaw=jaw.cut(bore(1,-46,3.2))

# Tapered press keys. Heads stay outside the bearing slots.
def key(length,start,end,h):
    return P('XY').polyline([(0,-start/2),(length,-end/2),(length,end/2),
        (0,start/2)]).close().extrude(h).union(box(-2,0,h/2,4,start+5,h,1))
bar=key(87,8.48,8.05,3.1)
pin=key(35,5.50,5.05,3.2)
lock=key(33.8,8.5,8,3.5)
# Insert rear key from below. Its thickness lies along Y.
rear=lock.rotate((0,0,0),(0,0,1),90).rotate((0,0,0),(1,0,0),90).translate((-17.5,20.05,-42))
pins=[pin.rotate((0,0,0),(0,0,1),90).translate((s*43,-13,-4)) for s in [-1,1]]
bars=[bar.translate((-42.2,s*68,4.8)) for s in [-1,1]]
phone=box(0,0,-4+T/2,W,L,T,9)
servo=box(0,0,Z,SW,SD,SH)
horn=bore(X,Z,9.975,-SD/2,HORN-SD/2)
boss=bore(X,Z,5,SD/2+2.5,2.5)

def overlap(a,b):
    return sum(s.Volume() for s in a.intersect(b).solids().vals())

def verify():
    static=[tray,case,phone,servo,horn,boss,rear,*bars,*pins]
    for i,a in enumerate(static):
        for j,b in enumerate(static[:i]):
            v=overlap(a,b)
            # Intentional local interference on the taper of each printed key.
            if v>0.001:
                assert (i,j) in [(6,1),(7,0),(8,0),(9,1),(10,1)] and v<10,(i,j,v)
                print('Press fit',i,j,round(v,3))
    for deg in range(OPEN+1):
        a=turn(jaw,deg)
        for i,b in enumerate(static):
            if a.val().BoundingBox().ymax < b.val().BoundingBox().ymin:
                continue
            assert overlap(a,b)<0.001,(deg,i)
    print('Sweep passed')

if __name__=='__main__':
    verify()
    parts=[('tray',tray,0,1),('cassette',case,90,1),('finger',jaw,-90,1),
           ('phone_bar',bar,0,2),('tower_key',pin,0,2),('rear_key',lock,0,1)]
    volume=0
    for name,obj,angle,count in parts:
        assert len(obj.solids().vals())==1 and obj.val().isValid(),name
        obj=obj.rotate((0,0,0),(1,0,0),angle)
        obj=obj.translate((0,0,-obj.val().BoundingBox().zmin))
        path=OUT/(name+'.stl')
        cq.exporters.export(obj,str(path),tolerance=.025,angularTolerance=.12)
        mesh=trimesh.load_mesh(path)
        assert mesh.is_volume and mesh.body_count==1,name
        volume+=mesh.volume*count/1000
        print(name,mesh.extents.round(2),round(mesh.volume/1000,1))
    print('Total solid cm3',round(volume,1))
    assembly=cq.Assembly(name='CDPR')
    data=[]
    for name,obj,color in [('Deck',tray,'238a89'),('Yoke',case,'206568'),
            ('Finger',turn(jaw,25),'ff8842'),('Rear',rear,'ffc065'),
            ('Phone',phone,'23354a'),('Servo',servo,'364355'),('Horn',horn,'b5c3cb'),
            ('Boss',boss,'778594'),('Bar1',bars[0],'ffc065'),('Bar2',bars[1],'ffc065'),
            ('Pin1',pins[0],'ffc065'),('Pin2',pins[1],'ffc065')]:
        assembly.add(obj,name=name,color=cq.Color(*[int(color[i:i+2],16)/255 for i in [0,2,4]]))
        verts,tris=(jaw if name=='Finger' else obj).val().tessellate(.05,.15)
        data.append([name,color,[round(c,4) for v in verts for c in v.toTuple()],
                     [i for t in tris for i in t]])
    assembly.export(str(ROOT/'assembly.step'))
    (ROOT/'geometry.js').write_text('const parts='+json.dumps(data,separators=(',',':'))+
        ';const axis='+json.dumps([X,0,Z])+';const travel='+str(OPEN)+';')
