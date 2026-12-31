#!/usr/bin/env node
/**
 * One annual snapshot of the global benchmark population (posi-data GLOBAL-BENCHMARK-1.0-SPEC.md). Shadow: no ranking
 * reads it.
 *
 *   node scripts/benchmark/build.mjs --corpus <global-corpus.json[.gz]> --identities <journal-identities.jsonl> --run <out of indicators/compute.mjs>
 *     --graph <dir> --subjects <journal-subjects.jsonl[.gz]> --data <posi-data checkout> --out <dir> [--revision 1] [--replaces <snapshot id> --because <text>]
 *
 * Writes <out>/<snapshot id>/: manifest.json, populations.json, exclusions.json, categories.json, composition.json,
 * criteria.json, publications.json and journals.jsonl.gz (one line per registry journal). An existing snapshot is
 * never overwritten: a correction is a new revision that names the one it replaces.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { ageBand, accessKind, doiKind, itemsBand, publisherBand, regionOf } from '../../src/benchmark/describe.mjs'
import { BENCHMARK_VERSION, benchmarkEligibility, criteria } from '../../src/benchmark/eligibility.mjs'
import { derive, journalLine } from '../../src/benchmark/snapshot.mjs'

const need = ['corpus', 'identities', 'run', 'graph', 'subjects', 'data', 'out']
if (need.some(n => !arg(n))) { console.error(`Usage: ${need.map(n => `--${n}`).join(' ')}`); process.exit(1) }
if (arg('replaces') && !arg('because')) { console.error('--replaces needs --because'); process.exit(1) }
const sources = []
const read = path => { const raw = readFileSync(path); return path.endsWith('.gz') ? gunzipSync(raw) : raw }
/** Reads an input and notes its content, compressed or not, in the manifest. */
const input = (role, path) => { const text = read(path); sources.push({ role, file: basename(path), sha256: createHash('sha256').update(text).digest('hex') }); return text.toString('utf-8') }
const lines = text => text.split('\n').filter(Boolean).map(l => JSON.parse(l))

const run = arg('run'), graph = arg('graph'), data = arg('data')
const indicatorRun = JSON.parse(input('indicator_run', join(run, 'summary.json'))), year = indicatorRun.metric_year, window = indicatorRun.windows.pnci
const id = `GB-${year}-shadow.${Number(arg('revision', 1))}`, dir = join(arg('out'), id)
if (existsSync(dir)) { console.error(`${dir} exists. A snapshot is not changed; use --revision and --replaces.`); process.exit(1) }

const corpus = JSON.parse(input('registry', arg('corpus')))
const identities = new Map(lines(input('identities', arg('identities'))).map(r => [r.corpus_id, r]))
const indicators = new Map(lines(input('indicators', join(run, 'indicators.jsonl.gz'))).map(r => [r.corpus_id, r]))
if (sources.at(-1).sha256 !== indicatorRun.indicators_sha256) throw new Error('indicators.jsonl.gz is not the file summary.json describes')
const subjects = new Map(lines(input('subjects', arg('subjects'))).map(r => [r.posi_id, r]))
const core = new Set(JSON.parse(input('core_collection', join(data, 'corpus/core-collection.json'))).filter(j => j.collection_status !== 'withdrawn').map(j => j.posi_id))
const taxonomy = JSON.parse(input('taxonomy', join(data, 'taxonomy/psc', JSON.parse(readFileSync(join(data, 'taxonomy/psc/current.json'), 'utf-8')).file)))
const graphRun = JSON.parse(input('citation_graph', join(graph, 'graph.json')))

const names = Object.fromEntries(taxonomy.categories.filter(c => c.level === 2).map(c => [c.code, c.name]))
if (Object.keys(names).length !== 42) throw new Error(`the taxonomy has ${Object.keys(names).length} level 2 categories, not 42`)

const db = await openDuck({ tmp: join(run, 'spill'), memory: arg('memory', '10GB') })
await db.run(`CREATE TEMP TABLE js AS SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)
const years = new Map((await db.rows(`SELECT corpus_id, count(DISTINCT y) FILTER (v IS NOT NULL)::INTEGER AS years FROM '${run}/normalized.parquet' JOIN js USING (j) GROUP BY 1`)).map(r => [r.corpus_id, r.years]))
const facts = new Map((await db.rows(`
WITH inv AS (SELECT j, min(y) FILTER (eligible > 0) AS first_year,
    sum(eligible) FILTER (y BETWEEN ${window.items[0]} AND ${window.items[1]})::INTEGER AS n,
    sum(crossref_doi) FILTER (y BETWEEN ${window.items[0]} AND ${window.items[1]})::INTEGER AS crossref,
    sum(other_doi) FILTER (y BETWEEN ${window.items[0]} AND ${window.items[1]})::INTEGER AS other FROM '${graph}/inventory.parquet' GROUP BY j),
  l AS (SELECT j, lang, count(*) AS n FROM '${graph}/journal-works-*.parquet' WHERE eligible AND NOT duplicate AND y BETWEEN ${window.items[0]} AND ${window.items[1]} GROUP BY ALL),
  main AS (SELECT j, arg_max(lang, (n, lang)) AS language FROM l WHERE lang IS NOT NULL GROUP BY j)
SELECT corpus_id, first_year, n, crossref, other, language FROM js LEFT JOIN inv USING (j) LEFT JOIN main USING (j)`)).map(r => [r.corpus_id, r]))

const publisherKey = p => (p ?? '').normalize('NFKC').toLowerCase().replace(/[\s.,]+/g, ' ').trim() || null
const publisherSize = new Map()
for (const r of corpus) { const p = publisherKey(r.publisher); if (p) publisherSize.set(p, (publisherSize.get(p) ?? 0) + 1) }

const rows = corpus.map(r => {
  const i = indicators.get(r.posi_id), s = subjects.get(r.posi_id), who = identities.get(r.posi_id), f = facts.get(r.posi_id), value = i?.pnci
  if (!s || !who) throw new Error(`${r.posi_id} is missing from the subjects or the identities: they were made from another registry`)
  const e = benchmarkEligibility({ identity: who.status, in_sources: !!i, reliability: value ?? null, publication_years: years.get(r.posi_id) ?? 0, subject: s })
  if (e.evaluation_eligible && value.value == null) throw new Error(`${r.posi_id} is eligible but has no value`)
  return {
    corpus_id: r.posi_id, posi_journal_id: who.posi_journal_id, ...e, leading_category: s.primary, subject_confidence: s.confidence,
    items: value?.items ?? 0, citations: value?.citations ?? 0, core: core.has(r.posi_id),
    region: regionOf(r.country), country: r.country ?? 'unknown', language: f?.language ?? 'unknown', items_band: itemsBand(value?.items ?? 0), age_band: ageBand(f?.first_year, year),
    publisher_band: publisherBand(publisherSize.get(publisherKey(r.publisher)) ?? null), doi_kind: doiKind({ items: f?.n ?? 0, crossref: f?.crossref ?? 0, other: f?.other ?? 0 }), access: accessKind(r),
  }
})
for (const c of core) if (!rows.some(r => r.corpus_id === c)) throw new Error(`Core Collection journal ${c} is not in the registry file`)

const body = rows.map(journalLine).join('\n') + '\n', result = derive(rows, names)
const publications = await db.rows(`SELECT cat AS category, y AS year, ty AS type, works, round(items, 3) AS items, mean AS expected_citations FROM '${run}/groups.parquet' ORDER BY cat, y, ty NULLS FIRST`)
const json = v => JSON.stringify(v, null, 1) + '\n'
const files = {
  'criteria.json': json(criteria()), 'populations.json': json(result.populations), 'exclusions.json': json(result.exclusions), 'categories.json': json(result.categories),
  'composition.json': json(result.composition),
  'publications.json': json({ note: 'Comparison groups for expected citations by category, year and type; type null is all types together. Works in several categories are counted in items by weight.', groups: publications }),
}
const sha = v => createHash('sha256').update(v).digest('hex')
const manifest = {
  snapshot_id: id, shadow: true, method: BENCHMARK_VERSION, metric_year: year, ranking_indicator: indicatorRun.versions.pnci, window,
  observation_cutoff: { publications_and_citations: graphRun.sources.openalex_snapshot.date, opencitations: graphRun.sources.opencitations.dump, citing_year: window.citing[1] },
  versions: { graph: graphRun.graph_version, inventory: graphRun.inventory_version, subjects: subjects.values().next().value.method, taxonomy: `PSC ${taxonomy.version}` },
  replaces: arg('replaces'), because: arg('because'), created: new Date().toISOString().slice(0, 10), inputs: sources,
  files: Object.fromEntries(Object.entries(files).map(([n, t]) => [n, sha(t)])),
  journal_list: { file: 'journals.jsonl.gz', journals: rows.length, sha256_uncompressed: sha(body), public: false },
}
// Written beside its final name first: a snapshot that exists is whole.
const part = `${dir}.part`
mkdirSync(part, { recursive: true })
for (const [n, t] of Object.entries(files)) writeFileSync(join(part, n), t)
writeFileSync(join(part, 'journals.jsonl.gz'), gzipSync(body))
writeFileSync(join(part, 'manifest.json'), json(manifest))
renameSync(part, dir)
console.log(JSON.stringify({ snapshot: id, ...result.populations, left_at: Object.fromEntries(result.exclusions.map(e => [e.id, e.left_here])) }, null, 1))
