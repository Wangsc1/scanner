import {
  Button, Form, GeometryReader, HStack, Image, MagnifyGesture, Navigation, NavigationStack, Script, Section,
  LazyHGrid, ReorderableForEach, RoundedRectangle, ScrollView, Spacer, Text, TextField,
  VStack, useObservable, useRef, useState
} from 'scripting'
import { applyEdit, copyText, exportPDF, picture, recognize, scan } from './scan'
import { editImage } from './editor'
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

function Scanner() {
  const dismiss = Navigation.useDismiss()
  const store = useObservable<Page[]>(() => [])
  const pages = store.value
  const setPages = (next: Page[]) => store.setValue(next)
  const [index, setIndex] = useState(0)
  const { busy, setBusy, notice, setNotice, lock, run } = useOperation()
  const page = pages[index]
  const count = pages.length
  const active = useObservable<{ id: string } | null>(null)

  function update(replacement: Page) {
    setPages(pages.map((p, i) => i === index ? replacement : p))
  }

  async function add(source: 'camera' | 'album') {
    const next = [...pages]
    async function append(image: UIImage) {
      setBusy(`正在识别第 ${next.length + 1} 页…`)
      next.push(await scan(image))
      setPages([...next])
      setIndex(next.length - 1)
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

  function go(to: number) {
    if (to < 0 || to >= count || lock.current) return
    setIndex(to)
    setNotice('')
  }

  function move(indices: number[], offset: number) {
    const current = store.value
    const from = new Set(indices)
    if (lock.current || !from.size || from.size !== indices.length || !Number.isInteger(offset)
      || offset < 0 || offset > current.length || indices.some(i => !Number.isInteger(i) || !current[i])) return
    const next = current.filter((_, i) => !from.has(i))
    next.splice(offset, 0, ...indices.map(i => current[i]))
    const selected = next.findIndex(p => p.id === page.id)
    if (selected < 0) return
    setPages(next)
    setIndex(selected)
    setNotice('')
  }

  async function removePage() {
    if (!await Dialog.confirm({ title: `移除第 ${index + 1} 页？`, message: '本页和校对文字将从本次扫描中移除，不影响相册原图。', confirmLabel: '移除', cancelLabel: '取消' })) return
    const next = pages.filter(p => p.id !== page.id)
    setIndex(Math.max(0, Math.min(index, next.length - 1)))
    setPages(next)
  }

  async function preview() {
    await Navigation.present({
      element: <ImagePreview image={picture(page)} title={`${index + 1} / ${count}`} />,
      modalPresentationStyle: 'pageSheet'
    })
  }

  async function showText() {
    await Navigation.present({
      element: <TextRecognition pages={pages} index={index} onChange={update} />,
      modalPresentationStyle: 'pageSheet'
    })
  }

  async function enhance() {
    const result = await editImage(page.original, page.edits)
    if (!result) return
    const restore = 'restore' in result
    const jpeg = restore ? page.original : Data.fromBase64String(result.jpeg)
    if (!jpeg) throw new Error('无法读取校正后的图片。')
    setBusy('更新页面…')
    const next = await applyEdit(page, jpeg, restore ? undefined : result.edits)
    update(next)
    const message = restore ? '已还原原图' : '已应用校正'
    if (next.status === 'edited') return `${message}，保留了手动校对的文字`
    if (next.status === 'failed') return `${message}，识别失败，请重新识别`
    return message
  }

  async function close() {
    if (lock.current) return
    if (!count || await Dialog.confirm({ title: '结束本次扫描？', message: '本次扫描不会自动存档。请先保存 PDF 或复制需要的文字。', confirmLabel: '结束', cancelLabel: '返回' })) dismiss()
  }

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
                <Text>相册多选</Text>
              </HStack>
            </Button>
          </HStack>
          {busy || notice ? <Text font="footnote" foregroundStyle="secondary">{busy || notice}</Text> : null}
        </VStack>
        {page ? <VStack padding spacing={12} background={<RoundedRectangle cornerRadius={20} fill="secondarySystemGroupedBackground" />}>
          <HStack>
            <Button title="上一页" buttonStyle="borderless" disabled={index === 0} action={() => go(index - 1)} />
            <Spacer />
            <Text font="headline">{`${index + 1} / ${count}`}</Text>
            <Spacer />
            <Button title="下一页" buttonStyle="borderless" disabled={index === count - 1} action={() => go(index + 1)} />
          </HStack>
          <Button buttonStyle="plain" action={() => run('打开预览…', preview)}>
            <Image image={page.preview} resizable scaleToFit frame={{ maxWidth: 'infinity', height: 165 }} />
          </Button>
          <HStack>
            <Button title="校正与增强" systemImage="crop.rotate" buttonStyle="borderless" action={() => run('调整图片…', enhance)} />
            <Spacer />
            <Button title="文字识别" systemImage="text.viewfinder" buttonStyle="borderless" action={() => run('查看文字…', showText)} />
          </HStack>
          {count > 1 ? <VStack spacing={6}>
            <ScrollView axes="horizontal" frame={{ height: 84 }}>
              <LazyHGrid rows={[{ size: 80 }]} spacing={8}>
                <ReorderableForEach active={active} data={pages.map(p => ({ id: p.id }))} onMove={move}
                  builder={(item: { id: string }, i: number) => <VStack key={item.id} spacing={3}
                    onTapGesture={() => go(i)} frame={{ width: 62, height: 78 }}
                    background={<RoundedRectangle cornerRadius={10} fill={item.id === page.id ? 'blue' : 'tertiarySystemFill'} />}>
                    <Image image={pages[i].preview} resizable scaleToFit frame={{ width: 54, height: 52 }} />
                    <Text font="caption" foregroundStyle={item.id === page.id ? 'white' : 'secondary'}>{String(i + 1)}</Text>
                  </VStack>} />
              </LazyHGrid>
            </ScrollView>
          </VStack> : null}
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
