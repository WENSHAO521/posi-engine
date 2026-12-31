import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { benchmarkEligibility, categoryUse, EXCLUSIONS } from '../src/benchmark/eligibility.mjs'
import { composition, doiKind, regionOf } from '../src/benchmark/describe.mjs'
import { derive, membershipChanges, snapshotFindings } from '../src/benchmark/snapshot.mjs'
import { reliability } from '../src/indicators/definitions.mjs'

const subject = (over = {}) => ({ status: 'classified', confidence: 'high', primary: 'P1.01', ...over })
const journal = (over = {}) => ({ identity: 'unregistered', in_sources: true, reliability: { status: 'STANDARD', reasons: [] }, publication_years: 4, subject: subject(), ...over })
const withheld = reason => ({ status: 'INSUFFICIENT_DATA', reasons: [reason] })

test('a journal that meets every condition is in the population of its category', () => {
  const e = benchmarkEligibility(journal())
  assert.deepEqual([e.active, e.evaluation_eligible, e.benchmark, e.category, e.left_at], [true, true, 'standard', 'P1.01', null])
})

test('all reasons are kept, in the order of the steps', () => {
  const e = benchmarkEligibility(journal({ identity: 'conflict', reliability: { status: 'INSUFFICIENT_DATA', reasons: ['citations_not_observable', 'few_items'] }, subject: subject({ confidence: 'low' }) }))
  assert.deepEqual(e.exclusions, ['identity_conflict', 'too_few_items', 'citations_not_observable', 'subject_uncertain'])
  assert.equal(e.left_at, 'identity_conflict')
  assert.equal(e.active, false)
})

test('populations are nested: a journal lost at one step is in none after it', () => {
  const at = over => { const e = benchmarkEligibility(journal(over)); return [e.active, e.evaluation_eligible, !!e.benchmark] }
  assert.deepEqual(at({ in_sources: false, reliability: null }), [false, false, false])
  assert.deepEqual(at({ reliability: { status: 'NOT_APPLICABLE', reasons: ['no_eligible_items'] } }), [false, false, false])
  assert.deepEqual(at({ reliability: withheld('few_items') }), [true, false, false])
  assert.deepEqual(at({ subject: subject({ confidence: 'medium' }) }), [true, true, false])
  assert.deepEqual(at({ subject: { status: 'multidisciplinary', confidence: null, primary: null } }), [true, true, false])
})

test('provisional members count, and one publication year makes a member provisional', () => {
  assert.equal(benchmarkEligibility(journal({ reliability: { status: 'PROVISIONAL', reasons: ['few_items'] } })).benchmark, 'provisional')
  assert.deepEqual(benchmarkEligibility(journal({ publication_years: 1 })).provisional, ['one_publication_year'])
  assert.equal(benchmarkEligibility(journal({ subject: subject({ confidence: 'verified' }) })).benchmark, 'standard')
})

test('every reason for which reliability() withholds a value has an exclusion', () => {
  const rows = [{ items: 0 }, { items: 5, observable: 5, unresolved: 0 }, { items: 5, observable: 5, unresolved: 0, other_papers: 9 }, { items: 30, observable: 3, unresolved: 0 }, { items: 30, observable: 30, unresolved: 0, normalized: 0 }]
  const reasons = [...rows.map(r => reliability(r)), reliability({ items: 30, observable: 30, unresolved: 0 }, 0.2)]
  for (const r of reasons) assert.equal(benchmarkEligibility(journal({ reliability: r })).benchmark, null, r.reasons.join())
  assert.throws(() => benchmarkEligibility(journal({ reliability: withheld('something_new') })), /no exclusion is defined/)
})

test('the rules read neither a value or a citation count nor who publishes a journal', () => {
  const only = (o, keys) => new Proxy(o, { get(t, k) { if (!keys.includes(k)) throw new Error(`read "${String(k)}"`); return t[k] }, ownKeys() { throw new Error('copied the whole record') } })
  const j = journal()
  j.reliability = only({ ...j.reliability, value: 9, citations: 100 }, ['status', 'reasons']); j.subject = only(j.subject, ['status', 'confidence', 'primary'])
  assert.equal(benchmarkEligibility(only(j, ['identity', 'in_sources', 'reliability', 'publication_years', 'subject'])).benchmark, 'standard')
})

test('category size decides what may be ranked, at the published limits', () => {
  assert.deepEqual([19, 20, 29, 30, 49, 50].map(categoryUse), ['not_ranked', 'rank_only', 'rank_only', 'rank_and_provisional_zone', 'rank_and_provisional_zone', 'rank_and_zone'])
})

test('descriptions: an unknown country stays unknown, and DOIs are described by who registers most', () => {
  assert.deepEqual([regionOf(null), regionOf('ID'), regionOf('ZZ')], ['unknown', 'South-East Asia', 'other'])
  assert.deepEqual([doiKind({ items: 0 }), doiKind({ items: 10, crossref: 5, other: 0 }), doiKind({ items: 10, crossref: 1, other: 6 }), doiKind({ items: 10, crossref: 1, other: 1 })], ['unknown', 'Crossref', 'other agency', 'mostly without DOI'])
})

const row = (id, over = {}) => ({ corpus_id: id, ...benchmarkEligibility(journal(over)), leading_category: (over.subject ?? subject()).primary, items: 30, citations: 10, core: false, region: 'Africa', country: 'ZA', language: 'en', items_band: '20 to 49', age_band: '5 to 9', publisher_band: '1', doi_kind: 'Crossref', access: 'in DOAJ' })
const names = { 'P1.01': 'Mathematics', 'P1.02': 'Computer science' }
const rows = [...Array.from({ length: 20 }, (_, i) => row(`A${i}`)), row('B', { subject: subject({ primary: 'P1.02' }) }), row('C', { reliability: withheld('few_items') }), row('D', { subject: subject({ confidence: 'low' }) }), row('E', { in_sources: false, reliability: null })]

test('totals: exclusions add up to the journals outside the population, and a small category is not ranked', () => {
  const d = derive(rows, names)
  assert.deepEqual([d.populations.registry, d.populations.active, d.populations.evaluation_eligible, d.populations.benchmark, d.populations.ranking_eligible], [24, 23, 22, 21, 20])
  assert.equal(d.exclusions.reduce((s, e) => s + e.left_here, 0), 24 - 21)
  assert.equal(d.exclusions.length, EXCLUSIONS.length)
  assert.deepEqual(d.categories.map(c => [c.benchmark, c.left_out, c.use]), [[20, 2, 'rank_only'], [1, 0, 'not_ranked']])
  assert.deepEqual(d.categories[0].left_out_for, { data: 1, subject: 1 })
  assert.deepEqual(d.composition.region.Africa, { registry: 24, active: 23, evaluation_eligible: 22, benchmark: 21, standard: 21, rate: 0.913 })
})

test('a stored snapshot that was edited, or does not follow from its journal list, is found out', () => {
  const sha = t => createHash('sha256').update(t).digest('hex'), list = rows.map(r => JSON.stringify(r)).join('\n') + '\n'
  const parts = Object.fromEntries(Object.entries(derive(rows, names)).map(([k, v]) => [`${k}.json`, JSON.stringify(v)]))
  const make = files => ({ ...files, 'manifest.json': JSON.stringify({ snapshot_id: 'GB-1', files: Object.fromEntries(Object.entries(files).map(([k, t]) => [k, sha(t)])), journal_list: { sha256_uncompressed: sha(list) } }) })
  const good = make(parts)
  assert.deepEqual(snapshotFindings('GB-1', good, list), [])
  assert.match(snapshotFindings('GB-1', { ...good, 'populations.json': '{}' })[0], /not the file/)
  assert.match(snapshotFindings('GB-1', { ...good, 'extra.json': '{}' })[0], /not in the manifest/)
  assert.match(snapshotFindings('GB-1', good, list.replace('"A0"', '"Z0"'))[0], /journal list is not/)
  assert.match(snapshotFindings('GB-1', make({ ...parts, 'populations.json': JSON.stringify({ registry: 1 }) }), list)[0], /does not follow/)
  assert.match(snapshotFindings('GB-2', good)[0], /names GB-1/)
})

test('changes between snapshots follow a renamed key, and give the reason a journal left', () => {
  const before = [{ id: 'A0', category: 'P1.01' }, { id: 'old', category: 'P1.02' }, { id: 'B', category: 'P1.02' }, { id: 'C', category: 'P1.01' }, { id: 'lost', category: 'P1.01' }, { id: 'A1', category: 'P1.02' }]
  assert.deepEqual(membershipChanges(before, rows, new Map([['old', 'B']])), { before: 6, stayed: 2, stayed_other_category: 1, left: { too_few_items: 1 }, gone: 1, merged: 1, joined: 18 })
})

test('small groups are added up, never dropped: every breakdown has the totals of the population', () => {
  const list = [...rows, { ...row('F'), country: 'NA' }, { ...row('G'), country: 'BW' }], c = composition(list, r => r.country, { minimum: 5 })
  assert.deepEqual(Object.keys(c), ['ZA', 'groups under 5 active journals'])
  assert.equal(c['groups under 5 active journals'].benchmark, 2)
  assert.equal(Object.values(c).reduce((s, g) => s + g.registry, 0), list.length)
})
