"""Audit exported print orientations. Toolpaths are temporary, never sent to hardware."""
from pathlib import Path
import tempfile
import json
import re
import subprocess
import sys
import trimesh
import numpy as np
from shapely import Polygon,union_all

root=Path(__file__).resolve().parent
slicer=sys.argv[1] if len(sys.argv)>1 else 'C:/Program Files/Prusa3D/PrusaSlicer/prusa-slicer-console.exe'
counts=json.loads((root/'counts.json').read_text())
results=[]
for name,qty in counts.items():
    path=root/'print'/(name+'.stl')
    m=trimesh.load_mesh(path)
    assert m.is_volume and m.body_count==1 and m.is_watertight,name
    assert min(m.bounds[0,2],0)>-.01 and abs(m.bounds[0,2])<.01
    assert m.extents[0]<250 and m.extents[1]<210
    floors={}
    for n,tri in zip(m.face_normals,m.triangles):
        if n[2]<-.99999 and tri[0,2]>.01:
            floors.setdefault(round(float(tri[0,2]),3),[]).append(Polygon(tri[:,:2]))
    widths=[]
    for group in floors.values():
        u=union_all(group)
        for p in getattr(u,'geoms',[u]):
            x,y,r,t=p.bounds
            widths.append(min(r-x,t-y))
    # Screen downward faces for shallow unsupported slopes. Short spans
    # still require inspection in the actual printer profile.
    slopes=m.face_normals[:,2]
    steep=int(np.count_nonzero((slopes<-.71)&(slopes>-.99999)))
    assert not steep,(name,steep)
    assert max(widths,default=0)<8,(name,widths)
    solid=name in ('rotor','tie','slide','phone_bar') or name.endswith('_lock')
    with tempfile.TemporaryDirectory() as temp:
        dest=Path(temp)/'sample.gcode'
        args=[slicer,'--export-gcode','--no-support-material','--no-binary-gcode',
              '--layer-height','0.2','--first-layer-height','0.2','--nozzle-diameter','0.4',
              '--filament-diameter','1.75','--filament-density','1.27','--perimeters','4',
              '--top-solid-layers','5','--bottom-solid-layers','5','--skirts','0',
              '--fill-density','100%' if solid else '25%','--fill-pattern','rectilinear',
              '--bed-shape','0x0,250x0,250x210,0x210','--center','125,105',
              '--output',str(dest),str(path)]
        proc=subprocess.run(args,capture_output=True,text=True)
        if proc.returncode:
            raise RuntimeError(proc.stderr+proc.stdout)
        gc=dest.read_text(encoding='utf-8')
        assert '; support_material = 0' in gc and ';TYPE:Support' not in gc
        assert ';LAYER_CHANGE' in gc
        vol=float(re.search(r'filament used \[cm3\] = ([0-9.]+)',gc)[1])
        row=dict(part=name,qty=qty,size_mm=m.extents.round(2).tolist(),solid=solid,
                 layers=gc.count(';LAYER_CHANGE'),max_roof_short_side_mm=round(max(widths,default=0),2),
                 grams_each=round(vol*1.27,2))
        print(row,flush=True)
        if proc.stderr.strip():
            print(proc.stderr)
        results.append(row)
print('PETG total g',round(sum(x['qty']*x['grams_each'] for x in results),1))
(root/'slice_report.json').write_text(json.dumps(results,indent=2))
