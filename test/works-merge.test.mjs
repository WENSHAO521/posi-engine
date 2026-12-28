import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataciteIssnQuery, dataciteToCrossrefItem } from '../src/works-fetch.mjs'
import { furtherDataciteArticles, isDependentRecord, mergeDataciteWorks } from '../src/works-merge.mjs'

const work = (DOI, title, year = 2024) => ({ DOI, title: [title], published: { 'date-parts': [[year]] } })
const deposit = (doi, title, extra = {}) => dataciteToCrossrefItem({ doi, titles: [{ title }], types: { resourceTypeGeneral: 'JournalArticle' }, publicationYear: 2024, ...extra })
const added = (crossref, datacite) => furtherDataciteArticles(crossref, datacite).map(i => i.DOI)

test('an article registered only with DataCite is added', () => {
  assert.deepEqual(added([work('10.63802/a.1', 'One article at Crossref')], [deposit('10.5281/zenodo.1', 'A different article at Zenodo')]), ['10.5281/zenodo.1'])
})

test('a repository copy of a Crossref article is not counted again', () => {
  const crossref = [work('10.63802/a.1', 'Reading <i>Confucius</i> in the digital classroom', 2023), work('10.63802/a.2', '論數位課堂中的經典閱讀與公民教育')]
  assert.deepEqual(added(crossref, [
    deposit('10.5281/zenodo.1', 'Reading Confucius in the Digital Classroom.'), // another year, case and punctuation
    deposit('10.5281/zenodo.2', '論數位課堂中的經典閱讀與公民教育'),
    deposit('10.5281/zenodo.3', 'Reading Confucius in the digital classroom: a study of four schools'), // Crossref keeps the subtitle apart
    deposit('10.63802/A.1', 'The same DOI under another title'),
  ]), [])
})

test('short titles such as "Editorial" are compared together with their year', () => {
  const crossref = [work('10.63802/a.1', 'Editorial', 2024)]
  assert.deepEqual(added(crossref, [deposit('10.5281/zenodo.1', 'Editorial')]), [])
  assert.deepEqual(added(crossref, [deposit('10.5281/zenodo.1', 'Editorial', { publicationYear: 2025 })]), ['10.5281/zenodo.1'])
})

test('data sets, supplements and records without a title are not articles of a journal that uses Crossref', () => {
  const crossref = [work('10.63802/a.1', 'One article at Crossref')]
  for (const general of ['Dataset', 'Text', 'Other', 'Preprint', 'Software', undefined]) {
    assert.deepEqual(added(crossref, [deposit('10.5281/zenodo.1', 'Something filed under the ISSN', { types: { resourceTypeGeneral: general } })]), [], String(general))
  }
  assert.deepEqual(added(crossref, [deposit('10.5281/zenodo.1', undefined, { titles: [] })]), [])
})

test('a record titled like the journal itself is not an article', () => {
  const items = [deposit('10.5281/zenodo.1', 'Journal of Mixed Studies'), deposit('10.5281/zenodo.2', 'On the Journal of Mixed Studies')]
  assert.deepEqual(furtherDataciteArticles([], items, 'Journal of mixed studies').map(i => i.DOI), ['10.5281/zenodo.2'])
})

test('a record that is a form of another DOI is dependent; a Zenodo version of its own concept DOI is not', () => {
  const related = (relationType, relatedIdentifier, relatedIdentifierType = 'DOI') => ({ doi: '10.5281/zenodo.2', relatedIdentifiers: [{ relationType, relatedIdentifier, relatedIdentifierType }] })
  assert.equal(isDependentRecord(related('IsIdenticalTo', '10.63802/a.1')), true)
  assert.equal(isDependentRecord(related('IsSupplementTo', 'https://doi.org/10.63802/a.1')), true)
  assert.equal(isDependentRecord(related('IsVersionOf', '10.5281/zenodo.1')), false)
  assert.equal(isDependentRecord(related('References', '10.63802/a.1')), false)
  assert.equal(isDependentRecord(related('IsPartOf', '1234-5678', 'ISSN')), false)
  assert.equal(isDependentRecord({ doi: '10.5281/zenodo.2' }), false)
})

test('of several versions of one deposit the newest counts', () => {
  assert.deepEqual(added([], [deposit('10.5281/zenodo.9', 'An article in two versions'), deposit('10.5281/zenodo.5', 'An article in two versions')]), ['10.5281/zenodo.9'])
})

test('a journal with nothing to add keeps its Crossref result unchanged', () => {
  const crossref = { status: 200, totalResults: 7, pagesFetched: 1 }
  const items = [work('10.63802/a.1', 'One article at Crossref')]
  for (const datacite of [{ status: 404, totalResults: 0, items: [], pagesFetched: 1 }, { status: null, totalResults: null, items: [], pagesFetched: 0 }]) {
    const merged = mergeDataciteWorks(crossref, items, datacite)
    assert.equal(merged.items, items)
    assert.deepEqual([merged.totalResults, merged.pagesFetched, merged.source, merged.added], [7, 1, 'crossref', 0])
  }
})

test('records past DataCite\'s page limit stay in the total, so coverage shows them', () => {
  const merged = mergeDataciteWorks({ status: 200, totalResults: 1, pagesFetched: 1 }, [work('10.63802/a.1', 'One article at Crossref')],
    { status: 200, totalResults: 11, items: [deposit('10.5281/zenodo.1', 'A different article at Zenodo')], pagesFetched: 1 })
  assert.deepEqual([merged.items.length, merged.totalResults, merged.source], [2, 12, 'crossref+datacite'])
})

test('the DataCite query takes all ISSNs of a journal at once', () => {
  assert.match(dataciteIssnQuery(['1234-5678', '8765-4321']), /^\(relatedIdentifiers\.relatedIdentifier:"1234-5678" OR container\.identifier:"1234-5678" OR relatedIdentifiers\.relatedIdentifier:"8765-4321" OR container\.identifier:"8765-4321"\) AND NOT/)
})

// The two scripts from the command line, with every request answered by test-fixtures/mixed-journal-fetch.mjs

const root = fileURLToPath(new URL('..', import.meta.url))
function run(script, args, env = {}, dir = mkdtempSync(join(tmpdir(), 'posi-mixed-'))) {
  const journal = { posi_id: 'POSI-J-TEST', journal_code: 'JT', title: 'Journal of Tests', issn_online: '1234-5678', issn_print: '8765-4321', issns: ['1234-5678'], frequency: 'quarterly' }
  writeFileSync(join(dir, 'corpus.json'), JSON.stringify({ journals: [journal] }))
  const out = join(dir, 'out')
  const r = spawnSync(process.execPath, ['--import', new URL('../test-fixtures/mixed-journal-fetch.mjs', import.meta.url).href, script, '--corpus', join(dir, 'corpus.json'), '--out', out, ...args], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf-8', timeout: 60_000 })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  const files = readdirSync(join(out, 'journals'))
  return { result: files.length ? JSON.parse(readFileSync(join(out, 'journals', files[0]), 'utf-8')) : null, summary: JSON.parse(readFileSync(join(out, 'summary.json'), 'utf-8')), text: r.stdout + r.stderr }
}

test('run-pcs-etl: a journal with both kinds of DOI is computed from both', () => {
  const { result, summary } = run('scripts/run-pcs-etl.mjs', ['--metric-year', '2026'])
  assert.deepEqual([result.works_fetched, result.enumerated_count, result.pcs_eligible_items, result.pcs_citation_count, result.pcs], [3, 3, 3, 9, 3])
  assert.deepEqual([result.pcs_source, result.datacite_items_added, result.pcs_coverage], ['crossref+datacite', 1, 1])
  assert.equal(summary.journals_with_datacite_items_added, 1)
})

test('run-pcs-etl: with nothing at DataCite, or DataCite refusing the request, the Crossref value stands', () => {
  for (const [env, note] of [[{ DATACITE_EMPTY: '1' }, null], [{ DATACITE_STATUS: '400' }, /DataCite could not be read/]]) {
    const { result, summary } = run('scripts/run-pcs-etl.mjs', ['--metric-year', '2026'], env)
    assert.deepEqual([result.pcs, result.pcs_eligible_items, result.pcs_source, result.datacite_items_added], [3, 2, 'crossref', 0])
    note ? assert.match(result.note, note) : assert.equal(result.note, null)
    assert.equal(summary.journals_with_datacite_error, note ? 1 : 0)
  }
})

test('run-pcs-etl: while DataCite is out of order the journal stays open, three times at most', () => {
  const dir = mkdtempSync(join(tmpdir(), 'posi-open-'))
  const outputs = []
  for (let i = 0; i < 3; i++) outputs.push(run('scripts/run-pcs-etl.mjs', ['--metric-year', '2026'], { DATACITE_STATUS: '503' }, dir))
  assert.deepEqual(outputs.map(o => o.result?.pcs), [undefined, undefined, 3])
  assert.match(outputs[0].text, /transient failure \(status=200, DataCite status=503/)
  assert.match(outputs[2].result.note, /DataCite could not be read.*gave up after 3 attempts/)
})

test('run-works-etl: the article sample holds both, newest first', () => {
  const { result } = run('scripts/run-works-etl.mjs', ['--rating-date', '2026-01-31', '--delay-ms', '0'])
  assert.deepEqual([result.works_source, result.crossref_status, result.total_results, result.works_fetched], ['crossref+datacite', 200, 3, 3])
  assert.deepEqual(result.article_sample.map(a => a.doi), ['10.63802/a.2', '10.5281/zenodo.5', '10.63802/a.1'])
  assert.equal(run('scripts/run-works-etl.mjs', ['--rating-date', '2026-01-31', '--delay-ms', '0'], { DATACITE_EMPTY: '1' }).result.works_source, 'crossref')
})
