/**
 * Workspace path resolution for tools.
 * Every path a tool reads or writes is resolved against the session working
 * directory and must stay inside it unless config.allowOutsideWorkspace is set.
 */
import { isAbsolute, relative, resolve, sep, dirname, basename, join } from 'node:path'
import { PptError, ErrorCode } from './errors.js'

/**
 * Resolve the session working directory for one tool execution.
 * Falls back to the configured workspaceDir, then process.cwd().
 */
export async function resolveWorkspace(ctx, exec, config) {
  let cwd
  try {
    const wd = ctx.get?.('workingDirectory')
    if (wd?.ensure && exec?.agent) cwd = await wd.ensure(exec.agent, exec.signal)
  } catch {
    // Working-directory service unavailable for this execution; fall through.
  }
  return resolve(cwd || config.workspaceDir || process.cwd())
}

/** True when `target` is the root itself or lies under it. */
export function isInside(root, target) {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

/**
 * Resolve a tool-supplied path and enforce the workspace boundary.
 * @param {string} workspace absolute workspace root
 * @param {string} input user/model supplied path (relative or absolute)
 * @param {{ allowOutside?: boolean, field?: string }} [opts]
 */
export function resolveWorkspacePath(workspace, input, opts = {}) {
  const { allowOutside = false, field = 'path' } = opts
  if (typeof input !== 'string' || input.trim() === '') {
    throw new PptError(ErrorCode.INVALID_ARGS, `${field} must be a non-empty path string`)
  }
  const cleaned = input.trim().replace(/^~(?=$|[\\/])/, '')
  const target = isAbsolute(cleaned) ? resolve(cleaned) : resolve(workspace, cleaned)
  if (!allowOutside && !isInside(workspace, target)) {
    throw new PptError(
      ErrorCode.PATH_OUTSIDE_WORKSPACE,
      `${field} "${input}" resolves outside the workspace (${workspace}). Pass a path inside the workspace.`,
    )
  }
  return target
}

/** Suggest a safe .pptx file name from a deck title. */
export function suggestDeckFileName(spec) {
  const raw = String(spec?.meta?.title || 'presentation')
  const stem = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().replace(/\s+/g, '-').slice(0, 40) || 'presentation'
  return `${stem}.pptx`
}

/** Sidecar spec file path: /ws/demo.pptx -> /ws/demo.deck.json */
export function deckSidecarPath(pptxPath) {
  const dir = dirname(pptxPath)
  const base = basename(pptxPath).replace(/\.pptx$/i, '')
  return join(dir, `${base}.deck.json`)
}
