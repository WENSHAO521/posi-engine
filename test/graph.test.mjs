import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { batchFiles, doiSql, edgesOfBatchSql, readBatchSql, titleHashSql, topicsOfBatchSql, worksOfBatchSql } from '../src/graph/openalex-sql.mjs'
import { metaIdsSql, omidSql } from '../src/graph/opencitations-sql.mjs'
import { canonEdgesSql, citingWorksSql, doiDuplicatesSql, eligibleSql, ELIGIBLE_TYPES, omidMapSql, unionSql, workCitationsSql } from '../src/graph/union-sql.mjs'
import { fromCrossrefJournalYears, inventorySql, journalWorksSql, linkSources, suspectedDuplicatesSql } from '../src/graph/inventory.mjs'
import { coverageBand, distributionSql, journalQuality, journalQualitySql, workStateSql, worksWithCitationsSql } from '../src/graph/quality.mjs'
import { graphEdgeRecord } from '../src/citations/edges.mjs'
import { OBSERVATION_STATES } from '../src/observation.mjs'
import { openDuck } from '../scripts/graph/duck.mjs'

const db = await openDuck()
const values = async (sql, key) => (await db.rows(sql)).map(r => r[key])

test('files are batched in manifest order and none is lost', () => {
  const files = [5, 6, 20, 1, 1].map((n, i) => ({ url: i, meta: { content_length: n } }))
  assert.deepEqual(batchFiles(files, 10).map(b => b.map(f => f.url)), [[0], [1], [2], [3, 4]])
})

test('DOIs, OMIDs and titles are normalised in SQL', async () => {
  assert.deepEqual(await values(`SELECT ${doiSql('v')} AS v FROM (VALUES ('https://doi.org/10.1/AbC'), ('http://dx.doi.org/10.2/x'), ('')) t(v)`, 'v'), ['10.1/abc', '10.2/x', null])
  assert.deepEqual(await values(`SELECT ${omidSql('v')} AS v FROM (VALUES ('omid:br/06110243179'), ('br/0612'), ('citing')) t(v)`, 'v'), [6110243179, 612, null])
  const h = await values(`SELECT ${titleHashSql('v')}::VARCHAR AS v FROM (VALUES ('A Study: of X'), ('a study of x'), ('引文圖譜'), ('出版清單'), ('…')) t(v)`, 'v')
  assert.equal(h[0], h[1])
  assert.notEqual(h[2], h[3])
  assert.equal(h[4], null)
})

test('a work citing another twice cites it once, and never itself', async () => {
  await db.run(`CREATE OR REPLACE TEMP TABLE batch AS SELECT 1::BIGINT AS w, 2024 AS y, ['https://openalex.org/W2', 'https://openalex.org/W2', 'https://openalex.org/W1', 'https://openalex.org/W3', 'bad'] AS cited`)
  assert.deepEqual(await db.rows(edgesOfBatchSql), [{ citing: 1, cited: 2, y: 2024 }, { citing: 1, cited: 3, y: 2024 }])
})

test('the graph counts the document types of the published rules', async () => {
  assert.deepEqual(ELIGIBLE_TYPES, ['article', 'review'])
  assert.deepEqual(await values(`SELECT ${eligibleSql()} AS v FROM (VALUES ('article', false), ('article', true), ('editorial', false)) t(ty, paratext)`, 'v'), [true, false, false])
})

// Works 10 and 11 hold one DOI; 11 is the journal's record. OpenCitations knows works by OMID.
await db.run(`CREATE TEMP TABLE keys AS SELECT * FROM (VALUES
  (10::BIGINT, 77::UBIGINT, false, false, 2020), (11, 77, true, true, 2020), (20, 88, true, true, 2024), (30, NULL, true, true, 2024), (40, 99, false, false, 2025)
) t(w, doi_h, s_primary, in_journal, y)`)
await db.run(`CREATE TEMP TABLE canon AS ${doiDuplicatesSql('keys')}`)

test('two records with one DOI are one work, under the journal\'s record', async () => {
  assert.deepEqual(await db.rows('SELECT * FROM canon'), [{ w: 10, c: 11 }])
})

test('an OMID finds its work by DOI, then by OpenAlex number', async () => {
  await db.run(`CREATE OR REPLACE TEMP TABLE ids AS SELECT * FROM (VALUES
    (1::BIGINT, 10::BIGINT, NULL::UBIGINT), (1, NULL, 77), (2, 999, NULL), (2, NULL, 88), (3, 30, NULL), (3, NULL, 99), (4, NULL, 55), (5, 30, NULL)) t(omid, w, doi_h)`)
  assert.deepEqual(await db.rows(`${omidMapSql('ids', 'keys', 'canon')} ORDER BY omid`), [{ omid: 1, w: 11, works: 1 }, { omid: 2, w: 20, works: 1 }, { omid: 3, w: 40, works: 2 }, { omid: 5, w: 30, works: 1 }])
})

test('a relation is one row however many sources and records report it', async () => {
  await db.run(`CREATE OR REPLACE TEMP TABLE cw AS SELECT * FROM (VALUES (20::BIGINT, 'article', false, false, 2024), (30, 'review', false, true, 2024), (40, 'dataset', false, false, 2025), (50, 'book', false, false, 2025), (60, 'article', true, false, 2025), (10, 'article', false, false, 2024), (13, 'article', false, false, 2025), (15, 'article', false, false, 2019)) t(w, ty, paratext, retracted, y)`)
  await db.run(`CREATE OR REPLACE TEMP TABLE cjw AS SELECT * FROM (VALUES (20::BIGINT, 5::BIGINT, true, 2024), (30, 6, true, 2024)) t(w, j, eligible, y)`)
  // 12 was left out for 13 and 14 for 15, whose years differ: the kept record's year holds, and 2019 is outside the graph.
  await db.run('CREATE OR REPLACE TEMP TABLE canon2 AS SELECT * FROM canon UNION ALL SELECT * FROM (VALUES (12::BIGINT, 13::BIGINT), (14, 15))')
  await db.run(`CREATE OR REPLACE TEMP TABLE citing AS ${citingWorksSql('cw', 'cjw', 'canon2', 2021, 2026)}`)
  assert.deepEqual(await db.rows('SELECT w, rec, countable FROM citing ORDER BY w'), [{ w: 13, rec: false, countable: false }, { w: 20, rec: false, countable: true }, { w: 30, rec: false, countable: false }, { w: 40, rec: true, countable: false }, { w: 50, rec: false, countable: false }, { w: 60, rec: true, countable: false }])
  await db.run(`CREATE OR REPLACE TEMP TABLE oa AS SELECT * FROM (VALUES (20::BIGINT, 10::BIGINT, 2024), (20, 11, 2024), (40, 11, 2025), (50, 11, 2025), (10, 11, 2020), (12, 20, 2023), (14, 20, 2024)) t(citing, cited, y)`)
  await db.run(`CREATE OR REPLACE TEMP TABLE oc AS SELECT * FROM (VALUES (20::BIGINT, 11::BIGINT, 2024), (30, 11, 2024), (13, 20, 2025)) t(citing, cited, y)`)
  await db.run(`CREATE OR REPLACE TEMP TABLE edge AS ${unionSql(`(${canonEdgesSql('oa', 'canon2')})`, 'oc', 'citing')}`)
  assert.deepEqual(await db.rows('SELECT citing, cited, y, src, rec FROM edge ORDER BY citing'), [{ citing: 13, cited: 20, y: 2025, src: 3, rec: false }, { citing: 20, cited: 11, y: 2024, src: 3, rec: false }, { citing: 30, cited: 11, y: 2024, src: 2, rec: false }, { citing: 40, cited: 11, y: 2025, src: 1, rec: true }, { citing: 50, cited: 11, y: 2025, src: 1, rec: false }])
})

test('citations are split by year, source, journal and self-citation, and dataset records are not citations', async () => {
  await db.run(`CREATE OR REPLACE TEMP TABLE cited AS SELECT 11::BIGINT AS w, 5::BIGINT AS j`)
  assert.deepEqual(await db.rows(workCitationsSql('edge', 'cited')), [
    { w: 11, cy: 2024, n: 2, n_openalex_only: 0, n_opencitations_only: 1, nj: 1, nj_self: 1, n_from_retracted: 1, n_records: 0 },
    { w: 11, cy: 2025, n: 1, n_openalex_only: 1, n_opencitations_only: 0, nj: 0, nj_self: 0, n_from_retracted: 0, n_records: 1 },
  ])
})

test('the inventory keeps works without a DOI and names what does not count', async () => {
  const cols = 'w, s, s_primary, y, d, ty, doi, reg, retracted, paratext, xpac, title_h, a1, has_author, vol, iss, fp, lang, subfield, refs'
  const row = o => { const r = { w: 1, s: 5, s_primary: true, y: 2024, d: null, ty: 'article', doi: null, reg: 0, retracted: false, paratext: false, xpac: false, title_h: 1, a1: 1, has_author: true, vol: '1', iss: '1', fp: '1', lang: 'en', subfield: 1, refs: 3, ...o }; return `(${cols.split(', ').map(c => (typeof r[c] === 'string' ? `'${r[c]}'` : String(r[c]))).join(', ')})` }
  await db.run(`CREATE OR REPLACE TEMP TABLE works AS SELECT * FROM (VALUES ${[
    row({ w: 11, doi: '10.1/a', reg: 1 }), row({ w: 10, doi: '10.1/a', reg: 1 }), // one work by canon
    row({ w: 21, doi: '10.5/b', reg: 2, title_h: 2, retracted: true }),
    row({ w: 22, title_h: 3, fp: '9' }), row({ w: 23, title_h: 3, fp: '9', a1: 2 }), // same title and page: suspected
    row({ w: 24, title_h: 4, fp: null, a1: null, has_author: false }), row({ w: 25, title_h: 4, fp: null, a1: null, has_author: false }), // same title alone says nothing
    row({ w: 26, title_h: 5, ty: 'editorial' }), row({ w: 27, title_h: 6, paratext: true }), row({ w: 28, title_h: 7, reg: 4, s_primary: false }),
  ].join(', ')}) t(${cols})`)
  await db.run('CREATE OR REPLACE TEMP TABLE journals AS SELECT 5 AS s, 5 AS j')
  await db.run(`CREATE OR REPLACE TEMP TABLE dup AS ${suspectedDuplicatesSql('works', 'canon', 'journals', eligibleSql())}`)
  await db.run(`CREATE OR REPLACE TEMP TABLE jw AS ${journalWorksSql('works', 'canon', 'journals', eligibleSql(), 'dup')}`)
  const { types, ...r } = await db.one(inventorySql('jw'))
  assert.deepEqual(r, { j: 5, y: 2024, total: 9, eligible: 7, verified: 3, doi: 2, crossref_doi: 1, other_doi: 1, no_doi: 5, unresolved: 2, suspected_duplicates: 1, retracted: 1, held_elsewhere: 1, with_subject: 7, with_references: 7, complete_metadata: 5, crossref_records: 1 })
  assert.deepEqual(await db.rows('SELECT identity, count(*) AS n FROM jw GROUP BY 1 ORDER BY 1'), [{ identity: 'described', n: 4 }, { identity: 'doi', n: 2 }, { identity: 'registry', n: 1 }, { identity: 'unresolved', n: 2 }])
})

test('a snapshot record becomes a work row with its registries, journal and topics', async () => {
  const loc = o => `{'id': NULL, 'source': {'id': ${o.id ? `'https://openalex.org/${o.id}'` : 'NULL::VARCHAR'}, 'type': ${o.type ? `'${o.type}'` : 'NULL::VARCHAR'}}}`
  const file = `${mkdtempSync(join(tmpdir(), 'graph-'))}/snapshot.parquet`
  await db.run(`COPY (SELECT 'https://openalex.org/W5' AS id, 2024 AS publication_year, DATE '2024-03-01' AS publication_date, 'article' AS type, 'https://doi.org/10.1/A' AS doi, ['crossref', 'doaj'] AS indexed_in,
    true AS is_retracted, false AS is_paratext, NULL::BOOLEAN AS is_xpac, 'T' AS title, [{'author': {'id': 'https://openalex.org/A9'}}] AS authorships, {'volume': '3', 'issue': '', 'first_page': '7'} AS biblio, 'zh' AS language,
    {'subfield': {'id': 'https://openalex.org/subfields/3304'}} AS primary_topic, [{'id': 'https://openalex.org/T10838', 'score': 0.974::FLOAT}] AS topics, 2 AS referenced_works_count, ['https://openalex.org/W1', 'https://openalex.org/W5'] AS referenced_works,
    ${loc({ id: 'S8', type: 'repository' })} AS primary_location, [${loc({ id: 'S8', type: 'repository' })}, ${loc({ id: 'S3', type: 'journal' })}] AS locations) TO '${file}' (FORMAT parquet)`)
  await db.run(readBatchSql([file], 2021, 2026))
  const { w, y, s, s_primary, doi, reg, retracted, xpac, a1, vol, iss, fp, subfield } = await db.one(worksOfBatchSql)
  assert.deepEqual({ w, y, s, s_primary, doi, reg, retracted, xpac, a1, vol, iss, fp, subfield }, { w: 5, y: 2024, s: 3, s_primary: false, doi: '10.1/a', reg: 9, retracted: true, xpac: false, a1: 9, vol: '3', iss: null, fp: '7', subfield: 3304 })
  // A repository or proceedings series the corpus lists as a journal keeps its works, but a journal's own location comes first.
  assert.equal((await (await db.run(readBatchSql([file], 2021, 2026, [8])), db.one(worksOfBatchSql))).s, 3)
  await db.run(`COPY (SELECT * REPLACE ([primary_location] AS locations) FROM '${file}') TO '${file}.2' (FORMAT parquet)`)
  const at = async listed => { await db.run(readBatchSql([`${file}.2`], 2021, 2026, listed)); const r = await db.one(worksOfBatchSql); return [r.s, r.s_primary] }
  assert.deepEqual(await at([]), [null, false])
  assert.deepEqual(await at([7]), [null, false])
  assert.deepEqual(await at([8]), [8, true])
  assert.deepEqual(await db.rows(`SELECT w, topic[1] AS topic, score[1] AS score FROM (${topicsOfBatchSql})`), [{ w: 5, topic: 10838, score: 97 }])
  assert.deepEqual(await db.rows(edgesOfBatchSql), [{ citing: 5, cited: 1, y: 2024 }])
})

test('zero citations is stated only for a work the sources can name', async () => {
  const row = (eligible, y, duplicate, n, identity, doi) => `(${eligible}, ${y}, ${duplicate}, ${n}, '${identity}', ${doi ? `'${doi}'` : 'NULL'})`
  assert.deepEqual(await values(`SELECT ${workStateSql} AS v FROM (VALUES ${[
    row(false, 2024, false, 9, 'doi', 'a'), row(true, 'NULL', false, 0, 'doi', 'a'), row(true, 2024, true, 0, 'doi', 'a'), row(true, 2024, false, 1, 'unresolved'),
    row(true, 2024, false, 0, 'unresolved'), row(true, 2024, false, 0, 'described'), row(true, 2024, false, 0, 'doi', 'a')].join(', ')}) t(eligible, y, duplicate, n, identity, doi)`, 'v'),
  ['NOT_APPLICABLE', 'INSUFFICIENT_DATA', 'PENDING_VERIFICATION', 'OBSERVED_POSITIVE', 'UNRESOLVED_IDENTITY', 'NOT_OBSERVABLE', 'OBSERVED_ZERO'])
})

test('coverage carries its numerator and denominator, and a source that did not answer is not a zero', async () => {
  await db.run(`CREATE OR REPLACE TEMP TABLE wc AS SELECT 11::BIGINT AS w, 2024 AS cy, 4 AS n, 1 AS n_openalex_only, 1 AS n_opencitations_only, 3 AS nj, 1 AS nj_self UNION ALL SELECT 11, 2026, 5, 0, 0, 5, 0`)
  await db.run(`CREATE OR REPLACE TEMP TABLE wwc AS SELECT *, ${workStateSql} AS state FROM (${worksWithCitationsSql('jw', 'wc', 2025)})`)
  const q = await db.one(journalQualitySql('wwc', 2021, 2025))
  assert.equal(OBSERVATION_STATES.reduce((n, s) => n + (q[s.toLowerCase()] ?? 0), 0), 9)
  const r = journalQuality(q, { expected: 4 })
  assert.deepEqual(r.two_sources, { of: 2, all: 4, ratio: 0.5 })
  assert.deepEqual(r.citation_observability, { of: 2, all: 7, ratio: 2 / 7 })
  assert.deepEqual(r.inventory, { state: 'OBSERVED_POSITIVE', of: 1, all: 4, ratio: 0.25 })
  assert.equal(journalQuality(q, undefined).inventory.state, 'SOURCE_UNAVAILABLE')
  assert.deepEqual(journalQuality(null, null), { state: 'NOT_INDEXED', eligible: null, inventory: { state: 'NOT_INDEXED' } })
  assert.equal(journalQuality(null, null, true).state, 'NOT_APPLICABLE')
  assert.deepEqual([0.9, 0.75, 0.5, 0.49, null].map(coverageBand), ['high', 'standard', 'limited', 'insufficient', null])
  const zero = {}
  for (const x of await db.rows(distributionSql('wwc', 2021, 2025))) if (x.n === 0) zero[x.state] = (zero[x.state] ?? 0) + x.works
  assert.deepEqual(zero, { OBSERVED_ZERO: 1, NOT_OBSERVABLE: 2, UNRESOLVED_IDENTITY: 2 })
})

test('a row of the graph expands to a full relation record', () => {
  const sources = { openalex_snapshot: { bit: 1, version: '2026-10-14' }, opencitations: { bit: 2, version: 'v8' } }
  const e = graphEdgeRecord({ citing: 20, cited: 11, src: 3 }, { sources, observedAt: '2026-12-31', citing: { j: 5, d: '2024-01-01' }, cited: { j: 5, d: '2020-01-01', retracted: true } })
  assert.equal(e.verification_status, 'multiple_sources')
  assert.equal(e.match_confidence, 'identifier')
  assert.equal(e.self_citation_status, 'journal_self_citation')
  assert.equal(e.retraction_status, 'cited_retracted')
  assert.match(e.citation_edge_id, /^POSI-C-[0-9a-f]{20}$/)
  assert.equal(graphEdgeRecord({ citing: 20, cited: 11, src: 1 }, { sources, observedAt: '2026-12-31' }).self_citation_status, 'not_checked')
})

test('sources are joined to a journal by id, then by an ISSN only one journal holds', () => {
  const corpus = [{ posi_id: 'A', openalex_source_id: 'S1', issn_l: '1', issns: ['1', '9'] }, { posi_id: 'B', openalex_source_id: null, issn_l: '2', issns: ['2', '9'] }]
  const { rows } = linkSources([{ s: 1, issns: ['1'] }, { s: 7, issns: ['2'] }, { s: 8, issns: ['1', '9'] }, { s: 3, issns: ['9'] }, { s: 4, issns: [] }].map(x => ({ title: 't', issn_l: null, ...x })), corpus)
  assert.deepEqual(rows.map(r => [r.s, r.j, r.corpus_id, r.rule]), [[1, 1, 'A', 'corpus_id'], [7, 7, 'B', 'issn'], [8, 8, null, 'several_journals'], [3, 3, null, 'several_journals'], [4, 4, null, 'outside_corpus']])
})

test('Crossref year counts keep the ISSNs', () => {
  assert.deepEqual(fromCrossrefJournalYears({ ISSN: ['b'], 'issn-type': [{ value: 'a' }], breakdowns: { 'dois-by-issued-year': [[2024, 5]] } }), { issns: ['a', 'b'], years: { 2024: 5 } })
  assert.equal(fromCrossrefJournalYears({}), null)
})

test('OpenCitations Meta ids are read past titles that break a CSV reader', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'meta-')), 'meta.csv')
  writeFileSync(file, 'id,title\nomid:br/0612 doi:10.1/A openalex:W7,"a ""b\nomid:br/ is not at the start, c"\n"doi:10.2/x,y omid:br/0613",t\nomid:br/0614,no other idid,title\nomid:br/0615 pmid:5,"unclosed\nomid:br/0616 openalex:W8,t\n')
  assert.deepEqual(await db.rows(`SELECT omid, w, doi_h = ${"hash('10.1/a')"} AS a, doi_h = hash('10.2/x,y') AS b FROM (${metaIdsSql(file)}) ORDER BY omid, w`),
    [{ omid: 612, w: 7, a: null, b: null }, { omid: 612, w: null, a: true, b: false }, { omid: 613, w: null, a: false, b: true }, { omid: 616, w: 8, a: null, b: null }])
})
