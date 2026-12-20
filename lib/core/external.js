/**
 * In-place editing of external .pptx files through the python-pptx bridge.
 * Keeps masters, layouts and animations untouched; only edits content in place.
 */
import { execFile } from 'node:child_process'
import { mkdir, writeFile, unlink, access } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PptError, ErrorCode, rethrowIfAborted } from './errors.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const BRIDGE = join(HERE, 'pptx_bridge.py')

/** @param {string} file @param {number} mode */
async function exists(file, mode) {
  try { await access(file, mode); return true } catch { return false }
}

function run(cmd, args, { signal, timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { signal, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        if (signal?.aborted || error.name === 'AbortError' || error.code === 'ABORT_ERR') return reject(error)
        const wrapped = Object.assign(new Error(stderr?.trim() || error.message), {
          cause: error,
          killedByTimeout: error.killed === true || error.signal === 'SIGTERM',
        })
        return reject(wrapped)
      }
      resolve({ stdout, stderr })
    })
  })
}

/**
 * Probe whether python-pptx is usable. Returns { available, python, detail }.
 */
export async function probePython(python) {
  try {
    await run(python, ['-c', 'import pptx; print(pptx.__version__)'], { timeout: 20000 })
    return { available: true, python, detail: 'ok' }
  } catch (error) {
    return { available: false, python, detail: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Apply operations to a .pptx in place (source is not modified unless output === input).
 * @param {string} inputPath
 * @param {string} outputPath
 * @param {Array<Record<string, any>>} operations
 * @param {{ python?: string, signal?: AbortSignal, timeoutMs?: number }} [options]
 */
export async function externalEdit(inputPath, outputPath, operations, options = {}) {
  const { python = 'python3', signal, timeoutMs = 180000 } = options
  signal?.throwIfAborted?.()
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new PptError(ErrorCode.INVALID_ARGS, 'operations must be a non-empty array')
  }
  if (!(await exists(inputPath))) {
    throw new PptError(ErrorCode.NOT_FOUND, `presentation not found: ${inputPath}`)
  }
  await mkdir(dirname(outputPath), { recursive: true })
  const reqPath = join(tmpdir(), `dsh-ppt-edit-${randomUUID()}.json`)
  await writeFile(reqPath, JSON.stringify({ input: inputPath, output: outputPath, operations }), 'utf8')
  let stdout
  try {
    const result = await run(python, [BRIDGE, reqPath], { signal, timeout: timeoutMs })
    stdout = result.stdout
  } catch (error) {
    rethrowIfAborted(error, signal)
    if (/** @type {any} */ (error)?.cause?.code === 'ENOENT' || /** @type {any} */ (error)?.code === 'ENOENT') {
      throw new PptError(ErrorCode.DEPENDENCY_MISSING, `Python executable \"${python}\" was not found. Install Python 3 with python-pptx to edit external presentations.`, { cause: error })
    }
    const msg = error instanceof Error ? error.message : String(error)
    if (/No module named ['\"]?pptx/i.test(msg)) {
      throw new PptError(ErrorCode.DEPENDENCY_MISSING, 'python-pptx is not installed. Run: pip install python-pptx', { cause: error })
    }
    throw new PptError(ErrorCode.EXTERNAL_EDIT_FAILED, `python bridge failed: ${msg}`, { cause: error })
  } finally {
    await unlink(reqPath).catch(() => {})
  }
  let parsed
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new PptError(ErrorCode.EXTERNAL_EDIT_FAILED, `python bridge returned invalid JSON: ${String(stdout).slice(0, 300)}`)
  }
  if (!parsed.ok) {
    const code = Object.values(ErrorCode).includes(parsed?.error?.code) ? parsed.error.code : ErrorCode.EXTERNAL_EDIT_FAILED
    throw new PptError(code, parsed?.error?.message || 'external edit failed')
  }
  return parsed
}
