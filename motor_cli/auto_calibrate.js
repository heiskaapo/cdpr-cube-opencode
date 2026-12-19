'use strict';
const fs = require('node:fs');
const path = require('node:path');
const profile = path.join(__dirname,'down_camera.local.json');
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const maxAbs = a => Math.max(...a.map(Math.abs));
function requireOk(ok,message) { if(!ok) throw Error(message); }

function read(s,now=Date.now()) {
  const i=s?.latest, r=s?.rails;
  requireOk(s?.online && s.camOnline && i?.hasGyro && i.hasLinAcc &&
    now-s.imuAt<450 && now-s.frameAt<500 && r && r.h>r.w && i.gz>7 &&
    maxAbs([i.roll,i.pitch])<15 && [i.rx,i.ry,i.rz].every(Number.isFinite),
    'Need fresh portrait camera, screen up, gyro and acceleration');
  return {...r, roll:i.roll,pitch:i.pitch,spin:Math.hypot(i.rx,i.ry,i.rz),
    snapAt:s.snapAt,at:s.frameAt,imu:s.imuAt};
}

function features(r) {
  requireOk(r.pair && r.cross && r.widthPx>0 && r.gap>0 &&
    [r.cross.x,r.centerY,r.gap,r.widthPx,r.yaw,r.roll,r.pitch].every(Number.isFinite),
    'Lost both-rail or blue mark lock');
  // Normalize offsets by apparent scale so a height change does not drive XY.
  return [(r.cross.x-r.w/2)/r.gap,(r.centerY-r.h/2)/r.gap,
    .8*Math.log(r.gap)+.2*Math.log(r.widthPx),r.roll,r.pitch,r.yaw];
}

function solve(columns,delta) {
  const a=delta.map((v,i)=>[...columns.map(c=>c[i]),v]);
  for(let j=0;j<6;j++) {
    let p=j;
    for(let i=j+1;i<6;i++) if(Math.abs(a[i][j])>Math.abs(a[p][j])) p=i;
    [a[j],a[p]]=[a[p],a[j]];
    const d=a[j][j];
    requireOk(Math.abs(d)>1e-5,'Ambiguous camera response');
    a[j]=a[j].map(v=>v/d);
    for(let i=0;i<6;i++) if(i!==j) {
      const k=a[i][j];
      a[i]=a[i].map((v,n)=>v-k*a[j][n]);
    }
  }
  return a.map(row=>row[6]);
}

function skipEvidence(a,b,start) {
  features(a); features(b);
  return b.snapAt>=start && b.snapAt<=b.imu && b.spin<2 &&
    maxAbs([b.roll-a.roll,b.pitch-a.pitch,b.yaw-a.yaw])<.18 &&
    Math.hypot(b.cross.x-a.cross.x,b.centerY-a.centerY,b.gap-a.gap)<b.w*.003;
}

async function tension(ids,pull) {
  const streak=new Map(ids.map(id=>[id,0]));
  for(let round=1;round<=12;round++) {
    for(const id of ids) {
      if(streak.get(id)>=2) continue;
      streak.set(id,await pull(id,round) ? streak.get(id)+1 : 0);
    }
    if([...streak.values()].every(n=>n>=2)) return;
  }
  throw Error('Skip evidence incomplete after 12 rounds');
}

async function runUnifiedAutoCalibrate(ctx) {
  const {motors,phoneBridge,kinCfg,moveSmoothTo,getState,checkAbort,pulse,teach}=ctx;
  const list=Object.values(motors);
  const emit=(phase,progress,message)=>{
    const report={phase,progress,message};
    phoneBridge?.setCalibrationState(report);
    ctx.onProgress(report);
    return report;
  };
  function sample() {
    requireOk(!checkAbort() && getState().allHeld,'Stopped');
    const current=read(phoneBridge?.getSnapshot());
    if(ctx.requireLock) features(current);
    return current;
  }
  ctx.monitor?.(sample);
  async function settled() {
    const start=Date.now();
    let first=0;
    while(Date.now()-start<1800) {
      await sleep(40);
      const r=sample();
      if(r.at>start+140 && r.imu>start+140 && r.spin<2) {
        if(first && r.at>first) return r;
        first=r.at;
      }
    }
    throw Error('No new settled camera and IMU samples');
  }
  async function move(delta) {
    sample();
    const st=getState();
    const next=[...st.pos,...st.rot].map((v,i)=>v+delta[i]);
    requireOk(await moveSmoothTo(next.slice(0,3),350,'Camera calibration',next.slice(3)),'IK blocked or stopped');
    return settled();
  }
  requireOk(list.length===8 && new Set(list.map(m=>m.pulley)).size===8 &&
    list.every(m=>/^(TOP|BOT)_(FL|FR|BL|BR)$/.test(m.pulley) && m.cfg?.dirVerified),
    'Verify all eight cable assignments and directions');
  let r=await settled();
  if(teach) {
    ctx.requireLock=true;
    const base=features(r), columns=[];
    requireOk(maxAbs(base.slice(3))<.5,'Teach only at level physical home');
    for(let j=0;j<6;j++) {
      const d=Array(6).fill(0);
      d[j]=j<3?3:1.5;
      emit('teach',j*15,'Measuring '+['X','Y','Z','roll','pitch','yaw'][j]);
      const before=features(r);
      const probe=features(await move(d));
      r=await move(d.map(v=>-v));
      const after=features(r);
      const c=probe.map((v,i)=>(v-(before[i]+after[i])/2)/d[j]);
      const axis=(j===3 || j===4) ? (Math.abs(c[3])>Math.abs(c[4])?3:4) : j;
      requireOk(Math.abs(c[axis])>(j<3 ? .0006 : .35) &&
        Math.abs(after[axis]-before[axis])<Math.abs(c[axis]*d[j])*.55,'Unstable axis response');
      if(j<2) requireOk(Math.abs(c[j])>Math.abs(c[1-j]),'Check portrait axes');
      columns.push(c);
    }
    solve(columns,base);
    requireOk(maxAbs(features(r).slice(3))<.5,'Teach drift');
    fs.writeFileSync(profile,JSON.stringify({base,columns,w:r.w,h:r.h,side:r.cross.side},null,2));
    return emit('taught',100,'Camera reference saved locally');
  }
  requireOk(fs.existsSync(profile),'Teach a verified physical home first (Shift+B)');
  const cal=JSON.parse(fs.readFileSync(profile));
  const error=r=>{
    const f=features(r);
    requireOk(r.w===cal.w && r.h===cal.h && r.cross.side===cal.side,'Camera or rail changed');
    return solve(cal.columns,f.map((v,i)=>cal.base[i]-v));
  };
  requireOk(r.w===cal.w && r.h===cal.h,'Camera resolution changed');
  for(let step=0;!r.pair && step<100;step++) {
    emit('lift',step/5,'Searching for two rails');
    await pulse(Object.fromEntries(list.map(m=>[m.id,m.pulley.startsWith('TOP')?1:-1])),sample);
    r=await settled();
  }
  error(r);
  ctx.requireLock=true;
  async function tighten(progress) {
    await tension(list.map(m=>m.id),async(id,n)=>{
      emit('tension',progress,'Skip check M'+id+' round '+n);
      const a=sample();
      error(a);
      const start=Date.now();
      await pulse({[id]:.5},sample);
      r=await settled();
      error(r);
      return skipEvidence(a,r,start);
    });
  }
  await tighten(25);
  let retensioned=false;
  for(let i=0;i<40;i++) {
    const e=error(r);
    const pos=maxAbs(e.slice(0,3)),rot=maxAbs(features(r).slice(3));
    requireOk(pos<160 && maxAbs(e.slice(3))<18,'Outside camera calibration range');
    if(pos<=1.5 && rot<.5) {
      if(!retensioned) {await tighten(85); retensioned=true; continue;}
      r=await settled();
      if(maxAbs(error(r).slice(0,3))<=1.5 && maxAbs(features(r).slice(3))<.5) {
        ctx.setState({pos:kinCfg.homePos.slice(),rot:[0,0,0]});
        return emit('done',100,'Home within estimated tolerance');
      }
      continue;
    }
    emit('homing',35+i,'Correcting pose, estimated '+pos.toFixed(1)+' mm');
    r=await move(e.map((v,j)=>Math.sign(v)*Math.min(j<3?3:1,Math.abs(v)*.65)));
  }
  throw Error('Home did not converge');
}
module.exports={runUnifiedAutoCalibrate,features,solve,read,tension,skipEvidence};
