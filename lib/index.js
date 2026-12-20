/**
 * dsh-plugin-ppt — DeepSeek Harness plugin entry.
 *
 * Registers seven model-facing tools (ppt_list_themes, ppt_validate,
 * ppt_create, ppt_update, ppt_read, ppt_external_edit, ppt_render_preview)
 * and the bundled `ppt-authoring` skill. Every registration is a Cordis effect
 * and is unwound automatically when the plugin fiber is disposed.
 */
import Schema from '@deepseek-ai/schemastery'
import { DEFAULT_THEME, THEME_IDS } from './core/themes.js'
import { makeCatalogTools } from './tools/catalog.js'
import { makeBuildTools } from './tools/build.js'
import { makeExternalTools } from './tools/ops.js'
import { registerSkillProvider } from './skill.js'

export const name = 'ppt'

/** Tools registry must be ready before apply() runs. */
export const inject = ['tools']

export const Config = Schema.object({
  defaultTheme: Schema.union(THEME_IDS.map((id) => Schema.const(id))).default(DEFAULT_THEME)
    .description('Theme used when a DeckSpec omits meta.theme.'),
  workspaceDir: Schema.string().default('')
    .description('Fallback working directory when the session provides no working directory.'),
  pythonPath: Schema.string().default('python3')
    .description('Python 3 executable used by the in-place .pptx edit bridge (needs python-pptx).'),
  sofficePath: Schema.string().default('soffice')
    .description('LibreOffice executable used for slide previews and PDF export.'),
  pdftoppmPath: Schema.string().default('pdftoppm')
    .description('pdftoppm executable (poppler-utils) used to rasterize preview PDF pages.'),
  previewDpi: Schema.number().min(36).max(200).default(80)
    .description('PNG resolution for slide previews.'),
  previewTimeoutMs: Schema.number().min(5000).max(600000).default(180000)
    .description('Timeout for one preview conversion (LibreOffice + pdftoppm).'),
  enablePreview: Schema.boolean().default(true)
    .description('Whether ppt_render_preview is allowed to run.'),
  allowOutsideWorkspace: Schema.boolean().default(false)
    .description('Allow tools to read and write paths outside the session workspace.'),
})

export function apply(ctx, config = {}) {
  const cfg = {
    defaultTheme: DEFAULT_THEME,
    workspaceDir: '',
    pythonPath: 'python3',
    sofficePath: 'soffice',
    pdftoppmPath: 'pdftoppm',
    previewDpi: 80,
    previewTimeoutMs: 180000,
    enablePreview: true,
    allowOutsideWorkspace: false,
    ...config,
  }
  const tools = [
    ...makeCatalogTools(ctx, cfg),
    ...makeBuildTools(ctx, cfg),
    ...makeExternalTools(ctx, cfg),
  ]
  for (const tool of tools) ctx.tools.register(tool)
  registerSkillProvider(ctx)
}

export { THEMES, LAYOUTS, THEME_IDS, DEFAULT_THEME } from './core/themes.js'
export { normalizeSpec, lintSpec, summarizeSpec } from './core/spec.js'
export { renderDeck, renderDeckFile, resolveDeckImages } from './core/renderer.js'
export { readPptx, draftSpecFromOutline } from './core/reader.js'
export { applyDeckOperations } from './core/edit.js'
export { externalEdit, probePython } from './core/external.js'
export { renderPreview } from './core/preview.js'
