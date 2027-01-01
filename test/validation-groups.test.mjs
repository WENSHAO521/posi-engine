import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adjusted, between, clusterIndex, clusterRanges, foldSmall, solve, standardized } from '../src/validation/groups.mjs'

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`)
// Language A has more large journals. Large adds 20, language B takes away 5.
const rows = [['A', 'large', 30], ['A', 'small', 10], ['B', 'large', 10], ['B', 'small', 30]].flatMap(([lang, size, n]) => Array.from({ length: n }, () => ({ lang, size, v: 50 + (size === 'large' ? 20 : 0) - (lang === 'B' ? 5 : 0) })))

test('holding size still leaves only the part that belongs to the language', () => {
  const raw = adjusted(rows, r => r.v, { lang: r => r.lang }), both = adjusted(rows, r => r.v, { lang: r => r.lang, size: r => r.size })
  near(raw.effects.lang.A - raw.effects.lang.B, 15)
  near(both.effects.lang.A - both.effects.lang.B, 5)
  near(both.effects.size.large - both.effects.size.small, 20)
  near(both.explained, 1)
  near(rows.reduce((s, r) => s + both.effects.lang[r.lang], 0), 0, 1e-6)
})

test('weights count a row as often as they say, and zero leaves it out', () => {
  const list = [{ g: 'a', v: 1 }, { g: 'a', v: 4 }, { g: 'b', v: 9 }, { g: 'c', v: 100 }], e = adjusted(list, r => r.v, { g: r => r.g }, { weights: [2, 1, 1, 0] }).effects.g
  near(e.b - e.a, 9 - 2); assert.equal('c' in e, false)
})

test('groupings that cannot be told apart are refused and not guessed', () => {
  assert.throws(() => adjusted(rows, r => r.v, { a: r => r.lang, b: r => `${r.lang}!` }), /depends/)
  assert.deepEqual([...solve([Float64Array.of(4, 0), Float64Array.of(2, 3)], [8, 7])].map(x => Math.round(x * 1e6) / 1e6), [1.25, 1.5])
})

test('share between groups is 1 when groups are all there is, 0 when they do not differ', () => {
  near(between([{ g: 1, v: 1 }, { g: 1, v: 1 }, { g: 2, v: 3 }], r => r.v, r => r.g), 1)
  near(between([{ g: 1, v: 1 }, { g: 1, v: 3 }, { g: 2, v: 1 }, { g: 2, v: 3 }], r => r.v, r => r.g), 0)
})

test('journals of one publisher are drawn together; one without a publisher stands alone', () => {
  const c = clusterIndex([{ p: 'x' }, { p: 'x' }, { p: null }, { p: null }], r => r.p)
  assert.deepEqual([[...c.index], c.count], [[0, 0, 1, 2], 3])
  const r = clusterRanges(c, w => { assert.equal(w[0], w[1]); return { n: w[0] } }, { draws: 200 })
  assert.ok(r.n[0] === 0 && r.n[1] >= 2)
})

test('small groups are folded, and a rate is set against the strata of its own members', () => {
  const list = [...Array(3).fill({ k: 'a' }), { k: 'b' }], f = foldSmall(list, r => r.k, 2)
  assert.deepEqual(list.map(f), ['a', 'a', 'a', 'other'])
  const s = standardized([{ g: 1, s: 1, t: true }, { g: 2, s: 1, t: false }, { g: 2, s: 2, t: false }], r => r.t, r => r.g, r => r.s)
  assert.deepEqual([s[1].expected, s[2].expected, s[2].rate], [0.5, 0.25, 0])
})
