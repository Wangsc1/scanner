import {
  Button, Form, HStack, Image, Navigation, NavigationStack, Script, Section,
  Spacer, Text, TextField, VStack, useRef, useState
} from 'scripting'
import { applyEdit, copyText, exportPDF, picture, recognize, scan } from './scan'
import { editImage } from './editor'
import type { Page } from './scan'

function Scanner() {
  const dismiss = Navigation.useDismiss()
  const [pages, setPages] = useState<Page[]>([])
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const page = pages[index]
  const count = pages.length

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

  async function organize() {
    const choices: { label: string, offset: number }[] = []
    if (index > 0) choices.push({ label: '向前移动一页', offset: -1 })
    if (index + 1 < count) choices.push({ label: '向后移动一页', offset: 1 })
    choices.push({ label: '移除此页', offset: 0 })
    const selected = await Dialog.actionSheet({ title: `整理第 ${index + 1} 页`,
      actions: choices.map(c => ({ label: c.label, destructive: !c.offset })) })
    if (selected == null || !choices[selected]) return
    const offset = choices[selected].offset
    if (!offset && !await Dialog.confirm({ title: '移除此页？', message: '照片和校对文字将从本次扫描中移除，不影响相册原图。', confirmLabel: '移除', cancelLabel: '取消' })) return
    const next = pages.slice()
    next.splice(index, 1)
    if (offset) next.splice(index + offset, 0, page)
    setIndex(Math.max(0, Math.min(index + offset, next.length - 1)))
    setPages(next)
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

  async function retry() {
    if (page.text && !await Dialog.confirm({ title: '重新识别？', message: '识别成功后将替换本页文字。', confirmLabel: '重新识别', cancelLabel: '取消' })) return
    const result = await recognize(page)
    if (!result.text) throw new Error('没有识别到文字，原内容未更改。')
    update(result)
    return '已重新识别本页'
  }

  async function close() {
    if (lock.current) return
    if (!count || await Dialog.confirm({ title: '结束本次扫描？', message: '本次扫描不会自动存档。请先保存 PDF 或复制需要的文字。', confirmLabel: '结束', cancelLabel: '返回' })) dismiss()
  }

  return <NavigationStack>
    <Form navigationTitle="scanner" navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: <Button title="关闭" disabled={!!busy} action={close} />,
        primaryAction: <Text font="caption" foregroundStyle="secondary">{busy || (notice.startsWith('已复制') || notice.startsWith('已保存') ? notice : '')}</Text>
      }}
      disabled={!!busy} scrollDismissesKeyboard="interactively">
      <Section>
        {!page ? <VStack spacing={10} padding frame={{ maxWidth: 'infinity' }}>
          <Image systemName="doc.viewfinder" font={48} foregroundStyle="teal" />
          <Text font="headline">扫描纸质文件</Text>
          <Text font="subheadline" foregroundStyle="secondary">尽量正对纸面拍摄，四角都留在画面内。</Text>
        </VStack> : null}
        <HStack>
          <Button title={count ? '继续拍照' : '拍照扫描'} systemImage="camera.fill" buttonStyle="borderedProminent" action={() => run('打开相机…', () => add('camera'))} />
          <Spacer />
          <Button title="相册多选" systemImage="photo.on.rectangle" buttonStyle="bordered" action={() => run('选择照片…', () => add('album'))} />
        </HStack>
        <Text font="footnote" foregroundStyle="secondary">{busy || notice || (count ? '本次扫描仅临时保留，关闭前请保存。' : '中英文识别在本机完成，照片不会由脚本上传。')}</Text>
      </Section>
      {page ? <Section>
        <HStack>
          <Button title="上一页" buttonStyle="borderless" disabled={index === 0} action={() => go(index - 1)} />
          <Spacer />
          <Text font="headline">{`${index + 1} / ${count}`}</Text>
          <Spacer />
          <Button title="下一页" buttonStyle="borderless" disabled={index === count - 1} action={() => go(index + 1)} />
        </HStack>
        <Button buttonStyle="plain" action={() => run('打开预览…', () => QuickLook.previewImage(picture(page)))}>
          <Image image={page.preview} resizable scaleToFit frame={{ maxWidth: 'infinity', height: 165 }} />
        </Button>
        <HStack>
          <Button title="校正与增强" systemImage="crop.rotate" buttonStyle="borderless" action={() => run('调整图片…', enhance)} />
          <Spacer />
          <Button title="整理页面" systemImage="ellipsis.circle" buttonStyle="borderless" action={() => run('整理页面…', organize)} />
        </HStack>
      </Section> : null}
      {page ? <Section header={<Text>识别文字 · 可直接修改</Text>}>
        {page.status === 'failed' && page.text ? <Text foregroundStyle="orange" font="caption">识别未成功，以下是处理前的文字。</Text> : null}
        <TextField key={String(index)} title="本页文字" value={page.text} axis="vertical" lineLimit={{ min: 3, max: 8 }}
          prompt={page.status === 'failed' ? '识别失败，可重试或手动输入' : '未检测到文字，可手动输入'}
          onChanged={(text: string) => {
            if (lock.current) return
            setNotice('')
            update({ ...page, text, status: 'edited' })
          }} />
        <HStack>
          <Button title="复制本页" buttonStyle="borderless" action={() => run('复制中…', () => copyText([page]))} />
          <Spacer />
          <Button title="复制全文" buttonStyle="borderless" action={() => run('复制中…', () => copyText(pages))} />
          <Spacer />
          <Button title="重新识别" buttonStyle="borderless" action={() => run('识别中…', retry)} />
        </HStack>
      </Section> : null}
      {page ? <Section header={<Text>{`导出 PDF · 共 ${count} 页`}</Text>} footer={<Text>按当前页序保留照片版面，校对的文字只用于复制。</Text>}>
        <Button title="存储到「文件」" systemImage="folder" action={() => run('生成 PDF…', () => exportPDF(pages, 'save', setBusy))} />
        <Button title="分享 PDF" systemImage="square.and.arrow.up" action={() => run('生成 PDF…', () => exportPDF(pages, 'share', setBusy))} />
      </Section> : null}
    </Form>
  </NavigationStack>
}

async function main() {
  try {
    await Navigation.present({ element: <Scanner />, modalPresentationStyle: 'fullScreen', swipeBackBehavior: 'disabled' })
  } finally { Script.exit() }
}
main()
