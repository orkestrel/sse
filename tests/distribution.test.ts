import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
	buildDistributionCases,
	createDistributionSuite,
	DISTRIBUTION_RUNTIME_CONDITIONS,
	readDistributionManifestName,
	readDistributionOutput,
	resolveDistributionTarget,
	runDistributionNode,
	writeDistributionFile,
} from './setupDistribution.js'

const ERROR_DRIVER_SOURCE = `import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const imported = await import(process.argv[2])
const required = createRequire(import.meta.url)(process.argv[2])
const copied = await import(pathToFileURL(process.argv[3]).href)
class DerivedError extends imported.SSEError {}
const subclass = new DerivedError('OVERFLOW', 'subclass')
subclass.name = 'DerivedError'
const brand = Symbol.for('@orkestrel/sse.SSEError')
const entries = [imported, required, copied]
assert.equal(new Set(entries.map((entry) => entry.SSEError)).size, entries.length)
for (const entry of [imported, required, copied]) {
	for (const other of [imported, required, copied]) {
		const error = new other.SSEError('OVERFLOW', 'closed', { connection: 'test' })
		assert.equal(entry.isSSEError(error), true)
		const descriptor = Object.getOwnPropertyDescriptor(error, brand)
		assert.equal(descriptor?.value, error)
		assert.equal(descriptor?.enumerable, false)
		assert.equal(descriptor?.writable, false)
		assert.equal(entry.isSSEError(new Proxy(error, {})), false)
	}
	assert.equal(entry.isSSEError(subclass), true)
	assert.equal(entry.isSSEError(Object.assign(new Error('look-alike'), { code: 'OVERFLOW' })), false)
	const plain = {}
	Object.defineProperty(plain, brand, { value: plain })
	assert.equal(entry.isSSEError(plain), false)
	const invalid = new imported.SSEError('OVERFLOW', 'invalid')
	Object.defineProperty(invalid, 'code', { value: 'FOREIGN' })
	assert.equal(entry.isSSEError(invalid), false)
	const context = new imported.SSEError('OVERFLOW', 'invalid context')
	Object.defineProperty(context, 'context', { get() { throw new Error('unreadable') } })
	assert.equal(entry.isSSEError(context), false)
}
`

const DISTRIBUTION_SUITE = createDistributionSuite()

describe('installed package consumer', () => {
	const cases = buildDistributionCases(DISTRIBUTION_SUITE).map((row) => [row.label, row] as const)

	beforeAll(() => DISTRIBUTION_SUITE.start())

	afterAll(() => DISTRIBUTION_SUITE.destroy())

	it.for(cases)('proves the package %s', async ([, row], context) => {
		const observation = await row.observe(context)
		expect(observation.actual).toStrictEqual(observation.expected)
	})

	it('publishes no browser face this proof cannot drive [requires the registry]', (context) => {
		const faces = DISTRIBUTION_SUITE.read(context).entries.filter((entry) => entry.browsable)
		expect(faces.map((entry) => entry.subpath)).toStrictEqual([])
	})

	it('recognizes branded errors across module formats and installed copies [requires the registry]', (context) => {
		const stage = DISTRIBUTION_SUITE.read(context)
		const name = readDistributionManifestName(join(stage.installed, 'package.json'))
		const entry = stage.entries.find((candidate) => candidate.subpath === '.')
		const target = resolveDistributionTarget(entry?.mapping, DISTRIBUTION_RUNTIME_CONDITIONS.module)
		if (target === undefined) throw new Error('The package has no import target')
		const copy = join(stage.consumer, 'node_modules', '@orkestrel', 'sse-copy')
		cpSync(stage.installed, copy, { recursive: true })
		const driver = join(stage.consumer, 'errors.mts')
		writeDistributionFile(driver, ERROR_DRIVER_SOURCE)
		const result = runDistributionNode([driver, name, join(copy, target)], stage.consumer)
		if (result.status !== 0) throw new Error(readDistributionOutput(result))
		expect(result.status).toBe(0)
	})
})
