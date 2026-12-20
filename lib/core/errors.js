/**
 * Error types for dsh-plugin-ppt.
 * Every expected failure raises a {@link PptError} (a HarnessError subclass) so
 * the tool registry keeps `error.name` and `error.code` on the tool result.
 */
import { HarnessError } from '@deepseek-ai/dsh-llm'

export const ErrorCode = Object.freeze({
  INVALID_SPEC: 'PPT_INVALID_SPEC',
  INVALID_ARGS: 'PPT_INVALID_ARGS',
  NOT_FOUND: 'PPT_FILE_NOT_FOUND',
  UNSUPPORTED: 'PPT_UNSUPPORTED_FORMAT',
  PATH_OUTSIDE_WORKSPACE: 'PPT_PATH_OUTSIDE_WORKSPACE',
  RENDER_FAILED: 'PPT_RENDER_FAILED',
  DEPENDENCY_MISSING: 'PPT_DEPENDENCY_MISSING',
  EXTERNAL_EDIT_FAILED: 'PPT_EXTERNAL_EDIT_FAILED',
  PREVIEW_FAILED: 'PPT_PREVIEW_FAILED',
  ABORTED: 'ABORTED',
})

export class PptError extends HarnessError {
  /**
   * @param {string} code one of {@link ErrorCode}
   * @param {string} message model-facing explanation
   * @param {ErrorOptions} [options]
   */
  constructor(code, message, options) {
    super(message, code, options)
  }
}

/** Rethrow abort errors untouched so the registry records TOOL_ABORTED. */
export function rethrowIfAborted(error, signal) {
  if (signal?.aborted === true) throw error
  if (error && typeof error === 'object' && /** @type {any} */ (error).name === 'AbortError') throw error
}
