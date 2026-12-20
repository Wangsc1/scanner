import {
  Button, Circle, Divider, Form, GeometryReader, HStack, Image, MagnifyGesture, Menu, Navigation, NavigationStack, Script, Section,
  LazyVGrid, LazyHStack, Rectangle, ReorderableForEach, RoundedRectangle, ScrollView, Slider, Spacer, SVG, Text, TextField,
  VStack, WebView, ZStack, modifiers, useEffect, useObservable, useRef, useState
} from 'scripting'
import { applyEdit, copyText, exportPDF, picture, preparePage, recognize } from './scan'
import { captureDocuments, defaultScanMode, disposeCamera, type MountFinder } from './camera'
import { detectStill } from './detect'
import { closeRenderer, editorHTML, filterTitles, modes, modified, renderImages } from './editor'
import type { Edits, Mode } from './editor'
import type { Page } from './scan'

const ink = { light: '#000000', dark: '#FFFFFF' } as const
const accent = { light: '#007D70', dark: '#59DFCA' } as const
const actionFill = { light: '#007D70', dark: '#006D62' } as const
const softFill = { light: '#E1F4EF', dark: '#143A35' } as const
const canvas = { light: '#F3F4F6', dark: '#0B0B0C' } as const
const card = { light: '#FFFFFF', dark: '#1C1C1E' } as const
const tile = { light: '#F1F3F4', dark: '#2C2C2E' } as const
const scannerMark = `<svg xmlns="http://www.w3.org/2000/svg" width="164" height="144" viewBox="0 0 164 144">
  <rect x="12" y="2" width="140" height="140" rx="44" fill="#079980" fill-opacity="0.11"/>
  <path d="M50 31H39Q33 31 33 37V48M114 31H125Q131 31 131 37V48M33 96V107Q33 113 39 113H50M114 113H125Q131 113 131 107V96" fill="none" stroke="#0AA78F" stroke-width="3.5" stroke-linecap="round"/>
  <rect x="54" y="36" width="61" height="82" rx="8" fill="#008170" opacity=".17" transform="rotate(7 84 77)"/>
  <path d="M59 32H96L113 49V105Q113 112 106 112H59Q52 112 52 105V39Q52 32 59 32Z" fill="#fff" stroke="#96D7CA" stroke-width="1.5"/>
  <path d="M96 32V43Q96 49 102 49H113" fill="#BCEAE0"/>
  <path d="M64 53H83M64 63H100M64 85H100M64 95H89" stroke="#80A8A2" stroke-width="3.5" stroke-linecap="round"/>
  <rect x="47" y="69" width="71" height="12" rx="6" fill="#2EE0B3" fill-opacity=".2"/>
  <path d="M40 75H124" stroke="#009A80" stroke-width="3.5" stroke-linecap="round"/>
</svg>`

function useOperation(showBusy = true) {
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)

  async function run(operation: () => Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    if (showBusy) setBusy(true)

    try {
      await operation()
    } catch (error) {
      await Dialog.alert({ title: '操作未完成', message: error instanceof Error ? error.message : String(error) })
    } finally {
      lock.current = false
      if (showBusy) setBusy(false)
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
    for (let i = 0; i < list.length; i++) {
      if (list[i].status !== 'pending') continue
      list[i] = await recognize(list[i])
      onChange(list[i])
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
      <Section header={<HStack spacing={6}>
        <Image systemName="doc.text" foregroundStyle={accent} />
        <Text font="subheadline" fontWeight="medium" monospacedDigit>{`${index + 1} / ${pages.length}`}</Text>
      </HStack>}>
        <TextField key={String(index)} title="本页文字" disabled={busy} value={page.text} axis="vertical" font="body" lineLimit={{ min: 10, max: 24 }}
          onChanged={(text: string) => {
            if (lock.current) return
            update({ ...page, text, status: 'edited' })
          }} />
        <HStack spacing={8} tint={accent} font="subheadline" padding={{ vertical: 6 }}>
          <Button title="复制本页" buttonStyle="borderless" action={() => run(() => copyText([page]))} />
          <Spacer />
          <Button title="复制全文" buttonStyle="borderless" action={() => run(copyAll)} />
          <Spacer />
          <Button title="重新识别" buttonStyle="borderless" action={() => run(retry)} />
        </HStack>
      </Section>
    </Form>
  </NavigationStack>
}

type Size = { width: number, height: number }

function validImage(image: UIImage | null | undefined): image is UIImage {
  return !!image && Number.isFinite(image.width) && image.width > 0 && Number.isFinite(image.height) && image.height > 0
}

function fitImage(image: UIImage, size: Size) {
  const { width, height } = size
  if (!validImage(image)) return { width, height }
  const scale = Math.min(width / image.width, height / image.height)
  return { width: Math.max(1, image.width * scale), height: Math.max(1, image.height * scale) }
}

function useMainImage(page: Page | undefined, comparing: boolean) {
  const source = useRef<{ id: string, edits?: Edits } | null>(null)
  const [loaded, setLoaded] = useState<UIImage | null>(null)
  useEffect(() => {
    source.current = null
    setLoaded(null)
    if (!page) return
    let visible = true
    const load = () => picture(page).then(image => {
      if (!visible || !validImage(image)) return
      source.current = { id: page.id, edits: page.edits }
      setLoaded(image)
    }).catch(() => {
      if (visible) Dialog.alert({ title: '高清图片读取失败', message: '当前显示的是工作图，请重新处理该页。' })
    })
    const timer = setTimeout(load, page.edits ? 90 : 0)
    return () => { visible = false; clearTimeout(timer) }
  }, [page?.id, page?.edits])
  const full = source.current
  const high = !comparing && page && full && full.id === page.id && full.edits === page.edits ? loaded : null
  const image = comparing && page?.comparison ? page.comparison : page?.preview
  const [{ zoom, offset }, setTransform] = useState({ zoom: 1, offset: { x: 0, y: 0 } })
  const baseZoom = useRef(1)
  const baseOffset = useRef({ x: 0, y: 0 })
  const pinching = useRef(false)

  function resize(value: number, commit: boolean) {
    const scale = Math.max(1, Math.min(5, value))
    const ratio = scale === 1 ? 0 : (scale - 1) / Math.max(0.01, baseZoom.current - 1)
    const next = { x: baseOffset.current.x * ratio, y: baseOffset.current.y * ratio }
    setTransform({ zoom: scale, offset: next })
    if (commit) {
      baseZoom.current = scale
      baseOffset.current = next
    }
  }

  function drag(size: Size, shift: Size, ended: boolean) {
    if (!image || pinching.current || baseZoom.current === 1) return
    const fitted = fitImage(image, size)
    const bound = (v: number, delta: number) => Math.sign(v) * Math.min(Math.abs(v), Math.max(0, delta / 2))
    const next = {
      x: bound(baseOffset.current.x + shift.width, fitted.width * baseZoom.current - size.width),
      y: bound(baseOffset.current.y + shift.height, fitted.height * baseZoom.current - size.height)
    }
    setTransform({ zoom: baseZoom.current, offset: next })
    if (ended) baseOffset.current = next
  }

  useEffect(() => {
    pinching.current = false
    if (baseZoom.current !== 1 || zoom !== 1) resize(1, true)
  }, [page?.id, page?.edits?.turns, page?.edits?.points])

  function gestures(size: Size) {
    return {
      onTapGesture: { count: 2, perform: () => resize(zoom > 1 ? 1 : 2, true) },
      onDragGesture: zoom > 1 ? {
        coordinateSpace: 'global' as const,
        onChanged: ({ translation }: { translation: Size }) => drag(size, translation, false),
        onEnded: ({ translation }: { translation: Size }) => drag(size, translation, true)
      } : undefined,
      simultaneousGesture: MagnifyGesture(0.02)
        .onChanged(v => { pinching.current = true; resize(baseZoom.current * v.magnification, false) })
        .onEnded(v => { resize(baseZoom.current * v.magnification, true); pinching.current = false })
    }
  }
  return { high, zoom, offset, gestures }
}

function FilterStrip({ page, choose }: { page: Page, choose: (mode: Mode, strength?: number) => Promise<void> | undefined }) {
  const [images, setImages] = useState<(UIImage | null)[]>([])
  const selected = page.edits?.mode ?? 'color'
  const strength = page.edits?.strength ?? 0.65
  const [level, setLevel] = useState(strength)
  const draft = useRef(strength)
  useEffect(() => { draft.current = strength; setLevel(strength) }, [selected, strength])
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const source = UIImage.fromData(page.working)?.preparingThumbnail({ width: 320, height: 320 })?.toJPEGData(0.9)
        if (!source) return
        const result = await renderImages(source, page.edits ?? modified(undefined, 'color'), 'samples')
        if (!cancelled) {
          setImages(result.map(data => UIImage.fromData(data)))
          if (!page.edits?.crop) void detectStill(page.working).catch(() => null)
        }
      } catch {
        if (!cancelled) setImages([])
      }
    }, 140)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [page.id, page.edits?.turns, page.edits?.points, page.edits?.strokes, strength])

  return <VStack spacing={6}>
    <ScrollView axes="horizontal" scrollIndicator="hidden" frame={{ height: 62 }}>
      <HStack spacing={8}>
        {modes.map((mode, i) => <Button key={mode} buttonStyle="plain" action={() => choose(mode)}>
          <VStack spacing={3} padding={{ vertical: 4 }} frame={{ width: 62 }}
            background={<RoundedRectangle cornerRadius={10} fill={selected === mode ? actionFill : tile} />}>
            {images[i] ? <Image image={images[i]!} resizable scaleToFit frame={{ width: 54, height: 35 }} />
              : <Image systemName="photo" foregroundStyle={selected === mode ? 'white' : 'secondary'} frame={{ height: 35 }} />}
            <Text font={11} lineLimit={1} fontWeight={selected === mode ? 'semibold' : 'regular'} foregroundStyle={selected === mode ? 'white' : 'primary'}>{filterTitles[mode]}</Text>
          </VStack>
        </Button>)}
      </HStack>
    </ScrollView>
    {['bright', 'sharp', 'shadow'].includes(selected) ? <HStack>
      <Text font="caption">强度</Text>
      <Slider tint={accent} min={0} max={1} step={0.05} value={level}
        onChanged={(n: number) => { draft.current = n; setLevel(n) }}
        onEditingChanged={(editing: boolean) => { if (!editing) return choose(selected, draft.current) }} />
      <Text font="caption" monospacedDigit>{`${Math.round(level * 100)}%`}</Text>
    </HStack> : null}
  </VStack>
}

function Viewfinder({ web, mount }: { web: WebViewController, mount: MountFinder }) {
  const dismiss = Navigation.useDismiss()
  useEffect(() => { mount(() => dismiss()) }, [])
  return <WebView controller={web} ignoresSafeArea interactiveDismissDisabled={true}
    frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }} background="black" />
}

function CropSheet({ web, commit }: { web: WebViewController, commit: (edits: Edits) => void }) {
  const dismiss = Navigation.useDismiss()
  const { busy, run } = useOperation()
  async function finish() {
    const edits = await web.evaluateJavaScript<Edits | null>('return window.getCropEdits()')
    if (!edits || edits.points?.length !== 4) throw new Error('暂时无法读取四角位置。')
    commit(edits)
    dismiss()
  }
  return <NavigationStack tint={ink}>
    <VStack navigationTitle="四角校正" navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: <Button tint={ink} action={() => { if (!busy) dismiss() }}><Image systemName="xmark" foregroundStyle={ink} /></Button>,
        confirmationAction: <Button title="完成" tint={ink} foregroundStyle={ink} action={() => run(finish)} />
      }} interactiveDismissDisabled={true}>
      <WebView controller={web} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }} />
    </VStack>
  </NavigationStack>
}

const previewHeight = Math.max(368, Math.min(552, Device.screen.height - 410))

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

  return <NavigationStack tint={accent}>
    <ScrollView navigationTitle="调整顺序" navigationBarTitleDisplayMode="inline" background={canvas}
      toolbar={{
        cancellationAction: <Button action={() => dismiss()}><Image systemName="xmark" /></Button>,
        confirmationAction: <Button title="完成" action={save} />
      }}>
      <LazyVGrid columns={[{ size: { type: 'flexible' } }]} spacing={8} padding={16}>
        <ReorderableForEach active={active} data={rows.value} onMove={move}
          builder={(row: OrderRow) => <HStack key={row.id} spacing={12} padding={16}
            background={<RoundedRectangle cornerRadius={14} fill={row.id === selected ? softFill : card} />}>
            <Image systemName="doc.text" foregroundStyle={accent} />
            <Text monospacedDigit>{`第 ${row.initial + 1} 页`}</Text>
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
  const { lock, run } = useOperation(false)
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

  const compareLabel = page ? <HStack spacing={3} frame={{ width: 56, height: 30 }}
    background={<RoundedRectangle cornerRadius={10} fill={comparing === page.id ? actionFill : tile} />}
    foregroundStyle={comparing === page.id ? 'white' : page.comparison ? 'primary' : 'secondary'}>
    <Image systemName="rectangle.lefthalf.filled" font={12} />
    <Text font={12} fontWeight="medium" lineLimit={1}>{!page.comparison ? '原图' : comparing === page.id ? '返回' : '对比'}</Text>
  </HStack> : null

  const [allPages, setAllPages] = useState(false)
  const viewer = useMainImage(page, comparing === page?.id)

  function update(replacement: Page) {
    setPages(store.value.map(p => p.id === replacement.id ? replacement : p))
  }

  async function add(source: 'camera' | 'album') {
    endComparison()
    const next = [...pages]
    let uncorrected = 0
    async function append(image: UIImage, points?: number[][] | null, mode: Mode = source === 'camera' ? defaultScanMode : 'color', captured?: Data) {
      const raw = preparePage(image, captured)
      if (source === 'camera' && points === undefined) {
        try { points = await detectStill(raw.working) } catch { points = null }
      }
      let result: Page
      if (points || mode !== 'color') {
        const edits = modified(undefined, mode)
        if (points) { edits.points = points; edits.crop = 'auto' }
        else if (source === 'camera') edits.crop = 'checked'
        try { result = await processed(raw, edits) } catch {
          uncorrected++
          result = raw
        }
      } else {
        result = raw
      }
      next.push(result)
      setPages([...next])
      setSelectedID(result.id)
    }
    if (source === 'camera') {
      const session = await captureDocuments(async (web, mount) => {
        await Navigation.present({
          element: <Viewfinder web={web} mount={mount} />,
          modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled'
        })
      })
      for (const shot of session.shots) {
        const image = UIImage.fromData(shot.jpeg)
        if (image) await append(image, shot.points, shot.mode, shot.jpeg)
      }
      if (session.native) {
        const image = await Photos.takePhoto()
        if (image) await append(image)
      }
    } else {
      const items = await Photos.pick({ filter: PHPickerFilter.images(), limit: 0 })
      const skipped: number[] = []
      for (let i = 0; i < items.length; i++) {
        try {
          const image = await items[i].uiImage()
          if (!image) skipped.push(i + 1)
          else await append(image)
        } catch { skipped.push(i + 1) }
      }
      if (skipped.length) await Dialog.alert({
        title: '部分照片未导入', message: `所选照片中第 ${skipped.join('、')} 张无法读取，请检查后重新添加。`
      })
    }
    if (uncorrected) await Dialog.alert({ title: '图片处理失败', message: `${uncorrected} 页保留原图。` })
  }

  function select(id: string | number | null) {
    if (typeof id !== 'string' || lock.current || !store.value.some(p => p.id === id)) return
    if (id === selectedID) return
    endComparison()
    setSelectedID(id)
  }

  async function orderPages() {
    if (count < 2) return
    endComparison()
    await Navigation.present({
      element: <PageOrder pages={pages} selected={page.id} onSave={setPages} />,
      modalPresentationStyle: 'pageSheet'
    })
  }

  async function removePage(id: string) {
    const current = store.value
    const position = current.findIndex(p => p.id === id)
    if (position < 0) return
    if (!await Dialog.confirm({ title: `移除第 ${position + 1} 页？`, message: '本页和校对文字将从本次扫描中移除，不影响相册原图。', confirmLabel: '移除', cancelLabel: '取消' })) return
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
      const points = await detectStill(item.working).catch(() => null)
      if (points) {
        let geometry: Edits = { ...modified(undefined, 'hd'), points }
        for (let i = 0; i < edits.turns; i++) geometry = modified(geometry, 'rotate')
        edits = { ...edits, points: geometry.points, crop: 'auto' }
      } else {
        edits = { ...edits, crop: 'checked' }
      }
    }
    const [jpeg, before] = edits ? await renderImages(item.working, edits, 'preview') : [item.working]
    if (!jpeg) throw new Error('无法读取处理后的图片。')
    return applyEdit(item, jpeg, edits, before)
  }

  async function apply(edits?: Edits) {
    endComparison()
    const next = await processed(page, edits)
    update(next)
  }

  function filter(mode: Mode, strength = page.edits?.strength ?? 0.65) {
    const batch = count > 1 && allPages
    const same = (p: Page) => (p.edits?.mode ?? 'color') === mode && (p.edits?.strength ?? 0.65) === strength
    if (lock.current) return
    endComparison()
    if (batch ? pages.every(same) : same(page)) return
    return run(async () => {
      const settings = (p: Page) => ({ ...modified(p.edits, mode), strength })
      if (!batch) return apply(settings(page))
      const next = pages.slice()
      for (let i = 0; i < count; i++) {
        if (same(pages[i])) continue
        next[i] = await processed(pages[i], settings(pages[i]))
      }
      setPages(next)
    })
  }

  async function startCrop(erase = false) {
    const web = new WebViewController(erase ? { ephemeral: true } : {
      ephemeral: true, settings: { isScrollEnabled: false, bounces: false }
    })
    const result: { edits?: Edits } = {}
    try {
      if (erase) {
        await web.addScriptMessageHandler('cancel', () => web.dismiss())
        await web.addScriptMessageHandler('finish', (edits: Edits) => {
          result.edits = edits
          web.dismiss()
        })
      }
      if (!await web.loadHTML(editorHTML(page.original.toBase64String(), page.edits, erase))) throw new Error('无法打开图像编辑器。')
      if (erase) {
        await web.present({ navigationTitle: '手动擦除' })
      } else {
        await Navigation.present({
          element: <CropSheet web={web} commit={edits => { result.edits = edits }} />,
          modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled'
        })
      }
    } finally { web.dispose() }
    if (result.edits) await apply(erase ? result.edits : { ...result.edits, crop: 'manual' })
  }

  async function close() {
    if (lock.current) return
    if (!count || await Dialog.confirm({ title: '结束本次扫描？', message: '本次扫描不会自动存档。请先保存 PDF 或复制需要的文字。', confirmLabel: '结束', cancelLabel: '返回' })) dismiss()
  }

  return <NavigationStack tint={ink}>
    <ScrollView navigationTitle="scanner" navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: <Button tint={ink} action={close}><Image foregroundStyle={ink} systemName="xmark" /></Button>,
        ...(page ? { primaryAction: <Button tint={ink} action={() => run(() => exportPDF(store.value, 'share'))}><Image foregroundStyle={ink} systemName="square.and.arrow.up" /></Button> } : {})
      }} background={canvas} tint={ink}>
      <VStack padding={{ horizontal: page ? 9 : 14, top: page ? 8 : 42, bottom: page ? 8 : 18 }} spacing={page ? 8 : 12}>
        {!page ? <VStack padding={20} spacing={26} background={<RoundedRectangle cornerRadius={24} fill={card} />}>
          <VStack spacing={20} padding={{ top: 20, bottom: 8 }} frame={{ maxWidth: 'infinity' }}>
            <SVG code={scannerMark} resizable frame={{ width: 164, height: 144 }} />
            <Text font={21} fontWeight="semibold">扫描纸质文件</Text>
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
                    <Image systemName="camera" font={compact ? 14 : 16} />
                    <Text font={compact ? 15 : 16} fontWeight="semibold" lineLimit={1}>拍照扫描</Text>
                  </HStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} action={() => run(() => add('album'))}>
                  <HStack spacing={6} frame={frame} contentShape={{ type: 'rect' }}
                    foregroundStyle={accent} background={<RoundedRectangle cornerRadius={15} fill={softFill} />}>
                    <Image systemName="photo.on.rectangle" font={compact ? 14 : 16} />
                    <Text font={compact ? 15 : 16} fontWeight="medium" lineLimit={1}>导入图片</Text>
                  </HStack>
                </Button>
              </HStack>
            }}</GeometryReader>
          </VStack>
        </VStack> : null}
        {page ? <VStack padding={{ horizontal: 4, vertical: 8 }} spacing={4} background={<RoundedRectangle cornerRadius={22} fill={card} />}>
          <ScrollView axes="horizontal" scrollIndicator="hidden" scrollTargetBehavior="paging" scrollDisabled={viewer.zoom > 1}
            scrollPosition={{ value: page.id, anchor: 'center', onChanged: select }}
            frame={{ height: previewHeight }}>
            <LazyHStack spacing={0} scrollTargetLayout>
              {pages.map(item => <VStack key={item.id} spacing={0} frame={{ height: previewHeight }}
                containerRelativeFrame={{ axes: 'horizontal', count: 1, span: 1, spacing: 0 }}>
                <GeometryReader>{({ size }: { size: Size }) => {
                  const current = item.id === page.id
                  const image = comparing === item.id && validImage(item.comparison) ? item.comparison : item.preview
                  const bounds = {
                    width: Number.isFinite(size.width) && size.width > 0 ? size.width : Math.max(1, Device.screen.width - 26),
                    height: Number.isFinite(size.height) && size.height > 0 ? size.height : previewHeight
                  }
                  const frame = fitImage(image, bounds)
                  const high = current && validImage(viewer.high) ? viewer.high : null
                  const gestures = current ? viewer.gestures(bounds) : undefined
                  const zoomed = current && viewer.zoom > 1
                  // Keep gesture modifiers off the base image and its layout container.
                  const base = <Image image={image} resizable scaleToFit frame={frame}
                    shadow={{ color: 'rgba(0,0,0,0.12)', radius: 5, x: 0, y: 2 }} />
                  const detail = high ? <Image image={high} resizable scaleToFit frame={frame} /> : null
                  return <VStack frame={{ ...bounds, alignment: 'center' }} clipped={zoomed}>
                    <ZStack alignment="topLeading" frame={frame}>
                      {zoomed ? <ZStack frame={frame} scaleEffect={viewer.zoom} offset={viewer.offset}>
                        {base}{detail}
                      </ZStack> : base}
                      {zoomed ? null : detail}
                      {gestures ? <Rectangle fill="clear" frame={frame} contentShape={{ type: 'rect' }}
                        onTapGesture={gestures.onTapGesture} onDragGesture={gestures.onDragGesture}
                        simultaneousGesture={gestures.simultaneousGesture} /> : null}
                      <Button buttonStyle="plain" action={() => run(() => removePage(item.id))}>
                        <VStack frame={{ width: 44, height: 44 }} contentShape={{ type: 'rect' }}>
                          <Image systemName="trash" font={16} foregroundStyle="white" frame={{ width: 30, height: 30 }}
                            background={<Circle fill="black" opacity={0.45} />} />
                        </VStack>
                      </Button>
                    </ZStack>
                  </VStack>
                }}</GeometryReader>
              </VStack>)}
            </LazyHStack>
          </ScrollView>
          <HStack spacing={0}>
            <Text frame={{ width: 70 }}>{''}</Text>
            <Spacer />
            <HStack spacing={3}>
              {count > 1 ? <Button buttonStyle="plain" disabled={index === 0} action={() => select(pages[index - 1]?.id)}>
                <Image systemName="arrowtriangle.left.fill" font={11} foregroundStyle={accent} frame={{ width: 40, height: 36 }} />
              </Button> : null}
              <Text font={14} fontWeight="semibold" monospacedDigit frame={{ minWidth: 52, height: 36 }}
                contentShape={{ type: 'rect' }} onLongPressGesture={count > 1 ? () => run(orderPages) : undefined}>{`${index + 1} / ${count}`}</Text>
              {count > 1 ? <Button buttonStyle="plain" disabled={index === count - 1} action={() => select(pages[index + 1]?.id)}>
                <Image systemName="arrowtriangle.right.fill" font={11} foregroundStyle={accent} frame={{ width: 40, height: 36 }} />
              </Button> : null}
            </HStack>
            <Spacer />
            {directTouch ? <VStack frame={{ width: 70, height: 44 }}
              onTouchGesture={{ enabled: !!page.comparison, onEvent: compareTouch }}>
              {compareLabel}
            </VStack> : <Button buttonStyle="plain" disabled={!page.comparison} action={() => {
              if (!lock.current) setComparing(comparing === page.id ? null : page.id)
            }}><VStack frame={{ width: 70, height: 44 }} contentShape={{ type: 'rect' }}>{compareLabel}</VStack></Button>}
          </HStack>
        </VStack> : null}
        {page ? <VStack spacing={7} padding={{ horizontal: 10, vertical: 8 }} background={<RoundedRectangle cornerRadius={22} fill={card} />}>
          {count > 1 || page.edits?.mode === 'erase' ? <HStack>
            {page.edits?.mode === 'erase' ? <Button title="手动擦除" systemImage="eraser" buttonStyle="borderless" action={() => run(() => startCrop(true))} /> : null}
            <Spacer />
            {count > 1 ? <Button buttonStyle="plain" action={() => { if (!lock.current) setAllPages(!allPages) }}>
              <HStack spacing={5}>
                <Image systemName={allPages ? 'checkmark.circle.fill' : 'circle'} foregroundStyle={allPages ? accent : 'secondary'} />
                <Text font="footnote" foregroundStyle="secondary">应用到所有页</Text>
              </HStack>
            </Button> : null}
          </HStack> : null}
          <FilterStrip key={page.id} page={page} choose={filter} />
          <Divider />
          <VStack frame={{ height: 46 }}>
            <GeometryReader>{({ size }: { size: Size }) => {
              const frame = { width: Math.max(0, size.width / 5), height: 46, alignment: 'center' as const }
              const toolFont = 11
              return <HStack spacing={0} tint={ink}>
                <Menu frame={frame} tint={ink} foregroundStyle={ink} label={<VStack spacing={4} frame={frame} foregroundStyle={ink} contentShape={{ type: 'rect' }}>
                  <Image systemName="photo.on.rectangle" font={17} frame={{ height: 20 }} />
                  <Text font={toolFont} fontWeight="medium" lineLimit={1}>继续导入</Text>
                </VStack>}>
                  <Button title="继续拍照" tint={ink} foregroundStyle={ink} systemImage="camera" action={() => run(() => add('camera'))} />
                  <Button title="导入图片" tint={ink} foregroundStyle={ink} systemImage="photo.on.rectangle" action={() => run(() => add('album'))} />
                </Menu>
                <Button buttonStyle="plain" frame={frame} action={() => run(() => apply(modified(page.edits, 'rotate')))}>
                  <VStack spacing={4} frame={frame} contentShape={{ type: 'rect' }}>
                    <Image systemName="rotate.right" font={17} frame={{ height: 20 }} /><Text font={toolFont} fontWeight="medium" lineLimit={1}>旋转 90°</Text>
                  </VStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} action={() => run(startCrop)}>
                  <VStack spacing={4} frame={frame} contentShape={{ type: 'rect' }}>
                    <Image systemName="crop" font={17} frame={{ height: 20 }} /><Text font={toolFont} fontWeight="medium" lineLimit={1}>四角校正</Text>
                  </VStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} disabled={!page.edits} action={() => run(() => apply())}>
                  <VStack spacing={4} frame={frame} contentShape={{ type: 'rect' }}>
                    <Image systemName="arrow.uturn.backward" font={17} frame={{ height: 20 }} /><Text font={toolFont} fontWeight="medium" lineLimit={1}>还原原图</Text>
                  </VStack>
                </Button>
                <Button buttonStyle="plain" frame={frame} action={() => run(showText)}>
                  <VStack spacing={4} frame={frame} contentShape={{ type: 'rect' }}>
                    <Image systemName="text.viewfinder" foregroundStyle={ink} font={17} frame={{ height: 20 }} /><Text font={toolFont} fontWeight="medium" lineLimit={1}>文字识别</Text>
                  </VStack>
                </Button>
              </HStack>
            }}</GeometryReader>
          </VStack>
        </VStack> : null}
      </VStack>
    </ScrollView>
  </NavigationStack>
}

async function main() {
  try {
    await Navigation.present({ element: <Scanner />, modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled' })
  } finally { disposeCamera(); closeRenderer(); Script.exit() }
}
main()
