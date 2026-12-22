import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planFills, needingIds } from '../scripts/directory/fill-openalex-ids.mjs'

const rec = (code, issn_online, issn_print = null, openalex_source_id = null) =>
  ({ id: `j-disc-${code}`, journal_code: code, issn_online, issn_print, openalex_source_id })

test('fills a journal whose ISSNs resolve to one source no other journal holds', () => {
  const records = [rec('a', '1234-5678', '2345-6789'), rec('b', '1111-1111', null, 'S1')]
  const map = new Map([['1234-5678', 'S9'], ['2345-6789', 'S9']])
  const { fills, skipped } = planFills(records, map)
  assert.deepEqual([...fills], [['j-disc-a', 'S9']])
  assert.equal(skipped.length, 0)
})

test('one ISSN unknown to OpenAlex still fills from the other', () => {
  const { fills } = planFills([rec('a', '1234-5678', '2345-6789')], new Map([['1234-5678', null], ['2345-6789', 'S9']]))
  assert.equal(fills.get('j-disc-a'), 'S9')
})

test('skips two different sources, a source already held, and a source two journals resolve to', () => {
  const records = [
    rec('two', '1000-0001', '1000-0002'),
    rec('held', '2000-0001'), rec('owner', '2000-0009', null, 'https://openalex.org/S2'),
    rec('x', '3000-0001'), rec('y', '3000-0002'),
  ]
  const map = new Map([['1000-0001', 'S1a'], ['1000-0002', 'S1b'], ['2000-0001', 'S2'], ['3000-0001', 'S3'], ['3000-0002', 'S3']])
  const { fills, skipped } = planFills(records, map)
  assert.equal(fills.size, 0)
  assert.deepEqual(skipped.map((s) => s.journal_code).sort(), ['held', 'two', 'x', 'y'])
})

test('not found and not looked up are counted, not filled', () => {
  const { fills, notFound, notLookedUp } = planFills([rec('a', '1234-5678'), rec('b', '2345-6789')], new Map([['1234-5678', null]]))
  assert.equal(fills.size, 0); assert.equal(notFound, 1); assert.equal(notLookedUp, 1)
})

test('journals with an id or with no valid ISSN are not looked up', () => {
  assert.deepEqual(needingIds([rec('a', '1234-5678', null, 'S1'), rec('b', 'bad'), rec('c', '1234-567x')]).map((r) => r.journal_code), ['c'])
})

test('a journal that is not filled still claims its known sources', () => {
  const records = [rec('a', '1000-0001'), rec('b', '1000-0001', '1000-0002')]
  // b's other ISSN was not looked up, then resolves to a second source: a must not take S1 either way.
  assert.equal(planFills(records, new Map([['1000-0001', 'S1']])).fills.size, 0)
  assert.equal(planFills(records, new Map([['1000-0001', 'S1'], ['1000-0002', 'S2']])).fills.size, 0)
})
