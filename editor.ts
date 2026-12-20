export type Edits = { points: number[][], turns: number, mode: 'color' | 'gray' | 'ink' }
type Result = { edits: Edits, jpeg: string } | { restore: true }

export async function editImage(original: Data, previous?: Edits) {
  const web = new WebViewController({ ephemeral: true })
  const result: { value?: Result } = {}
  try {
    await web.addScriptMessageHandler('finish', (value: Result) => {
      result.value = value
      web.dismiss()
    })
    await web.loadHTML(editorHTML(original.toBase64String(), previous))
    await web.present({ navigationTitle: '校正与增强' })
    return result.value
  } finally { web.dispose() }
}

export function editorHTML(base64: string, previous?: Edits) {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>
*{box-sizing:border-box;-webkit-user-select:none;-webkit-touch-callout:none}body{margin:0;height:100dvh;background:#10171e;color:#edf5fa;font:15px -apple-system,sans-serif;display:flex;flex-direction:column;gap:10px;padding:12px 12px max(14px,env(safe-area-inset-bottom))}header,nav,footer{display:flex;align-items:center;justify-content:space-between;gap:8px}button{background:#26333e;color:inherit;font:inherit;font-weight:550;padding:11px 6px;border:0;border-radius:12px;flex:1;white-space:nowrap}button.active,#apply{background:#70e1ce;color:#0a302d}button:active{opacity:.7}header button{background:transparent;color:#8ce4d9;flex:none;padding:4px}main{position:relative;min-height:100px;flex:1;display:grid;place-items:center;touch-action:none}#surface{position:absolute;touch-action:none}canvas{width:100%;height:100%;display:block}svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}p{font-size:13px;text-align:center;margin:0;color:#b8cbd8;line-height:1.45}#stage{position:fixed;inset:0;display:grid;place-items:center;background:#10171ed9;z-index:5}[hidden]{display:none!important}@media(max-height:450px){body{gap:4px;padding:4px 12px}button{padding:5px}p{display:none}}
</style></head><body>
<header><button id="restore">还原原图</button><button id="rotate">顺时针旋转 90°</button></header>
<main><div id="surface"><canvas id="display"></canvas><svg id="handles"></svg></div></main>
<p id="hint">拖动四角对齐纸张边缘，再点「预览」检查。</p>
<nav><button data-mode="color">原色</button><button data-mode="gray">灰度</button><button data-mode="ink">黑白增强</button></nav>
<footer><button id="toggle">预览</button><button id="apply">应用到本页</button></footer>
<div id="stage">读取图片…</div>
<script>
'use strict';
const $=s=>document.querySelector(s), main=$('main'), surface=$('#surface'), handles=$('#handles'),display=$('#display'),hint=$('#hint'),stage=$('#stage');
const img=new Image(), source=document.createElement('canvas');
const edits=${JSON.stringify(previous || { points: [[0,0],[1,0],[1,1],[0,1]], turns: 0, mode: 'color' })};
let preview=false, drag=-1, ready=false;
const clamp=(n,m)=>Math.max(0,Math.min(n,m));
function orient(){
 const w=img.naturalWidth,h=img.naturalHeight,t=edits.turns;
 source.width=t%2?h:w;source.height=t%2?w:h;
 const c=source.getContext('2d',{willReadFrequently:true});c.translate(source.width/2,source.height/2);c.rotate(t*Math.PI/2);c.drawImage(img,-w/2,-h/2);
}
function valid(p){
 return p.every(([x,y],i)=>{const [a,b]=p[(i+1)%4],[u,v]=p[(i+2)%4];return (a-x)*(v-b)-(b-y)*(u-a)>.002 && Math.hypot(a-x,b-y)>.025});
}
function size(){
 const k=Math.min((main.clientWidth-38)/display.width,(main.clientHeight-38)/display.height);
 surface.style.width=display.width*k+'px';surface.style.height=display.height*k+'px';drawHandles();
}
function drawHandles(){
 handles.style.display=preview?'none':'block';if(preview)return;
 const r=surface.getBoundingClientRect(),p=edits.points.map(([x,y])=>[x*r.width,y*r.height]);
 handles.innerHTML='<path fill="#0008" fill-rule="evenodd" d="M0 0 H'+r.width+' V'+r.height+' H0 Z M'+p.join(' L')+' Z"/><polygon points="'+p.join(' ')+'" stroke="#51edd7" stroke-width="2" fill="none"/>'+p.map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="'+(drag===i?13:10)+'" fill="#fcfffe" stroke="#0a9885" stroke-width="3"/>').join('');
}
main.onpointerdown=e=>{
 if(preview||!ready)return;const r=surface.getBoundingClientRect();let best=44;
 edits.points.forEach(([x,y],i)=>{const d=Math.hypot(e.clientX-r.left-x*r.width,e.clientY-r.top-y*r.height);if(d<best){best=d;drag=i}});
 if(drag>=0){main.setPointerCapture(e.pointerId);drawHandles()}
};
main.onpointermove=e=>{
 if(drag<0)return;const r=surface.getBoundingClientRect(),p=edits.points.slice();p[drag]=[clamp((e.clientX-r.left)/r.width,1),clamp((e.clientY-r.top)/r.height,1)];
 if(valid(p)){edits.points=p;drawHandles()}
};
main.onpointerup=main.onpointercancel=main.onlostpointercapture=()=>{drag=-1;drawHandles()};
function rectify(limit){
 const w=source.width,h=source.height,ctx=source.getContext('2d');
 const p=edits.points.map(([x,y])=>[x*(w-1),y*(h-1)]);
 const len=(i,j)=>Math.hypot(p[i][0]-p[j][0],p[i][1]-p[j][1]);
 const rw=Math.max(len(0,1),len(2,3))+1,rh=Math.max(len(0,3),len(1,2))+1,k=Math.min(1,limit/Math.max(rw,rh));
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
   if(edits.mode!=='color')dst[i]=dst[i+1]=dst[i+2]=.299*dst[i]+.587*dst[i+1]+.114*dst[i+2];
   dst[i+3]=255;
  }
 }
 if(edits.mode==='ink')ink(dst,W,H);
 return out;
}
function ink(data,w,h){
 // A local mean suppresses paper shadows without applying a global exposure cutoff.
 const s=w+1,sum=new Uint32Array(s*(h+1)),r=Math.max(6,Math.round(Math.min(w,h)/42));
 for(let y=0;y<h;y++){let row=0;for(let x=0;x<w;x++){row+=data[4*(y*w+x)];sum[(y+1)*s+x+1]=sum[y*s+x+1]+row}}
 for(let y=0,i=0;y<h;y++){
  const top=Math.max(0,y-r),bottom=Math.min(h,y+r+1);
  for(let x=0;x<w;x++,i+=4){const l=Math.max(0,x-r),q=Math.min(w,x+r+1);
   const mean=(sum[bottom*s+q]-sum[bottom*s+l]-sum[top*s+q]+sum[top*s+l])/((q-l)*(bottom-top));
   data[i]=data[i+1]=data[i+2]=data[i]<Math.max(48,mean-13)?0:255;
  }
 }
}
function render(){
 if(!ready)return;
 const out=preview?rectify(1000):source;
 display.width=out.width;display.height=out.height;const c=display.getContext('2d');
 if(preview)c.putImageData(out,0,0);else c.drawImage(source,0,0);
 $('#toggle').textContent=preview?'调整四角':'预览';
 hint.textContent=preview?'预览效果 · 可切换模式或返回调整四角':'拖动四角对齐纸张边缘，再点「预览」检查。';
 document.querySelectorAll('[data-mode]').forEach(el=>el.classList.toggle('active',el.dataset.mode===edits.mode));size();
}
$('#rotate').onclick=()=>{edits.turns=(edits.turns+1)%4;edits.points=edits.points.map(([x,y])=>[1-y,x]);edits.points.unshift(edits.points.pop());orient();render()};
$('#toggle').onclick=()=>{preview=!preview;render()};
document.querySelectorAll('[data-mode]').forEach(el=>el.onclick=()=>{edits.mode=el.dataset.mode;preview=true;render()});
async function finish(restore){
 stage.hidden=false;stage.textContent='正在处理…';await new Promise(r=>setTimeout(r,25));
 try{
  let value={restore:true};
  if(!restore){const out=rectify(2400);display.width=out.width;display.height=out.height;display.getContext('2d').putImageData(out,0,0);const jpeg=display.toDataURL('image/jpeg',.94).split(',')[1];if(!jpeg)throw Error();value={edits,jpeg}}
  await window.webkit.messageHandlers.finish.postMessage(value);
 }catch(err){stage.hidden=true;render();hint.textContent='处理失败，请关闭后重试，原图未被修改。'}
}
$('#apply').onclick=()=>finish(false);$('#restore').onclick=()=>finish(true);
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
