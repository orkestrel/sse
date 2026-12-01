// The `setup` project's proof of `tests/setup.ts` — the environment-agnostic SSE helpers
// every Vitest project of this workspace loads first.
//
// The subject is each helper's own contract: what it returns and what it refuses.
// Every expectation is a literal or a value rebuilt by a route `tests/setup.ts`
// does not use: percent-encoding for the control constants.
//
// `tests/setup.ts` is host-independent, so every contract it exports is reachable
// in the Node environment this project runs in. The module's `afterEach` mock
// restoration is a Vitest lifecycle registration rather than an export, so it has
// no assertable return; the consuming suites drive it on every run.

import { SSEError } from '@src/core'
import { describe, expect, it } from 'vitest'
import { CR, expectSSEError, LF, tabulation } from './setup.js'

describe('wire constants', () => {
	it('carries one control character each, matching its name', () => {
		// Percent-encoding reads the UTF-8 byte, which `String.fromCharCode` never
		// touches: LINE FEED is 0x0A, CARRIAGE RETURN 0x0D, CHARACTER TABULATION 0x09.
		expect([LF, CR, tabulation].map((value) => encodeURIComponent(value))).toEqual([
			'%0A',
			'%0D',
			'%09',
		])
		expect([LF.length, CR.length, tabulation.length]).toEqual([1, 1, 1])
	})
})

describe('expectSSEError', () => {
	it('returns the same error, so a caller reads its code and context', () => {
		const error = new SSEError('OVERFLOW', 'buffer would exceed the limit', { limit: 4, size: 9 })

		const narrowed = expectSSEError(error)

		expect(narrowed).toBe(error)
		expect(narrowed.code).toBe('OVERFLOW')
		expect(narrowed.context).toEqual({ limit: 4, size: 9 })
	})

	it('throws for a value that is not an SSEError, message alike or absent', () => {
		expect(() => expectSSEError(new Error('buffer would exceed the limit'))).toThrow(
			'expected value to be an SSEError',
		)
		expect(() => expectSSEError(undefined)).toThrow('expected value to be an SSEError')
	})
})
