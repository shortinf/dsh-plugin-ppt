/**
 * Slide image preview: .pptx -> PDF (LibreOffice headless) -> per-page PNG (pdftoppm).
 * Requires `soffice` (LibreOffice) and `pdftoppm` (poppler-utils) on PATH,
 * or explicit paths in plugin config.
 */
import { execFile } from 'node:child_process'
import { mkdir, readdir, stat } from 'node:fs/promises'
import { join, basename, extname } from 'node:path'
import { PptError, ErrorCode, rethrowIfAborted } from './errors.js'

const PROFILE_DIR = 'file:///tmp/lo_profile_dsh_ppt'

function run(cmd, args, { signal, timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { signal, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        if (signal?.aborted || error.name === 'AbortError' || error.code === 'ABORT_ERR') return reject(error)
        const wrapped = Object.assign(new Error((stderr || error.message || '').trim()), { cause: error, code: error.code })
        return reject(wrapped)
      }
      resolve({ stdout, stderr })
    })
  })
}

/**
 * @param {string} pptxPath absolute path to the .pptx
 * @param {{ outDir?: string, dpi?: number, first?: number, last?: number, soffice?: string, pdftoppm?: string, signal?: AbortSignal, timeoutMs?: number }} [options]
 * @returns {Promise<{ pdf: string, images: Array<{ page: number, path: string }>, widthPages: number }>}
 */
export async function renderPreview(pptxPath, options = {}) {
  const {
    dpi = 80,
    first, last,
    soffice = 'soffice',
    pdftoppm = 'pdftoppm',
    signal,
    timeoutMs = 180000,
  } = options
  signal?.throwIfAborted?.()
  const outDir = options.outDir || join(join(pptxPath, '..'), '.preview', basename(pptxPath, extname(pptxPath)))
  await mkdir(outDir, { recursive: true })

  // 1) pptx -> pdf
  try {
    await run(soffice, ['--headless', `-env:UserInstallation=${PROFILE_DIR}`, '--convert-to', 'pdf', '--outdir', outDir, pptxPath], { signal, timeout: timeoutMs })
  } catch (error) {
    rethrowIfAborted(error, signal)
    if (/** @type {any} */ (error).code === 'ENOENT') {
      throw new PptError(ErrorCode.DEPENDENCY_MISSING, `LibreOffice executable \"${soffice}\" was not found. Install LibreOffice or set config.sofficePath to enable previews.`, { cause: error })
    }
    throw new PptError(ErrorCode.PREVIEW_FAILED, `LibreOffice conversion failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
  const pdf = join(outDir, `${basename(pptxPath, extname(pptxPath))}.pdf`)
  try { await stat(pdf) } catch {
    throw new PptError(ErrorCode.PREVIEW_FAILED, `LibreOffice did not produce ${pdf}; check that the file is a valid presentation`)
  }

  // 2) pdf -> png pages
  const prefix = join(outDir, 'slide')
  const args = ['-png', '-r', String(Math.max(36, Math.min(200, Math.round(dpi))))]
  if (Number.isInteger(first)) args.push('-f', String(first))
  if (Number.isInteger(last)) args.push('-l', String(last))
  args.push(pdf, prefix)
  try {
    await run(pdftoppm, args, { signal, timeout: timeoutMs })
  } catch (error) {
    rethrowIfAborted(error, signal)
    if (/** @type {any} */ (error).code === 'ENOENT') {
      throw new PptError(ErrorCode.DEPENDENCY_MISSING, `pdftoppm was not found. Install poppler-utils or set config.pdftoppmPath to enable previews.`, { cause: error })
    }
    throw new PptError(ErrorCode.PREVIEW_FAILED, `pdftoppm failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }

  const files = (await readdir(outDir)).filter((f) => /^slide-\d+\.png$/.test(f))
  files.sort((a, b) => Number(a.match(/(\d+)\.png$/)[1]) - Number(b.match(/(\d+)\.png$/)[1]))
  const images = files.map((f) => ({ page: Number(f.match(/(\d+)\.png$/)[1]), path: join(outDir, f) }))
  if (images.length === 0) throw new PptError(ErrorCode.PREVIEW_FAILED, 'no slide images were produced')
  return { pdf, images }
}
