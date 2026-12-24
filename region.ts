// Draw on the displayed JPEG, never the uncropped source or the comparison image.
export function regionHTML(jpeg: string, turns: number) {
  return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
:root{color-scheme:light dark;--paper:#f4f5f7;--ink:#18191c;--line:#116b60}
@media(prefers-color-scheme:dark){:root{--paper:#090a0c;--ink:#f6f7f9;--line:#80dfcb}}
body{margin:0;background:var(--paper);color:var(--ink);font:14px -apple-system,sans-serif;overflow:hidden;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:none}
main{position:absolute;inset:10px 10px calc(51px + env(safe-area-inset-bottom));display:grid;place-items:center}
#page{position:relative;overflow:hidden;touch-action:none}img{position:absolute;left:50%;top:50%;pointer-events:none;transform:translate(-50%,-50%) rotate(${turns * 90}deg)}
#box{position:absolute;box-sizing:border-box;border:2px solid var(--line);box-shadow:0 0 0 1px white,0 0 0 3000px #0007;pointer-events:none}
footer{position:absolute;bottom:calc(16px + env(safe-area-inset-bottom));width:100%;text-align:center}
</style></head><body><main><div id="page"><img draggable="false"><div id="box" hidden></div></div></main>
<footer>拖动框选文字，重新拖动可重选</footer><script>
const main=document.querySelector('main'),photo=document.querySelector('img'),page=document.querySelector('#page'),box=document.querySelector('#box');
let start=null,selection=null;
function layout(){
 const w=photo.naturalWidth,h=photo.naturalHeight,swap=${turns % 2 !== 0};
 if(!w||!h)return;
 const scale=Math.min(main.clientWidth/(swap?h:w),main.clientHeight/(swap?w:h));
 photo.style.width=w*scale+'px';photo.style.height=h*scale+'px';
 page.style.width=(swap?h:w)*scale+'px';page.style.height=(swap?w:h)*scale+'px';
}
photo.onload=layout;photo.onerror=()=>document.querySelector('footer').textContent='无法显示当前页，请返回重试';
photo.src='data:image/jpeg;base64,${jpeg}';window.addEventListener('resize',layout);
const clamp=n=>Math.max(0,Math.min(1,n));
function point(e){
 const r=page.getBoundingClientRect();return {x:clamp((e.clientX-r.left)/r.width),y:clamp((e.clientY-r.top)/r.height),id:e.pointerId};
}
page.onpointerdown=e=>{
 if(start||!e.isPrimary)return;
 page.setPointerCapture(e.pointerId);start=point(e);selection=null;box.hidden=true;
};
page.onpointermove=e=>{
 if(start?.id!==e.pointerId)return;
 const end=point(e),x=Math.min(start.x,end.x),y=Math.min(start.y,end.y),width=Math.abs(start.x-end.x),height=Math.abs(start.y-end.y);
 if(width*page.clientWidth<5||height*page.clientHeight<5){selection=null;box.hidden=true;return}
 selection={x,y,width,height};box.hidden=false;
 Object.assign(box.style,{left:x*100+'%',top:y*100+'%',width:width*100+'%',height:height*100+'%'});
};
page.onpointerup=e=>{if(start?.id===e.pointerId){page.onpointermove(e);start=null}};
page.onlostpointercapture=page.onpointercancel=e=>{if(start?.id===e.pointerId){start=selection=null;box.hidden=true}};
window.selectedRegion=()=>!start&&selection&&selection.width*page.clientWidth>=5&&selection.height*page.clientHeight>=5?selection:null;
</script></body></html>`
}
