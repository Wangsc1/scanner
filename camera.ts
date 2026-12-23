import { detector } from './detect'
import { cropControls, kernel, type Edits, type Mode } from './editor'

export const defaultScanMode: Mode = 'hd'
export const cameraLooks = [
  { mode: 'ink', title: '黑白' }, { mode: 'gray', title: '灰度' },
  { mode: 'hd', title: '彩色' }, { mode: 'color', title: '照片' }
] as const

const flashModes = [
  { mode: 'auto', title: '自动' }, { mode: 'on', title: '打开' }, { mode: 'off', title: '关闭' }
] as const

function flashIcon(mode: typeof flashModes[number]['mode']) {
  const bolt = '<path d="M14.4 1.4 5 13.1h6.3L8.7 22.5 18.5 10h-6.4Z"/>'
  const auto = '<path fill-rule="evenodd" d="M22.8 18.4a5.1 5.1 0 1 1-10.2 0 5.1 5.1 0 0 1 10.2 0M14.7 21.3h1.4l.5-1.5h2.2l.5 1.5h1.4l-2.2-6h-1.6Zm2.3-2.6.7-2.1.7 2.1Z"/>'
  const off = '<path d="M2.5 4 20 21.5" fill="none" stroke="currentColor" stroke-width="1.7"/>'
  const parts = mode === 'off'
    ? '<path d="m9 8.3 5.4-6.9-2.3 8.6h6.4l-3.1 4M6.3 11.4 5 13.1h6.3l-2.6 9.4 4.1-5.3Z"/>' + off
    : bolt + (mode === 'auto' ? auto : '')
  return `<svg aria-hidden="true" viewBox="0 0 24 24" class="boltIcon bolt-${mode}">${parts}</svg>`
}

export type Shot = { jpeg: Data, points: number[][] | null, mode: Mode, edits?: Edits }

export type ReviewBar = { adjusting: boolean, mode: Mode, compact: boolean }
type ReviewListener = (bar: ReviewBar | null) => void

type PageRef = { sessionId: number, count: number, index: number, pageId: number }
type Mutation = PageRef & { token: number }
type Receipt = { token: number, status: 'saved' | 'limit' | 'failed' }
type Session = {
  review?: ReviewListener
  id: number
  shots: (Shot & { id: number, bytes: number })[]
  bytes: number
  maxBytes: number
  receipt: Receipt
  exitId: number
  action?: string
  dismiss?: () => void
}

let finder: WebViewController | undefined
let session: Session | undefined
let nextSession = 0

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
  const active = (id: number) => web === finder && session && !session.action && session.id === id ? session : null
  function matches(s: Session, ref: PageRef) {
    return ref.count === s.shots.length && Number.isInteger(ref.index) && s.shots[ref.index]?.id === ref.pageId && ref.pageId > 0
  }
  // The WebView serializes writes. A single receipt suffices until it acknowledges
  // the result and sends the next token. Never identify a page by its index alone.
  function write<T extends Mutation>(name: string, apply: (s: Session, item: T) => Receipt['status']) {
    return web.addScriptMessageHandler(name, (item: T) => {
      const s = active(item.sessionId)
      if (!s || item.token !== s.receipt.token + 1) return null
      if (name === 'shot' ? item.count !== s.shots.length || item.index !== item.count : !matches(s, item)) return null
      s.receipt = { token: item.token, status: 'failed' }
      s.receipt.status = apply(s, item)
      return s.receipt
    })
  }
  await web.addScriptMessageHandler('receipt', ({ sessionId, token, exitId }: { sessionId: number, token: number, exitId?: number }) => {
    const s = active(sessionId)
    if (!s) return null
    // Invalidate a timed-out dismissal before telling the finder it can resume.
    if (exitId !== undefined && exitId > s.exitId) s.exitId = exitId
    // Fence a request that never arrived, so late delivery cannot commit it.
    if (token === s.receipt.token + 1) s.receipt = { token, status: 'failed' }
    return token === s.receipt.token ? s.receipt : null
  })
  function store(s: Session, item: Mutation & { jpeg: string, points: number[][] | null, mode: Mode }): Receipt['status'] {
    const jpeg = Data.fromBase64String(item.jpeg)
    if (!jpeg) return 'failed'
    const bytes = jpeg.size ?? Math.floor(item.jpeg.replace(/=+$/, '').length * 3 / 4)
    const total = s.bytes - (s.shots[item.index]?.bytes ?? 0) + bytes
    if (total > s.maxBytes) return 'limit'
    if (!UIImage.fromData(jpeg)) return 'failed'
    s.shots[item.index] = { id: item.token, bytes, jpeg, points: item.points, mode: item.mode }
    s.bytes = total
    return 'saved'
  }
  await write('shot', store)
  await write('replacePage', store)
  await web.addScriptMessageHandler('reviewPage', (ref: PageRef) => {
    const s = active(ref.sessionId)
    if (!s || !matches(s, ref)) return null
    const item = s.shots[ref.index]
    return { jpeg: item.jpeg.toBase64String(), points: item.points, mode: item.mode, edits: item.edits ?? null }
  })
  await write('editPage', (s, { index, edits }: Mutation & { edits: Edits }) => {
    if (!['color', 'hd', 'gray', 'ink'].includes(edits.mode) || !Number.isInteger(edits.turns) || edits.turns < 0 || edits.turns > 3) return 'failed'
    if (edits.points.length !== 4 || edits.points.some(p => p.length !== 2 || p.some(x => !Number.isFinite(x) || x < 0 || x > 1))) return 'failed'
    s.shots[index].edits = edits
    return 'saved'
  })
  await write('removePage', (s, { index }) => {
    s.bytes -= s.shots[index].bytes
    s.shots.splice(index, 1)
    return 'saved'
  })
  await web.addScriptMessageHandler('reviewBar', (bar: ReviewBar | null) => {
    if (!session?.review || session.action || web !== finder) return false
    session.review(bar)
    return true
  })
  await web.addScriptMessageHandler('exitCamera', ({ sessionId, action, token, exitId }: { sessionId: number, action: string, token: number, exitId: number }) => {
    const s = active(sessionId)
    if (!s?.dismiss || !Number.isInteger(exitId) || exitId <= s.exitId) return false
    // Only Done may reconcile a missing last write when both replies were lost.
    if (token !== s.receipt.token && !(action === 'done' && token === s.receipt.token + 1)) return false
    s.exitId = exitId
    s.action = action
    try { s.dismiss() } catch { s.action = undefined; return false }
    return true
  })
  // Keep the isolated local document, never a live camera stream, between scans in this run.
  if (!await web.loadHTML(cameraHTML(), 'https://scanner.localhost/')) throw new Error('取景器不可用')
  return web
}

export type MountFinder = (dismiss: () => void, review?: ReviewListener) => void

export async function captureDocuments(present: (web: WebViewController, mount: MountFinder) => Promise<void>, maxBytes: number = 64 * 1024 * 1024) {
  const current: Session = { id: ++nextSession, shots: [], bytes: 0, maxBytes, exitId: 0, receipt: { token: 0, status: 'failed' } }
  session = current
  try {
    const web = await openFinder()
    await present(web, (dismiss, review) => {
      if (session !== current || current.dismiss) return
      current.review = review
      current.dismiss = dismiss
      web.evaluateJavaScript(`window.openScanner(${current.id}); return true`).catch(() => {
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src blob: mediastream:; img-src data:; worker-src blob:; connect-src 'none'">
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
body{--paper:#f4f5f7;--ink:#18191c;--lens:#f4f5f7bf;--rimline:#161b2326;--shade:#f4f5f7a8;--label-shadow:#fff9;color-scheme:light dark}
@media(prefers-color-scheme:dark){body{--paper:#090a0c;--ink:#f6f7f9;--lens:#16181d80;--rimline:#ffffff54;--shade:#0007;--label-shadow:#000}}
body{margin:0;background:var(--paper);color:var(--ink);font:15px -apple-system,sans-serif;overflow:hidden;height:100dvh;overscroll-behavior:none}
button{border:none;background:none;padding:0;color:inherit;font:inherit;touch-action:manipulation;cursor:pointer}
button:active{opacity:.68}button:disabled{opacity:.48}[hidden]{display:none!important}
main,#frame,video,#startup,#outline{position:absolute;inset:0;width:100%;height:100%;overflow:hidden}video{object-fit:cover}#startup{background:var(--paper);pointer-events:none}#outline{pointer-events:none}
/* Cover the viewfinder with a centered photo. The outline shares the same transform. */
#frame{inset:auto;left:50%;top:50%;transform:translate(-50%,-50%);width:max(100vw,75dvh);height:max(133.333333vw,100dvh)}
@media(orientation:landscape){#frame{width:max(100vw,133.333333dvh);height:max(75vw,100dvh)}}
#edge{fill:#ffd32942;stroke:#ffda4a;stroke-width:2;vector-effect:non-scaling-stroke;stroke-linejoin:round}
header,footer{position:absolute;left:0;right:0;display:flex;align-items:center;padding:0 max(16px,env(safe-area-inset-left))}
header{top:max(14px,env(safe-area-inset-top));justify-content:space-between;z-index:2}
.round{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;border:1px solid var(--rimline);background:linear-gradient(145deg,#ffffff17,transparent 58%),var(--lens);box-shadow:inset 0 1px 1px #fff3,0 3px 12px #0002;-webkit-backdrop-filter:blur(16px) saturate(135%);backdrop-filter:blur(16px) saturate(135%)}
button svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
#done{background:linear-gradient(145deg,#ffe183,#ffcc32);color:#18191c;border-color:#ffdc5f}#done svg{stroke-width:2.4}
footer{bottom:0;padding-bottom:env(safe-area-inset-bottom);flex-direction:column;gap:17px;padding-top:32px;background:linear-gradient(transparent,var(--shade) 52%,var(--lens))}
nav{display:flex;gap:clamp(16px,5vw,25px);justify-content:center}nav button{display:flex;align-items:center;flex-direction:column;gap:7px;min-width:58px;font-size:12px;font-weight:600;white-space:nowrap;text-shadow:0 1px 6px var(--label-shadow)}
nav .round{width:50px;height:50px;position:relative}nav button.on .round{border-color:#ffffff8c;box-shadow:inset 0 1px 1px #fff5,0 3px 12px #0003}#torch.on .round{color:#ffdc58;background:#242628d9}
#auto:not(.on) .autoBadge,#auto.on .lowerCorner{display:none}
#auto svg{overflow:visible}
#bottom{position:relative;width:100%;display:grid;place-items:center;height:80px}
#shutter{width:80px;height:80px;border:3px solid var(--ink);padding:4px;border-radius:50%;background:var(--lens)}#shutter:after{content:'';display:block;width:100%;height:100%;border-radius:50%;background:var(--ink)}#shutter:active:after{transform:scale(.91)}
#recent{position:absolute;left:6px;bottom:7px;width:50px;height:64px;color:white;background:#111b;border:1.5px solid white;border-radius:7px;box-shadow:0 2px 8px #0005}#recent img{width:100%;height:100%;object-fit:contain;display:block;border-radius:6px}#count:empty{display:none}#count{position:absolute;top:-7px;right:-8px;min-width:21px;padding:0 5px;border-radius:12px;color:#161616;background:#ffda4a;font-size:12px;font-weight:600;line-height:21px}
#recent img:not([src]),#recent img[src]+span{display:none}
#captureError{position:absolute;top:calc(env(safe-area-inset-top) + 70px);left:50%;transform:translateX(-50%);width:max-content;max-width:85vw;border-radius:14px;padding:10px 14px;background:#151515e6;color:white;font-size:14px;z-index:2;pointer-events:none}
#fly{position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;object-fit:contain;transform-origin:top left}
#review{position:absolute;inset:0;z-index:3;isolation:isolate;contain:layout paint;display:grid;grid-template-rows:auto minmax(0,1fr) auto;gap:12px;background:var(--paper);color:var(--ink);padding:max(12px,env(safe-area-inset-top)) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);--glass:#ffffffad;--rim:#ffffffee;--shadow:#13192220;--line:#11162422;--glint:#ffffffbf;--active:#50556119;--menu:#f8f9fbee;--solid:#f5f5f7}
body.reviewing>main,body.reviewing>header,body.reviewing>footer,body.reviewing>#fly{visibility:hidden}
#review.nativeBar #reviewTop,#review.nativeBar #reviewTools,#review.nativeBar #reviewChoices{visibility:hidden;pointer-events:none}
#reviewPhoto{position:relative;min-width:0;min-height:0;isolation:isolate;overflow:hidden}
#review img{will-change:transform;position:absolute;inset:0;height:100%;width:100%;object-fit:contain;display:block;transform-origin:50% 50%}
#reviewTop{display:flex;justify-content:space-between;align-items:center;padding:0 16px;z-index:1}
#reviewTools,#reviewChoices,#back,#retake,#applyCorners{border-radius:40px;background:linear-gradient(145deg,var(--glint),transparent 38%,transparent 68%,var(--glass)),var(--glass);-webkit-backdrop-filter:blur(12px) saturate(145%);backdrop-filter:blur(12px) saturate(145%);box-shadow:0 7px 22px -6px var(--shadow),0 1px 3px var(--shadow),inset 0 1px 1px var(--rim),inset 1px 0 1px var(--glint),inset -1px -1px 1px var(--line),inset 0 -2px 3px var(--glint)}
#retake{padding:0 16px;height:44px;font-size:17px;font-weight:600}
#reviewPhoto{touch-action:none}#reviewPhoto img{pointer-events:none;-webkit-user-drag:none}
#review.fullscreen{display:block;padding:0;background:var(--paper)}
#review.fullscreen #reviewPhoto{position:absolute;inset:0}
#review.fullscreen #reviewTop,#review.fullscreen #reviewBottom{display:none}
#pageDots{position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);white-space:nowrap;display:flex;gap:5px;padding:4px 7px;border-radius:20px;background:var(--glass);box-shadow:0 1px 4px var(--shadow);pointer-events:none}
#pageDots i{width:5px;height:5px;border-radius:50%;background:currentColor;opacity:.24}#pageDots .current{opacity:1}
#review button{transition:transform .19s cubic-bezier(.15,.83,.3,1.3),background-color .15s,opacity .14s}
#review button:active{opacity:1;transform:scale(.96);background-color:var(--active)}
#reviewBottom{position:relative;justify-self:center;max-width:100%;z-index:2}
#reviewTools{display:flex;gap:2px;padding:5px 10px}
#reviewTools button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;width:clamp(54px,16vw,76px);height:60px;font-size:12px;font-weight:600;border-radius:28px}
#reviewTools button[aria-expanded=true],#reviewChoices button.on{background:var(--active)}
#reviewChoices{position:absolute;left:2px;bottom:calc(100% + 10px);display:grid;width:192px;padding:6px;border-radius:25px;transform-origin:46% 100%;background-color:var(--menu);z-index:2;max-height:calc(100dvh - 112px);overflow-y:auto}
#reviewChoices button{display:flex;align-items:center;gap:11px;padding:0 14px;min-height:44px;font-size:16px;text-align:left;border-radius:17px}
#reviewChoices button:before{content:'';width:12px;height:6px;border:solid currentColor;border-width:0 0 2px 2px;transform:translateY(-2px) rotate(-45deg);visibility:hidden}
#reviewChoices .on:before{visibility:visible}
#back,#applyCorners{display:grid;place-items:center;width:44px;height:44px}
#applyCorners{background-color:#ffcc32;background-image:linear-gradient(145deg,#ffe68a88,transparent 54%);color:#18191c;--rim:#ffe180;--glint:#ffe9997a}
#applyCorners svg{stroke-width:2.5}
#back .cancel,#review.adjusting #back .arrow{display:none}#review.adjusting #back .cancel{display:block}
#review.adjusting{grid-template-rows:auto minmax(0,1fr);background:var(--paper)}
@media(orientation:portrait){
 #review.adjusting{padding-inline:0;gap:0}
 #review.adjusting #adjustStage{position:absolute;inset:0;top:max(max(12px,env(safe-area-inset-top)) + 52px,50dvh - 66.666667vw);bottom:auto;height:min(133.333333vw,100dvh - max(12px,env(safe-area-inset-top)) - 52px - env(safe-area-inset-bottom))}
}
#adjustStage{position:relative;display:grid;place-items:center;touch-action:none;min-height:0}
#surface{position:absolute;touch-action:none}#display,#handles{display:block;width:100%;height:100%}#handles{position:absolute;inset:0;overflow:visible}
#handles path{fill:#0004}
#loupe{position:fixed;pointer-events:none;z-index:4;border-radius:50%;box-shadow:0 0 0 2px white,0 4px 14px #0003}
#review[aria-busy=true] #adjustStage{pointer-events:none}#captureError{z-index:4}
@media(prefers-color-scheme:dark){#review{--glass:#24262bd9;--glint:#ffffff24;--rim:#ffffff61;--shadow:#0008;--line:#ffffff2e;--active:#ffffff20;--menu:#232427ec;--solid:#242428}}
@media(max-height:460px){#review{gap:4px;padding-top:5px}#reviewTools button{height:45px;gap:1px;width:54px}#reviewTools button svg{width:20px;height:20px}#reviewChoices{bottom:calc(100% + 5px)}}
@media(orientation:landscape) and (min-width:540px){#reviewChoices{left:auto;right:60%;width:174px;transform-origin:80% 100%}}
@media(prefers-reduced-motion:no-preference){#shutter:after,nav .round{transition:transform .14s ease-out}nav button:active .round{transform:scale(.94)}}
@media(prefers-reduced-motion:reduce){#review button{transition:none}#review button:active,#shutter:active:after{transform:none}}
@media(prefers-reduced-transparency:reduce){#reviewTools,#reviewChoices,#back{background:var(--solid);-webkit-backdrop-filter:none;backdrop-filter:none}}
#sheet{position:absolute;inset:0;display:grid;place-content:center;background:#0006;padding:22px;z-index:5}
#sheet article{background:#fafafaf2;color:#141414;border-radius:26px;padding:20px;min-width:min(300px,85vw);-webkit-backdrop-filter:blur(24px);backdrop-filter:blur(24px)}
#sheet strong{font-size:18px}#question{display:block;color:#575757;font-size:14px;margin:6px 0 18px}#sheet div{display:flex;gap:10px}#sheet button{flex:1;background:#0000000c;border-radius:22px;font-weight:600;min-height:44px}#discard{color:#cb342c}
@media(prefers-color-scheme:dark){#sheet article{background:#242424f2;color:white}#question{color:#ccc}#sheet button{background:#ffffff14}#discard{color:#ff857c}}
.shootMenu{position:absolute;bottom:calc(100% - 23px);display:grid;gap:2px;padding:6px;background:#25252bd4;color:white;border:1px solid #fff3;border-radius:24px;width:min(246px,88vw);box-shadow:0 7px 22px #0003;-webkit-backdrop-filter:blur(19px) saturate(165%);backdrop-filter:blur(19px) saturate(165%)}
.shootMenu button{display:flex;align-items:center;text-align:left;gap:14px;font-size:16px;min-height:44px;padding:0 17px;border-radius:17px;white-space:nowrap}.shootMenu .on{background:#ffffff1a}
.shootMenu button:before{content:'';width:12px;height:6px;border:solid currentColor;border-width:0 0 2px 2px;transform:translateY(-2px) rotate(-45deg);visibility:hidden}.shootMenu .on:before{visibility:visible}
@media(max-height:460px){.shootMenu{display:flex;justify-content:center;bottom:100%;width:auto;padding:4px}.shootMenu button{font-size:14px;padding:0 10px;gap:0}.shootMenu button:before{display:none}.shootMenu .on{color:#ffdc58}}
@media(max-height:460px){footer{gap:4px;padding-top:5px}#bottom{height:60px}#shutter{width:55px;height:55px}nav .round{width:42px;height:42px}nav button{gap:3px}#recent{width:40px;height:50px}}
button .boltIcon{display:block;width:21px;height:21px;flex:none;fill:currentColor;stroke:none}
#torch .boltIcon{display:none;width:26px;height:26px}
#torch[data-flash-mode="auto"] .bolt-auto,#torch[data-flash-mode="on"] .bolt-on,#torch[data-flash-mode="off"] .bolt-off{display:block}
#flashChoices:not([hidden])~nav .round{visibility:hidden}
#flashChoices{z-index:3;left:clamp(10px,calc(50% - 103px),100% - 260px);bottom:calc(100% - 85px);width:min(250px,100% - 20px);padding:10px 6px;gap:0;border:0;border-radius:33px;color:#fff;background:linear-gradient(145deg,#ffffff12,transparent 58%,#ffffff0d),#2f2c29cc;box-shadow:0 6px 24px #0003,inset 0 1px 1px #ffffff42,inset 0 -1px 1px #ffffff21,0 0 0 .5px #0004;-webkit-backdrop-filter:blur(32px) saturate(155%);backdrop-filter:blur(32px) saturate(155%);transform-origin:12% 100%}
#flashTitle{display:flex;align-items:center;height:34px;padding-left:37px;font-size:13px;font-weight:500;color:#ffffff91}
#flashChoices button{position:relative;min-height:44px;padding:0 18px 0 38px;gap:14px;font-size:17px;font-weight:400;color:white;border-radius:18px}
#flashChoices .on{background:#ffffff16;font-weight:600}
#flashChoices button:active{background:#ffffff20;opacity:1}
#flashChoices button:before{display:block;position:absolute;left:16px;top:18px;width:10px;height:5px;border-width:0 0 1.8px 1.8px;transform:rotate(-51deg)}
@media(max-height:460px){#flashChoices{display:grid;bottom:calc(100% - 48px);left:calc(50% - 125px);padding-block:5px;border-radius:25px}#flashTitle{height:25px}}
@media(max-height:292px){#flashChoices{max-height:calc(100dvh - 106px);overflow-y:auto}}
@media(prefers-reduced-transparency:reduce){#flashChoices,.shootMenu{background:#26282d;-webkit-backdrop-filter:none;backdrop-filter:none}.round:not(#done):not(#torch.on .round){background:var(--paper);-webkit-backdrop-filter:none;backdrop-filter:none}}
</style></head><body>
<main><div id="frame"><video playsinline muted autoplay></video><canvas id="startup" hidden></canvas><svg id="outline" viewBox="0 0 1000 1000" preserveAspectRatio="none"><polygon id="edge"/></svg></div></main>
<header><button id="cancel" class="round" aria-label="取消"><svg viewBox="0 0 24 24"><path d="M5 5l14 14M19 5L5 19"/></svg></button>
<button id="done" class="round" aria-label="完成" hidden disabled><svg viewBox="0 0 24 24"><path d="M4 13l6 6L21 5"/></svg></button></header>
<footer><section id="flashChoices" class="shootMenu" role="menu" aria-labelledby="flashTitle" hidden>
 <div id="flashTitle">闪光灯模式</div>
 ${flashModes.map(({ mode, title }) => `<button role="menuitemradio" data-flash="${mode}">${flashIcon(mode)}${title}</button>`).join('')}
</section>
<section id="filters" class="shootMenu" hidden>${cameraLooks.map(item => `<button data-mode="${item.mode}">${item.title}</button>`).join('')}</section>
<nav>
<button id="torch" aria-haspopup="menu" aria-controls="flashChoices" aria-expanded="false" data-flash-mode="off" disabled><span class="round">${flashModes.map(({ mode }) => flashIcon(mode)).join('')}</span><span id="torchText">闪光灯</span></button>
<button id="filter"><span class="round"><svg viewBox="0 0 24 24"><circle cx="12" cy="7.8" r="5.6"/><circle cx="7.8" cy="15.6" r="5.6"/><circle cx="16.2" cy="15.6" r="5.6"/></svg></span><span id="filterText">滤镜</span></button>
<button id="auto" class="on"><span class="round"><svg viewBox="0 0 24 24" aria-hidden="true">
 <path d="M3 8V5q0-2 2-2h3M16 3h3q2 0 2 2v3M3 16v3q0 2 2 2h3"/><path class="lowerCorner" d="M16 21h3q2 0 2-2v-3"/>
 <circle cx="12" cy="12" r="5"/>
 <g class="autoBadge" transform="translate(18.8 18.6)">
  <circle r="5.4" fill="white" stroke="#282828" stroke-width="1"/>
  <path d="M-2.25 2.45 0-2.65 2.25 2.45M-1.42 .65H1.42" stroke="#282828" stroke-width="1.15"/>
 </g>
</svg></span><span id="autoText">快门</span></button>
</nav>
<div id="bottom"><button id="recent" aria-label="查看最近一页" hidden><img alt=""><span>查看</span><span id="count"></span></button><button aria-label="拍照" id="shutter" disabled></button></div></footer>
<div id="captureError" role="alert" hidden></div>
<img id="fly" alt=""><section id="review" hidden>
 <div id="reviewTop">
  <button id="back" aria-label="返回拍摄"><svg viewBox="0 0 24 24"><path class="arrow" d="M15 4 7 12l8 8"/><path class="cancel" d="M5 5l14 14M19 5L5 19"/></svg></button>
  <button id="retake">重拍</button>
  <button id="applyCorners" aria-label="完成" hidden><svg viewBox="0 0 24 24"><path d="M4 13l6 6L20 5"/></svg></button>
 </div>
 <div id="reviewPhoto"><img draggable="false" alt="最近一页"></div>
 <div id="adjustStage" hidden><div id="surface"><canvas id="display"></canvas><svg id="handles"></svg></div></div>
 <canvas id="loupe" aria-hidden="true" hidden></canvas>
 <div id="reviewBottom">
  <div id="pageDots" hidden></div>
  <div id="reviewChoices" hidden>${cameraLooks.map(item => `<button data-look="${item.mode}">${item.title}</button>`).join('')}</div>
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
let anchor=null,since=0,frames=0,latched=false,absent=0,holdUntil=0,flashMisses=0;
const flashLimit=2,flashHint='补光后未能对准，请按快门手动拍摄，或移开纸张后再试。';
let sessionId=0,token=0,exitSequence=0,exitPending=false,pageIds=[],uncertain=false,interruption=null;
const bridge=window.webkit.messageHandlers;
async function requestHost(name,body){
 let timeout;
 try{
  const deadline=new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error()),10000)});
  return await Promise.race([bridge[name].postMessage(body),deadline]);
 }finally{clearTimeout(timeout)}
}
const paused=(watchRemoval=false)=>busy||uncertain||exitPending||switchingLight||!flashChoices.hidden||closed||document.hidden||!$('#sheet').hidden||!$('#filters').hidden||(!watchRemoval&&!review.hidden);
function reset(){anchor=null;frames=0;since=0}
function clearSamples(){
 for(const c of [sample,small,$('#loupe')])c.width=c.height=1;
}
function release(){
 cancelLight?.();cancelLight=null;
 stopStartup();clearSamples();
 epoch++;starting=false;clearInterval(timer);clearTimeout(watchdog);reset();lit=false;switchingLight=false;flashMenu(false);lightUI();
 if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;track=null;video.srcObject=null;
}
async function exit(action){
 if(closed||busy)return;
 const id=sessionId,exitId=++exitSequence;
 exitPending=closed=true;release();$('#shutter').disabled=torch.disabled=true;
 try{
  if(!await requestHost('exitCamera',{sessionId:id,action,token,exitId}))throw Error();
  if(id===sessionId)clearLast();
 }catch{
  if(id!==sessionId)return;
  // A lost reply can also mean the host has already dismissed this WebView.
  let live;
  try{live=await requestHost('receipt',{sessionId:id,token,exitId})}catch{}
  if(id!==sessionId)return;
  if(live===null){clearLast();return}
  // With neither reply, allow an exit retry but no camera or review writes.
  exitPending=!live;closed=false;
  captureError(action==='done'?'未能完成，请再次点右上角完成。':'退出未确认，请重试。');
  if(live&&(action==='done'||action==='cancel'))start();
 }
}
function fail(reason){
 if(closed)return;release();$('#shutter').disabled=true;$('#torch').disabled=true;edge.removeAttribute('points');
 const action=reason==='NotAllowedError'||reason==='SecurityError'?'denied':'native';
 if(busy)interruption=action;
 else if(review.hidden||action==='denied')exit(action);
}
function finishBusy(delay){
 busy=false;freeze(delay);
 const interrupted=interruption;interruption=null;
 if(uncertain){
  // Neither the write nor the receipt could be confirmed. Only the native
  // session is authoritative; never write again using the old page order.
  release();clearLast();retaking=false;shutterUI();
  $('#shutter').disabled=torch.disabled=true;$('#done').hidden=$('#done').disabled=false;
  captureError('无法核对拍摄页，请点右上角完成，返回后核对已收录的页面。');
 }else if(interrupted==='denied')exit('denied');
 else if(interrupted)start();
}
const sample=document.createElement('canvas');
function layout(){reset();edge.removeAttribute('points')}
// Match object-fit:cover for both the yellow outline and the captured pixels.
function drawVisible(canvas,limit){
 const w=video.videoWidth,h=video.videoHeight,r=innerWidth<=innerHeight?3/4:4/3;
 const sw=Math.min(w,h*r),sh=Math.min(h,w/r),k=Math.min(1,limit/Math.max(sw,sh));
 const W=Math.max(1,Math.round(sw*k)),H=Math.max(1,Math.round(sh*k));
 if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H}
 canvas.getContext('2d',{willReadFrequently:canvas!==startup}).drawImage(video,(w-sw)/2,(h-sh)/2,sw,sh,0,0,W,H);
}
// WebKit can fit its video layer before switching to cover. Show live frames
// in the final framing while it negotiates, without delaying the shutter.
const startup=$('#startup'),probe=document.createElement('canvas');
probe.width=probe.height=48;
let startupFrame=0;
function stopStartup(){
 cancelAnimationFrame(startupFrame);startupFrame=0;
 startup.hidden=true;startup.style.transform='';startup.width=startup.height=1;
 probe.getContext('2d').clearRect(0,0,48,48);
}
function startupScale(){
 // Only accept a uniform matte on all four sides with matching transitions.
 // Do not infer a crop merely from a dark scene. This never changes the JPEG.
 const ctx=probe.getContext('2d',{willReadFrequently:true});
 ctx.drawImage(startup,0,0,48,48);
 const rgb=ctx.getImageData(0,0,48,48).data;
 const at=(x,y)=>4*(y*48+x);
 const ref=at(1,1);
 if(Math.max(rgb[ref],rgb[ref+1],rgb[ref+2])>40)return 1;
 const diff=i=>Math.max(Math.abs(rgb[i]-rgb[ref]),Math.abs(rgb[i+1]-rgb[ref+1]),Math.abs(rgb[i+2]-rgb[ref+2]));
 let inset=0;
 for(let side=0;side<4;side++){
  const atSide=(u,v)=>side===0?at(u,v):side===1?at(u,47-v):side===2?at(v,u):at(47-v,u);
  let found=0;
  for(let v=1;v<=9;v++){
   let hits=0;
   for(let u=10;u<39;u+=2)if(diff(atSide(u,v))>14)hits++;
   if(hits>=12){found=v;break}
   if(hits>1)return 1;
  }
  if(found<3||(side&&inset!==found))return 1;
  inset=found;
 }
 return (48-2*inset)/48;
}
function startPreview(request){
 stopStartup();startup.hidden=false;
 let width=0,height=0,stableSince=0,lastPaint=-Infinity,clean=0;
 const limit=Math.min(1600,Math.ceil(Math.max(innerWidth,innerHeight)*devicePixelRatio));
 function paint(){
  if(request!==epoch||closed||!stream)return;
  const now=performance.now();
  if(video.readyState>=2&&video.videoWidth&&video.videoHeight){
   if(width!==video.videoWidth||height!==video.videoHeight){
    width=video.videoWidth;height=video.videoHeight;stableSince=now;lastPaint=-Infinity;clean=0;
   }
   if(now-stableSince>=700&&(clean>=3||now-stableSince>=1400)){stopStartup();return}
   if(now-lastPaint>=25){
    try{
     drawVisible(startup,limit);
     if(clean<3){
      const scale=startupScale();
      clean=scale===1?clean+1:0;
      startup.style.transform=scale===1?'':'scale('+(1/scale)+')';
     }
    }catch{stopStartup();return}
    lastPaint=now;
   }
  }
  startupFrame=requestAnimationFrame(paint);
 }
 startupFrame=requestAnimationFrame(paint);
}
function reviewPixels(source,edits,limit,img,cache,key){
 const clamp=(n,m)=>Math.max(0,Math.min(n,m));
 ${kernel}
 if(img)orient();
 if(!cache)return rectify(limit);
 if(cache.key!==key){cache.pixels=geometry(limit);cache.key=key}
 const base=cache.pixels,pixels=new ImageData(new Uint8ClampedArray(base.data),base.width,base.height);
 enhance(pixels.data,pixels.width,pixels.height,edits.mode,edits.strength??.65);
 return pixels;
}
function showResult(full,points,mode){
 const source=document.createElement('canvas'),out=document.createElement('canvas');
 const scale=Math.min(1,1000/Math.max(full.width,full.height));
 source.width=Math.max(1,Math.round(full.width*scale));source.height=Math.max(1,Math.round(full.height*scale));
 source.getContext('2d',{willReadFrequently:true}).drawImage(full,0,0,source.width,source.height);
 const edits={points:points||[[0,0],[1,0],[1,1],[0,1]],crop:points?'auto':'checked',mode,turns:0};
 const pixels=reviewPixels(source,edits,960);out.width=pixels.width;out.height=pixels.height;out.getContext('2d').putImageData(pixels,0,0);
 const url=out.toDataURL('image/jpeg',.88),recent=$('#recent'),fly=$('#fly');
 if(url==='data:,')throw Error();
 $('#recent img').style.transform='';$('#recent img').src=fly.src=url;recent.hidden=false;
 if(fly.animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  const box=recent.getBoundingClientRect(),width=innerWidth*.76,height=innerHeight*.65;
  fly.style.width=width+'px';fly.style.height=height+'px';
  const start='translate('+(innerWidth-width)/2+'px,'+(innerHeight-height)/2+'px)';
  fly.animate([{opacity:.95,transform:start},{opacity:.95,transform:start,offset:.24},{opacity:.35,transform:'translate('+box.x+'px,'+box.y+'px) scale('+Math.min(box.width/width,box.height/height)+')'}],{duration:420,easing:'ease-out'});
 }
 source.width=out.width=1;
}
function clearPreview(){
 closeReview();releasePreview();
 for(const el of document.querySelectorAll('#recent img,#fly'))el.removeAttribute('src');
}
function clearLast(){
 clearPreview();clearSamples();latest=null;$('#recent').hidden=$('#done').hidden=true;
}
function distance(a,b){return Math.max(...a.map(([x,y],i)=>Math.hypot(x-b[i][0],y-b[i][1])))}
function freeze(t){reset();holdUntil=performance.now()+t}
function check(){
 // While reviewing, only watch for the same sustained paper-out signal.
 // Do not arm a capture or keep sampling once the duplicate latch clears.
 const watching=latched&&!review.hidden;
 if(paused(watching)||video.readyState<2||!video.videoWidth){reset();return}
 if(!frame.clientWidth||!frame.clientHeight)return;
 drawVisible(sample,320);
 const now=performance.now(),p=paperCorners(sample.getContext('2d').getImageData(0,0,sample.width,sample.height).data,sample.width,sample.height,true);
 if(p)edge.setAttribute('points',p.map(([x,y])=>[x*1000,y*1000]).join(' '));else edge.removeAttribute('points');
 if(!p){
  if(++absent>=5){
   if(flashMisses&&$('#captureError').textContent===flashHint)$('#captureError').hidden=true;
   latched=false;flashMisses=0;
  }
  reset();return;
 }
 absent=0;
 if(watching){reset();return}
 if(now<holdUntil)return;
 if(p.some(([x,y])=>Math.min(x,y,1-x,1-y)<.018)){reset();return}
 const visible=frame.getBoundingClientRect();
 if(p.some(([x,y])=>{
  const X=visible.left+x*visible.width,Y=visible.top+y*visible.height;
  return X<0||Y<0||X>innerWidth||Y>innerHeight;
 })){reset();return}
 if(!autoEnabled()||latched||flashMode==='auto'&&flashMisses>=flashLimit){reset();return}
 if(!anchor||distance(anchor,p)>.019){anchor=p;since=now;frames=1;return}
 frames++;
 if(frames>=6&&now-since>=850)capture(true);
}
function captureError(message){
 const error=$('#captureError');error.textContent=message;error.hidden=false;
}
function pageRef(index){return {sessionId,count:pages,index,pageId:pageIds[index]??0}}
async function change(name,index,body){
 const id=++token;
 let result;
 try{result=await requestHost(name,{...pageRef(index),token:id,...body})}catch{}
 if(result?.token!==id){
  // Query, never re-send: the host may already have applied this exact change.
  try{result=await requestHost('receipt',{sessionId,token:id})}catch{}
 }
 if(result?.token!==id||!['saved','limit','failed'].includes(result.status))uncertain=true;
 if(result?.status!=='saved'||uncertain)throw Error(result?.status);
 if(name==='shot'||name==='replacePage')pageIds[index]=id;
 if(name==='removePage')pageIds.splice(index,1);
}
async function capture(automatic){
 if(paused()||video.readyState<2||automatic&&!autoEnabled())return;
 busy=true;$('#shutter').disabled=true;$('#captureError').hidden=true;
 const full=document.createElement('canvas');
 let sending=false,automaticLight=false;
 const active=track,reference=anchor;
 try{
  if(flashMode==='auto'&&!torch.disabled&&needsFlash()){
   automaticLight=await setLight(true);
   if(automaticLight)await new Promise(r=>setTimeout(r,300));
   if(closed||document.hidden||active!==track||video.readyState<2)return;
  }
  drawVisible(full,4096);
  const flashed=automaticLight;
  if(automaticLight){await setLight(false);automaticLight=false}
  if(closed||document.hidden||active!==track)return;
  const detected=locateDocument(full) ?? locate(full,small);
  const points=usableQuad(detected,full.width,full.height)?detected:null;
  if(automatic&&!autoEnabled())return;
  if(automatic&&(!points||!reference||distance(points,reference)>.025)){
   // Count only rejected lit frames; re-arm on the same paper-out signal as the duplicate latch.
   if(flashed&&++flashMisses>=flashLimit)captureError(flashHint);
   return;
  }
  const jpeg=full.toDataURL('image/jpeg',.95).split(',')[1];if(!jpeg)throw Error();
  const filter=mode;
  sending=true;
  const replaced=retaking;
  await change(replaced?'replacePage':'shot',replaced?currentPage:pages,{jpeg,points,mode:filter});
  if(replaced)endRetake();
  else{pages++;currentPage=pages-1}
  latched=true;absent=0;flashMisses=0;
  $('#count').textContent=pages>1?pages:'';$('#done').hidden=$('#done').disabled=false;
  releasePreview();latest=shotData(jpeg,points,filter);
  try{
   showResult(full,points,filter);
   if(replaced)displayReview(latest,await reviewRender(latest));
   const captured=latest;
   setTimeout(()=>{
    if(captured!==latest||busy||closed||!review.hidden||noWorker||typeof OffscreenCanvas==='undefined')return;
    reviewRender(captured).catch(()=>{});
   },180);
  }catch{
   // The write is confirmed. Drop only the rendered images, not the saved page or its entry.
   clearPreview();$('#recent').hidden=false;
   captureError('第 '+(currentPage+1)+' 页已收录，可点左下角重新查看。');
  }
 }catch(error){
  if(!retaking){auto=false;shutterUI()}
  if(error?.message==='limit'){
   captureError(!pages?'本页未收录，容量不足。请退出并先处理已有文稿，再分批拍摄。':retaking?'本次容量不足，原页已保留。请取消重拍，先完成本批再分批拍摄。':'本页未收录，容量不足。请先完成本批，再分批拍摄。');
   return;
  }
  captureError(sending?'第 '+(retaking?currentPage+1:pages+1)+' 页写入未确认，请核对后重拍。':'拍摄失败，请重新按快门。');
 }finally{
  if(automaticLight&&active===track)await setLight(false);
  full.width=full.height=1;$('#shutter').disabled=!track;finishBusy(900)}
}
async function start(){
 // WebKit can defer video.play() indefinitely behind the review overlay.
 if(closed||exitPending||uncertain||document.hidden||!review.hidden||stream||starting)return;
 starting=true;
 const request=++epoch;
 try{
  if(!navigator.mediaDevices?.getUserMedia)return fail();
  const media=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{exact:'environment'},width:{ideal:3840},height:{ideal:2880},aspectRatio:{ideal:innerWidth<=innerHeight?3/4:4/3}}});
  if(request!==epoch||closed||document.hidden){media.getTracks().forEach(t=>t.stop());return}
  stream=media;track=media.getVideoTracks()[0];track.onended=()=>{if(!closed&&request===epoch&&stream)fail()};
  startPreview(request);video.srcObject=media;
  watchdog=setTimeout(()=>{if(video.readyState<2)fail()},6500);
  await video.play();if(request!==epoch||!stream||closed)return;layout();
  $('#shutter').disabled=false;
  const capability=track.getCapabilities?.().torch;
  torch.disabled=!(capability===true||Array.isArray(capability)&&capability.includes(true));
  if(torch.disabled)flashMode='off';
  if(flashMode==='on')await setLight(true);
  if(request!==epoch||closed)return;
  lightUI();
  timer=setInterval(check,145);
 }catch(e){if(request===epoch)fail(e.name)}
 finally{if(request===epoch)starting=false}
}
const torch=$('#torch'),flashChoices=$('#flashChoices'),flashItems=flashChoices.querySelectorAll('[data-flash]');
let flashMode='off',switchingLight=false,cancelLight=null;
function lightUI(){
 torch.classList.toggle('on',lit);
 torch.dataset.flashMode=flashMode;
 torch.setAttribute('aria-pressed',String(lit));
 for(const el of flashItems){
  const selected=el.dataset.flash===flashMode;
  el.setAttribute('aria-checked',String(selected));
  el.classList.toggle('on',selected);
  if(selected)torch.setAttribute('aria-label','闪光灯，'+el.textContent);
 }
}
async function setLight(enabled){
 const active=track,request=epoch;
 if(!active||torch.disabled||switchingLight)return false;
 if(lit===enabled)return true;
 switchingLight=true;
 let timeout,expired=false;
 const deadline=new Promise((_,reject)=>{
  cancelLight=()=>reject(Error());
  timeout=setTimeout(()=>{expired=true;reject(Error())},2500);
 });
 try{
  await Promise.race([active.applyConstraints({advanced:[{torch:enabled}]}),deadline]);
  if(request!==epoch)return false;
  const state=active.getSettings?.().torch;
  lit=typeof state==='boolean'?state:enabled;
  if(lit!==enabled)throw Error();
  return true;
 }catch{
  if(request!==epoch)return false;
  if(expired){
   // A delayed constraint may still switch on the lamp. Retire this track
   // and restart unlit rather than reusing it for the next shot.
   flashMode='off';release();$('#shutter').disabled=torch.disabled=true;
   captureError('补光超时，已关闭补光。请重新拍摄。');
   if(busy)interruption='native';else start();
  }else{
   lit=active.getSettings?.().torch??lit;
   flashMode=lit?'on':'off';torch.disabled=!lit;
   captureError(lit?'补光灯未能关闭，请点关闭重试。':'当前相机无法开启补光灯。');
  }
  return false;
 }finally{
  clearTimeout(timeout);
  if(request===epoch){cancelLight=null;switchingLight=false;lightUI()}
 }
}
function needsFlash(){
 drawVisible(sample,96);
 const w=sample.width,h=sample.height,p=sample.getContext('2d').getImageData(0,0,w,h).data;
 // A dark desk around a bright document should not trigger a flash.
 let total=0,bright=0;
 for(let y=h>>2;y<h*.75;y++)for(let x=w>>2;x<w*.75;x++){
  const i=4*(y*w+x);total++;
  if(77*p[i]+150*p[i+1]+29*p[i+2]>=112*256)bright++;
 }
 return bright<total*.23;
}
function flashMenu(show){
 flashChoices.hidden=!show;torch.setAttribute('aria-expanded',String(show));
 if(show)motion(flashChoices,[{opacity:0,transform:'scale(.86)'},{opacity:1,transform:'scale(1)'}],180);
}
document.addEventListener('click',e=>{
 if(flashChoices.hidden||flashChoices.contains(e.target)||torch.contains(e.target))return;
 flashMenu(false);freeze(300);
 if(!$('#filter').contains(e.target)){e.preventDefault();e.stopPropagation()}
},true);
torch.onclick=()=>{
 if(busy||switchingLight||torch.disabled)return;
 reset();$('#filters').hidden=true;flashMenu(flashChoices.hidden);
};
for(const el of flashItems)el.onclick=async()=>{
 if(busy||switchingLight||torch.disabled)return;
 flashMenu(false);$('#captureError').hidden=true;
 const choice=el.dataset.flash,request=epoch;
 const changed=await setLight(choice==='on');
 if(request!==epoch)return;
 if(changed){flashMode=choice;lightUI()}
 freeze(500);
};
// Retakes require an explicit shutter press without changing the normal shutter preference.
function autoEnabled(){return auto&&!retaking}
function shutterUI(){
 const button=$('#auto');button.disabled=retaking;button.classList.toggle('on',autoEnabled());
 button.setAttribute('aria-label',autoEnabled()?'快门，自动':'快门，手动');
 $('#autoText').textContent=retaking?'手动快门':'快门';
}
$('#auto').onclick=()=>{if(retaking)return;auto=!auto;shutterUI();reset()};
frame.onclick=()=>{flashMenu(false);$('#filters').hidden=true;freeze(300)};
$('#filter').onclick=()=>{if(busy||switchingLight)return;reset();flashMenu(false);$('#filters').hidden=!$('#filters').hidden};
function selectMode(value){
 mode=value;
 for(const el of document.querySelectorAll('[data-mode]')){
  const selected=el.dataset.mode===mode;
  el.classList.toggle('on',selected);
  if(selected)$('#filter').setAttribute('aria-label','滤镜，'+el.textContent);
 }
 $('#filter').classList.toggle('on',mode!=='color');
}
for(const el of document.querySelectorAll('[data-mode]'))el.onclick=()=>{
 selectMode(el.dataset.mode);$('#filters').hidden=true;freeze(350);
};
$('#cancel').onclick=()=>{
 if(busy||closed||uncertain)return;
 flashMenu(false);
 if(retaking){cancelRetake();return}
 if(!pages)return exit('cancel');
 $('#filters').hidden=true;showDiscard();
};
const review=$('#review'),reviewImage=$('#review img'),choices=$('#reviewChoices');
let latest=null,lastDelete=-Infinity,currentPage=0,retaking=false;
function motion(el,frames,duration=210){
 if(!el.animate||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 el.animate(frames,{duration,easing:'cubic-bezier(.2,.8,.2,1)'});
}
// Keep the HTML controls available until the native overlay actually mounts.
let lastBar='';
function syncBar(){
 if(!bridge.reviewBar)return;
 const visible=!closed&&!review.hidden&&!review.classList.contains('fullscreen')&&$('#sheet').hidden;
 const state=visible?{adjusting:review.classList.contains('adjusting'),mode:latest.edits.mode,compact:innerHeight<=460}:null;
 const key=JSON.stringify(state);if(key===lastBar)return;
 lastBar=key;
 if(!visible)review.classList.remove('nativeBar');
 bridge.reviewBar.postMessage(state).then(accepted=>{
  if(!accepted&&key===lastBar)review.classList.remove('nativeBar');
 }).catch(()=>{if(key===lastBar)review.classList.remove('nativeBar')});
}
window.reviewControl=action=>{
 if(closed||review.hidden||!$('#sheet').hidden)return false;
 if(action==='ready'){review.classList.add('nativeBar');lookPicker(false);return true}
 if(action==='fallback'){review.classList.remove('nativeBar');return true}
 if(action==='back')$('#back').click();
 else if(corners.open){if(action==='applyCorners')$('#applyCorners').click()}
 else if(['color','hd','gray','ink'].includes(action))queueEdit(false,action);
 else if(['adjust','rotate','remove','retake'].includes(action))$('#'+action).click();
 return true;
};
window.addEventListener('resize',syncBar);
function lookPicker(show){
 const opening=show&&choices.hidden;
 choices.hidden=!show;
 if(opening)motion(choices,[{opacity:0,transform:'translateY(12px) scale(.86)'},{opacity:1,transform:'none'}]);
 $('#look').setAttribute('aria-expanded',String(show));
 if(show)for(const button of choices.children)button.classList.toggle('on',button.dataset.look===(intent||latest.edits).mode);
}
function showDiscard(){
 $('#question').textContent='确定要放弃本次拍摄的 '+pages+' 页吗？';
 $('#sheet').hidden=false;syncBar();
}
async function reviewAction(fn){
 if(busy||closed||exitPending)return;
 busy=true;review.setAttribute('aria-busy','true');$('#captureError').hidden=true;reset();
 try{await fn()}catch{captureError('预览操作未完成，请重试。')}
 finally{review.removeAttribute('aria-busy');finishBusy(450)}
}
function shotData(jpeg,points,mode,edited){
 return {jpeg,edits:edited||{points:points||[[0,0],[1,0],[1,1],[0,1]],mode,turns:0,crop:points?'auto':'checked'}};
}
// The worker keeps one unfiltered page. Repeated looks never re-run edge tracing.
function renderThread(){
 let cache={};
 self.onmessage=({data:{img,edits,key}})=>{
  const source=new OffscreenCanvas(1,1);
  try{
   if(img){
    cache={};img.naturalWidth=img.width;img.naturalHeight=img.height;
   }
   const pixels=reviewPixels(source,edits,4096,img,cache,key);
   self.postMessage(pixels,[pixels.data.buffer]);
  }catch{self.postMessage(null)}
  finally{if(img)img.close();source.width=source.height=1}
 };
}
let worker=null,noWorker=false,renderPage=null,baseImage=null,prepared=null,workerKey=null,cancelJob=null;
const variants=new Map();
function releasePreview(){
 cancelJob?.();worker?.terminate();
 worker=null;workerKey=null;renderPage=null;baseImage=null;prepared=null;variants.clear();
}
function startThread(){
 if(worker||noWorker||typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined'||typeof createImageBitmap==='undefined')return;
 const url=URL.createObjectURL(new Blob([reviewPixels.toString(),';(',renderThread.toString(),')()'],{type:'text/javascript'}));
 try{worker=new Worker(url)}catch{noWorker=true}finally{URL.revokeObjectURL(url)}
}
async function threaded(item,key){
 const current=worker;
 const img=key===workerKey?null:await createImageBitmap(await originalImage(item));
 if(current!==worker){img?.close();throw Error()}
 return new Promise((resolve,reject)=>{
  cancelJob=()=>finish(null);
  const timer=setTimeout(cancelJob,8000);
  function finish(pixels){
   clearTimeout(timer);cancelJob=null;current.onmessage=current.onerror=null;
   if(pixels){workerKey=key;resolve(pixels)}else reject(Error());
  }
  current.onmessage=e=>finish(e.data);
  current.onerror=e=>{e.preventDefault();finish(null)};
  try{current.postMessage({img,edits:item.edits,key},img?[img]:[])}catch{img?.close();finish(null)}
 });
}
async function originalImage(item){
 if(baseImage&&renderPage===item.jpeg)return baseImage;
 const img=new Image();img.src='data:image/jpeg;base64,'+item.jpeg;await img.decode();
 if(renderPage===item.jpeg)baseImage=img;
 return img;
}
function drawAdjustment(img,turns){
 const display=$('#display'),w=img.naturalWidth,h=img.naturalHeight,scale=Math.min(1,1800/Math.max(w,h));
 const W=Math.round(w*scale),H=Math.round(h*scale);
 display.width=turns%2?H:W;display.height=turns%2?W:H;
 const ctx=display.getContext('2d');ctx.imageSmoothingQuality='high';
 ctx.translate(display.width/2,display.height/2);ctx.rotate(turns*Math.PI/2);ctx.drawImage(img,-W/2,-H/2,W,H);
}
async function renderVariant(item,key){
 const {edits}=item,source=document.createElement('canvas'),out=document.createElement('canvas');
 let pixels;
 try{
  startThread();
  if(worker){
   const active=worker;
   try{pixels=await threaded(item,key)}catch{
    if(renderPage!==item.jpeg||active!==worker)throw Error();
    worker.terminate();worker=null;noWorker=true;
   }
  }
  if(!pixels){
   const img=await originalImage(item);
   if(renderPage!==item.jpeg)throw Error();
   pixels=reviewPixels(source,edits,4096,img);
  }
  if(renderPage!==item.jpeg)throw Error();
  source.width=source.height=1;
  out.width=pixels.width;out.height=pixels.height;
  out.getContext('2d').putImageData(pixels,0,0);
  const original=edits.mode==='color'&&!edits.turns&&edits.points.every(([x,y],i)=>x===(i===1||i===2?1:0)&&y===(i>=2?1:0));
  const url=original?'data:image/jpeg;base64,'+item.jpeg:out.toDataURL('image/jpeg',.98);if(url==='data:,')throw Error();
  const thumb=document.createElement('canvas'),k=Math.min(1,240/Math.max(out.width,out.height));
  thumb.width=Math.max(1,Math.round(out.width*k));thumb.height=Math.max(1,Math.round(out.height*k));
  thumb.getContext('2d').drawImage(out,0,0,thumb.width,thumb.height);
  return {url,thumbnail:thumb.toDataURL('image/jpeg',.9),turns:edits.turns};
 }finally{source.width=source.height=out.width=out.height=1}
}
async function reviewRender(item,adjusting=false){
 if(renderPage!==item.jpeg){releasePreview();renderPage=item.jpeg}
 if(adjusting)return drawAdjustment(await originalImage(item),item.edits.turns);
 if(item.rendered)return item.rendered;
 const {turns,points,crop,mode}=item.edits;
 const key=JSON.stringify([turns,crop,points.map(p=>p.map(x=>+x.toFixed(9))),crop==='checked'&&mode==='hd']);
 const id=key+mode;
 if(variants.has(id)){
  const result=variants.get(id);variants.delete(id);variants.set(id,result);return result;
 }
 if(prepared){
  if(prepared.id===id)return prepared.promise;
  await prepared.promise.catch(()=>{});
 }
 const promise=renderVariant(item,key);
 prepared={id,promise};
 try{
  const result=await promise;
  if(renderPage===item.jpeg){
   variants.set(id,result);
   let total=0;for(const value of variants.values())total+=value.url.length;
   while(variants.size>5||total>13000000){
    const oldest=variants.keys().next().value;total-=variants.get(oldest).url.length;variants.delete(oldest);
   }
  }
  return result;
 }finally{if(prepared?.promise===promise)prepared=null}
}
let intent=null,editingReview=false,queuedBack=false,spin=0,rotation=null,spinBase=0;
function angleStyle(el,turns){
 if(!turns)return '';
 const {clientWidth:w,clientHeight:h,naturalWidth:W,naturalHeight:H}=el;
 const scale=turns%2&&w&&h&&W&&H?Math.min(w/H,h/W)/Math.min(w/W,h/H):1;
 return 'rotate('+(turns*90)+'deg) scale('+scale+')';
}
function alignPreview(){
 if(!latest?.rendered)return;
 const turns=latest.edits.turns-latest.rendered.turns,thumb=$('#recent img');
 if(!spin)reviewImage.style.transform=angleStyle(reviewImage,turns);
 thumb.style.transform=angleStyle(thumb,turns);
}
reviewImage.onload=$('#recent img').onload=alignPreview;
new ResizeObserver(alignPreview).observe(reviewImage);
new ResizeObserver(alignPreview).observe($('#recent img'));
function stopSpin(){
 rotation?.cancel();rotation=null;spin=0;alignPreview();
}
function spinLeft(){
 if(!reviewImage.naturalWidth)return;
 const start=getComputedStyle(reviewImage).transform;
 if(!spin)spinBase=latest.edits.turns-latest.rendered.turns;
 const end=angleStyle(reviewImage,--spin+spinBase)||'rotate(0deg) scale(1)';
 rotation?.cancel();rotation=null;
 reviewImage.style.transform=end;
 if(reviewImage.animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  rotation=reviewImage.animate([{transform:start},{transform:end}],{duration:245,easing:'cubic-bezier(.22,.7,.2,1)'});
 }
}
function queueEdit(rotate,mode){
 if((busy&&!editingReview)||queuedBack||corners.open||review.hidden)return;
 const e=intent||latest.edits;
 lookPicker(false);
 if(rotate){
  const points=e.points.map(([x,y])=>[y,1-x]);points.push(points.shift());
  intent={...e,points,turns:(e.turns+3)%4};spinLeft();
 }else{
  if(mode===e.mode)return;
  intent={...e,mode};
 }
 if(editingReview)return;
 return reviewAction(async()=>{
  editingReview=true;
  let pendingLook;
  try{
   while(intent){
    const edits=intent,item={jpeg:latest.jpeg,edits};
    if(rotation)await new Promise(r=>requestAnimationFrame(r));
    if(intent!==edits)continue;
    // A turn changes only the presentation. Keep the existing decoded image and thumbnail.
    if(edits.mode===latest.edits.mode)item.rendered=latest.rendered;
    else if(pendingLook?.mode===edits.mode)item.rendered=pendingLook.rendered;
    const [rendered]=await Promise.all([reviewRender(item),rotation?.finished.catch(()=>{})]);
    pendingLook={mode:edits.mode,rendered};
    if(intent!==edits)continue;
    if(rendered!==latest.rendered){
     const next=new Image();next.src=rendered.url;await next.decode();
     if(intent!==edits)continue;
    }
    await change('editPage',currentPage,{edits});
    item.rendered=rendered;latest=item;
    if(intent!==edits)continue;
    const turned=spin!==0;
    stopSpin();displayReview(item,rendered);intent=null;
    if(!turned)motion(reviewImage,[{opacity:.82},{opacity:1}],125);
   }
   if(queuedBack)closeReview();
  }catch(error){
   const saved=await reviewRender(latest);displayReview(latest,saved);throw error;
  }finally{
   editingReview=false;intent=null;queuedBack=false;stopSpin();
  }
 });
}
function updateDots(){
 const dots=$('#pageDots');dots.hidden=pages<2;
 const start=Math.max(0,Math.min(currentPage-3,pages-7));
 dots.innerHTML=Array.from({length:Math.min(7,pages)},(_,i)=>i+start===currentPage?'<i class="current"></i>':'<i></i>').join('');
 reviewImage.alt='第 '+(currentPage+1)+' 页，共 '+pages+' 页';
}
function displayReview(item,rendered){
 updateDots();
 const opening=review.hidden;
 latest=item;item.rendered=rendered;
 if(reviewImage.getAttribute('src')!==rendered.url)reviewImage.src=rendered.url;
 if($('#recent img').getAttribute('src')!==rendered.thumbnail)$('#recent img').src=rendered.thumbnail;
 document.body.classList.add('reviewing');review.hidden=false;alignPreview();lookPicker(false);syncBar();
 if(opening){
  motion($('#reviewPhoto'),[{opacity:.4,transform:'scale(.95)'},{opacity:1,transform:'none'}]);
  motion($('#reviewBottom'),[{opacity:0,transform:'translateY(12px)'},{opacity:1,transform:'none'}]);
 }
}
async function saveReview(edits){
 const item={jpeg:latest.jpeg,edits},rendered=await reviewRender(item);
 await change('editPage',currentPage,{edits});
 displayReview(item,rendered);
}
const corners=(()=>{
 const main=$('#adjustStage'),surface=$('#surface'),handles=$('#handles'),display=$('#display'),erasing=false;
 let edits;
 ${cropControls}
 function toggle(open){
  review.classList.toggle('adjusting',open);syncBar();
  ready=open;main.hidden=!open;$('#reviewPhoto').hidden=open;$('#reviewBottom').hidden=open;$('#applyCorners').hidden=!open;$('#retake').hidden=open;
  $('#back').setAttribute('aria-label',open?'取消调整':'返回拍摄');
  if(open){size();motion(main,[{opacity:.6},{opacity:1}],160)}
  else{endDrag();loupe.width=loupe.height=display.width=display.height=1;edits=null;motion($('#reviewPhoto'),[{opacity:.5,transform:'scale(.97)'},{opacity:1,transform:'none'}])}
 }
 window.addEventListener('resize',()=>{if(ready)size()});
 return {get open(){return ready},cancel:()=>toggle(false),async start(){
  lookPicker(false);edits={...latest.edits,crop:'manual',points:latest.edits.points.map(p=>p.slice())};
  await reviewRender(latest,true);toggle(true);
 },async save(){
  endDrag();if(!valid(edits.points))throw Error();
  if(JSON.stringify(edits.points)!==JSON.stringify(latest.edits.points))await saveReview({...edits,points:edits.points.slice()});
  toggle(false);
 }};
})();
function closeReview(){
 if(!review.hidden&&!stream&&!closed&&!uncertain)requestAnimationFrame(start);
 if(corners.open)corners.cancel();
 review.classList.remove('fullscreen');document.body.classList.remove('reviewing');review.hidden=true;syncBar();reviewImage.removeAttribute('src');lookPicker(false);$('#captureError').hidden=true;
}
async function readPage(index){
 const shot=await requestHost('reviewPage',pageRef(index));if(!shot)throw Error();
 const item=shotData(shot.jpeg,shot.points,shot.mode,shot.edits);
 return {item,rendered:await reviewRender(item)};
}
async function removePage(){
 const count=pages,index=currentPage,adjacent=index>0?index-1:1;
 const next=count>1?await readPage(adjacent):null;
 await change('removePage',index);
 pages--;currentPage=Math.max(0,index-1);
 $('#count').textContent=pages>1?pages:'';$('#fly').removeAttribute('src');
 if(next)displayReview(next.item,next.rendered);
 else{clearLast();$('#done').disabled=true}
}
let previousMode=defaultMode;
function endRetake(){retaking=false;shutterUI();selectMode(previousMode)}
function cancelRetake(){
 endRetake();latched=true;$('#done').hidden=false;$('#recent').hidden=false;
 $('#filters').hidden=true;freeze(600);
 return reviewAction(async()=>displayReview(latest,await reviewRender(latest)));
}
$('#retake').onclick=()=>{
 if(busy||review.hidden||corners.open)return;
 previousMode=mode;selectMode(latest.edits.mode);retaking=true;shutterUI();closeReview();
 $('#done').hidden=$('#recent').hidden=true;latched=false;freeze(600);
};
$('#recent').onclick=()=>reviewAction(async()=>{
 flashMenu(false);$('#filters').hidden=true;
 if(!$('#recent img').hasAttribute('src')){
  const {item,rendered}=await readPage(currentPage);displayReview(item,rendered);
 }else displayReview(latest,await reviewRender(latest));
});
$('#back').onclick=()=>{
 if(editingReview){queuedBack=true;return}
 if(busy)return;
 if(corners.open)corners.cancel();else{closeReview();freeze(450)}
};
let swipe=null;
const photo=$('#reviewPhoto');
photo.onpointerdown=e=>{
 if(!e.isPrimary||busy)return;
 swipe={x:e.clientX,y:e.clientY,id:e.pointerId};photo.setPointerCapture(e.pointerId);
};
photo.onpointercancel=()=>{swipe=null};
photo.onpointerup=e=>{
 if(!swipe||swipe.id!==e.pointerId)return;
 const dx=e.clientX-swipe.x,dy=e.clientY-swipe.y;swipe=null;
 if(!choices.hidden){lookPicker(false);return}
 if(busy)return;
 if(Math.hypot(dx,dy)<10){review.classList.toggle('fullscreen');syncBar();return}
 if(Math.abs(dx)<38||Math.abs(dx)<Math.abs(dy)*1.5)return;
 const next=currentPage+(dx<0?1:-1);if(next<0||next>=pages)return;
 reviewAction(async()=>{
  const {item,rendered}=await readPage(next);currentPage=next;displayReview(item,rendered);
  motion(photo,[{opacity:.55,transform:'translateX('+(dx<0?24:-24)+'px)'},{opacity:1,transform:'none'}]);
 });
};
$('#adjust').onclick=()=>reviewAction(corners.start);
$('#applyCorners').onclick=()=>reviewAction(corners.save);
$('#look').onclick=()=>{if(!busy||editingReview)lookPicker(choices.hidden)};
for(const el of choices.children)el.onclick=()=>queueEdit(false,el.dataset.look);
$('#rotate').onclick=()=>queueEdit(true);
$('#remove').onclick=()=>{
 if(busy||closed||review.hidden||corners.open||!pages||performance.now()-lastDelete<400)return;
 lookPicker(false);
 return reviewAction(async()=>{await removePage();lastDelete=performance.now()});
};
$('#discard').onclick=()=>{$('#sheet').hidden=true;exit('cancel')};
$('#keep').onclick=()=>{$('#sheet').hidden=true;reset();syncBar()};
$('#shutter').onclick=()=>capture(false);$('#done').onclick=()=>{if(!retaking&&(pages||uncertain))exit('done')};
window.addEventListener('resize',layout);video.addEventListener('resize',layout);
window.addEventListener('pagehide',release);document.addEventListener('visibilitychange',()=>{if(document.hidden){release();$('#shutter').disabled=true;$('#torch').disabled=true;}else if(!stream&&!closed)start()});
window.openScanner=(id=closed?sessionId+1:sessionId)=>{
 if(id<=sessionId)return;
 if(!closed)release();
 sessionId=id;token=0;exitSequence=0;exitPending=false;pageIds=[];uncertain=false;interruption=null;
 closed=false;flashMode='auto';lastDelete=-Infinity;pages=0;currentPage=0;retaking=false;latched=false;absent=0;holdUntil=0;auto=true;selectMode(defaultMode);
 flashMisses=0;clearLast();$('#captureError').hidden=true;shutterUI();$('#count').textContent='';
 $('#done').disabled=$('#shutter').disabled=$('#torch').disabled=true;
 $('#sheet').hidden=$('#filters').hidden=true;edge.removeAttribute('points');
 requestAnimationFrame(start);
};
</script></body></html>`
}
