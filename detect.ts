// The same detector runs on viewfinder frames and full stills from the system camera.
export const detector = `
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
function paperCorners(input,w,h,allowPartial=false){
 const count=w*h,gray=new Uint8Array(count),hist=new Uint32Array(256);
 let total=0;
 for(let k=0,i=0;k<count;k++,i+=4){
  const value=(input[i]*77+input[i+1]*150+input[i+2]*29)>>8;
  gray[k]=value;hist[value]++;total+=value;
 }
 let threshold=0,peak=0,n=0,sum=0;
 for(let i=0;i<255;i++){
  n+=hist[i];sum+=i*hist[i];if(n<count*.03||n>count*.97)continue;
  const delta=(total-sum)/(count-n)-sum/n,score=n*(count-n)*delta*delta;
  if(score>peak){peak=score;threshold=i}
 }
 if(Math.sqrt(peak)/count<10)return null;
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
  return printedFrame(gray,w,h,p)?0:area*(quality/4);
 }
 let best=0,result=null;
 const queue=new Int32Array(count),visited=new Uint8Array(count);
 for(const cut of new Set([threshold,Math.min(246,threshold+22),Math.max(30,threshold-22)])){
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
   if(quality>best){best=quality;result=p.map(([x,y])=>[x/(w-1),y/(h-1)])}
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
 return paperCorners(ctx.getImageData(0,0,W,H).data,W,H,allowPartial);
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
function locateDocument(input,align=false){
 const w=input.naturalWidth||input.width,h=input.naturalHeight||input.height;
 const scale=Math.min(1,640/Math.max(w,h)),canvas=document.createElement('canvas');
 const W=canvas.width=Math.round(w*scale),H=canvas.height=Math.round(h*scale);
 if(Math.min(W,H)<100)return null;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(input,0,0,W,H);
 const pixels=ctx.getImageData(0,0,W,H).data;
 const paper=paperCorners(pixels,W,H)??documentEdges(pixels,W,H);
 return align?alignContent(pixels,W,H,paper):paper;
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
  const observed=paper&&start[1-vert]!==side&&end[1-vert]!==side;
  if(Math.abs(end[vert]-start[vert])<.2)return null;
  const original=(end[1-vert]-start[1-vert])/(end[vert]-start[vert]);
  const old=[original,start[1-vert]-original*start[vert]];
  const model=vert?down:across;
  const reliable=grid||(paper&&model&&model.count>=6);
  if(!reliable&&!observed)return old;
  const {a,b}=reliable?model:{a:original,b:0};
  const offsets=[start,end].map(p=>{
   const u=p[vert]-.5;return (p[1-vert]-a*u)/(1+b*u);
  });
  const delta=Math.abs(offsets[0]-offsets[1]);
  if(!Number.isFinite(delta)||delta>.052)return old;
  const c=(side?Math.min(...offsets):Math.max(...offsets))+sign*(observed ? .006 : 0);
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
    await web.loadHTML(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:">`)
    return await web.callAsyncJavaScript<number[][] | null>(`${detector}${align ? alignment : ''}
      const img=new Image();img.src='data:image/jpeg;base64,'+base64;await img.decode();
      return locateDocument(img,${align})`, { base64: source.toBase64String() })
  } finally { web.dispose() }
}
