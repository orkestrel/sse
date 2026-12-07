import { parseJSON } from '@orkestrel/contract'
import { parseSSE } from './parsers.js'

/**
 * Checks whether `text` matches a non-ambiguous Server-Sent-Events (SSE) stream with at least one
 * explicit blank-line event boundary.
 *
 * @remarks
 * Delegates grammar and event parsing to {@link parseSSE}, then requires an explicit blank-line
 * boundary terminating or separating at least one event (`\n\n`, `\r\n\r\n`, or bare `\r\r`), and
 * either two or more events or one event carrying `id`, `retry`, `[DONE]`, or valid JSON `data`.
 * Single-event plain-text blocks such as `"data: foo\n\n"` or `"event: party\ndata: friday\n\n"`
 * return `false`.
 *
 * @param text - The candidate text to test
 * @returns True if `text` is a framed, non-ambiguous SSE stream; false otherwise
 *
 * @example
 * ```ts
 * import { matchesSSE } from '@orkestrel/sse'
 *
 * matchesSSE('data: {"delta":"hi"}\n\ndata: [DONE]\n\n') // true
 * matchesSSE('data: foo\n\n') // false
 * ```
 */
export function matchesSSE(text: string): boolean {
	const events = parseSSE(text)
	if (events === undefined) return false
	if (!/[^\r\n](?:\r\n|\n|\r(?!\n)){2}/u.test(text)) return false
	if (events.length >= 2) return true
	const [first] = events
	if (first === undefined) return false
	if (first.id !== undefined || first.retry !== undefined) return true
	if (first.data.trim() === '[DONE]') return true
	return parseJSON(first.data) !== undefined
}
