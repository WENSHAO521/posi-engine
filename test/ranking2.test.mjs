import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categoryHold, percentileAmong, positionOf, rankEdition } from '../src/ranking2/rank.mjs'
import { generator, resampleRanks } from '../src/ranking2/resample.mjs'
import { compare, migration } from '../src/ranking2/compare.mjs'
import { rankWithTies } from '../src/evaluation.mjs'

const member = (id, value, more = {}) => ({ id, value, benchmark: 'standard', category: 'P1.01', left_at: null, ...more })
const hundred = Array.from({ length: 100 }, (_, i) => member(`J${i}`, i + 1)), byId = rows => new Map(rows.map(r => [r.id, r]))

test('quartiles and zones follow the published limits, boundaries included', () => {
  const r = byId(rankEdition(hundred))
  assert.deepEqual([r.get('J99').rank, r.get('J99').percentile, r.get('J99').quartile, r.get('J99').zone], [1, 99.5, 'Q1', 1])
  assert.equal(r.get('J75').quartile, 'Q1'); assert.equal(r.get('J74').quartile, 'Q2')
  assert.equal(r.get('J95').zone, 1); assert.equal(r.get('J94').zone, 2)
})

test('tied journals share everything and are never split to fill a quartile', () => {
  const r = rankEdition(hundred.map((j, i) => (i >= 70 && i < 80 ? { ...j, value: 75 } : j))).slice(70, 80)
  assert.equal(new Set(r.map(x => JSON.stringify([x.rank, x.percentile, x.quartile, x.zone]))).size, 1)
  assert.equal(r[0].tied, 9)
})

test('a category that is too small or cannot separate its journals gives no rank, and the reason', () => {
  assert.equal(categoryHold(Array(19).fill(0).map((_, i) => i)), 'category_under_20')
  assert.equal(categoryHold(hundred.map((j, i) => (i < 25 ? 0 : j.value))), null)
  assert.equal(categoryHold(hundred.map((j, i) => (i < 26 ? 0 : j.value))), 'category_not_separable')
  // Values that rank as tied are one group here too.
  assert.equal(categoryHold(Array.from({ length: 20 }, (_, i) => i * 1e-11)), 'category_not_separable')
  const r = rankEdition(hundred.map((j, i) => (i < 26 ? { ...j, value: 0 } : j)))
  assert.ok(r.every(x => x.status === 'not_ranked' && x.reason === 'category_not_separable' && x.rank == null && x.quartile == null))
})

test('zones need 50 journals, are provisional from 30, and a provisional journal has none but still counts', () => {
  const of = n => rankEdition(hundred.slice(0, n))[0]
  assert.deepEqual([of(20).zone_status, of(30).zone_status, of(50).zone_status], [null, 'provisional', 'standard'])
  const r = rankEdition(hundred.map((j, i) => (i === 99 ? { ...j, benchmark: 'provisional' } : j)))
  assert.deepEqual([r[99].rank, r[99].quartile, r[99].zone, r[98].rank], [1, 'Q1', null, 2])
})

test('the percentile of a journal placed in a category is the one it would have as a member', () => {
  const values = [0, 0, 1, 2, 2, 2, 5], sorted = [...values].sort((a, b) => a - b)
  for (const v of [0, 1.5, 2, 5, 9]) assert.equal(percentileAmong(sorted, v), rankWithTies([...values, v].map((value, id) => ({ id, value }))).get(values.length).percentile)
})

test('a journal without a certain subject gets a quartile only when 90% of its publications agree, and moves nobody', () => {
  const other = hundred.map(j => ({ ...j, id: `K${j.id}`, category: 'P1.02', value: j.value * 2 })), all = [...hundred, ...other]
  const guest = (value, a, b, more) => ({ id: 'G', value, benchmark: null, category: null, left_at: 'subject_uncertain', subjects: [{ category: 'P1.01', share: a }, { category: 'P1.02', share: b }], ...more })
  const place = g => rankEdition([...all, g]).at(-1)
  assert.deepEqual(rankEdition([...all, guest(300, 5, 5)]).slice(0, -1), rankEdition(all))
  assert.deepEqual([place(guest(300, 5, 5)).quartile, place(guest(300, 5, 5)).rank, place(guest(300, 5, 5)).zone], ['Q1', null, null])
  assert.equal(place(guest(80, 5, 5)).quartile, null)
  assert.equal(place(guest(80, 9, 1)).quartile, 'Q1')
  assert.equal(place(guest(80, 89, 11)).quartile, null)
  // Ten publications in one category and five split 70 to 30, with weights as stored.
  assert.equal(place(guest(80, 10 + 5 * Math.fround(0.7), 5 * Math.fround(0.3))).quartile, 'Q1')
  // Publications in a category that gives no ranks do not count as agreement.
  assert.equal(positionOf(300, [{ category: 'P1.01', share: 8 }, { category: 'P2.06', share: 2 }], new Map([['P1.01', [1, 2, 3]]])).quartile, null)
  // One left out for its data is not placed, whatever its subject.
  assert.equal(place(guest(300, 5, 5, { left_at: 'too_few_items' })).status, 'not_ranked')
})

test('a member without a value stops the run instead of being ranked as 0', () => {
  assert.throws(() => rankEdition([...hundred, member('X', null)]), /without a value/)
})

test('the order of the input changes nothing', () => {
  assert.deepEqual(byId(rankEdition([...hundred].reverse())), new Map([...byId(rankEdition(hundred))].reverse()))
})

test('resampling repeats exactly, and is certain where publications do not differ', () => {
  const js = Array.from({ length: 40 }, (_, i) => ({ id: `J${i}`, category: 'P1.01', quartile: ['Q4', 'Q3', 'Q2', 'Q1'][Math.floor(i / 10)], from: i * 10, to: i * 10 + 10 }))
  const same = Float64Array.from({ length: 400 }, (_, i) => Math.floor(i / 10)), a = resampleRanks(js, same, { draws: 20 })
  assert.ok([...a.values()].every(r => r.held === 1 && r.range[0] === r.range[1]))
  const mixed = same.map((v, i) => v + (i % 10) * 3), b = resampleRanks(js, mixed, { draws: 50 })
  assert.deepEqual(b, resampleRanks(js, mixed, { draws: 50 }))
  assert.ok(b.get('J20').range[0] < b.get('J20').range[1])
  const below = generator(3), seen = new Set(Array.from({ length: 1000 }, () => below(10)))
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
})

test('comparison counts kept quartiles and zones and the way journals moved', () => {
  const c = compare(new Map([['a', 90], ['b', 60], ['c', 10], ['gone', 5]]), new Map([['a', 74], ['b', 60], ['c', 80]]), { matrices: true })
  assert.deepEqual([c.journals, c.same_quartile, c.two_or_more_quartiles, c.same_zone], [3, 0.333, 0.333, 0.333])
  assert.deepEqual([c.quartiles.Q1.Q2, c.quartiles.Q4.Q1, c.zones[2][3]], [1, 1, 1])
  const z = compare(new Map([['a', 90], ['b', 60]]), new Map([['a', 74], ['b', 60]]), { zoned: new Set(['b']), matrices: true })
  assert.deepEqual([z.same_quartile, z.with_zone, z.same_zone, z.zones[2][3]], [0.5, 1, 1, 0])
  assert.deepEqual(migration([[1, 2]], v => v, [1, 2]), { 1: { 1: 0, 2: 1 }, 2: { 1: 0, 2: 0 } })
})
