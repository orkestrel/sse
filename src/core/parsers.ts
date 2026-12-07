import type { SSEEvent } from './types.js'
import { BOM } from '@orkestrel/codec'
import { SSEParser } from './SSEParser.js'

/**
 * Parses a complete Server-Sent-Events (SSE) stream string into dispatched events, returning
 * `undefined` when any line falls outside the closed WHATWG SSE field grammar or no event carries
 * data.
 *
 * @remarks
 * Strips an optional leading UTF-8 byte-order mark (`BOM`), splits lines across LF, CRLF, and bare
 * CR terminators without trimming the whole input first, and rejects bare prose lines, unknown
 * field names, empty `event:` fields, NUL bytes inside `id:` values, and non-integer `retry:`
 * fields. Valid streams are fed into {@link SSEParser} (`parse` followed by `flush`).
 *
 * @param text - The raw SSE stream text to parse
 * @returns The dispatched {@link SSEEvent} records, or `undefined` when `text` is not strict SSE
 *
 * @example
 * ```ts
 * import { parseSSE } from '@orkestrel/sse'
 *
 * parseSSE('data: hello\n\n') // [{ data: 'hello' }]
 * parseSSE('unknown: field\n\n') // undefined
 * ```
 */
export function parseSSE(text: string): readonly SSEEvent[] | undefined {
	const normalized = text.startsWith(BOM) ? text.slice(BOM.length) : text
	const lines = normalized.split(/\r\n|\r|\n/u)
	const linePattern = /^(?::.*|data:.*|event: ?.+|id: ?[^\0]*|retry: ?\d+)$/su
	for (const line of lines) {
		if (line !== '' && !linePattern.test(line)) return undefined
	}
	const parser = new SSEParser()
	const events = [...parser.parse(normalized), ...parser.flush()]
	return events.length > 0 ? events : undefined
}
