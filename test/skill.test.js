import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillFile, registerSkillProvider, SKILL_DIR, SKILL_NAME } from '../lib/skill.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('SKILL.md has valid frontmatter and covers every tool', async () => {
  const raw = await readFile(join(SKILL_DIR, 'SKILL.md'), 'utf8')
  const { description, content } = parseSkillFile(raw, 'SKILL.md')
  assert.match(description, /PPT/)
  for (const tool of ['ppt_list_themes', 'ppt_validate', 'ppt_create', 'ppt_update', 'ppt_read', 'ppt_external_edit', 'ppt_render_preview']) {
    assert.ok(content.includes(tool), `skill should mention ${tool}`)
  }
  assert.equal(SKILL_NAME, 'ppt-authoring')
})

test('parseSkillFile rejects documents without frontmatter or description', () => {
  assert.throws(() => parseSkillFile('# no frontmatter', 'x'), /frontmatter/)
  assert.throws(() => parseSkillFile('---\nname: x\n---\nbody', 'x'), /description/)
})

test('registerSkillProvider exposes the skill through ctx.skills', async () => {
  let providerFactory
  const fakeCtx = {
    get(name) {
      if (name !== 'skills') return undefined
      return { registerProvider(create) { providerFactory = create; return () => {} } }
    },
    logger: { warn() {} },
  }
  assert.equal(registerSkillProvider(fakeCtx), true)
  const provider = providerFactory({ signal: new AbortController().signal, invalidate() {} })
  assert.equal(provider.name, 'dsh-plugin-ppt')
  const candidates = await provider.list({ signal: new AbortController().signal })
  assert.equal(candidates.length, 1)
  const c = candidates[0]
  assert.equal(c.name, 'ppt-authoring')
  assert.equal(c.rank, 600)
  assert.equal(c.source, 'bundled')
  assert.equal(c.provider, 'dsh-plugin-ppt')
  assert.ok(c.resourceBase.path.endsWith('/skills/ppt-authoring'))
  const loaded = await provider.get(c, { signal: new AbortController().signal })
  assert.ok(loaded.content.length > 500)
  assert.equal(loaded.name, 'ppt-authoring')
})

test('registerSkillProvider is a no-op without a skills service', () => {
  assert.equal(registerSkillProvider({ get() { return undefined } }), false)
})

test('package manifest declares the DSH bundle correctly', async () => {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-plugin-ppt')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.ok(pkg.engines.dsh)
  assert.ok(pkg.files.includes('cordis.patch.yml'))
  assert.ok(pkg.files.includes('lib'))
  assert.ok(pkg.peerDependencies['@deepseek-ai/dsh-tools'])
})
