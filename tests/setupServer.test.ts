import { describe, expect, it } from 'vitest'
import {
	appendRawSSEMatrixRow,
	buildSSEScenarios,
	buildSSETransitions,
	collectSSECases,
	createSSEScenarioContext,
	readSSEMatrix,
	SSE_CODES,
	SSE_EVENTS_MATRIX,
	SSE_OUTPUTS,
	SSE_SPOKEN_RULES,
	SSE_STATES,
	SSE_STICKY_VERDICTS,
} from './setupServer.js'

describe('SSE matrix catalogs and loaders', () => {
	it('reads the sse matrix fixture with zero parse findings', () => {
		const matrix = readSSEMatrix()

		expect(matrix.scope).toBe('sse')
		expect(matrix.findings).toEqual([])
		expect(matrix.rows).toHaveLength(25)
	})

	it('exports frozen state, event, outcome, and spoken catalogs', () => {
		expect(Object.isFrozen(SSE_STATES)).toBe(true)
		expect(Object.isFrozen(SSE_EVENTS_MATRIX)).toBe(true)
		expect(Object.isFrozen(SSE_OUTPUTS)).toBe(true)
		expect(Object.isFrozen(SSE_CODES)).toBe(true)
		expect(Object.isFrozen(SSE_STICKY_VERDICTS)).toBe(true)
		expect(Object.isFrozen(SSE_SPOKEN_RULES)).toBe(true)
		expect(SSE_STATES).toEqual(['empty', 'partial', 'accumulating', 'carriage'])
		expect(SSE_EVENTS_MATRIX).toHaveLength(14)
		expect(SSE_SPOKEN_RULES).toHaveLength(2)
	})

	it('builds all 56 transitions, scenarios, and real-parser cases', () => {
		expect(buildSSETransitions()).toHaveLength(56)
		expect(buildSSEScenarios()).toHaveLength(56)
		expect(collectSSECases()).toHaveLength(56)
	})
})

describe('SSEScenarioContext and matrix mutation helpers', () => {
	it('arranges carriage state, executes dispatchBlank, and verifies accumulating state', () => {
		const matrix = readSSEMatrix()
		const context = createSSEScenarioContext(1)

		context.arrange('carriage', 'dispatchBlank')
		context.act('dispatchBlank')
		context.assert('accumulating', matrix)

		expect(context.output).toBe('nothing')
		expect(context.code).toBe('absent')
		expect(context.sticky).toBe('kept')
	})

	it('appends raw SSE matrix rows and drops named ids', () => {
		const matrix = readSSEMatrix()
		const appended = appendRawSSEMatrixRow(
			'| sse-998 | orphan | emptyChunk | orphan | nothing | absent | kept | Orphaned state row. | holds | |',
			['sse-1'],
		)
		expect(appended.rows).toHaveLength(matrix.rows.length)
	})
})
