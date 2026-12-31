import { test } from 'node:test'
import assert from 'node:assert/strict'
import { observeCount, stateOfFailure, sumObserved } from '../src/observation.mjs'

test('only an answered zero is a zero', () => {
  assert.deepEqual(observeCount({ status: 200, value: 0 }), { state: 'OBSERVED_ZERO', value: 0 })
  assert.deepEqual(observeCount({ status: 200, value: 7 }), { state: 'OBSERVED_POSITIVE', value: 7 })
  assert.deepEqual(observeCount({ status: 404 }), { state: 'NOT_INDEXED', value: null })
  for (const status of [null, 429, 500, 403]) assert.deepEqual(observeCount({ status, value: 0 }), { state: 'SOURCE_UNAVAILABLE', value: null })
  for (const value of [undefined, null, NaN, -1, '3']) assert.deepEqual(observeCount({ status: 200, value }), { state: 'INSUFFICIENT_DATA', value: null })
  assert.equal(observeCount({ status: 200, value: 3, observable: false }).state, 'NOT_OBSERVABLE')
  assert.equal(stateOfFailure(410), 'NOT_INDEXED')
})

test('a sum says how much of it was observed', () => {
  const s = sumObserved([observeCount({ status: 200, value: 4 }), observeCount({ status: 200, value: 0 }), observeCount({ status: 500 }), observeCount({ status: 404 })])
  assert.deepEqual(s, { total: 4, observed: 2, expected: 4, coverage: 0.5 })
  assert.equal(sumObserved([observeCount({ status: null })]).total, null)
  assert.equal(sumObserved([]).coverage, null)
})
