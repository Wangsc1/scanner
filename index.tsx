import {
  Button, Circle, Form, GeometryReader, HStack, Image, MagnifyGesture, Menu, Navigation, NavigationStack, Script, Section,
  LazyVGrid, LazyHStack, Rectangle, ReorderableForEach, RoundedRectangle, ScrollView, Slider, Spacer, SVG, Text, TextField,
  VStack, WebView, ZStack, modifiers, useEffect, useObservable, useRef, useState
} from 'scripting'
import { applyEdit, clearDisplayCache, copyText, displayTurns, exportPDF, pageBytes, picture, preparePage, prepareShot, recognize, rotatePage, sessionBudget } from './scan'
import { cameraLooks, captureDocuments, defaultScanMode, disposeCamera, type MountFinder, type ReviewBar } from './camera'
import { detectStill } from './detect'
import { closeRenderer, editorHTML, filterTitles, modes, modified, renderImages } from './editor'
import type { Edits, Mode } from './editor'
import type { Page } from './scan'

const ink = { light: '#000000', dark: '#FFFFFF' } as const
const accent = { light: '#006F63', dark: '#67E2C6' } as const
const actionFill = { light: '#007567', dark: '#006E62' } as const
const softFill = { light: '#DFF5EE', dark: '#143C36' } as const
const canvas = { light: '#F2F2F7', dark: '#000000' } as const
const card = { light: '#FFFFFF', dark: '#1C1C1E' } as const
const tile = { light: '#F3F4F6', dark: '#2C2C2E' } as const
const secondary = { light: '#575960', dark: '#C4C5CB' } as const
const hairline = { light: 'rgba(60,60,67,0.10)', dark: 'rgba(255,255,255,0.11)' } as const
const cardStroke = { shapeStyle: hairline, strokeStyle: { lineWidth: 0.5 } }
const selectionStroke = { shapeStyle: accent, strokeStyle: { lineWidth: 1.5 } }
const cardShadow = { color: 'rgba(0,0,0,0.045)', radius: 9, x: 0, y: 3 }

const badge = (active = false) => <RoundedRectangle cornerRadius={8} fill={active ? softFill : tile} />

function coverArt(dark: boolean) {
  const beam = dark ? '#69F6CA' : '#009C82'
  const trim = dark ? '#51CEB1' : '#078878'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="492" viewBox="0 0 240 164">
    <ellipse cx="120" cy="82" rx="103" ry="69" fill="${trim}" opacity="0.055"/>
    <circle cx="120" cy="82" r="81" fill="${trim}" opacity="0.065"/>
    <path d="M52 93h135M52 111h135M52 57h135M52 75h135M66 33v98M84 33v98M102 33v98M120 33v98M138 33v98M156 33v98M174 33v98" stroke="${trim}" stroke-width="0.7" opacity=".14"/>
    <rect x="82" y="32" width="82" height="111" rx="10" fill="${trim}" opacity=".22" transform="rotate(10 123 88)"/>
    <rect x="73" y="28" width="81" height="110" rx="10" fill="${dark ? '#369282' : '#9EDBCF'}" transform="rotate(-8 113 83)"/>
    <path d="M90 24H139L161 46V126Q161 136 151 136H90Q79 136 79 125V35Q79 24 90 24Z" fill="#FBFFFE" stroke="#A2DDCF" stroke-width="1.2"/>
    <path d="M139 24V38Q139 46 147 46H161" fill="#9EE1D1"/>
    <path d="M94 46H120" stroke="#007567" stroke-width="6" stroke-linecap="round"/>
    <path d="M94 61H144M94 72H130M94 105H145M94 116H122" stroke="#8CA9AA" stroke-width="4" stroke-linecap="round"/>
    <path d="M78 20H66Q59 20 59 27V39M162 20H174Q181 20 181 27V39M59 122V134Q59 141 66 141H78M162 141H174Q181 141 181 134V122" fill="none" stroke="${trim}" stroke-linecap="round" stroke-width="4.5"/>
    <rect x="49" y="81" width="142" height="15" rx="7.5" fill="#18E3A5" opacity=".2"/>
    <path d="M52 88.5H188" stroke="${beam}" stroke-linecap="round" stroke-width="3.5"/>
    <path d="M207 43Q208 53 218 54Q208 55 207 65Q206 55 196 54Q206 53 207 43M34 99Q35 106 42 107Q35 108 34 115Q33 108 26 107Q33 106 34 99" fill="${trim}"/>
    <circle cx="31" cy="62" r="3" fill="${trim}" opacity=".45"/><circle cx="203" cy="112" r="3.5" fill="${trim}" opacity=".4"/>
  </svg>`
}
const scannerMark = { light: coverArt(false), dark: coverArt(true) }

function useOperation() {
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)

  async function run(operation: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)

    try {
      await operation()
    } catch (error) {
      await Dialog.alert({ title: '操作未完成', message: error instanceof Error ? error.message : String(error) })
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return { busy, lock, run }
}

function TextRecognition({ pages, index, onChange }: {
  pages: Page[], index: number, onChange: (page: Page) => void
}) {
  const dismiss = Navigation.useDismiss()
  const [page, setPage] = useState(pages[index])
  const { busy, lock, run } = useOperation()
  function update(next: Page) {
    setPage(next)
    onChange(next)
  }

  const resolved = useRef(pages.slice())
  async function copyAll() {
    const list = resolved.current
    list[index] = page
    let pending = list.flatMap((p, i) => p.status === 'pending' ? [i] : [])
    while (true) {
      for (const i of pending) {
        const result = await recognize(list[i])
        list[i] = result
        if (i === index) update(result)
        else onChange(result)
      }
      const empty = list.flatMap((p, i) => p.status === 'empty' ? [i] : [])
      if (!empty.length) break
      const canSkip = list.some(p => p.text.trim())
      const choice = await Dialog.actionSheet({
        title: '部分页面未识别到文字',
        message: `第 ${empty.map(i => i + 1).join('、')} 页没有识别结果，请核对是否为空白页。`,
        actions: [{ label: '重新识别这些页' }, ...(canSkip ? [{ label: '跳过这些页并复制' }] : [])]
      })
      if (choice === 1 && canSkip) break
      if (choice !== 0) return
      pending = empty
    }
    await copyText(list)
  }

  async function retry() {
    if (page.status === 'edited' && page.text && !await Dialog.confirm({ title: '重新识别？', message: '识别成功后将替换本页文字。', confirmLabel: '重新识别', cancelLabel: '取消' })) return
    const result = await recognize(page)
    if (!result.text) throw new Error('没有识别到文字，原内容未更改。')
    update(result)
  }

  return <NavigationStack tint={ink}>
    <Form tint={ink} navigationTitle="文字识别" navigationBarTitleDisplayMode="inline"
      toolbar={{ confirmationAction: <Button title="完成" tint={ink} foregroundStyle={ink} action={() => { if (!lock.current) dismiss() }} /> }}
      interactiveDismissDisabled={busy} scrollDismissesKeyboard="interactively">
      <Section header={<HStack spacing={8}>
        <Image systemName="doc.text" font={14} fontWeight="semibold" foregroundStyle={accent} frame={{ width: 26, height: 26 }} background={badge(true)} />
        <Text font={13} fontWeight="semibold" foregroundStyle={secondary} monospacedDigit>{`${index + 1} / ${pages.length}`}</Text>
      </HStack>}>
        <TextField key={String(index)} title="本页文字" disabled={busy} value={page.text} axis="vertical" font="body" lineLimit={{ min: 10, max: 24 }}
          onChanged={(text: string) => {
            if (lock.current) return
            update({ ...page, text, status: 'edited' })
          }} />
        <HStack spacing={8} padding={{ vertical: 3 }}>
          {[
            { title: '复制本页', icon: 'doc.on.doc', action: () => copyText([page], index + 1) },
            { title: '复制全文', icon: 'doc.on.doc.fill', action: copyAll },
            { title: '重新识别', icon: 'arrow.clockwise', action: retry }
          ].map(item => <Button key={item.title} buttonStyle="borderless" action={() => run(item.action)}>
            <VStack spacing={4} foregroundStyle={accent} frame={{ minWidth: 0, maxWidth: 'infinity', minHeight: 52 }}
              background={<RoundedRectangle cornerRadius={12} fill={softFill} />} contentShape={{ type: 'rect' }}>
              <Image systemName={item.icon} font={15} fontWeight="medium" />
              <Text font={12} fontWeight="medium" lineLimit={1} minScaleFactor={0.85}>{item.title}</Text>
            </VStack>
          </Button>)}
        </HStack>
      </Section>
    </Form>
  </NavigationStack>
}

type Size = { width: number, height: number }

function validImage(image: UIImage | null | undefined): image is UIImage {
  return !!image && Number.isFinite(image.width) && image.width > 0 && Number.isFinite(image.height) && image.height > 0
}

function orientedSize(size: Size, turns: number) {
  return turns % 2 ? { width: size.height, height: size.width } : size
}

function fitImage(image: UIImage, size: Size, turns: number) {
  const { width, height } = size
  if (!validImage(image)) return { width, height }
  const dimensions = orientedSize(image, turns)
  const scale = Math.min(width / dimensions.width, height / dimensions.height)
  return { width: Math.max(1, dimensions.width * scale), height: Math.max(1, dimensions.height * scale) }
}

function useMainImage(page: Page | undefined, comparing: boolean) {
  const image = page ? picture(page, comparing, true) : null
  const [{ zoom, offset }, setTransform] = useState({ zoom: 1, offset: { x: 0, y: 0 } })
  const baseZoom = useRef(1)
  const baseOffset = useRef({ x: 0, y: 0 })
  const pinching = useRef(false)

  function limited(size: Size, scale: number, offset: { x: number, y: number }) {
    if (!image || scale <= 1) return { x: 0, y: 0 }
    const fitted = fitImage(image, size, page ? displayTurns(page, comparing) : 0)
    const bound = (v: number, delta: number) => Math.sign(v) * Math.min(Math.abs(v), Math.max(0, delta / 2))
    return {
      x: bound(offset.x, fitted.width * scale - size.width),
      y: bound(offset.y, fitted.height * scale - size.height)
    }
  }

  function resize(value: number, commit: boolean, size?: Size) {
    const scale = Math.max(1, Math.min(5, value))
    const ratio = scale === 1 ? 0 : (scale - 1) / Math.max(0.01, baseZoom.current - 1)
    const base = size ? limited(size, baseZoom.current, baseOffset.current) : baseOffset.current
    const next = size ? limited(size, scale, { x: base.x * ratio, y: base.y * ratio }) : { x: 0, y: 0 }
    setTransform({ zoom: scale, offset: next })
    if (commit) {
      baseZoom.current = scale
      baseOffset.current = next
    }
  }

  function drag(size: Size, shift: Size, ended: boolean) {
    if (!image || pinching.current || baseZoom.current === 1) return
    const base = limited(size, baseZoom.current, baseOffset.current)
    const next = limited(size, baseZoom.current, { x: base.x + shift.width, y: base.y + shift.height })
    setTransform({ zoom: baseZoom.current, offset: next })
    if (ended) baseOffset.current = next
  }

  useEffect(() => {
    pinching.current = false
    if (baseZoom.current !== 1 || zoom !== 1) resize(1, true)
  }, [page?.id, page?.edits?.turns, page?.edits?.points])

  function gestures(size: Size) {
    return {
      onTapGesture: { count: 2, perform: () => resize(zoom > 1 ? 1 : 2, true, size) },
      onDragGesture: zoom > 1 ? {
        coordinateSpace: 'global' as const,
        onChanged: ({ translation }: { translation: Size }) => drag(size, translation, false),
        onEnded: ({ translation }: { translation: Size }) => drag(size, translation, true)
      } : undefined,
      simultaneousGesture: MagnifyGesture(0.02)
        .onChanged(v => { pinching.current = true; resize(baseZoom.current * v.magnification, false, size) })
        .onEnded(v => { resize(baseZoom.current * v.magnification, true, size); pinching.current = false })
    }
  }
  return { image, zoom, offset: (size: Size) => limited(size, zoom, offset), gestures }
}

function hasStrength(mode?: Mode) {
  return mode === 'bright' || mode === 'sharp' || mode === 'shadow'
}

// Keep the full ring inside the tile, including at the scroll view's clipping edges.
function filterBackground(selected: boolean) {
  if (!selected) return <RoundedRectangle cornerRadius={12} fill={tile} stroke={cardStroke} />
  const scale = Device.screen.scale || 1
  const inset = Math.round(1.5 * scale) / scale
  return <ZStack>
    <RoundedRectangle cornerRadius={12} fill={accent} />
    <RoundedRectangle cornerRadius={12 - inset} fill={softFill} padding={inset} />
  </ZStack>
}

type ChooseFilter = (mode: Mode, strength?: number) => Promise<boolean>

function FilterStrength({ page, choose, busy }: { page: Page, choose: ChooseFilter, busy: boolean }) {
  const selected = page.edits?.mode ?? 'color'
  const strength = page.edits?.strength ?? 0.65
  const [level, setLevel] = useState(strength)
  const draft = useRef(strength)
  useEffect(() => { draft.current = strength; setLevel(strength) }, [selected, strength])
  return <HStack spacing={6} frame={{ maxWidth: 'infinity', height: 44 }}>
    <Slider accessibilityLabel="强度" disabled={busy} tint={accent} min={0} max={1} step={0.05} value={level}
      onChanged={(n: number) => { draft.current = n; setLevel(n) }}
      onEditingChanged={async (editing: boolean) => {
        if (editing) return
        if (!await choose(selected, draft.current)) {
          draft.current = strength
          setLevel(strength)
        }
      }} />
    <Text font={12} monospacedDigit fontWeight="semibold" foregroundStyle={accent} frame={{ width: 42, height: 24 }}
      background={<RoundedRectangle cornerRadius={8} fill={softFill} />}>{`${Math.round(level * 100)}%`}</Text>
  </HStack>
}

function FilterStrip({ page, choose }: { page: Page, choose: ChooseFilter }) {
  const [images, setImages] = useState<(UIImage | null)[]>([])
  const selected = page.edits?.mode ?? 'color'
  const base = page.rotationBase ?? page.edits
  const turns = displayTurns(page)
  const strength = base?.strength ?? 0.65
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const source = UIImage.fromData(page.working)?.preparingThumbnail({ width: 320, height: 320 })?.toJPEGData(0.9)
        if (!source) return
        const result = await renderImages(source, base ?? modified(undefined, 'color'), 'samples')
        if (!cancelled) {
          setImages(result.map(data => UIImage.fromData(data)))
          if (!base?.crop) void detectStill(page.original).catch(() => null)
        }
      } catch {
        if (!cancelled) setImages([])
      }
    }, 140)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [page.id, base?.turns, base?.points, base?.strokes, strength])

  return <ScrollView axes="horizontal" scrollIndicator="hidden" frame={{ height: 62 }}>
    <HStack spacing={8}>
      {modes.map((mode, i) => <Button key={mode} buttonStyle="plain" action={() => choose(mode)}>
        <VStack spacing={3} padding={{ vertical: 4 }} frame={{ width: 62, height: 58 }} contentShape={{ type: 'rect' }}
          background={filterBackground(selected === mode)}>
          {images[i] ? <ZStack frame={{ width: 54, height: 35 }}>
            <Image image={images[i]!} resizable scaleToFit frame={orientedSize({ width: 54, height: 35 }, turns)} rotationEffect={turns * 90} />
          </ZStack> : <Image systemName="photo" foregroundStyle={selected === mode ? accent : secondary} frame={{ height: 35 }} />}
          <Text font={11} lineLimit={1} fontWeight={selected === mode ? 'bold' : 'medium'} foregroundStyle={selected === mode ? accent : secondary}>{filterTitles[mode]}</Text>
        </VStack>
      </Button>)}
    </HStack>
  </ScrollView>
}

function ReviewGlass({ web, bar, fallback }: { web: WebViewController, bar: ReviewBar, fallback: () => void }) {
  const send = async (action: string) => {
    try {
      await web.evaluateJavaScript(`return window.reviewControl(${JSON.stringify(action)})`)
    } catch {
      await web.evaluateJavaScript("return window.reviewControl('fallback')").catch(() => {})
      fallback()
    }
  }
  const tool = (icon: string, title: string) => <VStack spacing={bar.compact ? 1 : 4}
    frame={{ width: bar.compact ? 54 : 64, height: bar.compact ? 45 : 60 }}
    foregroundStyle={ink} contentShape={{ type: 'rect' }}>
    <Image systemName={icon} font={bar.compact ? 18 : 21} fontWeight="medium" />
    <Text font={11} fontWeight="medium" lineLimit={1}>{title}</Text>
  </VStack>
  // The overlay is already in the native safe area. Only the camera view extends underneath it.
  return <VStack spacing={0} tint={ink} onAppear={() => send('ready')}>
    <HStack padding={{ horizontal: 16 }} frame={{ height: 44 }}>
      <Button buttonStyle="glass" buttonBorderShape="circle" action={() => send('back')}>
        <Image systemName={bar.adjusting ? 'xmark' : 'chevron.left'} font={21} fontWeight="medium" foregroundStyle={ink} frame={{ width: 30, height: 36 }} />
      </Button>
      <Spacer />
      {bar.adjusting ? <Button buttonStyle="glassProminent" buttonBorderShape="circle" tint="#E5AE18" action={() => send('applyCorners')}>
        <Image systemName="checkmark" font={21} fontWeight="semibold" foregroundStyle="white" frame={{ width: 30, height: 36 }} />
      </Button> : <Button title="重拍" buttonStyle="glass" tint={ink} action={() => send('retake')} />}
    </HStack>
    <Spacer minLength={0} />
    {!bar.adjusting ? <HStack spacing={2} padding={{ horizontal: 10, vertical: 5 }} glassEffect>
      <Button buttonStyle="plain" action={() => send('adjust')}>{tool('crop', '调整')}</Button>
      <Menu label={tool('camera.filters', '滤镜')}>
        {cameraLooks.map(({ mode, title }) => <Button key={mode} title={title}
          systemImage={bar.mode === mode ? 'checkmark' : undefined} action={() => send(mode)} />)}
      </Menu>
      <Button buttonStyle="plain" action={() => send('rotate')}>{tool('rotate.left', '旋转')}</Button>
      <Button buttonStyle="plain" action={() => send('remove')}>{tool('trash', '删除')}</Button>
    </HStack> : null}
    <Spacer minLength={0} frame={{ height: bar.compact ? 4 : 8 }} />
  </VStack>
}

function Viewfinder({ web, mount }: { web: WebViewController, mount: MountFinder }) {
  const dismiss = Navigation.useDismiss()
  const [bar, setBar] = useState<ReviewBar | null>(null)
  const nativeGlass = parseInt(Device.systemVersion, 10) >= 26
  useEffect(() => { mount(() => dismiss(), nativeGlass ? setBar : undefined) }, [])
  return <WebView controller={web} ignoresSafeArea interactiveDismissDisabled={true}
    overlay={bar ? <ReviewGlass web={web} bar={bar} fallback={() => setBar(null)} /> : undefined}
    frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }} background="black" />
}

type EditorSession = { erase: boolean, edits?: Edits, close?: (edits?: Edits) => void }

function CropSheet({ web, session }: { web: WebViewController, session: EditorSession }) {
  const dismiss = Navigation.useDismiss()
  const { busy, run } = useOperation()
  useEffect(() => {
    session.close = edits => {
      session.close = undefined
      session.edits = edits
      dismiss()
    }
    return () => { session.close = undefined }
  }, [])
  async function finish() {
    const edits = await web.evaluateJavaScript<Edits | null>('return window.getCropEdits()')
    if (!edits || edits.points?.length !== 4) throw new Error('暂时无法读取四角位置。')
    session.close?.(edits)
  }
  return <NavigationStack tint={ink}>
    <VStack navigationTitle={session.erase ? '手动擦除' : '四角校正'} navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: <Button tint={ink} action={() => { if (!busy) session.close?.() }}><Image systemName="xmark" foregroundStyle={ink} /></Button>,
        ...(!session.erase ? { confirmationAction: <Button title="完成" tint={ink} foregroundStyle={ink} action={() => run(finish)} /> } : {})
      }} interactiveDismissDisabled={true}>
      <WebView controller={web} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }} />
    </VStack>
  </NavigationStack>
}

function imageAreaHeight(height: number, multiple: boolean) {
  const controls = 62 + 0.5 + 46 + 2 * 7 + 2 * 8
  const options = multiple ? 31 : 0
  const pageBar = 44 + 4
  const margins = 3 * 6
  return Math.max(200, Math.floor(height - margins - controls - options - pageBar))
}

type OrderRow = { id: string, initial: number }

function PageOrder({ pages, selected, onSave }: { pages: Page[], selected: string, onSave: (pages: Page[]) => void }) {
  const dismiss = Navigation.useDismiss()
  const rows = useObservable<OrderRow[]>(() => pages.map((p, initial) => ({ id: p.id, initial })))
  const active = useObservable<OrderRow | null>(null)

  function move(indices: number[], offset: number) {
    const current = rows.value
    const from = new Set(indices)
    if (!from.size || from.size !== indices.length || !Number.isInteger(offset)
      || offset < 0 || offset > current.length || indices.some(i => !Number.isInteger(i) || !current[i])) return
    const next = current.filter((_, i) => !from.has(i))
    next.splice(offset, 0, ...indices.map(i => current[i]))
    rows.setValue(next)
  }

  function save() {
    onSave(rows.value.map(row => pages[row.initial]))
    dismiss()
  }

  return <NavigationStack tint={ink}>
    <ScrollView navigationTitle="调整顺序" navigationBarTitleDisplayMode="inline" background={canvas}
      toolbar={{
        cancellationAction: <Button action={() => dismiss()}><Image systemName="xmark" /></Button>,
        confirmationAction: <Button title="完成" action={save} />
      }}>
      <LazyVGrid columns={[{ size: { type: 'flexible' } }]} spacing={8} padding={16}>
        <ReorderableForEach active={active} data={rows.value} onMove={move}
          builder={(row: OrderRow) => <HStack key={row.id} spacing={12} padding={12}
            background={<RoundedRectangle cornerRadius={16} fill={card} stroke={row.id === selected ? selectionStroke : cardStroke} />}>
            <Image systemName="doc.text" font={15} fontWeight="medium" frame={{ width: 30, height: 30 }}
              foregroundStyle={row.id === selected ? accent : secondary} background={badge(row.id === selected)} />
            <Text font={15} fontWeight={row.id === selected ? 'semibold' : 'medium'} monospacedDigit>{`第 ${row.initial + 1} 页`}</Text>
            <Spacer />
            <Image systemName="line.3.horizontal" foregroundStyle="secondary" />
          </HStack>} />
      </LazyVGrid>
    </ScrollView>
  </NavigationStack>
}

type CompareTouch = {
  phase: 'began' | 'moved' | 'ended' | 'cancelled'
  touchId: string
  timestamp: number
  translation: Size
}

const directTouch = typeof Device !== 'undefined' && parseInt(Device.systemVersion, 10) >= 18 && typeof modifiers === 'function'
  && typeof modifiers().onTouchGesture === 'function'

function Scanner() {
  const dismiss = Navigation.useDismiss()
  const store = useObservable<Page[]>(() => [])
  const pages = store.value
  const setPages = (next: Page[]) => store.setValue(next)
  const [selectedID, setSelectedID] = useState<string | null>(null)
  const { busy, lock, run } = useOperation()
  const index = Math.max(0, pages.findIndex(p => p.id === selectedID))
  const page = pages[index]
  const count = pages.length

  const [comparing, setComparing] = useState<string | null>(null)
  const press = useRef<{ id: string, finger: string, start: number, wasOn: boolean } | null>(null)

  function endComparison() {
    press.current = null
    setComparing(null)
  }

  function compareTouch(event: CompareTouch) {
    if (event.phase === 'began') {
      if (lock.current || press.current || !page?.comparison) return
      const wasOn = comparing === page.id
      press.current = { id: page.id, finger: event.touchId, start: event.timestamp, wasOn }
      setComparing(wasOn ? null : page.id)
      return
    }
    const held = press.current
    if (!held || held.finger !== event.touchId || held.id !== page?.id) return
    const moved = Math.hypot(event.translation.width, event.translation.height) > 16
    if (!moved && event.phase === 'moved') return
    press.current = null
    const tap = !moved && event.phase === 'ended' && event.timestamp - held.start < 260
    setComparing((tap ? !held.wasOn : held.wasOn) ? held.id : null)
  }

  const pageActionFrame = { width: 70, height: 44 }
  const pageIconFrame = { width: 32, height: 32 }
  const compareLabel = page ? <Image systemName="rectangle.lefthalf.filled" font={16} frame={pageIconFrame}
    accessibilityLabel={!page.comparison ? '原图' : comparing === page.id ? '返回编辑效果' : '对比原图'}
    background={<Circle fill={comparing === page.id ? actionFill : tile} />}
    foregroundStyle={comparing === page.id ? 'white' : page.comparison ? 'primary' : 'secondary'} /> : null

  const [allPages, setAllPages] = useState(false)
  const viewer = useMainImage(page, comparing === page?.id)

  function update(replacement: Page) {
    setPages(store.value.map(p => p.id === replacement.id ? replacement : p))
  }

  function checkBudget(next: Page[], rollback: Page[] = []) {
    if (pageBytes(next) > sessionBudget || pageBytes([...rollback, ...next]) > sessionBudget * 1.5) {
      throw new Error('本次文稿较大，未应用更改。请先分享保存，再分批处理。')
    }
  }

  async function add(source: 'camera' | 'album') {
    endComparison()
    const next = [...pages]
    const uncorrected: number[] = []
    const retained: number[] = []
    let room = sessionBudget - pageBytes(next)
    let reserved = 0
    if (room <= 0) throw new Error('本次扫描容量已满，请先分享保存，再分批添加。')
    async function append(raw: Page, points?: number[][] | null, mode: Mode = source === 'camera' ? defaultScanMode : 'color', reviewed?: Edits) {
      const available = room - reserved
      if (pageBytes([raw]) > available) {
        if (raw.original.size > available) return false
        raw = { ...raw, working: raw.original }
      }
      if (points === undefined) {
        try { points = await detectStill(raw.original, source === 'album') } catch { points = null }
      }
      let result: Page
      if (reviewed || points || mode !== 'color') {
        const edits = reviewed ?? modified(undefined, mode)
        if (!reviewed) {
          if (points) { edits.points = points; edits.crop = 'auto' }
          else if (source === 'camera') edits.crop = 'checked'
        }
        try { result = await processed(raw, edits) } catch {
          uncorrected.push(next.length + 1)
          result = raw
        }
      } else {
        result = raw
      }
      if (pageBytes([result]) > available) {
        if (source !== 'camera') return false
        // The photos taken here do not have a second copy in the album.
        retained.push(next.length + 1)
        result = raw
      }
      room -= pageBytes([result])
      next.push(result)
      setPages([...next])
      setSelectedID(result.id)
      return true
    }
    if (source === 'camera') {
      const session = await captureDocuments(async (web, mount) => {
        await Navigation.present({
          element: <Viewfinder web={web} mount={mount} />,
          modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled'
        })
      }, Math.min(room, 64 * 1024 * 1024))
      const failed: number[] = []
      reserved = session.shots.reduce((sum, shot) => sum + shot.jpeg.size, 0)
      for (let i = 0; i < session.shots.length; i++) {
        const shot = session.shots[i]
        reserved -= shot.jpeg.size
        try {
          if (!await append(prepareShot(shot.jpeg), shot.points, shot.mode, shot.edits)) failed.push(i + 1)
        } catch { failed.push(i + 1) }
      }
      if (failed.length) await Dialog.alert({
        title: '部分扫描页未能读取',
        message: `本次拍摄共 ${session.shots.length} 页，第 ${failed.join('、')} 页未能导入，请补拍。`
      })
      if (session.native) {
        const image = await Photos.takePhoto()
        if (image && !await append(preparePage(image))) throw new Error('容量不足，本张照片未加入。请先保存文稿再补拍。')
      }
    } else {
      const items = await Photos.pick({ filter: PHPickerFilter.images(), limit: 0 })
      const skipped: number[] = []
      for (let i = 0; i < items.length; i++) {
        try {
          const image = await items[i].uiImage()
          if (!image) skipped.push(i + 1)
          else if (!await append(preparePage(image))) {
            await Dialog.alert({ title: '请分批导入', message: `本次所选第 ${i + 1} 张及以后未加入。已导入的页面保留，请先分享保存。` })
            break
          }
        } catch { skipped.push(i + 1) }
      }
      if (skipped.length) await Dialog.alert({
        title: '部分照片未导入', message: `所选照片中第 ${skipped.join('、')} 张无法读取，请检查后重新添加。`
      })
    }
    if (retained.length) await Dialog.alert({ title: '文稿容量不足', message: `第 ${retained.join('、')} 页已保留拍摄原片，未应用编辑。请核对后再分享。` })
    if (uncorrected.length) await Dialog.alert({ title: '图片处理失败', message: `文稿第 ${uncorrected.join('、')} 页已保留原图。` })
  }

  // A swipe already in flight can settle after the pager is locked. Follow the actual visible page.
  function syncVisiblePage(id: string | number | null) {
    if (typeof id !== 'string' || !store.value.some(p => p.id === id)) return
    if (id === selectedID) return
    endComparison()
    setSelectedID(id)
  }

  function select(id: string | undefined) {
    if (!lock.current && id) syncVisiblePage(id)
  }

  async function orderPages() {
    if (count < 2) return
    endComparison()
    await Navigation.present({
      element: <PageOrder pages={pages} selected={page.id} onSave={setPages} />,
      modalPresentationStyle: 'pageSheet'
    })
  }

  function returnHome() {
    endComparison()
    setAllPages(false)
    setSelectedID(null)
    setPages([])
    clearDisplayCache()
    closeRenderer()
  }

  async function removePage(id: string) {
    const current = store.value
    const position = current.findIndex(p => p.id === id)
    if (position < 0) return
    if (!await Dialog.confirm({ title: `移除第 ${position + 1} 页？`, message: '本页和校对文字将从本次扫描中移除，不影响相册原图。', confirmLabel: '移除', cancelLabel: '取消' })) return
    if (current.length === 1) return returnHome()
    endComparison()
    const next = current.filter(p => p.id !== id)
    if (next.length < 2) setAllPages(false)
    setSelectedID(next[Math.min(position, next.length - 1)]?.id ?? null)
    setPages(next)
  }

  async function showText() {
    if (page.status === 'pending') {
      try { update(await recognize(page)) } catch {
        await Dialog.alert({ title: '识别失败', message: '可手动输入或重新识别。' })
      }
    }
    await Navigation.present({
      element: <TextRecognition pages={store.value} index={index} onChange={update} />,
      modalPresentationStyle: 'pageSheet'
    })
  }

  async function processed(item: Page, edits?: Edits) {
    if (edits?.mode === 'hd' && !edits.crop) {
      const points = await detectStill(item.original).catch(() => null)
      if (points) {
        let geometry: Edits = { ...modified(undefined, 'hd'), points }
        for (let i = 0; i < edits.turns; i++) geometry = modified(geometry, 'rotate')
        edits = { ...edits, points: geometry.points, crop: 'auto' }
      } else {
        edits = { ...edits, crop: 'checked' }
      }
    }
    const [jpeg, before] = edits ? await renderImages(item.original, edits, 'display') : [item.original]
    if (!jpeg) throw new Error('无法读取处理后的图片。')
    return applyEdit(item, jpeg, edits, before)
  }

  const filtering = useRef<{ id: string, turns: number } | null>(null)
  function rotate() {
    if (lock.current && filtering.current?.id !== page.id) return
    // Repeated taps may arrive before the previous view update is displayed.
    const item = store.value.find(p => p.id === page.id)
    if (!item) return
    endComparison()
    if (filtering.current) filtering.current.turns = (filtering.current.turns + 1) % 4
    update(rotatePage(item))
  }

  async function apply(edits?: Edits) {
    endComparison()
    const next = await processed(page, edits)
    checkBudget(pages.map(item => item.id === next.id ? next : item))
    update(next)
  }

  async function filter(mode: Mode, strength = page.edits?.strength ?? 0.65) {
    const batch = count > 1 && allPages
    const same = (p: Page) => (p.edits?.mode ?? 'color') === mode && (p.edits?.strength ?? 0.65) === strength
    if (lock.current) return false
    endComparison()
    if (batch ? pages.every(same) : same(page)) return true
    await run(async () => {
      const job = { id: page.id, turns: 0 }
      filtering.current = job
      try {
        const next = pages.slice()
        for (let i = 0; i < count; i++) {
          if ((!batch && i !== index) || same(pages[i])) continue
          const edits = { ...modified(pages[i].edits, mode), strength }
          next[i] = await processed(pages[i], edits)
          checkBudget(next, batch ? pages : [])
        }
        // A rotation can finish while the filter is still processing the old orientation.
        for (let i = 0; i < job.turns; i++) next[index] = rotatePage(next[index])
        setPages(next)
      } finally {
        filtering.current = null
      }
    })
    return batch ? store.value.every(same) : store.value.some(p => p.id === page.id && same(p))
  }

  async function startCrop(erase = false) {
    const web = new WebViewController({
      ephemeral: true, settings: { isScrollEnabled: false, bounces: false }
    })
    const result: EditorSession = { erase }
    try {
      if (erase) {
        await web.addScriptMessageHandler('cancel', () => result.close?.())
        await web.addScriptMessageHandler('finish', (edits: Edits) => result.close?.(edits))
      }
      if (!await web.loadHTML(editorHTML(page.original.toBase64String(), page.edits, erase))) throw new Error('无法打开图像编辑器。')
      await Navigation.present({
        element: <CropSheet web={web} session={result} />,
        modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled'
      })
    } finally { web.dispose() }
    if (!result.edits) return
    if (erase) {
      const before = page.edits?.strokes ?? []
      const after = result.edits.strokes ?? []
      if (before.length === after.length && before.every((line, i) => line.length === after[i].length &&
        line.every(([x, y], j) => x === after[i][j][0] && y === after[i][j][1]))) return
    } else {
      const previous = page.edits ?? modified(undefined, 'color')
      if (result.edits.points.every(([x, y], i) =>
        Math.hypot(x - previous.points[i][0], y - previous.points[i][1]) < 1e-7)) return
    }
    await apply(erase ? result.edits : { ...result.edits, crop: 'manual' })
  }

  async function close() {
    if (lock.current) return
    if (!store.value.length) return dismiss()
    await run(async () => {
      if (await Dialog.confirm({ title: '结束本次扫描？', message: '结束后将清空本次扫描并回到首页。请先保存 PDF 或复制需要的文字。', confirmLabel: '结束', cancelLabel: '返回' })) returnHome()
    })
  }

  function content(previewHeight: number, width: number) {
    const inset = page ? 9 : 14
    const barWidth = Math.max(0, width - inset * 2)
    const centerWidth = Math.max(0, barWidth - pageActionFrame.width * 2)
    const adjusting = hasStrength(page?.edits?.mode) || page?.edits?.mode === 'erase'
    const navHeight = adjusting && count > 1 ? 24 : 36
    const navigation = <HStack spacing={3}>
      {count > 1 ? <Button buttonStyle="plain" disabled={index === 0} action={() => select(pages[index - 1]?.id)}>
        <Image systemName="arrowtriangle.left.fill" font={11} foregroundStyle={accent} frame={{ width: 40, height: navHeight }} />
      </Button> : null}
      <Text font={14} fontWeight="semibold" foregroundStyle={secondary} monospacedDigit lineLimit={1} minScaleFactor={0.75} frame={{ minWidth: adjusting && count === 1 ? 34 : 52, minHeight: navHeight }}
        contentShape={{ type: 'rect' }} onLongPressGesture={count > 1 ? () => run(orderPages) : undefined}>{`${index + 1} / ${count}`}</Text>
      {count > 1 ? <Button buttonStyle="plain" disabled={index === count - 1} action={() => select(pages[index + 1]?.id)}>
        <Image systemName="arrowtriangle.right.fill" font={11} foregroundStyle={accent} frame={{ width: 40, height: navHeight }} />
      </Button> : null}
    </HStack>
    return (
      <VStack padding={{ horizontal: inset, top: page ? 6 : Math.max(16, Math.min(128, (Device.screen.height - 480) * 0.28)), bottom: page ? 6 : 18 }} spacing={page ? 6 : 12}>
        {!page ? <VStack padding={20} spacing={24} background={<RoundedRectangle cornerRadius={22} fill={card} stroke={cardStroke} shadow={cardShadow} />}>
          <VStack spacing={16} padding={{ top: 12, bottom: 2 }} frame={{ maxWidth: 'infinity' }}>
            <SVG code={scannerMark} resizable frame={{ width: 240, height: 164 }} />
            <Text font={22} fontWeight="bold" foregroundStyle={ink}>扫描纸质文件</Text>
          </VStack>
          <VStack frame={{ height: 46 }}>
            <GeometryReader>{({ size }: { size: Size }) => {
              const width = Math.max(0, (size.width - 10) / 2)
              const compact = width < 140
              const frame = { width, height: 46, alignment: 'center' as const }
              return <HStack spacing={10}>
                <Button buttonStyle="plain" frame={frame} action={() => run(() => add('camera'))}>
                  <HStack spacing={6} frame={frame} contentShape={{ type: 'rect' }}
                    foregroundStyle="white" background={<RoundedRectangle cornerRadius={15} fill={actionFill} />}>
                    <Image systemName="camera" font={compact ? 14 : 16} fontWeight="semibold" frame={{ width: compact ? 19 : 22 }} />
                    <Text font={compact ? 15 : 16} fontWeight="semibold" lineLimit={1}>拍照扫描</Text>
                  </HStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} action={() => run(() => add('album'))}>
                  <HStack spacing={6} frame={frame} contentShape={{ type: 'rect' }}
                    foregroundStyle={accent} background={<RoundedRectangle cornerRadius={15} fill={softFill} />}>
                    <Image systemName="photo.on.rectangle" font={compact ? 14 : 16} fontWeight="semibold" frame={{ width: compact ? 19 : 22 }} />
                    <Text font={compact ? 15 : 16} fontWeight="semibold" lineLimit={1}>导入图片</Text>
                  </HStack>
                </Button>
              </HStack>
            }}</GeometryReader>
          </VStack>
        </VStack> : null}
        {page ? <VStack spacing={4}>
          <ScrollView axes="horizontal" scrollIndicator="hidden" scrollTargetBehavior="paging" scrollDisabled={busy || viewer.zoom > 1}
            scrollPosition={{ value: page.id, anchor: 'center', onChanged: syncVisiblePage }}
            frame={{ height: previewHeight }}>
            <LazyHStack spacing={0} scrollTargetLayout>
              {pages.map(item => <VStack key={item.id} spacing={0} frame={{ height: previewHeight }}
                containerRelativeFrame={{ axes: 'horizontal', count: 1, span: 1, spacing: 0 }}>
                <GeometryReader>{({ size }: { size: Size }) => {
                  const current = item.id === page.id
                  const image = current && viewer.image ? viewer.image : picture(item)
                  const bounds = {
                    width: Number.isFinite(size.width) && size.width > 0 ? size.width : Math.max(1, Device.screen.width - 18),
                    height: Number.isFinite(size.height) && size.height > 0 ? size.height : previewHeight
                  }
                  const turns = displayTurns(item, current && comparing === item.id)
                  const frame = fitImage(image, bounds, turns)
                  const gestures = current ? viewer.gestures(bounds) : undefined
                  const zoomed = current && viewer.zoom > 1
                  // Keep gesture modifiers off the base image and its layout container.
                  const photo = <Image image={image} resizable scaleToFit frame={orientedSize(frame, turns)} rotationEffect={turns * 90}
                    shadow={{ color: 'rgba(0,0,0,0.12)', radius: 5, x: 0, y: 2 }} />
                  const base = turns % 2 ? <ZStack frame={frame}>{photo}</ZStack> : photo
                  return <VStack frame={{ ...bounds, alignment: 'center' }} clipped={zoomed}>
                    <ZStack alignment="topLeading" frame={frame}>
                      {zoomed ? <ZStack frame={frame} scaleEffect={viewer.zoom} offset={viewer.offset(bounds)}>
                        {base}
                      </ZStack> : base}
                      {gestures ? <Rectangle fill="clear" frame={frame} contentShape={{ type: 'rect' }}
                        onTapGesture={gestures.onTapGesture} onDragGesture={gestures.onDragGesture}
                        simultaneousGesture={gestures.simultaneousGesture} /> : null}
                    </ZStack>
                  </VStack>
                }}</GeometryReader>
              </VStack>)}
            </LazyHStack>
          </ScrollView>
          <HStack spacing={0} frame={{ width: barWidth, height: pageActionFrame.height }}>
            <Button buttonStyle="plain" action={() => run(() => removePage(page.id))}>
              <VStack frame={{ ...pageActionFrame, alignment: 'leading' }} contentShape={{ type: 'rect' }}>
                <Image systemName="trash" font={16} frame={pageIconFrame} foregroundStyle="primary"
                  accessibilityLabel="删除当前页" background={<Circle fill={tile} />} />
              </VStack>
            </Button>
            <HStack spacing={8} frame={{ width: centerWidth, height: pageActionFrame.height }}>
              {!adjusting || count === 1 ? navigation : null}
              {page.edits?.mode === 'erase'
                ? <Button buttonStyle="plain" action={() => run(() => startCrop(true))}>
                  <VStack frame={pageActionFrame} contentShape={{ type: 'rect' }}>
                    <Image systemName="eraser" font={17} frame={pageIconFrame} foregroundStyle="primary"
                      accessibilityLabel="手动擦除" background={<Circle fill={tile} />} />
                  </VStack>
                </Button>
                : adjusting ? <FilterStrength key={`${page.id}:${page.edits?.mode}`} page={page} choose={filter} busy={busy} /> : null}
            </HStack>
            {directTouch ? <VStack frame={{ ...pageActionFrame, alignment: 'trailing' }} contentShape={{ type: 'rect' }}
              onTouchGesture={{ enabled: !!page.comparison, onEvent: compareTouch }}>
              {compareLabel}
            </VStack> : <Button buttonStyle="plain" disabled={!page.comparison} action={() => {
              if (!lock.current) setComparing(comparing === page.id ? null : page.id)
            }}><VStack frame={{ ...pageActionFrame, alignment: 'trailing' }} contentShape={{ type: 'rect' }}>{compareLabel}</VStack></Button>}
          </HStack>
        </VStack> : null}
        {page ? <VStack spacing={7} padding={{ horizontal: 10, vertical: 8 }} background={<RoundedRectangle cornerRadius={18} fill={card} stroke={cardStroke} shadow={cardShadow} />}>
          {count > 1 ? <HStack spacing={4}>
            {adjusting ? navigation : null}
            <Spacer minLength={0} />
            <Button buttonStyle="plain" action={() => { if (!lock.current) setAllPages(!allPages) }}>
              <HStack spacing={5} frame={{ minHeight: 24 }} contentShape={{ type: 'rect' }}>
                <Image font={15} systemName={allPages ? 'checkmark.circle.fill' : 'circle'} foregroundStyle={allPages ? accent : 'secondary'} />
                <Text font={13} fontWeight="medium" lineLimit={1} minScaleFactor={0.85} foregroundStyle={allPages ? accent : secondary}>应用到所有页</Text>
              </HStack>
            </Button>
          </HStack> : null}
          <FilterStrip key={page.id} page={page} choose={filter} />
          <Rectangle fill={hairline} frame={{ height: 0.5 }} />
          <VStack frame={{ height: 46 }}>
            <GeometryReader>{({ size }: { size: Size }) => {
              const frame = { width: Math.max(0, size.width / 5), height: 46, alignment: 'center' as const }
              const toolIcon = (name: string) => <Image systemName={name} foregroundStyle={ink} font={17} fontWeight="medium"
                frame={{ width: 36, height: 27 }} />
              const toolFont = 11
              return <HStack spacing={0} tint={ink}>
                <Menu frame={frame} tint={ink} foregroundStyle={ink} label={<VStack spacing={3} frame={frame} foregroundStyle={ink} contentShape={{ type: 'rect' }}>
                  {toolIcon('photo.on.rectangle')}
                  <Text font={toolFont} fontWeight="medium" lineLimit={1} minScaleFactor={0.86}>继续导入</Text>
                </VStack>}>
                  <Button title="继续拍照" tint={ink} foregroundStyle={ink} systemImage="camera" action={() => run(() => add('camera'))} />
                  <Button title="导入图片" tint={ink} foregroundStyle={ink} systemImage="photo.on.rectangle" action={() => run(() => add('album'))} />
                </Menu>
                <Button buttonStyle="plain" frame={frame} action={rotate}>
                  <VStack spacing={3} frame={frame} contentShape={{ type: 'rect' }}>
                    {toolIcon('rotate.right')}<Text font={toolFont} fontWeight="medium" lineLimit={1} minScaleFactor={0.86}>旋转 90°</Text>
                  </VStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} action={() => run(startCrop)}>
                  <VStack spacing={3} frame={frame} contentShape={{ type: 'rect' }}>
                    {toolIcon('crop')}<Text font={toolFont} fontWeight="medium" lineLimit={1} minScaleFactor={0.86}>四角校正</Text>
                  </VStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} disabled={!page.edits} action={() => run(() => apply())}>
                  <VStack spacing={3} frame={frame} contentShape={{ type: 'rect' }}>
                    {toolIcon('arrow.uturn.backward')}<Text font={toolFont} fontWeight="medium" lineLimit={1} minScaleFactor={0.86}>还原原图</Text>
                  </VStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} action={() => run(showText)}>
                  <VStack spacing={3} frame={frame} contentShape={{ type: 'rect' }}>
                    {toolIcon('text.viewfinder')}<Text font={toolFont} fontWeight="medium" lineLimit={1} minScaleFactor={0.86}>文字识别</Text>
                  </VStack>
                </Button>
              </HStack>
            }}</GeometryReader>
          </VStack>
        </VStack> : null}
      </VStack>
    )
  }

  return <NavigationStack tint={ink}>
    <GeometryReader navigationTitle="scanner" navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: <Button tint={ink} action={close}><Image foregroundStyle={ink} systemName="xmark" /></Button>,
        ...(page ? { primaryAction: <Button tint={ink} action={() => run(() => exportPDF(store.value, 'share'))}><Image foregroundStyle={ink} systemName="square.and.arrow.up" /></Button> } : {})
      }} background={canvas} tint={ink}>
      {({ size }: { size: Size }) => <ScrollView>
        {content(imageAreaHeight(size.height, count > 1), size.width)}
      </ScrollView>}
    </GeometryReader>
  </NavigationStack>
}

async function main() {
  try {
    await Navigation.present({ element: <Scanner />, modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled' })
  } finally { disposeCamera(); clearDisplayCache(); closeRenderer(); Script.exit() }
}
main()
