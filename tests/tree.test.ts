import {
	collectMatrixOwed,
	executeScenarios,
	renderMatrixFindings,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import { describe, expect, it } from 'vitest'
import {
	appendMatrixConflict,
	appendRawSSEMatrixRow,
	buildMatrixSubjects,
	buildSSEScenarios,
	collectSSECases,
	createSSEScenarioContext,
	dropMatrixRow,
	readSSEMatrix,
	replaceMatrixOutcome,
	SSE_EVENTS_MATRIX,
	SSE_SPOKEN_RULES,
	SSE_STATES,
} from './setupServer.js'

const SSE_MATRIX = readSSEMatrix()

describe('sse framing transition matrix proofs', () => {
	it('passes structural validation and has zero conflicts across ruled and today', () => {
		const findings = scanMatrix(SSE_MATRIX)

		expect(SSE_MATRIX.findings).toEqual([])
		expect(SSE_MATRIX.rows).toHaveLength(25)
		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
		expect(collectMatrixOwed([SSE_MATRIX])).toEqual([])
	})

	it('proves state-event completeness, determinism, reachability, and sink freedom', () => {
		const ruled = scanMatrixTransitions(SSE_MATRIX, {
			states: [...SSE_STATES],
			events: [...SSE_EVENTS_MATRIX],
			initial: ['empty'],
			terminal: [],
			time: 'ruled',
		})
		const today = scanMatrixTransitions(SSE_MATRIX, {
			states: [...SSE_STATES],
			events: [...SSE_EVENTS_MATRIX],
			initial: ['empty'],
			terminal: [],
			time: 'today',
		})

		expect(renderMatrixFindings(ruled)).toBe('')
		expect(renderMatrixFindings(today)).toBe('')
		expect(ruled).toEqual([])
		expect(today).toEqual([])
	})

	it('covers every declared SSE framing state and event in condition columns', () => {
		const missingStates = scanMatrixUnlisted(SSE_MATRIX, 'from', [...SSE_STATES])
		const missingEvents = scanMatrixUnlisted(SSE_MATRIX, 'event', [...SSE_EVENTS_MATRIX])

		expect(renderMatrixFindings(missingStates)).toBe('')
		expect(renderMatrixFindings(missingEvents)).toBe('')
		expect(missingStates).toEqual([])
		expect(missingEvents).toEqual([])
	})

	it('grounds every rationale sentence in matching condition checks', () => {
		const findings = scanMatrixSpoken(SSE_MATRIX, SSE_SPOKEN_RULES)

		expect(renderMatrixFindings(findings)).toBe('')
		expect(findings).toEqual([])
	})

	it('reaches every rule row and verifies all 56 real SSEParser transitions without silent outcomes', () => {
		const subjects = buildMatrixSubjects({ from: SSE_STATES, event: SSE_EVENTS_MATRIX })
		const cases = collectSSECases()

		expect(cases).toHaveLength(56)
		expect(renderMatrixFindings(scanMatrixIdle(SSE_MATRIX, subjects, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(SSE_MATRIX, subjects, 'to', 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(SSE_MATRIX, subjects, 'output', 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(SSE_MATRIX, subjects, 'code', 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixSilent(SSE_MATRIX, subjects, 'sticky', 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixCases(SSE_MATRIX, cases, 'today'))).toBe('')
		expect(renderMatrixFindings(scanMatrixCases(SSE_MATRIX, cases, 'ruled'))).toBe('')
	})

	it('drives all 56 StateScenario transitions sequentially through executeScenarios', async () => {
		const scenarios = buildSSEScenarios()

		await executeScenarios(scenarios, () => createSSEScenarioContext())

		expect(scenarios).toHaveLength(56)
	})
})

describe('sse matrix planted negative controls', () => {
	it('catches a dropped transition row through scanMatrixTransitions and scanMatrixCases', () => {
		const mutated = dropMatrixRow(SSE_MATRIX, 'sse-25')
		const transitionFindings = scanMatrixTransitions(mutated, {
			states: [...SSE_STATES],
			events: [...SSE_EVENTS_MATRIX],
			initial: ['empty'],
			terminal: [],
			time: 'today',
		})
		const caseFindings = scanMatrixCases(mutated, collectSSECases(), 'today')

		expect(
			transitionFindings.some((finding) => finding.detail.includes('missing transition cell')),
		).toBe(true)
		expect(caseFindings.some((finding) => finding.rule === 'outcome')).toBe(true)
	})

	it('catches a planted outcome conflict through scanMatrix and scanMatrixTransitions', () => {
		const mutated = appendMatrixConflict(SSE_MATRIX, 'sse-1', 'sse-999', 'to', 'partial')
		const staticFindings = scanMatrix(mutated)
		const transitionFindings = scanMatrixTransitions(mutated, {
			states: [...SSE_STATES],
			events: [...SSE_EVENTS_MATRIX],
			initial: ['empty'],
			terminal: [],
			time: 'today',
		})

		expect(staticFindings.some((finding) => finding.rule === 'conflict')).toBe(true)
		expect(
			transitionFindings.some((finding) => finding.detail.includes('conflicting transitions')),
		).toBe(true)
	})

	it('catches an unreachable state through scanMatrixTransitions', () => {
		const mutated = appendRawSSEMatrixRow(
			'| sse-999 | orphan | emptyChunk | orphan | nothing | absent | kept | Orphaned state loop. | holds | |',
		)
		const findings = scanMatrixTransitions(mutated, {
			states: [...SSE_STATES, 'orphan'],
			events: [...SSE_EVENTS_MATRIX],
			initial: ['empty'],
			terminal: [],
			time: 'today',
		})

		expect(
			findings.some((finding) => finding.detail.includes('state is unreachable from initial')),
		).toBe(true)
	})

	it('catches a non-terminal sink state through scanMatrixTransitions', () => {
		const withSink = appendRawSSEMatrixRow(
			`| sse-25 | empty | clear | sink | nothing | absent | cleared | Enters sink from empty. | holds | |\n| sse-26 | partial \\| accumulating \\| carriage | clear | empty | nothing | absent | cleared | Clears buffered state. | holds | |\n| sse-27 | sink | ${SSE_EVENTS_MATRIX.join(' \\| ')} | sink | nothing | absent | kept | Loops inside sink state. | holds | |`,
			['sse-25'],
		)
		const findings = scanMatrixTransitions(withSink, {
			states: [...SSE_STATES, 'sink'],
			events: [...SSE_EVENTS_MATRIX],
			initial: ['empty'],
			terminal: [],
			time: 'today',
		})

		expect(
			findings.some(
				(finding) =>
					finding.id === 'sink' &&
					finding.detail.includes('reachable non-terminal state has no outgoing exit'),
			),
		).toBe(true)
	})

	it('catches an illegal exit from a declared terminal state through scanMatrixTransitions', () => {
		const mutated = replaceMatrixOutcome(SSE_MATRIX, 'sse-1', 'to', 'empty')
		const findings = scanMatrixTransitions(mutated, {
			states: [...SSE_STATES],
			events: [...SSE_EVENTS_MATRIX],
			initial: ['empty'],
			terminal: ['carriage'],
			time: 'today',
		})

		expect(
			findings.some((finding) => finding.detail.includes('terminal state transitions to')),
		).toBe(true)
	})

	it('catches an unlisted catalog value through scanMatrixUnlisted', () => {
		const findings = scanMatrixUnlisted(SSE_MATRIX, 'event', [...SSE_EVENTS_MATRIX, 'bom'])

		expect(findings).toEqual([{ id: 'bom', rule: 'column', detail: 'no row names it as a event' }])
	})

	it('catches an ungrounded prose rationale through scanMatrixSpoken', () => {
		const mutated = appendRawSSEMatrixRow(
			'| sse-999 | | clear | empty | nothing | absent | cleared | In carriage state, clear resets everything. | holds | |',
		)
		const findings = scanMatrixSpoken(mutated, SSE_SPOKEN_RULES)

		expect(
			findings.some((finding) => finding.id === 'sse-999' && finding.rule === 'condition'),
		).toBe(true)
	})
})
