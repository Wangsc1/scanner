export const modes = ['color', 'hd', 'shadow', 'erase', 'bright', 'sharp', 'save', 'gray', 'ink', 'invert'] as const
export type Mode = typeof modes[number]
export const filterTitles: Record<Mode, string> = {
  color: '原图', hd: '智能高清', shadow: '去阴影', erase: '去除手写', bright: '增亮',
  sharp: '增强锐化', save: '省墨', gray: '灰度', ink: '黑白', invert: '反色'
}
// Unlike strokes, textQuads stay on the decoded original (TL, TR, BR, BL; normalized, y down).
export type Edits = { crop?: 'auto' | 'manual' | 'checked', points: number[][], turns: number, mode: Mode, strength?: number, strokes?: number[][][], strokeGroups?: number[], manualOnly?: boolean, textQuads?: number[][][], textTurns?: number }
export type Change = Mode | 'rotate'

export function modified(previous: Edits | undefined, change: Change): Edits {
  const edits: Edits = previous ?? { points: [[0,0],[1,0],[1,1],[0,1]], turns: 0, mode: 'color' }
  if (change !== 'rotate') return { ...edits, mode: change }
  const points = edits.points.map(([x, y]) => [1 - y, x])
  points.unshift(points.pop()!)
  const strokes = edits.strokes?.map(line => line.map(([x, y]) => [1 - y, x]))
  return { ...edits, points, turns: (edits.turns + 1) % 4, ...(strokes ? { strokes } : {}) }
}

export const kernel = `
function orient(){
 // Limit large temporary canvas buffers while retaining the original source for restore.
 const ratio=Math.min(1,4096/Math.max(img.naturalWidth,img.naturalHeight),Math.sqrt(12582912/(img.naturalWidth*img.naturalHeight)));
 const w=Math.max(1,Math.round(img.naturalWidth*ratio)),h=Math.max(1,Math.round(img.naturalHeight*ratio)),t=edits.turns;
 source.width=t%2?h:w;source.height=t%2?w:h;
 const c=source.getContext('2d',{willReadFrequently:true});
 c.translate(source.width/2,source.height/2);c.rotate(t*Math.PI/2);
 c.imageSmoothingQuality='high';c.drawImage(img,-w/2,-h/2,w,h);
}
function straightFrame(w,h){
 const corners=edits.points;
 const automatic=edits.crop==='auto';
 const whole=[[0,0],[1,0],[1,1],[0,1]];
 if(w<2||h<2||corners.every(([x,y],i)=>Math.abs(x-whole[i][0])<1e-7&&Math.abs(y-whole[i][1])<1e-7))return null;
 const p=corners.map(([x,y])=>[x*(w-1),y*(h-1)]);
 const len=(i,j)=>Math.hypot(p[i][0]-p[j][0],p[i][1]-p[j][1]);
 const rw=Math.max(len(0,1),len(2,3)),rh=Math.max(len(0,3),len(1,2));
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=p;
 const ax=x1-x2,bx=x3-x2,cx=x0-x1+x2-x3,ay=y1-y2,by=y3-y2,cy=y0-y1+y2-y3;
 const det=ax*by-bx*ay;
 if(!Number.isFinite(det)||Math.abs(det)<1e-6)return null;
 const g=(cx*by-bx*cy)/det,t=(ax*cy-cx*ay)/det;
 const a=x1-x0+g*x1,b=x3-x0+t*x3,d=y1-y0+g*y1,e=y3-y0+t*y3;
 if(automatic){
  const minZ=1+Math.min(g,0)+Math.min(t,0),maxZ=1+Math.max(g,0)+Math.max(t,0);
  if(!(minZ>0)||maxZ/minZ>2.6)return null;
 }
 return {a,b,d,e,g,t,x0,y0,width:rw+1,height:rh+1};
}
// Search on both sides of the provisional quadrilateral in source pixels.
// A continuous boundary has support along the edge, not just at the corners.
function sheetBoundary(src,w,h,frame,side,outputSize){
 const {a,b,d,e,g,t,x0,y0,width,height}=frame;
 const horizontal=side%2===0,span=horizontal?width:height,depth=horizontal?height:width;
 const outer=side===1||side===2?1:0,sign=outer?-1:1;
 const n=Math.min(440,Math.round(span/3)),radius=Math.min(190,Math.ceil(depth*.06));
 if(n<36||radius<7)return null;
 const bins=2*radius+1,range=Math.max(3,Math.round(radius*.09));
 const back=new Int16Array(n*bins),strength=new Float32Array(n*bins),profile=new Int32Array(bins+6*range);
 let row=new Float32Array(bins),next=new Float32Array(bins);
 function diff(i,j){
  if(i<0||j<0)return 0;
  return (Math.abs(src[i]-src[j])+Math.abs(src[i+1]-src[j+1])+Math.abs(src[i+2]-src[j+2]))/3;
 }
 for(let k=0;k<n;k++){
  const pos=(k+.5)/n;
  for(let j=0;j<profile.length;j++){
   const q=outer+sign*(j-radius-3*range)/depth,U=horizontal?pos:q,V=horizontal?q:pos;
   const inv=1/(1+g*U+t*V),x=Math.round((a*U+b*V+x0)*inv),y=Math.round((d*U+e*V+y0)*inv);
   profile[j]=x>=0&&x<w&&y>=0&&y<h?(y*w+x)*4:-1;
  }
  // Estimate the local paper color from an interior strip, away from the seam.
  const refs=[];
  for(let z=radius*1.52|0;z<profile.length;z+=Math.max(1,radius>>4)){
   const idx=profile[z];if(idx>=0)refs.push(idx);
  }
  refs.sort((i,j)=>(src[i]+2*src[i+1]+src[i+2])-(src[j]+2*src[j+1]+src[j+2]));
  const ref=refs.length?refs[Math.floor(refs.length*.73)]:-1;
  // Dynamic programming balances a sustained color change against short gaps and abrupt jumps.
  for(let j=0;j<bins;j++){
   const i=j+3*range,lo=profile[i-range],hi=profile[i+range];
   const near=diff(profile[i-1],profile[i+1]),far=diff(lo,hi);
   const a1=lo<0?profile[i-1]:lo,b1=profile[i-3*range];
   const outside=Math.min(diff(a1,ref),b1<0?255:diff(b1,ref));
   const inside=Math.max(diff(profile[i+2],ref),diff(profile[i+Math.max(2,range>>1)],ref));
   const edge=Math.min(near,outside*1.4,lo<0?near:far*1.4);
   const value=ref<0||hi<0||inside>30?0:Math.min(42,edge)*Math.exp(-inside*.085);
   strength[k*bins+j]=value;
   let best=row[j],prev=j;
   for(let z=Math.max(0,j-4);z<=Math.min(bins-1,j+4);z++){
    const cost=row[z]-Math.abs(z-j)*8;
    if(cost>best){best=cost;prev=z}
   }
   back[k*bins+j]=prev;
   next[j]=best+value-Math.abs(j-radius)*7/radius;
  }
  const swap=row;row=next;next=swap;
 }
 let last=0;
 for(let i=1;i<bins;i++)if(row[i]>row[last])last=i;
 const path=new Float32Array(n),valid=new Uint8Array(n);
 let count=0;
 for(let k=n-1;k>=0;k--){
  path[k]=last-radius;
  if(strength[k*bins+last]>=8){valid[k]=1;count++}
  last=back[k*bins+last];
 }
 if(count<n*.42)return null;
 // A short interruption (ink, a shadow or a clipped corner) must not pull the seam into the page.
 let first=-1;
 for(let k=0;k<=n;k++){
  if(k<n&&!valid[k])continue;
  if(k-first>1){
   const start=first<0?path[k]:path[first],end=k<n?path[k]:start;
   for(let j=first+1;j<k;j++)path[j]=start+(end-start)*(j-first)/(k-first);
  }
  first=k;
 }
 // Fit a trend across the entire side. Short deviations bracketed by matching
 // paper edges are more likely to be ink touching the margin than a fold.
 const groups=16,step=n/groups,breaks=[];
 for(let k=0;k<groups;k++){
  const a=Math.round(k*step),b=Math.round((k+1)*step);
  const window=Array.from(path.subarray(a,b)).sort((x,y)=>x-y);
  breaks.push(window[window.length>>1]);
 }
 const cutoff=Math.max(2.5,depth*.0028);
 for(let i=1;i<groups-1;i++){
  for(let j=i+1;j<=Math.min(i+3,groups-1);j++){
   const start=breaks[i-1],end=breaks[j],len=j-i+1,delta=(end-start)/len;
   if(Math.abs(delta)>cutoff*1.7)continue;
   if(i>=2&&Math.abs(start-breaks[i-2]-delta)>cutoff)continue;
   if(j+1<groups&&Math.abs(breaks[j+1]-end-delta)>cutoff)continue;
   const lo=Math.round((i-.5)*step),hi=Math.round((j+.5)*step);
   for(let k=lo;k<hi;k++){
    const line=start+delta*(k-lo)/step;
    if(path[k]-line>2*cutoff)valid[k]=0;
   }
  }
 }
 let prev=-1;
 for(let k=0;k<n;k++){
  if(!valid[k])continue;
  if(prev>=0&&k-prev>1)for(let j=prev+1;j<k;j++)path[j]=path[prev]+(path[k]-path[prev])*(j-prev)/(k-prev);
  prev=k;
 }
 const smoothed=new Float32Array(n),r=Math.max(4,Math.round(n*.018));
 for(let i=0;i<n;i++){
  let sx=0,sy=0,sxx=0,sxy=0,num=0;
  for(let j=Math.max(0,i-r);j<=Math.min(n-1,i+r);j++){
   const x=j-i,y=path[j];sx+=x;sy+=y;sxx+=x*x;sxy+=x*y;num++;
  }
  const det=num*sxx-sx*sx;
  smoothed[i]=det>0?(sy*sxx-sx*sxy)/det:path[i];
 }
 const line=new Float32Array(outputSize);
 for(let i=0;i<outputSize;i++){
  const u=(i+.5)*n/outputSize-.5,l=Math.max(0,Math.min(n-2,Math.floor(u)));
  const edge=smoothed[l]+(smoothed[l+1]-smoothed[l])*(u-l);
  line[i]=sign*(edge+1.65)/depth;
 }
 return line;
}
// Adjacent curves move each other's endpoints. Register the four corners before
// sampling the interior, so a curved side doesn't expose a wedge at the next edge.
function registerEdges(lines){
 function offset(side,t){
  const line=lines[side];if(!line)return 0;
  const last=line.length-1,k=Math.max(0,Math.min(last,t*last)),i=Math.min(last-1,Math.floor(k));
  return line[i]+(k-i)*(line[i+1]-line[i]);
 }
 function corner(x,y){
  let u=x,v=y;
  for(let i=0;i<4;i++){u=x+offset(x?1:3,v);v=y+offset(y?2:0,u)}
  return [u,v];
 }
 const a=corner(0,0),b=corner(1,0),c=corner(1,1),d=corner(0,1);
 function remap(side,start,end){
  const line=lines[side];if(!line)return null;
  return line.map((_,i)=>offset(side,start+(end-start)*i/(line.length-1)));
 }
 return [remap(0,a[0],b[0]),remap(1,b[1],c[1]),remap(2,d[0],c[0]),remap(3,a[1],d[1])];
}
// Recheck actual source pixels where adjacent edges meet or the paper curls.
// Only follow a region that is continuous with the exterior, not isolated ink.
function verifySeams(src,w,h,frame,bounds){
 const {a,b,d,e,g,t,x0,y0,width,height}=frame;
 function sample(u,v){
  const z=1+u*g+v*t,x=Math.round((a*u+b*v+x0)/z),y=Math.round((d*u+e*v+y0)/z);
  return x<0||x>=w||y<0||y>=h?-1:4*(y*w+x);
 }
 function distance(i,j){return (Math.abs(src[i]-src[j])+Math.abs(src[i+1]-src[j+1])+Math.abs(src[i+2]-src[j+2]))/3}
 return bounds.map((line,side)=>{
  if(!line)return null;
  const horizontal=side%2===0,sign=side===0||side===3?1:-1,end=line.length-1;
  const depth=horizontal?height:width,limit=Math.min(32,Math.ceil(depth*.014));
  const a=horizontal?bounds[3]:bounds[0],b=horizontal?bounds[1]:bounds[2];
  const first=a?a[sign>0?0:a.length-1]:0,last=b?1+b[sign>0?0:b.length-1]:1;
  const inset=new Uint8Array(line.length),mark=new Uint8Array(line.length);
  for(let k=0;k<=end;k++){
   const pos=first+(last-first)*k/end,base=(sign>0?0:1)+line[k];
   const at=n=>horizontal?sample(pos,base+sign*n/depth):sample(base+sign*n/depth,pos);
   const outside=at(-6),near=at(-3),edge=at(0),inside=at(limit),beyond=at(limit+6);
   if(outside<0||near<0||edge<0||inside<0||beyond<0)continue;
   const gap=distance(outside,inside);
   // Ink touching the boundary can match the desk in brightness, but not in hue.
   function colored(i){
    const dr=src[i]-src[outside],dg=src[i+1]-src[outside+1],db=src[i+2]-src[outside+2];
    return Math.max(dr,dg,db)-Math.min(dr,dg,db)>48;
   }
   if(colored(edge)){mark[k]=1;continue}
   if(gap<32||distance(edge,outside)>gap*.56||distance(outside,near)>gap*.36)continue;
   if(distance(outside,beyond)<gap*.56||src[inside+1]<src[outside+1]-35)continue;
   for(let j=1;j<limit;j++){
    const i=at(j);if(i<0)break;
    if(distance(i,outside)<gap*.65){
     if(!colored(i))continue;
     mark[k]=j+1;inset[k]=j;break;
    }
    inset[k]=j+1;break;
   }
  }
  const extra=new Float32Array(line.length);
  for(let k=0;k<=end;k++){
   if(!inset[k])continue;
   let longest=0,hits=0;
   for(let u=Math.max(k-3,0);u<=Math.min(k+3,end);u++)if(inset[u]){hits++;longest=Math.max(longest,inset[u])}
   if(hits>=3)extra[k]=longest;
  }
  // Bound the change per sample to keep a local corner correction from kinking text lines.
  const step=.24*(horizontal?width:height)/end;
  for(let k=1;k<=end;k++)extra[k]=Math.max(extra[k],extra[k-1]-step);
  for(let k=end-1;k>=0;k--)extra[k]=Math.max(extra[k],extra[k+1]-step);
  // Smoothing a neighboring desk patch must not extend across an ink stop.
  for(let k=0;k<=end;k++)if(mark[k])extra[k]=Math.min(mark[k]-1,extra[k]);
  for(let k=1;k<=end;k++)extra[k]=Math.min(extra[k],extra[k-1]+step);
  for(let k=end-1;k>=0;k--)extra[k]=Math.min(extra[k],extra[k+1]+step);
  const adjusted=line.map((value,k)=>value+sign*extra[k]/depth);
  // Recheck the strip actually being discarded, not just the initial corners.
  // Repeated light strokes surrounded by dark pixels can be a printed title.
  let maxInset=0;
  for(const value of adjusted)maxInset=Math.max(maxInset,sign*value*depth);
  if(maxInset>=5){
   const span=horizontal?width:height,step=Math.max(1,Math.floor(span/1400));
   const edge=sign>0?0:1;
   const lum=(u,v)=>{
    const i=horizontal?sample(u,v):sample(v,u);
    return i<0?-1:(77*src[i]+150*src[i+1]+29*src[i+2])>>8;
   };
   let rows=0;
   for(let j=1;j<maxInset;j+=step){
    const v=edge+sign*j/depth;
    let peaks=0,stems=0,dark=-Infinity,white=false;
    for(let x=4*step;x<span-4*step;x+=step){
     const u=x/span;
     if(sign*adjusted[Math.round(u*end)]*depth<=j){dark=-Infinity;white=false;continue}
     const m=lum(u,v);
     if(m>=0&&m<145){
      if(white&&x-dark<=Math.max(step*8,span*.05))stems++;
      dark=x;white=false;
     }else if(m>210)white=true;
     if(m<165)continue;
     const l=lum(u-4*step/span,v),r=lum(u+4*step/span,v);
     if(l<0||r<0||m-Math.max(l,r)<55)continue;
     if(++peaks>=4)break;
     x+=2*step;
    }
    if((peaks>=4||stems>=2)&&++rows>=2)return null;
   }
  }
  return adjusted;
 });
}
// Track long, narrow ink ridges on a low-cost sampling of the rectified page.
// A grid needs repeated lines in both directions; text and isolated rules are not anchors.
function tableLines(gray,w,h,vertical,guard){
 const span=vertical?h:w,depth=vertical?w:h,stride=vertical?1:w;
 const n=Math.min(168,Math.floor(span/4)),step=(span-1)/(n-1),tracks=[],active=[];
 for(let k=0;k<n;k++){
  const u=Math.round(k*step),base=vertical?u*w:u,peaks=[];
  for(let j=5;j<depth-5;j++){
   const idx=base+j*stride,l=gray[idx];
   if(l>gray[idx-stride]||l>=gray[idx+stride])continue;
   const bg=Math.min(gray[idx-4*stride],gray[idx+4*stride]);
   if(bg-l<32)continue;
   let sum=0,weight=0;
   for(let q=-3;q<=3;q++){
    const ink=Math.max(0,bg-gray[idx+q*stride]-8);
    sum+=ink*q;weight+=ink;
   }
   peaks.push(j+sum/weight);
  }
  for(let z=active.length-1;z>=0;z--){
   const line=active[z],last=line[line.length-1],gap=k-last.x;
   if(gap>3){active.splice(z,1);if(line.length>=n*.24)tracks.push(line);continue}
   const prev=line[Math.max(0,line.length-4)];
   const slope=(last.y-prev.y)/Math.max(1,last.x-prev.x);
   let pick=-1,error=1.2+step*.14*gap;
   for(let i=0;i<peaks.length;i++){
    const dist=Math.abs(peaks[i]-last.y-slope*gap);
    if(dist<error&&Math.abs(peaks[i]-last.y)<1.2+step*.19*gap){pick=i;error=dist}
   }
   if(pick>=0){line.push({x:k,y:peaks[pick]});peaks.splice(pick,1)}
  }
  for(const y of peaks)active.unshift([{x:k,y}]);
 }
 tracks.push(...active);
 const lines=[];
 for(const path of tracks){
  if(path.length<n*.24)continue;
  const start=path[0].x,end=path[path.length-1].x;
  if(path.length<(end-start+1)*.86)continue;
  const center=path.reduce((s,p)=>s+p.y,0)/path.length;
  if(center<depth*.022||center>depth*.978)continue;
  if(path.some(p=>Math.abs(p.y-center)>depth*.035))continue;
  const values=new Float32Array(n);
  for(let i=0;i<path.length;i++){
   const p=path[i],last=path[Math.max(0,i-1)];
   values[p.x]=p.y;
   for(let j=last.x+1;j<p.x;j++)values[j]=last.y+(p.y-last.y)*(j-last.x)/(p.x-last.x);
  }
  const smooth=new Float32Array(n);
  for(let j=start;j<=end;j++){
   const lo=Math.max(start,j-2),hi=Math.min(end,j+2);
   let sum=0;for(let i=lo;i<=hi;i++)sum+=values[i];
   smooth[j]=(sum/(hi-lo+1)-center)/(depth-1);
  }
  if(guard)guard.ruled=true; // Even a single long rule can contradict a text-only shear.
  lines.push({center:center/(depth-1),start,end,smooth});
 }
 lines.sort((a,b)=>a.center-b.center);
 const guides=lines.filter((l,i)=>!i||l.center-lines[i-1].center>.009);
 if(guides.length<3||guides[guides.length-1].center-guides[0].center<.18)return null;
 return {guides,n};
}
function tableField([horizontal,vertical],w,h){
 if(!horizontal||!vertical)return null;
 const rows=horizontal.guides,cols=vertical.guides;
 let crosses=0;
 for(const row of rows)for(const col of cols){
  const x=col.center*(horizontal.n-1),y=row.center*(vertical.n-1);
  if(x>=row.start-3&&x<=row.end+3&&y>=col.start-3&&y<=col.end+3)crosses++;
 }
 if(crosses<9||rows.length+cols.length<8)return null;
 // Missing sections in merged cells inherit the longer, neighboring lines.
 function field({guides,n},x,y){
  const pos=x*(n-1);let top=0,bottom=1,a=0,b=0;
  for(const l of guides){
   if(pos<l.start-2||pos>l.end+2)continue;
   const u=Math.max(l.start,Math.min(l.end,pos)),i=Math.min(l.end-1,Math.floor(u));
   const delta=l.smooth[i]+(l.smooth[i+1]-l.smooth[i])*(u-i);
   if(y<l.center){bottom=l.center;b=delta;break}
   top=l.center;a=delta;
  }
  return a+(b-a)*(y-top)/(bottom-top);
 }
 const N=97,dx=new Float32Array(N*N),dy=new Float32Array(N*N);
 let max=0;
 for(let j=0,k=0;j<N;j++)for(let i=0;i<N;i++,k++){
  const u=i/(N-1),v=j/(N-1);
  dx[k]=field(vertical,v,u);dy[k]=field(horizontal,u,v);
  max=Math.max(max,Math.abs(dx[k])*w,Math.abs(dy[k])*h);
 }
 if(max<.9)return null;
 // A correction must vanish at the paper rim. Limit local stretch at merged cells.
 for(const field of [dx,dy]){
  const limit=.19/(N-1);
  for(const stride of [1,N])for(let q=0;q<N;q++){
   const start=stride===1?q*N:q,end=start+(N-1)*stride;
   field[start]=field[end]=0;
   for(let i=start+stride;i<end;i+=stride)field[i]=Math.max(field[i-stride]-limit,Math.min(field[i-stride]+limit,field[i]));
   for(let i=end-stride;i>start;i-=stride)field[i]=Math.max(field[i+stride]-limit,Math.min(field[i+stride]+limit,field[i]));
  }
 }
 return {dx,dy,N};
}
// Find persistent gutters and ruled column dividers before linking fragments.
// A single blank in a paragraph is not a column break.
function columnBreaks(gray,ink,w,h,step){
 const count=new Uint32Array(w),ruling=new Uint32Array(w),cuts=[];
 // A short table must not split full-width paragraphs above or below it.
 const minRule=h*.60;
 for(let y=0,k=0;y<h;y++)for(let x=0;x<w;x++,k++){
  count[x]+=ink[k];
  if(x>=step&&x<w-step&&Math.min(gray[k-step],gray[k+step])-gray[k]>36)ruling[x]++;
 }
 const near=Math.max(step*6,Math.round(w*.10));
 for(let x=Math.floor(w*.12);x<w*.88;x++){
  const rule=ruling[x]>minRule;
  if(!rule&&count[x]>h*.026)continue;
  const start=x;
  while(x+1<w*.89&&(rule?ruling[x+1]>minRule:count[x+1]<=h*.026&&ruling[x+1]<=minRule))x++;
  const narrow=!rule&&x-start<Math.max(3*step,w*.039);
  if(!rule&&(x-start<Math.max(2*step,w*.024)||ruling[x+1]>minRule))continue;
  const cut=Math.round((start+x)/2);
  if(start<near||x+near>=w||cut-(cuts[cuts.length-1]??0)<w*.12)continue;
  const reach=rule?Math.min(start,w-1-x,Math.round(w*.16)):near;
  let bands=0,clear=0;
  for(let j=0;j<12;j++){
   let left=0,right=0;
   for(let y=Math.floor(j*h/12);y<(j+1)*h/12;y+=2)for(let k=step;k<=reach;k+=2){
    left+=ink[y*w+start-k];right+=ink[y*w+x+k];
   }
   if(Math.min(left,right)<=h*near*.00045)continue;
   bands++;
   if(narrow){
    let marks=0;
    for(let y=Math.floor(j*h/12);y<(j+1)*h/12;y++)for(let k=start+2;k<x-1;k++)marks+=ink[y*w+k];
    if(marks<3)clear++;
   }
  }
  // A narrow gutter needs repeated blank space between populated text bands.
  if(narrow?clear>=7&&clear>=bands*.8:bands>=5)cuts.push(cut);
 }
 return cuts;
}
function textGuides(gray,w,h){
 const ink=new Uint8Array(w*h),threshold=new Uint8Array(w),r=Math.max(6,Math.round(w*.017));
 for(let y=0;y<h;y++){
  if(y%r===0){
   threshold.fill(0);
   for(let v=Math.max(0,y-r);v<Math.min(h,y+2*r);v+=3)for(let x=0;x<w;x++)threshold[x]=Math.max(threshold[x],gray[v*w+x]);
  }
  for(let x=0;x<w;x++)ink[y*w+x]=gray[y*w+x]<threshold[x]*.76?1:0;
 }
 const step=Math.max(5,Math.round(w/105)),cuts=columnBreaks(gray,ink,w,h,step);
 if(!cuts.length)return traceColumn(ink,w,h,step);
 const fragments=[],lines=[];
 let low=0;
 for(const high of [...cuts,w]){
  const width=high-low,part=new Uint8Array(width*h);
  for(let y=0;y<h;y++)part.set(ink.subarray(y*w+low,y*w+high),y*width);
  const result=traceColumn(part,width,h,Math.max(5,Math.min(step,Math.round(width/39))),true);
  for(const l of new Set([...result.fragments,...result.lines])){
   l.low=low;l.high=high;
   for(const p of l.points)p.x+=low;
  }
  lines.push(...result.lines);fragments.push(...result.fragments);low=high;
 }
 return {fragments,lines};
}
function traceColumn(ink,w,h,step,split=false){
 const strips=Math.floor(w/step),lines=[],active=[];
 for(let k=1;k<strips-1;k++){
  const left=(k-1)*step,end=left+step*3,peaks=[];
  let first=-1,last=-1,black=0,solid=0;
  for(let y=0;y<=h+1;y++){
   let n=0;if(y<h)for(let x=left;x<end;x++)n+=ink[y*w+x];
   if(n>=step*.42){
    if(first<0)first=y;
    last=y;black+=n;solid+=n>=step*2.7?1:0;
   }else if(first>=0&&y-last>=2){
    const height=last-first+1;
    if(height>=6&&height<=step*4&&solid<=height*.22&&black>=height*step*.59&&black<height*step*1.95){
     peaks.push({x:k,y:(first+last)/2,height});
    }
    first=-1;solid=black=0;
   }
  }
  for(let i=active.length-1;i>=0;i--){
   const path=active[i],tail=path[path.length-1],gap=k-tail.x;
   if(gap>5){if(path.length>=6)lines.push(path);active.splice(i,1);continue}
   let best=-1,err=Math.min(0.65*tail.height,step*.23*gap+2.25);
   for(let j=0;j<peaks.length;j++){
    const p=peaks[j];if(Math.abs(p.height-tail.height)>Math.max(4,tail.height*.58))continue;
    const d=Math.abs(p.y-tail.y);if(d<err){best=j;err=d}
   }
   if(best>=0)path.push(peaks.splice(best,1)[0]);
  }
  for(const p of peaks)active.unshift([p]);
 }
 lines.push(...active);
 const guides=[];
 lines.sort((a,b)=>a[0].x-b[0].x);
 for(let i=0;i<lines.length;i++){
  const path=lines[i];if(path.length<4)continue;
  for(let j=i+1;j<lines.length;j++){
   const next=lines[j];if(next.length<4)continue;
   const a=path[path.length-1],b=next[0],gap=b.x-a.x;
   if(gap>8)break;
   if(gap>=-4&&Math.abs(a.y-b.y)<Math.max(5,a.height*.68)&&Math.abs(a.height-b.height)<a.height*.8){
    path.push(...next.filter(p=>p.x>a.x));next.length=0;
   }
  }
  if(path.length<7)continue;
  const lo=path[0].x,hi=path[path.length-1].x;
  if(path.length<(hi-lo+1)*.68)continue;
  const center=path.reduce((s,p)=>s+p.y,0)/path.length;
  const height=path.reduce((s,p)=>s+p.height,0)/path.length;
  if(height>step*3.4||path.some(p=>Math.abs(p.y-center)>height*1.6))continue;
  if(hi-lo<Math.max(7,height*4/step))continue;
  // Coefficients fitted offline on synthetically warped Chinese and mixed-script lines.
  const values=path.map(p=>p.y-center);
  const derivative=values.slice(1).map((v,i)=>v-values[i]);
  const second=derivative.slice(1).map((v,i)=>v-derivative[i]);
  const deviation=a=>{
   const mean=a.reduce((s,v)=>s+v,0)/a.length;
   return Math.sqrt(a.reduce((s,v)=>s+(v-mean)**2,0)/a.length);
  };
  const coherent=values.slice(1).reduce((s,v,i)=>s+Math.abs(v+values[i]),0)/(values.length-1);
  const score=-2.16677-1.51537*deviation(values)+.17455*(Math.max(...values)-Math.min(...values))
   -1.62815*deviation(derivative)-.83179*deviation(second)+3.88429*coherent;
  if(score<.8&&hi-lo<strips*.24)continue;
  const coeff=[.15966,.34920,.27106,.16832,.05352];
  const points=path.map((p,i)=>{
   let dy=values[i]*coeff[0];
   for(let j=1;j<coeff.length;j++)dy+=.5*coeff[j]*(values[Math.max(0,i-j)]+values[Math.min(values.length-1,i+j)]);
   return {x:(p.x+.5)*step,dy};
  });
  guides.push({center,height,points,span:(hi-lo)*step,score});
 }
 return {fragments:guides,lines:traceRows(guides,ink,w,h,step,split)};
}
// Re-track complete baselines through short gaps. A comma or a short Latin
// letter is not the top or bottom of a full line of text.
function traceRows(guides,ink,w,h,step,split){
 const rows=[];
 for(const seed of guides.slice().sort((a,b)=>b.span-a.span)){
  const {height,points}=seed;
  if(seed.span<w*.23||height<7)continue;
  const middle=points[points.length>>1],start=middle.x,cy=middle.dy+seed.center;
  if(rows.some(r=>r.points.some(p=>p.x===start&&Math.abs(p.dy+r.center-cy)<.65*height)))continue;
  function follow(sign){
   let y=cy,gap=0,slope=0;
   const path=[];
   for(let x=start;x>=step&&x<w-step;x+=sign*step){
    const lo=Math.max(0,Math.round(y-height*.78)),hi=Math.min(h-1,Math.round(y+height*.78));
    const left=Math.max(0,Math.round(x-step*1.55)),right=Math.min(w,Math.round(x+step*1.55));
    let top=hi,bottom=lo,total=0,rules=0;
    for(let j=lo;j<=hi;j++){
     let n=0;
     for(let i=left;i<right;i++)n+=ink[j*w+i];
     if(n>=2){top=Math.min(top,j);bottom=j;total+=n}
     if(n>=(right-left)*.94)rules++;
    }
    const mid=(top+bottom)/2,depth=bottom-top+1;
    if(depth<height*.74||depth>height*1.36||total<height*step*.45||rules>height*.24||Math.abs(mid-y)>height*.31){
     if(++gap*step>height*1.7)break;
     y+=slope;continue;
    }
    const last=path[path.length-1];
    if(last)slope=.55*slope+.45*Math.max(-step*.15,Math.min(step*.15,(mid-last.dy)/(gap+1)));
    path.push({x,dy:mid});gap=0;y=mid+slope;
   }
   return path;
  }
  const a=follow(-1).reverse(),b=follow(1);
  if(a.length&&b.length&&a[a.length-1].x===b[0].x)b.shift();
  const path=a.concat(b);
  if(path.length<14)continue;
  const span=path[path.length-1].x-path[0].x;
  if(span<Math.max(w*.36,seed.span*.92)||path.length*step<span*.76)continue;
  const center=path.reduce((s,p)=>s+p.dy,0)/path.length;
  for(const p of path)p.dy-=center;
  const smooth=path.map(({x},i)=>{
   let sum=0,weight=0,sx=0,xx=0,xy=0;
   for(let j=Math.max(0,i-4);j<=Math.min(path.length-1,i+4);j++){
    const dx=(path[j].x-x)/step,t=Math.max(0,5-Math.abs(dx));
    sum+=t*path[j].dy;weight+=t;
    if(split){sx+=t*dx;xx+=t*dx*dx;xy+=t*dx*path[j].dy}
   }
   // Short rows lose much of their curvature if the end points are averaged inward.
   const det=weight*xx-sx*sx;
   return {x,dy:det>1?(xx*sum-sx*xy)/det:sum/weight};
  });
  rows.push({points:smooth,center,height,span,score:seed.score,tracked:true});
 }
 if(rows.length<3)return guides;
 return rows.concat(guides.filter(g=>!rows.some(r=>{
  const p=g.points[g.points.length>>1];
  return r.points.some(q=>Math.abs(p.x-q.x)<=step&&Math.abs(p.dy+g.center-q.dy-r.center)<.6*g.height);
 })));
}
// A tilted baseline is not a bend. Compare only the residuals over the same span.
function detrend(points,tilt=0){
 let x=0,y=0,xx=0,xy=0;
 for(const p of points){x+=p.x;y+=p.dy;xx+=p.x*p.x;xy+=p.x*p.dy}
 const n=points.length,slope=(xy-x*y/n)/Math.max(1,xx-x*x/n);
 let sum=0;
 for(const p of points){p.bend=p.dy-y/n-slope*(p.x-x/n);sum+=p.bend*p.bend}
 return Math.sqrt((sum+tilt*slope*slope*(xx-x*x/n))/n);
}
function relatedLines(a,b,local){
 const gap=Math.abs(a.center-b.center),height=Math.max(a.height,b.height);
 if(gap<height*.7||gap>height*9)return false;
 const p=a.points,q=b.points;
 const lo=Math.max(p[0].x,q[0].x),hi=Math.min(p[p.length-1].x,q[q.length-1].x);
 if(hi-lo<Math.max(height*4,.52*Math.min(a.span,b.span)))return false;
 // A broken line and a long line have different centers and slopes. Refit on
 // their shared interval before comparing the direction of their curvature.
 const left=[],right=[];
 for(let i=0,j=0;i<p.length&&j<q.length;){
  if(p[i].x<q[j].x)i++;
  else if(p[i].x>q[j].x)j++;
  else{
   left.push({x:p[i].x,dy:p[i].dy});right.push({x:q[j].x,dy:q[j].dy});
   i++;j++;
  }
 }
 const n=left.length;if(n<7)return false;
 const x=detrend(left),y=detrend(right);
 let cross=0,raw=0,sx=0,sy=0;
 for(let j=0;j<n;j++){
  const a=left[j],b=right[j];
  cross+=a.bend*b.bend;raw+=a.dy*b.dy;sx+=a.dy;sy+=b.dy;
 }
 if(!local&&Math.min(x,y)>.4)return cross>n*.62*x*y&&Math.min(x,y)>.24*Math.max(x,y);
 // A short common span can sample just one flank of a larger, verified curve.
 if(!local&&Math.min(a.score,b.score)<10)return false;
 const dx=detrend(left,1),dy=detrend(right,1);
 return raw-sx*sy/n>n*.78*dx*dy&&Math.min(dx,dy)>.25*Math.max(dx,dy);
}
// Learned on synthetic columns. Compare overlapping baselines after removing
// the offset between rows, so indentation cannot change the line spacing.
function refineColumnLine(line,lines){
 const {points,center,height,low,span}=line;
 const n=points.length,neighbors=[];
 for(const row of lines){
  if(row.low!==low||row===line||!row.tracked)continue;
  const dist=Math.abs(row.center-center)/height;
  if(dist<.8||dist>9||Math.abs(row.height-height)>height*.4)continue;
  const p=row.points,overlap=Math.min(p[p.length-1].x,points[n-1].x)-Math.max(p[0].x,points[0].x);
  if(overlap<.76*span)continue;
  let shift=0,count=0,j=0;
  for(const a of points){
   while(j<p.length&&p[j].x<a.x)j++;
   if(j===p.length)break;
   if(p[j].x===a.x){shift+=a.dy-p[j].dy;count++}
  }
  if(count>n*.64)neighbors.push({p,shift:shift/count,weight:1/(1+dist*dist*.16),j:0});
 }
 const refined=points.map(({x,dy},i)=>{
  let sum=0,weight=0;
  for(const m of neighbors){
   while(m.j<m.p.length&&m.p[m.j].x<x)m.j++;
   const q=m.p[m.j];
   if(!q||q.x!==x)continue;
   sum+=m.weight*(q.dy+m.shift-dy);weight+=m.weight;
  }
  const delta=sum/Math.max(.7,weight);
  const left=points[Math.max(0,i-3)],right=points[Math.min(n-1,i+3)];
  const curve=left.dy+(right.dy-left.dy)*(x-left.x)/(right.x-left.x)-dy;
  const end=Math.max(0,1-Math.min(i,n-1-i)/4);
  const narrow=Math.min(1,140/span);
  const value=dy*(1.03018-.00143*end+.02462*narrow)+delta*(.30240+.26813*end)+curve*(.49312-.29446*narrow);
  return {x,dy:value};
 });
 const offset=refined.reduce((sum,p)=>sum+p.dy,0)/n;
 for(const p of refined)p.dy-=offset;
 return refined;
}
function alignText(gray,w,h,mesh,original,axes){
 const N=mesh?.N??97,dx=mesh?mesh.dx.slice():new Float32Array(N*N),dy=mesh?mesh.dy.slice():new Float32Array(N*N);
 const image=mesh?new Uint8Array(w*h):gray;
 if(mesh){
  for(let y=0,p=0;y<h;y++)for(let x=0;x<w;x++,p++){
   const u=x*(N-1)/(w-1),v=y*(N-1)/(h-1),j=Math.min(N-2,v|0),i=Math.min(N-2,u|0),k=j*N+i;
   const a=u-i,b=v-j,wa=(1-a)*(1-b),wb=a*(1-b),wc=(1-a)*b,wd=a*b;
   const X=x+w*(wa*dx[k]+wb*dx[k+1]+wc*dx[k+N]+wd*dx[k+N+1]);
   const Y=y+h*(wa*dy[k]+wb*dy[k+1]+wc*dy[k+N]+wd*dy[k+N+1]);
   image[p]=gray[Math.round(Y)*w+Math.round(X)]??255;
  }
 }
 const lines=mesh?textGuides(image,w,h).lines:original;
 const guides=lines.filter(l=>{
  const width=l.high!=null?l.high-l.low:w;
  if(l.span<Math.max(width*.10,l.height*5))return false;
  if(l.high!=null&&l.tracked){
   l.local=false;
   return detrend(l.points)>Math.max(.43,l.height*.028);
  }
  if(l.score<.8)return false;
  // In a narrow column the observable part of a curve may be nearly linear.
  l.local=l.span<width*.2;
  return l.local?l.score>=3&&detrend(l.points,1)>.95:detrend(l.points)>Math.max(.58,l.height*.036);
 });
 if(guides.length<2)return mesh;
 const sum=new Float32Array(N*N),weight=new Float32Array(N*N);
 const supported=new Set();
 for(const line of guides){
  const {center,height,low=0,high=w}=line,lo=line.points[0].x,hi=lo+line.span;
  // Short fragments of a broken line should follow the surrounding full lines.
  if(line.local&&guides.some(g=>!g.local&&Math.abs(g.center-center)<height*7&&
    Math.min(hi,g.points[g.points.length-1].x)-Math.max(lo,g.points[0].x)>line.span*.55))continue;
  const required=(line.local||line.score<.8)?2:1;
  let support=0;
  for(const other of guides){
   if(other.low===line.low&&other.local===line.local&&relatedLines(line,other,line.local))support++;
   if(support>=required)break;
  }
  if(support<required)continue;
  supported.add(line);
  const width=high-low;
  const points=line.tracked&&width<w?refineColumnLine(line,lines):line.points;
  // If the column gutter is too narrow to absorb the shift at a line end,
  // translate the row as a whole instead of pulling just its first character.
  let offset=0;
  if(width<w&&line.tracked){
   const first=points[0].dy,last=points[points.length-1].dy;
   const head=Math.max(0,lo-low)*.085,tail=Math.max(0,high-hi)*.085;
   const min=Math.max(-head-first,-tail-last),max=Math.min(head-first,tail-last);
   offset=Math.max(-height*.26,Math.min(height*.26,min>max?(min+max)*.5:Math.min(max,Math.max(min,0))));
  }
  // Grid interpolation attenuates bends spanning only a few cells.
  const gain=line.tracked?1+.15*clamp((.30-width/w)*12,1):1;
  const confidence=line.local?1:Math.min(1,((hi-lo)/(width*.63))**2);
  for(let x=1,pos=0;x<N-1;x++){
   const X=x*(w-1)/(N-1),margin=Math.max(0,lo-X,X-hi);
   if(margin>height*3.5||X<low||X>=high)continue;
   while(pos<points.length-2&&points[pos+1].x<X)pos++;
   const p=points[pos],q=points[pos+1],shift=p.dy+(q.dy-p.dy)*clamp((X-p.x)/(q.x-p.x),1);
   for(let y=1;y<N-1;y++){
    const Y=y*(h-1)/(N-1),dist=Math.abs(Y-center)/height;
    if(dist>8)continue;
    const k=y*N+x,t=confidence/(1+dist*dist*.5);
    const support=clamp(1-Math.max(0,margin/height-1.6)/1.9,1);
    sum[k]+=t*(shift+offset)*support*gain;weight[k]+=t*support;
   }
  }
 }
 if(supported.size<2)return mesh;
 // Do not let a curved paragraph bend the straight lines just above or below it.
 for(const line of lines){
  if(!line.tracked||(line.high!=null&&supported.has(line))||detrend(line.points,1)>.72)continue;
  const lo=line.points[0].x,hi=lo+line.span;
  for(let y=1;y<N-1;y++){
   const dist=Math.abs(y*(h-1)/(N-1)-line.center)/line.height;
   if(dist>1.5)continue;
   for(let x=1;x<N-1;x++){
    const X=x*(w-1)/(N-1);
    if(X>=lo&&X<=hi)weight[y*N+x]+=2*(1-dist/1.5);
   }
  }
 }
 const delta=new Float32Array(N*N);
 for(let i=0;i<sum.length;i++)delta[i]=sum[i]/Math.max(.085,weight[i])/(h-1);
 // Text below a ruled section must not pull the last ruled line down with it.
 const rules=axes[0];
 if(rules)for(const l of rules.guides){
  const mid=l.center*(N-1);
  for(let y=Math.max(1,Math.floor(mid)-2);y<=Math.min(N-2,Math.ceil(mid)+2);y++)for(let x=1;x<N-1;x++){
   const u=x*(rules.n-1)/(N-1);
   if(u>=l.start-1&&u<=l.end+1)delta[y*N+x]*=clamp((Math.abs(mid-y)-1)/2,1);
  }
 }
 // Bound shear between nearby characters and lock the page perimeter.
 for(const stride of [N,1])for(let q=0;q<N;q++){
  const start=stride===1?q*N:q,end=start+(N-1)*stride;
  const limit=(stride===1 ? .13*w/h : .105)/(N-1);
  for(let i=start+stride;i<end;i+=stride)delta[i]=Math.max(delta[i-stride]-limit,Math.min(delta[i-stride]+limit,delta[i]));
  for(let i=end-stride;i>start;i-=stride)delta[i]=Math.max(delta[i+stride]-limit,Math.min(delta[i+stride]+limit,delta[i]));
 }
 for(let j=1;j<N-1;j++)for(let i=1;i<N-1;i++){
  const k=j*N+i,value=(delta[k]*4+delta[k-1]+delta[k+1]+delta[k-N]+delta[k+N])/8;
  dy[k]+=value;
 }
 return {N,dx,dy};
}
// A nearly planar grid provides stronger evidence about the printed surface than
// the edge of a sheet. Fit continuous trends across entire rows, including merged cells.
function flatGrid(axes,w,h){
 function axis(vertical){
  const lines=axes[+vertical];
  if(!lines)return null;
  const {guides,n}=lines,depth=vertical?w:h;
  const longest=Math.max(...guides.map(l=>l.end-l.start));
  if(longest<n*.42)return null;
  const fits=[];
  for(const line of guides){
   const {start,end,smooth,center}=line,len=end-start;
   if(len<longest*.8)continue;
   const mid=(end+start)/2,variance=len*(len+2)/12;
   let xy=0,qy=0,qq=0;
   for(let i=start;i<=end;i++){
    const x=i-mid,q=x*x-variance;
    xy+=smooth[i]*x;qy+=smooth[i]*q;qq+=q*q;
   }
   const slope=xy/((len+1)*variance),curve=qy/qq;
   let error=0;
   for(let i=start;i<=end;i++){
    const x=i-mid;
    error+=(smooth[i]-x*slope)**2;
   }
   fits.push({center,mid,variance,slope,curve,error:Math.sqrt(error/(len+1))*depth});
  }
  if(fits.length<2||fits[fits.length-1].center-fits[0].center<.21)return null;
  // Repeated large deviations indicate a genuinely curved grid. Keep the full mesh for it.
  const errors=fits.map(l=>l.error).sort((a,b)=>a-b);
  if(errors[Math.floor(errors.length/2)]>1.15||errors[errors.length-1]>1.85)return null;
  const mean=fits.reduce((v,l)=>v+l.center,0)/fits.length;
  const weight=fits.reduce((v,l)=>v+(l.center-mean)**2,0);
  return (u,v)=>{
   let avg=0,delta=0;
   for(const l of fits){
    const x=u*(n-1)-l.mid;
    const value=l.slope*x+l.curve*(x*x-l.variance);
    avg+=value;delta+=value*(l.center-mean);
   }
   return avg/fits.length+delta*(v-mean)/weight;
  };
 }
 const across=axis(false);if(!across)return null;
 const down=axis(true);if(!down)return null;
 const N=97,dx=new Float32Array(N*N),dy=new Float32Array(N*N);
 for(let j=0,k=0;j<N;j++)for(let i=0;i<N;i++,k++){
  const u=i/(N-1),v=j/(N-1);
  dx[k]=down(v,u);dy[k]=across(u,v);
  if(Math.abs(dx[k])>.032||Math.abs(dy[k])>.032)return null;
 }
 return {N,dx,dy};
}
// A curled paper corner can skew a whole paragraph. Prefer a single shear
// over local bending when many long, straight lines share the same tilt.
function textSkew(guides,w,h){
 const slopes=[];
 for(const {points,span,height} of guides){
  if(span<w*.45||detrend(points)>Math.max(.9,height*.065))continue;
  let xy=0,xx=0;
  const mid=points.reduce((s,p)=>s+p.x,0)/points.length;
  for(const p of points){xy+=(p.x-mid)*p.dy;xx+=(p.x-mid)**2}
  slopes.push(xy/xx);
 }
 if(slopes.length<5)return null;
 slopes.sort((a,b)=>a-b);
 const slope=slopes[slopes.length>>1];
 if(Math.abs(slope)<.004||Math.abs(slope)>.045||slopes.filter(v=>Math.abs(v-slope)<.006).length<slopes.length*.7)return null;
 return shearMesh(slope,w,h,false);
}
function shearMesh(slope,w,h,lock){
 const N=97,dx=new Float32Array(N*N),dy=new Float32Array(N*N);
 for(let j=0;j<N;j++)for(let i=0;i<N;i++){
  const shift=slope*(i/(N-1)-.5)*w/h;
  dy[j*N+i]=lock?flatMargin(shift,0,0,j/(N-1)):shift;
 }
 return {N,dx,dy};
}
// A uniform offset is a scale/translation, not a local warp.
function uniformOffset(line,depth){
 if(!line)return 0;
 const sorted=line.slice().sort(),mid=sorted.length>>1;
 return (sorted[Math.floor(mid*1.8)]-sorted[Math.floor(mid*.2)])*depth<=1.1?sorted[mid]:0;
}
function flatMargin(value,first,last,pos){
 const near=pos<.5?first:last,dist=Math.min(pos,1-pos);
 const t=Math.min(1,dist/Math.max(.03,Math.abs(near-value)*2.8));
 return near+(value-near)*t*t*(3-2*t);
}
// Project the original guide samples through the proposed inverse map. Keeping the
// same samples prevents a missed or split line from masquerading as an improvement.
function guideError(points,vertical,mesh,w,h,tilt){
 if(!mesh)return detrend(points,tilt);
 const {N,dx,dy}=mesh,warped=[];
 for(const p of points){
  const x=(vertical?p.dy:p.x)/(w-1),y=(vertical?p.x:p.dy)/(h-1);
  let u=x,v=y;
  for(let pass=0;pass<3;pass++){
   const a=clamp(u,1)*(N-1),b=clamp(v,1)*(N-1),i=Math.min(N-2,a|0),j=Math.min(N-2,b|0);
   const k=j*N+i,fx=a-i,fy=b-j,wa=(1-fx)*(1-fy),wb=fx*(1-fy),wc=(1-fx)*fy,wd=fx*fy;
   u=x-(dx[k]*wa+dx[k+1]*wb+dx[k+N]*wc+dx[k+N+1]*wd);
   v=y-(dy[k]*wa+dy[k+1]*wb+dy[k+N]*wc+dy[k+N+1]*wd);
  }
  warped.push(vertical?{x:v*(h-1),dy:u*(w-1)}:{x:u*(w-1),dy:v*(h-1)});
 }
 return detrend(warped,tilt);
}
function keepMesh(mesh,previous,checks,w,h){
 if(!mesh||mesh===previous)return previous;
 let gain=0;
 for(const line of checks){
  const {points,vertical,grid}=line;
  const tilt=grid?1:.22;
  const before=guideError(points,vertical,previous,w,h,tilt),after=guideError(points,vertical,mesh,w,h,tilt);
  if(!Number.isFinite(after)||after>before+Math.max(grid ? .4 : .8,before*.24))return previous;
  gain+=(before-after)*(grid?2:1);
 }
 return gain>.12?mesh:previous;
}
// Invert just the initial perspective transform, then undo the display turn:
// these rows must be on the same upright plane as the pixel guides, not the final mesh.
function pageRows(quads,{a,b,d,e,g,t,x0,y0},turns){
 if(!quads||quads.length<4)return null;
 const rows=[];
 for(const quad of quads){
  const row=quad.map(([x,y])=>{
   const A=a-g*x,B=b-t*x,D=d-g*y,E=e-t*y,det=A*E-B*D;
   const u=((x-x0)*E-(y-y0)*B)/det,v=((y-y0)*A-(x-x0)*D)/det;
   return turns===1?[v,1-u]:turns===2?[1-u,1-v]:turns===3?[1-v,u]:[u,v];
  });
  if(row.every(([x,y])=>x>=0&&x<=1&&y>=0&&y<=1))rows.push(row);
 }
 return rows.length>=4?rows:null;
}
// Quads supply a direction, never a curve. Check it against actual ink in
// strips, including rows too short or broken for the ordinary baseline tracker.
function rowSkew(rows,gray,w,h,previous,checks){
 // The ridge tracker can miss wide dividers. Preserve uninterrupted horizontal edges too.
 for(let y=3;y<h;y++){
  let run=0;
  for(let x=0,k=y*w;x<w;x++,k++){
   run=Math.abs(gray[k]-gray[k-3*w])>40?run+1:0;
   if(run>w*.2)return previous;
  }
 }
 const votes=[],samples=[];
 for(const row of rows){
  const [[a,b],[c,d],[e,f],[g,t]]=row.map(([u,v])=>[u*(w-1),v*(h-1)]);
  const left=(a+g)/2,right=(c+e)/2,span=right-left,height=(t+f-b-d)/2;
  if(height<6||height>h*.09||span<Math.max(w*.22,height*8))continue;
  const y0=(b+t)/2,slope=((d+f)/2-y0)/span;
  if(Math.abs(slope)>.06||Math.abs(t-b-f+d)>height*.42)continue;
  const n=Math.min(32,Math.max(8,Math.floor(span/(height*1.25)))),points=[];
  for(let i=0;i<n;i++){
   const x=left+(i+.5)*span/n,y=y0+slope*(x-left);
   const lo=Math.ceil(x-.5*span/n),hi=Math.ceil(x+.5*span/n);
   const top=Math.max(0,Math.round(y-height*.8)),bottom=Math.min(h-1,Math.round(y+height*.8));
   let white=0;
   for(let v=top;v<=bottom;v++)for(let u=lo;u<hi;u++)white=Math.max(white,gray[v*w+u]);
   let first=bottom,last=top,total=0;
   for(let v=top;v<=bottom;v++){
    let ink=0;
    for(let u=lo;u<hi;u++)if(gray[v*w+u]<white*.76)ink++;
    if(ink>=2){first=Math.min(first,v);last=v;total+=ink}
   }
   const depth=last-first+1;
   if(depth>=height*.52&&depth<=height*1.35&&total>height*(hi-lo)*.055)points.push({x,dy:(first+last)/2});
  }
  if(points.length<Math.max(6,n*.55)||points[points.length-1].x-points[0].x<span*.62)continue;
  samples.push({points,grid:true});
  if(detrend(points)>Math.max(.92,height*.095))continue;
  const mid=points.reduce((s,p)=>s+p.x,0)/points.length;
  let xy=0,xx=0;
  for(const p of points){xy+=(p.x-mid)*p.dy;xx+=(p.x-mid)**2}
  const measured=xy/xx;
  if(Math.abs(measured-slope)>Math.min(.008,Math.abs(slope)*.48))continue;
  votes.push({slope,measured,y:y0+slope*(w*.5-left),height});
 }
 if(votes.length<4)return previous;
 const median=a=>a.sort((x,y)=>x-y)[a.length>>1];
 const slope=median(votes.map(l=>l.slope));
 const agreed=votes.filter(l=>Math.abs(l.slope-slope)<.006&&Math.abs(l.measured-slope)<.008).sort((a,b)=>a.y-b.y);
 if(agreed.length<Math.max(4,samples.length*.72)||agreed[agreed.length-1].y-agreed[0].y<h*.2)return previous;
 let last=-Infinity,count=0;
 for(const l of agreed)if(l.y-last>l.height*.85){last=l.y;count++}
 const tilt=(median(agreed.map(l=>l.slope))+median(agreed.map(l=>l.measured)))*.5;
 if(count<4||Math.abs(tilt)<.005||Math.abs(tilt)>.045||Math.abs(tilt)*w>h*.06)return previous;
 const mesh=shearMesh(tilt,w-1,h-1,true);
 return keepMesh(mesh,previous,checks.concat(samples),w,h);
}
function tableMesh(src,w,h,mapping,W,H,quads,rowsOnly){
 if(Math.min(W,H)<300)return null;
 const scale=Math.min(1,1100/Math.max(W,H)),cols=Math.round(W*scale),rows=Math.round(H*scale);
 const plane=new Uint8Array(cols*rows);
 const {a,b,d,e,g,t,x0,y0}=mapping;
 const gray=q=>77*src[q]+150*src[q+1]+29*src[q+2];
 // Nearest-neighbor sampling makes thin rules appear broken as corners move by fractions of a pixel.
 for(let j=0,k=0;j<rows;j++){
  const v=j/(rows-1);
  for(let i=0;i<cols;i++,k++){
   const u=i/(cols-1),den=1+g*u+t*v,px=clamp((a*u+b*v+x0)/den,w-1),py=clamp((d*u+e*v+y0)/den,h-1);
   const x=Math.min(w-2,px|0),y=Math.min(h-2,py|0),fx=px-x,fy=py-y,q=4*(y*w+x),r=q+4*w;
   plane[k]=((gray(q)*(1-fx)+gray(q+4)*fx)*(1-fy)+(gray(r)*(1-fx)+gray(r+4)*fx)*fy)>>8;
  }
 }
 // Analyze in the orientation used to read the lines, even after later display turns.
 const reference=quads?.length>=4?edits.textTurns??0:0;
 const turns=(edits.turns-reference+4)%4;
 const text=pageRows(quads,mapping,turns);
 if(!turns)return fitPage(plane,cols,rows,text,rowsOnly);
 const upright=new Uint8Array(plane.length);
 for(let y=0,k=0;y<rows;y++)for(let x=0;x<cols;x++,k++){
  const i=turns===1?(cols-1-x)*rows+y:turns===2?plane.length-1-k:x*rows+rows-1-y;
  upright[i]=plane[k];
 }
 const mesh=turns===2?fitPage(upright,cols,rows,text,rowsOnly):fitPage(upright,rows,cols,text,rowsOnly);
 if(!mesh)return null;
 const {N}=mesh,dx=new Float32Array(N*N),dy=new Float32Array(N*N);
 for(let y=0,k=0;y<N;y++)for(let x=0;x<N;x++,k++){
  const i=turns===1?(N-1-x)*N+y:turns===2?N*N-1-k:x*N+N-1-y;
  const a=mesh.dx[i],b=mesh.dy[i];
  dx[k]=turns===1?-b:turns===2?-a:b;
  dy[k]=turns===1?a:turns===2?-b:-a;
 }
 return {N,dx,dy};
}
function fitPage(plane,cols,rows,text,rowsOnly){
 const guard=text?{}:null;
 const lines=[tableLines(plane,cols,rows,false,guard),tableLines(plane,cols,rows,true,guard)],checks=[];
 for(const vertical of [false,true]){
  const set=lines[+vertical];if(!set)continue;
  const span=vertical?rows:cols,depth=vertical?cols:rows;
  for(const l of set.guides){
   const points=[];
   for(let i=l.start;i<=l.end;i++)points.push({x:i*(span-1)/(set.n-1),dy:(l.center+l.smooth[i])*(depth-1)});
   checks.push({vertical,points,grid:true});
  }
 }
 const {fragments,lines:guides}=textGuides(plane,cols,rows);
 for(const l of guides)checks.push({vertical:false,points:l.points.map(p=>({x:p.x,dy:p.dy+l.center}))});
 const fitted=rowsOnly?null:fitGuides(plane,cols,rows,lines,checks,guides,fragments);
 return text&&!guard.ruled?rowSkew(text,plane,cols,rows,fitted,checks):fitted;
}
function fitGuides(plane,cols,rows,lines,checks,guides,fragments){
 const grid=flatGrid(lines,cols,rows)??tableField(lines,cols,rows)??
  (edits.crop==='auto'?textSkew(fragments,cols,rows):null);
 // A fitted grid may extend beyond the image. Keep the rim of a full
 // sheet fixed, and validate the tapered map, not the extrapolated one.
 if(grid&&edits.crop==='checked'){
  const {N,dx,dy}=grid;
  for(let y=0,k=0;y<N;y++)for(let x=0;x<N;x++,k++){
   dx[k]=flatMargin(dx[k],0,0,x/(N-1));
   dy[k]=flatMargin(dy[k],0,0,y/(N-1));
  }
 }
 const stable=keepMesh(grid,null,checks,cols,rows);
 const combined=alignText(plane,cols,rows,stable,guides,lines);
 if(combined===stable)return stable;
 if(keepMesh(combined,stable,checks,cols,rows)===combined)return combined;
 // A weak or conflicting line can rule out a full correction. Test a smaller step
 // against the same controls before falling back to the last accepted geometry.
 for(const field of ['dx','dy']){
  const values=combined[field];
  for(let i=0;i<values.length;i++)values[i]=.5*(values[i]+(stable?.[field][i]??0));
 }
 return keepMesh(combined,stable,checks,cols,rows);
}
// Rasterize manual edits separately from the pixels used for fitting. Project only
// a one-bit coverage mask, never a full-size map of source coordinates.
function strokeSampler(w,h,W,H,overlay){
 if(!edits.strokes?.length)return null;
 const scale=Math.min(1,1536/Math.max(w,h)),canvas=document.createElement('canvas');
 const cols=canvas.width=Math.max(1,Math.round(w*scale)),rows=canvas.height=Math.max(1,Math.round(h*scale));
 const c=canvas.getContext('2d');paint(c,edits.strokes,cols,rows);
 const mask=c.getImageData(0,0,cols,rows).data;canvas.width=canvas.height=1;
 const bits=overlay.bits=new Uint8Array(Math.ceil(W*H/8));
 return (i,x,y)=>{
  const u=Math.min(cols-1,Math.floor((x+.5)*cols/w)),v=Math.min(rows-1,Math.floor((y+.5)*rows/h));
  if(!mask[(v*cols+u)*4+3])return false;
  bits[i>>3]|=1<<(i&7);return true;
 };
}
function sourceQuads(w,h,limit){
 if(edits.mode!=='hd'||limit<=300||!Array.isArray(edits.textQuads)||!edits.textQuads.length)return null;
 const result=[];
 for(const row of edits.textQuads){
  if(!Array.isArray(row)||row.length!==4||!row.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&v>=0&&v<=1)))continue;
  const quad=row.map(([u,v])=>{
   for(let i=0;i<edits.turns;i++)[u,v]=[1-v,u];
   return [u*w-.5,v*h-.5];
  });
  if(quad.every(([x,y],i)=>{
   const [u,v]=quad[(i+1)%4],[a,b]=quad[(i+2)%4];
   const area=(u-x)*(b-y)-(v-y)*(a-x);
   return area>2&&area<w*h*.25;
  }))result.push(quad);
 }
 return result.length?result:null;
}
// Scan-convert on the oriented source. Reuse the image sampler's exact lookup
// (including edge adjustments and local warps) instead of warping four corners.
function overlaySampler(w,h,W,H,overlay,quads){
 const erase=strokeSampler(w,h,W,H,overlay);
 if(!quads)return erase;
 const mask=new Uint8Array(Math.ceil(w*h/8));
 for(const row of quads){
  const ys=row.map(p=>p[1]),end=Math.max(...ys);
  for(let y=Math.ceil(Math.min(...ys));y<end;y++){
   let lo=w,hi=0;
   for(let i=0;i<4;i++){
    const [x0,y0]=row[i],[x1,y1]=row[(i+1)%4];
    if((y0>y)===(y1>y))continue;
    const x=x0+(x1-x0)*(y-y0)/(y1-y0);
    lo=Math.min(lo,x);hi=Math.max(hi,x);
   }
   for(let k=w*y+Math.ceil(lo),last=w*y+Math.floor(hi);k<=last;k++)mask[k>>3]|=1<<(k&7);
  }
 }
 const text=overlay.text=new Uint8Array(Math.ceil(W*H/8));
 return (i,x,y)=>{
  if(erase&&erase(i,x,y))return true;
  const k=Math.min(h-1,Math.round(y))*w+Math.min(w-1,Math.round(x));
  if(mask[k>>3]&(1<<(k&7)))text[i>>3]|=1<<(i&7);
  return false;
 };
}
function geometry(limit,overlay={}){
 const w=source.width,h=source.height,ctx=source.getContext('2d');
 let mapping=straightFrame(w,h);
 const quads=sourceQuads(w,h,limit);
 // A bare full-frame edit normally bypasses geometry. Enable only the
 // verified row correction in this case, retaining identity as its fallback.
 const rowsOnly=!mapping&&(!edits.crop||edits.crop==='auto')&&quads?.length>=4;
 const fullSheet=(edits.crop==='checked'||rowsOnly)&&edits.mode==='hd'&&limit>300&&Math.min(w,h)>=300;
 if(!mapping&&fullSheet)mapping={a:w-1,b:0,d:0,e:h-1,g:0,t:0,x0:0,y0:0,width:w,height:h};
 if(!mapping){
  const k=Math.min(1,limit/Math.max(w,h)),W=Math.max(1,Math.round(w*k)),H=Math.max(1,Math.round(h*k));
  let input=ctx;
  if(k!==1){
   const thumb=document.createElement('canvas');thumb.width=W;thumb.height=H;
   input=thumb.getContext('2d');input.drawImage(source,0,0,W,H);
  }
  const out=input.getImageData(0,0,W,H),cover=overlaySampler(w,h,W,H,overlay,quads);
  if(cover)for(let y=0,i=0;y<H;y++)for(let x=0;x<W;x++,i++){
   if(cover(i,(x+.5)*w/W-.5,(y+.5)*h/H-.5))out.data.fill(255,4*i,4*i+4);
  }
  return out;
 }
 const {a,b,d,e,g,t,x0,y0,width,height}=mapping;
 const k=Math.min(1,limit/Math.max(width,height),Math.sqrt(12582912/(width*height)));
 const W=Math.max(2,Math.round(width*k)),H=Math.max(2,Math.round(height*k));
 const src=ctx.getImageData(0,0,w,h).data,out=new ImageData(W,H),dst=out.data;
 const du=1/(W-1),dv=1/(H-1);
 let bounds=[];
 if(edits.crop==='auto'&&!rowsOnly){
  const edges=[0,1,2,3].map(i=>sheetBoundary(src,w,h,mapping,i,i%2?H:W));
  bounds=verifySeams(src,w,h,mapping,registerEdges(edges));
 }
 const [top,right,bottom,left]=bounds;
 const mesh=edits.crop==='auto'||fullSheet?tableMesh(src,w,h,mapping,W,H,quads,rowsOnly):null;
 const x0Shift=uniformOffset(left,W),x1Shift=uniformOffset(right,W);
 const y0Shift=uniformOffset(top,H),y1Shift=uniformOffset(bottom,H);
 const size=mesh?mesh.N:0,cover=overlaySampler(w,h,W,H,overlay,quads);
 for(let y=0,i=0;y<H;y++){
  const v=y*dv;
  const row=v*(size-1),j=Math.min(size-2,row|0),blend=row-j;
  for(let x=0;x<W;x++,i+=4){
   const u=x*du;
   let U=0,V=0;
   if(mesh){
    const col=u*(size-1),m=Math.min(size-2,col|0),fx=col-m,k=j*size+m;
    const wa=(1-fx)*(1-blend),wb=fx*(1-blend),wc=(1-fx)*blend,wd=fx*blend;
    const {dx,dy}=mesh;
    U=dx[k]*wa+dx[k+1]*wb+dx[k+size]*wc+dx[k+size+1]*wd;
    V=dy[k]*wa+dy[k+1]*wb+dy[k+size]*wc+dy[k+size+1]*wd;
   }
   // Paper contours describe the rim, not the shape of the printed content.
   if(bounds.length){
    U=flatMargin(U+x0Shift*(1-u)+x1Shift*u,left?.[y]??0,right?.[y]??0,u);
    V=flatMargin(V+y0Shift*(1-v)+y1Shift*v,top?.[x]??0,bottom?.[x]??0,v);
   }
   U+=u;V+=v;
   const inv=1/(g*U+t*V+1),X=(a*U+b*V+x0)*inv,Y=(d*U+e*V+y0)*inv;
   if(X<-.5||Y<-.5||X>w-.5||Y>h-.5||cover&&cover(i>>2,X,Y)){dst[i]=dst[i+1]=dst[i+2]=dst[i+3]=255;continue}
   const l=X|0,m=Y|0,fx=Math.max(0,X-l),fy=Math.max(0,Y-m),A=4*(m*w+l),B=A+(l<w-1?4:0),C=A+(m<h-1?4*w:0),D=C+B-A;
   const wa=(1-fx)*(1-fy),wb=fx*(1-fy),wc=(1-fx)*fy,wd=fx*fy;
   for(let j=0;j<3;j++)dst[i+j]=wa*src[A+j]+wb*src[B+j]+wc*src[C+j]+wd*src[D+j];
   dst[i+3]=255;
  }
 }
 return out;
}
function applyFilter(out,mode,overlay){
 enhance(out.data,out.width,out.height,mode,edits.strength??.65,overlay.text);
 // The overlay is always white, even under inversion or local color correction.
 const bits=overlay.bits;
 if(bits&&mode!=='color')for(let k=0;k<bits.length;k++){
  if(!bits[k])continue;
  for(let j=0;j<8;j++)if(bits[k]&(1<<j)){
   const i=(8*k+j)*4;out.data[i]=out.data[i+1]=out.data[i+2]=255;
  }
 }
 return out;
}
function rectify(limit){
 const overlay={};
 return applyFilter(geometry(limit,overlay),edits.mode,overlay);
}
function paint(c,lines,w,h){
 c.save();c.setTransform(1,0,0,1,0,0);c.lineJoin='round';c.lineCap='round';c.strokeStyle='#fff';c.lineWidth=Math.max(2,Math.min(w,h)*.034);
 for(const line of lines){
  if(!line.length)continue;
  const [a,b]=line[0];c.beginPath();
  // WebKit can skip a zero-length stroke (tap or last re-entry sample).
  if(line.every(([x,y])=>x===a&&y===b)){
   c.fillStyle='#fff';c.arc(a*w,b*h,c.lineWidth/2,0,2*Math.PI);c.fill();continue;
  }
  c.moveTo(a*w,b*h);for(const [x,y] of line)c.lineTo(x*w,y*h);c.stroke();
 }
 c.restore();
}
function paperLight(d,w,h,erase){
 const size=Math.max(6,Math.round(Math.min(w,h)/100)),cols=Math.ceil(w/size),rows=Math.ceil(h/size);
 const paper=new Float32Array(cols*rows*3),hist=new Uint32Array(256),stride=Math.max(1,Math.floor(size/14));
 const colorTiles=erase?new Float32Array(cols*rows):null;
 // A fixed minimum paper brightness turns the dark side of an underexposed page black.
 const step=Math.max(1,Math.floor(Math.min(w,h)/96));
 let rank=0;
 for(let y=0;y<h;y+=step)for(let x=0;x<w;x+=step){hist[d[4*(y*w+x)+1]]++;rank++}
 let bright=255;
 rank*=.12;
 while(bright>0&&(rank-=hist[bright])>0)bright--;
 const low=Math.max(28,bright*.24);
 // The brightest pixel can be glare. Use the bright, low-chroma paper samples in each tile.
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const x0=x*size,y0=y*size,x1=Math.min(w,x0+size),y1=Math.min(h,y0+size),t=3*(y*cols+x);
  hist.fill(0);let samples=0,colors=0;
  for(let j=y0;j<y1;j+=stride)for(let k=x0;k<x1;k+=stride){
   const i=(j*w+k)*4,r=d[i],g=d[i+1],b=d[i+2],l=(77*r+150*g+29*b)>>8;
   const range=Math.max(r,g,b)-Math.min(r,g,b);
   if(erase&&range>Math.max(20,l*.42))colors++;
   if(l<low||range>Math.min(65,l*.32))continue;
   hist[l]++;samples++;
  }
  const area=Math.ceil((x1-x0)/stride)*Math.ceil((y1-y0)/stride);
  if(colorTiles)colorTiles[y*cols+x]=colors/area;
  if(samples<area*.12)continue;
  let quantile=0,rank=samples*.74;
  while(quantile<255&&(rank-=hist[quantile])>0)quantile++;
  let nr=0,ng=0,nb=0,n=0;
  for(let j=y0;j<y1;j+=stride)for(let k=x0;k<x1;k+=stride){
   const i=(j*w+k)*4,r=d[i],g=d[i+1],b=d[i+2],l=(77*r+150*g+29*b)>>8;
   if(Math.abs(l-quantile)>5||Math.max(r,g,b)-Math.min(r,g,b)>Math.min(65,l*.32))continue;
   nr+=r;ng+=g;nb+=b;n++;
  }
  if(n){paper[t]=nr/n;paper[t+1]=ng/n;paper[t+2]=nb/n}
 }
 // Fill missing paper estimates through colored headers and other opaque regions.
 const observed=paper.slice();
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const t=(y*cols+x)*3;if(observed[t])continue;
  let n=0;
  for(let r=1;r<=12&&n<3;r++){
   for(const a of [y>=r?t-3*r*cols:-1,y+r<rows?t+3*r*cols:-1,x>=r?t-3*r:-1,x+r<cols?t+3*r:-1]){
    if(a<0||!observed[a])continue;
    for(let c=0;c<3;c++)paper[t+c]+=observed[a+c];
    n++;
   }
  }
  if(n)for(let c=0;c<3;c++)paper[t+c]/=n;
 }
 // Close small dark gaps left by dense print without spreading glare across the page.
 const peaks=new Float32Array(cols*rows),white=new Float32Array(paper.length);
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  let peak=0;
  for(let j=Math.max(0,y-1);j<=Math.min(rows-1,y+1);j++)for(let k=Math.max(0,x-1);k<=Math.min(cols-1,x+1);k++){
   peak=Math.max(peak,paper[(j*cols+k)*3+1]);
  }
  peaks[y*cols+x]=peak;
 }
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const t=(y*cols+x)*3;
  let n=0,r=0,g=0,b=0,level=255;
  for(let j=Math.max(0,y-1);j<=Math.min(rows-1,y+1);j++)for(let k=Math.max(0,x-1);k<=Math.min(cols-1,x+1);k++){
   const a=(j*cols+k)*3;
   level=Math.min(level,peaks[j*cols+k]);
   if(!paper[a])continue;
   const weight=a===t?6:1;
   r+=weight*paper[a];g+=weight*paper[a+1];b+=weight*paper[a+2];n+=weight;
  }
  if(!n){white[t]=white[t+1]=white[t+2]=255;continue}
  const scale=Math.max(1/n,level/g);
  white[t]=r*scale;white[t+1]=g*scale;white[t+2]=b*scale;
 }
 // Protect large printed color fields, not just individual dense strokes.
 const solid=erase?new Uint8Array(cols*rows):null;
 if(erase)for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const y0=Math.max(0,y-2),y1=Math.min(rows,y+3),x0=Math.max(0,x-2),x1=Math.min(cols,x+3);
  let coverage=0;
  for(let j=y0;j<y1;j++)for(let k=x0;k<x1;k++)coverage+=colorTiles[j*cols+k];
  if(coverage>(y1-y0)*(x1-x0)*.62){
   for(let j=y0;j<y1;j++)solid.fill(1,j*cols+x0,j*cols+x1);
  }
 }
 if(erase&&colorTiles.some(v=>v>0))protectColorPrint(d,w,h,solid,size,cols);
 return {white,size,cols,rows,solid};
}
// Color alone cannot distinguish ink from a printed price. Look for rows of
// separate red or blue glyphs with similar height, baseline and spacing.
// A long continuous pen stroke or a check mark is not a row of type.
function protectColorPrint(d,w,h,solid,size,cols){
 const step=Math.ceil(Math.max(w,h)/1600),W=Math.ceil(w/step),H=Math.ceil(h/step);
 const mask=new Uint8Array(W*H);
 for(let y=0,k=0;y<h;y+=step)for(let x=0;x<w;x+=step,k++){
  const i=4*(y*w+x),r=d[i],g=d[i+1],b=d[i+2];
  if(r-Math.max(g,b)>32)mask[k]=1;
  if(b-Math.max(g,r)>32)mask[k]=2;
 }
 function protect(left,top,right,bottom){
  const x=Math.max(0,Math.floor(left*step/size)),y=Math.max(0,Math.floor(top*step/size));
  const end=Math.min(cols,1+Math.floor(right*step/size));
  for(let j=y;j<=Math.floor(bottom*step/size)&&j*cols<solid.length;j++)solid.fill(1,j*cols+x,j*cols+end);
 }
 const queue=[],glyphs=[];
 for(let k=0;k<mask.length;k++){
  const hue=mask[k];if(!hue||hue>2)continue;
  let left=k%W,right=left,top=(k/W)|0,bottom=top,count=0;
  queue.push(k);mask[k]=hue+2;
  while(queue.length){
   const q=queue.pop(),x=q%W,y=(q/W)|0;
   left=Math.min(left,x);right=Math.max(right,x);bottom=Math.max(bottom,y);count++;
   for(let j=Math.max(0,y-1);j<=Math.min(H-1,y+1);j++)for(let i=Math.max(0,x-1);i<=Math.min(W-1,x+1);i++){
    const p=j*W+i;if(mask[p]===hue){mask[p]=hue+2;queue.push(p)}
   }
  }
  const a=right-left+1,b=bottom-top+1;
  // Preserve a regular stamp rim when it surrounds separate ink of the
  // same hue. A single loop without an imprint is not sufficient.
  if(a>=24&&Math.abs(a-b)<a*.13&&count>a*b*.05&&count<a*b*.4){
   const cx=(left+right)/2,cy=(top+bottom)/2;
   let rim=0,inside=0;
   for(let j=0;j<24;j++){
    const angle=Math.PI*j/12;
    for(let r=.49;r>=.44;r-=.02){
     const x=Math.round(cx+r*(a-1)*Math.cos(angle)),y=Math.round(cy+r*(b-1)*Math.sin(angle));
     if(mask[y*W+x]===hue+2){rim++;break}
    }
   }
   if(rim>=22){
    for(let y=top+Math.floor(b*.25);y<=bottom-b*.25;y++)for(let x=left+Math.floor(a*.25);x<=right-a*.25;x++)if(mask[y*W+x]===hue)inside++;
    if(inside>a*b*.016)protect(left-1,top-1,right+1,bottom+1);
   }
  }
  if(count<10||count<a*b*.12||Math.max(a,b)<5||Math.max(a,b)>Math.min(W,H)*.18)continue;
  glyphs.push({left,right,top,bottom,hue});
 }
 for(const vertical of [false,true]){
  const lines=[];
  glyphs.sort((a,b)=>vertical?a.top-b.top:a.left-b.left);
  for(const g of glyphs){
   const x=vertical?g.top:g.left,end=vertical?g.bottom:g.right;
   const y=vertical?g.left:g.top,last=vertical?g.right:g.bottom;
   const height=last-y+1,mid=(y+last)>>1;
   if(height<5||end-x>height*1.6)continue;
   const drift=Math.max(1,Math.round(height*.15));
   let best=null;
   for(let i=mid-drift;i<=mid+drift;i++){
    const line=lines[i];
    if(!line||line.hue!==g.hue||x-line.end>height*1.4||line.end-x>height*.2)continue;
    if(Math.abs(line.height-height)>height*.28||Math.abs(last-line.last)>drift)continue;
    if(!best||line.count>best.count)best=line;
   }
   const line=lines[mid]={x:best?.x??x,end,height,last,hue:g.hue,count:(best?.count??0)+1,protected:false};
   if(line.count<4||end-line.x<height*2.4)continue;
   // Include punctuation in the gaps. Extend an already protected run only
   // from its previous end so a long line costs linear time.
   const from=best.protected?best.end:line.x,pad=Math.ceil(height*.2);
   line.protected=true;
   if(vertical)protect(y-pad,from-1,last+pad,end+1);
   else protect(from-1,y-pad,end+1,last+pad);
  }
 }
}
// A broad gray band with repeated white lettering is print, not a local white point.
function protectLettering(d,mono,w,h,white,size,cols,rows){
 for(const vertical of [false,true]){
  const span=vertical?h:w,depth=vertical?w:h,step=Math.max(1,Math.floor(span/1000));
  const stride=vertical?w:1,across=vertical?1:w;
  for(const end of [false,true]){
   let start=-1,letterRows=0;
   const baseAt=j=>(end?depth-1-j:j)*across;
   for(let j=0;j<depth*.2;j+=step){
    const base=baseAt(j);
    let dark=0,hits=0,stems=0,prev=-Infinity,whiteInk=false;
    for(let i=4*step;i<span-4*step;i+=step){
     const k=base+i*stride,p=4*k;
     if(mono[k]<145){
      if(whiteInk&&i-prev<=Math.max(step*8,span*.05))stems++;
      prev=i;whiteInk=false;
     }else if(mono[k]>210)whiteInk=true;
     if(mono[k]<155&&Math.max(d[p],d[p+1],d[p+2])-Math.min(d[p],d[p+1],d[p+2])<26)dark++;
     if(mono[k]<=180)continue;
     const left=mono[k-4*step*stride],right=mono[k+4*step*stride];
     if(Math.max(left,right)<155&&Math.abs(left-right)<38&&mono[k]-Math.max(left,right)>65)hits++;
    }
    if(dark*step>=span*.55){
     if(start<0)start=j;
     if(hits>=5||stems>=2)letterRows++;
     continue;
    }
    if(start>=0&&letterRows>=2&&j-start>=size){
     // A printed band ends in a sustained dark-to-light step across the page.
     // Neither text gaps on shaded paper nor the end of the search window count.
     const gap=Math.min(Math.ceil(size*.5),Math.floor((j-start)*.4));
     const inside=baseAt(j-gap),outside=baseAt(j+gap);
     let edge=0;
     for(let i=0;i<span;i+=step){
      const a=mono[inside+i*stride],b=mono[outside+i*stride];
      if(a<155&&b>165&&b-a>42)edge++;
     }
     if(edge*step>=span*.5){
      const lo=Math.floor((end?depth-j:start)/size),hi=Math.ceil((end?depth-start:j)/size);
      for(let a=lo;a<hi;a++)for(let b=0;b<(vertical?rows:cols);b++){
       const t=3*(vertical?b*cols+a:a*cols+b);
       if(white[t+1]<190)white[t]=white[t+1]=white[t+2]=230;
      }
     }
    }
    start=-1;letterRows=0;
   }
  }
 }
}
function sharpen(d,w,h,mono,strength){
 // Thresholded unsharp mask in luminance, with less gain on the bright side of a stroke.
 const radius=Math.max(1,Math.min(3,Math.round(Math.min(w,h)/1100)));
 for(let y=0,k=0;y<h;y++){
  const up=Math.min(radius,y)*w,down=Math.min(radius,h-1-y)*w;
  for(let x=0;x<w;x++,k++){
   const a=k-Math.min(radius,x),b=k+Math.min(radius,w-1-x);
   const soft=(4*mono[k]+2*(mono[a]+mono[b]+mono[k-up]+mono[k+down])+mono[a-up]+mono[b-up]+mono[a+down]+mono[b+down])/16;
   const diff=mono[k]-soft;
   if(Math.abs(diff)<=6)continue;
   const delta=strength*(diff<0?-Math.min(46,(-diff-6)*1.8):Math.min(22,(diff-6)*1.25));
   const i=4*k;d[i]+=delta;d[i+1]+=delta;d[i+2]+=delta;
  }
 }
}
// Use the enhanced density map for structure, not the original paper brightness.
function cleanPaper(d,w,h,mono,text){
 if(Math.min(w,h)<300)return;
 for(let k=0,i=0;k<mono.length;k++,i+=4)mono[k]=255-Math.min(d[i],d[i+1],d[i+2]);
 for(let y=1;y<h-1;y++)for(let x=1,k=y*w+1;x<w-1;x++,k++){
  const ink=mono[k];
  if(!ink||ink>136||ink>=64&&text&&(text[k>>3]&(1<<(k&7))))continue;
  const i=4*k;
  if(ink+Math.max(d[i],d[i+1],d[i+2])-255>12)continue;
  const a=k-w,b=k+w;
  const left=mono[k-1],right=mono[k+1],top=mono[a],bottom=mono[b];
  const near=left+right+top+bottom+mono[a-1]+mono[a+1]+mono[b-1]+mono[b+1];
  if(Math.max(left,right,top,bottom)>136)continue;
  if(ink>=10&&near>=14){
   if(x<3||x>=w-3||y<3||y>=h-3||near>410)continue;
   if(Math.min(left,right,mono[k-2],mono[k+2])>=8||Math.min(top,bottom,mono[k-w*2],mono[k+w*2])>=8||
      Math.min(mono[a-1],mono[b+1],mono[k-2*w-2],mono[k+2*w+2])>=8||
      Math.min(mono[a+1],mono[b-1],mono[k-2*w+2],mono[k+2*w-2])>=8)continue;
   if(near>=84||Math.max(left,right,top,bottom)>90){
    // Nearby strokes continue through the surrounding ring; isolated grain does not.
    let connected=false;
    for(let q=-3;q<=3&&!connected;q++){
     const offset=k+q*w;
     connected=mono[offset-3]>38||mono[offset+3]>38||mono[k-3*w+q]>38||mono[k+3*w+q]>38;
    }
    if(connected||Math.max(mono[a-1],mono[a+1],mono[b-1],mono[b+1])>136)continue;
   }
  }
  d[i]=d[i+1]=d[i+2]=255;
 }
 const axes=ruleRuns(d,w,h,mono);
 clearSpecks(d,w,h,mono,text);
 cleanGrid(d,w,h,axes,mono,text);
}
// A directional opening: keep uninterrupted runs long enough to be rules.
// This also separates the grid from the ink used as punctuation anchors.
function ruleRuns(d,w,h,mask){
 mask.fill(0);
 const axes=[];
 for(const vertical of [false,true]){
  const span=vertical?h:w,depth=vertical?w:h,step=vertical?w:1,stride=vertical?1:w;
  const minimum=Math.max(16,Math.floor(span/40)),lines=[];
  const runs=Array.from({length:depth},()=>[]);
  for(let j=0;j<depth;j++){
   const start=j*stride;
   let lo=-1;
   for(let i=0,k=start;i<=span;i++,k+=step){
    if(i<span&&d[4*k+1]<168){if(lo<0)lo=i;continue}
    if(lo<0)continue;
    if(i-lo>=minimum){
     runs[j].push([lo,i-1]);
     for(let q=lo;q<i;q++)mask[start+q*step]|=vertical?8:4;
    }
    lo=-1;
   }
  }
  const tolerance=Math.ceil(Math.min(w,h)*.0035);
  for(let j=0;j<depth;){
   if(!runs[j].length){j++;continue}
   const from=j;let end=j;
   for(;j<depth&&j<=end+tolerance;j++)if(runs[j].length)end=j;
   if(end-from>tolerance*3)continue;
   let low=span,high=0,moment=0,total=0;
   for(let y=from;y<=end;y++)for(const [a,b] of runs[y]){
    low=Math.min(low,a);high=Math.max(high,b);moment+=(b-a+1)*y;total+=b-a+1;
   }
   if(high-low>span*.22&&total>(high-low)*.70)lines.push({mid:Math.round(moment/total),low,high});
  }
  axes.push(lines);
 }
 return axes;
}
// Dot matrix printing may have no large stroke at all. Seed a local lattice
// with three similarly sized, equally spaced dots. Require support on more
// than one row and column; include isolated decimal points on the same grid.
function printedDots(mask,w,h){
 // The high nibble of a component's center holds its diameter and a keep bit.
 const diameter=i=>(mask[i]>>4)&7;
 const group=[];
 for(let k=0;k<mask.length;k++){
  if(mask[k]<16||mask[k]>=128)continue;
  const x=k%w,y=(k/w)|0,size=diameter(k),limit=3*size+1;
  const similar=i=>diameter(i)&&Math.abs(diameter(i)-size)<=size*.4;
  for(const stride of [1,w]){
   const reach=Math.min(limit, stride===1?Math.min(x,w-1-x):Math.min(y,h-1-y));
   let pitch=0;
   for(let p=Math.max(2,size);p<=reach;p++){
    if(similar(k-stride*p)&&similar(k+stride*p)){pitch=p;break}
   }
   if(!pitch)continue;
   const radius=6*pitch,tolerance=pitch*.18;
   group.length=0;
   let across=0;
   for(let v=Math.max(0,y-radius);v<=Math.min(h-1,y+radius);v++){
    if(Math.abs(v-y-Math.round((v-y)/pitch)*pitch)>tolerance)continue;
    for(let u=Math.max(0,x-radius);u<=Math.min(w-1,x+radius);u++){
     const q=v*w+u;
     if(!similar(q)||Math.abs(u-x-Math.round((u-x)/pitch)*pitch)>tolerance)continue;
     group.push(q);
     if(Math.abs(stride===1?v-y:u-x)>=pitch-tolerance)across++;
    }
   }
   if(group.length>=7&&across>=3){for(const q of group)mask[q]|=128;break}
  }
 }
}
// Mark substantial strokes first. Neighboring dust grains must not protect
// each other as if they were letters in a word.
function clearSpecks(d,w,h,mask,text){
 const unit=Math.max(.65,Math.min(w,h)/1152),span=Math.ceil(6*unit);
 const queue=new Int32Array(Math.ceil(40*unit*unit)+1);
 let dots=0;
 for(let k=0,i=0;k<mask.length;k++,i+=4)if(!mask[k]&&Math.min(d[i],d[i+1],d[i+2])<248)mask[k]=1;
 function collect(k,from,to){
  let count=1,left=k%w,right=left,top=(k/w)|0,bottom=top,peak=0,solid=0,keep=mask[k]>=128;
  mask[k]=to;queue[0]=k;
  for(let n=0;n<count&&count<queue.length;n++){
   const p=queue[n],x=p%w,y=(p/w)|0,i=4*p;
   left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
   const low=Math.min(d[i],d[i+1],d[i+2]);peak=Math.max(peak,255-low);
   if(low<145)solid++;
   if(Math.max(d[i],d[i+1],d[i+2])-low>14)keep=true;
   for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1)&&count<queue.length;v++)for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
    const q=v*w+u;
    if((mask[q]&15)>=3||mask[q]>=128)keep=true;
    if((mask[q]&15)!==from)continue;
    mask[q]=to;queue[count++]=q;
    if(count===queue.length)break;
   }
  }
  if(solid>=Math.ceil(12*unit*unit)||count===queue.length||Math.max(right-left,bottom-top)>=(solid>=count*.35?span:2*span))keep=true;
  if(from===1&&!keep&&peak>155&&solid>=count*.5){
   const center=((top+bottom)>>1)*w+((left+right)>>1);
   if(mask[center]===2&&Math.abs((bottom-top)-(right-left))<=unit+1){
    mask[center]|=Math.min(7,Math.round(Math.sqrt(solid)))<<4;dots++;
   }
  }
  // Protect small punctuation only in the removal pass. It must not become
  // a new stroke anchor and rescue neighboring dust outside the line.
  if(from===2&&!keep&&text&&peak>=85)for(let i=0;i<count;i++){
   const p=queue[i];
   if((text[p>>3]&(1<<(p&7)))&&d[4*p+1]<=170){keep=true;break}
  }
  if(from===2&&!keep){
   const pad=Math.ceil((peak>170?15:7)*unit),dy=Math.ceil(pad*(peak>170 ? .58 : .42));
   let support=0;
   for(let y=Math.max(0,top-dy);y<=Math.min(h-1,bottom+dy)&&!keep;y++){
    for(let x=Math.max(0,left-pad);x<=Math.min(w-1,right+pad);x++){
     const q=y*w+x;
     if(mask[q]!==3||d[4*q+1]>=175)continue;
     if((mask[q-w]&4)||(mask[q+w]&4)||(x>0&&(mask[q-1]&8))||(x<w-1&&(mask[q+1]&8)))continue;
     if(++support>=Math.max(6,unit*6)){keep=true;break}
    }
   }
  }
  if(keep&&from===1)for(let j=0;j<count;j++)mask[queue[j]]=3;
  if(!keep&&from===2)for(let j=0;j<count;j++){
   const i=4*queue[j];d[i]=d[i+1]=d[i+2]=255;
  }
 }
 for(let k=0;k<mask.length;k++)if(mask[k]===1)collect(k,1,2);
 if(dots>=7)printedDots(mask,w,h);
 for(let k=0;k<mask.length;k++)if((mask[k]&15)===2)collect(k,2,0);
}
// Use one axis for the whole rule. Only replace observed neutral ink: a blank
// gap, a colored annotation or a stroke crossing the rule is not a grid pixel.
function cleanGrid(d,w,h,axes,mask,text){
 if(axes.some(lines=>lines.length<3))return;
 function lettering(k){
  return (text[k>>3]&(1<<(k&7)))&&Math.min(d[4*k],d[4*k+1],d[4*k+2])<248;
 }
 const unit=Math.max(1,Math.min(w,h)/1050),radius=Math.ceil(6*unit),rules=[[],[]];
 for(const vertical of [false,true]){
  const along=vertical?w:1,across=vertical?1:w,depth=vertical?w:h,flag=vertical?8:4;
  for(const {mid,low,high} of axes[+vertical]){
   if(mid<=radius||mid+radius>=depth-1)continue;
   // Trace short ends missed by the opening only while ink continues.
   function reaches(at,start,stop,offset,step,normal){
    const edge=Math.min(stop,Math.max(start,at));
    if(Math.abs(at-edge)<=radius)return true;
    if(Math.abs(at-edge)>Math.ceil(64*unit))return false;
    const sign=at>edge?1:-1;
    for(let i=edge;i!==at;i+=sign){
     let hit=false;
     for(let q=-radius+1;q<radius;q++){
      const k=4*(i*step+(offset+q)*normal);
      if(Math.max(d[k],d[k+1],d[k+2])<158){hit=true;break}
     }
     if(!hit)return false;
    }
    return true;
   }
   const intersections=axes[vertical?0:1].filter(l=>l.mid>radius&&l.mid+radius<(vertical?h:w)-1&&
    reaches(l.mid,low,high,mid,along,across)&&reaches(mid,l.low,l.high,l.mid,across,along));
   if(intersections.length<2)continue;
   const lo=intersections[0].mid,hi=intersections[intersections.length-1].mid;
   if(hi-lo<.22*(vertical?h:w))continue;
   const centers=[],widths=[],points=new Float32Array(hi-lo+1),weight=new Float32Array(hi-lo+1);
   let opened=0,blank=0;
   for(let x=lo;x<=hi;x++){
    const base=x*along+mid*across;
    let peak=0,dist=Infinity;
    for(let j=-radius;j<=radius;j++){
     const q=base+j*across;
     if(!(mask[q]&flag)||Math.abs(j)>=dist)continue;
     peak=j;dist=Math.abs(j);
    }
    // A bend can interrupt a straight opening. Require actual ink at each sample.
    const direct=dist!==Infinity;
    if(!direct){
     for(let j=-radius+1;j<radius;j++){
      const q=base+j*across;
      if(d[4*q+1]<110&&Math.abs(j)<dist){peak=j;dist=Math.abs(j)}
     }
     if(dist===Infinity){
      let white=true;
      for(let j=-radius;j<=radius;j++)if(d[4*(base+j*across)+1]<190){white=false;break}
      if(white)blank++;
      continue;
     }
    }
    let first=peak,last=peak;
    while(first>-radius&&d[4*(base+(first-1)*across)+1]<168)first--;
    while(last<radius&&d[4*(base+(last+1)*across)+1]<168)last++;
    // A soft pixel between the two shoulders of a thin rule is not a gap.
    if(direct&&first>1-radius&&d[4*(base+(first-1)*across)+1]<204&&(mask[base+(first-2)*across]&flag))first-=2;
    if(direct&&last<radius-1&&d[4*(base+(last+1)*across)+1]<204&&(mask[base+(last+2)*across]&flag))last+=2;
    if(first===-radius||last===radius||last-first>unit*5)continue;
    // A colored fringe should not split a black rule. Require a neutral core;
    // reject a colored stroke across the center even on a dark background.
    let ink=0,moment=0,black=0,neutral=0,safe=true;
    for(let j=first;j<=last;j++){
     const k=4*(base+j*across),a=d[k],b=d[k+1],c=d[k+2];
     const chroma=Math.max(a,b,c)-Math.min(a,b,c);
     if(chroma>92||chroma>36&&Math.abs(2*j-first-last)<(last-first)*.3){safe=false;break}
     if(chroma<=36)neutral=Math.max(neutral,255-Math.max(a,b,c));
     const value=255-b;ink+=value;moment+=value*j;black=Math.max(black,value);
    }
    if(!safe||neutral<115||black<125||ink<255*.82*unit||ink>255*5.25*unit)continue;
    if(direct)opened++;
    const pos=mid+moment/ink;
    points[x-lo]=pos;weight[x-lo]=ink/255;centers.push(pos);widths.push(ink/255);
   }
   // Score measured strokes on either side of a blank gap, without drawing in it.
   const observed=hi-lo-Math.min(blank,(hi-lo)*.25);
   if(opened<.55*(hi-lo)||centers.length<.78*observed)continue;
   centers.sort((a,b)=>a-b);widths.sort((a,b)=>a-b);
   const n=centers.length,axis=centers[n>>1],thick=widths[n>>1];
   if(centers[Math.floor(n*.95)]-centers[Math.floor(n*.05)]>unit*4.5||widths[Math.floor(n*.9)]>1.55*thick)continue;
   const target=Math.min(thick,Math.max(1.68*unit,thick*.84));
   for(let i=0;i<points.length;i++)if(Math.abs(points[i]-axis)>unit*4.2||weight[i]>thick*1.85||weight[i]<thick*.5)weight[i]=0;
   // Suppress short burrs attached to a continuous rule, never bridge white
   // gaps, colored strokes, or crossings that continue past the search band.
   for(let i=1;i<weight.length-1;i++){
    if(weight[i]||!weight[i-1])continue;
    let next=i+1;
    while(next<weight.length&&!weight[next])next++;
    if(next===weight.length||next-i>Math.ceil(2*unit)||Math.abs(points[i-1]-points[next])>unit)continue;
    const pos=(points[i-1]+points[next])*.5;
    let safe=true;
    for(let n=i;n<next&&safe;n++){
     const base=(n+lo)*along+mid*across;
     let runs=0,live=false;
     for(let j=-radius;j<=radius;j++){
      const k=4*(base+j*across),a=d[k],b=d[k+1],c=d[k+2];
      if(Math.max(a,b,c)-Math.min(a,b,c)>36||Math.abs(j)===radius&&b<210){safe=false;break}
      if(b<155&&!live)runs++;
      live=b<155;
     }
     if(runs!==1||d[4*(base+(Math.round(pos)-mid)*across)+1]>120)safe=false;
    }
    if(safe)for(let n=i;n<next;n++){points[n]=pos;weight[n]=radius*2}
   }
   // Cut out protected cross sections *after* gap filling. This also lets
   // the usual end taper blend the repainted rule into the untouched ink.
   if(text)for(let i=0;i<weight.length;i++){
    if(!weight[i])continue;
    const base=(i+lo)*along+mid*across;
    for(let j=-radius;j<=radius;j++)if(lettering(base+j*across)){weight[i]=0;break}
   }
   rules[+vertical].push({mid,lo,hi,axis,target,width:weight,center:points});
  }
 }
 // Only straighten a junction if its original arms are present and there is no
 // other ink in its corners. Never extend a T junction into a merged cell.
 const blend=Math.ceil(6*unit),jointSize=radius;
 const junctions=[];
 for(const a of rules[0])for(const b of rules[1]){
  const x=Math.round(b.axis),y=Math.round(a.axis);
  if(x<a.lo-radius||x>a.hi+radius||y<b.lo-radius||y>b.hi+radius)continue;
  const left=x-a.lo>radius,right=a.hi-x>radius,top=y-b.lo>radius,bottom=b.hi-y>radius;
  if(x<=radius||y<=radius||x>=w-radius||y>=h-radius)continue;
  let safe=true;
  for(let j=-jointSize;j<=jointSize&&safe;j++)for(let i=-jointSize;i<=jointSize;i++){
   const k=4*((y+j)*w+x+i);
   if((text&&lettering(k/4))||Math.max(d[k],d[k+1],d[k+2])-Math.min(d[k],d[k+1],d[k+2])>92||
      (Math.min(Math.abs(i),Math.abs(j))>=jointSize-1&&d[k+1]<160)){safe=false;break}
  }
  function arm(line,at,sign,expected){
   if(!expected){
    const k=4*(y*w+x),along=4*(line===a?1:w);
    for(let i=jointSize-1;i<=jointSize;i++)if(d[k+i*sign*along+1]<140)return false;
    return true;
   }
   let hits=0;
   for(let j=jointSize+1;j<=jointSize+blend*2;j++)if(line.width[at-line.lo+j*sign])hits++;
   return hits>=blend*1.6;
  }
  if(!safe||!arm(a,x,-1,left)||!arm(a,x,1,right)||!arm(b,y,-1,top)||!arm(b,y,1,bottom))continue;
  // Refuse to join across a break, a blank corner or an intentionally erased section.
  let wideRows=0,wideCols=0;
  for(let j=-jointSize;j<=jointSize&&safe;j++){
   // A second dark run separated by paper may be punctuation or a
   // check mark. Repainting the entire junction would destroy it.
   let row=0,col=0,rowGap=false,colGap=false;
   for(let i=-jointSize;i<=jointSize;i++){
    const r=d[4*((y+j)*w+x+i)+1],c=d[4*((y+i)*w+x+j)+1];
    if((rowGap&&r<128)||(colGap&&c<128)){safe=false;break}
    if(r<128)row++;else if(row&&r>190)rowGap=true;
    if(c<128)col++;else if(col&&c>190)colGap=true;
   }
   if(((j<0?top:bottom)&&!row)||((j<0?left:right)&&!col))safe=false;
   // A dot touching both arms can have no separating gap at all.
   if(row>b.target*1.35+unit&&row<=jointSize)wideRows++;
   if(col>a.target*1.35+unit&&col<=jointSize)wideCols++;
  }
  if(!safe||(wideRows>=2&&wideCols>=2))continue;
  junctions.push({x,y,a,b,left,right,top,bottom});
 }
 for(const vertical of [false,true]){
  const step=vertical?1:w,stride=vertical?w:1;
  for(const rule of rules[+vertical]){
   const {mid,lo,axis,target,width,center}=rule;
   const joints=junctions.filter(t=>(vertical?t.b:t.a)===rule);
   const atJoint=x=>joints.some(t=>Math.abs(x+lo-(vertical?t.y:t.x))<=radius);
   let x=0;
   while(x<width.length){
    while(x<width.length&&!width[x])x++;
    const first=x;
    while(x<width.length&&width[x])x++;
    if(x-first<blend&&!atJoint(first)&&!atJoint(x-1))continue;
    const start=atJoint(first)?0:Math.ceil(2*unit);
    const end=atJoint(x-1)?0:Math.ceil(2*unit);
    for(let i=first;i<x;i++){
     const amount=Math.min(1,start?(i-first+1)/start:1,end?(x-i)/end:1);
     const pos=center[i]+(axis-center[i])*amount,half=(width[i]+(target-width[i])*amount)/2;
     const base=4*((i+lo)*stride+mid*step);
     for(let j=-radius;j<=radius;j++){
      const k=base+4*j*step;
      const chroma=Math.max(d[k],d[k+1],d[k+2])-Math.min(d[k],d[k+1],d[k+2]);
      if(chroma>92||chroma>36&&Math.abs(mid+j-center[i])>width[i]*.5+1.5)continue;
      if(d[k+1]<210&&Math.abs(mid+j-center[i])>width[i]*.5+1){
       if(d[k+1]<118||Math.abs(j)>4*unit||mask[k/4]>=4||chroma>15)continue;
       // Do not bleach a faint parallel rule or the edge of nearby type.
       let related=false;
       for(let n=Math.max(-blend,-i);n<=Math.min(blend,width.length-1-i);n++){
        const v=d[k+4*n*stride+1];
        if(v<118||v<210&&Math.abs(n)===blend){related=true;break}
       }
       if(related)continue;
      }
      d[k]=d[k+1]=d[k+2]=255*clamp(Math.abs(mid+j-pos)-half+.5,1);
     }
    }
   }
  }
 }
 for(const {x,y,a,b,left,right,top,bottom} of junctions){
  for(let j=-jointSize;j<=jointSize;j++)for(let i=-jointSize;i<=jointSize;i++){
   const horiz=(!i||(i<0?left:right))?clamp(a.target*.5+.5-Math.abs(y+j-a.axis),1):0;
   const vert=(!j||(j<0?top:bottom))?clamp(b.target*.5+.5-Math.abs(x+i-b.axis),1):0;
   const k=4*((y+j)*w+x+i);
   if(Math.min(Math.abs(i),Math.abs(j))>3*unit&&Math.max(d[k],d[k+1],d[k+2])-Math.min(d[k],d[k+1],d[k+2])>36)continue;
   d[k]=d[k+1]=d[k+2]=255*(1-Math.max(horiz,vert));
  }
 }
}
function enhance(d,w,h,mode,strength,text){
 if(mode==='color'||(!strength&&(mode==='shadow'||mode==='bright'||mode==='sharp')))return;
 if(mode==='invert'||mode==='bright'||mode==='gray'){
  const lut=new Uint8ClampedArray(256);
  if(mode==='bright')for(let j=0;j<256;j++){
   const gamma=1-.52*strength*clamp(j/60,1);
   lut[j]=255*Math.pow(j/255,gamma);
  }
  for(let i=0;i<d.length;i+=4){
   if(mode==='gray')d[i]=d[i+1]=d[i+2]=.2125*d[i]+.7154*d[i+1]+.0721*d[i+2];
   else for(let j=i;j<i+3;j++)d[j]=mode==='invert'?255-d[j]:lut[d[j]];
  }
  return;
 }
 const needsEdges=mode!=='shadow'&&mode!=='erase';
 const mono=new Uint8Array(needsEdges?w*h:0);
 for(let k=0;k<mono.length;k++){
  const i=k*4;mono[k]=(77*d[i]+150*d[i+1]+29*d[i+2])>>8;
 }
 if(mode==='sharp')return sharpen(d,w,h,mono,strength);
 const {white,size,cols,rows,solid}=paperLight(d,w,h,mode==='erase');
 if(needsEdges)protectLettering(d,mono,w,h,white,size,cols,rows);
 const radius=Math.min(3,Math.max(1,Math.round(Math.min(w,h)/850)));
 const row=new Float32Array(3*cols);
 for(let y=0,k=0;y<h;y++){
  const v=clamp((y+.5)/size-.5,rows-1),top=Math.floor(v),bot=Math.min(top+1,rows-1),fy=v-top;
  for(let i=0;i<row.length;i++)row[i]=white[top*row.length+i]*(1-fy)+white[bot*row.length+i]*fy;
  for(let x=0;x<w;x++,k++){
   const i=k*4,u=clamp((x+.5)/size-.5,cols-1),left=Math.floor(u),right=Math.min(left+1,cols-1),fx=u-left;
   const wr=Math.max(34,row[left*3]*(1-fx)+row[right*3]*fx);
   const wg=Math.max(34,row[left*3+1]*(1-fx)+row[right*3+1]*fx);
   const wb=Math.max(34,row[left*3+2]*(1-fx)+row[right*3+2]*fx);
   const r=d[i]*255/wr,g=d[i+1]*255/wg,b=d[i+2]*255/wb;
   if(mode==='shadow'){
    // Correct illumination more than contrast; leave neutral paper and saturated ink distinct.
    const peak=Math.max(1,r,g,b),mix=strength*(2-strength);
    const gain=Math.min(255/peak,1.14-30/Math.max(130,peak));
    d[i]+=mix*(r*gain-d[i]);d[i+1]+=mix*(g*gain-d[i+1]);d[i+2]+=mix*(b*gain-d[i+2]);continue;
   }
   if(mode==='erase'){
    // Test hue relative to the local paper so warm light is not mistaken for red ink.
    if(solid[Math.floor(y/size)*cols+Math.floor(x/size)])continue;
    const high=Math.max(r,g,b),range=high-Math.min(r,g,b);
    if(range<12||high<44)continue;
    const pen=high===r?1.3-Math.abs(g-b)/range*1.6:high===b?1.65-(r-g)/range*1.8:0;
    const weight=clamp(pen,1)*clamp((range-.07*high)/(.14*high),1)*clamp((high-44)/32,1);
    d[i]+=weight*(wr-d[i]);d[i+1]+=weight*(wg-d[i+1]);d[i+2]+=weight*(wb-d[i+2]);continue;
   }
   const l=mono[k],near=(mono[x?k-1:k]+mono[x<w-1?k+1:k]+mono[y?k-w:k]+mono[y<h-1?k+w:k])*.25;
   const far=(mono[x>=radius?k-radius:k]+mono[x+radius<w?k+radius:k]+mono[y>=radius?k-w*radius:k]+mono[y+radius<h?k+w*radius:k])*.25;
   const lum=.299*r+.587*g+.114*b,darkness=Math.max(0,255-lum),edge=Math.max(0,near-l,far-l);
   const grain=clamp((115-wg)*.13,11);
   if(mode==='ink'||mode==='save'){
    // A soft threshold keeps faint contours; save ink on solid interiors first.
    const contrast=darkness+Math.min(9,edge*.7)+Math.min(0,near-l)*.16;
    const coverage=clamp((contrast-14-grain)/15,1);
    const density=mode==='ink'?255:118+Math.min(94,edge*4)+Math.min(24,darkness*.14);
    d[i]=d[i+1]=d[i+2]=255-coverage*density;continue;
   }
   // Reject isolated, low-contrast paper texture before it is sharpened into black dots.
   if(darkness<82&&darkness>8&&edge>4&&Math.max(r,g,b)-Math.min(r,g,b)<19&&x>0&&x<w-1&&y>0&&y<h-1){
    const t=l+Math.min(26,darkness*.37),a=k-w,bottom=k+w;
    let support=0;
    if(mono[k-1]<=t)support++;if(mono[k+1]<=t)support++;
    if(mono[a]<=t)support++;if(mono[bottom]<=t)support++;
    if(mono[a-1]<=t)support++;if(mono[a+1]<=t)support++;
    if(mono[bottom-1]<=t)support++;if(mono[bottom+1]<=t)support++;
    if((!support||support===1&&darkness<55)&&!(text&&darkness>=46&&(text[k>>3]&(1<<(k&7))))){
     d[i]=d[i+1]=d[i+2]=255;continue;
    }
   }
   const detail=Math.max(-32,Math.min(10,(l-near)*.75+(l-far)*.68));
   const chroma=Math.max(r,g,b)-Math.min(r,g,b);
   const neutral=clamp((46-chroma)/24,1);
   const floor=clamp(21-edge*2,16)+grain;
   const coverage=clamp((darkness-detail-floor)/(91-floor),1);
   const ink=255*(1-coverage);
   if(neutral===1){d[i]=d[i+1]=d[i+2]=ink;continue}
   const color=255-darkness*1.16+detail+clamp((lum-232)/17,1)*6;
   const base=ink*neutral+color*(1-neutral),factor=1.1*(1-neutral);
   d[i]=base+(r-lum)*factor;d[i+1]=base+(g-lum)*factor;d[i+2]=base+(b-lum)*factor;
  }
 }
 if(mode==='hd')cleanPaper(d,w,h,mono,text);
}
`

const processImage = `
const img=new Image(),source=document.createElement('canvas'),out=document.createElement('canvas');
const clamp=(n,m)=>Math.max(0,Math.min(n,m));
${kernel}
img.src='data:image/jpeg;base64,'+base64;
await img.decode();orient();
const overlay={},shared=geometry(limit,overlay);
source.width=source.height=1;
return filters.map((mode,index)=>{
 const pixels=mode==='color'||index===filters.length-1 ? shared : new ImageData(new Uint8ClampedArray(shared.data),shared.width,shared.height);
 applyFilter(pixels,mode,overlay);
 if(out.width!==pixels.width||out.height!==pixels.height){out.width=pixels.width;out.height=pixels.height}
 out.getContext('2d').putImageData(pixels,0,0);
 const jpeg=out.toDataURL('image/jpeg',limit>900 ? .98 : .94).split(',')[1];
 if(!jpeg)throw Error('图片处理失败');
 return jpeg;
});`

// Bound the extra compressed results for repeated filter changes on one page.
let recent: { source: Data, entries: Map<string, Data[]> } | undefined
let renderer: WebViewController | undefined
let loaded: Promise<boolean> | undefined

export function closeRenderer() {
  recent = undefined
  renderer?.dispose()
  renderer = undefined
  loaded = undefined
}

export async function renderImages(source: Data, edits: Edits, target: 'full' | 'display' | 'samples' = 'full') {
  const display = target === 'display'
  // Only HD output uses row data. Keep it in that cache key, not in other filter requests.
  if (edits.textQuads && (edits.mode !== 'hd' || target === 'samples' || !edits.textQuads.length)) {
    edits = { ...edits }
    delete edits.textQuads
    delete edits.textTurns
  }
  const key = display ? JSON.stringify(edits) : ''
  const mayFlatten = edits.mode === 'hd' && (edits.crop === 'checked' || (edits.crop !== 'manual' && (edits.textQuads?.length ?? 0) >= 4))
  const transformed = !!edits.strokes?.length || mayFlatten || edits.turns !== 0 || edits.points.some(([x, y], i) =>
    Math.abs(x - (i === 1 || i === 2 ? 1 : 0)) > 1e-6 || Math.abs(y - (i >= 2 ? 1 : 0)) > 1e-6)
  if (display && !transformed && edits.mode === 'color') return [source]
  const needsBase = display && edits.mode !== 'color' && transformed
  if (key) {
    if (recent?.source !== source) recent = { source, entries: new Map() }
    const cached = recent.entries.get(key)
    if (cached) return cached
  }
  if (!renderer) {
    renderer = new WebViewController({ ephemeral: true })
    loaded = renderer.loadHTML(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:">`)
  }
  const web = renderer
  try {
    if (!await loaded) throw new Error('图像处理器初始化失败。')
    const encoded = await web.callAsyncJavaScript<string[]>(processImage, {
      base64: source.toBase64String(), edits,
      filters: target === 'samples' ? [...modes] : needsBase ? ['color', edits.mode] : [edits.mode],
      limit: target === 'samples' ? 132 : 4096
    })
    const result = encoded.map(s => {
      const image = Data.fromBase64String(s)
      if (!image) throw new Error('无法读取处理后的图片。')
      return image
    })
    if (needsBase) result.reverse()
    if (display && !transformed && edits.mode !== 'color') result.push(source)
    if (key && recent?.source === source && result.length) {
      const entries = recent.entries
      entries.set(key, result)
      let total = 0
      for (const pair of entries.values()) for (const file of pair) if (file !== source) total += file.size
      while (entries.size > 3 || total > 12 * 1024 * 1024) {
        const oldest = entries.keys().next().value!
        for (const file of entries.get(oldest)!) if (file !== source) total -= file.size
        entries.delete(oldest)
      }
    }
    return result
  } catch (error) {
    if (renderer === web) closeRenderer()
    throw error
  }
}

export const cropControls = `
let preview=false, drag=-1, ready=false, line=null, pointer=null, grab=null, strokeGroup=-1;
const loupe=$('#loupe');
const inReview=main.id==='adjustStage';
let handleFrame=0;
function drawLoupe(r,p){
 if(drag<0||preview||erasing||!ready||!r.width||!r.height){loupe.hidden=true;return}
 const [x,y]=p[drag],cx=r.left+x,cy=r.top+y,area=main.getBoundingClientRect();
 const side=Math.round(Math.min(120,area.width*.38,area.height*.47)),half=side/2,mag=2.6;
 if(side<36){loupe.hidden=true;return}
 const left=area.left+6,right=area.right-side-6,top=area.top+6,bottom=area.bottom-side-6;
 let X=Math.min(right,Math.max(left,cx-half)),Y=cy-side-32;
 if(Y<top){
  if(cy+32<=bottom)Y=cy+32;
  else{X=cx<area.left+area.width/2?right:left;Y=Math.max(top,Math.min(bottom,cy-half))}
 }
 const pixels=Math.round(side*Math.min(3,window.devicePixelRatio||1));
 if(loupe.width!==pixels){loupe.width=pixels;loupe.height=pixels}
 loupe.style.width=side+'px';loupe.style.height=side+'px';
 loupe.style.left=Math.round(X)+'px';loupe.style.top=Math.round(Y)+'px';
 const c=loupe.getContext('2d'),scale=pixels/side;
 c.setTransform(scale,0,0,scale,0,0);c.fillStyle='#dedede';c.fillRect(0,0,side,side);
 // Use one transform for the displayed pixels and both lines. Keep the vertex
 // inside the circular mask even when two image boundaries meet.
 const W=r.width*mag,H=r.height*mag,reach=half-7;
 const dx=clamp(reach-(r.width-x)*mag,reach)-clamp(reach-x*mag,reach);
 const dy=clamp(reach-(r.height-y)*mag,reach)-clamp(reach-y*mag,reach);
 const k=reach/Math.max(reach,Math.hypot(dx,dy));
 const ox=half+dx*k-x*mag,oy=half+dy*k-y*mag;
 const sx=clamp(-ox/W,1)*display.width,sy=clamp(-oy/H,1)*display.height;
 const ex=clamp((side-ox)/W,1)*display.width,ey=clamp((side-oy)/H,1)*display.height;
 const scaleX=W/display.width,scaleY=H/display.height;
 c.drawImage(display,sx,sy,ex-sx,ey-sy,ox+sx*scaleX,oy+sy*scaleY,(ex-sx)*scaleX,(ey-sy)*scaleY);
 c.beginPath();c.lineJoin='miter';
 for(const i of [(drag+3)%4,drag,(drag+1)%4]){
  const u=ox+p[i][0]*mag,v=oy+p[i][1]*mag;
  if(i===(drag+3)%4)c.moveTo(u,v);else c.lineTo(u,v);
 }
 c.strokeStyle='rgba(255,255,255,.82)';c.lineWidth=4;c.stroke();
 c.strokeStyle='#08a98c';c.lineWidth=2.5;c.stroke();loupe.hidden=false;
}
const clamp=(n,m)=>Math.max(0,Math.min(n,m));
function valid(p){
 return p.every(([x,y],i)=>{const [a,b]=p[(i+1)%4],[u,v]=p[(i+2)%4];return (a-x)*(v-b)-(b-y)*(u-a)>.002 && Math.hypot(a-x,b-y)>.025});
}
function fitScale(image){
 return Math.max(.01,Math.min(main.clientWidth/image.width,main.clientHeight/image.height));
}
function size(){
 const image=erasing?source:display,k=fitScale(image);
 surface.style.width=image.width*k+'px';surface.style.height=image.height*k+'px';drawHandles();
}
function drawHandles(){
 if(!ready||preview||erasing){handles.style.display='none';loupe.hidden=true;return}
 handles.style.display='block';
 const r=surface.getBoundingClientRect(),p=edits.points.map(([x,y])=>[x*r.width,y*r.height]);
 drawLoupe(r,p);
 if(!handles.childElementCount){
  handles.innerHTML='<path fill="#0008" fill-rule="evenodd"/><polygon stroke="#fff" stroke-width="1.3" fill="none"/>'+'<circle fill="#ffffff14" stroke="#fff" stroke-width="1.35"/>'.repeat(4);
 }
 handles.children[0].setAttribute('d','M0 0 H'+r.width+' V'+r.height+' H0 Z M'+p.join(' L')+' Z');
 handles.children[1].setAttribute('points',p.join(' '));
 for(let i=0;i<4;i++){
  const circle=handles.children[i+2],radius=drag===i?13:10;
  // Keep the touch ring visible at screen edges without moving the crop vertex.
  const pad=radius+1;
  const x=clamp(r.left+p[i][0]-pad,innerWidth-2*pad)+pad-r.left;
  const y=clamp(r.top+p[i][1]-pad,innerHeight-2*pad)+pad-r.top;
  circle.setAttribute('cx',x);circle.setAttribute('cy',y);circle.setAttribute('r',radius);
 }
}
function erasePoint(e){
 const r=surface.getBoundingClientRect();
 if(!r.width||!r.height)return;
 const x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
 const inside=x>=0&&x<=1&&y>=0&&y<=1;
 if(!line){
  if(!inside)return;
  // Re-entry starts a separate path but belongs to the same undo action.
  if(strokeGroup<0)strokeGroup=edits.strokeGroups.push(0)-1;
  edits.strokeGroups[strokeGroup]++;
  line=[[x,y]];edits.strokes.push(line);
  paint(display.getContext('2d'),[line],display.width,display.height);
  return;
 }
 // Intersect the last segment with the image, then break the path until re-entry.
 const prev=line[line.length-1],[a,b]=prev,dx=x-a,dy=y-b;
 const t=Math.min(x<0?-a/dx:x>1?(1-a)/dx:1,y<0?-b/dy:y>1?(1-b)/dy:1);
 const next=[clamp(a+t*dx,1),clamp(b+t*dy,1)];
 line.push(next);paint(display.getContext('2d'),[[prev,next]],display.width,display.height);
 if(!inside)line=null;
}
main.onpointerdown=e=>{
 if(!e.isPrimary||pointer!==null)return;
 if(erasing&&ready){
  if(e.target!==display)return;
  pointer=e.pointerId;main.setPointerCapture(pointer);erasePoint(e);return;
 }
 if(preview||!ready)return;const r=surface.getBoundingClientRect();let best=44;
 edits.points.forEach(([x,y],i)=>{const d=Math.hypot(e.clientX-r.left-x*r.width,e.clientY-r.top-y*r.height);if(d<best){best=d;drag=i}});
 if(drag>=0){
  const [x,y]=edits.points[drag];
  grab={x:e.clientX-r.left-x*r.width,y:e.clientY-r.top-y*r.height};
  pointer=e.pointerId;main.setPointerCapture(pointer);drawHandles();
 }
};
main.onpointermove=e=>{
 if(erasing&&pointer===e.pointerId){erasePoint(e);return}
 if(drag<0||pointer!==e.pointerId||!grab)return;
 const r=surface.getBoundingClientRect(),p=edits.points.slice();
 p[drag]=[clamp((e.clientX-r.left-grab.x)/r.width,1),clamp((e.clientY-r.top-grab.y)/r.height,1)];
 if(valid(p)){
  edits.points=p;
  if(!inReview)drawHandles();
  else if(!handleFrame)handleFrame=requestAnimationFrame(()=>{handleFrame=0;drawHandles()});
 }
};
function endDrag(e){
 if(e&&pointer!==null&&e.pointerId!==pointer)return;
 if(handleFrame){cancelAnimationFrame(handleFrame);handleFrame=0}
 pointer=null;grab=null;line=null;strokeGroup=-1;drag=-1;loupe.hidden=true;drawHandles();
}
main.onpointerup=main.onpointercancel=main.onlostpointercapture=endDrag;
window.addEventListener('blur',()=>endDrag());
document.addEventListener('visibilitychange',()=>{if(document.hidden)endDrag()});
`

export function editorHTML(base64: string, previous?: Edits, erasing = false) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>
*{box-sizing:border-box;-webkit-user-select:none;-webkit-touch-callout:none}body{margin:0;height:100dvh;font:15px -apple-system,sans-serif;display:flex;flex-direction:column;gap:10px}footer{display:flex;gap:8px}button{color:inherit;font:inherit;padding:10px 6px;border:0;border-radius:12px;flex:1;white-space:nowrap}button:active{opacity:.7}main{position:relative;min-height:100px;flex:1;display:grid;place-items:center;touch-action:none}#surface{position:absolute;touch-action:none}canvas{width:100%;height:100%;display:block}#handles{position:absolute;inset:0;width:100%;height:100%;overflow:visible}#stage{position:fixed;inset:0;display:grid;place-items:center;z-index:5}[hidden]{display:none!important}@media(max-height:450px){body{gap:4px}button{padding:5px}}
html,body{overflow:hidden;overscroll-behavior:none}
body.crop,body.erase{position:fixed;inset:0;touch-action:none}
body.crop,body.erase{color-scheme:light dark;--paper:#f4f5f7;--ink:#18191c;--panel:#fff;--line:#181c221f;--contrast:#fff;background:var(--paper);color:var(--ink)}
main,#stage{background:inherit}
#loupe{position:fixed;pointer-events:none;z-index:4;border-radius:50%;box-shadow:0 0 0 2px var(--panel),0 0 0 3px var(--line),0 6px 18px #0004}
footer{align-self:center;width:100%;max-width:480px;background:var(--paper);padding:0 16px env(safe-area-inset-bottom,0px)}
footer button{background:var(--panel);font-size:15px;font-weight:600;min-height:46px;border-radius:28px;box-shadow:inset 0 0 0 .5px var(--line),0 3px 9px #0c121e0a}
#toggle{display:flex;align-items:center;justify-content:center;gap:7px}
#toggle>*{pointer-events:none}
#toggle svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
#apply,.crop #toggle{background:var(--ink);color:var(--contrast)}
@media(prefers-color-scheme:dark){body.crop,body.erase{--paper:#090a0c;--ink:#f6f7f9;--panel:#1c1d21;--line:#ffffff24;--contrast:#151619}}
@media(prefers-reduced-motion:no-preference){footer button{transition:transform .14s,opacity .14s}footer button:active{transform:scale(.97)}}
.crop #handles path{fill:#0004}
</style></head><body class="${erasing ? 'erase' : 'crop'}">
<main><div id="surface"><canvas id="display"></canvas><svg id="handles"></svg></div></main>
<footer>${erasing ? '<button id="cancel">取消</button>' : ''}<button id="toggle"><svg viewBox="0 0 24 24" aria-hidden="true"><path id="toggleIcon"/></svg><span>预览</span></button>${erasing ? '<button id="apply">应用</button>' : ''}</footer>
<canvas id="loupe" aria-hidden="true" hidden></canvas>
<div id="stage"></div>
<script>
'use strict';
const $=s=>document.querySelector(s), main=$('main'), surface=$('#surface'), handles=$('#handles'),display=$('#display'),stage=$('#stage');
const img=new Image(), source=document.createElement('canvas');
const edits=${JSON.stringify(previous || { points: [[0,0],[1,0],[1,1],[0,1]], turns: 0, mode: 'color' })};
const erasing=${erasing};
const initialPoints=JSON.stringify(edits.points),initialCrop=edits.crop;
function updateCrop(){
 if(erasing)return;
 if(JSON.stringify(edits.points)!==initialPoints)edits.crop='manual';
 else if(initialCrop)edits.crop=initialCrop;
 else delete edits.crop;
}
function toggleLabel(title,path){
 $('#toggle span').textContent=title;$('#toggleIcon').setAttribute('d',path);
}
if(erasing){
 edits.strokes=edits.strokes||[];
 edits.strokeGroups=edits.strokeGroups??edits.strokes.map(()=>1);
 toggleLabel('撤销','M9 5L3 11L9 17M3 11H15A5 5 0 0 1 15 21H12');
}
${cropControls}
${kernel}
function render(){
 if(!ready)return;
 if(erasing){
  const longest=Math.max(source.width,source.height);
  const k=Math.min(1,2048/longest,Math.max(1000/longest,fitScale(source)*devicePixelRatio));
  display.width=Math.max(1,Math.round(source.width*k));display.height=Math.max(1,Math.round(source.height*k));
  const c=display.getContext('2d'),w=display.width,h=display.height;c.drawImage(source,0,0,w,h);
  if(!edits.manualOnly){
   const img=c.getImageData(0,0,w,h);enhance(img.data,w,h,'erase',.65);c.putImageData(img,0,0);
  }
  paint(c,edits.strokes,w,h);size();return;
 }
 updateCrop();
 const out=preview?rectify(1000):source;
 display.width=out.width;display.height=out.height;const c=display.getContext('2d');
 if(preview)c.putImageData(out,0,0);
 else{
  c.drawImage(source,0,0);
  if(edits.strokes?.length)paint(c,edits.strokes,display.width,display.height);
 }
 if(preview)toggleLabel('调整四角','M3 8V3H8M16 3H21V8M21 16V21H16M8 21H3V16M8 8H16V16H8Z');
 else toggleLabel('预览','M1.5 12Q12 -4 22.5 12Q12 28 1.5 12ZM15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12');

 size();
}
$('#toggle').onclick=()=>{
 endDrag();
 if(erasing){
  const count=edits.strokeGroups.pop();
  if(count)edits.strokes.splice(-count);
 }else preview=!preview;
 render();
};
window.getCropEdits=()=>{updateCrop();return ready&&valid(edits.points)?edits:null};
if(erasing){
 $('#cancel').onclick=()=>window.webkit.messageHandlers.cancel.postMessage(null);
 $('#apply').onclick=async()=>{
  stage.hidden=false;
  try{await window.webkit.messageHandlers.finish.postMessage(edits)}
  catch{stage.hidden=true}
 };
}
// Some browsers suppress the synthesized click immediately after dragging a corner.
for (const button of document.querySelectorAll('button')) {
 let start=null;
 button.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null});
 button.addEventListener('touchend',e=>{
  const end=e.changedTouches[0];
  if(!start||!end||!e.cancelable)return;
  e.preventDefault();
  if(Math.hypot(start.clientX-end.clientX,start.clientY-end.clientY)<12 && document.elementFromPoint(end.clientX,end.clientY)===button)button.click();
  start=null;
 },{passive:false});
}
function loadFailed(){
 ready=false;stage.hidden=true;surface.hidden=true;$('#toggle').disabled=true;
 if(erasing)$('#apply').disabled=true;
 main.append('图片读取失败，请关闭后重试');
}
img.onload=()=>{try{orient();ready=true;render();stage.hidden=true}catch{loadFailed()}};
img.onerror=loadFailed;
new ResizeObserver(()=>{if(ready)size()}).observe(main);
img.src='data:image/jpeg;base64,${base64}';
</script></body></html>`
}
