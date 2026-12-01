import { describe, expect, it } from 'vitest'
import {
	appendMatrixConflict,
	appendRawSSEMatrixRow,
	buildMatrixSubjects,
	buildSSEScenarios,
	buildSSETransitions,
	collectSSECases,
	createSSEScenarioContext,
	dropMatrixRow,
	readSSEMatrix,
	replaceMatrixOutcome,
	replaceMatrixWhy,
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

	it('builds all 56 subjects, transitions, scenarios, and real-parser cases', () => {
		expect(buildMatrixSubjects({ from: SSE_STATES, event: SSE_EVENTS_MATRIX })).toHaveLength(56)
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

	it('drops a row, replaces outcomes and rationale, and appends conflicts or raw rows', () => {
		const matrix = readSSEMatrix()

		const dropped = dropMatrixRow(matrix, 'sse-1')
		expect(dropped.rows).toHaveLength(matrix.rows.length - 1)
		expect(dropped.rows.some((row) => row.id === 'sse-1')).toBe(false)

		const retargeted = replaceMatrixOutcome(matrix, 'sse-1', 'to', 'partial')
		expect(
			retargeted.rows
				.find((row) => row.id === 'sse-1')
				?.outcomes.find((outcome) => outcome.key === 'to')?.value,
		).toBe('partial')

		const reworded = replaceMatrixWhy(matrix, 'sse-1', 'Updated rationale.')
		expect(reworded.rows.find((row) => row.id === 'sse-1')?.why).toBe('Updated rationale.')

		const conflicted = appendMatrixConflict(matrix, 'sse-1', 'sse-999', 'to', 'partial')
		expect(conflicted.rows).toHaveLength(matrix.rows.length + 1)

		const appended = appendRawSSEMatrixRow(
			'| sse-998 | orphan | emptyChunk | orphan | nothing | absent | kept | Orphaned state row. | holds | |',
			['sse-1'],
		)
		expect(appended.rows).toHaveLength(matrix.rows.length)
	})
})
