import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WorkRegistry, mintWorkId, normalizeWorkId, workKeys } from '../src/identity/work-identifiers.mjs'
import { AUTO_MERGE, foldText, matchWorks, textSimilarity } from '../src/identity/work-match.mjs'
import { sourceOverlap, uniteEdges } from '../src/citations/edges.mjs'

test('identifiers are normalised and malformed ones refused', () => {
  assert.equal(normalizeWorkId('doi', 'https://doi.org/10.1000/ABC'), '10.1000/abc')
  assert.equal(normalizeWorkId('doi', 'not a doi'), null)
  assert.equal(normalizeWorkId('pmid', 'https://pubmed.ncbi.nlm.nih.gov/23958373/'), '23958373')
  assert.equal(normalizeWorkId('pmcid', 'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12345'), 'PMC12345')
  assert.equal(normalizeWorkId('openalex', 'https://openalex.org/W12'), 'W12')
  assert.equal(normalizeWorkId('arxiv', 'https://arxiv.org/abs/2408.02321v2'), '2408.02321')
  assert.equal(normalizeWorkId('url', 'https://www.Example.org/a/1/'), 'example.org/a/1')
  assert.throws(() => normalizeWorkId('issn', '1234-5678'), /does not identify a work/)
})

test('a work without a DOI has an id, keeps it when it gains a DOI, and is found by either', () => {
  const r = new WorkRegistry()
  const a = r.resolve({ url: 'https://journal.example/article/9' })
  assert.equal(a.status, 'minted')
  assert.match(a.posi_work_id, /^POSI-W-[0-9a-f]{20}$/)
  const b = r.resolve({ url: 'https://journal.example/article/9', doi: '10.1000/nine' })
  assert.deepEqual(b, { posi_work_id: a.posi_work_id, status: 'existing' })
  assert.equal(r.find('doi', '10.1000/NINE'), a.posi_work_id)
  assert.equal(r.resolve({}).status, 'unresolved')
  assert.equal(mintWorkId('doi:10.1000/x'), mintWorkId('doi:10.1000/x'))
})

test('a record that links two works joins them; two DOIs are a conflict', () => {
  const r = new WorkRegistry()
  const byPmid = r.resolve({ pmid: 5 }).posi_work_id
  const byDoi = r.resolve({ doi: '10.1000/five' }).posi_work_id
  const joined = r.resolve({ doi: '10.1000/five', pmid: 5 }).posi_work_id
  assert.equal(r.current(byPmid), joined)
  assert.equal(r.current(byDoi), joined)
  assert.equal(r.size, 1)
  assert.equal(r.resolve({ doi: '10.1000/other', pmid: 5 }).status, 'conflict')
  assert.equal(r.conflicts.length, 1)
  assert.equal(r.find('doi', '10.1000/other'), null)
  assert.deepEqual(workKeys({ doi: ['10.1000/A', '10.1000/a'] }), ['doi:10.1000/a'])
})

test('a publisher DOI and a repository DOI on one source record are one work', () => {
  // OpenCitations record read on 2026-12-31.
  const r = new WorkRegistry()
  const seen = r.resolve({ openalex: 'W2238136941' }).posi_work_id
  const both = r.resolve({ doi: ['10.1161/circulationaha.115.019071', '10.7892/boris.78987'], pmid: 26762519, openalex: 'W2238136941' })
  assert.deepEqual(both, { posi_work_id: seen, status: 'existing' })
  assert.equal(r.find('doi', '10.7892/boris.78987'), seen)
  assert.equal(r.resolve({ doi: '10.1000/elsewhere', pmid: 26762519 }).status, 'conflict')
})

test('a record without a DOI cannot join two works that have different ones', () => {
  const r = new WorkRegistry()
  r.resolve({ doi: '10.1000/a', pmid: 1 })
  r.resolve({ doi: '10.1000/b', openalex: 'W2' })
  assert.equal(r.resolve({ pmid: 1, openalex: 'W2' }).status, 'conflict')
})

test('text comparison works in every script and keeps marks that matter', () => {
  assert.equal(foldText('Café <i>au</i> LAIT'), 'cafe au lait')
  assert.equal(foldText('ＡＢＣ　論文'), 'abc 論文')
  assert.notEqual(foldText('がく'), foldText('かく'))
  assert.equal(textSimilarity('人工智能与教育', '人工智能與教育') < 1, true)
  assert.equal(textSimilarity('한국 교육의 미래', '한국교육의 미래'), 1)
  assert.equal(textSimilarity('', 'x'), 0)
})

const base = { title: 'Soil carbon under no-till farming in northern plains', authors: [{ family: 'Kim' }], year: 2023, issns: ['1234-5678'], volume: '12', issue: '3', page: '45' }
test('a confident match needs the place as well as the title', () => {
  assert.equal(matchWorks(base, { ...base, authors: [{ name: 'J. Kim' }], year: 2024 }).match, 'high')
  assert.equal(matchWorks({ title: base.title }, { title: base.title }).match, 'low')
  assert.equal(matchWorks(base, { ...base, page: null }).match, 'medium')
  assert.equal(matchWorks(base, { ...base, issns: ['8765-4321'] }).match, 'conflicting')
  assert.equal(matchWorks(base, { ...base, title: null }).match, 'unresolved')
  assert.equal(matchWorks({ ...base, doi: '10.1/a' }, { ...base, doi: '10.1/b' }).match, 'conflicting')
  assert.equal(matchWorks({ ...base, doi: '10.1/a' }, { doi: '10.1/a' }).match, 'exact')
})

test('repeated serial titles are kept apart, and Han names match unspaced ones', () => {
  const editorial = { ...base, title: 'Editorial', authors: [{ family: 'Kim' }] }
  assert.equal(AUTO_MERGE.has(matchWorks(editorial, { ...editorial, page: '1' }).match), false)
  assert.equal(AUTO_MERGE.has(matchWorks(editorial, { ...editorial, volume: '13' }).match), false)
  const zh = { title: '农村治理与绿色发展研究', authors: [{ family: '王', name: null }], year: 2022, issns: ['1234-5678'], volume: '2', page: '7' }
  assert.equal(matchWorks(zh, { ...zh, authors: [{ name: '王小明' }] }).match, 'high')
})

test('one relation per pair of works, each source kept as evidence', () => {
  const r = new WorkRegistry()
  const oa = { citing: { openalex: 'W1', doi: '10.1000/a' }, cited: { openalex: 'W2' }, source: 'openalex_snapshot', source_record: 'W1' }
  const oc = { citing: { doi: '10.1000/a' }, cited: { doi: '10.1000/b', openalex: 'W2' }, source: 'opencitations', source_record: 'o1' }
  const { edges, duplicates, dropped } = uniteEdges([oa, oc, oa, { ...oc, cited: {} }, { ...oc, cited: oc.citing }], r, { observedAt: '2026-12-31' })
  assert.equal(edges.length, 1)
  assert.equal(edges[0].source_records.length, 2)
  assert.equal(edges[0].verification_status, 'multiple_sources')
  assert.equal(duplicates, 2)
  assert.deepEqual(dropped, { unresolved: 1, self_loop: 1 })
  assert.deepEqual(sourceOverlap(edges), { 'openalex_snapshot+opencitations': 1 })
})

test('a link found late still joins pairs read earlier', () => {
  const r = new WorkRegistry()
  const { edges } = uniteEdges([
    { citing: { doi: '10.1000/a' }, cited: { pmid: 9 }, source: 'nih_occ' },
    { citing: { doi: '10.1000/a' }, cited: { doi: '10.1000/z' }, source: 'opencitations' },
    { citing: { doi: '10.1000/c' }, cited: { doi: '10.1000/z', pmid: 9 }, source: 'opencitations' },
  ], r, { observedAt: '2026-12-31' })
  assert.equal(edges.length, 2)
})
