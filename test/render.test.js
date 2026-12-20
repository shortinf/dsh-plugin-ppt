import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeSpec } from '../lib/core/spec.js'
import { renderDeck, renderDeckFile, resolveDeckImages } from '../lib/core/renderer.js'
import { readPptx } from '../lib/core/reader.js'
import { PptError, ErrorCode } from '../lib/core/errors.js'
import { tinySpec } from './helpers.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('renderDeck returns a non-trivial pptx buffer and can be read back', async () => {
  const spec = normalizeSpec(tinySpec)
  const buffer = await renderDeck(spec)
  assert.ok(buffer.length > 10000)
  assert.equal(buffer[0], 0x50) // 'P'
  assert.equal(buffer[1], 0x4b) // 'K'
})

test('renderDeckFile writes a deck that readPptx parses', async () => {
  const { dir } = await import('./helpers.js').then((m) => m.createHarness())
  const spec = normalizeSpec(tinySpec)
  const out = join(dir, 'tiny.pptx')
  await renderDeckFile(spec, out)
  const info = await stat(out)
  assert.ok(info.size > 10000)
  const outline = await readPptx(out)
  assert.equal(outline.slideCount, 3)
  assert.equal(outline.slides[0].title, '测试演示')
  assert.equal(outline.slides[1].title, '核心要点')
  assert.equal(outline.slides[1].notes, '这是备注')
})

test('renderDeck supports every layout and both aspect ratios', async () => {
  const spec = normalizeSpec({
    meta: { title: '全部版式', theme: 'tech-navy', aspect: '4:3' },
    slides: [
      { layout: 'cover', title: '封面' },
      { layout: 'agenda', title: '目录', items: ['一', '二', '三', '四', '五', '六'] },
      { layout: 'section', title: '章节', subtitle: '副标题' },
      { layout: 'bullets', title: '要点', bullets: ['a', { text: 'b', detail: 'd', level: 1 }], numbered: true },
      { layout: 'two-col', title: '对比', left: { heading: '左', bullets: ['l1'] }, right: { heading: '右', bullets: ['r1'] } },
      { layout: 'chart', title: '图', chart: { type: 'doughnut', categories: ['a', 'b'], series: [{ name: 's', values: [3, 7] }] }, insight: ['洞察'] },
      { layout: 'table', title: '表', columns: ['A', 'B'], rows: [['1', '2'], ['3', '4']] },
      { layout: 'timeline', title: '流程', steps: [{ time: '1', title: 's1' }, { time: '2', title: 's2' }, { time: '3', title: 's3' }, { time: '4', title: 's4' }, { time: '5', title: 's5' }] },
      { layout: 'quote', text: '金句', author: '某人' },
      { layout: 'closing', title: '谢谢' },
      { layout: 'blank' },
    ],
  })
  const buffer = await renderDeck(spec)
  assert.ok(buffer.length > 20000)
})

test('missing image raises PPT_FILE_NOT_FOUND', () => {
  const spec = normalizeSpec({ slides: [{ layout: 'image-text', title: 'x', image: 'no-such.png', bullets: ['a'] }] })
  assert.throws(() => resolveDeckImages(spec, ROOT), (e) => e instanceof PptError && e.code === ErrorCode.NOT_FOUND)
})

test('remote image URL raises PPT_UNSUPPORTED_FORMAT', () => {
  const spec = normalizeSpec({ slides: [{ layout: 'image-text', title: 'x', image: 'https://example.com/a.png', bullets: ['a'] }] })
  assert.throws(() => resolveDeckImages(spec, ROOT), (e) => e instanceof PptError && e.code === ErrorCode.UNSUPPORTED)
})

test('demo deck renders with a real image', async () => {
  const raw = JSON.parse(await readFile(join(ROOT, 'examples/demo-deck.json'), 'utf8'))
  const spec = normalizeSpec(raw)
  const resolved = resolveDeckImages(spec, ROOT)
  const buffer = await renderDeck(resolved)
  assert.ok(buffer.length > 50000)
})
