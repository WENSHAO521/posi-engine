import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, dueReviews, reviewReason } from '../scripts/pqf-review.mjs'
import { scoreCoreJournal, withPqf } from '../src/core-pqf.mjs'

const j = (posi_id, evaluated_at, total = 81) => ({ posi_id, title: `Journal | ${posi_id}`, pqf: evaluated_at ? { total, evaluated_at } : null })

test('a review is due a year after the evaluation, listed from --days before', () => {
  const all = [j('B', '2026-10-09'), j('A', '2026-08-11')]
  assert.deepEqual(dueReviews(all, '2027-06-26', 45).map(r => r.journal.posi_id), [])
  assert.deepEqual(dueReviews(all, '2027-06-27', 45).map(r => r.journal.posi_id), ['A'])
  assert.deepEqual(dueReviews(all, '2027-09-01', 45).map(r => [r.journal.posi_id, r.due]), [['A', '2027-08-11'], ['B', '2027-10-09']])
})

test('a journal with no PQF is due at once; a withdrawn one never', () => {
  assert.deepEqual(dueReviews([j('C', null)], '2026-12-23', 45).map(r => r.due), ['2026-12-23'])
  assert.deepEqual(dueReviews([{ ...j('A', '2026-08-11'), collection_status: 'withdrawn' }], '2027-09-01', 45), [])
})

test('an unreadable evaluation date stops the run', () => {
  assert.throws(() => dueReviews([j('A', 'soon')], '2027-01-01', 45), /invalid pqf\.evaluated_at/)
})

test('only a complete, eligible score without a sudden fall is accepted', () => {
  const r = total => ({ scores: { total }, missing: [] })
  assert.equal(reviewReason(r(70), null), null)
  assert.equal(reviewReason(r(76), 86), null)
  assert.match(reviewReason(r(75), 86), /fell by 11/)
  assert.match(reviewReason(r(69), 69), /below 70/)
  assert.match(reviewReason({ scores: null, missing: ['Crossref work'] }, 86), /no answer from: Crossref work/)
})

test('the report is empty when nothing needs an editor', () => {
  assert.equal(buildReport([]), '')
  const row = { journal: j('A', '2026-08-11'), due: '2027-08-11', reason: 'x', result: { scores: null, missing: ['a'] } }
  assert.match(buildReport([row]), /\| A \| Journal \\\| A \| 81 \| — \| — \| 2027-08-11 \| x \|/)
})

const journal = { issn_online: '1234-5678', issn_print: null, website_url: 'https://j.example/', article_count: 5 }
const respond = overrides => async url => {
  const [, value] = Object.entries({
    '/about': [404], '/sitemap.xml': [200, '<urlset>'], '/robots.txt': [200, 'User-agent: *'],
    'api.openalex.org': [200, { results: [{ id: 'S1' }] }], 'rows=1': [200, { message: { items: [{ DOI: '10.1/a' }] } }],
    'crossref.org/works/': [200, { message: { abstract: 'x', license: [{}], 'reference-count': 3, author: [{ ORCID: 'o' }] } }],
    'doi.org': [200], 'opencitations': [200, [{ count: '0' }]],
    'https://j.example': [200, 'Aims and scope. Peer review. Editorial board. APC. Waiver. Open access. CC BY.'],
    ...overrides,
  }).find(([k]) => url.includes(k)) ?? []
  const [status, body] = value
  return { ok: status < 400, status, json: async () => body, text: async () => body }
}
const run = overrides => scoreCoreJournal(journal, { fetchImpl: respond(overrides), wait: async () => {} })

test('scores a journal when every source answers; a missing page is an answer', async () => {
  const { scores, missing } = await run({})
  assert.deepEqual(missing, [])
  assert.deepEqual([scores.jtf, scores.mqf, scores.egf, scores.tdf, scores.cvf, scores.rif, scores.total], [21, 23, 18, 15, 10, 0, 87])
})

test('a rate-limited source or a refused home page gives no score', async () => {
  assert.deepEqual(await run({ 'crossref.org/works/': [429] }), { scores: null, missing: ['Crossref work'] })
  assert.deepEqual(await run({ 'https://j.example': [403] }), { scores: null, missing: ['home page (HTTP 403)'] })
  assert.deepEqual(await run({ 'https://j.example': [404] }), { scores: null, missing: ['home page (HTTP 404)'] })
  assert.deepEqual(await run({ opencitations: [403] }), { scores: null, missing: ['OpenCitations (HTTP 403)'] })
})

test('withPqf writes the figures derived from the score', () => {
  const rec = withPqf(journal, { jtf: 25, mqf: 20, egf: 20, tdf: 8, cvf: 10, rif: 4, total: 87, grade: 'A' }, '2026-12-23')
  assert.deepEqual([rec.pqf.total, rec.metadata_quality_score, rec.transparency_score, rec.indexing_readiness, rec.updated_at], [87, 80, 100, 'A', '2026-12-23T00:00:00Z'])
})
