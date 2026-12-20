import { detector } from './detect'
import { cropControls, kernel, type Edits, type Mode } from './editor'

export const defaultScanMode: Mode = 'hd'

export type Shot = { jpeg: Data, points: number[][] | null, mode: Mode, edits?: Edits }

type Session = {
  shots: Shot[]
  action?: string
  dismiss?: () => void
}

let finder: WebViewController | undefined
let session: Session | undefined

export function disposeCamera() {
  finder?.dispose()
  finder = undefined
}

async function openFinder() {
  if (finder) return finder
  const web = new WebViewController({ ephemeral: true, allowsInlineMediaPlayback: true,
    mediaTypesRequiringUserActionForPlayback: 'none', allowsAirPlayForMediaPlayback: false,
    allowsPictureInPictureMediaPlayback: false })
  finder = web
  await web.addScriptMessageHandler('shot', (item: { jpeg: string, points: number[][] | null, mode: Mode }) => {
    if (!session || session.action || web !== finder) throw new Error('相机已关闭')
    const jpeg = Data.fromBase64String(item.jpeg)
    if (!jpeg || !UIImage.fromData(jpeg)) throw new Error('照片读取失败')
    session.shots.push({ jpeg, points: item.points, mode: item.mode })
    return session.shots.length
  })
  await web.addScriptMessageHandler('shotCount', () => web === finder && session ? session.shots.length : null)
  await web.addScriptMessageHandler('reviewPage', (index: number) => {
    if (!session || session.action || web !== finder || index !== session.shots.length - 2) return null
    const item = session.shots[index]
    return item ? { jpeg: item.jpeg.toBase64String(), points: item.points, mode: item.mode, edits: item.edits ?? null } : null
  })
  await web.addScriptMessageHandler('editPage', ({ count, edits }: { count: number, edits: Edits }) => {
    if (!session || session.action || web !== finder || count !== session.shots.length || !count) return false
    if (!['color', 'hd', 'gray', 'ink'].includes(edits.mode) || !Number.isInteger(edits.turns) || edits.turns < 0 || edits.turns > 3) return false
    if (edits.points.length !== 4 || edits.points.some(p => p.length !== 2 || p.some(x => !Number.isFinite(x) || x < 0 || x > 1))) return false
    session.shots[count - 1].edits = edits
    return true
  })
  await web.addScriptMessageHandler('removeLastPage', (count: number) => {
    if (!session || session.action || web !== finder || !count || session.shots.length !== count) return false
    session.shots.pop()
    return true
  })
  await web.addScriptMessageHandler('exitCamera', (action: string) => {
    if (!session || session.action || web !== finder) return
    session.action = action
    session.dismiss?.()
  })
  // Keep the isolated local document, never a live camera stream, between scans in this run.
  if (!await web.loadHTML(cameraHTML(), 'https://scanner.localhost/')) throw new Error('取景器不可用')
  return web
}

export type MountFinder = (dismiss: () => void) => void

export async function captureDocuments(present: (web: WebViewController, mount: MountFinder) => Promise<void>) {
  const current: Session = { shots: [] }
  session = current
  try {
    const web = await openFinder()
    await present(web, dismiss => {
      if (session !== current || current.dismiss) return
      current.dismiss = dismiss
      web.evaluateJavaScript('window.openScanner(); return true').catch(() => {
        if (session !== current || current.action) return
        current.action = 'native'
        dismiss()
      })
    })
  } catch {
    current.action ??= 'native'
  } finally {
    session = undefined
    if (current.action !== 'done' && current.action !== 'cancel') disposeCamera()
  }
  if (current.action === 'denied' && !current.shots.length) throw new Error('摄像头访问未获允许。')
  return { shots: current.action === 'cancel' ? [] : current.shots, native: current.action === 'native' && !current.shots.length }
}

export function cameraHTML() {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src blob: mediastream:; img-src data:; connect-src 'none'">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
body{margin:0;background:#050505;color:#fff;font:15px -apple-system,sans-serif;overflow:hidden;height:100dvh;overscroll-behavior:none}
button{border:none;background:none;padding:0;color:inherit;font:inherit;touch-action:manipulation;cursor:pointer}
button:active{opacity:.68}button:disabled{opacity:.48}[hidden]{display:none!important}
main,#frame,video,#outline{position:absolute;inset:0;width:100%;height:100%;overflow:hidden}video{object-fit:cover}#outline{pointer-events:none}
#edge{fill:#ffd32942;stroke:#ffda4a;stroke-width:2;vector-effect:non-scaling-stroke;stroke-linejoin:round}
header,footer{position:absolute;left:0;right:0;display:flex;align-items:center;padding:0 max(16px,env(safe-area-inset-left))}
header{top:max(14px,calc(env(safe-area-inset-top) + 6px));justify-content:space-between;z-index:2}
.round{display:grid;place-items:center;width:46px;height:46px;border-radius:50%;border:1px solid #ffffff50;background:#15181c91;box-shadow:inset 0 1px 1px #fff3,0 2px 8px #0002;-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px)}
button svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
#done{background:#ffcf32;color:#17130a;border-color:#ffe387}#done svg{stroke-width:2.4}
footer{bottom:0;padding-bottom:max(24px,calc(env(safe-area-inset-bottom) + 14px));flex-direction:column;gap:17px;padding-top:32px;background:linear-gradient(transparent,#0006 52%,#0007)}
nav{display:flex;gap:clamp(16px,5vw,25px);justify-content:center}nav button{display:flex;align-items:center;flex-direction:column;gap:7px;min-width:58px;font-size:12px;font-weight:500;white-space:nowrap;text-shadow:0 1px 5px #000}
nav .round{width:50px;height:50px}nav button.on .round{color:#ffdc58;border-color:#ffdc5899}#auto.on .round:after{content:'A';position:absolute;right:5px;bottom:5px;border-radius:50%;background:#ffdc58;color:#151515;text-shadow:none;font:bold 10px/13px -apple-system,sans-serif;width:13px}
#bottom{position:relative;width:100%;display:grid;place-items:center;height:80px}
#shutter{width:78px;height:78px;border:3px solid white;padding:4px;border-radius:50%;background:#0003}#shutter:after{content:'';display:block;width:100%;height:100%;border-radius:50%;background:white}#shutter:active:after{transform:scale(.91)}
#recent{position:absolute;left:6px;bottom:7px;width:50px;height:64px;background:#111b;border:1.5px solid white;border-radius:7px;box-shadow:0 2px 8px #0005}#recent img{width:100%;height:100%;object-fit:contain;display:block;border-radius:6px}#count{position:absolute;top:-7px;right:-8px;min-width:21px;padding:0 5px;border-radius:12px;color:#161616;background:#ffda4a;font-size:12px;font-weight:600;line-height:21px}
#captureError{position:absolute;top:calc(env(safe-area-inset-top) + 70px);left:50%;transform:translateX(-50%);width:max-content;max-width:85vw;border-radius:14px;padding:10px 14px;background:#151515e6;color:white;font-size:14px;z-index:2;pointer-events:none}
#fly{position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;object-fit:contain;transform-origin:top left}
#review{position:absolute;inset:0;z-index:3;display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:14px;background:#ededf0;color:#131416;padding:max(14px,calc(env(safe-area-inset-top) + 6px)) max(12px,env(safe-area-inset-right)) max(18px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left));--glass:#ffffffd9;--active:#dfece9;--line:#0001}
#reviewPhoto{position:relative;min-width:0;min-height:0}#review img{position:absolute;inset:0;height:100%;width:100%;object-fit:contain;display:block}
#reviewTop{display:flex;justify-content:space-between;align-items:center;padding:0 3px}
#reviewTools,#reviewChoices,#back,#applyCorners{background:var(--glass);box-shadow:0 2px 9px #0001,inset 0 0 0 .5px var(--line);border-radius:34px}
#reviewTools,#reviewChoices{display:flex;justify-self:center;gap:2px;max-width:100%;padding:5px 10px}
#reviewTools button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;width:clamp(54px,16vw,76px);min-height:60px;font-size:12px;font-weight:500;border-radius:26px}
#reviewTools button[aria-expanded=true],#reviewChoices button.on{background:var(--active)}
#reviewChoices button{padding:0 9px;font-size:14px;min-height:44px;min-width:44px;font-weight:500;border-radius:22px}
#reviewChoices{padding:5px;margin-bottom:12px}
#reviewBottom{display:grid;justify-items:center;min-width:0}
#back{display:grid;place-items:center;width:46px;height:46px}#applyCorners{padding:0 17px;min-height:46px;font-size:16px;font-weight:600}
#adjustStage{position:relative;display:grid;place-items:center;touch-action:none;min-height:0}#surface{position:absolute;touch-action:none}#display,#handles{display:block;width:100%;height:100%}#handles{position:absolute;inset:0;overflow:visible}
#loupe{position:fixed;pointer-events:none;z-index:4;border-radius:50%;box-shadow:0 0 0 2px white,0 4px 14px #0003}
#review[aria-busy=true] button{pointer-events:none}#captureError{z-index:4}
@media(prefers-color-scheme:dark){#review{background:#101011;color:#fafafa;--glass:#272729;--active:#394d4b;--line:#ffffff22}}
@media(max-height:460px){#review{gap:4px;padding-top:5px;padding-bottom:max(5px,env(safe-area-inset-bottom))}#reviewTools button{min-height:45px;gap:1px}#reviewTools button svg{width:20px;height:20px}#reviewChoices{margin:0}#reviewBottom{display:flex;justify-content:center;flex-wrap:wrap;gap:4px}#reviewTools button{width:54px}}
#sheet{position:absolute;inset:0;display:grid;place-content:center;background:#0006;padding:22px;z-index:5}
#sheet article{background:#fafafaf2;color:#141414;border-radius:26px;padding:20px;min-width:min(300px,85vw);-webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px)}
#sheet strong{font-size:18px}#question{display:block;color:#575757;font-size:14px;margin:6px 0 18px}#sheet div{display:flex;gap:10px}#sheet button{flex:1;background:#0000000c;border-radius:22px;font-weight:600;min-height:44px}#discard{color:#cb342c}
@media(prefers-color-scheme:dark){#sheet article{background:#242424f2;color:white}#question{color:#ccc}#sheet button{background:#ffffff14}#discard{color:#ff857c}}
#filters{position:absolute;bottom:95%;display:flex;gap:4px;padding:5px;background:#15181cde;box-shadow:inset 0 0 0 .5px #fff4,0 2px 10px #0003;border-radius:18px;max-width:96vw;-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}
#filters button{font-size:14px;font-weight:500;min-height:44px;min-width:44px;padding:0 clamp(7px,3vw,14px);border-radius:14px;white-space:nowrap}#filters .on{background:#ffda4a;color:#161616}
@media(max-height:460px){footer{gap:4px;padding-top:5px;padding-bottom:6px}#bottom{height:60px}#shutter{width:55px;height:55px}nav .round{width:42px;height:42px}nav button{gap:3px}#recent{width:40px;height:50px}}
</style></head><body>
<main><div id="frame"><video playsinline muted autoplay></video><svg id="outline" viewBox="0 0 1000 1000" preserveAspectRatio="none"><polygon id="edge"/></svg></div></main>
<header><button id="cancel" class="round" aria-label="取消"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button>
<button id="done" class="round" aria-label="完成" hidden disabled><svg viewBox="0 0 24 24"><path d="M4 13l6 6L21 5"/></svg></button></header>
<footer><section id="filters" hidden><button data-mode="color">原图</button><button data-mode="hd">智能高清</button><button data-mode="gray">灰度</button><button data-mode="ink">黑白</button></section>
<nav>
<button id="torch" disabled><span class="round"><svg viewBox="0 0 24 24"><path d="M14 2 4 14h7l-1 8 10-13h-7Z"/></svg></span><span id="torchText">补光灯</span></button>
<button id="filter"><span class="round"><svg viewBox="0 0 24 24"><circle cx="12" cy="7.8" r="5.6"/><circle cx="7.8" cy="15.6" r="5.6"/><circle cx="16.2" cy="15.6" r="5.6"/></svg></span><span id="filterText">滤镜</span></button>
<button id="auto" class="on"><span class="round"><svg viewBox="0 0 24 24"><path d="M3 8V5q0-2 2-2h3M16 3h3q2 0 2 2v3M3 16v3q0 2 2 2h3M16 21h3q2 0 2-2v-3"/><circle cx="12" cy="12" r="5"/></svg></span><span id="autoText">自动快门</span></button>
</nav>
<div id="bottom"><button id="recent" aria-label="查看最近一页" hidden><img alt=""><span id="count"></span></button><button aria-label="拍照" id="shutter" disabled></button></div></footer>
<div id="captureError" role="alert" hidden></div>
<img id="fly" alt=""><section id="review" hidden>
 <div id="reviewTop">
  <button id="back" aria-label="返回拍摄"><svg viewBox="0 0 24 24"><path d="M15 4 7 12l8 8"/></svg></button>
  <button id="applyCorners" hidden>完成</button>
 </div>
 <div id="reviewPhoto"><img alt="最近一页"></div>
 <div id="adjustStage" hidden><div id="surface"><canvas id="display"></canvas><svg id="handles"></svg></div></div>
 <canvas id="loupe" aria-hidden="true" hidden></canvas>
 <div id="reviewBottom">
  <div id="reviewChoices" hidden><button data-look="color">原图</button><button data-look="hd">智能高清</button><button data-look="gray">灰度</button><button data-look="ink">黑白</button></div>
  <div id="reviewTools">
   <button id="adjust"><svg viewBox="0 0 24 24"><path d="M8 3 21 7 20 21 3 16Z"/><g fill="currentColor"><circle cx="8" cy="3" r="1.6"/><circle cx="21" cy="7" r="1.6"/><circle cx="20" cy="21" r="1.6"/><circle cx="3" cy="16" r="1.6"/></g></svg>调整</button>
   <button id="look" aria-expanded="false"><svg viewBox="0 0 24 24"><g opacity=".45"><circle cx="7" cy="15" r="5.6"/><circle cx="17" cy="15" r="5.6"/></g><circle cx="12" cy="8" r="5.6"/></svg>滤镜</button>
   <button id="rotate"><svg viewBox="0 0 24 24"><path d="M9 4H5m0 0 3-3M5 4l3 3m1-3h6q6 0 6 6v2"/><rect x="3" y="10" width="12" height="12" rx="2"/></svg>旋转</button>
   <button id="remove"><svg viewBox="0 0 24 24"><path d="M3 6H21M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1L19 6M10 10v7m4-7v7"/></svg>删除</button>
  </div>
 </div>
</section>
<section id="sheet" hidden><article><strong>放弃扫描件？</strong><span id="question"></span><div><button id="keep">取消</button><button id="discard">放弃</button></div></article></section>
<script>
'use strict';
${detector}
const $=q=>document.querySelector(q),video=$('video'),edge=$('#edge'),small=document.createElement('canvas'),frame=$('#frame');
const defaultMode='${defaultScanMode}';
let epoch=0,starting=false,stream,track,timer,watchdog,auto=true,lit=false,busy=false,closed=true,mode=defaultMode,pages=0;
let anchor=null,since=0,frames=0,latched=false,absent=0,holdUntil=0;
const bridge=window.webkit.messageHandlers;
const paused=()=>busy||closed||document.hidden||!$('#sheet').hidden||!$('#filters').hidden||!$('#review').hidden;
function reset(){anchor=null;frames=0;since=0}
function release(){
 epoch++;starting=false;clearInterval(timer);clearTimeout(watchdog);reset();lit=false;$('#torch').classList.remove('on');$('#torchText').textContent='补光灯';
 if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;track=null;video.srcObject=null;
}
async function exit(action){
 if(closed||busy)return;closed=true;release();clearLast();
 try{await bridge.exitCamera.postMessage(action)}catch{closed=false;$('#cancel').disabled=false}
}
function fail(reason){
 if(closed)return;release();$('#shutter').disabled=true;$('#torch').disabled=true;edge.removeAttribute('points');
 if(!busy)exit(reason==='NotAllowedError'||reason==='SecurityError'?'denied':'native');
}
const sample=document.createElement('canvas');
function layout(){reset();edge.removeAttribute('points')}
// Match object-fit:cover for both the yellow outline and the captured pixels.
function drawVisible(canvas,limit){
 const w=video.videoWidth,h=video.videoHeight,r=frame.clientWidth/frame.clientHeight;
 const sw=Math.min(w,h*r),sh=Math.min(h,w/r),k=Math.min(1,limit/Math.max(sw,sh));
 const W=Math.max(1,Math.round(sw*k)),H=Math.max(1,Math.round(sh*k));
 if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H}
 canvas.getContext('2d',{willReadFrequently:true}).drawImage(video,(w-sw)/2,(h-sh)/2,sw,sh,0,0,W,H);
}
function reviewPixels(source,edits,limit,img){
 const clamp=(n,m)=>Math.max(0,Math.min(n,m));
 ${kernel}
 if(img)orient();
 return limit?rectify(limit):null;
}
function showResult(full,points,mode){
 const source=document.createElement('canvas'),out=document.createElement('canvas');
 const scale=Math.min(1,1000/Math.max(full.width,full.height));
 source.width=Math.max(1,Math.round(full.width*scale));source.height=Math.max(1,Math.round(full.height*scale));
 source.getContext('2d',{willReadFrequently:true}).drawImage(full,0,0,source.width,source.height);
 const edits={points:points||[[0,0],[1,0],[1,1],[0,1]],crop:points?'auto':'checked',mode,turns:0};
 const pixels=reviewPixels(source,edits,960);out.width=pixels.width;out.height=pixels.height;out.getContext('2d').putImageData(pixels,0,0);
 const url=out.toDataURL('image/jpeg',.88),recent=$('#recent'),fly=$('#fly');
 $('#recent img').src=fly.src=url;recent.hidden=false;
 if(fly.animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  const box=recent.getBoundingClientRect(),width=innerWidth*.76,height=innerHeight*.65;
  fly.style.width=width+'px';fly.style.height=height+'px';
  const start='translate('+(innerWidth-width)/2+'px,'+(innerHeight-height)/2+'px)';
  fly.animate([{opacity:.95,transform:start},{opacity:.95,transform:start,offset:.24},{opacity:.35,transform:'translate('+box.x+'px,'+box.y+'px) scale('+Math.min(box.width/width,box.height/height)+')'}],{duration:420,easing:'ease-out'});
 }
 source.width=out.width=1;
}
function clearLast(){
 latest=null;closeReview();
 for(const el of document.querySelectorAll('#recent img,#fly'))el.removeAttribute('src');
 $('#review').hidden=$('#recent').hidden=$('#done').hidden=true;
}
function distance(a,b){return Math.max(...a.map(([x,y],i)=>Math.hypot(x-b[i][0],y-b[i][1])))}
function freeze(t){reset();holdUntil=performance.now()+t}
function check(){
 if(paused()||video.readyState<2||!video.videoWidth){reset();return}
 if(!frame.clientWidth||!frame.clientHeight)return;
 drawVisible(sample,320);
 const now=performance.now(),p=paperCorners(sample.getContext('2d').getImageData(0,0,sample.width,sample.height).data,sample.width,sample.height,true);
 if(p)edge.setAttribute('points',p.map(([x,y])=>[x*1000,y*1000]).join(' '));else edge.removeAttribute('points');
 if(now<holdUntil)return;
 if(!p){
  if(++absent>=5)latched=false;
  reset();return;
 }
 absent=0;
 if(p.some(([x,y])=>Math.min(x,y,1-x,1-y)<.018)){reset();return}
 if(!auto){reset();return}
 if(latched){reset();return}
 if(!anchor||distance(anchor,p)>.019){anchor=p;since=now;frames=1;return}
 frames++;
 if(frames>=6&&now-since>=850)capture(true);
}
function captureError(message){
 const error=$('#captureError');error.textContent=message;error.hidden=false;
}
async function capture(automatic){
 if(paused()||video.readyState<2)return;
 busy=true;$('#shutter').disabled=true;$('#captureError').hidden=true;
 const full=document.createElement('canvas');
 let sending=false;
 try{
  drawVisible(full,4096);
  const points=locateDocument(full) ?? locate(full,small);
  if(automatic&&(!points||!anchor||distance(points,anchor)>.025)){return}
  const jpeg=full.toDataURL('image/jpeg',.95).split(',')[1];if(!jpeg)throw Error();
  const filter=mode;
  sending=true;
  let count;
  try{count=await bridge.shot.postMessage({jpeg,points,mode:filter})}catch{
   // A lost reply need not mean the page was lost. Never resend it automatically.
   count=await bridge.shotCount.postMessage(null);
  }
  if(count!==pages+1)throw Error();
  pages=count;latched=true;absent=0;
  $('#count').textContent=pages;$('#done').hidden=$('#done').disabled=false;
  latest=shotData(jpeg,points,filter);
  try{showResult(full,points,filter)}catch{
   clearLast();$('#done').hidden=false;captureError('第 '+pages+' 页已收录，预览生成失败。');
  }
 }catch{
  auto=false;$('#auto').classList.remove('on');$('#autoText').textContent='手动快门';
  captureError(sending?'第 '+(pages+1)+' 页写入未确认，请核对后重拍。':'拍摄失败，请重新按快门。');
 }finally{full.width=full.height=1;busy=false;$('#shutter').disabled=!track;freeze(900)}
}
async function start(){
 if(closed||document.hidden||stream||starting)return;
 starting=true;
 const request=++epoch;
 try{
  if(!navigator.mediaDevices?.getUserMedia)return fail();
  const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{exact:'environment'},width:{ideal:3840},height:{ideal:2160}}});
  if(request!==epoch||closed||document.hidden){media.getTracks().forEach(t=>t.stop());return}
  stream=media;track=media.getVideoTracks()[0];track.onended=()=>{if(!closed&&request===epoch&&stream)fail()};video.srcObject=media;
  watchdog=setTimeout(()=>{if(video.readyState<2)fail()},6500);
  await video.play();if(request!==epoch||!stream||closed)return;layout();
  $('#shutter').disabled=false;$('#torch').disabled=!track.getCapabilities?.().torch;
  timer=setInterval(check,145);
 }catch(e){if(request===epoch)fail(e.name)}
 finally{if(request===epoch)starting=false}
}
$('#torch').onclick=async()=>{if(!track)return;try{await track.applyConstraints({advanced:[{torch:!lit}]});lit=!lit;$('#torch').classList.toggle('on',lit);$('#torchText').textContent=lit?'补光开':'补光灯';freeze(500)}catch{$('#torch').disabled=true}};
$('#auto').onclick=()=>{auto=!auto;$('#auto').classList.toggle('on',auto);$('#autoText').textContent=auto?'自动快门':'手动快门';reset()};
$('#filter').onclick=()=>{reset();$('#filters').hidden=!$('#filters').hidden};
function selectMode(value){
 mode=value;
 for(const el of document.querySelectorAll('[data-mode]')){
  const selected=el.dataset.mode===mode;
  el.classList.toggle('on',selected);
  if(selected)$('#filterText').textContent=el.textContent;
 }
 $('#filter').classList.toggle('on',mode!=='color');
}
for(const el of document.querySelectorAll('[data-mode]'))el.onclick=()=>{
 selectMode(el.dataset.mode);$('#filters').hidden=true;freeze(350);
};
$('#cancel').onclick=()=>{
 if(busy)return;
 if(!pages)return exit('cancel');
 $('#filters').hidden=true;showDialog(false);
};
const review=$('#review'),reviewImage=$('#review img'),choices=$('#reviewChoices');
let latest=null,removing=false;
function lookPicker(show){
 choices.hidden=!show;$('#look').setAttribute('aria-expanded',String(show));
 if(show)for(const button of choices.children)button.classList.toggle('on',button.dataset.look===latest.edits.mode);
}
function showDialog(remove){
 removing=remove;
 $('#sheet strong').textContent=remove?'删除这一页？':'放弃扫描件？';
 $('#question').textContent=remove?'将移除本次拍摄的第 '+pages+' 页。':'确定要放弃本次拍摄的 '+pages+' 页吗？';
 $('#discard').textContent=remove?'删除':'放弃';$('#sheet').hidden=false;
}
async function reviewAction(fn){
 if(busy||closed)return;
 busy=true;review.setAttribute('aria-busy','true');$('#captureError').hidden=true;reset();
 try{await fn()}catch{captureError('预览操作未完成，请重试。')}
 finally{busy=false;review.removeAttribute('aria-busy');freeze(450)}
}
function shotData(jpeg,points,mode,edited){
 return {jpeg,edits:edited||{points:points||[[0,0],[1,0],[1,1],[0,1]],mode,turns:0,crop:points?'auto':'checked'}};
}
// Start from the accepted JPEG, not the small image used in the shutter animation.
async function reviewRender(item,adjusting=false){
 const edits=item.edits,img=new Image(),source=document.createElement('canvas'),out=document.createElement('canvas');
 try{
  img.src='data:image/jpeg;base64,'+item.jpeg;await img.decode();
  const pixels=reviewPixels(source,edits,adjusting?0:4096,img);
  if(adjusting){
   const display=$('#display'),scale=Math.min(1,1800/Math.max(source.width,source.height));
   display.width=Math.round(source.width*scale);display.height=Math.round(source.height*scale);
   const context=display.getContext('2d');context.imageSmoothingQuality='high';
   context.drawImage(source,0,0,display.width,display.height);return;
  }
  source.width=source.height=1;
  out.width=pixels.width;out.height=pixels.height;
  const ctx=out.getContext('2d');ctx.putImageData(pixels,0,0);
  const original=edits.mode==='color'&&!edits.turns&&edits.points.every(([x,y],i)=>x===(i===1||i===2?1:0)&&y===(i>=2?1:0));
  const url=original?img.src:out.toDataURL('image/jpeg',.98);if(url==='data:,')throw Error();
  const thumb=document.createElement('canvas'),k=Math.min(1,240/Math.max(out.width,out.height));
  thumb.width=Math.max(1,Math.round(out.width*k));thumb.height=Math.max(1,Math.round(out.height*k));
  thumb.getContext('2d').drawImage(out,0,0,thumb.width,thumb.height);
  return {url,thumbnail:thumb.toDataURL('image/jpeg',.9)};
 }finally{source.width=source.height=out.width=out.height=1}
}
function displayReview(item,rendered){
 latest=item;reviewImage.src=rendered.url;$('#recent img').src=rendered.thumbnail;
 review.hidden=false;lookPicker(false);
}
async function saveReview(edits){
 const item={jpeg:latest.jpeg,edits},rendered=await reviewRender(item);
 if(!await bridge.editPage.postMessage({count:pages,edits}))throw Error();
 displayReview(item,rendered);
}
const corners=(()=>{
 const main=$('#adjustStage'),surface=$('#surface'),handles=$('#handles'),display=$('#display'),erasing=false;
 let edits;
 ${cropControls}
 function toggle(open){
  ready=open;main.hidden=!open;$('#reviewPhoto').hidden=open;$('#reviewBottom').hidden=open;$('#applyCorners').hidden=!open;
  $('#back').setAttribute('aria-label',open?'取消调整':'返回拍摄');
  if(open)size();else{endDrag();display.width=display.height=1;edits=null}
 }
 window.addEventListener('resize',()=>{if(ready)size()});
 return {get open(){return ready},cancel:()=>toggle(false),async start(){
  lookPicker(false);edits={...latest.edits,crop:'manual',points:latest.edits.points.map(p=>p.slice())};
  await reviewRender(latest,true);toggle(true);
 },async save(){
  endDrag();if(!valid(edits.points))throw Error();await saveReview(edits);toggle(false);
 }};
})();
function closeReview(){
 if(corners.open)corners.cancel();
 review.hidden=true;reviewImage.removeAttribute('src');lookPicker(false);$('#captureError').hidden=true;
}
async function removePage(){
 const count=pages;
 let previous=null,rendered=null;
 if(count>1){
  const shot=await bridge.reviewPage.postMessage(count-2);if(!shot)throw Error();
  previous=shotData(shot.jpeg,shot.points,shot.mode,shot.edits);rendered=await reviewRender(previous);
 }
 if(!await bridge.removeLastPage.postMessage(count))throw Error();
 pages--;$('#count').textContent=pages;$('#fly').removeAttribute('src');
 if(previous)displayReview(previous,rendered);
 else{clearLast();$('#done').disabled=true}
}
$('#recent').onclick=()=>reviewAction(async()=>{
 $('#filters').hidden=true;
 if(!latest)throw Error();
 const rendered=await reviewRender(latest);displayReview(latest,rendered);
});
$('#back').onclick=()=>{
 if(busy)return;
 if(corners.open)corners.cancel();else{closeReview();freeze(450)}
};
$('#adjust').onclick=()=>reviewAction(corners.start);
$('#applyCorners').onclick=()=>reviewAction(corners.save);
$('#look').onclick=()=>{if(!busy)lookPicker(choices.hidden)};
for(const el of choices.children)el.onclick=()=>reviewAction(()=>saveReview({...latest.edits,mode:el.dataset.look}));
$('#rotate').onclick=()=>reviewAction(()=>{
 const e=latest.edits,points=e.points.map(([x,y])=>[y,1-x]);points.push(points.shift());
 return saveReview({...e,points,turns:(e.turns+3)%4});
});
$('#remove').onclick=()=>{if(!busy){lookPicker(false);showDialog(true)}};
$('#discard').onclick=()=>{
 $('#sheet').hidden=true;
 if(removing)reviewAction(removePage);else exit('cancel');
};
$('#keep').onclick=()=>{$('#sheet').hidden=true;reset()};
$('#shutter').onclick=()=>capture(false);$('#done').onclick=()=>exit('done');
window.addEventListener('resize',layout);video.addEventListener('resize',layout);
window.addEventListener('pagehide',release);document.addEventListener('visibilitychange',()=>{if(document.hidden){release();$('#shutter').disabled=true;$('#torch').disabled=true;}else if(!stream&&!closed)start()});
window.openScanner=()=>{
 if(!closed)return;
 closed=false;pages=0;latched=false;absent=0;holdUntil=0;auto=true;selectMode(defaultMode);
 clearLast();$('#captureError').hidden=true;$('#auto').classList.add('on');$('#count').textContent='';$('#autoText').textContent='自动快门';
 $('#done').disabled=$('#shutter').disabled=$('#torch').disabled=true;
 $('#sheet').hidden=$('#filters').hidden=true;edge.removeAttribute('points');
 requestAnimationFrame(start);
};
</script></body></html>`
}
