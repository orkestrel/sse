import { BOM } from '@orkestrel/codec'
import { NUL, parseSSE } from '@src/core'
import { describe, expect, it } from 'vitest'
import { CR, LF } from '../../setup.js'

// Strict closed-grammar SSE stream parser — enforces WHATWG field names (`data`,
// `event`, `id`, `retry`) and comments (`:`) across every line without trimming the
// whole input first, returning `undefined` on any non-SSE line or empty dispatch.

describe('parseSSE — valid SSE streams', () => {
	it('parses a single data line with blank terminator', () => {
		expect(parseSSE('data: hello\n\n')).toEqual([{ data: 'hello' }])
	})

	it('parses a data line without a space after the colon and strips at most one leading space', () => {
		expect(parseSSE('data:hello\n\n')).toEqual([{ data: 'hello' }])
		expect(parseSSE('data:  hello\n\n')).toEqual([{ data: ' hello' }])
	})

	it('parses an explicit empty data line', () => {
		expect(parseSSE('data:\n\n')).toEqual([{ data: '' }])
	})

	it('concatenates multiple data lines in one event with LF', () => {
		expect(parseSSE('data: a\ndata: b\n\n')).toEqual([{ data: 'a\nb' }])
	})

	it('surfaces all closed fields with and without spaces after colons', () => {
		expect(parseSSE('event: delta\ndata: x\nid: 42\nretry: 3000\n\n')).toEqual([
			{ data: 'x', event: 'delta', id: '42', retry: 3000 },
		])
		expect(parseSSE('event:delta\nid:42\nretry:3000\ndata:x\n\n')).toEqual([
			{ data: 'x', event: 'delta', id: '42', retry: 3000 },
		])
	})

	it('allows an empty id field to clear last-event-id', () => {
		expect(parseSSE('id:\ndata: x\n\n')).toEqual([{ data: 'x', id: '' }])
	})

	it('ignores comment lines including bare colons', () => {
		expect(parseSSE(': keepalive\n:\ndata: ok\n\n')).toEqual([{ data: 'ok' }])
	})

	it('parses multi-event streams and flushes an unterminated trailing event', () => {
		expect(parseSSE('data: 1\n\ndata: 2\n\n')).toEqual([{ data: '1' }, { data: '2' }])
		expect(parseSSE('data: 1\n\ndata: 2')).toEqual([{ data: '1' }, { data: '2' }])
		expect(parseSSE('data: only')).toEqual([{ data: 'only' }])
	})

	it('supports CRLF and bare CR line terminators', () => {
		expect(parseSSE(`data: a${CR}${LF}data: b${CR}${LF}${CR}${LF}`)).toEqual([{ data: 'a\nb' }])
		expect(parseSSE(`data: a${CR}data: b${CR}${CR}`)).toEqual([{ data: 'a\nb' }])
	})

	it('strips an optional leading UTF-8 BOM', () => {
		expect(parseSSE(`${BOM}data: hello\n\n`)).toEqual([{ data: 'hello' }])
	})

	it('preserves unicode and line-separator characters inside data lines', () => {
		expect(parseSSE('data: {"text":"日本語\\u2028😀"}\n\n')).toEqual([
			{ data: '{"text":"日本語\\u2028😀"}' },
		])
		expect(parseSSE('data: a\u2028b\u2029c\n\n')).toEqual([{ data: 'a\u2028b\u2029c' }])
	})

	it('preserves trailing spaces inside data values rather than trimming the whole input', () => {
		expect(parseSSE('data: hello   \n\n')).toEqual([{ data: 'hello   ' }])
	})
})

describe('parseSSE — invalid and non-SSE inputs', () => {
	it('returns undefined for empty, whitespace-only, comment-only, and field-only inputs', () => {
		expect(parseSSE('')).toBeUndefined()
		expect(parseSSE('   ')).toBeUndefined()
		expect(parseSSE('\n\n')).toBeUndefined()
		expect(parseSSE(BOM)).toBeUndefined()
		expect(parseSSE(': just a comment\n\n')).toBeUndefined()
		expect(parseSSE('event: ping\nid: 1\nretry: 100\n\n')).toBeUndefined()
	})

	it('returns undefined when a bare prose line or JSON text appears', () => {
		expect(parseSSE('hello world')).toBeUndefined()
		expect(parseSSE('{"delta":"hi"}')).toBeUndefined()
		expect(parseSSE('data: ok\n\ntrailing prose')).toBeUndefined()
	})

	it('returns undefined for bare field names lacking a colon', () => {
		expect(parseSSE('data\n\n')).toBeUndefined()
		expect(parseSSE('event\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('id\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('retry\ndata: x\n\n')).toBeUndefined()
	})

	it('returns undefined for unknown or wrong-case field names', () => {
		expect(parseSSE('unknown: field\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('content-type: text/event-stream\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('DATA: x\n\n')).toBeUndefined()
	})

	it('returns undefined for leading indentation or non-empty blank lines', () => {
		expect(parseSSE(' data: x\n\n')).toBeUndefined()
		expect(parseSSE('\n  data: x\n\n')).toBeUndefined()
		expect(parseSSE('data: x\n \n')).toBeUndefined()
	})

	it('returns undefined for duplicate or mid-stream BOM', () => {
		expect(parseSSE(`${BOM}${BOM}data: x\n\n`)).toBeUndefined()
		expect(parseSSE(`data: a\n\n${BOM}data: b\n\n`)).toBeUndefined()
	})

	it('returns undefined for empty event names, NUL-bearing ids, and non-integer retries', () => {
		expect(parseSSE('event:\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE(`id: bad${NUL}id\ndata: x\n\n`)).toBeUndefined()
		expect(parseSSE('retry: abc\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('retry: -1\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('retry: 1.5\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('retry:\ndata: x\n\n')).toBeUndefined()
		expect(parseSSE('retry:  100\ndata: x\n\n')).toBeUndefined()
	})
})
