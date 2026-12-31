import { test } from 'node:test'
import assert from 'node:assert/strict'
import { REGISTRY, assertUse, checkUse, registryFindings } from '../src/sources/registry.mjs'
import { createSourceClient } from '../src/sources/client.mjs'
import { fromCrossrefWork, fromEuropePmc, fromOpenAlexWork, openCitationsEdges, resolveAgencies } from '../src/sources/adapters.mjs'

test('the registry is complete and consistent', () => {
  assert.deepEqual(registryFindings(), [])
})

test('terms are enforced: disabled, planned, pending and totals-only sources are refused', () => {
  for (const [id, use] of [['jstage', 'lookup'], ['kci', 'edges'], ['openaire', 'lookup'], ['jalc', 'bulk'], ['opencitations', 'redistribute'], ['europe_pmc', 'store'], ['crossref', 'edges'], ['openalex_api', 'bulk']]) {
    assert.equal(checkUse(id, use).allowed, false, `${id} ${use}`)
    assert.throws(() => assertUse(id, use), /refused/)
  }
  assertUse('openalex_snapshot', 'bulk', 'store', 'redistribute', 'edges')
  assert.throws(() => createSourceClient('jstage'), /refused/)
  assert.throws(() => checkUse('nowhere', 'lookup'), /unknown data source/)
})

const reply = (status, body, headers = {}) => ({ ok: status < 300, status, json: async () => body, headers: { get: k => headers[k] ?? null } })
function client(answers, opts = {}) {
  let t = 1_000_000
  const calls = [], slept = []
  const c = createSourceClient('crossref', {
    fetchImpl: async url => { calls.push(url); const a = answers.length > 1 ? answers.shift() : answers[0]; if (a instanceof Error) throw a; return a },
    sleep: async ms => { slept.push(ms); t += ms }, now: () => t, minIntervalMs: 100, ...opts,
  })
  return { c, calls, slept, advance: ms => { t += ms } }
}

test('the client retries, honours Retry-After and records provenance', async () => {
  const { c, calls, slept } = client([reply(429, null, { 'retry-after': '3' }), reply(200, { a: 1 })])
  const r = await c.get('https://x/1')
  assert.equal(r.ok, true)
  assert.deepEqual(r.body, { a: 1 })
  assert.equal(r.provenance.source, 'crossref')
  assert.equal(calls.length, 2)
  assert.ok(slept.includes(3000))
  await c.get('https://x/1')
  assert.equal(calls.length, 2) // cached
})

test('an outage gives the last good answer marked stale, or no value, and never an empty success', async () => {
  const { c, calls, advance } = client([reply(200, { n: 5 }), reply(503)], { maxAttempts: 1, cacheMs: 1000, breakAfter: 2, breakMs: 60_000 })
  await c.get('https://x/1')
  advance(5000)
  const stale = await c.get('https://x/1')
  assert.deepEqual([stale.stale, stale.body.n], [true, 5])
  const none = await c.get('https://x/2')
  assert.deepEqual([none.ok, none.state, none.body], [false, 'SOURCE_UNAVAILABLE', null])
  const before = calls.length
  assert.equal((await c.get('https://x/3')).error, 'circuit open')
  assert.equal(calls.length, before)
  advance(61_000)
  await c.get('https://x/3')
  assert.equal(calls.length, before + 1)
})

test('404 is an answer: not indexed, not retried, not a failure of the source', async () => {
  const { c, calls } = client([reply(404)])
  assert.equal((await c.get('https://x/1')).state, 'NOT_INDEXED')
  assert.equal(calls.length, 1)
  assert.equal(c.stats.failures, 0)
})

test('registration agencies come from doi.org; a failed lookup is not an unregistered DOI', async () => {
  // Answer read from https://doi.org/ra/ on 2026-12-31.
  const body = [{ DOI: '10.1038/nature12373', RA: 'Crossref' }, { DOI: '10.5281/zenodo.1234', status: 'DOI does not exist' }, { DOI: '10.11501/3140078', RA: 'JaLC' }]
  const ok = await resolveAgencies(body.map(b => b.DOI), { get: async () => ({ ok: true, body }) })
  assert.deepEqual(ok.get('10.11501/3140078'), { status: 'resolved', agency: 'JaLC' })
  assert.equal(ok.get('10.5281/zenodo.1234').status, 'doi_not_registered')
  const down = await resolveAgencies(['10.1038/nature12373'], { get: async () => ({ ok: false, body: null }) })
  assert.deepEqual(down.get('10.1038/nature12373'), { status: 'source_unavailable', agency: null })
})

test('OpenCitations edges keep every identifier of both works', async () => {
  // Answer read from the Index API on 2026-12-31, first record.
  const body = [{ oci: '06190834283-06101389277', citing: 'omid:br/06190834283 doi:10.1186/1756-8722-6-59 pmid:23958373 openalex:W2120377900', cited: 'omid:br/06101389277 doi:10.1124/dmd.111.040840 pmid:21742900 openalex:W2062199715', creation: '2013-08-19' }]
  const r = await openCitationsEdges('10.1186/1756-8722-6-59', 'references', { get: async () => ({ ok: true, body }) })
  assert.deepEqual(r.edges[0].cited, { omid: ['br/06101389277'], doi: ['10.1124/dmd.111.040840'], pmid: ['21742900'], openalex: ['W2062199715'] })
  assert.equal((await openCitationsEdges('10.1/x', 'references', { get: async () => ({ ok: false }) })).edges, null)
})

test('three sources give one shape', () => {
  const c = fromCrossrefWork({ DOI: '10.1/X', title: ['T'], author: [{ family: 'Kim', ORCID: 'https://orcid.org/0000-0002-1825-0097' }], published: { 'date-parts': [[2024, 1]] }, ISSN: ['12345678'], page: '12-19' })
  const o = fromOpenAlexWork({ id: 'https://openalex.org/W1', title: 'T', authorships: [{ raw_author_name: 'A. Kim', author: {} }], publication_year: 2024, primary_location: { source: { issn_l: '1234-5678', issn: ['1234-5678'] } }, biblio: { first_page: '12' } })
  const e = fromEuropePmc({ title: 'T', authorList: { author: [{ lastName: 'Kim', fullName: 'Kim A' }] }, pubYear: '2024', journalInfo: { journal: { issn: '1234-5678' } }, pageInfo: '12-19' })
  for (const r of [c, o, e]) assert.deepEqual([r.title, r.year, r.issns, r.page], ['T', 2024, ['1234-5678'], '12'])
  assert.equal(c.authors[0].orcid, '0000-0002-1825-0097')
})
