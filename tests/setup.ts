// Base test setup — environment-agnostic helpers loaded first by every
// Vitest project (`setupFiles[0]`). Keep this file free of `node:*` and of
// `document` / `window`: this package is core-only.
//
// SSE corpus helpers shared by this workspace's suites: the wire constants and the
// error-narrowing guard.

import type { SSEError } from '@src/core'
import { isSSEError } from '@src/core'
import { afterEach, vi } from 'vitest'

afterEach(() => {
	vi.restoreAllMocks()
})

// ── SSE line-terminator and whitespace constants (shared) ─────

// Control bytes spelled as codepoints so the raw wire content is unambiguous
// in source (a literal `'\r'` is identical, but the codepoint removes doubt).
export const LF = String.fromCharCode(10)
export const CR = String.fromCharCode(13)
export const tabulation = String.fromCharCode(9)

/**
 * Narrows a caught value to an {@link SSEError}, throwing (not `expect`ing) when
 * it is not one — lets a caller assert on `.code` / `.context` unconditionally
 * afterward instead of nesting `expect` inside an `if` (vitest/no-conditional-expect).
 */
export function expectSSEError(value: unknown): SSEError {
	if (!isSSEError(value)) throw new Error('expected value to be an SSEError')
	return value
}
