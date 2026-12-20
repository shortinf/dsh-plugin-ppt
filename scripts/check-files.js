/**
 * Pre-pack guard: every runtime file the bundle needs must exist before
 * `npm pack` / `npm publish`. Run automatically via `prepack`.
 */
import { access, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const required = [
  'package.json',
  'cordis.patch.yml',
  'lib/index.js',
  'lib/skill.js',
  'lib/core/pptx_bridge.py',
  'lib/core/renderer.js',
  'lib/core/reader.js',
  'lib/core/external.js',
  'lib/core/preview.js',
  'lib/core/spec.js',
  'lib/core/themes.js',
  'lib/core/edit.js',
  'lib/core/workspace.js',
  'lib/core/errors.js',
  'lib/tools/catalog.js',
  'lib/tools/build.js',
  'lib/tools/ops.js',
  'skills/ppt-authoring/SKILL.md',
]

const problems = []
for (const rel of required) {
  try {
    await access(join(root, rel))
  } catch {
    problems.push(`missing required file: ${rel}`)
  }
}

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (!pkg.dsh?.bundle?.patch) problems.push('package.json: missing dsh.bundle.patch')
if (!pkg.engines?.dsh) problems.push('package.json: missing engines.dsh')
for (const field of ['pptxgenjs', 'jszip', 'fast-xml-parser', 'yaml', '@deepseek-ai/schemastery']) {
  if (!pkg.dependencies?.[field]) problems.push(`package.json: missing runtime dependency ${field}`)
}
for (const field of ['@deepseek-ai/cordis', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-skill']) {
  if (!pkg.peerDependencies?.[field]) problems.push(`package.json: missing peer dependency ${field}`)
}

if (problems.length > 0) {
  console.error('dsh-plugin-ppt pre-pack check failed:\n' + problems.map((p) => `- ${p}`).join('\n'))
  process.exit(1)
}
console.log(`dsh-plugin-ppt pre-pack check passed (${required.length} files verified).`)
