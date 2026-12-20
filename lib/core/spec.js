/**
 * DeckSpec: the structured intermediate representation every tool operates on.
 *
 * {
 *   meta: { title, subtitle?, author?, date?, theme, aspect: '16:9'|'4:3', lang? },
 *   slides: [ { layout, title?, ...layout fields, notes? } ]
 * }
 *
 * `normalizeSpec` turns loose model output into a canonical, fully-validated
 * structure; `lintSpec` produces non-fatal quality warnings used by ppt_validate.
 */
import { PptError, ErrorCode } from './errors.js'
import { THEMES, DEFAULT_THEME } from './themes.js'

export const ASPECTS = ['16:9', '4:3']
export const CHART_TYPES = ['bar', 'line', 'pie', 'doughnut', 'area']
export const LAYOUT_IDS = [
  'cover', 'agenda', 'section', 'bullets', 'image-text', 'two-col',
  'chart', 'table', 'timeline', 'quote', 'closing', 'blank',
]

const fail = (message) => { throw new PptError(ErrorCode.INVALID_SPEC, message) }
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
const arr = (v) => (Array.isArray(v) ? v : [])

function requiredText(v, where) {
  const s = str(v)
  if (!s) fail(`${where} is required and must be a non-empty string`)
  return s
}

function normalizeBullets(input, where) {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) fail(`${where} must be an array of strings or {text, detail?, level?}`)
  return input.map((b, i) => {
    if (typeof b === 'string' || typeof b === 'number') {
      const text = str(b)
      if (!text) fail(`${where}[${i}] is empty`)
      return { text }
    }
    if (!isObj(b)) fail(`${where}[${i}] must be a string or object`)
    const text = requiredText(b.text ?? b.title ?? b.content, `${where}[${i}].text`)
    const out = { text }
    const detail = str(b.detail ?? b.description ?? b.desc)
    if (detail) out.detail = detail
    const level = Number.isInteger(b.level) ? Math.min(2, Math.max(0, b.level)) : 0
    if (level > 0) out.level = level
    return out
  })
}

function normalizeChart(input, where) {
  if (!isObj(input)) fail(`${where}.chart must be an object`)
  const type = str(input.type || 'bar').toLowerCase()
  if (!CHART_TYPES.includes(type)) fail(`${where}.chart.type must be one of ${CHART_TYPES.join(', ')}`)
  const categories = arr(input.categories ?? input.labels).map((c) => str(c))
  if (categories.length < 1) fail(`${where}.chart.categories must contain at least one label`)
  if (categories.some((c) => !c)) fail(`${where}.chart.categories must be non-empty strings`)
  const rawSeries = arr(input.series)
  if (rawSeries.length < 1) fail(`${where}.chart.series must contain at least one series`)
  const series = rawSeries.map((s, i) => {
    if (!isObj(s) || !Array.isArray(s.values)) fail(`${where}.chart.series[${i}] must be {name, values:number[]}`)
    const values = s.values.map((v) => {
      const n = typeof v === 'string' ? Number(v.replace(/[,%\s]/g, '')) : v
      if (typeof n !== 'number' || !Number.isFinite(n)) fail(`${where}.chart.series[${i}].values must be finite numbers`)
      return n
    })
    if (values.length !== categories.length) {
      fail(`${where}.chart.series[${i}].values has ${values.length} values but categories has ${categories.length}`)
    }
    return { name: str(s.name) || `系列${i + 1}`, values }
  })
  if ((type === 'pie' || type === 'doughnut') && series.length > 1) {
    fail(`${where}.chart: ${type} charts support exactly one series`)
  }
  const out = { type, categories, series }
  const unit = str(input.unit)
  if (unit) out.unit = unit
  const title = str(input.title)
  if (title) out.title = title
  return out
}

function normalizeTable(input, where) {
  const columns = arr(input.columns).map((c) => {
    if (isObj(c)) return requiredText(c.text ?? c.label ?? c.name, `${where}.columns[]`)
    return requiredText(c, `${where}.columns[]`)
  })
  if (columns.length < 1) fail(`${where}.columns must contain at least one column`)
  if (columns.length > 8) fail(`${where}.columns supports at most 8 columns, got ${columns.length}`)
  const rows = arr(input.rows).map((row, i) => {
    if (!Array.isArray(row)) fail(`${where}.rows[${i}] must be an array`)
    if (row.length !== columns.length) fail(`${where}.rows[${i}] has ${row.length} cells but ${columns.length} columns`)
    return row.map((cell) => (isObj(cell) ? str(cell.text) : str(cell)))
  })
  if (rows.length < 1) fail(`${where}.rows must contain at least one row`)
  const out = { columns, rows }
  const caption = str(input.caption)
  if (caption) out.caption = caption
  return out
}

function normalizeTimeline(input, where) {
  const steps = arr(input.steps).map((s, i) => {
    if (!isObj(s)) fail(`${where}.steps[${i}] must be {time?, title, text?}`)
    const title = requiredText(s.title ?? s.text, `${where}.steps[${i}].title`)
    const out = { title }
    const time = str(s.time ?? s.date ?? s.phase)
    if (time) out.time = time
    const text = str(s.text ?? s.detail ?? s.description)
    if (text && text !== title) out.text = text
    return out
  })
  if (steps.length < 2) fail(`${where}.steps must contain at least 2 steps`)
  if (steps.length > 8) fail(`${where}.steps supports at most 8 steps, got ${steps.length}`)
  return { steps }
}

/**
 * Normalize and strictly validate one slide.
 * @param {any} slide
 * @param {number} index zero-based slide index
 */
export function normalizeSlide(slide, index) {
  const where = `slides[${index}]`
  if (!isObj(slide)) fail(`${where} must be an object`)
  let layout = str(slide.layout || slide.type).toLowerCase()
  if (!layout) {
    // Infer a sensible layout from shape.
    if (slide.bullets) layout = 'bullets'
    else if (slide.chart) layout = 'chart'
    else if (slide.table) layout = 'table'
    else if (slide.steps) layout = 'timeline'
    else if (slide.left && slide.right) layout = 'two-col'
    else if (slide.image) layout = 'image-text'
    else if (slide.items) layout = 'agenda'
    else if (index === 0) layout = 'cover'
    else layout = 'bullets'
  }
  if (!LAYOUT_IDS.includes(layout)) {
    fail(`${where}.layout \"${layout}\" is not supported. Supported: ${LAYOUT_IDS.join(', ')}`)
  }
  /** @type {Record<string, any>} */
  const out = { layout }
  const notes = str(slide.notes)
  if (notes) out.notes = notes

  switch (layout) {
    case 'cover': {
      out.title = requiredText(slide.title, `${where}.title`)
      const sub = str(slide.subtitle); if (sub) out.subtitle = sub
      const author = str(slide.author); if (author) out.author = author
      const date = str(slide.date); if (date) out.date = date
      break
    }
    case 'agenda': {
      out.title = str(slide.title) || '目录'
      const items = arr(slide.items).map((it) => (isObj(it) ? requiredText(it.text ?? it.title, `${where}.items[]`) : requiredText(it, `${where}.items[]`)))
      if (items.length < 1) fail(`${where}.items must contain at least one entry`)
      if (items.length > 10) fail(`${where}.items supports at most 10 entries, got ${items.length}`)
      out.items = items
      break
    }
    case 'section': {
      out.title = requiredText(slide.title, `${where}.title`)
      const sub = str(slide.subtitle); if (sub) out.subtitle = sub
      const num = str(slide.number); if (num) out.number = num
      break
    }
    case 'bullets': {
      out.title = requiredText(slide.title, `${where}.title`)
      out.bullets = normalizeBullets(slide.bullets, `${where}.bullets`)
      if (out.bullets.length < 1) fail(`${where}.bullets must contain at least one bullet`)
      if (out.bullets.length > 12) fail(`${where}.bullets supports at most 12 bullets, got ${out.bullets.length}`)
      if (slide.numbered === true) out.numbered = true
      break
    }
    case 'image-text': {
      out.title = requiredText(slide.title, `${where}.title`)
      out.image = requiredText(slide.image, `${where}.image`)
      out.bullets = normalizeBullets(slide.bullets, `${where}.bullets`)
      const caption = str(slide.caption); if (caption) out.caption = caption
      const side = str(slide.imageSide || slide.image_side).toLowerCase()
      if (side) {
        if (side !== 'left' && side !== 'right') fail(`${where}.imageSide must be \"left\" or \"right\"`)
        out.imageSide = side
      }
      break
    }
    case 'two-col': {
      out.title = requiredText(slide.title, `${where}.title`)
      for (const key of ['left', 'right']) {
        const col = slide[key]
        if (!isObj(col)) fail(`${where}.${key} must be {heading, bullets}`)
        const heading = str(col.heading ?? col.title)
        const bullets = normalizeBullets(col.bullets ?? col.items, `${where}.${key}.bullets`)
        if (!heading && bullets.length === 0) fail(`${where}.${key} needs a heading or bullets`)
        out[key] = { ...(heading ? { heading } : {}), bullets }
      }
      break
    }
    case 'chart': {
      out.title = requiredText(slide.title, `${where}.title`)
      out.chart = normalizeChart(slide.chart, where)
      const insight = slide.insight ?? slide.insights
      if (insight !== undefined) {
        out.insight = normalizeBullets(Array.isArray(insight) ? insight : [insight], `${where}.insight`)
        if (out.insight.length === 0) delete out.insight
      }
      break
    }
    case 'table': {
      out.title = requiredText(slide.title, `${where}.title`)
      Object.assign(out, normalizeTable(slide, where))
      break
    }
    case 'timeline': {
      out.title = requiredText(slide.title, `${where}.title`)
      Object.assign(out, normalizeTimeline(slide, where))
      break
    }
    case 'quote': {
      out.text = requiredText(slide.text ?? slide.title, `${where}.text`)
      const author = str(slide.author); if (author) out.author = author
      break
    }
    case 'closing': {
      out.title = str(slide.title) || '谢谢观看'
      const sub = str(slide.subtitle); if (sub) out.subtitle = sub
      break
    }
    case 'blank':
      break
  }
  return out
}

/**
 * Normalize and validate a whole DeckSpec.
 * @param {any} input raw spec (from the model or deck.json)
 * @param {{ defaultTheme?: string }} [opts]
 * @returns {{meta: Record<string, any>, slides: Array<Record<string, any>>}}
 */
export function normalizeSpec(input, opts = {}) {
  if (!isObj(input)) fail('DeckSpec must be a JSON object with \"slides\"')
  const rawSlides = arr(input.slides)
  if (rawSlides.length < 1) fail('DeckSpec.slides must contain at least one slide')
  if (rawSlides.length > 60) fail(`DeckSpec.slides supports at most 60 slides, got ${rawSlides.length}`)
  const metaIn = isObj(input.meta) ? input.meta : {}
  const theme = str(metaIn.theme) || opts.defaultTheme || DEFAULT_THEME
  if (!(theme in THEMES)) fail(`meta.theme \"${theme}\" is unknown. Available: ${Object.keys(THEMES).join(', ')}`)
  const aspect = str(metaIn.aspect) || '16:9'
  if (!ASPECTS.includes(aspect)) fail(`meta.aspect must be one of ${ASPECTS.join(', ')}`)
  /** @type {Record<string, any>} */
  const meta = { theme, aspect }
  for (const key of ['title', 'subtitle', 'author', 'date', 'lang']) {
    const v = str(metaIn[key]); if (v) meta[key] = v
  }
  const slides = rawSlides.map((s, i) => normalizeSlide(s, i))
  return { meta, slides }
}

/** Summarize a normalized spec for tool output. */
export function summarizeSpec(spec) {
  return {
    theme: spec.meta.theme,
    aspect: spec.meta.aspect,
    slideCount: spec.slides.length,
    slides: spec.slides.map((s, i) => ({
      page: i + 1,
      layout: s.layout,
      title: s.title ?? s.text?.slice(0, 40) ?? '',
    })),
  }
}

/**
 * Non-fatal layout-quality lint. Returns human-readable warnings;
 * empty array means the deck fits the built-in typography budgets.
 */
export function lintSpec(spec) {
  const warnings = []
  const limit = (chars) => chars
  spec.slides.forEach((s, i) => {
    const page = `slide ${i + 1}`
    if (s.title && s.title.length > 28) warnings.push(`${page}: title is ${s.title.length} chars (recommended <= 28)`)
    const checkBullets = (bullets, where) => {
      if (!bullets?.length) return
      if (bullets.length > 6) warnings.push(`${page}: ${where} has ${bullets.length} bullets (recommended <= 6)`)
      bullets.forEach((b, j) => {
        if (b.text.length > limit(48)) warnings.push(`${page}: ${where}[${j}] text is ${b.text.length} chars (recommended <= 48)`)
        if (b.detail && b.detail.length > 90) warnings.push(`${page}: ${where}[${j}] detail is ${b.detail.length} chars (recommended <= 90)`)
      })
    }
    if (s.layout === 'bullets') checkBullets(s.bullets, 'bullets')
    if (s.layout === 'image-text') checkBullets(s.bullets, 'bullets')
    if (s.layout === 'two-col') { checkBullets(s.left.bullets, 'left.bullets'); checkBullets(s.right.bullets, 'right.bullets') }
    if (s.layout === 'chart') {
      if (s.chart.categories.length > 12) warnings.push(`${page}: chart has ${s.chart.categories.length} categories (recommended <= 12)`)
      const allZero = s.chart.series.every((se) => se.values.every((v) => v === 0))
      if (allZero) warnings.push(`${page}: chart values are all zero — data looks like a placeholder`)
    }
    if (s.layout === 'table') {
      if (s.rows.length > 12) warnings.push(`${page}: table has ${s.rows.length} rows (recommended <= 12; split into multiple slides)`)
      s.rows.forEach((r, j) => r.forEach((cell, k) => {
        if (cell.length > 24) warnings.push(`${page}: table row ${j + 1} col ${k + 1} is ${cell.length} chars (recommended <= 24)`)
      }))
    }
    if (s.layout === 'timeline') {
      s.steps.forEach((st, j) => {
        if (st.text && st.text.length > 40) warnings.push(`${page}: steps[${j}].text is ${st.text.length} chars (recommended <= 40)`)
      })
    }
    if (s.layout === 'agenda') {
      s.items.forEach((it, j) => { if (it.length > 24) warnings.push(`${page}: items[${j}] is ${it.length} chars (recommended <= 24)`) })
    }
  })
  return warnings
}
