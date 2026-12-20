import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSpec, lintSpec, summarizeSpec } from '../lib/core/spec.js'
import { PptError, ErrorCode } from '../lib/core/errors.js'
import { applyDeckOperations } from '../lib/core/edit.js'

const base = () => ({
  meta: { title: 'T' },
  slides: [{ layout: 'bullets', title: 'Hello', bullets: ['a', { text: 'b', detail: 'd' }] }],
})

test('normalizeSpec fills defaults and normalizes bullets', () => {
  const spec = normalizeSpec(base())
  assert.equal(spec.meta.theme, 'business-blue')
  assert.equal(spec.meta.aspect, '16:9')
  assert.deepEqual(spec.slides[0].bullets, [{ text: 'a' }, { text: 'b', detail: 'd' }])
})

test('normalizeSpec honours defaultTheme option', () => {
  const spec = normalizeSpec(base(), { defaultTheme: 'tech-navy' })
  assert.equal(spec.meta.theme, 'tech-navy')
})

test('normalizeSpec infers layout when omitted', () => {
  const spec = normalizeSpec({ slides: [{ title: 'Cover' }, { title: 'Points', bullets: ['x'] }, { title: 'D', left: { heading: 'L', bullets: ['1'] }, right: { heading: 'R', bullets: ['2'] } }] })
  assert.deepEqual(spec.slides.map((s) => s.layout), ['cover', 'bullets', 'two-col'])
})

test('normalizeSpec rejects invalid specs with PPT_INVALID_SPEC', () => {
  const cases = [
    [{}, /slides/],
    [{ slides: [] }, /at least one slide/],
    [{ slides: [{ layout: 'unknown', title: 'x' }] }, /not supported/],
    [{ slides: [{ layout: 'bullets', title: '', bullets: ['a'] }] }, /title/],
    [{ slides: [{ layout: 'bullets', title: 'x', bullets: [] }] }, /bullets/],
    [{ slides: [{ layout: 'chart', title: 'x', chart: { type: 'bar', categories: ['a', 'b'], series: [{ name: 's', values: [1] }] } }] }, /values/],
    [{ slides: [{ layout: 'chart', title: 'x', chart: { type: 'pie', categories: ['a'], series: [{ name: 's', values: [1] }, { name: 't', values: [2] }] } }] }, /one series/],
    [{ slides: [{ layout: 'table', title: 'x', columns: ['a', 'b'], rows: [['only-one']] }] }, /columns/],
    [{ slides: [{ layout: 'timeline', title: 'x', steps: [{ title: 'only' }] }] }, /at least 2/],
    [{ meta: { theme: 'does-not-exist' }, slides: [{ layout: 'blank' }] }, /unknown/],
    [{ meta: { aspect: '21:9' }, slides: [{ layout: 'blank' }] }, /aspect/],
  ]
  for (const [input, pattern] of cases) {
    assert.throws(() => normalizeSpec(input), (error) => {
      assert.ok(error instanceof PptError)
      assert.equal(error.code, ErrorCode.INVALID_SPEC)
      assert.match(error.message, pattern)
      return true
    })
  }
})

test('lintSpec reports layout budget warnings', () => {
  const spec = normalizeSpec({
    slides: [{
      layout: 'bullets',
      title: '这是一个非常非常非常非常非常非常非常非常长的标题超过二十八字',
      bullets: Array.from({ length: 8 }, (_, i) => ({ text: `第 ${i + 1} 条要点` })),
    }],
  })
  const warnings = lintSpec(spec)
  assert.ok(warnings.some((w) => w.includes('title')))
  assert.ok(warnings.some((w) => w.includes('bullets')))
})

test('summarizeSpec lists pages', () => {
  const s = summarizeSpec(normalizeSpec(base()))
  assert.equal(s.slideCount, 1)
  assert.equal(s.slides[0].title, 'Hello')
})

test('applyDeckOperations edits spec in order and validates result', () => {
  const spec = normalizeSpec(base())
  const { spec: out, applied } = applyDeckOperations(spec, [
    { op: 'set_title', slide: 1, text: '新标题' },
    { op: 'replace_text', find: 'b', replace: 'B' },
    { op: 'add_slide', after: 1, data: { layout: 'quote', text: '金句', author: '某人' } },
    { op: 'add_slide', after: 2, data: { layout: 'closing', title: '完' } },
    { op: 'move_slide', from: 2, to: 1 },
    { op: 'delete_slides', slides: [3] },
    { op: 'set_theme', theme: 'minimal-ivory' },
  ])
  assert.equal(out.meta.theme, 'minimal-ivory')
  assert.deepEqual(out.slides.map((s) => s.layout), ['quote', 'bullets'])
  assert.equal(out.slides[1].title, '新标题')
  assert.equal(out.slides[1].bullets[1].text, 'B')
  assert.equal(applied.length, 7)
})

test('applyDeckOperations rejects bad ranges and deleting all slides', () => {
  const spec = normalizeSpec(base())
  assert.throws(() => applyDeckOperations(spec, [{ op: 'set_title', slide: 9, text: 'x' }]), /out of range/)
  assert.throws(() => applyDeckOperations(spec, [{ op: 'delete_slides', slides: [1] }]), /at least one slide/)
  assert.throws(() => applyDeckOperations(spec, [{ op: 'nope' }]), /unknown op/)
  assert.throws(() => applyDeckOperations(spec, []), /non-empty array/)
})

test('update_slide with a new layout rebuilds the slide', () => {
  const spec = normalizeSpec(base())
  const { spec: out } = applyDeckOperations(spec, [{
    op: 'update_slide', slide: 1,
    patch: { layout: 'chart', chart: { type: 'line', categories: ['a', 'b'], series: [{ name: 's', values: [1, 2] }] } },
  }])
  assert.equal(out.slides[0].layout, 'chart')
  assert.equal(out.slides[0].bullets, undefined)
})
