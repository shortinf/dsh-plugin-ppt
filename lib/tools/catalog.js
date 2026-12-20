/**
 * Read-only catalog tools: ppt_list_themes, ppt_validate.
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { themeCatalog, LAYOUTS } from '../core/themes.js'
import { normalizeSpec, lintSpec, summarizeSpec, ASPECTS, CHART_TYPES } from '../core/spec.js'
import { PptError, ErrorCode } from '../core/errors.js'

export function makeCatalogTools(ctx, config) {
  const listThemes = defineTool({
    name: 'ppt_list_themes',
    description: 'List the built-in color themes, slide layouts and chart types supported by the PPT toolchain. Call this before choosing a theme or checking which slide layouts exist.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          themes: { type: 'json' },
          layouts: { type: 'json' },
          aspects: { type: 'array', items: { type: 'string' } },
          chartTypes: { type: 'array', items: { type: 'string' } },
          defaultTheme: { type: 'string' },
        },
      },
      render: (_args, value) => {
        const lines = [`Default theme: ${value.defaultTheme}`, '', 'Themes:']
        for (const t of value.themes) lines.push(`- ${t.id} (${t.name}, ${t.dark ? 'dark' : 'light'}): ${t.description}`)
        lines.push('', 'Layouts:')
        for (const l of value.layouts) {
          const req = l.required.length ? ` required: ${l.required.join(', ')}` : ' no required fields'
          const opt = l.optional.length ? `; optional: ${l.optional.join(', ')}` : ''
          lines.push(`- ${l.id} (${l.name}) —${req}${opt}`)
        }
        lines.push('', `Aspect ratios: ${value.aspects.join(', ')}. Chart types: ${value.chartTypes.join(', ')}.`)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    async execute() {
      return {
        themes: themeCatalog(),
        layouts: LAYOUTS.map((l) => ({ ...l, required: [...l.required], optional: [...l.optional] })),
        aspects: [...ASPECTS],
        chartTypes: [...CHART_TYPES],
        defaultTheme: config.defaultTheme,
      }
    },
  })

  const validate = defineTool({
    name: 'ppt_validate',
    description: 'Validate a DeckSpec JSON against the PPT schema and lint its layout quality (title/bullet/table length budgets, placeholder charts). Returns ok, blocking errors and non-blocking warnings. Run this before ppt_create when the deck is long or hand-written.',
    parameters: {
      spec: { type: 'json', required: true, description: 'Complete DeckSpec object: { meta: { title, theme, aspect? }, slides: [...] }' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          errors: { type: 'array', items: { type: 'string' } },
          warnings: { type: 'array', items: { type: 'string' } },
          summary: { type: 'json' },
        },
      },
      render: (_args, value) => {
        const out = []
        out.push(value.ok ? 'DeckSpec is valid.' : `DeckSpec has ${value.errors.length} blocking error(s).`)
        for (const e of value.errors) out.push(`ERROR: ${e}`)
        if (value.warnings.length) {
          out.push('', `Warnings (${value.warnings.length}; fix if practical, not blocking):`)
          for (const w of value.warnings) out.push(`- ${w}`)
        }
        if (value.summary) {
          out.push('', `Summary: ${value.summary.slideCount} slides, theme ${value.summary.theme}, aspect ${value.summary.aspect}.`)
          for (const s of value.summary.slides) out.push(`  ${s.page}. [${s.layout}] ${s.title}`)
        }
        return [{ type: 'text', text: out.join('\n') }]
      },
    },
    async execute(args) {
      try {
        const spec = normalizeSpec(args.spec, { defaultTheme: config.defaultTheme })
        const warnings = lintSpec(spec)
        return { ok: true, errors: [], warnings, summary: summarizeSpec(spec) }
      } catch (error) {
        if (error instanceof PptError && (error.code === ErrorCode.INVALID_SPEC || error.code === ErrorCode.INVALID_ARGS)) {
          return { ok: false, errors: [error.message], warnings: [], summary: null }
        }
        throw error
      }
    },
  })

  return [listThemes, validate]
}
