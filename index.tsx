import {
  Button, Form, GeometryReader, HStack, Image, MagnifyGesture, Navigation, NavigationStack, Script, Section,
  LazyHGrid, LazyHStack, ReorderableForEach, RoundedRectangle, ScrollView, Slider, Spacer, Text, TextField,
  VStack, WebView, useEffect, useObservable, useRef, useState
} from 'scripting'
import { applyEdit, copyText, exportPDF, picture, recognize, scan } from './scan'
import { editorHTML, filterTitles, modes, modified, renderImages } from './editor'
import type { Edits, Mode } from './editor'
import type { Page } from './scan'

function useOperation() {
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)

  async function run(label: string, operation: () => Promise<string | void>) {
    if (lock.current) return
    lock.current = true
    setBusy(label)
    setNotice('')
    try {
      setNotice((await operation()) || '')
    } catch (error) {
      await Dialog.alert({ title: '操作未完成', message: error instanceof Error ? error.message : String(error) })
    } finally {
      lock.current = false
      setBusy('')
    }
  }

  return { busy, setBusy, notice, setNotice, lock, run }
}

function TextRecognition({ pages, index, onChange }: {
  pages: Page[], index: number, onChange: (page: Page) => void
}) {
  const dismiss = Navigation.useDismiss()
  const [page, setPage] = useState(pages[index])
  const { busy, notice, setNotice, lock, run } = useOperation()
  function update(next: Page) {
    setPage(next)
    onChange(next)
  }

  async function retry() {
    if (page.text && !await Dialog.confirm({ title: '重新识别？', message: '识别成功后将替换本页文字。', confirmLabel: '重新识别', cancelLabel: '取消' })) return
    const result = await recognize(page)
    if (!result.text) throw new Error('没有识别到文字，原内容未更改。')
    update(result)
    return '已重新识别本页'
  }

  return <NavigationStack>
    <Form navigationTitle="文字识别" navigationBarTitleDisplayMode="inline"
      toolbar={{ confirmationAction: <Button title="完成" action={() => dismiss()} disabled={!!busy} /> }}
      disabled={!!busy} interactiveDismissDisabled={!!busy} scrollDismissesKeyboard="interactively">
      <Section header={<Text>{`第 ${index + 1} 页`}</Text>}>
        {page.status === 'failed' && page.text ? <Text foregroundStyle="orange" font="caption">识别未成功，以下是处理前的文字。</Text> : null}
        <TextField key={String(index)} title="本页文字" value={page.text} axis="vertical" lineLimit={{ min: 8, max: 24 }}
          prompt={page.status === 'failed' ? '识别失败，可重试或手动输入' : '未检测到文字，可手动输入'}
          onChanged={(text: string) => {
            if (lock.current) return
            setNotice('')
            update({ ...page, text, status: 'edited' })
          }} />
        <HStack>
          <Button title="复制本页" buttonStyle="borderless" action={() => run('复制中…', () => copyText([page]))} />
          <Spacer />
          <Button title="复制全文" buttonStyle="borderless" action={() => run('复制中…', () => copyText(pages.map((p, i) => i === index ? page : p)))} />
          <Spacer />
          <Button title="重新识别" buttonStyle="borderless" action={() => run('识别中…', retry)} />
        </HStack>
      </Section>
      {busy || notice ? <Text font="footnote" foregroundStyle="secondary">{busy || notice}</Text> : null}
    </Form>
  </NavigationStack>
}

type Size = { width: number, height: number }

function ImagePreview({ image, title }: { image: UIImage, title: string }) {
  const dismiss = Navigation.useDismiss()
  const [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const baseZoom = useRef(1)
  const baseOffset = useRef({ x: 0, y: 0 })
  const pinching = useRef(false)

  function resize(value: number, commit: boolean) {
    const scale = Math.max(1, Math.min(5, value))
    const ratio = scale === 1 ? 0 : (scale - 1) / Math.max(0.01, baseZoom.current - 1)
    const next = { x: baseOffset.current.x * ratio, y: baseOffset.current.y * ratio }
    setZoom(scale)
    setOffset(next)
    if (commit) {
      baseZoom.current = scale
      baseOffset.current = next
    }
  }

  function drag(size: Size, shift: Size, ended: boolean) {
    if (pinching.current) return
    if (baseZoom.current === 1) {
      if (ended && shift.height >= 75 && shift.height > Math.abs(shift.width)) dismiss()
      return
    }
    const fit = Math.min(size.width / image.width, size.height / image.height) * baseZoom.current
    const bound = (v: number, delta: number) => Math.sign(v) * Math.min(Math.abs(v), Math.max(0, delta / 2))
    const next = {
      x: bound(baseOffset.current.x + shift.width, image.width * fit - size.width),
      y: bound(baseOffset.current.y + shift.height, image.height * fit - size.height)
    }
    setOffset(next)
    if (ended) baseOffset.current = next
  }

  return <NavigationStack presentationDragIndicator="visible">
    <VStack navigationTitle={title} navigationBarTitleDisplayMode="inline"
      toolbar={{ confirmationAction: <Button title="完成" action={() => dismiss()} /> }}>
      <GeometryReader>{({ size }: { size: Size }) =>
        <VStack frame={{ width: size.width, height: size.height }} clipped
          onTapGesture={{ count: 2, perform: () => resize(zoom > 1 ? 1 : 2, true) }}
          onDragGesture={{ coordinateSpace: 'global',
            onChanged: ({ translation }: { translation: Size }) => drag(size, translation, false),
            onEnded: ({ translation }: { translation: Size }) => drag(size, translation, true) }}
          simultaneousGesture={MagnifyGesture(0.02)
            .onChanged(v => { pinching.current = true; resize(baseZoom.current * v.magnification, false) })
            .onEnded(v => { resize(baseZoom.current * v.magnification, true); pinching.current = false })}>
          <Image image={image} resizable scaleToFit scaleEffect={zoom} offset={offset} />
        </VStack>}
      </GeometryReader>
    </VStack>
  </NavigationStack>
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
        const source = UIImage.fromData(page.original)?.preparingThumbnail({ width: 320, height: 320 })?.toJPEGData(0.9)
        if (!source) return
        const result = await renderImages(source, page.edits ?? modified(undefined, 'color'), true)
        if (!cancelled) setImages(result.map(data => UIImage.fromData(data)))
      } catch {
        if (!cancelled) setImages([])
      }
    }, 140)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [page.id, page.edits?.turns, page.edits?.points, page.edits?.strokes, strength])

  return <VStack spacing={6}>
    <ScrollView axes="horizontal" scrollIndicator="hidden" frame={{ height: 74 }}>
      <HStack spacing={10}>
        {modes.map((mode, i) => <Button key={mode} buttonStyle="plain" action={() => choose(mode)}>
          <VStack spacing={2} padding={{ vertical: 4 }} frame={{ width: 72 }}
            background={<RoundedRectangle cornerRadius={8} fill={selected === mode ? '#00AB92' : 'tertiarySystemFill'} />}>
            {images[i] ? <Image image={images[i]!} resizable scaleToFit frame={{ width: 66, height: 44 }} />
              : <Image systemName="photo" foregroundStyle={selected === mode ? 'white' : 'secondary'} frame={{ height: 44 }} />}
            <Text font="caption" foregroundStyle={selected === mode ? 'white' : 'primary'}>{filterTitles[mode]}</Text>
          </VStack>
        </Button>)}
      </HStack>
    </ScrollView>
    {['bright', 'sharp', 'shadow'].includes(selected) ? <HStack>
      <Text font="caption">强度</Text>
      <Slider min={0} max={1} step={0.05} value={level}
        onChanged={(n: number) => { draft.current = n; setLevel(n) }}
        onEditingChanged={(editing: boolean) => { if (!editing) return choose(selected, draft.current) }} />
      <Text font="caption" monospacedDigit>{`${Math.round(level * 100)}%`}</Text>
    </HStack> : null}
  </VStack>
}

function Scanner() {
  const dismiss = Navigation.useDismiss()
  const store = useObservable<Page[]>(() => [])
  const pages = store.value
  const setPages = (next: Page[]) => store.setValue(next)
  const [selectedID, setSelectedID] = useState<string | null>(null)
  const { busy, setBusy, notice, setNotice, lock, run } = useOperation()
  const index = Math.max(0, pages.findIndex(p => p.id === selectedID))
  const page = pages[index]
  const count = pages.length
  const active = useObservable<{ id: string } | null>(null)

  const [allPages, setAllPages] = useState(false)
  const [erasing, setErasing] = useState(false)
  const [crop, setCrop] = useState<WebViewController | null>(null)
  useEffect(() => () => { crop?.dispose() }, [crop])

  function update(replacement: Page) {
    setPages(store.value.map(p => p.id === replacement.id ? replacement : p))
  }

  async function add(source: 'camera' | 'album') {
    const next = [...pages]
    async function append(image: UIImage) {
      setBusy(`正在识别第 ${next.length + 1} 页…`)
      next.push(await scan(image))
      setPages([...next])
      setSelectedID(next[next.length - 1].id)
    }
    if (source === 'camera') {
      do {
        setBusy('正在拍照…')
        const image = await Photos.takePhoto()
        if (!image) break
        await append(image)
      } while (await Dialog.confirm({
        title: `已添加第 ${next.length} 页`, message: '要继续拍下一页吗？',
        confirmLabel: '继续拍摄', cancelLabel: '完成拍摄'
      }))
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
    const added = next.slice(count)
    if (!added.length) return
    const empty = added.filter(p => !p.text).length
    return `已添加 ${added.length} 页` + (empty ? `，其中 ${empty} 页无文字` : '')
  }

  function select(id: string | number | null) {
    if (typeof id !== 'string' || lock.current || active.value || !store.value.some(p => p.id === id)) return
    setSelectedID(id)
    setNotice('')
  }

  function move(indices: number[], offset: number) {
    const current = store.value
    const from = new Set(indices)
    if (lock.current || !from.size || from.size !== indices.length || !Number.isInteger(offset)
      || offset < 0 || offset > current.length || indices.some(i => !Number.isInteger(i) || !current[i])) return
    const next = current.filter((_, i) => !from.has(i))
    next.splice(offset, 0, ...indices.map(i => current[i]))
    setPages(next)
    setNotice('')
  }

  async function removePage() {
    if (!await Dialog.confirm({ title: `移除第 ${index + 1} 页？`, message: '本页和校对文字将从本次扫描中移除，不影响相册原图。', confirmLabel: '移除', cancelLabel: '取消' })) return
    const next = pages.filter(p => p.id !== page.id)
    if (next.length < 2) setAllPages(false)
    setSelectedID(next[Math.min(index, next.length - 1)]?.id ?? null)
    setPages(next)
  }

  async function preview(item: Page) {
    const position = store.value.findIndex(p => p.id === item.id)
    if (position < 0) return
    setSelectedID(item.id)
    await Navigation.present({
      element: <ImagePreview image={picture(item)} title={`${position + 1} / ${count}`} />,
      modalPresentationStyle: 'pageSheet'
    })
  }

  async function showText() {
    await Navigation.present({
      element: <TextRecognition pages={pages} index={index} onChange={update} />,
      modalPresentationStyle: 'pageSheet'
    })
  }

  async function processed(item: Page, edits?: Edits) {
    const jpeg = edits ? (await renderImages(item.original, edits))[0] : item.original
    if (!jpeg) throw new Error('无法读取处理后的图片。')
    return applyEdit(item, jpeg, edits)
  }

  async function apply(edits?: Edits) {
    const next = await processed(page, edits)
    update(next)
    if (next.status === 'failed') return '图片已更新，文字识别失败，可重新识别'
    if (next.status === 'edited') return '已保留手动校对的文字'
  }

  function filter(mode: Mode, strength = page.edits?.strength ?? 0.65) {
    const batch = count > 1 && allPages
    const same = (p: Page) => (p.edits?.mode ?? 'color') === mode && (p.edits?.strength ?? 0.65) === strength
    if (batch ? pages.every(same) : same(page)) return
    return run('正在应用' + filterTitles[mode] + '…', async () => {
      if (mode === 'erase' && !await Dialog.confirm({
        title: batch ? '对所有页去除手写？' : '去除手写？',
        message: '自动淡化红蓝笔迹，也可能影响彩色正文和印章。黑笔可用手动擦除；切回原图可恢复。',
        confirmLabel: '应用', cancelLabel: '取消'
      })) return
      const settings = (p: Page) => ({ ...modified(p.edits, mode), strength })
      if (!batch) return apply(settings(page))
      const next = pages.slice()
      for (let i = 0; i < count; i++) {
        if (same(pages[i])) continue
        setBusy(`正在处理 ${i + 1} / ${count}`)
        next[i] = await processed(pages[i], settings(pages[i]))
      }
      setPages(next)
      const failed = next.filter(p => p.status === 'failed').length
      return `已应用到 ${count} 页` + (failed ? `，${failed} 页文字需重新识别` : '')
    })
  }

  async function startCrop(erase = false) {
    const web = new WebViewController({ ephemeral: true })
    try {
      await web.addScriptMessageHandler('cancel', () => setCrop(null))
      await web.addScriptMessageHandler('finish', (edits: Edits) => {
        setCrop(null)
        return run(erase ? '正在擦除…' : '正在校正…', () => apply(edits))
      })
      if (!await web.loadHTML(editorHTML(page.original.toBase64String(), page.edits, erase))) throw new Error('无法打开四角校正。')
      setErasing(erase)
      setCrop(web)
    } catch (error) {
      web.dispose()
      throw error
    }
  }

  async function close() {
    if (lock.current) return
    if (!count || await Dialog.confirm({ title: '结束本次扫描？', message: '本次扫描不会自动存档。请先保存 PDF 或复制需要的文字。', confirmLabel: '结束', cancelLabel: '返回' })) dismiss()
  }

  if (crop) return <NavigationStack>
    <WebView controller={crop} navigationTitle={erasing ? '手动擦除' : '四角校正'} navigationBarTitleDisplayMode="inline"
      toolbar={{ cancellationAction: <Button action={() => setCrop(null)}><Image systemName="xmark" /></Button> }} />
  </NavigationStack>

  return <NavigationStack>
    <ScrollView navigationTitle="scanner" navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: <Button disabled={!!busy} action={close}><Image systemName="xmark" /></Button>,
        ...(page ? { primaryAction: <Button disabled={!!busy} action={() => run('移除页面…', removePage)}><Image systemName="trash" /></Button> } : {})
      }} background="systemGroupedBackground">
      <VStack padding spacing={16} disabled={!!busy}>
        <VStack padding spacing={12} background={<RoundedRectangle cornerRadius={20} fill="secondarySystemGroupedBackground" />}>
          {!page ? <VStack spacing={10} padding frame={{ maxWidth: 'infinity' }}>
            <Image systemName="doc.viewfinder" font={48} foregroundStyle="teal" />
            <Text font="headline">扫描纸质文件</Text>
          </VStack> : null}
          <HStack spacing={14}>
            <Button buttonStyle="borderedProminent" action={() => run('打开相机…', () => add('camera'))}>
              <Text frame={{ maxWidth: 'infinity', alignment: 'center' }}>{count ? '继续拍照' : '拍照扫描'}</Text>
            </Button>
            <Button buttonStyle="bordered" action={() => run('选择照片…', () => add('album'))}>
              <HStack spacing={6} frame={{ maxWidth: 'infinity', alignment: 'center' }}>
                <Image systemName="photo.on.rectangle" />
                <Text>导入图片</Text>
              </HStack>
            </Button>
          </HStack>
          {busy || notice ? <Text font="footnote" foregroundStyle="secondary">{busy || notice}</Text> : null}
        </VStack>
        {page ? <VStack padding spacing={9} background={<RoundedRectangle cornerRadius={20} fill="secondarySystemGroupedBackground" />}>
          <ScrollView axes="horizontal" scrollIndicator="hidden" scrollTargetBehavior="paging"
            scrollPosition={{ value: page.id, anchor: 'center', onChanged: select }}
            frame={{ height: 280 }}>
            <LazyHStack spacing={0} scrollTargetLayout>
              {pages.map(item => <VStack key={item.id} spacing={0}
                containerRelativeFrame={{ axes: 'horizontal', count: 1, span: 1, spacing: 0 }}>
                <Image image={item.preview} resizable scaleToFit frame={{ maxWidth: 'infinity', height: 280 }}
                  onTapGesture={() => run('打开预览…', () => preview(item))} />
              </VStack>)}
            </LazyHStack>
          </ScrollView>
          {count > 1 ? <HStack spacing={12}>
            <Button buttonStyle="plain" disabled={index === 0} action={() => select(pages[index - 1]?.id)}>
              <Image systemName="arrowtriangle.left.fill" font={12} frame={{ width: 44, height: 36 }} />
            </Button>
            <Text font="subheadline" monospacedDigit>{`${index + 1} / ${count}`}</Text>
            <Button buttonStyle="plain" disabled={index === count - 1} action={() => select(pages[index + 1]?.id)}>
              <Image systemName="arrowtriangle.right.fill" font={12} frame={{ width: 44, height: 36 }} />
            </Button>
          </HStack> : null}
          {count > 1 ? <VStack spacing={6}>
            <ScrollView axes="horizontal" frame={{ height: 64 }}>
              <LazyHGrid rows={[{ size: 60 }]} spacing={8}>
                <ReorderableForEach active={active} data={pages.map(p => ({ id: p.id }))} onMove={move}
                  builder={(item: { id: string }, i: number) => <VStack key={item.id} spacing={3}
                    onTapGesture={() => select(item.id)} frame={{ width: 52, height: 58 }}
                    background={<RoundedRectangle cornerRadius={10} fill={item.id === page.id ? 'blue' : 'tertiarySystemFill'} />}>
                    <Image image={pages[i].preview} resizable scaleToFit frame={{ width: 44, height: 34 }} />
                    <Text font="caption" foregroundStyle={item.id === page.id ? 'white' : 'secondary'}>{String(i + 1)}</Text>
                  </VStack>} />
              </LazyHGrid>
            </ScrollView>
          </VStack> : null}
          {count > 1 || page.edits?.mode === 'erase' ? <HStack>
            {page.edits?.mode === 'erase' ? <Button title="手动擦除" systemImage="eraser" buttonStyle="borderless" action={() => run('打开擦除…', () => startCrop(true))} /> : null}
            <Spacer />
            {count > 1 ? <Button buttonStyle="plain" action={() => setAllPages(!allPages)}>
              <HStack spacing={5}>
                <Image systemName={allPages ? 'checkmark.circle.fill' : 'circle'} foregroundStyle={allPages ? '#00AB92' : 'secondary'} />
                <Text font="footnote" foregroundStyle="secondary">应用到所有页</Text>
              </HStack>
            </Button> : null}
          </HStack> : null}
          <FilterStrip key={page.id} page={page} choose={filter} />
          <HStack spacing={4}>
            <Button buttonStyle="plain" action={() => run('正在旋转…', () => apply(modified(page.edits, 'rotate')))}>
              <VStack spacing={5} frame={{ maxWidth: 'infinity' }}>
                <Image systemName="rotate.right" font={19} /><Text font="caption">旋转 90°</Text>
              </VStack>
            </Button>
            <Button buttonStyle="plain" action={() => run('打开校正…', startCrop)}>
              <VStack spacing={5} frame={{ maxWidth: 'infinity' }}>
                <Image systemName="crop" font={19} /><Text font="caption">四角校正</Text>
              </VStack>
            </Button>
            <Button buttonStyle="plain" disabled={!page.edits} action={() => run('正在还原…', () => apply())}>
              <VStack spacing={5} frame={{ maxWidth: 'infinity' }}>
                <Image systemName="arrow.uturn.backward" font={19} /><Text font="caption">还原原图</Text>
              </VStack>
            </Button>
            <Button buttonStyle="plain" action={() => run('查看文字…', showText)}>
              <VStack spacing={5} frame={{ maxWidth: 'infinity' }}>
                <Image systemName="text.viewfinder" font={19} /><Text font="caption">文字识别</Text>
              </VStack>
            </Button>
          </HStack>
        </VStack> : null}
        {page ? <VStack padding spacing={12} background={<RoundedRectangle cornerRadius={20} fill="secondarySystemGroupedBackground" />}>
          <Text font="subheadline" foregroundStyle="secondary">{`导出 PDF · 共 ${count} 页`}</Text>
          <HStack>
            <Button title="存储到「文件」" systemImage="folder" action={() => run('生成 PDF…', () => exportPDF(pages, 'save', setBusy))} />
            <Spacer />
            <Button title="分享 PDF" systemImage="square.and.arrow.up" action={() => run('生成 PDF…', () => exportPDF(pages, 'share', setBusy))} />
          </HStack>
        </VStack> : null}
      </VStack>
    </ScrollView>
  </NavigationStack>
}

async function main() {
  try {
    await Navigation.present({ element: <Scanner />, modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled' })
  } finally { Script.exit() }
}
main()
