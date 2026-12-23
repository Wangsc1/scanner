// Folded convolution weights and biases, signed little-endian 16-bit. No run-time download.
const sheetWeights = [
  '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',
].join('')

// The same detector runs on viewfinder frames and full stills from the system camera.
export const detector = `
// Match the automatic projection limits of straightFrame in the standalone editor kernel.
function usableQuad(points,w,h){
 if(!Array.isArray(points)||points.length!==4||!(w>=2&&h>=2))return false;
 if(points.some(p=>!Array.isArray(p)||p.length!==2||p.some(x=>!Number.isFinite(x)||x<0||x>1)))return false;
 if(points.every(([x,y],i)=>Math.abs(x-(i===1||i===2?1:0))<1e-7&&Math.abs(y-(i>=2?1:0))<1e-7))return false;
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=points.map(([x,y])=>[x*(w-1),y*(h-1)]);
 const ax=x1-x2,bx=x3-x2,cx=x0-x1+x2-x3,ay=y1-y2,by=y3-y2,cy=y0-y1+y2-y3;
 const det=ax*by-bx*ay;
 if(!Number.isFinite(det)||Math.abs(det)<1e-6)return false;
 const g=(cx*by-bx*cy)/det,t=(ax*cy-cx*ay)/det;
 const minZ=1+Math.min(g,0)+Math.min(t,0),maxZ=1+Math.max(g,0)+Math.max(t,0);
 return minZ>0&&maxZ/minZ<=2.6;
}
// A printed frame has a dark band with similar paper on both sides. A real
// sheet edge normally keeps its contrast farther out into the background.
function printedFrame(gray,w,h,p){
 let printed=0;
 const depth=Math.max(12,Math.round(Math.min(w,h)*.085));
 for(let i=0;i<4;i++){
  const [x0,y0]=p[i],[x1,y1]=p[(i+1)%4],len=Math.hypot(x1-x0,y1-y0);
  const nx=(y0-y1)/len,ny=(x1-x0)/len;
  let lines=0;
  for(let n=1;n<=16;n++){
   const x=x0+(x1-x0)*n/17,y=y0+(y1-y0)*n/17;
   function read(d){const u=Math.round(x+nx*d),v=Math.round(y+ny*d);return u<0||u>=w||v<0||v>=h?-1:gray[v*w+u]}
   const inside=Math.max(read(3),read(6));
   if(inside<85)continue;
   let low=255;
   for(let d=1;d<=4;d++){const v=read(-d);if(v>=0)low=Math.min(low,v)}
   if(inside-low<18)continue;
   let same=0,valid=0;
   for(let d=5;d<=depth;d+=2){
    const v=read(-d);if(v<0)break;
    valid++;if(Math.abs(v-inside)<=Math.max(14,inside*.105)&&v-low>16)same++;
   }
   if(valid>=3&&same>=Math.max(3,valid*.36))lines++;
  }
  if(lines>=9&&++printed>=2)return true;
 }
 return false;
}
// Check the discarded strip for repeated strokes: dark print on light paper,
// or light lettering on a dark header/footer. A plain desk is not a veto.
function outsideInk(gray,w,h,p){
 const depth=Math.ceil(Math.min(w,h)*.24);
 for(let side=0;side<4;side++){
  const [x,y]=p[side],[a,b]=p[(side+1)%4],len=Math.hypot(a-x,b-y);
  const dx=(a-x)/len,dy=(b-y)/len,sx=Math.round(dx*3),sy=Math.round(dy*3),s=sx+w*sy;
  // If both ends reach the frame, a flush heading or page number may
  // be the only indication that this apparent strip of desk is print.
  const clipped=(u,v)=>u<2||u>=w-2||v<2||v>=h-2;
  const flush=clipped(x,y)&&clipped(a,b);
  let rows=0,letterRows=0;
  for(let d=2;d<=depth;d+=d<10?1:2){
   const ox=x+d*dy,oy=y-d*dx;
   let hits=0,seen=0,strokes=0,dark=-Infinity,white=0,last=-3;
   for(let j=3;j<len-3;j++){
    const u=Math.round(ox+j*dx),v=Math.round(oy+j*dy);
    if(u<Math.abs(sx)||v<Math.abs(sy)||u>=w-Math.abs(sx)||v>=h-Math.abs(sy))continue;
    seen++;
    const k=v*w+u;
    const l=gray[k-s],m=gray[k],r=gray[k+s];
    // A thick white stem need not have dark neighbors exactly 3 px away.
    if(m<145){
     if(white&&j-dark<=Math.max(8,depth*.24))strokes++;
     dark=j;white=0;
    }else if(m>210)white++;
    if(j-last<3||Math.abs(l-r)>38)continue;
    if((m>175&&m-Math.max(l,r)>60)||(Math.min(l,r)>165&&Math.min(l,r)-m>60)){
     last=j;if(++hits>=5)break;
    }
   }
   if(!seen)break;
   if(hits>=5&&++rows>=2)return true;
   if(strokes>=(flush?2:4)&&++letterRows>=3)return true;
  }
 }
 return false;
}
// For stills, collect all plausible hulls of a scalar field instead of taking
// the largest. Preview keeps its three cuts and cheap edge check.
function paperCorners(input,w,h,allowPartial=false,proposals=null,extra){
 const count=w*h,gray=proposals?input:new Uint8Array(count),hist=new Uint32Array(256);
 let total=0;
 if(proposals){
  for(let k=0;k<count;k++){hist[gray[k]]++;total+=gray[k]}
 }else for(let k=0,i=0;k<count;k++,i+=4){
  const value=(input[i]*77+input[i+1]*150+input[i+2]*29)>>8;
  gray[k]=value;hist[value]++;total+=value;
 }
 let threshold=0,peak=0,n=0,sum=0;
 for(let i=0;i<255;i++){
  n+=hist[i];sum+=i*hist[i];if(n<count*.03||n>count*.97)continue;
  const delta=(total-sum)/(count-n)-sum/n,score=n*(count-n)*delta*delta;
  if(score>peak){peak=score;threshold=i}
 }
 if(Math.sqrt(peak)/count<(proposals?4:10))return null;
 const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 function polygon(boundary){
  boundary.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  function chain(list){const result=[];for(const p of list){
   while(result.length>1&&cross(result[result.length-2],result[result.length-1],p)<=0)result.pop();result.push(p)
  }result.pop();return result}
  const hull=chain(boundary).concat(chain(boundary.reverse()));
  while(hull.length>4){
   let least=Infinity,pick=0;
   for(let i=0;i<hull.length;i++){
    const area=cross(hull[(i+hull.length-1)%hull.length],hull[i],hull[(i+1)%hull.length]);
    if(area<least){least=area;pick=i}
   }
   hull.splice(pick,1);
  }
  if(hull.length!==4)return null;
  const rank=p=>p[0]/w+p[1]/h;
  let first=0;for(let i=1;i<4;i++)if(rank(hull[i])<rank(hull[first]))first=i;
  return hull.slice(first).concat(hull.slice(0,first));
 }
 function scoreEdges(p){
  const area=(cross(p[0],p[1],p[2])+cross(p[0],p[2],p[3]))/2;
  if(area<count*.125||area>count*.945)return 0;
  let quality=0,weak=0;
  for(let i=0;i<4;i++){
   const a=p[i],b=p[(i+1)%4],c=p[(i+2)%4],dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
   if(len<Math.min(w,h)*.22||cross(a,b,c)<.55*len*Math.hypot(c[0]-b[0],c[1]-b[1]))return 0;
   if(proposals)continue;
   const nx=-dy/len,ny=dx/len;let strong=0,seen=0;
   for(let j=1;j<=16;j++){
    const x=a[0]+dx*j/17,y=a[1]+dy*j/17;
    function sample(d){const X=Math.round(x+d*nx),Y=Math.round(y+d*ny);return X<0||Y<0||X>=w||Y>=h?null:gray[Y*w+X]}
    const outside=sample(-3)??sample(-1),inside=sample(3);
    if(outside==null||inside==null)continue;seen++;
    if(inside-outside>14)strong++;
   }
   const clipped=a[0]<2||a[1]<2||a[0]>=w-2||a[1]>=h-2||b[0]<2||b[1]<2||b[0]>=w-2||b[1]>=h-2;
   if(clipped&&!allowPartial)return 0;
   if(seen<9||strong<seen*.55){
    if(!allowPartial||!clipped||++weak>1)return 0;
    continue;
   }
   quality+=strong/seen;
  }
  if(proposals)return area;
  return printedFrame(gray,w,h,p)?0:area*(quality/4);
 }
 let best=0,result=null;
 const queue=new Int32Array(count),visited=new Uint8Array(count);
 const cuts=extra?[threshold,extra]:[threshold,Math.min(246,threshold+22),Math.max(30,threshold-22)];
 if(proposals){
  // When the global split isolates ink instead of paper, also probe just
  // below the bright mode (often close to a pale desk).
  let bright=255,n=hist[255];while(n<count*.12)n+=hist[--bright];
  cuts.push(bright-10);
 }
 for(const cut of new Set(cuts)){
  visited.fill(0);
  for(let start=0;start<count;start++){
   if(visited[start]||gray[start]<=cut)continue;
   let head=0,tail=1;queue[0]=start;visited[start]=1;
   while(head<tail){
    const i=queue[head++],x=i%w;
    if(x&&gray[i-1]>cut&&!visited[i-1]){visited[i-1]=1;queue[tail++]=i-1}
    if(x+1<w&&gray[i+1]>cut&&!visited[i+1]){visited[i+1]=1;queue[tail++]=i+1}
    if(i>=w&&gray[i-w]>cut&&!visited[i-w]){visited[i-w]=1;queue[tail++]=i-w}
    if(i<count-w&&gray[i+w]>cut&&!visited[i+w]){visited[i+w]=1;queue[tail++]=i+w}
   }
   if(tail<count*.085)continue;
   const left=new Int32Array(h).fill(w),right=new Int32Array(h).fill(-1),boundary=[];
   for(let j=0;j<tail;j++){const i=queue[j],y=(i/w)|0,x=i%w;if(x<left[y])left[y]=x;if(x>right[y])right[y]=x}
   for(let y=0;y<h;y++)if(right[y]>=0){boundary.push([left[y],y]);if(left[y]!==right[y])boundary.push([right[y],y])}
   const p=polygon(boundary);if(!p)continue;
   const quality=scoreEdges(p);
   if(quality>best){
    result=p.map(([x,y])=>[x/(w-1),y/(h-1)]);
    if(proposals)proposals.push(result);else best=quality;
   }
  }
 }
 return result;
}
function locate(input,canvas,allowPartial=false){
 const w=input.videoWidth||input.naturalWidth||input.width,h=input.videoHeight||input.naturalHeight||input.height;
 if(!w||!h)return null;
 const scale=Math.min(1,320/Math.max(w,h)),W=Math.round(w*scale),H=Math.round(h*scale);
 if(Math.min(W,H)<50)return null;
 if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H}
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(input,0,0,W,H);
 const pixels=ctx.getImageData(0,0,W,H).data,points=paperCorners(pixels,W,H,allowPartial);
 if(!points||!safeOutline(pixels,W,H,points))return null;
 // A small preview can erase the white strokes on a dark title band. A fallback
 // proposal still needs to pass the same checks as a full still-image candidate.
 const check=Math.min(1,640/Math.max(w,h));
 if(check===scale)return points;
 const cols=canvas.width=Math.round(w*check),rows=canvas.height=Math.round(h*check);
 ctx.imageSmoothingQuality='high';ctx.drawImage(input,0,0,cols,rows);
 return safeOutline(ctx.getImageData(0,0,cols,rows).data,cols,rows,points)?points:null;
}
// A close-up can have one or two paper edges outside the frame. Fit the visible
// outer edges independently; do not substitute a printed table for a missing edge.
function documentEdges(input,w,h){
 const luma=new Uint8Array(w*h);
 for(let k=0,i=0;k<luma.length;k++,i+=4)luma[k]=(77*input[i]+150*input[i+1]+29*input[i+2])>>8;
 function edge(side){
  const horizontal=side%2===0,span=horizontal?w:h,depth=horizontal?h:w;
  const at=(u,d)=>luma[side===0?d*w+u:side===1?u*w+w-1-d:side===2?(h-1-d)*w+u:u*w+d];
  const hits=[];
  for(let n=0;n<64;n++){
   const u=Math.round((.07+.86*n/63)*(span-1));
   let outer=0;
   for(let v=0;v<=Math.floor(depth*.34);v++){
    outer+=at(u,v);
    if(v<2)continue;
    const base=outer/(v+1),outside=(at(u,v-2)+at(u,v-1)+at(u,v))/3;
    const inside=(at(u,v+2)+at(u,v+3)+at(u,v+4))/3;
    if(inside<85||inside-outside<20||inside-base<16)continue;
    let support=0;
    for(let d=5;d<=17;d+=2)if(at(u,v+d)>outside+14)support++;
    if(support<5)continue;
    hits.push([u,v+1.5]);break;
   }
  }
  if(hits.length<25)return null;
  let best=[];
  for(let i=0;i<hits.length;i+=2)for(let j=i+1;j<hits.length;j+=2){
   const [x,y]=hits[i],[a,b]=hits[j];if(a-x<span*.23)continue;
   const slope=(b-y)/(a-x);if(Math.abs(slope)>.54)continue;
   const inliers=hits.filter(p=>Math.abs(p[1]-y-slope*(p[0]-x))<2.6);
   if(inliers.length>best.length)best=inliers;
  }
  if(best.length<25||best[best.length-1][0]-best[0][0]<span*.43)return null;
  let sx=0,sy=0,sxx=0,sxy=0;
  for(const [x,y] of best){sx+=x;sy+=y;sxx+=x*x;sxy+=x*y}
  const a=(best.length*sxy-sx*sy)/(best.length*sxx-sx*sx),b=(sy-a*sx)/best.length;
  const start=b/(depth-1),end=(b+a*(span-1))/(depth-1);
  if(Math.min(start,end)<-.08||Math.max(start,end)>.42)return null;
  return {a:end-start,b:start,n:best.length};
 }
 const sides=[0,1,2,3].map(edge),found=sides.filter(Boolean);
 if(found.length<2||found.reduce((total,x)=>total+x.n,0)<68)return null;
 if(found.length<4&&found.some(x=>Math.max(x.b,x.a+x.b)>.22))return null;
 const [top,right,bottom,left]=sides.map((line,i)=>{
  const a=line?.a??0,b=line?.b??0;
  return i===1||i===2?[-a,1-b]:[a,b];
 });
 function intersection([m,c],[a,b]){
  const x=(a*c+b)/(1-a*m),y=m*x+c;
  return [Math.max(0,Math.min(1,x)),Math.max(0,Math.min(1,y))];
 }
 const p=[intersection(top,left),intersection(top,right),intersection(bottom,right),intersection(bottom,left)];
 if(!p.every(([x,y],i)=>{const [a,b]=p[(i+1)%4],[u,v]=p[(i+2)%4];return (a-x)*(v-b)-(b-y)*(u-a)>.20}))return null;
 return printedFrame(luma,w,h,p.map(([x,y])=>[x*(w-1),y*(h-1)]))?null:p;
}
// A small dilated convolutional net trained offline on synthetic document scenes.
// Output logits are a foreground prior, not the coordinates used to sample the scan.
function sheetMask(canvas){
 const size=80,tile=document.createElement('canvas');tile.width=tile.height=size;
 const ctx=tile.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(canvas,0,0,size,size);
 const rgb=ctx.getImageData(0,0,size,size).data;
 const bytes=atob('${sheetWeights}');
 const weights=new Float32Array(bytes.length/2);
 for(let k=0;k<weights.length;k++)weights[k]=((bytes.charCodeAt(2*k)|bytes.charCodeAt(2*k+1)<<8)<<16>>16)/17186.45312;
 const count=size*size;
 let input=new Float32Array(count*8),output=new Float32Array(count*8),offset=0,channels=3;
 for(let k=0;k<count;k++)for(let j=0;j<3;j++)input[k*3+j]=rgb[k*4+j]/127.5-1;
 for(const dilation of [1,2,4,8,4,2,1]){
  const stride=channels*9,bias=offset+stride*8;
  for(let y=0,k=0;y<size;y++)for(let x=0;x<size;x++,k+=8){
   let a=weights[bias],b=weights[bias+1],c=weights[bias+2],d=weights[bias+3];
   let e=weights[bias+4],f=weights[bias+5],g=weights[bias+6],h=weights[bias+7];
   for(let j=-1;j<=1;j++){
    const v=y+j*dilation;if(v<0||v>=size)continue;
    for(let i=-1;i<=1;i++){
     const u=x+i*dilation;if(u<0||u>=size)continue;
     const source=(v*size+u)*channels,base=offset+(j*3+i+4)*channels;
     for(let q=0;q<channels;q++){
      const val=input[source+q],w=base+q;
      a+=val*weights[w];b+=val*weights[w+stride];c+=val*weights[w+2*stride];d+=val*weights[w+3*stride];
      e+=val*weights[w+4*stride];f+=val*weights[w+5*stride];g+=val*weights[w+6*stride];h+=val*weights[w+7*stride];
     }
    }
   }
   output[k]=Math.max(0,a);output[k+1]=Math.max(0,b);output[k+2]=Math.max(0,c);output[k+3]=Math.max(0,d);
   output[k+4]=Math.max(0,e);output[k+5]=Math.max(0,f);output[k+6]=Math.max(0,g);output[k+7]=Math.max(0,h);
  }
  const swap=input;input=output;output=swap;offset=bias+8;channels=8;
 }
 const mask=new Uint8ClampedArray(count*4);
 for(let k=0;k<count;k++){
  let value=weights[offset+8];for(let q=0;q<8;q++)value+=input[8*k+q]*weights[offset+q];
  mask[k*4]=mask[k*4+1]=mask[k*4+2]=255/(1+Math.exp(-value));mask[k*4+3]=255;
 }
 return mask;
}
function clippedSheet(pixels,w,h,mask){
 let foreground=0;
 for(let k=0;k<mask.length;k+=4)if(mask[k]>=128)foreground++;
 if(foreground<80*80*.60)return null;
 // A close-up can show only a sliver of scenery on one edge. Require the
 // difference to continue to the outermost pixel, not just across a printed line.
 function strip(side){
  const span=side%2?h:w,depth=side%2?w:h;
  const at=(u,v)=>4*(side===0?v*w+u:side===1?u*w+w-1-v:side===2?(h-1-v)*w+u:u*w+v);
  const distances=[];
  for(let n=0;n<64;n++){
   const u=Math.round((.03+.94*n/63)*(span-1));
   const a=at(u,0),b=at(u,Math.floor(depth*.062)),c=at(u,Math.floor(depth*.075));
   function delta(j,k){return (Math.abs(pixels[j]-pixels[k])+Math.abs(pixels[j+1]-pixels[k+1])+Math.abs(pixels[j+2]-pixels[k+2]))/3}
   if(delta(b,c)>12||delta(a,b)<10)continue;
   const cutoff=delta(a,b)*.5;
   for(let v=1;v<depth*.055;v++){
    const p=at(u,v);
    if(delta(p,b)>cutoff)continue;
    if(delta(p,at(u,v-1))>=4&&delta(at(u,v+2),b)<cutoff)distances.push(v/depth);
    break;
   }
  }
  if(distances.length<32)return 0;
  distances.sort((a,b)=>a-b);
  return distances[distances.length>>1];
 }
 const [top,right,bottom,left]=[0,1,2,3].map(strip);
 if(!top&&!right&&!bottom&&!left)return null;
 return [[left,top],[1-right,top],[1-right,1-bottom],[left,1-bottom]];
}
// Check both sides: a flush title can be mistaken for desk either here
// or by the editor's seam search. A colorful desk usually extends farther
// than a printed stripe and keeps its hue through a shadow.
function printedBand(pixels,w,h,p){
 const clipped=([x,y])=>x<1||x>w-2||y<1||y>h-2;
 const clamp=(v,n)=>Math.max(0,Math.min(n-1,Math.round(v)));
 function chroma(k,j){
  let r=pixels[k],g=pixels[k+1],b=pixels[k+2];
  if(j!=null){r-=pixels[j];g-=pixels[j+1];b-=pixels[j+2]}
  return Math.max(r,g,b)-Math.min(r,g,b);
 }
 for(let i=0;i<4;i++){
  const [a,b,c,d]=[0,1,2,3].map(j=>p[(i+j)%4]);
  const full=clipped(a)&&clipped(b);
  let hits=0;
  for(let n=1;n<=16;n++){
   const t=n/17,x=a[0]+t*(b[0]-a[0]),y=a[1]+t*(b[1]-a[1]);
   const dx=d[0]+t*(c[0]-d[0])-x,dy=d[1]+t*(c[1]-d[1])-y;
   const at=f=>4*(clamp(y+f*dy,h)*w+clamp(x+f*dx,w));
   const outer=at(-.008),inner=at(.01);
   if((chroma(inner)>56&&chroma(inner,at(.075))>48)||
      (chroma(outer)>56&&(full||chroma(outer,at(-.18))>48)))hits++;
  }
  if(hits>=9)return true;
 }
 return false;
}
// Proposals can come from binary masks. Always check against the actual image.
function safeOutline(pixels,w,h,points,gray){
 if(!usableQuad(points,w,h))return false;
 const p=points.map(([x,y])=>[x*(w-1),y*(h-1)]);
 if(!gray){
  gray=new Uint8Array(w*h);
  for(let k=0,i=0;k<gray.length;k++,i+=4)gray[k]=(77*pixels[i]+150*pixels[i+1]+29*pixels[i+2])>>8;
 }
 return !printedFrame(gray,w,h,p)&&!printedBand(pixels,w,h,p)&&!outsideInk(gray,w,h,p);
}
function edgeRGB(data,a,b){
 return (Math.abs(data[a]-data[b])+Math.abs(data[a+1]-data[b+1])+Math.abs(data[a+2]-data[b+2]))/3;
}
// Prefer continuous, sustained edges, with support near both ends. The mask
// is a soft prior: it can miss a white-on-white page or a colored letterhead.
function sheetOutline(canvas,pixels,w,h){
 const prior=sheetMask(canvas),bands=new Uint8ClampedArray(w*h),luma=new Uint8Array(w*h),peak=new Uint8Array(w*h);
 const at=k=>prior[4*(Math.floor((k/w|0)*80/h)*80+Math.floor(k%w*80/w))];
 for(let k=0,i=0;k<luma.length;k++,i+=4){
  const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
  peak[k]=Math.max(r,g,b);
  luma[k]=(77*r+150*g+29*b)>>8;
  bands[k]=.44*at(k)+.56*(luma[k]-1.6*(peak[k]-Math.min(r,g,b)));
 }
 const candidates=[],depth=Math.max(6,Math.round(Math.min(w,h)*.034));
 paperCorners(luma,w,h,true,candidates);
 paperCorners(bands,w,h,true,candidates,110);
 paperCorners(peak,w,h,true,candidates,120);
 const partial=documentEdges(pixels,w,h);
 if(partial)candidates.push(partial);
 let best=null,quality=0;
 for(const points of candidates){
  if(!usableQuad(points,w,h))continue;
  let sum=0,area=0,weakest=1;
  for(let side=0;side<4;side++){
   const [x0,y0]=points[side],[x1,y1]=points[(side+1)%4];
   area+=x0*y1-y0*x1;
   const dx=(x1-x0)*(w-1),dy=(y1-y0)*(h-1),len=Math.hypot(dx,dy),nx=-dy/len,ny=dx/len;
   let hits=0,score=0,ends=0;
   for(let j=1;j<=32;j++){
    const x=x0*(w-1)+j*dx/33,y=y0*(h-1)+j*dy/33;
    function sample(d){
     const u=Math.round(x+nx*d),v=Math.round(y+ny*d);return u<0||u>=w||v<0||v>=h?-1:v*w+u;
    }
    const a=sample(4),b=sample(-4);if(a<0||b<0)continue;
    const c=sample(depth),d=sample(-depth),inside=c<0?a:c,outside=d<0?b:d;
    const diff=Math.min(edgeRGB(pixels,4*a,4*b),edgeRGB(pixels,4*inside,4*outside));
    const confidence=(at(inside)-at(outside))/255;
    if(diff<9||confidence<-.25||(luma[a]<=luma[b]&&diff<24))continue;
    hits++;score+=.5+.25*Math.min(1,diff/48)+.25*confidence;
    if(j<=8)ends|=1;if(j>24)ends|=2;
   }
   if(points!==partial&&(hits<16||ends!==3)){sum=-Infinity;break}
   sum+=score/32;weakest=Math.min(weakest,score/32);
  }
  const rank=sum+weakest+.35*area;
  if(rank>quality&&safeOutline(pixels,w,h,points,luma)){quality=rank;best=points}
 }
 if(best)return best;
 const clipped=clippedSheet(pixels,w,h,prior);
 return safeOutline(pixels,w,h,clipped,luma)?clipped:null;
}
// Sample a narrow strip in original image coordinates, not a second full
// bitmap. In strip space x runs along the edge and positive y is inward.
function refineSheet(input,w,h,points){
 const scale=Math.min(1,4096/Math.max(w,h)),span=scale*Math.min(w,h);
 const radius=Math.max(4,Math.ceil(span*.013)),step=Math.max(1,Math.round(span*.001)),mid=radius+4*step;
 const strip=document.createElement('canvas'),ctx=strip.getContext('2d',{willReadFrequently:true});
 strip.width=Math.ceil(Math.hypot(w,h)*scale);strip.height=2*mid+1;
 function fit([u,v],side){
  const [a,b]=points[(side+1)%4],x=u*(w-1),y=v*(h-1),dx=a*(w-1)-x,dy=b*(h-1)-y;
  const len=Math.hypot(dx,dy),tx=dx/len,ty=dy/len;
  ctx.resetTransform();ctx.clearRect(0,0,strip.width,strip.height);
  ctx.setTransform(scale*tx,-scale*ty,scale*ty,scale*tx,.5-scale*(tx*(x+.5)+ty*(y+.5)),mid+.5+scale*(ty*(x+.5)-tx*(y+.5)));
  ctx.drawImage(input,0,0);
  const width=Math.ceil(len*scale),stride=4*width,data=ctx.getImageData(0,0,width,strip.height).data;
  const hits=[];
  for(let j=0;j<48;j++){
   const t=(j+1)/49,center=mid*stride+4*Math.min(width-1,Math.round(t*len*scale)),r=step*stride;
   let peak=7,offset=0;
   function strength(d){
    const k=center+d*stride;
    if(!data[k-4*r+3]||!data[k+4*r+3])return 0;
    return Math.min(edgeRGB(data,k-r,k+r),edgeRGB(data,k-4*r,k+2*r),edgeRGB(data,k-2*r,k+4*r));
   }
   for(let d=-radius;d<=radius;d++){
    const value=strength(d)*(1-.3*Math.abs(d)/radius);
    if(value>peak){peak=value;offset=d}
   }
   if(peak<=7)continue;
   // Center the response across a blurred step instead of rounding its peak.
   let sum=0,moment=0;
   for(let d=offset-step;d<=offset+step;d++){const weight=strength(d);sum+=weight;moment+=weight*d}
   hits.push([t,moment/sum]);
  }
  // Fit only if independent sections agree, including both corner regions.
  const tol=Math.max(1.2,span*.0009);
  let best=[];
  for(let i=0;i<hits.length;i+=2)for(let j=i+1;j<hits.length;j+=2){
   const [t,d]=hits[i],[q,e]=hits[j];if(q-t<.42)continue;
   const slope=(e-d)/(q-t),inliers=hits.filter(([u,v])=>Math.abs(v-d-slope*(u-t))<tol);
   if(inliers.length>best.length)best=inliers;
  }
  if(best.length<26||best[2][0]>.24||best[best.length-3][0]<.76)return null;
  let sx=0,sy=0,sxx=0,sxy=0;
  for(const [t,d] of best){sx+=t;sy+=d;sxx+=t*t;sxy+=t*d}
  const slope=(best.length*sxy-sx*sy)/(best.length*sxx-sx*sx),base=(sy-slope*sx)/best.length;
  if(Math.max(base,base+slope)>radius*.55||Math.min(base,base+slope)<-radius)return null;
  const nx=-ty-tx*slope/(scale*len),ny=tx-ty*slope/(scale*len);
  return [nx,ny,nx*x+ny*y+base/scale];
 }
 const lines=points.map(fit);strip.width=1;
 return points.map((point,i)=>{
  const left=lines[(i+3)%4],right=lines[i];
  if(!left||!right||point.some(v=>v===0||v===1))return point;
  const [a,b,c]=left,[d,e,f]=right,det=a*e-b*d;
  const x=(c*e-b*f)/det,y=(a*f-c*d)/det;
  if(x<0||x>w-1||y<0||y>h-1||Math.hypot(x-point[0]*(w-1),y-point[1]*(h-1))*scale>radius*1.6)return point;
  return [x/(w-1),y/(h-1)];
 });
}
function locateDocument(input,align=false){
 const w=input.naturalWidth||input.width,h=input.naturalHeight||input.height;
 const scale=Math.min(1,640/Math.max(w,h)),canvas=document.createElement('canvas');
 const W=canvas.width=Math.round(w*scale),H=canvas.height=Math.round(h*scale);
 if(Math.min(W,H)<100)return null;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.imageSmoothingQuality='high';ctx.drawImage(input,0,0,W,H);
 const pixels=ctx.getImageData(0,0,W,H).data;
 const paper=sheetOutline(canvas,pixels,W,H);
 // Fit the actual perimeter before using line directions: a warped table
 // can point well inside a straight page, beyond the local search radius.
 let physical=paper;
 if(paper){
  const fitted=refineSheet(input,w,h,paper);
  if(!usableQuad(fitted,w,h))return null;
  if(safeOutline(pixels,W,H,fitted))physical=fitted;
  // refineSheet retains the original point for every unsupported corner.
  if(physical.every((p,i)=>p!==paper[i]))return physical;
 }
 if(!align)return physical;
 const aligned=alignContent(pixels,W,H,paper);
 if(aligned===paper||!safeOutline(pixels,W,H,aligned))return physical;
 if(!paper)return aligned;
 const adjusted=refineSheet(input,w,h,aligned).map((p,i)=>physical[i]!==paper[i]?physical[i]:p);
 return safeOutline(pixels,W,H,adjusted)?adjusted:physical;
}
`

const alignment = `
// Use printed lines for direction only. Never use a table's bounds as paper edges.
function alignContent(input,w,h,paper){
 const gray=new Uint8Array(w*h);
 for(let k=0,i=0;k<gray.length;k++,i+=4)gray[k]=(77*input[i]+150*input[i+1]+29*input[i+2])>>8;
 const corners=paper??[[0,0],[1,0],[1,1],[0,1]];
 function direction(vertical){
  const width=vertical?h:w,height=vertical?w:h,step=vertical?1:w;
  const xs=[],ys=[];
  for(let x=3;x<width-3;x+=2){
   for(let y=4;y<height-4;y++){
    const i=vertical?x*w+y:y*w+x,v=gray[i];
    if(v>gray[i-step]||v>=gray[i+step]||Math.min(gray[i-3*step],gray[i+3*step])-v<16)continue;
    const l=gray[i-step]-v,r=gray[i+step]-v;
    xs.push(x-(width-1)/2);ys.push(y+.5*(l-r)/(l+r));
   }
  }
  if(xs.length<width*.35||xs.length>width*height*.045)return null;
  const peaks=[],votes=new Uint16Array(height);
  for(let n=-Math.ceil(width*.16);n<=width*.16;n++){
   const slope=n/width;
   votes.fill(0);
   for(let k=0;k<xs.length;k++){
    const y=Math.round(ys[k]-slope*xs[k]);
    if(y>=0&&y<height)votes[y]++;
   }
   for(let y=3;y<height-3;y++)if(votes[y]>width*.088&&votes[y]>=votes[y-1]&&votes[y]>votes[y+1])peaks.push({slope,y,count:votes[y]});
  }
  peaks.sort((a,b)=>b.count-a.count);
  const lines=[];
  for(const peak of peaks.slice(0,160)){
   let m=peak.slope,c=peak.y;
   if(lines.some(l=>Math.abs(l.c-c)<4))continue;
   let count,sxx,sx;
   for(const tolerance of [1.6,1]){
    let sy=0,sxy=0;count=sxx=sx=0;
    for(let k=0;k<xs.length;k++){
     const x=xs[k],y=ys[k];if(Math.abs(y-c-m*x)>tolerance)continue;
     count++;sx+=x;sy+=y;sxx+=x*x;sxy+=x*y;
    }
    if(count<width*.116||count*sxx-sx*sx<=0)break;
    m=(count*sxy-sx*sy)/(count*sxx-sx*sx);c=(sy-m*sx)/count;
   }
   if(count<width*.116)continue;
   const spread=sxx-sx*sx/count;
   if(spread>count*(width*.074)**2)lines.push({m,c,weight:spread});
   if(lines.length>=48)break;
  }
  // In perspective, the slope changes gradually from one side of the sheet to the other.
  let best=[];
  for(const a of lines)for(const b of lines){
   if(b.c-a.c<height*.22)continue;
   const g=(b.m-a.m)/(b.c-a.c);if(Math.abs(g*height)>.16)continue;
   const group=lines.filter(l=>Math.abs(l.m-a.m-g*(l.c-a.c))<.008);
   if(group.length>best.length)best=group;
  }
  if(best.length<3||best.length<lines.length*.6)return null;
  const weight=best.reduce((s,l)=>s+l.weight,0);
  const mean=key=>best.reduce((s,l)=>s+l[key]*l.weight,0)/weight;
  const c=mean('c'),m=mean('m');
  let top=0,bottom=0;
  for(const l of best){top+=l.weight*(l.c-c)*(l.m-m);bottom+=l.weight*(l.c-c)**2}
  const slope=top/bottom;
  return {a:(m-slope*c)*(width-1)/(height-1),b:slope*(width-1),count:best.length};
 }
 const across=direction(false),down=direction(true);
 const grid=across&&down&&across.count+down.count>=8;
 if(!grid&&!paper)return null;
 function boundary(i){
  const vert=i%2,side=i===1||i===2?1:0,sign=side?-1:1;
  const start=corners[i],end=corners[(i+1)%4];
  if(Math.abs(end[vert]-start[vert])<.2)return null;
  const original=(end[1-vert]-start[1-vert])/(end[vert]-start[vert]);
  const old=[original,start[1-vert]-original*start[vert]];
  const model=vert?down:across;
  const reliable=grid||(paper&&model&&model.count>=6);
  if(!reliable)return old;
  const {a,b}=model;
  const offsets=[start,end].map(p=>{
   const u=p[vert]-.5;return (p[1-vert]-a*u)/(1+b*u);
  });
  const delta=Math.abs(offsets[0]-offsets[1]);
  if(!Number.isFinite(delta)||delta>.052)return old;
  const c=side?Math.min(...offsets):Math.max(...offsets);
  const m=a+b*c,bias=c-m*.5;
  // Reject an inset through distinct ink or a colored mark inside the paper margin.
  const span=(vert?h:w)-1,depth=(vert?w:h)-1;
  let hits=0;
  for(let u=2;u<span-2;u++){
   const t=Math.min(start[vert],end[vert])+u/span*Math.abs(end[vert]-start[vert]);
   if(t*span<3||t*span>span-3)continue;
   const from=(old[0]*t+old[1])*depth,to=(m*t+bias)*depth;
   if((to-from)*sign<.5)continue;
   for(let v=from+sign;sign*(to-v)>=-1;v+=sign){
    const k=vert?Math.round(t*span)*w+Math.round(v):Math.round(v)*w+Math.round(t*span);
    const along=vert?3*w:3,inside=sign*(vert?3:3*w);
    if(Math.min(gray[k-along],gray[k+along])-gray[k]>26||
       (Math.abs(v-from)>=3&&Math.min(gray[k-inside],gray[k+inside])-gray[k]>26)||
       Math.max(input[4*k],input[4*k+1],input[4*k+2])-Math.min(input[4*k],input[4*k+1],input[4*k+2])>72){
     if(++hits>=2)return old;
     break;
    }
   }
  }
  return [m,bias];
 }
 const edges=[0,1,2,3].map(boundary);
 if(edges.some(e=>!e))return paper;
 const [top,right,bottom,left]=edges;
 function cross([m,c],[a,b]){
  const x=(a*c+b)/(1-a*m);return [x,m*x+c];
 }
 const result=[cross(top,left),cross(top,right),cross(bottom,right),cross(bottom,left)];
 if(result.some(([x,y],i)=>!Number.isFinite(x+y)||x<-.001||y<-.001||x>1.001||y>1.001||Math.hypot(x-corners[i][0],y-corners[i][1])>.065))return paper;
 if(result.every(([x,y],i)=>Math.hypot(x-corners[i][0],y-corners[i][1])<.002))return paper;
 return result.map(p=>p.map(x=>Math.max(0,Math.min(1,x))));
}
`

const detected = new WeakMap<Data, Promise<number[][] | null>>()

// Pass the original JPEG: only the proposal stage is downsampled to 640 px.
export function detectStill(source: Data, align = true) {
  if (!align) return findEdges(source, false)
  const previous = detected.get(source)
  if (previous) return previous
  const pending = findEdges(source, align).catch(error => {
    detected.delete(source)
    throw error
  })
  detected.set(source, pending)
  return pending
}

async function findEdges(source: Data, align: boolean): Promise<number[][] | null> {
  const web = new WebViewController({ ephemeral: true })
  try {
    if (!await web.loadHTML(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:">`)) throw new Error('边缘检测器初始化失败。')
    return await web.callAsyncJavaScript<number[][] | null>(`${detector}${align ? alignment : ''}
      const img=new Image();img.src='data:image/jpeg;base64,'+base64;await img.decode();
      return locateDocument(img,${align})`, { base64: source.toBase64String() })
  } finally { web.dispose() }
}
