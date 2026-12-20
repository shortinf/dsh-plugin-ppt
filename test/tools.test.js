import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { access, readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHarness, tinySpec } from './helpers.js'
import { PptError, ErrorCode } from '../lib/core/errors.js'

let h
before(async () => { h = await createHarness() })
after(async () => { h?.controller.abort() })

test('plugin registers the seven PPT tools', () => {
  assert.deepEqual([...h.registered.keys()].sort(), [
    'ppt_create', 'ppt_external_edit', 'ppt_list_themes', 'ppt_read', 'ppt_render_preview', 'ppt_update', 'ppt_validate',
  ])
})

test('ppt_list_themes returns themes and layouts', async () => {
  const { value, text } = await h.call('ppt_list_themes', {})
  assert.equal(value.themes.length, 6)
  assert.ok(value.layouts.some((l) => l.id === 'chart'))
  assert.equal(value.defaultTheme, 'business-blue')
  assert.match(text, /business-blue/)
})

test('ppt_validate reports valid and invalid specs as canonical values', async () => {
  const ok = await h.call('ppt_validate', { spec: tinySpec })
  assert.equal(ok.value.ok, true)
  assert.equal(ok.value.summary.slideCount, 3)

  const bad = await h.call('ppt_validate', { spec: { slides: [{ layout: 'chart', title: 'x', chart: {} }] } })
  assert.equal(bad.value.ok, false)
  assert.ok(bad.value.errors.length >= 1)
  assert.match(bad.text, /ERROR/)
})

test('ppt_create writes pptx + sidecar and renders tool output', async () => {
  const { value, text } = await h.call('ppt_create', { spec: tinySpec, outputPath: 'reports/tiny.pptx' })
  assert.equal(value.file, join(h.dir, 'reports/tiny.pptx'))
  assert.equal(value.deckSpecFile, join(h.dir, 'reports/tiny.deck.json'))
  assert.equal(value.slideCount, 3)
  assert.ok(value.bytes > 10000)
  assert.match(text, /Created .*tiny\.pptx/)
  await access(value.file)
  const sidecar = JSON.parse(await readFile(value.deckSpecFile, 'utf8'))
  assert.equal(sidecar.slides.length, 3)
})

test('ppt_create uses title-based default file name', async () => {
  const { value } = await h.call('ppt_create', { spec: { ...tinySpec, meta: { ...tinySpec.meta, title: '年度/总结:汇报' } } })
  assert.match(value.file, /\/年度-总结-汇报\.pptx$/)
})

test('ppt_update edits a generated deck and re-renders', async () => {
  const created = await h.call('ppt_create', { spec: tinySpec, outputPath: 'update-me.pptx' })
  const deckPath = created.value.file
  const { value, text } = await h.call('ppt_update', {
    deckPath,
    operations: [
      { op: 'replace_text', find: '第一点', replace: '改后的第一点' },
      { op: 'set_title', slide: 2, text: '更新后的标题' },
      { op: 'add_slide', after: 2, data: { layout: 'quote', text: '新增金句', author: '作者' } },
      { op: 'set_theme', theme: 'tech-navy' },
    ],
  })
  assert.equal(value.slideCount, 4)
  assert.equal(value.file, deckPath)
  assert.match(text, /Updated/)
  const read = await h.call('ppt_read', { path: 'update-me.pptx' })
  assert.equal(read.value.slideCount, 4)
  assert.equal(read.value.slides[1].title, '更新后的标题')
  assert.ok(read.value.slides[1].lines.includes('改后的第一点'))
  assert.equal(read.value.slides[2].title, '新增金句')
  const sidecar = JSON.parse(await readFile(join(h.dir, 'update-me.deck.json'), 'utf8'))
  assert.equal(sidecar.meta.theme, 'tech-navy')
})

test('ppt_update can save as a new file without touching the original', async () => {
  const created = await h.call('ppt_create', { spec: tinySpec, outputPath: 'orig.pptx' })
  const before = await readFile(created.value.file)
  const { value } = await h.call('ppt_update', { deckPath: 'orig.pptx', operations: [{ op: 'replace_text', find: '谢谢观看', replace: '谢谢' }], outputPath: 'copy.pptx' })
  assert.equal(value.file, join(h.dir, 'copy.pptx'))
  assert.deepEqual(await readFile(join(h.dir, 'orig.pptx')), before)
  await access(join(h.dir, 'copy.deck.json'))
})

test('ppt_update on a deck without sidecar explains the alternative', async () => {
  await h.call('ppt_create', { spec: tinySpec, outputPath: 'noside.pptx' })
  const fs = await import('node:fs/promises')
  await fs.rename(join(h.dir, 'noside.deck.json'), join(h.dir, 'noside.deck.json.bak'))
  await assert.rejects(
    h.call('ppt_update', { deckPath: 'noside.pptx', operations: [{ op: 'set_theme', theme: 'tech-navy' }] }),
    (e) => e instanceof PptError && e.code === ErrorCode.NOT_FOUND && /ppt_external_edit/.test(e.message),
  )
})

test('ppt_read returns outline and a draft spec', async () => {
  const created = await h.call('ppt_create', { spec: tinySpec, outputPath: 'read-me.pptx' })
  const { value, text } = await h.call('ppt_read', { path: created.value.file })
  assert.equal(value.slideCount, 3)
  assert.ok(Array.isArray(value.draftSpec.slides))
  assert.match(text, /## 1\. 测试演示/)
})

test('paths outside the workspace are rejected', async () => {
  await assert.rejects(
    h.call('ppt_create', { spec: tinySpec, outputPath: '/tmp/escape.pptx' }),
    (e) => e instanceof PptError && e.code === ErrorCode.PATH_OUTSIDE_WORKSPACE,
  )
  await assert.rejects(
    h.call('ppt_read', { path: '../outside.pptx' }),
    (e) => e instanceof PptError && e.code === ErrorCode.PATH_OUTSIDE_WORKSPACE,
  )
})

test('missing files report PPT_FILE_NOT_FOUND', async () => {
  await assert.rejects(h.call('ppt_read', { path: 'ghost.pptx' }), (e) => e instanceof PptError && e.code === ErrorCode.NOT_FOUND)
  await assert.rejects(h.call('ppt_render_preview', { path: 'ghost.pptx' }), (e) => e instanceof PptError && e.code === ErrorCode.NOT_FOUND)
  await assert.rejects(h.call('ppt_external_edit', { path: 'ghost.pptx', operations: [{ op: 'set_title', slide: 1, text: 'x' }] }), (e) => e instanceof PptError && e.code === ErrorCode.NOT_FOUND)
})

test('non-pptx files report PPT_UNSUPPORTED_FORMAT', async () => {
  const fake = join(h.dir, 'not-a-deck.pptx')
  await writeFile(fake, 'plain text, not a zip')
  await assert.rejects(h.call('ppt_read', { path: fake }), (e) => e instanceof PptError && e.code === ErrorCode.UNSUPPORTED)
})

test('tool arguments are validated by defineTool before execute', async () => {
  await assert.rejects(h.call('ppt_create', {}), (e) => e.name === 'ToolArgsError')
  await assert.rejects(h.call('ppt_create', { spec: tinySpec, outputPath: 42 }), (e) => e.name === 'ToolArgsError')
})

test('aborted signal propagates as AbortError', async () => {
  const created = await h.call('ppt_create', { spec: tinySpec, outputPath: 'abort.pptx' })
  const ac = new AbortController()
  ac.abort(new DOMException('cancelled', 'AbortError'))
  await assert.rejects(h.call('ppt_read', { path: created.value.file }, { signal: ac.signal }), (e) => e.name === 'AbortError')
})

test('image slides resolve workspace-relative images', async () => {
  const fs = await import('node:fs/promises')
  await mkdir(join(h.dir, 'assets'), { recursive: true })
  await fs.copyFile(new URL('../assets/sample-scene.png', import.meta.url), join(h.dir, 'assets/pic.png'))
  const { value } = await h.call('ppt_create', {
    spec: { meta: { title: '带图' }, slides: [{ layout: 'image-text', title: '图', image: 'assets/pic.png', bullets: ['说明'], caption: '图注' }] },
    outputPath: 'with-image.pptx',
  })
  assert.equal(value.slideCount, 1)
  const sidecar = JSON.parse(await readFile(value.deckSpecFile, 'utf8'))
  assert.equal(sidecar.slides[0].image, 'assets/pic.png')
})
