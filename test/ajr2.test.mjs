import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openDuck } from '../scripts/graph/duck.mjs'
import { CITATION_SHARE, frequencyMonths, ITEMS, STATEMENT_ITEMS } from '../src/ajr2/definitions.mjs'
import { eligibleSql, historySql, monthsTo, windowsSql } from '../src/ajr2/journal-sql.mjs'
import { evenness, percentileIn, rateEarly, rateMature, scheduleValue } from '../src/ajr2/score.mjs'
import { classifyStage } from '../src/ajr2/stage.mjs'
import { CRITERION_BY_ID } from '../src/pqf2/criteria.mjs'

const old = { months: 200, months_since_last: 1, active_years: 5, window_items: 80, citation_measured: true }
const stated = status => Object.fromEntries(STATEMENT_ITEMS.map(i => [i.id, status]).concat([['PQF2-RG-1', status]]))
const journal = (more = {}) => ({
  statuses: stated('verified'), category: 'P3.02', frequency: 'Quarterly', schedule: { expected: 12, met: 12 }, year_only: false, inventory_confirmed: true,
  continuity: { windows: 3, active: 3 }, yearly: [40, 40, 40, 40, 40], items: 120, months: 40, citation: { percentile: 50, low: 45, high: 55, provisional: false }, ...more,
})

test('age alone does not make a journal mature, and the reason is given', () => {
  assert.deepEqual(classifyStage(old), { stage: 'mature', model: 'AJR-M', reasons: [] })
  assert.deepEqual(classifyStage({ ...old, months: 59 }), { stage: 'early_stage', model: 'AJR-E', reasons: [] })
  assert.equal(classifyStage({ ...old, months: 60 }).stage, 'mature')
  assert.equal(classifyStage({ ...old, months: 11 }).model, null)
  assert.deepEqual(classifyStage({ ...old, window_items: 29, active_years: 4, citation_measured: false }), { stage: 'transition', model: 'AJR-E', reasons: ['years_without_items', 'few_items', 'citations_not_measured'] })
  assert.equal(classifyStage({ ...old, months: null }).stage, 'unknown')
})

test('a mature journal leaves the stage only below the lower limits', () => {
  const thin = { ...old, window_items: 20, active_years: 4 }
  assert.equal(classifyStage(thin).stage, 'transition')
  assert.equal(classifyStage(thin, 'mature').stage, 'mature')
  assert.equal(classifyStage({ ...thin, window_items: 19 }, 'mature').stage, 'transition')
})

test('an index that stops is not a journal that stops', () => {
  assert.deepEqual(classifyStage({ ...old, months_since_last: 24 }), { stage: 'unobserved', model: null, reasons: ['no_recent_item_in_the_index'] })
})

test('every item names a criterion of PQF 2.0 or a measure of the inventory', () => {
  for (const i of ITEMS) if (i.id.startsWith('PQF2-')) assert.ok(CRITERION_BY_ID[i.id], i.id)
  assert.ok(!ITEMS.some(i => i.id === 'PQF2-MD-2'), 'a persistent identifier earns no points')
})

test('totals worked by hand', () => {
  assert.equal(rateEarly(journal()).total, 100)
  // 13 of 51 points of AJR-E are governance; the reviewers' guide is 2 of them.
  const r = rateEarly(journal({ statuses: { ...stated('verified'), 'PQF2-PR-2': 'no_public_evidence' } }))
  assert.equal(r.total, Number((100 * 49 / 51).toFixed(2)))
  assert.equal(r.parts.governance.score, Number((100 * 11 / 13).toFixed(2)))
  assert.equal(rateMature(journal()).total, CITATION_SHARE * 0.5 + 65)
})

test('what could not be read is not a zero: it lowers the coverage', () => {
  const some = { ...stated('verified'), 'PQF2-PR-1': 'pending_verification', 'PQF2-PE-1': 'pending_verification', 'PQF2-EG-2': 'pending_verification', 'PQF2-CR-1': 'pending_verification' }
  const r = rateEarly(journal({ statuses: some }))
  assert.equal(r.total, 100)
  assert.equal(r.coverage, Number((100 * 38 / 51).toFixed(2)))
  assert.equal(r.status, 'PROVISIONAL')
  const none = rateEarly(journal({ statuses: stated('pending_verification') }))
  assert.equal(none.status, 'INSUFFICIENT_DATA')
  assert.equal(none.total, null)
  assert.ok(none.reasons.includes('governance_not_measured'))
})

test('no AJR-M total without a citation measurement, and AJR-E never uses one', () => {
  const r = rateMature(journal({ citation: null }))
  assert.equal(r.total, null)
  assert.deepEqual(r.reasons, ['citation_not_measured', 'coverage'])
  assert.equal(rateEarly(journal({ citation: null })).total, rateEarly(journal()).total)
  assert.equal(rateMature(journal({ citation: { percentile: 50, low: 40, high: 60, provisional: true } })).status, 'PROVISIONAL')
})

test('gaps in the output count only where Crossref confirms the inventory', () => {
  const gap = { continuity: { windows: 4, active: 2 }, schedule: { expected: 12, met: 3 }, yearly: [40, 0, 40, 0, 40] }
  assert.deepEqual([rateMature(journal(gap)).items.continuity, rateMature(journal(gap)).items.schedule], [0.5, 0])
  const open = rateMature(journal({ ...gap, inventory_confirmed: false }))
  assert.deepEqual([open.items.continuity, open.items.schedule, open.items.evenness], [null, null, null])
  assert.equal(open.status, 'INSUFFICIENT_DATA')
  assert.equal(rateMature(journal({ inventory_confirmed: false })).items.continuity, 1)
})

test('small and young journals are marked, not marked down', () => {
  const r = rateEarly(journal({ items: 12, months: 14 }))
  assert.equal(r.total, 100)
  assert.equal(r.status, 'PROVISIONAL')
  assert.deepEqual(r.reasons, ['small_sample', 'short_history'])
  assert.equal(rateEarly(journal({ items: 9 })).total, null)
})

test('a schedule is checked only where one is promised and the months are known', () => {
  assert.equal(rateEarly(journal({ frequency: 'Continuous', schedule: null })).items.schedule, 'not_applicable')
  assert.equal(rateEarly(journal({ year_only: true })).items.schedule, null)
  assert.equal(rateEarly(journal({ frequency: null, schedule: null })).items.schedule, null)
  assert.deepEqual([scheduleValue({ expected: 10, met: 9 }), scheduleValue({ expected: 4, met: 3 }), scheduleValue({ expected: 10, met: 6 }), scheduleValue({ expected: 10, met: 5 }), scheduleValue({ expected: 0, met: 0 })], [1, 0.8, 0.4, 0, null])
  assert.deepEqual(['Biannual', 'Continuous', '', 'whenever'].map(frequencyMonths), [6, 'none', null, null])
})

test('the ethics statement for human and animal research applies by field', () => {
  const without = { ...stated('verified'), 'PQF2-RI-2': 'no_public_evidence' }
  assert.equal(rateEarly(journal({ statuses: without })).items['PQF2-RI-2'], 0)
  assert.equal(rateEarly(journal({ statuses: without, category: 'P6.01' })).items['PQF2-RI-2'], 'not_applicable')
  assert.equal(rateEarly(journal({ statuses: without, category: null })).items['PQF2-RI-2'], null)
})

test('evenness: chance and steady growth cost nothing, swings do', () => {
  assert.equal(evenness([10, 12, 9, 11, 10]), 1)
  assert.equal(evenness([100, 200, 300, 400, 500]), 1)
  assert.ok(evenness([500, 400, 300, 200, 100]) < 0.6)
  assert.ok(evenness([10, 90, 10, 90, 10]) < 0.2)
  assert.equal(evenness([0, 0, 0, 0, 0]), null)
})

test('the range follows the known error of the site check and the PNCI interval', () => {
  const r = rateMature(journal({ citation: { percentile: 50, low: 10, high: 90, provisional: false } })), narrow = rateMature(journal())
  assert.ok(r.range[0] < narrow.range[0])
  assert.ok(narrow.range[0] < narrow.total && narrow.total <= narrow.range[1])
})

test('percentiles agree with the Citation Ranking, ties included', async () => {
  const { percentileMidrank } = await import('../src/quartile-tracks.mjs')
  const values = [1, 2, 2, 2, 5, 7, 7, 9], expected = percentileMidrank(values.map((value, i) => ({ id: String(i), value })))
  for (const r of expected) assert.equal(Number(percentileIn(values, r.value).toFixed(2)), r.percentile)
})

test('history and windows from the inventory', async () => {
  const db = await openDuck()
  const rows = [
    [1, '1950-01-01'], ...['2023-10-01', '2024-01-01', '2024-06-15', '2026-09-30', '2026-10-01'].map(d => [1, d]), // one misdated record, one after the cut-off
    [2, '2025-10-02'], [2, '2026-09-01'], [2, '2026-08-31'],
  ]
  await db.run(`CREATE TABLE works AS SELECT * FROM (VALUES ${rows.map(([j, d], w) => `(${j}, ${w}, year(DATE '${d}'), DATE '${d}', 'article', false)`).join(', ')}, (1, 98, 2025, DATE '2025-05-05', 'editorial', false), (1, 99, 2025, DATE '2025-05-05', 'article', true)) t(j, w, y, d, ty, duplicate)`)
  await db.run('CREATE TABLE journals AS SELECT DISTINCT j FROM works')
  await db.run(`CREATE TABLE items AS ${eligibleSql('works', 'journals', '2026-09-30')}`)
  await db.run(`CREATE TABLE history AS ${historySql('items', '2026-09-30')}`)
  await db.run('CREATE TABLE sizes AS SELECT j, 12 AS size FROM history')
  const h = await db.rows(`SELECT j, start::VARCHAR AS start, first::VARCHAR AS first, items, yearly::VARCHAR AS yearly, ${monthsTo('start', '2026-09-30')}::INTEGER AS months FROM history ORDER BY j`)
  assert.deepEqual(h, [
    { j: 1, start: '2023-10-01', first: '1950-01-01', items: 5, yearly: '[0, 0, 1, 2, 0]', months: 36 },
    { j: 2, start: '2025-10-02', first: '2025-10-02', items: 3, yearly: '[0, 0, 0, 0, 1]', months: 11 },
  ])
  assert.deepEqual((await db.rows(windowsSql('items', 'history', 'sizes', '2026-09-30'))).sort((x, y) => x.j - y.j), [{ j: 1, windows: 3, active: 2 }, { j: 2, windows: 0, active: 0 }])
})
