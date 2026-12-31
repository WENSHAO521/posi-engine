import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasValue, meanInterval, reliability, WINDOWS } from '../src/indicators/definitions.mjs'
import { comparisonGroups, isItem, meanCitations, normalizedImpact } from '../src/indicators/reference.mjs'
import { groupsSql, itemsSql, meanCitationsSql, normalizedImpactSql, normalizedItemsSql, otherPapersSql, subjectItemsSql } from '../src/indicators/indicators-sql.mjs'
import { openDuck } from '../scripts/graph/duck.mjs'

const Y = 2025
const work = (y, cites, more = {}) => ({ j: 1, y, type: 'article', doi: true, retracted: false, duplicate: false, cites, subjects: [['A', 1]], ...more })

test('the windows are those of the brief, and PNCI leaves out the year that cannot be cited yet', () => {
  assert.deepEqual(WINDOWS.pci(Y), { items: [2023, 2024], citing: [2025, 2025] })
  assert.deepEqual(WINDOWS.pcs(Y), { items: [2022, 2025], citing: [2022, 2025] })
  assert.deepEqual(WINDOWS.pnci(Y), { items: [2021, 2024], citing: [2021, 2025] })
})

test('PCI and PCS worked by hand: windows, self-citations, retraction, duplicates and types', () => {
  const works = [
    work(2023, { 2024: { nj: 5, self: 1 }, 2025: { nj: 4, self: 1 } }),
    work(2024, { 2025: { nj: 2, self: 0 }, 2026: { nj: 9, self: 0 } }),
    work(2024, { 2025: { nj: 7, self: 7 } }, { retracted: true }), // stays an item, its citations do not count
    work(2024, { 2025: { nj: 50, self: 0 } }, { duplicate: true }),
    work(2024, { 2025: { nj: 50, self: 0 } }, { type: 'editorial' }),
    work(2024, {}, { type: 'data-paper', doi: false }),
  ]
  assert.deepEqual(meanCitations(works, WINDOWS.pci(Y)), { items: 4, citations: 6, self: 1, value: 1.5, value_ns: 1.25 })
  assert.equal(meanCitations(works, WINDOWS.pcs(Y)).citations, 11)
  assert.equal(meanCitations([], WINDOWS.pcs(Y)).value, null)
})

test('a group without citations is not divided by, and PNCI of the whole comparison population is 1', () => {
  const w = WINDOWS.pnci(Y)
  const works = Array.from({ length: 300 }, (_, i) => work(2023, { 2024: { nj: i % 5, self: 0, n: 1 } }, { j: i % 3, subjects: i % 4 ? [['A', 1]] : [['A', 0.6], ['B', 0.4]] }))
  const groups = comparisonGroups(works, w)
  assert.ok(Math.abs(normalizedImpact(works, groups, w).value - 1) < 1e-9)
  const never = Array.from({ length: 80 }, () => work(2022, {}, { subjects: [['C', 1]] }))
  assert.deepEqual(normalizedImpact(never, comparisonGroups(never, w), w), { items: 80, normalized: 0, value: null })
})

test('reliability: no zero for what cannot be seen, and never "verified"', () => {
  const r = { items: 100, observable: 100, unresolved: 0 }
  assert.deepEqual(reliability(r, 1), { status: 'STANDARD', reasons: [] })
  assert.deepEqual(reliability({ items: 0 }), { status: 'NOT_APPLICABLE', reasons: ['no_eligible_items'] })
  assert.deepEqual(reliability({ ...r, other_papers: 101 }).status, 'NOT_APPLICABLE')
  assert.deepEqual(reliability({ ...r, observable: 90 }).status, 'STANDARD')
  assert.deepEqual(reliability({ ...r, observable: 89 }), { status: 'PROVISIONAL', reasons: ['citations_partly_observable'] })
  assert.deepEqual(reliability({ ...r, observable: 74 }), { status: 'INSUFFICIENT_DATA', reasons: ['citations_not_observable'] })
  assert.equal(reliability({ ...r, items: 19, observable: 19 }).status, 'PROVISIONAL')
  assert.equal(reliability({ ...r, items: 9, observable: 9 }).status, 'INSUFFICIENT_DATA')
  assert.equal(reliability(r, 0.89).status, 'PROVISIONAL')
  assert.equal(reliability(r, 0.49).status, 'INSUFFICIENT_DATA')
  assert.deepEqual(reliability({ ...r, doi_citations: 50, doi_citations_openalex_only: 40 }).reasons, ['citations_from_one_source'])
  assert.equal(reliability({ ...r, doi_citations: 19, doi_citations_openalex_only: 19 }).status, 'STANDARD')
  assert.equal(reliability({ ...r, normalized: 0 }).status, 'INSUFFICIENT_DATA')
  assert.equal(hasValue('INSUFFICIENT_DATA'), false)
})

test('an interval stays above 0, holds the mean and is not given for one item', () => {
  const [lo, hi] = meanInterval(0.5, 2, 25)
  assert.ok(lo > 0 && lo < 0.5 && hi > 0.5)
  assert.equal(meanInterval(1, 1, 1), null)
  assert.equal(meanInterval(0, 0, 50), null)
})

test('the SQL gives what the reference gives, on random works with every special case', async () => {
  let seed = 3
  const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n }
  const types = ['article', 'article', 'article', 'review', 'data-paper', 'editorial', 'conference-paper']
  const works = Array.from({ length: 6000 }, (_, i) => {
    const cites = {}, y = 2020 + rnd(6), doi = rnd(12) > 0 || i % 7 === 0
    for (let c = 2021; c <= 2026; c++) if (rnd(3) === 0) { const nj = rnd(6); cites[c] = { nj, self: rnd(nj + 1), n: nj + rnd(3) } }
    const subjects = [[], [['A', 1]], [['B', 1]], [['A', 0.5], ['C', 0.5]], [['B', 0.5], ['A', 0.25], ['RARE', 0.25]]][rnd(5)]
    return { w: i + 1, j: rnd(12), y, type: types[rnd(types.length)], doi, retracted: rnd(40) === 0, duplicate: rnd(50) === 0, cites, subjects }
  })
  const db = await openDuck(), q = v => (v === null ? 'NULL' : typeof v === 'string' ? `'${v}'` : v)
  const table = (name, columns, rows) => db.run(`CREATE TEMP TABLE ${name} AS SELECT * FROM (VALUES ${rows.map(r => `(${r.map(q).join(', ')})`).join(', ')}) t(${columns})`)
  await table('jw', 'w, j, y, ty, doi, reg, identity, retracted, duplicate', works.map(w => [w.w, w.j, w.y, w.type, w.doi ? '10.1/x' : null, w.doi ? 1 : 0, w.doi ? 'doi' : 'unresolved', w.retracted, w.duplicate]))
  await table('wc', 'w, cy, n, nj, nj_self, n_openalex_only', works.flatMap(w => Object.entries(w.cites).map(([y, c]) => [w.w, y, c.n, c.nj, c.self, 0].map(Number))))
  await table('sub', 'w, cats, weights', works.filter(w => w.subjects.length).map(w => [w.w, w.subjects.map(s => s[0]), w.subjects.map(s => s[1])]).map(([w, c, x]) => [w, { toString: () => `[${c.map(q)}]` }, { toString: () => `[${x}]::FLOAT[]` }]))
  await db.run(`CREATE TEMP TABLE items AS ${itemsSql('jw', 'wc', [2020, Y], [2021, 2026])}`)
  assert.equal((await db.one('SELECT count(*) AS n FROM items')).n, works.filter(isItem).length)

  const own = Map.groupBy(works, w => w.j)
  for (const k of ['pci', 'pci_5yr', 'pcs']) for (const r of await db.rows(meanCitationsSql('items', WINDOWS[k](Y), 2021))) {
    const e = meanCitations(own.get(r.j), WINDOWS[k](Y))
    assert.deepEqual([r.items, r.citations, r.self], [e.items, e.citations, e.self], `${k} of ${r.j}`)
  }
  const w = WINDOWS.pnci(Y), groups = comparisonGroups(works, w)
  await db.run(`CREATE TEMP TABLE si AS ${subjectItemsSql('items', 'sub', w, 2021)}`)
  await db.run('CREATE TEMP TABLE pop AS SELECT DISTINCT j FROM jw')
  await db.run(`CREATE TEMP TABLE g AS ${groupsSql('si', 'pop')}`)
  const population = (await db.one('SELECT count(*) AS n FROM g')).n
  assert.ok(population > 0 && population === groups.size, `${population} groups, ${groups.size} expected`)
  const rows = await db.rows(normalizedImpactSql(`(${normalizedItemsSql('si', 'g')})`))
  assert.equal(rows.length, 12)
  for (const r of rows) {
    const e = normalizedImpact(own.get(r.j), groups, w)
    assert.deepEqual([r.items, r.normalized], [e.items, e.normalized])
    assert.ok(Math.abs(r.value - e.value) < 1e-6, `${r.value} is not ${e.value}`)
  }
  const other = new Map((await db.rows(otherPapersSql('jw', w))).map(r => [r.j, r.other_papers]))
  assert.equal(other.get(3), own.get(3).filter(x => x.type === 'conference-paper' && x.y >= 2021 && x.y <= 2024).length)
})
