#!/usr/bin/env node
/**
 * Data quality of the publication inventory and the citation graph, for every journal of the corpus.
 *
 *   node scripts/graph/build-quality.mjs --graph <dir of build-graph> --sources <journal-sources.parquet> --corpus <global-corpus.json.gz>
 *        --out <dir> [--crossref-years <jsonl>] [--from-year 2021] [--until-year 2025]
 *
 * Writes to --out:
 *   work-counts.parquet      each work published in the years given, with its citations and its observation state
 *   distribution.parquet     how many works share each count, by journal, year, type and subfield
 *   journal-quality.jsonl.gz one line per corpus journal: states and coverage, each with numerator and denominator
 *   quality.json             totals, and coverage by language, by country of the journal and by kind of DOI
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { distributionSql, journalQuality, journalQualitySql, QUALITY_VERSION, workStateSql, worksWithCitationsSql } from '../../src/graph/quality.mjs'
import { openDuck } from './duck.mjs'

const graph = arg('graph'), out = arg('out'), from = Number(arg('from-year', 2021)), until = Number(arg('until-year', 2025))
if (!graph || !out || !arg('sources') || !arg('corpus')) { console.error('Usage: --graph <dir> --sources <parquet> --corpus <json.gz> --out <dir>'); process.exit(1) }
mkdirSync(out, { recursive: true })
const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '12GB'), threads: arg('threads') })
// Counts are only used again for the same graph and the same years.
const counts = join(out, 'work-counts.parquet'), stamp = `${counts}.of.json`
const made = JSON.stringify({ quality: QUALITY_VERSION, graph: createHash('sha256').update(readFileSync(join(graph, 'graph.json'))).digest('hex'), from, until })
if (!existsSync(counts) || !existsSync(stamp) || readFileSync(stamp, 'utf-8') !== made) {
  const jw = `(SELECT * FROM '${graph}/journal-works-*.parquet' WHERE y BETWEEN ${from} AND ${until})`
  await db.parquet(`SELECT * EXCLUDE (s, d, xpac), ${workStateSql} AS state FROM (${worksWithCitationsSql(jw, `'${graph}/work-citations-*.parquet'`, until)}) ORDER BY j, y, w`, counts)
  writeFileSync(stamp, made)
}
await db.parquet(distributionSql(`'${counts}'`, from, until), join(out, 'distribution.parquet'))

const rows = new Map((await db.rows(journalQualitySql(`'${counts}'`, from, until))).map(r => [r.j, r]))
const numbers = new Map((await db.rows(`SELECT DISTINCT corpus_id, j FROM '${arg('sources')}' WHERE corpus_id IS NOT NULL`)).map(r => [r.corpus_id, r.j]))
const listed = new Set((await db.rows(`SELECT DISTINCT j FROM '${graph}/inventory.parquet'`)).map(r => r.j))
let crossref = null
if (arg('crossref-years')) {
  if (!JSON.parse(readFileSync(`${arg('crossref-years')}.state.json`, 'utf-8')).done) throw new Error('the Crossref year counts are incomplete')
  crossref = new Map()
  for (const r of readJsonl(arg('crossref-years'))) if (r) for (const i of r.issns) crossref.set(i, [...(crossref.get(i) ?? []), r])
}
/** Crossref may hold a journal's print and online ISSN as two records; each is counted once. */
function crossrefDois(entry) {
  if (!crossref) return undefined
  const found = new Set((entry.issns ?? []).flatMap(i => crossref.get(i) ?? []))
  if (!found.size) return null
  let expected = 0
  for (const r of found) for (let y = from; y <= until; y++) expected += r.years[y] ?? 0
  return { expected }
}

const corpus = JSON.parse(gunzipSync(readFileSync(arg('corpus'))).toString('utf-8'))
const tally = {}, bands = {}, country = {}
const lines = corpus.map(e => {
  const j = numbers.get(e.posi_id) ?? null, q = journalQuality(j == null ? null : rows.get(j) ?? null, crossrefDois(e), listed.has(j))
  tally[q.state] = (tally[q.state] ?? 0) + 1
  if (q.band) bands[q.band] = (bands[q.band] ?? 0) + 1
  if (q.eligible) {
    const c = (country[e.country ?? 'unknown'] ??= { journals: 0, eligible: 0, observable: 0, no_doi: 0, crossref_doi: 0 })
    c.journals++; c.eligible += q.eligible; c.observable += q.citation_observability.of; c.no_doi += q.no_doi.of; c.crossref_doi += q.crossref_doi.of
  }
  return JSON.stringify({ corpus_id: e.posi_id, openalex_source: j, ...q })
})
writeFileSync(join(out, 'journal-quality.jsonl.gz'), gzipSync(lines.join('\n') + '\n'))
const summary = {
  quality_version: QUALITY_VERSION, years: [from, until], corpus: corpus.length, journal_states: tally, coverage_bands: bands,
  work_states: Object.fromEntries((await db.rows(`SELECT state, count(*) AS n FROM '${counts}' GROUP BY 1 ORDER BY 2 DESC`)).map(r => [r.state, r.n])),
  by_doi: await db.rows(`SELECT CASE WHEN doi IS NULL THEN 'none' WHEN reg & 1 <> 0 THEN 'crossref' ELSE 'other_agency_or_unlisted' END AS kind, count(*) AS works, count(*) FILTER (n > 0) AS cited, sum(n)::BIGINT AS citations FROM '${counts}' WHERE eligible GROUP BY 1 ORDER BY 2 DESC`),
  by_language: await db.rows(`SELECT coalesce(lang, 'unknown') AS language, count(*) AS works, count(*) FILTER (n > 0) AS cited, count(*) FILTER (doi IS NULL) AS no_doi, count(*) FILTER (state IN ('OBSERVED_POSITIVE', 'OBSERVED_ZERO')) AS observable FROM '${counts}' WHERE eligible GROUP BY 1 ORDER BY 2 DESC LIMIT 40`),
  by_country: Object.fromEntries(Object.entries(country).sort((a, b) => b[1].eligible - a[1].eligible).slice(0, 40)),
}
writeFileSync(join(out, 'quality.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify({ ...summary, by_language: undefined, by_country: undefined }, null, 2))
