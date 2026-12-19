"""Pack three geometry-only 3MF files and validate their toolpaths with PrusaSlicer."""
from pathlib import Path
from collections import Counter
import json
import sys
import subprocess
import tempfile
import zipfile
import math
import trimesh
import numpy as np

root=Path(__file__).parent
out=root/'plates'
out.mkdir(exist_ok=True)
slicer=sys.argv[1] if len(sys.argv)>1 else 'C:/Program Files/Prusa3D/PrusaSlicer/prusa-slicer-console.exe'
layout={
    '01_tray':[('tray',125,74,90),('rails',70,163,0),('cover',180,163,0)],
    '02_frame':[('rear',70,66,0),('bearing',180,66,0),('sleeve',70,145,0),
                ('left',184,133,90),('right',170,166,90)],
    '03_solid':[('phone_bar',40,100,0),('phone_bar',59,100,0),
                ('deck_lock',76,100,0),('deck_lock',92,100,0),
                ('rotor',122,75,0),('slide',128,112,0),('slide',128,139,0),
                ('jaw_lock',111,169,0),('jaw_lock',130,169,0)]
                +[('tie',167+16*i,101,0) for i in range(4)]
                +[('tie_lock',167+16*i,152,0) for i in range(4)]
}
assert Counter(n for row in layout.values() for n,*_ in row)==Counter(json.loads((root/'counts.json').read_text()))
for plate,row in layout.items():
    resources=[]
    build=[]
    boxes=[]
    for i,(name,x,y,angle) in enumerate(row,1):
        m=trimesh.load_mesh(root/'print'/(name+'.stl'))
        m.apply_transform(trimesh.transformations.rotation_matrix(math.radians(angle),[0,0,1]))
        m.apply_translation([x,y,0])
        lo,hi=m.bounds[:,:2]
        assert min(lo)>6 and hi[0]<244 and hi[1]<204
        for a,b in boxes:
            assert np.any(a>hi+4) or np.any(lo>b+4),(name,plate)
        boxes.append((lo,hi))
        vertices=''.join(f'<vertex x="{x:.5f}" y="{y:.5f}" z="{z:.5f}"/>' for x,y,z in m.vertices)
        faces=''.join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a,b,c in m.faces)
        resources.append(f'<object id="{i}" type="model" name="{name}"><mesh><vertices>{vertices}</vertices><triangles>{faces}</triangles></mesh></object>')
        build.append(f'<item objectid="{i}"/>')
    dest=out/(plate+'.3mf')
    with zipfile.ZipFile(dest,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        z.writestr('3D/3dmodel.model','<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>'+''.join(resources)+'</resources><build>'+''.join(build)+'</build></model>')
    with tempfile.TemporaryDirectory() as temp:
        path=Path(temp)/'plate.gcode'
        subprocess.run([slicer,'--export-gcode','--no-support-material','--no-binary-gcode',
            '--layer-height','0.2','--first-layer-height','0.2','--nozzle-diameter','0.4',
            '--filament-diameter','1.75','--filament-density','1.27','--perimeters','4',
            '--top-solid-layers','5','--bottom-solid-layers','5','--skirts','0',
            '--fill-density','100%' if plate.startswith('03') else '25%','--fill-pattern','rectilinear',
            '--bed-shape','0x0,250x0,250x210,0x210','--center','125,105',
            '--output',str(path),str(dest)],check=True,stdout=subprocess.DEVNULL)
        gc=path.read_text(encoding='utf-8')
        assert '; support_material = 0' in gc and ';TYPE:Support' not in gc and ';LAYER_CHANGE' in gc
        print(plate,len(row),'pieces',[s for s in gc.splitlines() if s.startswith('; filament used [cm3]')],flush=True)
