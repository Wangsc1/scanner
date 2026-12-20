import { detector } from './detect'
import type { Mode } from './editor'

export type Shot = { jpeg: Data, points: number[][] | null, mode: Mode }

export async function captureDocuments(): Promise<{ shots: Shot[], native: boolean }> {
  const shots: Shot[] = []
  let native = false, committed = false
  let web: WebViewController | undefined
  try {
    web = new WebViewController({ ephemeral: true, allowsInlineMediaPlayback: true,
      mediaTypesRequiringUserActionForPlayback: 'none', allowsAirPlayForMediaPlayback: false,
      allowsPictureInPictureMediaPlayback: false })
    await web.addScriptMessageHandler('shot', (item: { jpeg: string, points: number[][] | null, mode: Mode }) => {
      const jpeg = Data.fromBase64String(item.jpeg)
      if (!jpeg || !UIImage.fromData(jpeg)) throw new Error('照片读取失败')
      shots.push({ jpeg, points: item.points, mode: item.mode })
      return shots.length
    })
    await web.addScriptMessageHandler('exitCamera', (action: string) => {
      native = action === 'native'
      committed = native || action === 'done'
      web?.dismiss()
    })
    // The local document needs a secure origin for WebKit camera access. No URL is fetched.
    if (!await web.loadHTML(cameraHTML(), 'https://scanner.localhost/')) throw new Error('取景器不可用')
    await web.present({ fullscreen: true })
  } catch {
    if (!shots.length) native = true
    else committed = true
  } finally { web?.dispose() }
  return { shots: committed ? shots : [], native }
}

export function cameraHTML() {
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,user-scalable=no">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src blob: mediastream:; img-src data:; connect-src 'none'">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
body{margin:0;background:#050505;color:white;font:15px -apple-system,sans-serif;overflow:hidden;height:100dvh}button{color:white;border:1px solid #ffffff36;border-radius:26px;padding:11px 15px;font:inherit;background:#191b1bc4;-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);touch-action:manipulation}button:active{opacity:.6}button:disabled{opacity:.42}
main{position:absolute;inset:0;display:grid;place-items:center;overflow:hidden}#frame{position:absolute;width:100%;height:100%}video,svg{position:absolute;inset:0;width:100%;height:100%;display:block}svg{pointer-events:none}#edge{fill:#ffd42f50;stroke:#ffda4a;stroke-width:2;vector-effect:non-scaling-stroke;stroke-linejoin:round}
header,footer{position:absolute;left:0;right:0;display:flex;align-items:center;padding:0 16px}header{top:max(14px,env(safe-area-inset-top));justify-content:space-between}#cancel{font-size:29px;line-height:24px;width:46px;height:46px;padding:0}#native{font-size:13px}
footer{bottom:0;padding-bottom:max(18px,env(safe-area-inset-bottom));flex-direction:column;gap:18px;background:linear-gradient(transparent,#000a)}nav{display:flex;gap:4px;padding:4px;border-radius:26px;justify-content:center;background:#101313b8;-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px)}nav button{font-size:14px;font-weight:500;min-width:80px;padding:11px 12px;white-space:nowrap;background:transparent;border:0;backdrop-filter:none;-webkit-backdrop-filter:none}#auto,.on{color:#ffdc58}#auto{background:#ffffff19}#bottom{display:grid;grid-template-columns:1fr 86px 1fr;width:100%;align-items:center}#shutter{width:78px;height:78px;border:3px solid white;padding:4px;border-radius:50%;background:#0005;justify-self:center}#shutter:after{content:'';display:block;width:100%;height:100%;border-radius:50%;background:white}#done{justify-self:end;font-weight:600;background:#007d70;color:white;padding:12px 20px;border:0}#count{justify-self:start;background:#151717be;border-radius:16px;padding:7px 12px;font-variant-numeric:tabular-nums}#sheet{position:absolute;inset:0;display:grid;place-content:center;gap:14px;background:#000b;padding:30px;text-align:center;z-index:5}#sheet[hidden]{display:none}#sheet div{display:flex;gap:18px;justify-content:center}#sheet button{min-width:90px}#discard{color:#ff8c84}#filters{position:absolute;bottom:100%;display:flex;gap:5px;padding:8px;background:#101014db;border-radius:22px}#filters[hidden]{display:none}#filters button{font-size:14px;padding:9px 12px}#filters .on{background:#007d70;color:white}
@media(max-height:460px){footer{gap:4px;padding-bottom:6px}#shutter{width:53px;height:53px}nav button{padding:7px}}
</style></head><body>
<main><div id="frame"><video playsinline muted autoplay></video><svg viewBox="0 0 1000 1000" preserveAspectRatio="none"><polygon id="edge"/></svg></div></main>
<header><button id="cancel" aria-label="取消">×</button><button id="native">系统相机</button></header>
<footer><section id="filters" hidden><button data-mode="color" class="on">原图</button><button data-mode="hd">智能高清</button><button data-mode="gray">灰度</button><button data-mode="ink">黑白</button></section>
<nav><button id="torch" disabled>补光灯</button><button id="filter">滤镜</button><button id="auto">自动快门</button></nav>
<div id="bottom"><span id="count">0 页</span><button aria-label="拍照" id="shutter" disabled></button><button id="done" disabled>完成</button></div></footer>
<section id="sheet" hidden><span>放弃这次拍摄的所有新页面？</span><div><button id="keep">继续拍摄</button><button id="discard">放弃</button></div></section>
<script>
'use strict';
${detector}
const $=q=>document.querySelector(q),video=$('video'),edge=$('#edge'),small=document.createElement('canvas'),frame=$('#frame');
let epoch=0,stream,track,timer,watchdog,auto=true,lit=false,busy=false,closed=false,mode='color',pages=0;
let anchor=null,since=0,frames=0,latched=false,absent=0,holdUntil=0;
const bridge=window.webkit.messageHandlers;
const paused=()=>busy||closed||document.hidden||!$('#sheet').hidden||!$('#filters').hidden;
function reset(){anchor=null;frames=0;since=0}
function release(){
 epoch++;clearInterval(timer);clearTimeout(watchdog);reset();lit=false;$('#torch').classList.remove('on');$('#torch').textContent='补光灯';
 if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;track=null;video.srcObject=null;
}
async function exit(action){
 if(closed||busy)return;closed=true;release();await bridge.exitCamera.postMessage(action);
}
function fail(){
 if(closed)return;release();$('#shutter').disabled=true;$('#torch').disabled=true;edge.removeAttribute('points');

 if(!busy)exit('native');
}
function layout(){
 if(!video.videoWidth)return;
 const k=Math.min(innerWidth/video.videoWidth,innerHeight/video.videoHeight);
 frame.style.width=video.videoWidth*k+'px';frame.style.height=video.videoHeight*k+'px';reset();
}
function distance(a,b){return Math.max(...a.map(([x,y],i)=>Math.hypot(x-b[i][0],y-b[i][1])))}
function freeze(t){reset();holdUntil=performance.now()+t}
function check(){
 if(paused()||video.readyState<2||!video.videoWidth){reset();return}
 const now=performance.now(),p=locate(video,small,true);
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
async function capture(automatic){
 if(paused()||video.readyState<2)return;
 busy=true;$('#shutter').disabled=true;
 const full=document.createElement('canvas');
 try{
  const ratio=Math.min(1,2400/Math.max(video.videoWidth,video.videoHeight));
  full.width=Math.round(video.videoWidth*ratio);full.height=Math.round(video.videoHeight*ratio);
  full.getContext('2d').drawImage(video,0,0,full.width,full.height);
  const points=locate(full,small);
  if(automatic&&(!points||!anchor||distance(points,anchor)>.025)){return}
  const jpeg=full.toDataURL('image/jpeg',.95).split(',')[1];if(!jpeg)throw Error();
  pages=await bridge.shot.postMessage({jpeg,points,mode});latched=true;absent=0;
  $('#count').textContent=pages+' 页';$('#done').disabled=false;
 }catch{auto=false;$('#auto').textContent='手动快门';}
 finally{full.width=full.height=1;busy=false;$('#shutter').disabled=!track;freeze(900)}
}
async function start(){
 if(closed||document.hidden||stream)return;
 const request=++epoch;
 try{
  if(!navigator.mediaDevices?.getUserMedia)return fail();
  const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{exact:'environment'},width:{ideal:2560},height:{ideal:1920}}});
  if(request!==epoch||closed||document.hidden){media.getTracks().forEach(t=>t.stop());return}
  stream=media;track=media.getVideoTracks()[0];track.onended=()=>{if(!closed&&request===epoch&&stream)fail()};video.srcObject=media;
  watchdog=setTimeout(()=>{if(video.readyState<2)fail()},6500);
  await video.play();if(request!==epoch||!stream||closed)return;layout();
  $('#shutter').disabled=false;$('#torch').disabled=!track.getCapabilities?.().torch;
  timer=setInterval(check,145);
 }catch{if(request===epoch)fail()}
}
$('#torch').onclick=async()=>{if(!track)return;try{await track.applyConstraints({advanced:[{torch:!lit}]});lit=!lit;$('#torch').classList.toggle('on',lit);$('#torch').textContent=lit?'补光开':'补光灯';freeze(500)}catch{$('#torch').disabled=true}};
$('#auto').onclick=()=>{auto=!auto;$('#auto').textContent=auto?'自动快门':'手动快门';reset()};
$('#filter').onclick=()=>{reset();$('#filters').hidden=!$('#filters').hidden};
for(const el of document.querySelectorAll('[data-mode]'))el.onclick=()=>{
 mode=el.dataset.mode;$('#filter').textContent=mode==='color'?'滤镜':el.textContent;
 for(const b of document.querySelectorAll('[data-mode]'))b.classList.toggle('on',b===el);
 $('#filters').hidden=true;freeze(350);
};
$('#cancel').onclick=()=>{if(busy)return;if(!pages)exit('cancel');else $('#sheet').hidden=false};
$('#discard').onclick=()=>exit('cancel');$('#keep').onclick=()=>{$('#sheet').hidden=true;reset()};
$('#shutter').onclick=()=>capture(false);$('#done').onclick=()=>exit('done');$('#native').onclick=()=>exit('native');
window.addEventListener('resize',layout);video.addEventListener('resize',layout);
window.addEventListener('pagehide',release);document.addEventListener('visibilitychange',()=>{if(document.hidden){release();$('#shutter').disabled=true;$('#torch').disabled=true;}else if(!stream&&!closed)start()});
requestAnimationFrame(start);
</script></body></html>`
}
