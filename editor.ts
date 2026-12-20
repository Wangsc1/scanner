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
 const c=source.getContext('2d',{willReadFrequently:true});c.translate(source.width/2,source.height/2);c.rotate(t*Math.PI/2);c.drawImage(img,-w/2,-h/2);
}
function rectify(limit){
 const w=source.width,h=source.height,ctx=source.getContext('2d');
 const corners=edits.points;
 if(corners[0][0]===0&&corners[0][1]===0&&corners[1][0]===1&&corners[1][1]===0&&
    corners[2][0]===1&&corners[2][1]===1&&corners[3][0]===0&&corners[3][1]===1){
  const k=Math.min(1,limit/Math.max(w,h)),W=Math.max(1,Math.round(w*k)),H=Math.max(1,Math.round(h*k));
  let input=ctx;
  if(k<1){const thumb=document.createElement('canvas');thumb.width=W;thumb.height=H;
   input=thumb.getContext('2d');input.drawImage(source,0,0,W,H)}
  const out=input.getImageData(0,0,W,H);enhance(out.data,W,H,edits.mode,edits.strength??.65);return out;
 }
 const p=corners.map(([x,y])=>[x*(w-1),y*(h-1)]);
 const len=(i,j)=>Math.hypot(p[i][0]-p[j][0],p[i][1]-p[j][1]);
 const rw=Math.max(len(0,1),len(2,3))+1,rh=Math.max(len(0,3),len(1,2))+1,k=Math.min(1,limit/Math.max(rw,rh),Math.sqrt(12582912/(rw*rh)));
 const W=Math.max(2,Math.round(rw*k)),H=Math.max(2,Math.round(rh*k));
 const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]]=p;
 // Inverse mapping from the output rectangle avoids gaps between source pixels.
 const ax=x1-x2,bx=x3-x2,cx=x0-x1+x2-x3,ay=y1-y2,by=y3-y2,cy=y0-y1+y2-y3;
 const det=ax*by-bx*ay,g=(cx*by-bx*cy)/det,t=(ax*cy-cx*ay)/det;
 const a=x1-x0+g*x1,b=x3-x0+t*x3,d=y1-y0+g*y1,e=y3-y0+t*y3;
 const src=ctx.getImageData(0,0,w,h).data,out=new ImageData(W,H),dst=out.data;
 for(let y=0,i=0;y<H;y++){
  const v=y/(H-1),xx=b*v+x0,yy=e*v+y0,z=t*v+1;
  for(let x=0;x<W;x++,i+=4){
   const u=x/(W-1),den=g*u+z,X=clamp((a*u+xx)/den,w-1),Y=clamp((d*u+yy)/den,h-1);
   const l=X|0,m=Y|0,fx=X-l,fy=Y-m,A=4*(m*w+l),B=A+(l<w-1?4:0),C=A+(m<h-1?4*w:0),D=C+B-A;
   for(let j=0;j<3;j++)dst[i+j]=((1-fx)*src[A+j]+fx*src[B+j])*(1-fy)+((1-fx)*src[C+j]+fx*src[D+j])*fy;
   dst[i+3]=255;
  }
 }
 enhance(dst,W,H,edits.mode,edits.strength??.65);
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
 for(let k=0,i=0;k<mono.length;k++,i+=4)mono[k]=(77*d[i]+150*d[i+1]+29*d[i+2])>>8;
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
   const neutral=clamp((40-chroma)/22,1);
   const flat=Math.abs(l-near)<3.5&&Math.abs(l-far)<5;
   if(flat&&lum>=242&&chroma<26){d[i]=d[i+1]=d[i+2]=255;continue}
   const darkness=Math.max(0,255-lum);
   const stroke=clamp((darkness-9)/33,1)*neutral;
   const contrast=1.16+.42*stroke;
   const factor=1.1*(1-neutral*clamp((lum-198)/36,1));
   const base=255-darkness*contrast+detail+clamp((lum-232)/17,1)*6;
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
return filters.map(mode=>{
 edits.mode=mode;
 const manual=mode==='erase' && edits.strokes?.length;
 if(manual)paint(source.getContext('2d'),edits.strokes,source.width,source.height);
 const pixels=rectify(limit);
 if(manual)orient();
 out.width=pixels.width;out.height=pixels.height;
 out.getContext('2d').putImageData(pixels,0,0);
 const jpeg=out.toDataURL('image/jpeg',limit>900 ? .98 : .94).split(',')[1];
 if(!jpeg)throw Error('图片处理失败');
 return jpeg;
});`

let renderer: WebViewController | undefined
let loaded: Promise<boolean> | undefined

export function closeRenderer() {
  renderer?.dispose()
  renderer = undefined
  loaded = undefined
}

export async function renderImages(source: Data, edits: Edits, target: 'full' | 'preview' | 'samples' = 'full') {
  if (!renderer) {
    renderer = new WebViewController({ ephemeral: true })
    loaded = renderer.loadHTML(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:">`)
  }
  const web = renderer
  try {
    if (!await loaded) throw new Error('图像处理器初始化失败。')
    const encoded = await web.callAsyncJavaScript<string[]>(processImage, {
      base64: source.toBase64String(), edits,
      filters: target === 'samples' ? [...modes] : target === 'preview' && edits.mode !== 'color' ? [edits.mode, 'color'] : [edits.mode],
      limit: target === 'samples' ? 132 : target === 'preview' ? 900 : 4096
    })
    return encoded.map(s => {
      const image = Data.fromBase64String(s)
      if (!image) throw new Error('无法读取处理后的图片。')
      return image
    })
  } catch (error) {
    if (renderer === web) closeRenderer()
    throw error
  }
}

export function editorHTML(base64: string, previous?: Edits, erasing = false) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>
*{box-sizing:border-box;-webkit-user-select:none;-webkit-touch-callout:none}body{margin:0;height:100dvh;font:15px -apple-system,sans-serif;display:flex;flex-direction:column;gap:10px;padding:12px 12px max(14px,env(safe-area-inset-bottom))}footer{display:flex;gap:8px}button{color:inherit;font:inherit;padding:10px 6px;border:0;border-radius:12px;flex:1;white-space:nowrap}button:active{opacity:.7}main{position:relative;min-height:100px;flex:1;display:grid;place-items:center;touch-action:none}#surface{position:absolute;touch-action:none}canvas{width:100%;height:100%;display:block}svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}#stage{position:fixed;inset:0;display:grid;place-items:center;z-index:5}[hidden]{display:none!important}@media(max-height:450px){body{gap:4px;padding:4px 12px}button{padding:5px}}
html,body{overflow:hidden;overscroll-behavior:none}
body.crop{position:fixed;inset:0;touch-action:none}
body.crop,body.erase{color-scheme:light dark;background:#f2f2f7;color:#1c1c1e;padding:12px 16px max(16px,env(safe-area-inset-bottom))}
main,#stage{background:white;border-radius:20px}
button{background:white;font-size:16px;font-weight:500;min-height:46px;border-radius:15px}
#toggle{color:#007d70}#apply{background:#007d70;color:white}
@media(prefers-color-scheme:dark){body.crop,body.erase{background:#000;color:#fff}main,#stage,button{background:#1c1c1e}#toggle{color:#59dfca}#apply{background:#006d62}}
</style></head><body class="${erasing ? 'erase' : 'crop'}">
<main><div id="surface"><canvas id="display"></canvas><svg id="handles"></svg></div></main>
<footer>${erasing ? '<button id="cancel">取消</button>' : ''}<button id="toggle">预览</button>${erasing ? '<button id="apply">应用</button>' : ''}</footer>
<div id="stage"></div>
<script>
'use strict';
const $=s=>document.querySelector(s), main=$('main'), surface=$('#surface'), handles=$('#handles'),display=$('#display'),stage=$('#stage');
const img=new Image(), source=document.createElement('canvas');
const edits=${JSON.stringify(previous || { points: [[0,0],[1,0],[1,1],[0,1]], turns: 0, mode: 'color' })};
const erasing=${erasing};
let preview=false, drag=-1, ready=false, line=null;
if(erasing){edits.strokes=edits.strokes||[];$('#toggle').textContent='撤销';}
const clamp=(n,m)=>Math.max(0,Math.min(n,m));
function valid(p){
 return p.every(([x,y],i)=>{const [a,b]=p[(i+1)%4],[u,v]=p[(i+2)%4];return (a-x)*(v-b)-(b-y)*(u-a)>.002 && Math.hypot(a-x,b-y)>.025});
}
function size(){
 const k=Math.max(.01,Math.min((main.clientWidth-38)/display.width,(main.clientHeight-38)/display.height));
 surface.style.width=display.width*k+'px';surface.style.height=display.height*k+'px';drawHandles();
}
function drawHandles(){
 handles.style.display=preview||erasing?'none':'block';if(preview||erasing)return;
 const r=surface.getBoundingClientRect(),p=edits.points.map(([x,y])=>[x*r.width,y*r.height]);
 handles.innerHTML='<path fill="#0008" fill-rule="evenodd" d="M0 0 H'+r.width+' V'+r.height+' H0 Z M'+p.join(' L')+' Z"/><polygon points="'+p.join(' ')+'" stroke="#51edd7" stroke-width="2" fill="none"/>'+p.map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="'+(drag===i?13:10)+'" fill="#fcfffe" stroke="#0a9885" stroke-width="3"/>').join('');
}
function point(e){const r=surface.getBoundingClientRect();return [clamp((e.clientX-r.left)/r.width,1),clamp((e.clientY-r.top)/r.height,1)]}
main.onpointerdown=e=>{
 if(erasing&&ready){if(e.target!==display||!e.isPrimary)return;main.setPointerCapture(e.pointerId);line=[point(e)];edits.strokes.push(line);paint(display.getContext('2d'),[line],display.width,display.height);return}
 if(preview||!ready)return;const r=surface.getBoundingClientRect();let best=44;
 edits.points.forEach(([x,y],i)=>{const d=Math.hypot(e.clientX-r.left-x*r.width,e.clientY-r.top-y*r.height);if(d<best){best=d;drag=i}});
 if(drag>=0){main.setPointerCapture(e.pointerId);drawHandles()}
};
main.onpointermove=e=>{
 if(erasing&&line&&e.isPrimary){const prev=line[line.length-1],next=point(e);line.push(next);paint(display.getContext('2d'),[[prev,next]],display.width,display.height);return}
 if(drag<0)return;const r=surface.getBoundingClientRect(),p=edits.points.slice();p[drag]=[clamp((e.clientX-r.left)/r.width,1),clamp((e.clientY-r.top)/r.height,1)];
 if(valid(p)){edits.points=p;drawHandles()}
};
main.onpointerup=main.onpointercancel=main.onlostpointercapture=()=>{line=null;drag=-1;drawHandles()};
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
 $('#toggle').textContent=preview?'调整四角':'预览';

 size();
}
$('#toggle').onclick=()=>{if(erasing)edits.strokes.pop();else preview=!preview;render()};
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
