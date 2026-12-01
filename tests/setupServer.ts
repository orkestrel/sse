import type {
	Matrix,
	MatrixCase,
	MatrixSubject,
	MatrixValue,
	StateScenario,
	StateTransition,
} from '@orkestrel/test'
import type { SSEEvent, SSEParserInterface } from '@src/core'
import { readFileSync } from 'node:fs'
import {
	captureError,
	filterMatrixDistinct,
	parseMatrix,
	resolveMatrix,
	resolveRoot,
} from '@orkestrel/test'
import { readMatrix } from '@orkestrel/test/server'
import { createSSEParser, isSSEError, NUL, SSEParser } from '@src/core'
import { CR, LF } from './setup.js'

const WORKSPACE_ROOT = resolveRoot(import.meta)
const MATRIX_DIRECTORY = new URL('tests/fixtures/matrices/', WORKSPACE_ROOT)
const MATRIX_FILE = new URL('tests/fixtures/matrices/sse.md', WORKSPACE_ROOT)

/** Lists all observable framing states modeled for `SSEParser`. */
export const SSE_STATES: readonly string[] = Object.freeze([
	'empty',
	'partial',
	'accumulating',
	'carriage',
])

/** Lists all framing, field, dispatch, overflow, and reset events modeled for `SSEParser`. */
export const SSE_EVENTS_MATRIX: readonly string[] = Object.freeze([
	'emptyChunk',
	'partialLine',
	'comment',
	'dataField',
	'metaField',
	'validId',
	'nulId',
	'validRetry',
	'invalidRetry',
	'carriageEnd',
	'dispatchBlank',
	'flush',
	'overflow',
	'clear',
])

/** Lists all output verdicts modeled for `SSEParser`. */
export const SSE_OUTPUTS: readonly string[] = Object.freeze(['event', 'nothing', 'throws'])

/** Lists all error code verdicts modeled for `SSEParser`. */
export const SSE_CODES: readonly string[] = Object.freeze(['absent', 'overflow'])

/** Lists all sticky connection-state verdicts modeled for `SSEParser`. */
export const SSE_STICKY_VERDICTS: readonly string[] = Object.freeze(['kept', 'updated', 'cleared'])

/** Maps prose concepts in `sse.md` to the condition columns that must ground them. */
export const SSE_SPOKEN_RULES: ReadonlyArray<
	readonly [pattern: RegExp, fields: readonly string[]]
> = Object.freeze([
	[
		/\bempty state\b|\bpartial state\b|\baccumulating state\b|\bcarriage state\b|\bframing state\b/iu,
		['from'],
	],
	[
		/\bempty chunk\b|\bunterminated\b|\bcomment\b|\bdata line\b|\bevent field\b|\bid field\b|\bretry field\b|\bbare CR\b|\bblank line\b|\bflush\b|\boverflow\b|\bclear\b/iu,
		['event'],
	],
])

/** Names an observable `SSEParser` framing state. */
export type SSEFramingState = 'empty' | 'partial' | 'accumulating' | 'carriage'

/** Names a modeled `SSEParser` framing or control event. */
export type SSEFramingEvent =
	| 'emptyChunk'
	| 'partialLine'
	| 'comment'
	| 'dataField'
	| 'metaField'
	| 'validId'
	| 'nulId'
	| 'validRetry'
	| 'invalidRetry'
	| 'carriageEnd'
	| 'dispatchBlank'
	| 'flush'
	| 'overflow'
	| 'clear'

/** Names an output verdict from an `SSEParser` event. */
export type SSEOutputVerdict = 'event' | 'nothing' | 'throws'

/** Names an error code verdict from an `SSEParser` event. */
export type SSECodeVerdict = 'absent' | 'overflow'

/** Names a sticky `id`/`retry` state verdict from an `SSEParser` event. */
export type SSEStickyVerdict = 'kept' | 'updated' | 'cleared'

function selectArrangeChunk(from: SSEFramingState, event: SSEFramingEvent): string {
	if (from === 'empty') return ''
	if (from === 'partial') {
		if (event === 'comment') return ': partial'
		if (event === 'dataField') return 'data: hel'
		if (event === 'metaField') return 'event: pi'
		if (event === 'validId') return 'id: 4'
		if (event === 'nulId') return 'id: a' + NUL
		if (event === 'validRetry') return 'retry: 30'
		if (event === 'invalidRetry') return 'retry: ab'
		return 'data: part'
	}
	if (from === 'accumulating') return `data: seed${LF}`
	return `data: seed${CR}`
}

function selectEventChunk(from: SSEFramingState, event: SSEFramingEvent): string {
	const prefix = from === 'carriage' ? LF : ''
	if (event === 'emptyChunk') return ''
	if (event === 'partialLine') {
		return from === 'partial' ? '2' : 'data: tail'
	}
	if (event === 'comment') {
		return from === 'partial' ? ` comment${LF}` : `${prefix}: keep-alive${LF}`
	}
	if (event === 'dataField') {
		return from === 'partial' ? `lo${LF}` : `${prefix}data: next${LF}`
	}
	if (event === 'metaField') {
		return from === 'partial' ? `ng${LF}` : `${prefix}event: ping${LF}`
	}
	if (event === 'validId') {
		return from === 'partial' ? `2${LF}` : `${prefix}id: 42${LF}`
	}
	if (event === 'nulId') {
		return from === 'partial' ? `b${LF}` : `${prefix}id: a${NUL}b${LF}`
	}
	if (event === 'validRetry') {
		return from === 'partial' ? `00${LF}` : `${prefix}retry: 3000${LF}`
	}
	if (event === 'invalidRetry') {
		return from === 'partial' ? `c${LF}` : `${prefix}retry: abc${LF}`
	}
	if (event === 'carriageEnd') {
		return from === 'partial' ? CR : `data: x${CR}`
	}
	if (event === 'dispatchBlank') {
		if (from === 'partial') return `${LF}${LF}`
		return LF
	}
	if (event === 'overflow') return 'x'.repeat(200)
	return ''
}

function readStickyVerdict(parser: SSEParserInterface): SSEStickyVerdict {
	if (parser.id === undefined && parser.retry === undefined) return 'cleared'
	if (parser.id === '42' || parser.retry === 3000) return 'updated'
	if (parser.id === 'prior' && parser.retry === 500) return 'kept'
	throw new Error(`Unexpected sticky state: id=${String(parser.id)}, retry=${String(parser.retry)}`)
}

function probePostState(
	parser: SSEParserInterface,
	from: SSEFramingState,
	event: SSEFramingEvent,
	to: SSEFramingState,
): void {
	if (to === 'empty') {
		const emitted = parser.parse(`data: probe${LF}${LF}`)
		if (emitted.length !== 1 || emitted[0]?.data !== 'probe') {
			throw new Error(`Expected empty state probe to emit probe, got ${JSON.stringify(emitted)}`)
		}
		return
	}
	if (to === 'partial') {
		const emitted = parser.parse(`${LF}${LF}`)
		const expectedData = event === 'partialLine' ? (from === 'partial' ? 'part2' : 'tail') : 'part'
		if (emitted.length !== 1 || emitted[0]?.data !== expectedData) {
			throw new Error(
				`Expected partial state probe to emit ${expectedData}, got ${JSON.stringify(emitted)}`,
			)
		}
		return
	}
	if (to === 'carriage') {
		const swallowed = parser.parse(LF)
		if (swallowed.length !== 0) {
			throw new Error(`Expected carriage state to swallow LF, got ${JSON.stringify(swallowed)}`)
		}
		const emitted = parser.parse(LF)
		if (emitted.length !== 1) {
			throw new Error(
				`Expected carriage state second LF to dispatch, got ${JSON.stringify(emitted)}`,
			)
		}
		return
	}
	// to === 'accumulating'
	const probeChunk =
		event === 'partialLine' || (event === 'overflow' && from === 'carriage')
			? `${LF}${LF}`
			: event === 'metaField' && (from === 'empty' || from === 'partial')
				? `data: probe${LF}${LF}`
				: event === 'validId' ||
					  event === 'nulId' ||
					  event === 'validRetry' ||
					  event === 'invalidRetry'
					? `data: probe${LF}${LF}`
					: LF
	const emitted = parser.parse(probeChunk)
	if (emitted.length !== 1) {
		throw new Error(
			`Expected accumulating state probe for (${from}, ${event}) to emit 1 event, got ${JSON.stringify(emitted)}`,
		)
	}
}

/** Holds the live `SSEParser` and recorded verdicts for one statechart scenario run. */
export class SSEScenarioContext {
	readonly #parser: SSEParserInterface
	#from: SSEFramingState = 'empty'
	#event: SSEFramingEvent = 'emptyChunk'
	#output: SSEOutputVerdict = 'nothing'
	#code: SSECodeVerdict = 'absent'
	#sticky: SSEStickyVerdict = 'kept'

	constructor(parser: SSEParserInterface) {
		this.#parser = parser
	}

	/** Reads the observed output class from the last `act` call. */
	get output(): SSEOutputVerdict {
		return this.#output
	}

	/** Reads the observed error code class from the last `act` call. */
	get code(): SSECodeVerdict {
		return this.#code
	}

	/** Reads the observed sticky state verdict from the last `act` call. */
	get sticky(): SSEStickyVerdict {
		return this.#sticky
	}

	/** Seeds sticky `id`/`retry` and arranges the parser into the `from` framing state. */
	arrange(from: SSEFramingState, event: SSEFramingEvent): void {
		this.#from = from
		this.#event = event
		const seededSticky = this.#parser.parse(`id: prior${LF}retry: 500${LF}data: init${LF}${LF}`)
		if (seededSticky.length !== 1) {
			throw new Error('Failed to seed initial sticky state')
		}
		const seed = selectArrangeChunk(from, event)
		if (seed.length > 0) {
			const arranged: readonly SSEEvent[] = this.#parser.parse(seed)
			if (arranged.length !== 0) {
				throw new Error(`Arrange for (${from}, ${event}) unexpectedly dispatched`)
			}
		}
	}

	/** Executes one framing or control event against the arranged `SSEParser`. */
	act(event: SSEFramingEvent): void {
		this.#event = event
		if (event === 'clear') {
			this.#parser.clear()
			this.#output = 'nothing'
			this.#code = 'absent'
			this.#sticky = readStickyVerdict(this.#parser)
			return
		}
		if (event === 'flush') {
			const flushed = this.#parser.flush()
			this.#output = flushed.length > 0 ? 'event' : 'nothing'
			this.#code = 'absent'
			this.#sticky = readStickyVerdict(this.#parser)
			return
		}
		const chunk = selectEventChunk(this.#from, event)
		const thrown = captureError(() => {
			const emitted = this.#parser.parse(chunk)
			this.#output = emitted.length > 0 ? 'event' : 'nothing'
			this.#code = 'absent'
		})
		if (thrown !== undefined) {
			if (!isSSEError(thrown) || thrown.code !== 'OVERFLOW') throw thrown
			this.#output = 'throws'
			this.#code = 'overflow'
		}
		this.#sticky = readStickyVerdict(this.#parser)
	}

	/** Verifies the recorded verdicts and probes the post-transition framing state. */
	assert(to: SSEFramingState, matrix: Matrix): void {
		const expected = resolveMatrix(matrix, { from: this.#from, event: this.#event }, 'today')
		if (
			expected.to !== to ||
			expected.output !== this.#output ||
			expected.code !== this.#code ||
			expected.sticky !== this.#sticky
		) {
			throw new Error(
				`Matrix mismatch for (${this.#from}, ${this.#event}): expected ${JSON.stringify(expected)}, got to=${to}, output=${this.#output}, code=${this.#code}, sticky=${this.#sticky}`,
			)
		}
		probePostState(this.#parser, this.#from, this.#event, to)
	}
}

function narrowSSEState(value: string): SSEFramingState {
	if (
		value === 'empty' ||
		value === 'partial' ||
		value === 'accumulating' ||
		value === 'carriage'
	) {
		return value
	}
	throw new Error(`Invalid SSE state: ${value}`)
}

function narrowSSEEvent(value: string): SSEFramingEvent {
	if (
		value === 'emptyChunk' ||
		value === 'partialLine' ||
		value === 'comment' ||
		value === 'dataField' ||
		value === 'metaField' ||
		value === 'validId' ||
		value === 'nulId' ||
		value === 'validRetry' ||
		value === 'invalidRetry' ||
		value === 'carriageEnd' ||
		value === 'dispatchBlank' ||
		value === 'flush' ||
		value === 'overflow' ||
		value === 'clear'
	) {
		return value
	}
	throw new Error(`Invalid SSE event: ${value}`)
}

/** Reads and parses the tracked `sse` Markdown decision matrix fixture. */
export function readSSEMatrix(): Matrix {
	return readMatrix(MATRIX_DIRECTORY, 'sse')
}

/** Builds typed `StateTransition` records for all 56 `(from × event)` cells. */
export function buildSSETransitions(): ReadonlyArray<
	StateTransition<SSEFramingState, SSEFramingEvent>
> {
	const matrix = readSSEMatrix()
	return SSE_STATES.flatMap((fromValue) =>
		SSE_EVENTS_MATRIX.map((eventValue) => {
			const from = narrowSSEState(fromValue)
			const event = narrowSSEEvent(eventValue)
			const resolved = resolveMatrix(matrix, { from, event }, 'today')
			return {
				name: `${from} --(${event})--> ${String(resolved.to)}`,
				from,
				event,
				to: narrowSSEState(String(resolved.to)),
			}
		}),
	)
}

/** Builds executable `StateScenario` records covering all 56 `SSEParser` transitions. */
export function buildSSEScenarios(): ReadonlyArray<
	StateScenario<SSEFramingState, SSEFramingEvent, SSEScenarioContext>
> {
	const matrix = readSSEMatrix()
	return buildSSETransitions().map((transition) => ({
		transition,
		arrange(context, state) {
			context.arrange(state, transition.event)
		},
		act(context, event) {
			context.act(event)
		},
		assert(context, state) {
			context.assert(state, matrix)
		},
	}))
}

/** Creates a fresh bounded `SSEScenarioContext` alternating between `new SSEParser` and `createSSEParser`. */
export function createSSEScenarioContext(index = 0): SSEScenarioContext {
	const options = { limit: 120 }
	const parser = index % 2 === 1 ? createSSEParser(options) : new SSEParser(options)
	return new SSEScenarioContext(parser)
}

/** Executes all 56 `(from × event)` transitions against real `SSEParser` instances and returns distinct `MatrixCase` rows. */
export function collectSSECases(): readonly MatrixCase[] {
	const matrix = readSSEMatrix()
	const cases = buildSSETransitions().map((transition, index) => {
		const context = createSSEScenarioContext(index)
		context.arrange(transition.from, transition.event)
		context.act(transition.event)
		context.assert(transition.to, matrix)
		return {
			label: transition.name,
			subject: { from: transition.from, event: transition.event },
			observed: {
				to: transition.to,
				output: context.output,
				code: context.code,
				sticky: context.sticky,
			},
		}
	})
	return filterMatrixDistinct(cases)
}

/** Builds the Cartesian product of matrix subjects across ordered axis value lists. */
export function buildMatrixSubjects(
	axes: Readonly<Record<string, readonly MatrixValue[]>>,
): readonly MatrixSubject[] {
	const entries = Object.entries(axes)
	return entries.reduce<readonly MatrixSubject[]>(
		(subjects, [field, values]) =>
			subjects.flatMap((subject) => values.map((value) => ({ ...subject, [field]: value }))),
		[{}],
	)
}

/** Returns a copy of `matrix` with the named row id removed. */
export function dropMatrixRow(matrix: Matrix, id: string): Matrix {
	return {
		...matrix,
		rows: matrix.rows.filter((row) => row.id !== id),
	}
}

/** Returns a copy of `matrix` with one row's outcome value replaced. */
export function replaceMatrixOutcome(
	matrix: Matrix,
	id: string,
	key: string,
	value: MatrixValue,
): Matrix {
	return {
		...matrix,
		rows: matrix.rows.map((row) =>
			row.id === id
				? {
						...row,
						outcomes: row.outcomes.map((outcome) =>
							outcome.key === key ? { ...outcome, value } : outcome,
						),
					}
				: row,
		),
	}
}

/** Returns a copy of `matrix` with one row's `why` prose replaced. */
export function replaceMatrixWhy(matrix: Matrix, id: string, why: string): Matrix {
	return {
		...matrix,
		rows: matrix.rows.map((row) => (row.id === id ? { ...row, why } : row)),
	}
}

/** Returns a copy of `matrix` with a conflicting row appended by cloning `sourceId` with a mutated outcome. */
export function appendMatrixConflict(
	matrix: Matrix,
	sourceId: string,
	conflictId: string,
	key: string,
	value: MatrixValue,
): Matrix {
	const source = matrix.rows.find((row) => row.id === sourceId)
	if (source === undefined) throw new Error(`Missing source matrix row: ${sourceId}`)
	return {
		...matrix,
		rows: [
			...matrix.rows,
			{
				...source,
				id: conflictId,
				outcomes: source.outcomes.map((outcome) =>
					outcome.key === key ? { ...outcome, value } : outcome,
				),
			},
		],
	}
}

/** Appends a raw Markdown rule line to the `sse` matrix text (optionally dropping row ids) and re-parses it. */
export function appendRawSSEMatrixRow(rawLine: string, dropIds: readonly string[] = []): Matrix {
	const lines = readFileSync(MATRIX_FILE, 'utf8')
		.trimEnd()
		.split(/\r?\n/u)
		.filter((line) => !dropIds.some((id) => line.startsWith(`| ${id} `)))
	return parseMatrix('sse', `${lines.join('\n')}\n${rawLine}\n`)
}
