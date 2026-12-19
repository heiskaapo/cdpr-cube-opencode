"""Cross-check against the SO-101 servo asset without bundling a third-party model."""
import io
import sys
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen
import numpy as np
import trimesh as tr

root=Path(__file__).resolve().parent
url='https://raw.githubusercontent.com/TheRobotStudio/SO-ARM100/main/Simulation/SO101/assets/sts3215_03a_no_horn_v1.stl'
raw=Path(sys.argv[1]).read_bytes() if len(sys.argv)>1 else urlopen(url,timeout=30).read()
assert hashlib.sha256(raw).hexdigest().upper()=='75EF3781B752E4065891AEA855E34DC161A38A549549CD0970CEDD07EAE6F887'
motor=tr.load_mesh(io.BytesIO(raw),file_type='stl')
assert motor.is_volume
motor.apply_scale(1000)
motor.apply_transform([[1,0,0,-12.5],[0,0,-1,6.3],[0,1,0,-37],[0,0,0,1]])
print('SO-101 shell in robot coordinates',motor.bounds.round(3))
models=json.loads((root/'geometry.js').read_text().split('=',1)[1].rstrip(';'))
for name,_,_,_,vertices,triangles in models:
    if name in ('Servo','Horn','Idler'):
        continue
    a=tr.Trimesh(np.reshape(vertices,(-1,3)),np.reshape(triangles,(-1,3)))
    if np.any(a.bounds[0]>=motor.bounds[1]) or np.any(a.bounds[1]<=motor.bounds[0]):
        continue
    assert a.is_volume,name
    for theta in (np.linspace(-np.arcsin(.6),np.arcsin(.6),39) if name=='Rotor' else [0]):
        obj=a.copy().apply_transform(tr.transformations.rotation_matrix(theta,[0,1,0],[0,0,-37]))
        intersection=tr.boolean.intersection([motor,obj],engine='manifold')
        assert abs(intersection.volume)<.001,(name,theta,intersection.volume)
    print(name,'clear')
