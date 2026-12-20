/**
 * Bundled `ppt-authoring` skill provider. Mirrors the official dsh-skill-office
 * pattern: the catalog only reads the skill description; the body is read on load.
 */
import { readFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseYaml } from 'yaml'
import { BUNDLED_SKILL_RANK } from '@deepseek-ai/dsh-skill'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SKILL_NAME = 'ppt-authoring'
export const SKILL_DIR = join(ROOT, 'skills', SKILL_NAME)
const SKILL_FILE = join(SKILL_DIR, 'SKILL.md')
const PROVIDER = 'dsh-plugin-ppt'

/**
 * Parse YAML frontmatter + markdown body from a SKILL.md string.
 * @param {string} raw
 * @param {string} path
 */
export function parseSkillFile(raw, path) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(raw)
  if (!frontmatter?.[1]) throw new Error(`${PROVIDER}: ${path} has no YAML frontmatter`)
  const meta = parseYaml(frontmatter[1])
  const description = typeof meta === 'object' && meta !== null && 'description' in meta ? meta.description : undefined
  if (typeof description !== 'string' || description.length === 0) throw new Error(`${PROVIDER}: ${path} has no description`)
  return { description, content: raw.slice(frontmatter[0].length).trim() }
}

/**
 * Register the bundled skill provider when the skill registry is available.
 * @returns {boolean} whether a provider was registered
 */
export function registerSkillProvider(ctx) {
  let service
  try { service = ctx.get?.('skills') } catch { service = undefined }
  if (!service || typeof service.registerProvider !== 'function') return false

  let reportedFailure = ''
  const warnOnce = (message) => {
    if (reportedFailure === message) return
    reportedFailure = message
    try { ctx.logger?.warn?.(message) } catch { /* logging must never break tool registration */ }
  }

  service.registerProvider((control) => ({
    name: PROVIDER,
    async list(options) {
      try {
        const raw = await readFile(SKILL_FILE, { encoding: 'utf8', signal: options?.signal })
        const { description } = parseSkillFile(raw, SKILL_FILE)
        reportedFailure = ''
        return [{
          name: SKILL_NAME,
          description,
          invocation: { modelInvocable: true, userInvocable: true },
          provider: PROVIDER,
          source: 'bundled',
          rank: BUNDLED_SKILL_RANK,
          resourceBase: { kind: 'directory', path: SKILL_DIR.split(sep).join('/') },
          locator: SKILL_FILE,
        }]
      } catch (error) {
        if (options?.signal?.aborted) throw error
        warnOnce(`${PROVIDER}: skill "${SKILL_NAME}" is unavailable: ${String(error)}`)
        return { candidates: [], complete: false }
      }
    },
    async get(candidate, options) {
      const { rank: _rank, locator: _locator, ...summary } = candidate
      try {
        const raw = await readFile(candidate.locator ?? SKILL_FILE, { encoding: 'utf8', signal: options?.signal })
        const { content } = parseSkillFile(raw, candidate.locator ?? SKILL_FILE)
        return { ...summary, content }
      } catch (error) {
        if (options?.signal?.aborted) throw error
        control.invalidate()
        return undefined
      }
    },
  }))
  return true
}
