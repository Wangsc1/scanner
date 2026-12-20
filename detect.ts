// The same detector runs on viewfinder frames and full stills from the system camera.
export const detector = `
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
  return area*(quality/4);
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
`

export async function detectStill(source: Data): Promise<number[][] | null> {
  const web = new WebViewController({ ephemeral: true })
  try {
    await web.loadHTML(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:">`)
    return await web.callAsyncJavaScript<number[][] | null>(`${detector}
      const img=new Image();img.src='data:image/jpeg;base64,'+base64;await img.decode();
      return locate(img,document.createElement('canvas'))`, { base64: source.toBase64String() })
  } finally { web.dispose() }
}
