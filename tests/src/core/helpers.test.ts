import { BOM } from '@orkestrel/codec'
import { NUL, matchesSSE } from '@src/core'
import { describe, expect, it } from 'vitest'
import { CR, LF } from '../../setup.js'

// Strict SSE stream recognizer — combines closed-grammar parsing with explicit
// blank-line event framing and non-ambiguous data or metadata checks so prose
// snippets starting with `data:` or `event:` do not trigger false positives.

describe('matchesSSE — recognized SSE streams', () => {
	it('accepts multi-event LLM streams with JSON and [DONE]', () => {
		expect(matchesSSE('data: {"delta":"hi"}\n\ndata: [DONE]\n\n')).toBe(true)
	})

	it('accepts multi-event streams of two or more plain-text events', () => {
		expect(matchesSSE('data: first\n\ndata: second\n\n')).toBe(true)
		expect(matchesSSE('data: first\n\ndata: second')).toBe(true)
	})

	it('accepts a single JSON event with a blank-line terminator', () => {
		expect(matchesSSE('data: {"delta":"hi"}\n\n')).toBe(true)
		expect(matchesSSE('data: [1,2]\n\n')).toBe(true)
		expect(matchesSSE('data: null\n\n')).toBe(true)
		expect(matchesSSE('data: false\n\n')).toBe(true)
		expect(matchesSSE('data: 0\n\n')).toBe(true)
	})

	it('accepts a single [DONE] sentinel frame with a blank-line terminator', () => {
		expect(matchesSSE('data: [DONE]\n\n')).toBe(true)
		expect(matchesSSE('data:  [DONE] \n\n')).toBe(true)
	})

	it('accepts a single plain-text event when id or retry metadata is present', () => {
		expect(matchesSSE('id: 7\ndata: plain text\n\n')).toBe(true)
		expect(matchesSSE('retry: 3000\ndata: plain text\n\n')).toBe(true)
	})

	it('supports CRLF, bare CR, comments, and optional leading BOM', () => {
		expect(matchesSSE(`data: {"delta":"hi"}${CR}${LF}${CR}${LF}`)).toBe(true)
		expect(matchesSSE(`data: {"delta":"hi"}${CR}${CR}`)).toBe(true)
		expect(matchesSSE('data: {"delta":"hi"}\n: keepalive\n\n')).toBe(true)
		expect(matchesSSE(`${BOM}data: {"delta":"hi"}\n\n`)).toBe(true)
	})
})

describe('matchesSSE — rejected ambiguous or non-SSE texts', () => {
	it('rejects single plain-text events without metadata, JSON, or [DONE]', () => {
		expect(matchesSSE('data: foo\n\n')).toBe(false)
		expect(matchesSSE('event: party\ndata: friday\n\n')).toBe(false)
		expect(matchesSSE('data:\n\n')).toBe(false)
	})

	it('rejects inputs lacking an explicit blank-line event terminator', () => {
		expect(matchesSSE('data: {"delta":"hi"}')).toBe(false)
		expect(matchesSSE('data: {"delta":"hi"}\n')).toBe(false)
		expect(matchesSSE(`data: {"delta":"hi"}${CR}${LF}`)).toBe(false)
		expect(matchesSSE(`data: {"delta":"hi"}${CR}`)).toBe(false)
		expect(matchesSSE('\n\ndata: {"delta":"hi"}')).toBe(false)
	})

	it('rejects empty, comment-only, field-only, and malformed-grammar inputs', () => {
		expect(matchesSSE('')).toBe(false)
		expect(matchesSSE('   ')).toBe(false)
		expect(matchesSSE('\n\n')).toBe(false)
		expect(matchesSSE(': keepalive\n\n')).toBe(false)
		expect(matchesSSE('event: ping\nid: 1\n\n')).toBe(false)
		expect(matchesSSE('unknown: 1\ndata: {"a":1}\n\n')).toBe(false)
		expect(matchesSSE('{"a":1}\n\n')).toBe(false)
		expect(matchesSSE('data: {"a":1}\n\nprose')).toBe(false)
		expect(matchesSSE(`id: a${NUL}b\ndata: {"a":1}\n\n`)).toBe(false)
		expect(matchesSSE('retry: bad\ndata: {"a":1}\n\n')).toBe(false)
	})
})
