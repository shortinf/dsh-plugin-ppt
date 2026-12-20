import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createHarness, tinySpec } from './helpers.js'
import { probePython } from '../lib/core/external.js'
import { renderPreview } from '../lib/core/preview.js'
import { existsSync } from 'node:fs'

let h
let pythonOk = false
before(async () => {
  h = await createHarness()
  pythonOk = (await probePython('python3')).available
})

test('ppt_external_edit preserves design and applies content operations', async (t) => {
  if (!pythonOk) return t.skip('python-pptx not available')
  const created = await h.call('ppt_create', { spec: tinySpec, outputPath: 'external-src.pptx' })
  const { value, text } = await h.call('ppt_external_edit', {
    path: created.value.file,
    outputPath: 'external-out.pptx',
    operations: [
      { op: 'replace_text', find: '第一点', replace: '外部替换' },
      { op: 'set_notes', slide: 2, text: '外部备注' },
      { op: 'add_slide', after: 2, title: '附录', bullets: ['口径说明', { text: '样本范围', level: 1 }] },
      { op: 'move_slide', from: 4, to: 1 },
      { op: 'delete_slides', slides: [1] },
    ],
  })
  // 3 original + 1 inserted = 4; move keeps 4; delete removes the old closing slide -> 3 remain.
  assert.equal(value.slideCount, 3)
  assert.equal(value.file, join(h.dir, 'external-out.pptx'))
  assert.match(text, /Edited in place/)
  const read = await h.call('ppt_read', { path: 'external-out.pptx' })
  const all = JSON.stringify(read.value.slides)
  assert.match(all, /外部替换/)
  assert.match(all, /口径说明/)
  assert.match(all, /外部备注/)
  assert.doesNotMatch(all, /欢迎指正/)
})

test('ppt_external_edit rejects bad operations with PPT_INVALID_ARGS', async (t) => {
  if (!pythonOk) return t.skip('python-pptx not available')
  await h.call('ppt_create', { spec: tinySpec, outputPath: 'external-bad.pptx' })
  await assert.rejects(
    h.call('ppt_external_edit', { path: 'external-bad.pptx', operations: [{ op: 'set_title', slide: 99, text: 'x' }] }),
    (e) => e.code === 'PPT_INVALID_ARGS',
  )
  await assert.rejects(
    h.call('ppt_external_edit', { path: 'external-bad.pptx', operations: [{ op: 'bogus' }] }),
    (e) => e.code === 'PPT_INVALID_ARGS',
  )
  await assert.rejects(
    h.call('ppt_external_edit', { path: 'external-bad.pptx', operations: [] }),
    (e) => e.code === 'PPT_INVALID_ARGS',
  )
})

test('ppt_render_preview produces PDF and PNG pages', async (t) => {
  if (!existsSync('/usr/bin/soffice') && !existsSync('/usr/bin/libreoffice')) return t.skip('LibreOffice not available')
  await h.call('ppt_create', { spec: { meta: { title: '预览' }, slides: [{ layout: 'cover', title: '预览测试' }, { layout: 'closing', title: '完' }] }, outputPath: 'preview-src.pptx' })
  const { value, text } = await h.call('ppt_render_preview', { path: 'preview-src.pptx', dpi: 50, first: 1, last: 2 })
  assert.equal(value.count, 2)
  assert.ok(existsSync(value.pdf))
  assert.deepEqual(value.images.map((i) => i.page), [1, 2])
  assert.match(text, /Rendered 2 slide image/)
})

test('renderPreview rejects invalid page ranges early', async () => {
  const { value } = await h.call('ppt_create', { spec: tinySpec, outputPath: 'preview-bad.pptx' })
  assert.ok(value.file)
  await assert.rejects(h.call('ppt_render_preview', { path: 'preview-bad.pptx', first: 3, last: 1 }), (e) => e.code === 'PPT_INVALID_ARGS')
})

test('preview disabled by config reports PPT_UNSUPPORTED_FORMAT', async () => {
  const h2 = await createHarness({ enablePreview: false })
  await h2.call('ppt_create', { spec: tinySpec, outputPath: 'x.pptx' })
  await assert.rejects(h2.call('ppt_render_preview', { path: 'x.pptx' }), (e) => e.code === 'PPT_UNSUPPORTED_FORMAT')
})

test('renderPreview maps missing binary to PPT_DEPENDENCY_MISSING', async (t) => {
  if (!pythonOk) return t.skip('skip')
  const { value } = await h.call('ppt_create', { spec: tinySpec, outputPath: 'preview-dep.pptx' })
  await assert.rejects(
    renderPreview(value.file, { outDir: join(h.dir, '.pv'), soffice: 'definitely-not-a-binary-xyz' }),
    (e) => e.code === 'PPT_DEPENDENCY_MISSING',
  )
})
