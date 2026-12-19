'use strict';

// Runs on the uncompressed camera canvas. Search for long parallel edges,
// then fit each edge using local gradient centroids across the frame.
function trackRails({data, width:w, height:h}) {
  const miss = {pair:false, w, h};
  if (h <= w || w < 240) return miss;
  const cols = [], mid = w/2;
  for (let x=10; x<w-10; x+=Math.ceil(w/48)) {
    const l = new Float32Array(h);
    for(let y=0;y<h;y++) {
      const i=4*(y*w+x);
      l[y]=(data[i]+2*data[i+1]+data[i+2])/4;
    }
    cols.push({x:x-mid,l});
  }
  let best;
  const d1=Math.round(.015*h),d2=Math.round(.042*h),d3=Math.round(.065*h);
  for(let k=-10;k<=10;k++) {
    const slope=k*.02, edges=[];
    for(let y=4;y<h-4;y+=2) {
      let sum=0;
      for(const {x,l} of cols) {
        const j=Math.round(y+x*slope);
        if(j>=3 && j<h-3) sum+=Math.max(-80,Math.min(80,l[j+3]-l[j-3]));
      }
      if(Math.abs(sum)<17*cols.length) continue;
      let dark=0;
      for(const {x,l} of cols) {
        const j=Math.round(y+x*slope);
        const sign=sum<0?1:-1;
        const inner=Math.max(l[j+sign*d1],l[j+sign*d2],l[j+sign*d3]);
        if(inner<110) dark+=(110-inner)/80;
      }
      edges.push({y,g:sum/cols.length,dark:dark/cols.length});
    }
    const peaks=edges.filter(e=>Math.abs(e.g)>17).sort((a,b)=>Math.abs(b.g)-Math.abs(a.g));
    const unique=[];
    for(const e of peaks) {
      if(unique.every(p=>Math.abs(p.y-e.y)>h*.03)) unique.push(e);
    }
    for(const a of unique) for(const b of unique) {
      if(a.g>=0 || b.g<=0 || b.y-a.y<h*.22) continue;
      const score=b.g-a.g+110*(a.dark+b.dark);
      if(!best || score>best.score) best={a,b,slope,score};
    }
  }
  if(!best) return miss;
  function fit(edge) {
    let n=0,sx=0,sy=0,xx=0,xy=0;
    for(const {x,l} of cols) {
      const j=Math.round(edge.y+x*best.slope);
      let weight=0,total=0;
      for(let y=j-7;y<=j+7;y++) {
        const g=(l[y+2]-l[y-2])*Math.sign(edge.g);
        if(g>8) { total+=y*g; weight+=g; }
      }
      if(weight<42) continue;
      const y=total/weight;
      n++; sx+=x; sy+=y; xx+=x*x; xy+=x*y;
    }
    if(n<cols.length*.65) return null;
    const m=(n*xy-sx*sy)/(n*xx-sx*sx);
    return {m,y:(sy-m*sx)/n};
  }
  const a=fit(best.a), b=fit(best.b);
  if(!a || !b || Math.abs(a.m-b.m)>.11) return miss;
  const widths=[];
  for(const [edge,dir] of [[a,-1],[b,1]]) {
    let peak=0,size=0;
    for(let d=Math.ceil(.07*h);d<h*.32;d++) {
      let score=0;
      for(const {x,l} of cols) {
        const j=Math.round(edge.y+edge.m*x+dir*d);
        if(j>=3 && j<h-3) score+=Math.min(80,dir*(l[j-3]-l[j+3]));
      }
      if(score>peak) { peak=score; size=d; }
    }
    if(peak>cols.length*16) widths.push(size);
  }
  if(!widths.length) return miss;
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
  return {pair:true,w,h,a,b,widthPx,gap:b.y-a.y,centerY:(a.y+b.y)/2,
    yaw:Math.atan((a.m+b.m)/2)*180/Math.PI,cross};
}
if(typeof module!=='undefined') module.exports=trackRails;
