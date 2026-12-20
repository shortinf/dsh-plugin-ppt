/**
 * Deck lifecycle tools: ppt_create, ppt_update, ppt_read.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { normalizeSpec, lintSpec, summarizeSpec } from '../core/spec.js'
import { resolveDeckImages, renderDeckFile } from '../core/renderer.js'
import { applyDeckOperations } from '../core/edit.js'
import { readPptx, draftSpecFromOutline } from '../core/reader.js'
import {
  resolveWorkspace, resolveWorkspacePath, suggestDeckFileName, deckSidecarPath,
} from '../core/workspace.js'
import { PptError, ErrorCode, rethrowIfAborted } from '../core/errors.js'

const ensurePptxExt = (p) => (/\.pptx$/i.test(p) ? p : `${p}.pptx`)

function summarizeText(s) {
  const lines = [`${s.slideCount} slides · theme ${s.theme} · aspect ${s.aspect}`]
  for (const sl of s.slides) lines.push(`  ${String(sl.page).padStart(2)}. [${sl.layout}] ${sl.title}`)
  return lines.join('\n')
}

export function makeBuildTools(ctx, config) {
  const create = defineTool({
    name: 'ppt_create',
    description: 'Create a new PowerPoint (.pptx) from a DeckSpec JSON and write a sidecar .deck.json for later edits. Use ppt_list_themes first to pick a theme id. The .pptx is rendered deterministically with built-in layouts and themes; returns the output path, slide count and lint warnings.',
    parameters: {
      spec: {
        type: 'json', required: true,
        description: 'DeckSpec: { meta: { title, subtitle?, author?, date?, theme, aspect? }, slides: [{ layout, title, ... }] }. See the ppt-authoring skill for every layout.',
      },
      outputPath: {
        type: 'string',
        description: 'Optional output path inside the workspace (e.g. \"reports/q3-review.pptx\"). Defaults to \"<deck title>.pptx\" in the workspace root.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string' },
          deckSpecFile: { type: 'string' },
          slideCount: { type: 'integer' },
          theme: { type: 'string' },
          aspect: { type: 'string' },
          bytes: { type: 'integer' },
          warnings: { type: 'array', items: { type: 'string' } },
          summary: { type: 'json' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Created ${value.file} (${value.slideCount} slides, theme ${value.theme}, aspect ${value.aspect}, ${value.bytes} bytes).`,
          `DeckSpec saved to ${value.deckSpecFile} — use ppt_update with this .pptx path for later changes.`,
          value.summary ? summarizeText(value.summary) : '',
          value.warnings.length ? `Layout warnings (${value.warnings.length}):\n${value.warnings.map((w) => `- ${w}`).join('\n')}` : 'No layout warnings.',
        ].filter(Boolean).join('\n'),
      }],
    },
    async execute(args, exec) {
      const workspace = await resolveWorkspace(ctx, exec, config)
      const spec = normalizeSpec(args.spec, { defaultTheme: config.defaultTheme })
      const renderable = resolveDeckImages(spec, workspace)
      const outPath = args.outputPath
        ? ensurePptxExt(resolveWorkspacePath(workspace, args.outputPath, { allowOutside: config.allowOutsideWorkspace, field: 'outputPath' }))
        : ensurePptxExt(resolveWorkspacePath(workspace, suggestDeckFileName(spec), { allowOutside: config.allowOutsideWorkspace, field: 'outputPath' }))
      await mkdir(dirname(outPath), { recursive: true })
      const buffer = await renderDeckFile(renderable, outPath, { signal: exec.signal })
      const sidecar = deckSidecarPath(outPath)
      await writeFile(sidecar, JSON.stringify(spec, null, 2), { encoding: 'utf8', signal: exec.signal })
      return {
        file: outPath,
        deckSpecFile: sidecar,
        slideCount: spec.slides.length,
        theme: spec.meta.theme,
        aspect: spec.meta.aspect,
        bytes: buffer.length,
        warnings: lintSpec(spec),
        summary: summarizeSpec(spec),
      }
    },
  })

  const update = defineTool({
    name: 'ppt_update',
    description: 'Edit a presentation previously created by ppt_create: apply structured operations to its DeckSpec (replace text, set title/notes, patch/insert/delete/move slides, change theme) and re-render the .pptx. Prefer this over ppt_create when the user asks for changes to an existing generated deck.',
    parameters: {
      deckPath: {
        type: 'string', required: true,
        description: 'Path to the .pptx created by ppt_create (its sidecar .deck.json is loaded automatically), or the .deck.json path itself.',
      },
      operations: {
        type: 'json', required: true,
        description: 'Ordered ops: replace_text{find,replace,slide?}, set_title{slide,text}, set_notes{slide,text}, update_slide{slide,patch}, add_slide{after?,data}, delete_slides{slides:[n]}, move_slide{from,to}, set_theme{theme}, set_meta{meta}. Slide numbers are 1-based and refer to the deck state after earlier ops in the list.',
      },
      outputPath: {
        type: 'string',
        description: 'Optional different output .pptx path (e.g. \"v2.pptx\"); defaults to overwriting deckPath. Saved-as decks get their own sidecar.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string' },
          deckSpecFile: { type: 'string' },
          slideCount: { type: 'integer' },
          applied: { type: 'json' },
          warnings: { type: 'array', items: { type: 'string' } },
          summary: { type: 'json' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Updated ${value.file} — now ${value.slideCount} slides.`,
          `Applied: ${Array.isArray(value.applied) ? value.applied.map((a) => a.op).join(', ') : ''}`,
          value.summary ? summarizeText(value.summary) : '',
          value.warnings.length ? `Layout warnings (${value.warnings.length}):\n${value.warnings.map((w) => `- ${w}`).join('\n')}` : 'No layout warnings.',
        ].filter(Boolean).join('\n'),
      }],
    },
    async execute(args, exec) {
      const workspace = await resolveWorkspace(ctx, exec, config)
      const given = resolveWorkspacePath(workspace, args.deckPath, { allowOutside: config.allowOutsideWorkspace, field: 'deckPath' })
      const isJson = /\.json$/i.test(given)
      const pptxPath = isJson ? ensurePptxExt(given.replace(/\.deck\.json$|\.json$/i, '')) : ensurePptxExt(given)
      const sidecarIn = isJson ? given : deckSidecarPath(pptxPath)
      let raw
      try {
        raw = JSON.parse(await readFile(sidecarIn, { encoding: 'utf8', signal: exec.signal }))
      } catch (error) {
        rethrowIfAborted(error, exec.signal)
        throw new PptError(ErrorCode.NOT_FOUND, `No DeckSpec found at ${sidecarIn}. ppt_update only edits decks generated by ppt_create; for an external .pptx use ppt_external_edit, or read it with ppt_read and rebuild with ppt_create.`, { cause: error })
      }
      const baseSpec = normalizeSpec(raw, { defaultTheme: config.defaultTheme })
      const { spec, applied } = applyDeckOperations(baseSpec, args.operations)
      const renderable = resolveDeckImages(spec, workspace)
      const outPath = args.outputPath
        ? ensurePptxExt(resolveWorkspacePath(workspace, args.outputPath, { allowOutside: config.allowOutsideWorkspace, field: 'outputPath' }))
        : pptxPath
      await mkdir(dirname(outPath), { recursive: true })
      await renderDeckFile(renderable, outPath, { signal: exec.signal })
      const sidecarOut = deckSidecarPath(outPath)
      await writeFile(sidecarOut, JSON.stringify(spec, null, 2), { encoding: 'utf8', signal: exec.signal })
      return {
        file: outPath,
        deckSpecFile: sidecarOut,
        slideCount: spec.slides.length,
        applied,
        warnings: lintSpec(spec),
        summary: summarizeSpec(spec),
      }
    },
  })

  const read = defineTool({
    name: 'ppt_read',
    description: 'Read an existing .pptx file (any tool that produced it) and extract its structured outline: slide count, per-slide title, body lines, tables and speaker notes. Use it to summarize a deck, draft edits, or rebuild a deck in the built-in themes.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path to the .pptx file inside the workspace.' },
      maxSlides: { type: 'integer', description: 'Maximum number of slides to extract (default 60).' },
      includeNotes: { type: 'boolean', description: 'Include speaker notes (default true).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string' },
          slideCount: { type: 'integer' },
          returnedSlides: { type: 'integer' },
          truncated: { type: 'boolean' },
          slides: { type: 'json' },
          outline: { type: 'string' },
          draftSpec: { type: 'json' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `${value.file}: ${value.slideCount} slide(s)${value.truncated ? `, showing first ${value.returnedSlides}` : ''}.`,
          '',
          value.outline,
        ].join('\n'),
      }],
    },
    async execute(args, exec) {
      const workspace = await resolveWorkspace(ctx, exec, config)
      const file = resolveWorkspacePath(workspace, args.path, { allowOutside: config.allowOutsideWorkspace, field: 'path' })
      const maxSlides = Number.isInteger(args.maxSlides) ? Math.min(200, Math.max(1, args.maxSlides)) : 60
      const outline = await readPptx(file, { maxSlides, includeNotes: args.includeNotes !== false, signal: exec.signal })
      const slides = outline.slides.map((s) => ({ ...s, notes: s.notes ?? '' }))
      const md = slides.map((s) => {
        const head = `## ${s.page}. ${s.title}`
        const body = s.lines.map((l) => `- ${l}`).join('\n')
        return [head, body].filter(Boolean).join('\n')
      }).join('\n\n')
      return {
        file: outline.file,
        slideCount: outline.slideCount,
        returnedSlides: outline.returnedSlides,
        truncated: outline.truncated,
        slides,
        outline: md,
        draftSpec: draftSpecFromOutline({ ...outline, slides }, { theme: config.defaultTheme }),
      }
    },
  })

  return [create, update, read]
}
