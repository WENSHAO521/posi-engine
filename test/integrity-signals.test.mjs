import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openDuck } from '../scripts/graph/duck.mjs'
import { agesSql, citedSql, citingSql, focusSql, otherReferencesSql, outputSql, pairsSql, receivedSql, relationsSql, sourcesSql, topItemsSql } from '../src/integrity/flows-sql.mjs'
import { assess, quantile, riseOf, shareAtLeast, usualByCategory, windowFocused } from '../src/integrity/signals.mjs'

const row = (more = {}) => ({ j: 1, category: null, items: 50, citations: 100, self: 5, one_source: 0, bulk: 0, top_item: 5, squares: 400, works: 20, works_with_references: 20, sources: [], prior: null, ...more })
const usual = new Map([[null, { self: 0.3, change: 1 }]])
const source = (more = {}) => ({ j: 2, citations: 30, works: 20, expected: 0.01, back: 0, source_citations: 200, prior: 30, references: 1, references_before: 1, ...more })
const names = a => a.signals.map(s => s.signal)

test('a share is judged by the lower end of its interval, so a few citations are not enough', () => {
  assert.ok(Math.abs(shareAtLeast(50, 100) - 0.4038) < 1e-4)
  assert.equal(shareAtLeast(0, 0), 0)
  assert.deepEqual(names(assess(row({ self: 40 }), usual)), ['self_citation'])
  assert.deepEqual(names(assess(row({ citations: 20, self: 8 }), usual)), []) // the same 40%
})

test('too little to judge is not a clean result, and neither are missing reference lists', () => {
  assert.deepEqual(assess(row({ citations: 19 }), usual), { status: 'NOT_ASSESSED', priority: null, reasons: ['few_citations'], signals: [], rise: null })
  assert.deepEqual(assess(row({ items: 9 }), usual).reasons, ['few_items'])
  assert.deepEqual(assess(row({ self: 0, works_with_references: 9 }), usual).reasons, ['self_citation_not_observable'])
  assert.deepEqual(assess(row({ self: 0, works: 0, works_with_references: 0 }), usual).reasons, ['self_citation_not_observable'])
  assert.deepEqual(assess(row(), usual), { status: 'NO_SIGNAL', priority: null, reasons: [], signals: [], rise: null })
})

test('what is usual comes from the category, within fixed ends, and small categories use all journals', () => {
  const many = (category, self, n = 60) => Array.from({ length: n }, () => row({ category, self }))
  const u = usualByCategory([...many('A', 40), ...many('B', 5), ...many('C', 90), ...many('D', 45, 10)])
  assert.equal(u.get('A').self, 0.4)
  assert.equal(u.get('B').self, 0.3)
  assert.equal(u.get('C').self, 0.5) // a category full of self-citation does not excuse it
  assert.equal(u.get('D').self, u.get(null).self)
  assert.equal(quantile([], 0.5), null)
  assert.equal(quantile([3, 1, 2], 0.5), 2)
})

test('one journal giving much of the citations, and the same in both directions', () => {
  assert.deepEqual(names(assess(row({ sources: [source()] }), usual)), ['concentrated_source'])
  assert.deepEqual(names(assess(row({ sources: [source({ citations: 20 })] }), usual)), []) // 20%, but it could be under 15%
  assert.deepEqual(names(assess(row({ sources: [source({ expected: 0.1 })] }), usual)), []) // gives the whole category a tenth
  assert.deepEqual(names(assess(row({ sources: [source({ citations: 20, back: 40 })] }), usual)), ['reciprocal_citation'])
  assert.deepEqual(names(assess(row({ sources: [source({ citations: 14, back: 40 })] }), usual)), [])
})

test('priority: citations aimed at the two counted years, by a real difference', () => {
  assert.equal(windowFocused([30, 30], [50, 100]), true)
  assert.equal(windowFocused([15, 30], [50, 100]), false)
  assert.equal(windowFocused([5500, 10000], [50000, 100000]), false) // beyond chance, but small
  assert.equal(windowFocused([], []), null)
  assert.equal(windowFocused([0, 0], [5, 9]), null)
  assert.equal(windowFocused([5, 5], [9, 9]), false)
  assert.equal(assess(row({ self: 60, self_ages: [60, 60], other_ages: [40, 80] }), usual).priority, 'high')
  assert.equal(assess(row({ sources: [source(), source({ j: 3 })] }), usual).priority, 'normal') // two sources are one kind of signal
  assert.equal(assess(row({ self: 60, sources: [source()] }), usual).priority, 'high')
  assert.equal(assess(row({ self: 60, self_ages: [60, 120], other_ages: [40, 80] }), usual).priority, 'normal')
})

test('a rise is flagged only with a narrow origin', () => {
  const before = row({ citations: 30, self: 2, squares: 60 }), now = more => row({ prior: before, ...more })
  assert.equal(riseOf(now({ top_item: 5 }), { change: 1 }).origin, 'broad')
  assert.deepEqual(names(assess(now({}), usual)), [])
  assert.equal(riseOf(now({ self: 45 }), { change: 1 }).origin, 'self_citation')
  assert.ok(names(assess(now({ self: 45 }), usual)).includes('sudden_rise'))
  assert.equal(riseOf(now({ sources: [source({ citations: 45, prior: 0 })] }), { change: 1 }).origin, 'one_source')
  // The largest source is not the one that rose.
  assert.equal(riseOf(row({ citations: 220, squares: 1200, prior: row({ squares: 300 }), sources: [source({ citations: 90, prior: 90 }), source({ j: 3, citations: 80, prior: 0 })] }), { change: 1 }).origin, 'one_source')
  assert.equal(riseOf(now({ bulk: 40 }), { change: 1 }).origin, 'few_citing_works')
  assert.equal(riseOf(now({ top_item: 50 }), { change: 1 }).origin, 'one_item')
  assert.deepEqual(names(assess(now({ top_item: 50 }), usual)), [])
})

test('a rise is not one when the category rose as well, when chance explains it, or when references became visible', () => {
  const before = row({ citations: 30, self: 2, squares: 60 }), now = row({ prior: before, self: 45 })
  assert.equal(riseOf(now, { change: 2 }), null)
  assert.equal(riseOf({ ...now, squares: 9000 }, { change: 1 }), null)
  assert.equal(riseOf({ ...now, prior: { ...before, citations: 9 } }, { change: 1 }), null)
  assert.equal(riseOf(row(), { change: 1 }), null)
  // The raw rate halved while the category fell to a fifth: what fell is not the origin of a rise.
  assert.equal(riseOf(row({ citations: 100, self: 10, squares: 300, prior: row({ citations: 200, self: 100, squares: 1000 }) }), { change: 0.2 }).origin, 'broad')
  const hidden = { ...now, prior: { ...before, works_with_references: 0 } }
  assert.equal(riseOf(hidden, { change: 1 }).origin, 'references_became_visible')
  assert.ok(!names(assess(hidden, usual)).includes('sudden_rise'))
})

test('the SQL counts what it should: windows, retraction, duplicates, records, types and sources', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'integrity-')), db = await openDuck({ tmp: dir })
  try {
    const works = [
      // cited items of journal 1
      [11, 1, 2023, 'article', true, false, false, 0], [12, 1, 2024, 'data-paper', false, false, false, 0], [13, 1, 2024, 'article', true, true, false, 0],
      [14, 1, 2024, 'article', true, false, true, 0], [15, 1, 2021, 'article', true, false, false, 0], [16, 1, 2024, 'editorial', false, false, false, 0],
      // citing works: 21 and 22 of journal 2, 23 retracted, 17 of journal 1 itself
      [21, 2, 2025, 'article', true, false, false, 9], [22, 2, 2025, 'review', true, false, false, 0], [23, 2, 2025, 'article', true, true, false, 5], [17, 1, 2025, 'article', true, false, false, 0],
      [24, 2, 2025, 'article', true, false, false, 0], [26, 2, 2025, 'article', true, false, false, 1], [25, 2, 2025, 'article', true, false, false, 0], [18, 1, 1990, 'editorial', false, false, false, 0],
    ].map(([w, j, y, ty, eligible, retracted, duplicate, refs]) => `(${w}, ${j}, ${y}, '${ty}', ${eligible}, ${retracted}, ${duplicate}, ${refs}, '10.1/${w}', DATE '${y}-${w === 26 ? '02' : '07'}-01', ${retracted && w === 13 ? "DATE '2025-03-01'" : 'NULL::DATE'})`)
    await db.run(`CREATE TABLE works AS SELECT * FROM (VALUES ${works.join(', ')}) t(w, j, y, ty, eligible, retracted, duplicate, refs, doi, d, back_on)`)
    // citing, cited, sources, record
    await db.run(`CREATE TABLE edges AS SELECT * FROM (VALUES (21, 11, 1, false), (21, 12, 3, false), (22, 11, 3, false), (23, 11, 3, false), (17, 11, 3, false), (21, 13, 3, false), (21, 14, 3, false), (21, 15, 3, false), (21, 16, 3, false), (22, 12, 3, true), (25, 18, 2, false), (26, 13, 3, false)) t(citing, cited, src, rec)`)
    await db.run(`CREATE TABLE rel AS ${relationsSql('edges', `(${citingSql('works', [2021, 2025])})`, `(${citedSql('works', 0, 1)})`)}`)
    assert.equal((await db.one('SELECT count(*) AS n FROM rel')).n, 6) // 26 cited item 13 before it was taken back, 21 afterwards
    await db.run(`CREATE TABLE pairs AS ${pairsSql('rel')}`)
    assert.deepEqual(await db.rows('SELECT j, t, cj, n, works, most, one FROM pairs ORDER BY cj'), [{ j: 1, t: 2025, cj: 1, n: 1, works: 1, most: 1, one: 0 }, { j: 1, t: 2025, cj: 2, n: 4, works: 3, most: 2, one: 1 }])
    await db.run(`CREATE TABLE top AS ${topItemsSql('rel')}`)
    await db.run(`CREATE TABLE output AS ${outputSql('works', `(${otherReferencesSql('edges', 'works', [2021, 2025])})`, [2021, 2025])}`)
    await db.run(`CREATE TABLE received AS ${receivedSql('pairs', 'top', 'output')}`)
    // Item 14 is a duplicate and 16 an editorial; the retracted item stays in the denominator.
    assert.deepEqual(await db.one('SELECT items, works, with_references, c, own, top_item, squares FROM received WHERE j = 1 AND t = 2025'), { items: 3, works: 1, with_references: 1, c: 5, own: 1, top_item: 3, squares: 11 })
    // 21 has references by OpenAlex, 22 by the graph alone, 25 there too but only to an old item, 24 none; 23 is retracted.
    assert.deepEqual(await db.one('SELECT works, with_references FROM received WHERE j = 2 AND t = 2025'), { works: 5, with_references: 4 })
    await db.run(`CREATE TABLE journals AS SELECT * FROM (VALUES (1, 'A'), (2, 'A')) t(j, cat)`)
    const s = await db.rows(sourcesSql('pairs', 'received', 'journals', { share: 0.05, least: 3 }))
    assert.deepEqual(s.map(r => [r.j, r.cj, r.n, r.back, r.prior, r.expected]), [[1, 2, 4, 0, 0, null]]) // nobody else in the category is cited
    assert.deepEqual(await db.rows(focusSql('rel', '(SELECT 1 AS j, 2025 AS t, 2 AS cj)')), [{ j: 1, t: 2025, cj: 2, two: 4, four: 5 }])
    assert.deepEqual(await db.rows(`SELECT * FROM (${agesSql('rel')}) ORDER BY age`), [{ j: 1, cy: 2025, age: 1, own: 0, others: 2 }, { j: 1, cy: 2025, age: 2, own: 1, others: 2 }, { j: 1, cy: 2025, age: 4, own: 0, others: 1 }])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
