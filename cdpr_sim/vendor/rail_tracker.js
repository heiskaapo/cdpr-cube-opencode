'use strict';

// Runs on the uncompressed camera canvas. Find warm or neutral metal,
// then fit the two desk-facing boundaries independently.
function trackRails({data, width:w, height:h}) {
  const miss = {pair:false, w, h};
  if (h <= w || w < 240) return miss;
  // Light aluminum can look warm under desk lighting. Compare chroma to
  // brightness and require broad metal surfaces beyond each boundary.
  const cols=[], mid=w/2;
  for(let x=10;x<w-10;x+=Math.ceil(w/48)) {
    const l=new Float32Array(h), metal=new Uint8Array(h);
    for(let y=0;y<h;y++) {
      const i=4*(y*w+x), r=data[i], g=data[i+1], b=data[i+2];
      l[y]=(r+2*g+b)/4;
      const chroma=Math.max(r,g,b)-Math.min(r,g,b);
      metal[y]=l[y]>64 && chroma<l[y]*.44+10 && Math.abs(r-g)<l[y]*.21+6;
    }
    cols.push({x:x-mid,l,metal});
  }
  const near=Math.round(h*.009), far=Math.round(h*.045);
  function candidates(dir) {
    const points=[];
    for(const {x,l,metal} of cols) {
      const peaks=[];
      for(let y=far;y<h-far;y++) {
        const g=dir*(l[y+3]-l[y-3]);
        if(g<24 || !metal[y+dir*near]) continue;
        const surface=l[y+dir*near], floor=l[y-dir*near];
        if(surface-floor<22 || floor>105 || floor>surface*.83) continue;
        let support=0;
        for(let j=1;j<=5;j++) {
          const k=y+dir*near*j;
          if(metal[k] && l[k]>floor+12) support++;
        }
        if(support<3 || l[y-dir*far]>Math.max(105,floor+45)) continue;
        const last=peaks.at(-1);
        if(last && y-last.y<near) {
          if(g>last.g) Object.assign(last,{g,y,floor});
        } else peaks.push({x,y,g,floor});
      }
      points.push(peaks.sort((a,b)=>b.g-a.g).slice(0,6));
    }
    // Vote in slope/intercept space. Each column gets one vote per bin.
    const binsize=Math.max(4,h*.007), lines=[];
    for(let k=-22;k<=22;k++) {
      const m=k*.02;
      const bins=new Map();
      for(const col of points) for(const p of col) {
        const j=Math.round((p.y-p.x*m)/binsize);
        let bin=bins.get(j);
        if(!bin) bins.set(j,bin={n:0,weight:0});
        if(bin.last===p.x) continue;
        bin.last=p.x;
        bin.n++;
        bin.weight+=Math.min(100,p.g)-p.floor;
      }
      for(const [j,bin] of bins) if(bin.n>=cols.length*.42)
        lines.push({m,y:j*binsize,score:bin.n+bin.weight/150});
    }
    const result=[];
    for(const line of lines.sort((a,b)=>b.score-a.score)) {
      if(result.some(e=>Math.abs(e.y-line.y)<h*.05)) continue;
      let {m,y}=line, n;
      for(const tolerance of [2*binsize,binsize]) {
        let sx=0,sy=0,xx=0,xy=0;
        n=0;
        for(const col of points) {
          const p=col.find(p=>Math.abs(p.y-y-p.x*m)<tolerance);
          if(!p) continue;
          n++; sx+=p.x; sy+=p.y; xx+=p.x*p.x; xy+=p.x*p.y;
        }
        if(n<cols.length*.55) break;
        m=(n*xy-sx*sy)/(n*xx-sx*sx);
        y=(sy-m*sx)/n;
      }
      if(n>=cols.length*.55) result.push({m,y,score:line.score,support:n/cols.length});
    }
    return result;
  }
  const falling=candidates(-1), rising=candidates(1);
  let best;
  for(const a of falling) for(const b of rising) {
    const gap=b.y-a.y;
    if(gap<h*.22 || Math.abs(a.m-b.m)>.24) continue;
    let dark=0;
    for(const {x,l} of cols) for(const t of [.18,.4,.6,.82]) {
      const j=Math.round((a.y+a.m*x)*(1-t)+(b.y+b.m*x)*t);
      if(l[j]<120) dark++;
    }
    if(dark<cols.length*2.6) continue;
    const score=a.score+b.score+dark/5;
    if(!best || score>best.score) best={a,b,score};
  }
  // A single strip is useful for the viewer, but provides no inter-rail gap.
  function single() {
    let strip;
    for(const top of rising) for(const bottom of falling) {
      const width=bottom.y-top.y;
      if(width<h*.07 || width>h*.38 || Math.abs(top.m-bottom.m)>.18) continue;
      const score=top.score+bottom.score;
      if(!strip || score>strip.score) strip={top,bottom,score};
    }
    if(strip) {
      const {top,bottom}=strip;
      const upper=top.y+bottom.y<h;
      const edge=upper?bottom:top, outer=upper?top:bottom;
      return {...miss,single:true,widthPx:bottom.y-top.y,
        [upper?'a':'b']:{...edge,outer:{y:outer.y,m:outer.m}}};
    }
    // A clipped rail may expose only its desk-facing edge.
    const options=[...falling.map(e=>[e,'a',e.y]),...rising.map(e=>[e,'b',h-e.y])];
    for(const [edge,key,d] of options.sort((a,b)=>b[0].score-a[0].score)) {
      if(d<h*.05 || d>h*.32 || edge.support<.68) continue;
      let metalCount=0;
      for(const {x,metal} of cols) for(const t of [.2,.45,.7,.9]) {
        const y=edge.y+edge.m*x;
        if(metal[Math.round(key==='a'?y*t:h-(h-y)*t)]) metalCount++;
      }
      if(metalCount>=cols.length*2.7)
        return {...miss,single:true,clipped:true,[key]:edge};
    }
    return miss;
  }
  if(!best) return single();
  const {a,b}=best;
  // Measure full width where the outside edge is also in frame.
  const widths=[];
  for(const [inner,outer,dir] of [[a,rising,-1],[b,falling,1]]) {
    const widthsHere=outer.filter(e=>Math.abs(e.m-inner.m)<.18)
      .map(e=>dir*(e.y-inner.y)).filter(d=>d>=h*.07 && d<h*.32);
    if(widthsHere.length) {
      const width=Math.max(...widthsHere);
      widths.push(width);
      const edge=outer.find(e=>dir*(e.y-inner.y)===width);
      inner.outer={m:edge.m,y:edge.y};
    }
  }
  if(!widths.length) return single();
  const widthPx=Math.max(...widths);

  let cross=null;
  for(const [edge,dir] of [[a,-1],[b,1]]) {
    let sx=0,sy=0,n=0,xx=0,yy=0;
    for(let x=0;x<w;x++) {
      const start=Math.round(edge.y+(x-mid)*edge.m);
      for(let d=0;d<widthPx;d++) {
        const y=start+dir*d;
        if(y<0 || y>=h) break;
        const i=4*(y*w+x),blue=data[i+2];
        if(blue>data[i]+14 && blue>data[i+1]+10) {
          sx+=x; sy+=y; xx+=x*x; yy+=y*y; n++;
        }
      }
    }
    const dx=Math.sqrt(xx/n-(sx/n)**2),dy=Math.sqrt(yy/n-(sy/n)**2);
    if(n>w*w*.00012 && Math.min(dx,dy)>w*.004 && Math.max(dx,dy)<w*.06 && n>(cross?.area||0))
      cross={x:sx/n,y:sy/n,area:n,side:dir};
  }
  return {pair:true,detector:"color-v1",w,h,a,b,widthPx,gap:b.y-a.y,centerY:(a.y+b.y)/2,
    yaw:Math.atan((a.m+b.m)/2)*180/Math.PI,cross};
}
if(typeof module!=='undefined') module.exports=trackRails;
