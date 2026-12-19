'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const track=require('./rail_tracker');
const {PhoneImuBridge}=require('./phone_imu_bridge');
const {read,solve,tension,skipEvidence,features,runUnifiedAutoCalibrate}=require('./auto_calibrate');
const width=360,height=640,data=Buffer.alloc(width*height*4,25);
for(let y of [65,455]) data.fill(185,y*width*4,(y+108)*width*4);
for(let x=175;x<=205;x++) for(let y=463;y<=493;y++)
  if(Math.abs(x-190)<3 || Math.abs(y-478)<3) data.set([40,65,155,255],4*(x+y*width));
const rails=track({width,height,data});
const imu={hasGyro:true,hasLinAcc:true,rx:0,ry:0,rz:0,gz:9.81,roll:0,pitch:0};
test('two rails, mark, blank and single rail',()=>{
  assert.equal(rails.cross.x,190);
  assert.ok(Math.abs(rails.gap-282)<2);
  assert.equal(track({width,height,data:Buffer.alloc(data.length)}).pair,false);
  assert.equal(track({width,height,data:Buffer.from(data).fill(25,0,200*width*4)}).pair,false);
  assert.throws(()=>features({...rails,cross:null}));
});
test('reject stale telemetry and aborted runs',async()=>{
  assert.throws(()=>read({online:true,camOnline:true,latest:imu,rails,imuAt:1,frameAt:1},800));
  let moves=0;
  const motors=['TOP','BOT'].flatMap(p=>['FL','FR','BR','BL'].map(c=>({pulley:p+'_'+c,cfg:{dirVerified:true}})));
  await assert.rejects(runUnifiedAutoCalibrate({motors,checkAbort:()=>true,pulse:()=>moves++}),/Stopped/);
  assert.equal(moves,0);
});
test('coupled axis and sign inversion',()=>{
  const cols=Array.from({length:6},(_,j)=>Array.from({length:6},(_,i)=>i===j?-1:0));
  cols[4][1]=3;
  assert.deepEqual(solve(cols,[-1,13,-3,-4,-5,-6]),[1,2,3,4,5,6]);
});
test('plateau needs a fresh snap and low angular rate, repeated per cable',async()=>{
  const a={...rails,roll:0,pitch:0,spin:0,imu:100};
  assert.equal(skipEvidence(a,a,80),false);
  assert.equal(skipEvidence(a,{...a,snapAt:90},80),true);
  assert.equal(skipEvidence(a,{...a,snapAt:90,spin:4},80),false);
  const ids=[1,2,3,4,5,6,7,8], order=[];
  await tension(ids,id=>{order.push(id);return true;});
  assert.deepEqual(order,[...ids,...ids]);
  await assert.rejects(tension(ids,()=>false),/incomplete/);
});
test('local phone page and camera/IMU transport',async()=>{
  const hub=new PhoneImuBridge(0,{enableTunnel:false});
  await hub.start();
  try {
    const url='http://127.0.0.1:'+hub.port;
    const html=await (await fetch(url+'/phone')).text();
    assert.ok(html.includes('/vendor/rail_tracker.js'));
    const detector=await (await fetch(url+'/vendor/rail_tracker.js?v=3')).text();
    assert.match(detector,/function trackRails/);
    for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(m[1]);
    await fetch(url+'/api/imu',{method:'POST',body:JSON.stringify({samples:[imu]})});
    await fetch(url+'/api/cam',{method:'POST',headers:{'X-Seq':'1','X-Rails':JSON.stringify(rails)},body:Buffer.alloc(500)});
    const s=await (await fetch(url+'/api/status')).json();
    assert.equal(read(s).cross.x,190);
  } finally {hub.stop();}
});

test('warm rails with perspective, dark grooves and colored wires',()=>{
  const pixels=Buffer.alloc(width*height*4,32);
  for(let x=0;x<width;x++) {
    for(let y=0;y<height;y++) {
      const u=y+.07*(x-180), v=y+.21*(x-180);
      let rgb;
      if(u>110 && u<250) rgb=u>160 && u<195?[144,125,108]:[230,205,192];
      if(v>490) rgb=v<550?[119,102,76]:[214,194,167];
      if(Math.abs(y+.6*x-420)<5) rgb=[231,191,30];
      if(Math.abs(x-42)<6) rgb=[10,151,154];
      if(rgb) pixels.set(rgb,4*(y*width+x));
    }
  }
  const r=track({width,height,data:pixels});
  assert.ok(r.pair);
  assert.ok(Math.abs(r.a.y-250)<4 && Math.abs(r.b.y-490)<4);
  assert.equal(r.cross,null);
  for(let i=0;i<pixels.length;i+=4) if(pixels[i]>80) pixels.set([230,183,12],i);
  assert.equal(track({width,height,data:pixels}).pair,false);
});

test('individual rails survive pair loss without reporting a gap',()=>{
  for(const [key,from,to] of [['a',60,170],['b',430,540],['a',0,90],['b',560,height]]) {
    const pixels=Buffer.alloc(data.length,25);
    pixels.fill(190,from*width*4,to*width*4);
    const r=track({width,height,data:pixels});
    assert.ok(r.single && r[key]);
    assert.equal(r.pair,false);
    assert.equal(r.gap,undefined);
    assert.throws(()=>features(r));
  }
  assert.ok(!track({width,height,data:Buffer.alloc(data.length,30)}).single);
});
