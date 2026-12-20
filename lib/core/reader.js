/**
 * Read an existing .pptx (unzip + OOXML parse) and extract its outline:
 * slide order, titles, body lines, table rows and speaker notes.
 * Pure JS — no PowerPoint / LibreOffice required.
 */
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { XMLParser } from 'fast-xml-parser'
import { PptError, ErrorCode, rethrowIfAborted } from './errors.js'
import { DEFAULT_THEME } from './themes.js'

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
})

const asArray = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v])
const textOf = (node) => {
  if (node === undefined || node === null) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (typeof node === 'object' && '#text' in node) return String(node['#text'])
  return ''
}

/** Extract non-empty paragraph strings from a `<p:txBody>`-like node. */
function paragraphsOf(txBody) {
  const out = []
  for (const p of asArray(txBody?.['a:p'])) {
    // Runs carry <a:r><a:t>text</a:t></a:r>; line breaks (<a:br/>) and field codes are ignored.
    const runs = asArray(p?.['a:r']).map((r) => textOf(r?.['a:t'])).join('')
    const text = (runs || textOf(p?.['a:t'])).replace(/\r/g, '').trim()
    if (text) out.push(text)
  }
  return out
}

function tableRowsOf(tbl) {
  const rows = []
  for (const tr of asArray(tbl?.tr)) {
    const cells = asArray(tr?.tc).map((tc) => paragraphsOf(tc?.txBody).join(' ').trim())
    if (cells.some((c) => c)) rows.push(cells)
  }
  return rows
}

function normalizeTarget(target) {
  const t = String(target).replace(/\\/g, '/')
  if (t.startsWith('/')) return t.slice(1)
  return t.startsWith('../') ? t.slice(3) : `ppt/${t}`
}

/**
 * @param {string} filePath
 * @param {{ maxSlides?: number, includeNotes?: boolean, signal?: AbortSignal }} [options]
 */
export async function readPptx(filePath, options = {}) {
  const { maxSlides = 60, includeNotes = true, signal } = options
  signal?.throwIfAborted?.()
  let buffer
  try {
    buffer = await readFile(filePath, { signal })
  } catch (error) {
    rethrowIfAborted(error, signal)
    throw new PptError(ErrorCode.NOT_FOUND, `cannot read ${filePath}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  let zip
  try {
    zip = await JSZip.loadAsync(buffer)
  } catch (error) {
    throw new PptError(ErrorCode.UNSUPPORTED, `${filePath} is not a valid .pptx (zip) file`, { cause: error })
  }
  if (!zip.file('ppt/presentation.xml')) {
    throw new PptError(ErrorCode.UNSUPPORTED, `${filePath} is not a PowerPoint .pptx file (missing ppt/presentation.xml)`)
  }
  signal?.throwIfAborted?.()

  const readXml = async (path) => {
    const f = zip.file(path)
    if (!f) return null
    const raw = await f.async('string')
    return parser.parse(raw)
  }

  const presentation = await readXml('ppt/presentation.xml')
  const relsDoc = await readXml('ppt/_rels/presentation.xml.rels')
  /** @type {Map<string, string>} */
  const rels = new Map()
  for (const rel of asArray(relsDoc?.Relationships?.Relationship)) {
    rels.set(String(rel['@_Id']), String(rel['@_Target']))
  }
  const sldIds = asArray(presentation?.['p:presentation']?.['p:sldIdLst']?.['p:sldId'])
  let slidePaths = sldIds.map((id) => rels.get(String(id['@_r:id']))).filter(Boolean).map(normalizeTarget)
  if (slidePaths.length === 0) {
    // Fallback: numeric ordering of ppt/slides/slideN.xml
    slidePaths = Object.keys(zip.files)
      .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]))
  }
  const totalSlides = slidePaths.length
  const truncated = totalSlides > maxSlides
  if (truncated) slidePaths = slidePaths.slice(0, maxSlides)

  const slides = []
  for (let i = 0; i < slidePaths.length; i += 1) {
    signal?.throwIfAborted?.()
    const path = slidePaths[i]
    const doc = await readXml(path)
    const tree = doc?.['p:sld']?.['p:cSld']?.['p:spTree'] ?? {}
    let title = ''
    const lines = []
    const tables = []
    for (const sp of asArray(tree['p:sp'])) {
      const ph = sp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']
      const phType = ph ? String(ph['@_type'] ?? 'body') : ''
      const paras = paragraphsOf(sp?.['p:txBody'])
      if (paras.length === 0) continue
      if (!title && (phType === 'title' || phType === 'ctrTitle')) title = paras[0]
      for (const p of paras) lines.push(p)
    }
    for (const frame of asArray(tree['p:graphicFrame'])) {
      const tbl = frame?.['a:graphic']?.['a:graphicData']?.['a:tbl']
      if (tbl) {
        const rows = tableRowsOf(tbl)
        if (rows.length) { tables.push(rows); for (const r of rows) lines.push(r.join(' | ')) }
      }
    }
    // Fallback title: first paragraph of the slide when no title placeholder exists (e.g. text-box layouts).
    if (!title && lines.length > 0) title = lines.find((l) => l.length > 2) ?? lines[0]
    const bodyLines = title && lines[0] === title ? lines.slice(1) : lines.filter((l) => l !== title)

    let notes = ''
    if (includeNotes) {
      const base = path.split('/').pop()
      const relPath = path.replace(/[^/]+$/, `_rels/${base}.rels`)
      const slideRels = await readXml(relPath)
      const noteRel = asArray(slideRels?.Relationships?.Relationship)
        .find((r) => String(r['@_Type']).endsWith('/notesSlide'))
      if (noteRel) {
        const notePath = normalizeTarget(String(noteRel['@_Target']).replace(/^\.\.\//, ''))
        const noteDoc = await readXml(notePath.startsWith('ppt/') ? notePath : `ppt/${notePath}`)
        const noteTree = noteDoc?.['p:notes']?.['p:cSld']?.['p:spTree'] ?? {}
        const parts = []
        for (const sp of asArray(noteTree['p:sp'])) {
          const ph = sp?.['p:nvSpPr']?.['p:nvPr']?.['p:ph']
          const phType = ph ? String(ph['@_type'] ?? 'body') : ''
          if (phType === 'sldNum' || phType === 'dt' || phType === 'ftr' || phType === 'hdr') continue
          for (const p of paragraphsOf(sp?.['p:txBody'])) parts.push(p)
        }
        notes = parts.join('\n').trim()
      }
    }
    slides.push({ page: i + 1, title: title || `Slide ${i + 1}`, lines: bodyLines, ...(tables.length ? { tables } : {}), ...(notes ? { notes } : {}) })
  }

  return { file: filePath, slideCount: totalSlides, returnedSlides: slides.length, truncated, slides }
}

/**
 * Build a renderable DeckSpec draft from a readPptx() result.
 * Every slide becomes a `bullets` slide (first slide becomes `cover` when it
 * has a title); the caller can then edit the spec and re-render with ppt_create.
 */
export function draftSpecFromOutline(outline, { theme = DEFAULT_THEME, aspect = '16:9' } = {}) {
  const slides = outline.slides.map((s, i) => {
    if (i === 0 && outline.slides.length > 1) {
      return { layout: 'cover', title: s.title, ...(s.lines[0] ? { subtitle: s.lines[0] } : {}), ...(s.notes ? { notes: s.notes } : {}) }
    }
    const bullets = (s.lines.length ? s.lines : [s.title]).map((t) => ({ text: t.slice(0, 90) }))
    return { layout: 'bullets', title: s.title, bullets, ...(s.notes ? { notes: s.notes } : {}) }
  })
  if (slides.length === 1) slides[0] = { layout: 'cover', title: slides[0].title }
  return { meta: { title: outline.slides[0]?.title ?? 'Outline', theme, aspect }, slides }
}
