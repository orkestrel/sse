import { SSEParser, createSSEParser } from '@src/core'
import { captureError, feedChunks } from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import { expectSSEError } from '../../setup.js'

// The parser factory — createSSEParser returns a working SSEParserInterface. Full
// buffering / malformed / cross-chunk behavior lives in SSEParser.test.ts; this file
// asserts the factory hands back a usable, independent handle.

describe('createSSEParser', () => {
	it('returns a working SSEParserInterface (data line → event on its blank line)', () => {
		const parser = createSSEParser()

		expect(parser.parse('data: a\ndata: b\n\n')).toEqual([{ data: 'a\nb' }])
	})

	it('buffers an event split across calls until its blank line', () => {
		const parser = createSSEParser()

		expect(parser.parse('data: hel')).toEqual([])
		expect(parser.parse('lo\n\n')).toEqual([{ data: 'hello' }])
	})

	it('clears the buffer', () => {
		const parser = createSSEParser()

		expect(parser.parse('data: partial\n')).toEqual([])
		parser.clear()

		expect(parser.parse('data: fresh\n\n')).toEqual([{ data: 'fresh' }])
	})

	it('hands back independent handles that do not share buffer state', () => {
		const first = createSSEParser()
		const second = createSSEParser()

		// A partial buffered in `first` must not leak into `second`.
		expect(first.parse('data: a')).toEqual([])
		expect(second.parse('data: c\n\n')).toEqual([{ data: 'c' }])
		expect(first.parse('\n\n')).toEqual([{ data: 'a' }])
	})

	// F1: state isolation across factory instances
	it('isolates buffer state across two createSSEParser() instances', () => {
		const first = createSSEParser()
		const second = createSSEParser()

		expect(first.parse('event: a\ndata: buffered')).toEqual([])
		expect(second.parse('data: independent\n\n')).toEqual([{ data: 'independent' }])
		// The first instance's buffered event is untouched by the second's activity.
		expect(first.parse('\n\n')).toEqual([{ data: 'buffered', event: 'a' }])
	})

	// F2: parity with new SSEParser()
	it('matches new SSEParser() behavior over a shared corpus', () => {
		const corpus =
			'event: delta\ndata: The\n\n' +
			'event: delta\ndata: quick\n\n' +
			'event: done\ndata: [DONE]\nid: 9\nretry: 100\n\n'

		const fromFactory = feedChunks(createSSEParser(), [corpus])
		const fromClass = feedChunks(new SSEParser(), [corpus])

		expect(fromFactory).toEqual(fromClass)
	})

	// F2: options propagation
	it('forwards limit options so createSSEParser({ limit }) overflows like the class', () => {
		const factoryThrown = captureError(() => createSSEParser({ limit: 5 }).parse('123456'))
		const classThrown = captureError(() => new SSEParser({ limit: 5 }).parse('123456'))

		expect(expectSSEError(factoryThrown).code).toBe(expectSSEError(classThrown).code)
	})
})
