/**
 * End-to-end smoke script: render examples/demo-deck.json and report the timing,
 * output size and slide count. Run with `npm run smoke`.
 */
import { readFile, mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizeSpec, summarizeSpec, lintSpec } from '../lib/core/spec.js'
import { resolveDeckImages, renderDeckFile } from '../lib/core/renderer.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, '.out')
await mkdir(outDir, { recursive: true })

const raw = JSON.parse(await readFile(join(root, 'examples/demo-deck.json'), 'utf8'))
const spec = normalizeSpec(raw)
const ctx = resolveDeckImages(spec, root)
const outPath = join(outDir, 'demo.pptx')
const t0 = performance.now()
await renderDeckFile(ctx, outPath)
const ms = Math.round(performance.now() - t0)
const info = await stat(outPath)
console.log(JSON.stringify({ outPath, bytes: info.size, ms, warnings: lintSpec(spec), summary: summarizeSpec(spec) }, null, 2))
