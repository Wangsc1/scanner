export const modes = ['color', 'hd', 'shadow', 'erase', 'bright', 'sharp', 'save', 'gray', 'ink', 'invert'] as const
export type Mode = typeof modes[number]
export const filterTitles: Record<Mode, string> = {
  color: '原图', hd: '智能高清', shadow: '去阴影', erase: '去除手写', bright: '增亮',
  sharp: '增强锐化', save: '省墨', gray: '灰度', ink: '黑白', invert: '反色'
}
export type Edits = { crop?: 'auto' | 'manual' | 'checked', points: number[][], turns: number, mode: Mode, strength?: number, strokes?: number[][][] }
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
  const inset=new Uint8Array(line.length);
  for(let k=0;k<=end;k++){
   const pos=first+(last-first)*k/end,base=(sign>0?0:1)+line[k];
   const at=n=>horizontal?sample(pos,base+sign*n/depth):sample(base+sign*n/depth,pos);
   const outside=at(-6),near=at(-3),edge=at(0),inside=at(limit),beyond=at(limit+6);
   if(outside<0||near<0||edge<0||inside<0||beyond<0)continue;
   const gap=distance(outside,inside);
   // Ink touching the boundary can match the desk in brightness, but not in hue.
   const dr=src[edge]-src[outside],dg=src[edge+1]-src[outside+1],db=src[edge+2]-src[outside+2];
   if(Math.max(dr,dg,db)-Math.min(dr,dg,db)>48)continue;
   if(gap<32||distance(edge,outside)>gap*.56||distance(outside,near)>gap*.36)continue;
   if(distance(outside,beyond)<gap*.56||src[inside+1]<src[outside+1]-35)continue;
   for(let j=1;j<limit;j++){
    const i=at(j);if(i<0)break;
    if(distance(i,outside)<gap*.65)continue;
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
  return line.map((value,k)=>value+sign*extra[k]/depth);
 });
}
// Track long, narrow ink ridges on a low-cost sampling of the rectified page.
// A grid needs repeated lines in both directions; text and isolated rules are not anchors.
function tableLines(gray,w,h,vertical){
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
  lines.push({center:center/(depth-1),start,end,smooth});
 }
 lines.sort((a,b)=>a.center-b.center);
 const guides=lines.filter((l,i)=>!i||l.center-lines[i-1].center>.009);
 if(guides.length<3||guides[guides.length-1].center-guides[0].center<.18)return null;
 return {guides,n};
}
function tableField(gray,w,h){
 const horizontal=tableLines(gray,w,h,false);if(!horizontal)return null;
 const vertical=tableLines(gray,w,h,true);if(!vertical)return null;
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
function tableMesh(src,w,h,mapping,bounds,W,H){
 if(Math.min(W,H)<300)return null;
 const scale=Math.min(1,1100/Math.max(W,H)),cols=Math.round(W*scale),rows=Math.round(H*scale);
 const gray=new Uint8Array(cols*rows),[top,right,bottom,left]=bounds;
 const {a,b,d,e,g,t,x0,y0}=mapping;
 for(let j=0,k=0;j<rows;j++){
  const v=j/(rows-1),y=Math.round(v*(H-1)),L=left?left[y]:0,R=right?right[y]:0;
  for(let i=0;i<cols;i++,k++){
   const u=i/(cols-1),x=Math.round(u*(W-1));
   const U=L+u*(1+R-L),V=v+(top?top[x]*(1-v):0)+(bottom?bottom[x]*v:0);
   const z=1+g*U+t*V,X=Math.round((a*U+b*V+x0)/z),Y=Math.round((d*U+e*V+y0)/z);
   const idx=4*(Y*w+X);
   gray[k]=X<0||Y<0||X>=w||Y>=h?255:(77*src[idx]+150*src[idx+1]+29*src[idx+2])>>8;
  }
 }
 return tableField(gray,cols,rows);
}
function geometry(limit){
 const w=source.width,h=source.height,ctx=source.getContext('2d');
 let mapping=straightFrame(w,h);
 const fullSheet=edits.crop==='checked'&&edits.mode==='hd'&&limit>300;
 if(!mapping&&fullSheet)mapping={a:w-1,b:0,d:0,e:h-1,g:0,t:0,x0:0,y0:0,width:w,height:h};
 if(!mapping){
  const k=Math.min(1,limit/Math.max(w,h)),W=Math.max(1,Math.round(w*k)),H=Math.max(1,Math.round(h*k));
  if(k===1)return ctx.getImageData(0,0,W,H);
  const thumb=document.createElement('canvas');thumb.width=W;thumb.height=H;
  const input=thumb.getContext('2d');input.drawImage(source,0,0,W,H);return input.getImageData(0,0,W,H);
 }
 const {a,b,d,e,g,t,x0,y0,width,height}=mapping;
 const k=Math.min(1,limit/Math.max(width,height),Math.sqrt(12582912/(width*height)));
 const W=Math.max(2,Math.round(width*k)),H=Math.max(2,Math.round(height*k));
 const src=ctx.getImageData(0,0,w,h).data,out=new ImageData(W,H),dst=out.data;
 const du=1/(W-1),dv=1/(H-1);
 let bounds=[];
 if(edits.crop==='auto'){
  const edges=[0,1,2,3].map(i=>sheetBoundary(src,w,h,mapping,i,i%2?H:W));
  bounds=verifySeams(src,w,h,mapping,registerEdges(edges));
 }
 const [top,right,bottom,left]=bounds;
 const mesh=edits.crop==='auto'||fullSheet?tableMesh(src,w,h,mapping,bounds,W,H):null;
 const size=mesh?mesh.N:0;
 for(let y=0,i=0;y<H;y++){
  const v=y*dv,L=left?left[y]:0,R=right?right[y]:0;
  const row=v*(size-1),j=Math.min(size-2,row|0),blend=row-j;
  for(let x=0;x<W;x++,i+=4){
   const u=x*du;
   let U=L+u*(1+R-L),V=v+(top?top[x]*(1-v):0)+(bottom?bottom[x]*v:0);
   if(mesh){
    const col=u*(size-1),m=Math.min(size-2,col|0),fx=col-m,k=j*size+m;
    const wa=(1-fx)*(1-blend),wb=fx*(1-blend),wc=(1-fx)*blend,wd=fx*blend;
    const {dx,dy}=mesh;
    U+=dx[k]*wa+dx[k+1]*wb+dx[k+size]*wc+dx[k+size+1]*wd;
    V+=dy[k]*wa+dy[k+1]*wb+dy[k+size]*wc+dy[k+size+1]*wd;
   }
   const inv=1/(g*U+t*V+1),X=(a*U+b*V+x0)*inv,Y=(d*U+e*V+y0)*inv;
   if(X<-.5||Y<-.5||X>w-.5||Y>h-.5){dst[i]=dst[i+1]=dst[i+2]=dst[i+3]=255;continue}
   const l=X|0,m=Y|0,fx=Math.max(0,X-l),fy=Math.max(0,Y-m),A=4*(m*w+l),B=A+(l<w-1?4:0),C=A+(m<h-1?4*w:0),D=C+B-A;
   const wa=(1-fx)*(1-fy),wb=fx*(1-fy),wc=(1-fx)*fy,wd=fx*fy;
   for(let j=0;j<3;j++)dst[i+j]=wa*src[A+j]+wb*src[B+j]+wc*src[C+j]+wd*src[D+j];
   dst[i+3]=255;
  }
 }
 return out;
}
function rectify(limit){
 const out=geometry(limit);
 enhance(out.data,out.width,out.height,edits.mode,edits.strength??.65);
 return out;
}
function paint(c,lines,w,h){
 c.save();c.setTransform(1,0,0,1,0,0);c.lineJoin='round';c.lineCap='round';c.strokeStyle='#fff';c.lineWidth=Math.max(2,Math.min(w,h)*.034);
 for(const line of lines){if(!line.length)continue;c.beginPath();c.moveTo(line[0][0]*w,line[0][1]*h);for(const [x,y] of line)c.lineTo(x*w,y*h);c.stroke()}
 c.restore();
}
function documentColor(d,w,h){
 const size=Math.max(12,Math.round(Math.min(w,h)/20)),cols=Math.ceil(w/size),rows=Math.ceil(h/size);
 const paper=new Float32Array(cols*rows*3),hist=new Uint32Array(256),stride=Math.max(1,Math.floor(size/32));
 // The brightest pixel can be glare. Use the bright, low-chroma paper samples in each tile.
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const x0=x*size,y0=y*size,x1=Math.min(w,x0+size),y1=Math.min(h,y0+size),t=3*(y*cols+x);
  hist.fill(0);let samples=0;
  for(let j=y0;j<y1;j+=stride)for(let k=x0;k<x1;k+=stride){
   const i=(j*w+k)*4,r=d[i],g=d[i+1],b=d[i+2],l=(77*r+150*g+29*b)>>8;
   if(l<92||Math.max(r,g,b)-Math.min(r,g,b)>Math.min(65,l*.32))continue;
   hist[l]++;samples++;
  }
  if(samples*stride*stride<(x1-x0)*(y1-y0)*.10)continue;
  let quantile=0,rank=samples*.79;
  while(quantile<255&&(rank-=hist[quantile])>0)quantile++;
  let nr=0,ng=0,nb=0,n=0;
  for(let j=y0;j<y1;j+=stride)for(let k=x0;k<x1;k+=stride){
   const i=(j*w+k)*4,r=d[i],g=d[i+1],b=d[i+2],l=(77*r+150*g+29*b)>>8;
   if(Math.abs(l-quantile)>5||Math.max(r,g,b)-Math.min(r,g,b)>Math.min(65,l*.32))continue;
   nr+=r;ng+=g;nb+=b;n++;
  }
  if(n){paper[t]=nr/n;paper[t+1]=ng/n;paper[t+2]=nb/n}
 }
 // Interpolate across small colored stamps and dark markings instead of treating them as paper.
 const white=paper.slice();
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
  const t=(y*cols+x)*3;
  let n=0,r=0,g=0,b=0;
  for(let j=Math.max(0,y-1);j<=Math.min(rows-1,y+1);j++)for(let k=Math.max(0,x-1);k<=Math.min(cols-1,x+1);k++){
   const a=(j*cols+k)*3;if(!paper[a])continue;
   const weight=a===t?6:1;
   r+=weight*paper[a];g+=weight*paper[a+1];b+=weight*paper[a+2];n+=weight;
  }
  white[t]=n?r/n:255;white[t+1]=n?g/n:255;white[t+2]=n?b/n:255;
 }
 const radius=Math.min(3,Math.max(1,Math.round(Math.min(w,h)/850)));
 const mono=new Uint8Array(w*h);
 for(let y=0,k=0;y<h;y++){
  for(let x=0,i=y*w*4;x<w;x++,k++,i+=4)mono[k]=(77*d[i]+150*d[i+1]+29*d[i+2])>>8;
 }
 const row=new Float32Array(3*cols);
 for(let y=0,k=0;y<h;y++){
  const v=clamp((y+.5)/size-.5,rows-1),top=Math.floor(v),bot=Math.min(top+1,rows-1),fy=v-top;
  for(let i=0;i<row.length;i++)row[i]=white[top*row.length+i]*(1-fy)+white[bot*row.length+i]*fy;
  for(let x=0;x<w;x++,k++){
   const i=k*4,u=clamp((x+.5)/size-.5,cols-1),left=Math.floor(u),right=Math.min(left+1,cols-1),fx=u-left;
   const l=mono[k],near=(mono[x?k-1:k]+mono[x<w-1?k+1:k]+mono[y?k-w:k]+mono[y<h-1?k+w:k])*.25;
   const far=(mono[x>=radius?k-radius:k]+mono[x+radius<w?k+radius:k]+mono[y>=radius?k-w*radius:k]+mono[y+radius<h?k+w*radius:k])*.25;
   const detail=Math.max(-32,Math.min(10,(l-near)*.75+(l-far)*.68));
   const r=d[i]*255/Math.max(92,row[left*3]*(1-fx)+row[right*3]*fx);
   const g=d[i+1]*255/Math.max(92,row[left*3+1]*(1-fx)+row[right*3+1]*fx);
   const b=d[i+2]*255/Math.max(92,row[left*3+2]*(1-fx)+row[right*3+2]*fx);
   const lum=.299*r+.587*g+.114*b;
   const chroma=Math.max(r,g,b)-Math.min(r,g,b);
   const darkness=Math.max(0,255-lum);
   // Separate paper and ink after local white balance. Keep a soft ramp for fine strokes.
   const neutral=clamp((46-chroma)/24,1);
   const edge=Math.max(0,near-l,far-l);
   const floor=clamp(21-edge*2,16);
   const coverage=clamp((darkness-detail-floor)/(98-floor),1);
   const ink=255*(1-coverage);
   if(neutral===1){d[i]=d[i+1]=d[i+2]=ink;continue}
   const color=255-darkness*1.16+detail+clamp((lum-232)/17,1)*6;
   const base=ink*neutral+color*(1-neutral),factor=1.1*(1-neutral);
   d[i]=base+(r-lum)*factor;d[i+1]=base+(g-lum)*factor;d[i+2]=base+(b-lum)*factor;
  }
 }
}
function enhance(d,w,h,mode,strength){
 if(mode==='color')return;
 if(mode==='hd')return documentColor(d,w,h);
 const n=w*h;
 if(mode==='invert'||mode==='bright'||mode==='gray'){
  for(let i=0;i<d.length;i+=4){
   if(mode==='gray')d[i]=d[i+1]=d[i+2]=.299*d[i]+.587*d[i+1]+.114*d[i+2];
   else for(let j=i;j<i+3;j++)d[j]=mode==='invert'?255-d[j]:d[j]+strength*.85*(255-d[j])*Math.sqrt(d[j]/255);
  }
  return;
 }
 const mono=new Uint8Array(n),block=Math.max(8,Math.round(Math.min(w,h)/23)),cols=Math.ceil(w/block),rows=Math.ceil(h/block);
 const paper=new Uint8Array(cols*rows);
 for(let y=0,k=0;y<h;y++)for(let x=0;x<w;x++,k++){
  const i=k*4,l=(77*d[i]+150*d[i+1]+29*d[i+2])>>8,b=((y/block)|0)*cols+((x/block)|0);
  mono[k]=l;if(l>paper[b])paper[b]=l;
 }
 // A broad ink stroke can fill an entire tile. Estimate paper from adjacent rows and columns too.
 if(mode==='erase'){
  const local=paper.slice();
  for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
   const k=y*cols+x;
   const across=Math.min(local[y*cols+Math.max(0,x-2)],local[y*cols+Math.min(cols-1,x+2)]);
   const down=Math.min(local[Math.max(0,y-2)*cols+x],local[Math.min(rows-1,y+2)*cols+x]);
   paper[k]=Math.max(local[k],across,down);
  }
 }
 // Interpolate the local paper brightness to avoid seams across uneven illumination.
 for(let y=0,k=0;y<h;y++){
  const v=clamp(y/block-.5,rows-1),top=(v|0)*cols,bot=Math.min(top+cols,(rows-1)*cols),fy=v-(v|0);
  for(let x=0;x<w;x++,k++){
   const i=k*4,l=mono[k],u=clamp(x/block-.5,cols-1),left=u|0,right=Math.min(left+1,cols-1),fx=u-left;
   const bg=(paper[top+left]*(1-fx)+paper[top+right]*fx)*(1-fy)+(paper[bot+left]*(1-fx)+paper[bot+right]*fx)*fy;
   const near=(mono[x?k-1:k]+mono[x<w-1?k+1:k]+mono[y?k-w:k]+mono[y<h-1?k+w:k])*.25;
   const detail=l-near;
   if(mode==='ink'||mode==='save'){
    const dark=l<Math.max(58,bg*(mode==='save' ? .78 : .87));
    const value=!dark?255:mode==='ink'?0:detail < -8?42:112;
    d[i]=d[i+1]=d[i+2]=value;
   }else if(mode==='erase'){
    const r=d[i],g=d[i+1],b=d[i+2],chroma=Math.max(b-Math.max(r,g),r-Math.max(b,g));
    const weight=clamp((chroma-14)/32,1),blank=Math.max(165,bg);
    for(let j=i;j<i+3;j++)d[j]+=weight*(blank-d[j]);
   }else if(mode==='sharp'){
    const delta=detail*strength*2.7;
    for(let j=i;j<i+3;j++)d[j]+=delta;
   }else{
    const scale=1+(252/Math.max(92,bg)-1)*strength;
    for(let j=i;j<i+3;j++)d[j]*=scale;
   }
  }
 }
}
`

const processImage = `
const img=new Image(),source=document.createElement('canvas'),out=document.createElement('canvas');
const clamp=(n,m)=>Math.max(0,Math.min(n,m));
${kernel}
img.src='data:image/jpeg;base64,'+base64;
await img.decode();orient();
const shared=filters.length>1?geometry(limit):null;
return filters.map((mode,index)=>{
 edits.mode=mode;
 const manual=mode==='erase' && edits.strokes?.length;
 let pixels;
 if(manual){
  paint(source.getContext('2d'),edits.strokes,source.width,source.height);
  pixels=rectify(limit);
 }else if(!shared){
  pixels=rectify(limit);
 }else if(mode==='color'){
  pixels=shared;
 }else{
  pixels=index===filters.length-1 ? shared : new ImageData(new Uint8ClampedArray(shared.data),shared.width,shared.height);
  enhance(pixels.data,pixels.width,pixels.height,mode,edits.strength??.65);
 }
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
  const key = display ? JSON.stringify(edits) : ''
  const transformed = edits.turns !== 0 || edits.points.some(([x, y], i) =>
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
let preview=false, drag=-1, ready=false, line=null, pointer=null, grab=null;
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
function size(){
 const margin=erasing?38:0;
 const k=Math.max(.01,Math.min((main.clientWidth-margin)/display.width,(main.clientHeight-margin)/display.height));
 surface.style.width=display.width*k+'px';surface.style.height=display.height*k+'px';drawHandles();
}
function drawHandles(){
 handles.style.display=preview||erasing?'none':'block';if(preview||erasing){loupe.hidden=true;return}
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
function point(e){const r=surface.getBoundingClientRect();return [clamp((e.clientX-r.left)/r.width,1),clamp((e.clientY-r.top)/r.height,1)]}
main.onpointerdown=e=>{
 if(!e.isPrimary||pointer!==null)return;
 if(erasing&&ready){if(e.target!==display||!e.isPrimary)return;main.setPointerCapture(e.pointerId);line=[point(e)];edits.strokes.push(line);paint(display.getContext('2d'),[line],display.width,display.height);return}
 if(preview||!ready)return;const r=surface.getBoundingClientRect();let best=44;
 edits.points.forEach(([x,y],i)=>{const d=Math.hypot(e.clientX-r.left-x*r.width,e.clientY-r.top-y*r.height);if(d<best){best=d;drag=i}});
 if(drag>=0){
  const [x,y]=edits.points[drag];
  grab={x:e.clientX-r.left-x*r.width,y:e.clientY-r.top-y*r.height};
  pointer=e.pointerId;main.setPointerCapture(pointer);drawHandles();
 }
};
main.onpointermove=e=>{
 if(erasing&&line&&e.isPrimary){const prev=line[line.length-1],next=point(e);line.push(next);paint(display.getContext('2d'),[[prev,next]],display.width,display.height);return}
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
 pointer=null;grab=null;line=null;drag=-1;loupe.hidden=true;drawHandles();
}
main.onpointerup=main.onpointercancel=main.onlostpointercapture=endDrag;
window.addEventListener('blur',()=>endDrag());
document.addEventListener('visibilitychange',()=>{if(document.hidden)endDrag()});
`

export function editorHTML(base64: string, previous?: Edits, erasing = false) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>
*{box-sizing:border-box;-webkit-user-select:none;-webkit-touch-callout:none}body{margin:0;height:100dvh;font:15px -apple-system,sans-serif;display:flex;flex-direction:column;gap:10px;padding:12px 12px max(14px,env(safe-area-inset-bottom))}footer{display:flex;gap:8px}button{color:inherit;font:inherit;padding:10px 6px;border:0;border-radius:12px;flex:1;white-space:nowrap}button:active{opacity:.7}main{position:relative;min-height:100px;flex:1;display:grid;place-items:center;touch-action:none}#surface{position:absolute;touch-action:none}canvas{width:100%;height:100%;display:block}#handles{position:absolute;inset:0;width:100%;height:100%;overflow:visible}#stage{position:fixed;inset:0;display:grid;place-items:center;z-index:5}[hidden]{display:none!important}@media(max-height:450px){body{gap:4px;padding:4px 12px}button{padding:5px}}
html,body{overflow:hidden;overscroll-behavior:none}
body.crop{position:fixed;inset:0;touch-action:none}
body.crop,body.erase{color-scheme:light dark;background:#f2f2f7;color:#1c1c1e;padding:12px 16px max(16px,env(safe-area-inset-bottom))}
main,#stage{background:white;border-radius:18px}
main,footer button{box-shadow:inset 0 0 0 .5px #3c3c4319,0 3px 9px #0000000b}
#surface{box-shadow:0 2px 6px #0002}
#loupe{position:fixed;pointer-events:none;z-index:4;border-radius:50%;box-shadow:0 0 0 2px #fff,0 0 0 3px #0002,0 5px 16px #0003}
@media(prefers-color-scheme:dark){#loupe{box-shadow:0 0 0 2px #888,0 5px 18px #0009}}
button{background:white;font-size:16px;font-weight:500;min-height:46px;border-radius:15px}
#toggle{display:flex;align-items:center;justify-content:center;gap:7px;color:#006f63;font-weight:600}
#toggle>*{pointer-events:none}
#toggle svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
#apply{background:#007567;color:white}
@media(prefers-color-scheme:dark){body.crop,body.erase{background:#000;color:#fff}main,#stage,button{background:#1c1c1e}main,footer button{box-shadow:inset 0 0 0 .5px #ffffff1c}#toggle{color:#67e2c6}#apply{background:#006e62}}
body.crop{padding:0 0 max(12px,env(safe-area-inset-bottom))}
.crop main,.crop #stage{background:inherit;border-radius:0;box-shadow:none}
.crop #surface{box-shadow:none}
.crop footer{padding:0 16px}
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
if(!erasing)edits.crop='manual';
function toggleLabel(title,path){
 $('#toggle span').textContent=title;$('#toggleIcon').setAttribute('d',path);
}
if(erasing){edits.strokes=edits.strokes||[];toggleLabel('撤销','M9 5L3 11L9 17M3 11H15A5 5 0 0 1 15 21H12')}
${cropControls}
${kernel}
function render(){
 if(!ready)return;
 if(erasing){
  const k=Math.min(1,1000/Math.max(source.width,source.height));display.width=Math.round(source.width*k);display.height=Math.round(source.height*k);
  const c=display.getContext('2d'),w=display.width,h=display.height;c.drawImage(source,0,0,w,h);
  const img=c.getImageData(0,0,w,h);enhance(img.data,w,h,'erase',.65);c.putImageData(img,0,0);paint(c,edits.strokes,w,h);size();return;
 }
 if(preview&&edits.mode==='erase'&&edits.strokes?.length)paint(source.getContext('2d'),edits.strokes,source.width,source.height);
 const out=preview?rectify(1000):source;
 if(preview&&edits.strokes?.length)orient();
 display.width=out.width;display.height=out.height;const c=display.getContext('2d');
 if(preview)c.putImageData(out,0,0);else c.drawImage(source,0,0);
 if(preview)toggleLabel('调整四角','M3 8V3H8M16 3H21V8M21 16V21H16M8 21H3V16M8 8H16V16H8Z');
 else toggleLabel('预览','M1.5 12Q12 -4 22.5 12Q12 28 1.5 12ZM15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12');

 size();
}
$('#toggle').onclick=()=>{if(erasing)edits.strokes.pop();else{endDrag();preview=!preview}render()};
window.getCropEdits=()=>ready&&valid(edits.points)?edits:null;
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
img.onload=()=>{orient();ready=true;render();stage.hidden=true};img.onerror=()=>stage.textContent='图片读取失败，请关闭后重试';
new ResizeObserver(()=>{if(ready)size()}).observe(main);
img.src='data:image/jpeg;base64,${base64}';
</script></body></html>`
}
