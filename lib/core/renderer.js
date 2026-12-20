/**
 * Deterministic DeckSpec -> .pptx renderer built on PptxGenJS.
 * Pure Node: no system dependencies, no network access.
 */
import { existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { writeFile } from 'node:fs/promises'
import pptxgen from 'pptxgenjs'
import { getTheme } from './themes.js'
import { PptError, ErrorCode, rethrowIfAborted } from './errors.js'

const DIMS = {
  '16:9': { w: 13.333, h: 7.5, layout: 'LAYOUT_WIDE' },
  '4:3': { w: 10, h: 7.5, layout: 'LAYOUT_4x3' },
}

const M = 0.62 // page margin (in)
const HEAD_Y = 0.45 // title top
const BODY_Y = 1.66 // content top
const FOOTER_H = 0.55

/**
 * Resolve every slide `image` path against cwd and verify it exists.
 * Mutates a shallow copy of the spec, leaving the input untouched.
 */
export function resolveDeckImages(spec, cwd) {
  const slides = spec.slides.map((s, i) => {
    if (s.layout !== 'image-text') return s
    let p = s.image
    if (/^https?:\/\//i.test(p)) {
      throw new PptError(ErrorCode.UNSUPPORTED, `slides[${i}].image: remote URLs are not supported; download the image into the workspace first`)
    }
    if (p.startsWith('data:')) return s
    if (!isAbsolute(p)) p = resolve(cwd, p)
    if (!existsSync(p)) throw new PptError(ErrorCode.NOT_FOUND, `slides[${i}].image not found: ${p}`)
    return { ...s, image: p }
  })
  return { ...spec, slides }
}

/**
 * Render a normalized DeckSpec to a NodeBuffer.
 * @param {ReturnType<import('./spec.js').normalizeSpec>} spec
 * @param {{ signal?: AbortSignal, outPath?: string }} [options]
 * @returns {Promise<Buffer>}
 */
export async function renderDeck(spec, options = {}) {
  const { signal } = options
  signal?.throwIfAborted?.()
  const theme = getTheme(spec.meta.theme)
  if (!theme) throw new PptError(ErrorCode.INVALID_SPEC, `unknown theme ${spec.meta.theme}`)
  const dims = DIMS[spec.meta.aspect] ?? DIMS['16:9']
  const pptx = new pptxgen()
  pptx.layout = dims.layout
  pptx.author = spec.meta.author || 'dsh-plugin-ppt'
  pptx.company = 'dsh-plugin-ppt'
  pptx.title = spec.meta.title || 'Presentation'
  if (spec.meta.subtitle) pptx.subject = spec.meta.subtitle
  pptx.theme = {
    headFontFace: theme.fonts.title,
    bodyFontFace: theme.fonts.body,
    lang: spec.meta.lang || 'zh-CN',
  }

  const ctx = { pptx, theme, W: dims.w, H: dims.h, CW: dims.w - 2 * M, N: spec.slides.length }
  let sectionNo = 0

  try {
    spec.slides.forEach((s, i) => {
      signal?.throwIfAborted?.()
      const slide = pptx.addSlide()
      slide.background = { color: theme.colors.bg }
      if (s.layout === 'section') sectionNo += 1
      ctx.page = i + 1
      ctx.sectionNo = sectionNo
      const draw = LAYOUT_PAINTERS[s.layout] ?? paintBullets
      draw(slide, s, ctx, { page: i + 1, index: i, sectionNo })
      if (s.notes) slide.addNotes(s.notes)
    })
    const out = await pptx.write({ outputType: 'nodebuffer' })
    return Buffer.isBuffer(out) ? out : Buffer.from(/** @type {any} */ (out))
  } catch (error) {
    rethrowIfAborted(error, signal)
    if (error instanceof PptError) throw error
    throw new PptError(ErrorCode.RENDER_FAILED, `failed to render deck: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

/** Render and write the deck to `outPath`. */
export async function renderDeckFile(spec, outPath, options = {}) {
  const buffer = await renderDeck(spec, options)
  options.signal?.throwIfAborted?.()
  try {
    await writeFile(outPath, buffer)
  } catch (error) {
    throw new PptError(ErrorCode.RENDER_FAILED, `cannot write ${outPath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  return buffer
}

/* ------------------------------------------------------------------ */
/* Painting helpers                                                     */
/* ------------------------------------------------------------------ */

const fontOf = (ctx, kind, bold) => (kind === 'title' ? ctx.theme.fonts.title : ctx.theme.fonts.body)

function rect(slide, x, y, w, h, fill, extra = {}) {
  slide.addShape('rect', { x, y, w, h, fill: { color: fill }, line: { color: fill, width: 0 }, ...extra })
}
function box(slide, x, y, w, h, fill, extra = {}) {
  slide.addShape('roundRect', { x, y, w, h, rectRadius: 0.08, fill: { color: fill }, line: { type: 'none' }, ...extra })
}
function ellipse(slide, x, y, d, fill, extra = {}) {
  slide.addShape('ellipse', { x, y, w: d, h: d, fill: { color: fill }, line: { type: 'none' }, ...extra })
}

function paintHeader(slide, title, ctx, { mutedNote = '' } = {}) {
  const c = ctx.theme.colors
  rect(slide, M, 0.56, 0.09, 0.6, c.primary)
  slide.addText(title, {
    x: M + 0.26, y: HEAD_Y, w: ctx.CW - 0.26, h: 0.82,
    fontFace: ctx.theme.fonts.title, fontSize: 26, bold: true, color: c.text,
    valign: 'middle', margin: 0, align: 'left', fit: 'shrink',
  })
  rect(slide, M, 1.4, ctx.CW, 0.018, c.line)
  if (mutedNote) {
    slide.addText(mutedNote, {
      x: M, y: 1.0, w: ctx.CW - 0.26, h: 0.34, fontFace: ctx.theme.fonts.body,
      fontSize: 11, color: c.muted, align: 'right', valign: 'bottom', margin: 0,
    })
  }
}

function paintFooter(slide, page, ctx) {
  const c = ctx.theme.colors
  slide.addText(String(page).padStart(2, '0'), {
    x: ctx.W - M - 0.8, y: ctx.H - 0.52, w: 0.8, h: 0.3,
    fontFace: ctx.theme.fonts.latin, fontSize: 10, color: c.muted, align: 'right', valign: 'middle', margin: 0,
  })
}

/** Build paragraph runs for a bullet list. */
function bulletRuns(bullets, ctx, { size, numbered = false, widthScale = 1 } = {}) {
  const c = ctx.theme.colors
  const runs = []
  bullets.forEach((b) => {
    const lvl = b.level || 0
    const main = lvl === 0 ? Math.round(size * widthScale) : Math.round(size * widthScale * 0.86)
    const detail = Math.max(11, Math.round(main * 0.62))
    const bulletOpt = lvl === 0
      ? (numbered ? { type: 'number', indent: 18 } : { code: '25AA', indent: 14 })
      : { code: '25CB', indent: 14 }
    runs.push({
      text: b.text,
      options: {
        fontFace: ctx.theme.fonts.body, fontSize: main, bold: lvl === 0, color: lvl === 0 ? c.text : c.muted,
        bullet: bulletOpt, indentLevel: lvl, breakLine: true, paraSpaceAfter: b.detail ? 2 : Math.max(4, Math.round(main * 0.45)), margin: 0,
      },
    })
    if (b.detail) {
      runs.push({
        text: b.detail,
        options: {
          fontFace: ctx.theme.fonts.body, fontSize: detail, color: c.muted, indentLevel: lvl + 1, breakLine: true,
          paraSpaceAfter: Math.max(6, Math.round(main * 0.6)), margin: 0,
        },
      })
    }
  })
  return runs
}

function bulletsSize(n) {
  if (n <= 3) return 26
  if (n <= 5) return 22
  if (n <= 7) return 19
  return 17
}

/* ------------------------------------------------------------------ */
/* Layout painters                                                      */
/* ------------------------------------------------------------------ */

function paintCover(slide, s, ctx) {
  const c = ctx.theme.colors
  const { W, H } = ctx
  const bandW = W * 0.4
  rect(slide, 0, 0, bandW, H, c.coverBand)
  ellipse(slide, bandW - 1.15, 0.9, 1.5, c.accent, { fill: { color: c.accent, transparency: 55 } })
  ellipse(slide, 0.7, H - 2.1, 0.85, c.accent, { fill: { color: c.accent, transparency: 65 } })
  rect(slide, bandW - 0.42, 0, 0.12, H, c.accent, { fill: { color: c.accent, transparency: 25 } })
  if (ctx.theme.dark) ellipse(slide, bandW - 1.15, 0.9, 1.5, c.accent, { fill: { color: c.accent, transparency: 55 } })

  const x = bandW + 0.75
  const w = W - x - 0.7
  rect(slide, x, 2.25, 0.9, 0.075, c.accent)
  slide.addText(s.title, {
    x, y: 2.5, w, h: 1.9, fontFace: ctx.theme.fonts.title, fontSize: 40, bold: true,
    color: c.text, valign: 'top', margin: 0, fit: 'shrink',
  })
  if (s.subtitle) {
    slide.addText(s.subtitle, {
      x, y: 4.5, w, h: 0.95, fontFace: ctx.theme.fonts.body, fontSize: 19,
      color: c.muted, valign: 'top', margin: 0, fit: 'shrink',
    })
  }
  const foot = [s.author, s.date].filter(Boolean).join('  ·  ')
  if (foot) {
    slide.addText(foot, {
      x, y: H - 1.15, w, h: 0.4, fontFace: ctx.theme.fonts.body, fontSize: 13,
      color: c.muted, valign: 'middle', margin: 0,
    })
  }
}

function paintAgenda(slide, s, ctx) {
  const c = ctx.theme.colors
  paintHeader(slide, s.title, ctx)
  paintFooter(slide, ctx.page, ctx)
  const items = s.items
  const cols = items.length > 5 ? 2 : 1
  const rows = Math.ceil(items.length / cols)
  const top = BODY_Y + 0.15
  const availH = ctx.H - top - FOOTER_H - 0.1
  const rowH = Math.min(0.95, availH / rows)
  const gap = 0.5
  const colW = (ctx.CW - gap * (cols - 1)) / cols
  items.forEach((it, i) => {
    const col = Math.floor(i / rows)
    const row = i % rows
    const x = M + col * (colW + gap)
    const y = top + row * rowH
    slide.addText(String(i + 1).padStart(2, '0'), {
      x, y, w: 0.85, h: rowH, fontFace: ctx.theme.fonts.latin, fontSize: 24, bold: true,
      color: c.primary, valign: 'middle', margin: 0,
    })
    slide.addText(it, {
      x: x + 0.9, y, w: colW - 0.9, h: rowH, fontFace: ctx.theme.fonts.body, fontSize: 18,
      color: c.text, valign: 'middle', margin: 0, fit: 'shrink',
    })
    rect(slide, x, y + rowH - 0.02, colW, 0.012, c.line)
  })
}

function paintSection(slide, s, ctx, info) {
  const c = ctx.theme.colors
  const { W, H } = ctx
  rect(slide, 0, 0, 0.16 * W, H, c.primary)
  const num = s.number || String(info.sectionNo).padStart(2, '0')
  slide.addText(num, {
    x: 0.16 * W + 0.75, y: 1.55, w: 4.5, h: 1.7, fontFace: ctx.theme.fonts.latin, fontSize: 80,
    bold: true, color: c.primary, valign: 'bottom', margin: 0,
  })
  rect(slide, 0.16 * W + 0.78, 3.45, 1.0, 0.08, c.accent)
  slide.addText(s.title, {
    x: 0.16 * W + 0.75, y: 3.7, w: W - 0.16 * W - 1.4, h: 1.0, fontFace: ctx.theme.fonts.title,
    fontSize: 36, bold: true, color: c.text, valign: 'middle', margin: 0, fit: 'shrink',
  })
  if (s.subtitle) {
    slide.addText(s.subtitle, {
      x: 0.16 * W + 0.78, y: 4.8, w: W - 0.16 * W - 1.5, h: 0.6, fontFace: ctx.theme.fonts.body,
      fontSize: 16, color: c.muted, valign: 'top', margin: 0,
    })
  }
}

function paintBullets(slide, s, ctx) {
  const c = ctx.theme.colors
  paintHeader(slide, s.title, ctx)
  paintFooter(slide, ctx.page, ctx)
  const size = bulletsSize(s.bullets.length)
  slide.addText(bulletRuns(s.bullets, ctx, { size, numbered: s.numbered }), {
    x: M, y: BODY_Y + 0.12, w: ctx.CW, h: ctx.H - BODY_Y - FOOTER_H - 0.2,
    fontFace: ctx.theme.fonts.body, fontSize: size, color: c.text, valign: 'top', margin: 0, fit: 'shrink',
  })
}

function paintImageText(slide, s, ctx) {
  const c = ctx.theme.colors
  paintHeader(slide, s.title, ctx)
  paintFooter(slide, ctx.page, ctx)
  const top = BODY_Y + 0.12
  const availH = ctx.H - top - FOOTER_H - 0.1
  const imgW = ctx.CW * 0.46
  const gap = 0.42
  const textW = ctx.CW - imgW - gap
  const imgLeft = s.imageSide !== 'left'
  const imgX = imgLeft ? M + ctx.CW - imgW : M
  const textX = imgLeft ? M : M + imgW + gap
  const hasCaption = Boolean(s.caption)
  const frameH = hasCaption ? availH - 0.4 : availH
  box(slide, imgX, top, imgW, frameH, c.surface)
  const pad = 0.14
  try {
    slide.addImage({ path: s.image, x: imgX + pad, y: top + pad, w: imgW - 2 * pad, h: frameH - 2 * pad, sizing: { type: 'contain', w: imgW - 2 * pad, h: frameH - 2 * pad } })
  } catch (error) {
    throw new PptError(ErrorCode.UNSUPPORTED, `cannot add image ${s.image}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  if (hasCaption) {
    slide.addText(s.caption, {
      x: imgX, y: top + frameH + 0.05, w: imgW, h: 0.32, fontFace: ctx.theme.fonts.body,
      fontSize: 11, color: c.muted, align: 'center', valign: 'middle', margin: 0, fit: 'shrink',
    })
  }
  if (s.bullets.length > 0) {
    const size = bulletsSize(s.bullets.length)
    slide.addText(bulletRuns(s.bullets, ctx, { size }), {
      x: textX, y: top, w: textW, h: availH, fontFace: ctx.theme.fonts.body, fontSize: size,
      color: c.text, valign: 'top', margin: 0, fit: 'shrink',
    })
  } else {
    // Image-only slide: center the frame horizontally.
    box(slide, imgX, top, imgW, frameH, c.surface)
  }
}

function paintTwoCol(slide, s, ctx) {
  const c = ctx.theme.colors
  paintHeader(slide, s.title, ctx)
  paintFooter(slide, ctx.page, ctx)
  const top = BODY_Y + 0.12
  const set = [
    { col: s.left, accent: c.primary },
    { col: s.right, accent: c.accent },
  ]
  const gap = 0.36
  const colW = (ctx.CW - gap) / 2
  const colH = ctx.H - top - FOOTER_H - 0.1
  set.forEach(({ col, accent }, i) => {
    const x = M + i * (colW + gap)
    box(slide, x, top, colW, colH, c.surface)
    rect(slide, x, top, colW, 0.08, accent)
    let y = top + 0.22
    if (col.heading) {
      slide.addText(col.heading, {
        x: x + 0.28, y, w: colW - 0.56, h: 0.6, fontFace: ctx.theme.fonts.title, fontSize: 20,
        bold: true, color: accent, valign: 'middle', margin: 0, fit: 'shrink',
      })
      y += 0.72
    }
    if (col.bullets.length > 0) {
      const size = col.bullets.length <= 4 ? 18 : 15
      slide.addText(bulletRuns(col.bullets, ctx, { size }), {
        x: x + 0.28, y, w: colW - 0.56, h: top + colH - y - 0.2, fontFace: ctx.theme.fonts.body,
        fontSize: size, color: c.text, valign: 'top', margin: 0, fit: 'shrink',
      })
    }
  })
}

const CHART_KIND = { bar: 'bar', line: 'line', pie: 'pie', doughnut: 'doughnut', area: 'area' }

function paintChart(slide, s, ctx) {
  const c = ctx.theme.colors
  const ch = s.chart
  paintHeader(slide, s.title, ctx, { mutedNote: ch.unit ? `单位：${ch.unit}` : '' })
  paintFooter(slide, ctx.page, ctx)
  const hasInsight = Array.isArray(s.insight) && s.insight.length > 0
  const top = BODY_Y + 0.12
  const availH = ctx.H - top - FOOTER_H - 0.15
  const chartW = hasInsight ? ctx.CW * 0.6 : ctx.CW
  const data = ch.series.map((se) => ({ name: se.name, labels: ch.categories, values: se.values }))
  const isPie = ch.type === 'pie' || ch.type === 'doughnut'
  /** @type {any} */
  const opts = {
    x: M, y: top, w: chartW, h: availH,
    chartColors: ctx.theme.chartColors,
    showLegend: ch.series.length > 1 || isPie,
    legendPos: 'b', legendFontSize: 11, legendFontFace: ctx.theme.fonts.body, legendColor: c.text,
    catAxisLabelFontSize: 11, catAxisLabelColor: c.muted, catAxisLabelFontFace: ctx.theme.fonts.body,
    valAxisLabelFontSize: 10, valAxisLabelColor: c.muted, valAxisLabelFontFace: ctx.theme.fonts.latin,
    catAxisLineColor: c.line, valAxisLineColor: c.line, valGridLine: { color: c.line, size: 0.5 },
    showValue: isPie, dataLabelFontSize: 11, dataLabelColor: ctx.theme.dark ? '0B1220' : 'FFFFFF',
    dataLabelFontFace: ctx.theme.fonts.latin,
  }
  if (ch.type === 'bar') { opts.barDir = 'col'; opts.barGapWidthPct = 60 }
  if (isPie) { opts.showPercent = true; opts.showValue = false; opts.dataLabelColor = c.text; opts.holeSize = ch.type === 'doughnut' ? 55 : undefined }
  if (ch.type === 'line') { opts.lineSize = 2.5; opts.lineDataSymbol = 'circle'; opts.lineDataSymbolSize = 8 }
  slide.addChart(CHART_KIND[ch.type], data, opts)

  if (hasInsight) {
    const x = M + chartW + 0.3
    const w = ctx.CW - chartW - 0.3
    box(slide, x, top, w, availH, c.surface)
    rect(slide, x, top, 0.08, availH, c.primary)
    slide.addText('关键洞察', {
      x: x + 0.3, y: top + 0.22, w: w - 0.5, h: 0.5, fontFace: ctx.theme.fonts.title,
      fontSize: 17, bold: true, color: c.primary, valign: 'middle', margin: 0,
    })
    const size = s.insight.length <= 3 ? 16 : 14
    slide.addText(bulletRuns(s.insight, ctx, { size }), {
      x: x + 0.3, y: top + 0.85, w: w - 0.55, h: availH - 1.05, fontFace: ctx.theme.fonts.body,
      fontSize: size, color: c.text, valign: 'top', margin: 0, fit: 'shrink',
    })
  }
}

function paintTable(slide, s, ctx) {
  const c = ctx.theme.colors
  paintHeader(slide, s.title, ctx)
  paintFooter(slide, ctx.page, ctx)
  const top = BODY_Y + 0.12
  const availH = ctx.H - top - FOOTER_H - (s.caption ? 0.5 : 0.1)
  const nCols = s.columns.length
  const nRows = s.rows.length + 1
  const fontSize = nCols <= 4 ? 13 : nCols <= 6 ? 12 : 11
  const rowH = Math.min(0.56, availH / nRows)
  const colW = Array.from({ length: nCols }, () => ctx.CW / nCols)
  const border = { type: 'solid', pt: 0.75, color: c.line }
  const header = s.columns.map((col) => ({
    text: col,
    options: { bold: true, fill: { color: c.primary }, color: c.onPrimary, fontFace: ctx.theme.fonts.title, fontSize },
  }))
  const body = s.rows.map((row, r) => row.map((cell) => ({
    text: cell,
    options: { fill: { color: r % 2 === 0 ? c.bg : c.surface }, color: c.text, fontFace: ctx.theme.fonts.body, fontSize },
  })))
  slide.addTable([header, ...body], {
    x: M, y: top, w: ctx.CW, colW, rowH, border, valign: 'middle', align: 'left',
    margin: 0.07, autoPage: false, fontFace: ctx.theme.fonts.body, fontSize, color: c.text,
  })
  if (s.caption) {
    slide.addText(s.caption, {
      x: M, y: top + rowH * nRows + 0.08, w: ctx.CW, h: 0.32, fontFace: ctx.theme.fonts.body,
      fontSize: 11, color: c.muted, valign: 'middle', margin: 0,
    })
  }
}

function paintTimeline(slide, s, ctx) {
  const c = ctx.theme.colors
  paintHeader(slide, s.title, ctx)
  paintFooter(slide, ctx.page, ctx)
  const top = BODY_Y + 0.12
  const availH = ctx.H - top - FOOTER_H - 0.1
  const steps = s.steps
  if (steps.length <= 4) {
    const n = steps.length
    const stepW = ctx.CW / n
    const lineY = top + availH * 0.46
    rect(slide, M + 0.25, lineY - 0.02, ctx.CW - 0.5, 0.045, c.line)
    steps.forEach((st, i) => {
      const cx = M + stepW * (i + 0.5)
      const dotFill = i % 2 === 0 ? c.primary : c.accent
      ellipse(slide, cx - 0.2, lineY - 0.2, 0.4, dotFill)
      ellipse(slide, cx - 0.085, lineY - 0.085, 0.17, ctx.theme.dark ? c.bg : 'FFFFFF')
      if (st.time) {
        slide.addText(st.time, {
          x: cx - stepW / 2 + 0.08, y: top, w: stepW - 0.16, h: 0.66, fontFace: ctx.theme.fonts.latin,
          fontSize: 20, bold: true, color: dotFill, align: 'center', valign: 'bottom', margin: 0, fit: 'shrink',
        })
      }
      const ty = lineY + 0.34
      slide.addText(st.title, {
        x: cx - stepW / 2 + 0.08, y: ty, w: stepW - 0.16, h: 0.56, fontFace: ctx.theme.fonts.title,
        fontSize: 16, bold: true, color: c.text, align: 'center', valign: 'top', margin: 0, fit: 'shrink',
      })
      if (st.text) {
        slide.addText(st.text, {
          x: cx - stepW / 2 + 0.1, y: ty + 0.56, w: stepW - 0.2, h: Math.max(0.5, top + availH - ty - 0.56), fontFace: ctx.theme.fonts.body,
          fontSize: 12, color: c.muted, align: 'center', valign: 'top', margin: 0, fit: 'shrink',
        })
      }
    })
    return
  }
  // 5-8 steps: vertical track.
  const n = steps.length
  const rowH = Math.min(0.95, availH / n)
  const timeW = 1.7
  const trackX = M + timeW + 0.2
  rect(slide, trackX + 0.105, top + 0.25, 0.035, rowH * (n - 1), c.line)
  steps.forEach((st, i) => {
    const y = top + i * rowH
    const dotFill = i % 2 === 0 ? c.primary : c.accent
    ellipse(slide, trackX, y + 0.18, 0.25, dotFill)
    if (st.time) {
      slide.addText(st.time, {
        x: M, y, w: timeW, h: 0.6, fontFace: ctx.theme.fonts.latin, fontSize: 15, bold: true,
        color: dotFill, align: 'right', valign: 'middle', margin: 0, fit: 'shrink',
      })
    }
    const tx = trackX + 0.5
    const tw = ctx.CW - (tx - M)
    slide.addText(st.title, {
      x: tx, y, w: tw, h: 0.5, fontFace: ctx.theme.fonts.title, fontSize: 16, bold: true,
      color: c.text, valign: 'middle', margin: 0, fit: 'shrink',
    })
    if (st.text) {
      slide.addText(st.text, {
        x: tx, y: y + 0.46, w: tw, h: rowH - 0.5, fontFace: ctx.theme.fonts.body, fontSize: 12,
        color: c.muted, valign: 'top', margin: 0, fit: 'shrink',
      })
    }
  })
}

function paintQuote(slide, s, ctx) {
  const c = ctx.theme.colors
  const { W, H } = ctx
  rect(slide, 0, 0, 0.16 * W, H, c.primary)
  slide.addText('“', {
    x: W * 0.14, y: 0.4, w: 2.2, h: 1.9, fontFace: ctx.theme.fonts.title, fontSize: 110,
    bold: true, color: c.primary, valign: 'top', margin: 0,
  })
  slide.addText(s.text, {
    x: W * 0.15, y: 2.2, w: W * 0.7, h: 2.5, fontFace: ctx.theme.fonts.title, fontSize: 30,
    bold: true, color: c.text, align: 'center', valign: 'middle', margin: 0, fit: 'shrink',
  })
  rect(slide, W * 0.5 - 0.45, 4.95, 0.9, 0.06, c.accent)
  if (s.author) {
    slide.addText(`— ${s.author}`, {
      x: W * 0.2, y: 5.2, w: W * 0.6, h: 0.5, fontFace: ctx.theme.fonts.body, fontSize: 15,
      color: c.muted, align: 'center', valign: 'middle', margin: 0,
    })
  }
  paintFooter(slide, ctx.page, ctx)
}

function paintClosing(slide, s, ctx) {
  const c = ctx.theme.colors
  const { W, H } = ctx
  rect(slide, 0, 0, W, H, c.primary)
  ellipse(slide, -0.9, H - 2.0, 2.6, c.accent, { fill: { color: c.accent, transparency: 55 } })
  ellipse(slide, W - 1.9, -0.8, 2.4, c.accent, { fill: { color: c.accent, transparency: 60 } })
  slide.addText(s.title, {
    x: W * 0.1, y: 2.5, w: W * 0.8, h: 1.4, fontFace: ctx.theme.fonts.title, fontSize: 46, bold: true,
    color: c.onPrimary, align: 'center', valign: 'middle', margin: 0, fit: 'shrink',
  })
  if (s.subtitle) {
    slide.addText(s.subtitle, {
      x: W * 0.15, y: 4.0, w: W * 0.7, h: 0.7, fontFace: ctx.theme.fonts.body, fontSize: 18,
      color: c.onPrimary, align: 'center', valign: 'middle', margin: 0, fit: 'shrink',
    })
  }
}

function paintBlank() {}

const LAYOUT_PAINTERS = {
  cover: paintCover,
  agenda: paintAgenda,
  section: paintSection,
  bullets: paintBullets,
  'image-text': paintImageText,
  'two-col': paintTwoCol,
  chart: paintChart,
  table: paintTable,
  timeline: paintTimeline,
  quote: paintQuote,
  closing: paintClosing,
  blank: paintBlank,
}
