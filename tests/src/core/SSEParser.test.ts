import { BOM } from '@orkestrel/codec'
import { NUL, SSEParser, createSSEParser, isSSEError } from '@src/core'
import { seededRandom } from '@orkestrel/contract'
import {
	buildChunkSequences,
	captureError,
	feedChunks,
	partitionChunks,
	requireValue,
	sliceChunks,
} from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { CR, LF, tabulation, expectSSEError } from '../../setup.js'

// The Server-Sent-Events stream parser — the load-bearing behavior is blank-line
// dispatch over a buffered, cross-chunk-reassembled wire: within an event each line
// is a `field: value`, MULTIPLE `data:` lines concatenate with `\n`, a comment line
// (starting `:`) is ignored, and a BLANK line dispatches the accumulated event
// (emitting only when data was buffered). `\r\n` / `\r` / `\n` all terminate lines; a
// leading BOM is stripped from the first chunk; an in-progress event split across
// chunks buffers until its blank line. Total (never throws on malformed input) and
// event-free. Driven entirely with plain strings — no network, no fakes
// (.claude/rules/tests.md, Test contract).

describe('SSEParser — a single event', () => {
	it('dispatches a single data line on its blank line', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: hello\n\n')).toEqual([{ data: 'hello' }])
	})

	it('strips exactly one space after the colon (data: with-space)', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: with-space\n\n')).toEqual([{ data: 'with-space' }])
	})

	it('strips only ONE leading space — a second space survives in the value', () => {
		const parser = new SSEParser()

		// `data:  x` (two spaces) → one stripped, the value is ` x`.
		expect(parser.parse('data:  x\n\n')).toEqual([{ data: ' x' }])
	})

	it('requires no space after the colon (data:no-space)', () => {
		const parser = new SSEParser()

		expect(parser.parse('data:no-space\n\n')).toEqual([{ data: 'no-space' }])
	})
})

describe('SSEParser — multi-line data concatenation (the crux)', () => {
	it('joins two data lines with a single \\n (data: a / data: b → "a\\nb")', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: a\ndata: b\n\n')).toEqual([{ data: 'a\nb' }])
	})

	it('joins three data lines with \\n and adds no trailing newline', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: a\ndata: b\ndata: c\n\n')).toEqual([{ data: 'a\nb\nc' }])
	})

	it('treats an empty data line as an empty segment in the join', () => {
		const parser = new SSEParser()

		// `data:` (empty) then `data: x` → segments ['', 'x'] → '\nx'.
		expect(parser.parse('data:\ndata: x\n\n')).toEqual([{ data: '\nx' }])
	})

	it('preserves interior whitespace in a data value (only the first space is stripped)', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: a  b\n\n')).toEqual([{ data: 'a  b' }])
	})
})

describe('SSEParser — all fields', () => {
	it('surfaces event / data / id / retry together', () => {
		const parser = new SSEParser()

		expect(parser.parse('event: foo\ndata: x\nid: 42\nretry: 3000\n\n')).toEqual([
			{ data: 'x', event: 'foo', id: '42', retry: 3000 },
		])
	})

	it('omits absent optional fields (data-only event has no event/id/retry keys)', () => {
		const parser = new SSEParser()

		const [event] = parser.parse('data: x\n\n')

		expect(event).toEqual({ data: 'x' })
		expect(Object.keys(event ?? {})).toEqual(['data'])
	})

	it('applies last-wins for repeated event and id fields', () => {
		const parser = new SSEParser()

		expect(parser.parse('event: a\nevent: b\nid: 1\nid: 2\ndata: x\n\n')).toEqual([
			{ data: 'x', event: 'b', id: '2' },
		])
	})

	it('keeps an empty event-type value (event: with nothing after the space)', () => {
		const parser = new SSEParser()

		// `event:` sets the type to the empty string — present, distinct from absent.
		expect(parser.parse('event:\ndata: x\n\n')).toEqual([{ data: 'x', event: '' }])
	})
})

describe('SSEParser — colon parsing and comments', () => {
	it('treats a line with no colon as a field with an empty value', () => {
		const parser = new SSEParser()

		// A bare `data` line (no colon) is the `data` field with value '' → one segment.
		expect(parser.parse('data\n\n')).toEqual([{ data: '' }])
	})

	it('concatenates a no-colon data line as an empty segment with a valued one', () => {
		const parser = new SSEParser()

		// `data` (→ '') then `data: x` (→ 'x') → join → '\nx'.
		expect(parser.parse('data\ndata: x\n\n')).toEqual([{ data: '\nx' }])
	})

	it('ignores a comment line (one starting with a colon)', () => {
		const parser = new SSEParser()

		expect(parser.parse(': this is a comment\ndata: x\n\n')).toEqual([{ data: 'x' }])
	})

	it('ignores an unknown field entirely', () => {
		const parser = new SSEParser()

		expect(parser.parse('unknown: whatever\ndata: x\n\n')).toEqual([{ data: 'x' }])
	})
})

describe('SSEParser — blank-line dispatch and multiple events', () => {
	it('dispatches two events from two blank-line-separated blocks in one chunk', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: 1\n\ndata: 2\n\n')).toEqual([{ data: '1' }, { data: '2' }])
	})

	it('clears the accumulator between events (event type does not bleed across)', () => {
		const parser = new SSEParser()

		// The first event carries `event: a`; the second, with no event field, must not
		// inherit it.
		expect(parser.parse('event: a\ndata: 1\n\ndata: 2\n\n')).toEqual([
			{ data: '1', event: 'a' },
			{ data: '2' },
		])
	})

	it('dispatches several events across a run of blank lines', () => {
		const parser = new SSEParser()

		// Extra blank lines between events are empty-data dispatches → no spurious event.
		expect(parser.parse('data: 1\n\n\ndata: 2\n\n\n\ndata: 3\n\n')).toEqual([
			{ data: '1' },
			{ data: '2' },
			{ data: '3' },
		])
	})
})

describe('SSEParser — empty-data dispatch (no spurious events)', () => {
	it('emits nothing on a blank line with no accumulated data', () => {
		const parser = new SSEParser()

		expect(parser.parse('\n')).toEqual([])
	})

	it('emits nothing for a comment-only block', () => {
		const parser = new SSEParser()

		expect(parser.parse(': just a comment\n\n')).toEqual([])
	})

	it('emits nothing for a field-only block carrying no data', () => {
		const parser = new SSEParser()

		// `event` / `id` / `retry` with no `data` → the dispatch emits nothing.
		expect(parser.parse('event: ping\nid: 7\nretry: 100\n\n')).toEqual([])
	})

	it('emits an explicit empty-data event (data: present but empty → data "")', () => {
		const parser = new SSEParser()

		// An explicit `data:` line buffers an empty segment, so the data buffer IS
		// non-empty → the event dispatches with `data: ''`.
		expect(parser.parse('data:\n\n')).toEqual([{ data: '' }])
	})
})

describe('SSEParser — cross-chunk reassembly', () => {
	it('buffers an event split mid-line and emits it once the blank line arrives', () => {
		const parser = new SSEParser()

		// The first chunk is a partial data line — nothing complete yet.
		expect(parser.parse('data: hel')).toEqual([])
		// The rest of the line + the blank line arrive — the event dispatches.
		expect(parser.parse('lo\n\n')).toEqual([{ data: 'hello' }])
	})

	it('reassembles a field split across the colon boundary', () => {
		const parser = new SSEParser()

		expect(parser.parse('eve')).toEqual([])
		expect(parser.parse('nt: foo\ndata: x\n\n')).toEqual([{ data: 'x', event: 'foo' }])
	})

	it('dispatches when the terminating blank line arrives in a later chunk', () => {
		const parser = new SSEParser()

		// A complete data line, but no blank line yet — the event stays buffered.
		expect(parser.parse('data: queued\n')).toEqual([])
		// The blank line arrives separately — now it dispatches.
		expect(parser.parse('\n')).toEqual([{ data: 'queued' }])
	})

	it('reassembles multi-line data fed one character at a time', () => {
		const parser = new SSEParser()

		const stream = 'data: a\ndata: b\n\n'
		const events = []
		for (const character of stream) events.push(...parser.parse(character))

		expect(events).toEqual([{ data: 'a\nb' }])
	})

	it('reassembles a two-event stream across every possible two-chunk split point', () => {
		const stream = 'event: x\ndata: 1\n\ndata: 2\nid: 9\n\n'
		const expected = [
			{ data: '1', event: 'x' },
			{ data: '2', id: '9' },
		]

		for (const cut of Array.from({ length: stream.length + 1 }).keys()) {
			const parser = new SSEParser()
			const events = [...parser.parse(stream.slice(0, cut)), ...parser.parse(stream.slice(cut))]
			expect(events).toEqual(expected)
		}
	})
})

describe('SSEParser — line endings (CRLF / CR / LF)', () => {
	it('dispatches a CRLF-terminated event', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: x' + CR + LF + CR + LF)).toEqual([{ data: 'x' }])
	})

	it('dispatches a bare-CR-terminated event (old-Mac line endings)', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: x' + CR + CR)).toEqual([{ data: 'x' }])
	})

	it('joins multi-line data across CRLF terminators', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: a' + CR + LF + 'data: b' + CR + LF + CR + LF)).toEqual([
			{ data: 'a\nb' },
		])
	})

	it('reassembles a CRLF split BETWEEN the \\r and the \\n across two chunks', () => {
		const parser = new SSEParser()

		// The first chunk ends on a lone `\r` — held back, not flushed as a line, since
		// it may be the `\r` of a CRLF whose `\n` is in the next chunk.
		expect(parser.parse('data: x' + CR)).toEqual([])
		// The `\n` (then the blank line) arrives — exactly one line, then dispatch.
		expect(parser.parse(LF + CR + LF)).toEqual([{ data: 'x' }])
	})

	it('parses a stream mixing LF, CRLF, and bare CR terminators', () => {
		const parser = new SSEParser()

		// `event: a` (LF) `data: 1` (CRLF) blank (CR) → one event.
		expect(parser.parse('event: a' + LF + 'data: 1' + CR + LF + CR)).toEqual([
			{ data: '1', event: 'a' },
		])
	})
})

describe('SSEParser — BOM stripping', () => {
	it('strips a leading BOM on the first chunk', () => {
		const parser = new SSEParser()

		expect(parser.parse(BOM + 'data: x\n\n')).toEqual([{ data: 'x' }])
	})

	it('strips a BOM that precedes the first field name only', () => {
		const parser = new SSEParser()

		// Without stripping, the BOM joins the field name, which then reads as an
		// unknown field and loses the event type; with stripping, `event: a` is
		// recognized.
		expect(parser.parse(BOM + 'event: a\ndata: x\n\n')).toEqual([{ data: 'x', event: 'a' }])
	})

	it('leaves a BOM in a later chunk unstripped (first-chunk only)', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: x\n\n')).toEqual([{ data: 'x' }])
		// A BOM at the head of a SECOND chunk is ordinary content — the no-colon
		// line's field name carries the BOM, so it is an unknown field rather than a
		// stripped marker, this event has no recognized data, and it does not emit.
		expect(parser.parse(BOM + 'data\n\n')).toEqual([])
	})

	it('treats a BOM-only first chunk as stripped, leaving an empty buffer', () => {
		const parser = new SSEParser()

		expect(parser.parse(BOM)).toEqual([])
		// The marker is consumed; a following complete event parses normally.
		expect(parser.parse('data: x\n\n')).toEqual([{ data: 'x' }])
	})
})

describe('SSEParser — retry parsing', () => {
	it('parses an integer retry to a number', () => {
		const parser = new SSEParser()

		expect(parser.parse('retry: 5000\ndata: x\n\n')).toEqual([{ data: 'x', retry: 5000 }])
	})

	it('ignores a non-integer retry without throwing (no retry on the event)', () => {
		const parser = new SSEParser()

		expect(parser.parse('retry: abc\ndata: x\n\n')).toEqual([{ data: 'x' }])
	})

	it('ignores a decimal retry (integer-only per spec)', () => {
		const parser = new SSEParser()

		expect(parser.parse('retry: 12.5\ndata: x\n\n')).toEqual([{ data: 'x' }])
	})

	it('keeps the last integer retry when repeated', () => {
		const parser = new SSEParser()

		expect(parser.parse('retry: 100\nretry: 200\ndata: x\n\n')).toEqual([{ data: 'x', retry: 200 }])
	})
})

describe('SSEParser — id edge cases', () => {
	it('surfaces a normal id on the event', () => {
		const parser = new SSEParser()

		expect(parser.parse('id: abc\ndata: x\n\n')).toEqual([{ data: 'x', id: 'abc' }])
	})

	it('ignores an id containing a NUL (voided per spec), no throw', () => {
		const parser = new SSEParser()

		// An `id` with a NUL byte is not surfaced — the event carries no id.
		expect(parser.parse('id: a' + NUL + 'b\ndata: x\n\n')).toEqual([{ data: 'x' }])
	})
})

describe('SSEParser — buffered final event (no trailing blank line)', () => {
	it('withholds a complete-but-undispatched event before its blank line arrives', () => {
		const parser = new SSEParser()

		// A full `data:` line with no terminating blank line stays buffered.
		expect(parser.parse('data: pending\n')).toEqual([])
		// Still no blank line across more calls — nothing emits.
		expect(parser.parse('')).toEqual([])
	})

	it('emits a buffered event only once its blank line finally arrives', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: a\ndata: b\n')).toEqual([])
		expect(parser.parse('\n')).toEqual([{ data: 'a\nb' }])
	})

	it('returns nothing for an empty chunk', () => {
		const parser = new SSEParser()

		expect(parser.parse('')).toEqual([])
	})
})

describe('SSEParser — clear', () => {
	it('drops a buffered partial event so a later parse starts fresh', () => {
		const parser = new SSEParser()

		// Accumulate a data line (no blank line yet), then clear before it dispatches.
		expect(parser.parse('data: gone\n')).toEqual([])
		parser.clear()

		// The old data is discarded — a fresh event dispatches without it.
		expect(parser.parse('data: fresh\n\n')).toEqual([{ data: 'fresh' }])
	})

	it('clears a buffered partial LINE as well as the accumulator', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: par')).toEqual([])
		parser.clear()

		// The partial `data: par` line is gone; the tail is now its own fresh stream.
		expect(parser.parse('data: x\n\n')).toEqual([{ data: 'x' }])
	})

	it('re-arms BOM stripping after clear (next parse is a fresh first chunk)', () => {
		const parser = new SSEParser()

		expect(parser.parse(BOM + 'data: a\n\n')).toEqual([{ data: 'a' }])
		parser.clear()
		// After clear() the next chunk is again a "first chunk" — its leading BOM strips.
		expect(parser.parse(BOM + 'data: b\n\n')).toEqual([{ data: 'b' }])
	})

	it('is a safe no-op on an empty buffer', () => {
		const parser = new SSEParser()

		parser.clear()
		parser.clear()

		expect(parser.parse('data: x\n\n')).toEqual([{ data: 'x' }])
	})
})

describe('SSEParser — realistic streamed completion at arbitrary chunk boundaries', () => {
	// A realistic SSE completion stream: a run of content deltas (each its own event),
	// then a terminal done event. Reassembly must be independent of WHERE the bytes
	// were chunked — so the exact same stream is fed split several ways and the same
	// events must come back.
	const stream =
		'event: delta\ndata: The\n\n' +
		'event: delta\ndata: quick\n\n' +
		'event: delta\ndata: fox\n\n' +
		'event: done\ndata: [DONE]\nid: 9\n\n'

	const expected = [
		{ data: 'The', event: 'delta' },
		{ data: 'quick', event: 'delta' },
		{ data: 'fox', event: 'delta' },
		{ data: '[DONE]', event: 'done', id: '9' },
	]

	it('reassembles when fed as one whole chunk', () => {
		expect(feedChunks(new SSEParser(), sliceChunks(stream, stream.length))).toEqual(expected)
	})

	it('reassembles when split mid-field / mid-data (3-char slices)', () => {
		expect(feedChunks(new SSEParser(), sliceChunks(stream, 3))).toEqual(expected)
	})

	it('reassembles when split one character at a time', () => {
		expect(feedChunks(new SSEParser(), sliceChunks(stream, 1))).toEqual(expected)
	})

	it('streams the data deltas in order regardless of chunking', () => {
		expect(feedChunks(new SSEParser(), sliceChunks(stream, 2)).map((event) => event.data)).toEqual([
			'The',
			'quick',
			'fox',
			'[DONE]',
		])
	})
})

describe('SSEParser — output array integrity', () => {
	it('returns a fresh array each call — no shared accumulator across parses', () => {
		const parser = new SSEParser()

		const first = parser.parse('data: 1\n\n')
		const second = parser.parse('data: 2\n\n')

		expect(first).not.toBe(second)
		expect(first).toEqual([{ data: '1' }])
		expect(second).toEqual([{ data: '2' }])
	})

	it('returns distinct empty arrays for empty chunks', () => {
		const parser = new SSEParser()

		const first = parser.parse('')
		const second = parser.parse('')

		expect(first).toEqual([])
		expect(second).toEqual([])
		expect(first).not.toBe(second)
	})
})

describe('SSEParser — (A) spec conformance', () => {
	// A1
	it('sets id to the empty string for a bare id field with no colon', () => {
		const parser = new SSEParser()

		expect(parser.parse('data:second event\nid\n\n')).toEqual([{ data: 'second event', id: '' }])
	})

	// A2
	it('persists sticky last-event-id getter across dispatches, updates, and clear', () => {
		const parser = new SSEParser()

		expect(parser.parse('id: 1\ndata: a\n\ndata: b\n\n')).toEqual([
			{ data: 'a', id: '1' },
			{ data: 'b' },
		])
		expect(parser.id).toBe('1')

		// Persists across many further dispatches with no id field.
		expect(parser.parse('data: c\n\n')).toEqual([{ data: 'c' }])
		expect(parser.id).toBe('1')

		// A later id: overwrites.
		expect(parser.parse('id: 2\ndata: d\n\n')).toEqual([{ data: 'd', id: '2' }])
		expect(parser.id).toBe('2')

		parser.clear()
		expect(parser.id).toBeUndefined()
	})

	// A2b
	it('preserves the persisted last-event-id when a NUL-voided id arrives', () => {
		const parser = new SSEParser()

		expect(parser.parse('id: 1\ndata: a\n\n')).toEqual([{ data: 'a', id: '1' }])
		expect(parser.parse('id: x' + NUL + 'y\ndata: b\n\n')).toEqual([{ data: 'b' }])
		expect(parser.id).toBe('1')
	})

	// A2c
	it('persists sticky retry getter, ignores invalid retry, and drops it on clear', () => {
		const parser = new SSEParser()

		expect(parser.parse('retry: 100\ndata: a\n\ndata: b\n\n')).toEqual([
			{ data: 'a', retry: 100 },
			{ data: 'b' },
		])
		expect(parser.retry).toBe(100)

		expect(parser.parse('retry: x\ndata: c\n\n')).toEqual([{ data: 'c' }])
		expect(parser.retry).toBe(100)

		parser.clear()
		expect(parser.retry).toBeUndefined()
	})

	// A3
	it('dispatches only complete blank-line-terminated blocks across empty-data variants', () => {
		const parser = new SSEParser()

		// 'data\n\ndata\ndata\n\ndata:' — the trailing 'data:' has no terminator yet.
		expect(parser.parse('data\n\ndata\ndata\n\ndata:')).toEqual([{ data: '' }, { data: '\n' }])
		expect(parser.flush()).toEqual([{ data: '' }])
	})

	// A4
	it('ignores uppercase field names because field matching is case-sensitive', () => {
		expect(new SSEParser().parse('DATA: x\ndata: real\n\n')).toEqual([{ data: 'real' }])
		expect(new SSEParser().parse('EVENT: x\ndata: y\n\n')).toEqual([{ data: 'y' }])
		expect(new SSEParser().parse('ID: x\ndata: y\n\n')).toEqual([{ data: 'y' }])
		expect(new SSEParser().parse('RETRY: 5\ndata: y\n\n')).toEqual([{ data: 'y' }])
	})

	// A5
	it('ignores prefix and superstring field names instead of matching loosely', () => {
		const parser = new SSEParser()

		expect(parser.parse('dat: x\ndata2: x\ndatas: x\nretryx: 1\ndata: y\n\n')).toEqual([
			{ data: 'y' },
		])
	})

	// A6
	it('splits field from value on the first colon only', () => {
		expect(new SSEParser().parse('data: a:b:c\n\n')).toEqual([{ data: 'a:b:c' }])
	})

	// A7
	it('preserves a tab after the colon because only one leading space is stripped', () => {
		expect(new SSEParser().parse('data:' + tabulation + 'x\n\n')).toEqual([
			{ data: tabulation + 'x' },
		])
	})

	// A8
	it('treats a line of only a colon as a comment', () => {
		expect(new SSEParser().parse(':\n\n')).toEqual([])
	})

	// A9
	it('treats a line with a space before the colon as an unknown field', () => {
		expect(new SSEParser().parse('data : x\ndata: y\n\n')).toEqual([{ data: 'y' }])
	})

	// A10
	it('keeps retry 0 as the numeric value 0', () => {
		expect(new SSEParser().parse('retry: 0\ndata: x\n\n')).toEqual([{ data: 'x', retry: 0 }])
	})

	// A11
	it('ignores bogus retry forms while parsing leading zeros as integers', () => {
		for (const bogus of ['+5', '-5', '5.0', '5e3', '0x10', '1_000']) {
			const parser = new SSEParser()
			expect(parser.parse(`retry: ${bogus}\ndata: x\n\n`)).toEqual([{ data: 'x' }])
		}

		expect(new SSEParser().parse('retry: 007\ndata: x\n\n')).toEqual([{ data: 'x', retry: 7 }])
	})

	// A12
	it('ignores an empty retry value without throwing', () => {
		expect(() => new SSEParser().parse('retry:\ndata: x\n\n')).not.toThrow()
		expect(new SSEParser().parse('retry:\ndata: x\n\n')).toEqual([{ data: 'x' }])
	})

	// A13
	it('continues concatenating data across a mid-event keep-alive comment', () => {
		expect(new SSEParser().parse('data: a\n: keep-alive\ndata: b\n\n')).toEqual([{ data: 'a\nb' }])
	})
})

describe('SSEParser — (B) cross-chunk / incremental', () => {
	// B1
	it('terminates the line on a bare CR followed by a non-LF next chunk', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: x\r')).toEqual([])
		expect(parser.parse('y\n\n')).toEqual([{ data: 'x' }])
	})

	// B2
	it('reassembles a CRLF split across three chunks with an empty middle chunk', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: x\r')).toEqual([])
		expect(parser.parse('')).toEqual([])
		expect(parser.parse('\n\n')).toEqual([{ data: 'x' }])
	})

	// B3
	it('preserves state across empty chunks interleaved at every position of a corpus', () => {
		const corpus = 'event: a\ndata: 1\n\ndata: 2\nid: 9\n\n'
		const expected = new SSEParser().parse(corpus)

		const interleaved: string[] = []
		for (const character of corpus) {
			interleaved.push('')
			interleaved.push(character)
		}
		interleaved.push('')

		expect(feedChunks(new SSEParser(), interleaved)).toEqual(expected)
	})

	// B4
	it('keeps BOM stripping armed across a leading empty chunk until the next non-empty chunk', () => {
		const parser = new SSEParser()

		expect(parser.parse('')).toEqual([])
		expect(parser.parse(BOM + 'data: x\n\n')).toEqual([{ data: 'x' }])
	})

	// B5
	it('matches the whole-string parse when fed alternating 1-char and larger chunks', () => {
		const corpus =
			'event: delta\ndata: The\n\n' +
			'event: delta\ndata: quick\n\n' +
			'event: delta\ndata: fox\n\n' +
			'event: done\ndata: [DONE]\nid: 9\n\n'
		const expected = new SSEParser().parse(corpus)

		const chunks = sliceChunks(corpus, 8).flatMap((chunk) =>
			chunk.length > 7 ? [chunk.slice(0, 7), chunk.slice(7)] : [chunk],
		)

		expect(feedChunks(new SSEParser(), chunks)).toEqual(expected)
	})
})

describe('SSEParser — (C) unicode & encoding', () => {
	// C1
	it('rejoins a surrogate pair split across chunks into one character', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: \uD83D')).toEqual([])
		expect(parser.parse('\uDE00\n\n')).toEqual([{ data: '😀' }])
	})

	// C2
	it('rejoins a combining sequence split across chunks', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: e')).toEqual([])
		expect(parser.parse('́\n\n')).toEqual([{ data: 'é' }])
	})

	// C3
	it('preserves a CJK payload fed one character at a time', () => {
		const parser = new SSEParser()
		const stream = 'data: 日本語\n\n'
		const events = []
		for (const character of stream) events.push(...parser.parse(character))

		expect(events).toEqual([{ data: '日本語' }])
	})

	// C4
	it('buffers a lone high surrogate at stream end and emits it verbatim on flush', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: x\uD800')).toEqual([])
		expect(parser.flush()).toEqual([{ data: 'x\uD800' }])
	})

	// C5
	it('permits NUL inside data and event values while voiding id alone', () => {
		expect(new SSEParser().parse('data: a' + NUL + 'b\n\n')).toEqual([{ data: 'a' + NUL + 'b' }])
		expect(new SSEParser().parse('event: p' + NUL + '\ndata: x\n\n')).toEqual([
			{ data: 'x', event: 'p' + NUL },
		])
	})

	// C6
	it('voids an id containing a NUL at start, end, or whole value', () => {
		for (const value of [NUL, 'x' + NUL, NUL + 'x']) {
			const parser = new SSEParser()
			expect(parser.parse(`id: ${value}\ndata: y\n\n`)).toEqual([{ data: 'y' }])
		}
	})
})

describe('SSEParser — (D) adversarial & malformed', () => {
	// D1
	it('ignores __proto__ field names and keeps prototype safe when id is __proto__', () => {
		const first = new SSEParser().parse('__proto__: x\ndata: y\n\n')
		expect(first).toEqual([{ data: 'y' }])
		expect(Object.getPrototypeOf(requireValue(first[0]))).toBe(Object.prototype)
		expect(Object.hasOwn(requireValue(first[0]), '__proto__')).toBe(false)

		const second = new SSEParser().parse('id: __proto__\ndata: z\n\n')
		expect(second).toEqual([{ data: 'z', id: '__proto__' }])
		const event = requireValue(second[0])
		expect(Object.getPrototypeOf(event)).toBe(Object.prototype)
	})

	// D2
	it('strips only the first leading BOM so a second BOM corrupts the field name', () => {
		expect(new SSEParser().parse(BOM + BOM + 'data: x\n\n')).toEqual([])
	})

	// D3
	it('keeps a BOM in a second chunk as literal content instead of stripping it', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: a\n\n')).toEqual([{ data: 'a' }])
		expect(parser.parse(BOM + 'data: b\n\n')).toEqual([])
	})

	// D4
	it('dispatches nothing for runs of blank lines and comment-only lines', () => {
		expect(new SSEParser().parse('\n\n\n:\n:\n\n')).toEqual([])
	})

	// D5
	it('ignores a line of only spaces as an unknown field', () => {
		expect(new SSEParser().parse('   \n\n')).toEqual([])
	})

	// D6
	it('ignores an ANSI control line while emitting an adjacent data line', () => {
		expect(new SSEParser().parse('\x1b[31mred\x1b[0m\ndata: x\n\n')).toEqual([{ data: 'x' }])
	})

	// D7
	it('strips stray carriage returns from surfaced CRLF-terminated fields', () => {
		const parser = new SSEParser()

		const events = parser.parse(
			'event: x' +
				CR +
				LF +
				'data: d' +
				CR +
				LF +
				'id: 1' +
				CR +
				LF +
				'retry: 5' +
				CR +
				LF +
				CR +
				LF,
		)

		expect(events).toEqual([{ data: 'd', event: 'x', id: '1', retry: 5 }])
		const [event] = events
		expect(event?.event?.includes('\r')).toBe(false)
		expect(event?.id?.includes('\r')).toBe(false)
	})
})

describe('SSEParser — (E) limits & volume (CI-fast, deterministic)', () => {
	// E1
	it('dispatches 10,000 events in one chunk as 10,000 separate events', () => {
		const events = new SSEParser().parse('data: x\n\n'.repeat(10000))
		expect(events).toHaveLength(10000)
	})

	// E2
	it('parses a 1 MB single data line whole', () => {
		const payload = 'x'.repeat(1_000_000)
		const [event] = new SSEParser().parse(`data: ${payload}\n\n`)
		expect(event?.data.length).toBe(1_000_000)
	})

	// E3
	it('joins 10,000 data lines into one event', () => {
		const lines = Array.from({ length: 10000 }, () => 'data: x').join('\n')
		const [event] = new SSEParser().parse(`${lines}\n\n`)

		expect(event).toBeDefined()
		// 10,000 one-character segments joined by '\n': 10,000 + 9,999 separators.
		expect(event?.data.length).toBe(19999)
		expect(event?.data).toBe(Array.from({ length: 10000 }, () => 'x').join('\n'))
	})

	// E4
	it('ignores a 100k-character unknown field name without hanging', () => {
		const hugeField = 'x'.repeat(100000)
		const events = new SSEParser().parse(`${hugeField}: val\ndata: y\n\n`)
		expect(events).toEqual([{ data: 'y' }])
	})

	// E5
	it('parses an oversized retry value to the Number() result', () => {
		const raw = '99999999999999999999'
		const [event] = new SSEParser().parse(`retry: ${raw}\ndata: x\n\n`)
		expect(event?.retry).toBe(Number(raw))
	})

	describe('limit / overflow battery (E6)', () => {
		// (a)
		it('buffers a multi-MB partial line without throwing when unbounded', () => {
			const parser = new SSEParser()
			expect(() => parser.parse('data: ' + 'x'.repeat(3_000_000))).not.toThrow()
		})

		// (b)
		it('throws SSEError(OVERFLOW) once the buffered total would exceed limit', () => {
			const parser = createSSEParser({ limit: 10 })

			const thrown = captureError(() => parser.parse('x'.repeat(20)))

			expect(expectSSEError(thrown).code).toBe('OVERFLOW')
		})

		// (c)
		it('accepts input exactly at limit and throws one character over', () => {
			const atLimit = new SSEParser({ limit: 5 })
			expect(() => atLimit.parse('12345')).not.toThrow()

			const overLimit = new SSEParser({ limit: 5 })
			expect(() => overLimit.parse('123456')).toThrow(/exceed the configured limit/)
		})

		// (d)
		it('leaves prior state intact on overflow and becomes reusable after clear', () => {
			const parser = createSSEParser({ limit: 20 })

			expect(parser.parse('data: ab\n')).toEqual([])

			const thrown = captureError(() => parser.parse('x'.repeat(20)))
			const sseError = expectSSEError(thrown)
			expect(sseError.code).toBe('OVERFLOW')
			expect(sseError.context?.limit).toBe(20)

			// The offending chunk was not appended — the prior 'ab' data is intact.
			expect(parser.parse('\n\n')).toEqual([{ data: 'ab' }])

			parser.clear()
			expect(parser.parse('data: fresh\n\n')).toEqual([{ data: 'fresh' }])
		})

		// (e)
		it('counts accumulated event fields toward the limit so repeated data lines overflow', () => {
			const parser = createSSEParser({ limit: 50 })

			const failure = Array.from({ length: 100 })
				.keys()
				.map((iterations) => ({
					iterations,
					thrown: captureError(() => parser.parse('data: x\n')),
				}))
				.find(({ thrown }) => thrown !== undefined)
			const thrown = failure?.thrown
			const iterations = failure?.iterations ?? 100

			expect(isSSEError(thrown)).toBe(true)
			expect(iterations).toBeGreaterThan(0)
			expect(iterations).toBeLessThan(100)
		})
	})

	describe('flush() battery (E7)', () => {
		it('flushes an unterminated trailing line', () => {
			const parser = new SSEParser()
			expect(parser.parse('data: x')).toEqual([])
			expect(parser.flush()).toEqual([{ data: 'x' }])
		})

		it('returns an empty array when flushing empty state', () => {
			expect(new SSEParser().flush()).toEqual([])
		})

		it('returns an empty array when flushing after a completed event', () => {
			const parser = new SSEParser()
			expect(parser.parse('data: x\n\n')).toEqual([{ data: 'x' }])
			expect(parser.flush()).toEqual([])
		})

		it('returns an empty array when flushing a buffered partial comment', () => {
			const parser = new SSEParser()
			expect(parser.parse(': partial comment')).toEqual([])
			expect(parser.flush()).toEqual([])
		})

		it('keeps the sticky id and retry after flushing', () => {
			const parser = new SSEParser()
			expect(parser.parse('id: 1\nretry: 100\ndata: x')).toEqual([])
			expect(parser.flush()).toEqual([{ data: 'x', id: '1', retry: 100 }])
			expect(parser.id).toBe('1')
			expect(parser.retry).toBe(100)
		})

		it('continues parsing normally after flushing', () => {
			const parser = new SSEParser()
			expect(parser.parse('data: x')).toEqual([])
			expect(parser.flush()).toEqual([{ data: 'x' }])
			expect(parser.parse('data: y\n\n')).toEqual([{ data: 'y' }])
		})

		it('returns an empty array on a second consecutive flush', () => {
			const parser = new SSEParser()
			expect(parser.parse('data: x')).toEqual([])
			expect(parser.flush()).toEqual([{ data: 'x' }])
			expect(parser.flush()).toEqual([])
		})

		it('clears a field-only trailing block on flush so nothing leaks into the next event', () => {
			const parser = new SSEParser()
			expect(parser.parse('event: ping\n')).toEqual([])
			expect(parser.flush()).toEqual([])
			// The flushed (empty-data) block's event type must not ride on the next event.
			expect(parser.parse('data: hi\n\n')).toEqual([{ data: 'hi' }])
		})
	})
})

describe('SSEParser — (F) API contract', () => {
	// F3
	it('drops the carriage hold on clear so a following newline is a fresh blank line', () => {
		const parser = new SSEParser()

		expect(parser.parse('data: x\r')).toEqual([])
		parser.clear()

		// After clear(), the leading '\n' is NOT swallowed as the second half of the
		// pre-clear CRLF — it is read as a fresh (no-op) blank line, then normal
		// parsing resumes.
		expect(parser.parse('\ndata: y\n\n')).toEqual([{ data: 'y' }])
	})

	// F4
	it('never aliases returned arrays across calls so mutating a copy cannot leak', () => {
		const parser = new SSEParser()

		const first = parser.parse('data: 1\n\n')
		const second = parser.parse('data: 2\n\n')

		expect(first).not.toBe(second)
		expect(first[0]).not.toBe(second[0])

		// The return type is `readonly SSEEvent[]` — mutating a shallow copy of it
		// (the only mutation a consumer can perform) must not affect later parses.
		const mutable = [...first]
		mutable.push({ data: 'injected' })

		const third = parser.parse('data: 3\n\n')
		expect(third).toEqual([{ data: '3' }])
	})
})

describe('SSEParser — (G) property / invariant suites', () => {
	// A corpus exercising multi-line data, comments, every field, a CRLF/CR/LF mix,
	// and unicode — the fixed target for partition-invariance testing.
	const CORPUS =
		'event: greeting' +
		LF +
		'data: hello' +
		LF +
		'data: world' +
		LF +
		': a comment line' +
		LF +
		'id: 1' +
		CR +
		LF +
		'retry: 250' +
		CR +
		LF +
		CR +
		LF +
		'data: 日本語' +
		LF +
		'data: 😀 end' +
		LF +
		CR +
		'event: done' +
		LF +
		'id: 2' +
		LF +
		'data: bye' +
		LF +
		LF

	const EXPECTED = new SSEParser().parse(CORPUS)

	// G0
	it('dispatches events from the shared corpus', () => {
		expect(EXPECTED.length).toBeGreaterThan(0)
	})

	// G1
	it('matches the whole-string parse across every fixed-size and two-way split chunking', () => {
		for (const chunks of buildChunkSequences(CORPUS)) {
			const parser = new SSEParser()
			expect(feedChunks(parser, chunks)).toEqual(EXPECTED)
		}
	})

	// G2
	it('matches combined parsing across split boundary pairs on CRLF, colon, BOM, and blank lines', () => {
		const pairs: ReadonlyArray<[string, string]> = [
			['data: x\r', '\ndata: y\n\n'],
			['data', ': x\n\n'],
			[BOM, 'data: z\n\n'],
			['data: p\n', '\ndata: q\n\n'],
		]

		for (const [a, b] of pairs) {
			const combined = new SSEParser().parse(a + b)
			const split = feedChunks(new SSEParser(), [a, b])
			expect(split).toEqual(combined)
		}
	})

	// G3
	it('matches the whole-string parse across 25 seeded random partitions of the corpus', () => {
		const rng = seededRandom(0xc0ffee)

		Array.from({ length: 25 }).forEach(() => {
			const chunks = partitionChunks(CORPUS, rng)
			const parser = new SSEParser()
			expect(feedChunks(parser, chunks)).toEqual(EXPECTED)
		})
	})
})
