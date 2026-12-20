/**
 * Tools for files not created by this plugin: ppt_external_edit, ppt_render_preview.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { mkdir } from 'node:fs/promises'
import { stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { externalEdit } from '../core/external.js'
import { renderPreview } from '../core/preview.js'
import { resolveWorkspace, resolveWorkspacePath } from '../core/workspace.js'
import { PptError, ErrorCode, rethrowIfAborted } from '../core/errors.js'

const ensurePptxExt = (p) => (/\.pptx$/i.test(p) ? p : `${p}.pptx`)

export function makeExternalTools(ctx, config) {
  const external = defineTool({
    name: 'ppt_external_edit',
    description: 'Edit an existing .pptx in place while preserving its original design (masters, layouts, themes, animations). Supports replacing text, setting title/notes, deleting slides, moving slides and appending new slides. Works on any .pptx from PowerPoint/WPS/Google Slides, not only decks made by ppt_create. Requires python-pptx; returns PPT_DEPENDENCY_MISSING if unavailable.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path to the existing .pptx inside the workspace (the source file).' },
      operations: {
        type: 'json', required: true,
        description: 'Ordered ops: replace_text{find,replace,slide?}, set_title{slide,text}, set_notes{slide,text}, delete_slides{slides:[n]}, move_slide{from,to}, add_slide{after?,layout?,title?,bullets?,notes?}. Slide numbers are 1-based in the file state after earlier ops.',
      },
      outputPath: { type: 'string', description: 'Where to write the edited copy (default: overwrite the source path). Use a different path to keep the original intact.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          file: { type: 'string' },
          slideCount: { type: 'integer' },
          applied: { type: 'json' },
          slides: { type: 'json' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Edited in place: ${value.file} — now ${value.slideCount} slides.`,
          `Applied: ${value.applied.map((a) => a.op).join(', ')}`,
          ...value.slides.map((s) => `  ${String(s.page).padStart(2)}. ${s.title}`),
        ].join('\n'),
      }],
    },
    async execute(args, exec) {
      const workspace = await resolveWorkspace(ctx, exec, config)
      const input = resolveWorkspacePath(workspace, args.path, { allowOutside: config.allowOutsideWorkspace, field: 'path' })
      const output = args.outputPath
        ? ensurePptxExt(resolveWorkspacePath(workspace, args.outputPath, { allowOutside: config.allowOutsideWorkspace, field: 'outputPath' }))
        : input
      try {
        await stat(input)
      } catch {
        throw new PptError(ErrorCode.NOT_FOUND, `presentation not found: ${input}`)
      }
      await mkdir(dirname(output), { recursive: true })
      const result = await externalEdit(input, output, args.operations, { python: config.pythonPath, signal: exec.signal })
      return { file: output, slideCount: result.slideCount, applied: result.applied, slides: result.slides }
    },
  })

  const preview = defineTool({
    name: 'ppt_render_preview',
    description: 'Render a .pptx to per-slide PNG images (and a PDF) with LibreOffice so the slides can be visually checked or shown to the user. Returns the PDF path and PNG paths. Requires LibreOffice (soffice) and pdftoppm; returns PPT_DEPENDENCY_MISSING when they are not installed or previews are disabled.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path to the .pptx inside the workspace.' },
      outDir: { type: 'string', description: 'Optional output directory inside the workspace (default \"<dir of pptx>/.preview/<name>\").' },
      dpi: { type: 'integer', description: 'PNG resolution in dots per inch (36–200; default from plugin config, usually 80).' },
      first: { type: 'integer', description: 'First slide to render (1-based, optional).' },
      last: { type: 'integer', description: 'Last slide to render (1-based, optional).' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          pdf: { type: 'string' },
          images: { type: 'json' },
          count: { type: 'integer' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: [
          `Rendered ${value.count} slide image(s).`,
          `PDF: ${value.pdf}`,
          ...value.images.map((im) => `- slide ${im.page}: ${im.path}`),
        ].join('\n'),
      }],
    },
    async execute(args, exec) {
      if (config.enablePreview === false) {
        throw new PptError(ErrorCode.UNSUPPORTED, 'slide previews are disabled by plugin config (enablePreview=false)')
      }
      const workspace = await resolveWorkspace(ctx, exec, config)
      const file = resolveWorkspacePath(workspace, args.path, { allowOutside: config.allowOutsideWorkspace, field: 'path' })
      try {
        await stat(file)
      } catch {
        throw new PptError(ErrorCode.NOT_FOUND, `presentation not found: ${file}`)
      }
      const outDir = args.outDir
        ? resolveWorkspacePath(workspace, args.outDir, { allowOutside: config.allowOutsideWorkspace, field: 'outDir' })
        : join(dirname(file), '.preview', basename(file, extname(file)))
      if (args.first !== undefined && (!Number.isInteger(args.first) || args.first < 1)) {
        throw new PptError(ErrorCode.INVALID_ARGS, 'first must be a positive integer (1-based slide number)')
      }
      if (args.last !== undefined && (!Number.isInteger(args.last) || args.last < 1)) {
        throw new PptError(ErrorCode.INVALID_ARGS, 'last must be a positive integer (1-based slide number)')
      }
      if (args.first !== undefined && args.last !== undefined && args.first > args.last) {
        throw new PptError(ErrorCode.INVALID_ARGS, 'first must be <= last')
      }
      try {
        const result = await renderPreview(file, {
          outDir,
          dpi: args.dpi ?? config.previewDpi,
          first: args.first,
          last: args.last,
          soffice: config.sofficePath,
          pdftoppm: config.pdftoppmPath,
          signal: exec.signal,
          timeoutMs: config.previewTimeoutMs,
        })
        return { pdf: result.pdf, images: result.images, count: result.images.length }
      } catch (error) {
        rethrowIfAborted(error, exec.signal)
        throw error
      }
    },
  })

  return [external, preview]
}
