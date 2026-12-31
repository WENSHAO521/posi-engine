#!/usr/bin/env node
/**
 * The citation graph and the publication inventory from the extracts.
 *
 *   node scripts/graph/build-graph.mjs --openalex <dir> --opencitations <dir> --sources <dir>/journal-sources.parquet --out <dir>
 *        [--buckets 32] [--memory 12GB] [--from-year 2021] [--until-year 2026] [--discard-inputs] [--allow-partial]
 *
 * --opencitations holds index-*.parquet and meta-ids.parquet. Each step writes a whole file or none, and a step whose
 * file exists is skipped, so a stopped run resumes. Writes to --out:
 *   journal-works-<0-7>.parquet every work of every journal
 *   inventory.parquet        counts by journal and year
 *   edges-<b>.parquet        the united relations, by cited work
 *   work-citations-<b>.parquet  citations of each journal work by citing year
 *   graph.json               totals and what was left out, and why
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg, flag } from '../global/lib.mjs'
import { canonEdgesSql, citingWorksSql, doiDuplicatesSql, eligibleSql, ELIGIBLE_TYPES, GRAPH_VERSION, omidMapSql, RECORD_TYPES, unionSql, workCitationsSql } from '../../src/graph/union-sql.mjs'
import { INVENTORY_VERSION, inventorySql, journalWorksSql, suspectedDuplicatesSql } from '../../src/graph/inventory.mjs'
import { openDuck } from './duck.mjs'

const oa = arg('openalex'), oc = arg('opencitations'), out = arg('out'), buckets = Number(arg('buckets', 32)), from = Number(arg('from-year', 2021)), until = Number(arg('until-year', 2026))
if (!oa || !oc || !out || !arg('sources')) { console.error('Usage: --openalex <dir> --opencitations <dir> --sources <parquet> --out <dir>'); process.exit(1) }
const reports = (dir, re) => readdirSync(dir).filter(f => re.test(f)).map(f => JSON.parse(readFileSync(join(dir, f), 'utf-8')))
const oaReports = reports(oa, /^batch-.*\.json$/), ocReports = reports(oc, /^index-.*\.json$/)
// A graph with a hole in it looks like journals that nobody cites.
if (!flag('allow-partial') && oaReports.length !== oaReports[0]?.batches) throw new Error(`${oaReports.length} of ${oaReports[0]?.batches ?? '?'} OpenAlex batches are there; --allow-partial builds a trial`)
if (!ocReports.length) throw new Error('no OpenCitations Index extract')
const tmp = join(out, 'tmp')
mkdirSync(tmp, { recursive: true })
const db = await openDuck({ tmp: join(tmp, 'spill'), memory: arg('memory', '12GB'), threads: arg('threads') })
// A step that is skipped must have been made from the same inputs.
const reused = join(tmp, 'parameters.json')
const listed = (await db.one(`SELECT count(*) AS n FROM '${arg('sources')}' WHERE type <> 'journal'`)).n
const parameters = JSON.stringify({ graph: GRAPH_VERSION, inventory: INVENTORY_VERSION, from, until, buckets, snapshot: oaReports[0]?.snapshot, batches: oaReports.length, dump: ocReports[0].dump, files: ocReports.length, listed })
if (existsSync(reused) && readFileSync(reused, 'utf-8') !== parameters) throw new Error(`${out} was begun with other inputs: ${readFileSync(reused, 'utf-8')}; use another --out`)
writeFileSync(reused, parameters)
for (const r of oaReports) if (r.listed_sources !== listed || r.years[0] > from || r.years[1] < until) throw new Error(`OpenAlex batch ${r.batch} was extracted for other years or another list of sources`)
const at = name => join(out, name), t = name => `'${join(tmp, name)}'`
const step = async (label, path, make) => {
  if (existsSync(path)) return
  const s = Date.now(); await make(path); console.log(`${label}: ${((Date.now() - s) / 1000).toFixed(0)} s`)
}
/** Relations are written once per bucket of the cited work, so that each bucket fits in memory later. */
const bucketed = async (label, dir, sql) => step(label, join(tmp, dir, 'done'), async done => {
  rmSync(join(tmp, dir), { recursive: true, force: true })
  await db.run(`COPY (SELECT *, cited % ${buckets} AS b FROM (${sql})) TO '${join(tmp, dir)}' (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (b))`)
  writeFileSync(done, '')
})
/** With --discard-inputs an extract is deleted once nothing later reads it: together with the results they need about 50 GB. */
const discard = (dir, re) => { if (flag('discard-inputs')) for (const f of readdirSync(dir)) if (re.test(f)) rmSync(join(dir, f)) }

const WORKS = `'${oa}/works-*.parquet'`, INDEX = `'${oc}/index-*.parquet'`, JW = `'${at('journal-works-*.parquet')}'`
await step('work keys', join(tmp, 'keys.parquet'), p => db.parquet(`SELECT w, CASE WHEN doi IS NOT NULL THEN hash(doi) END AS doi_h, s_primary, s IS NOT NULL AS in_journal, y FROM ${WORKS}`, p))
await step('duplicate records', join(tmp, 'canon.parquet'), p => db.parquet(doiDuplicatesSql(t('keys.parquet')), p))
const journalArgs = [WORKS, t('canon.parquet'), `'${arg('sources')}'`, eligibleSql()]
for (let i = 0; i < 8; i++) await step(`suspected duplicates ${i + 1}/8`, join(tmp, `duplicates-${i}.parquet`), p => db.parquet(suspectedDuplicatesSql(...journalArgs, i, 8), p))
// In parts, because a release file may not pass 2 GB. A journal is always in one part.
for (let i = 0; i < 8; i++) await step(`journal works ${i + 1}/8`, at(`journal-works-${i}.parquet`), p => db.parquet(`SELECT * FROM (${journalWorksSql(...journalArgs, t('duplicates-*.parquet'))}) WHERE j % 8 = ${i} ORDER BY j, y, w`, p))
await step('inventory', at('inventory.parquet'), p => db.parquet(`${inventorySql(JW)} ORDER BY j, y`, p))
await step('OMID map', join(tmp, 'omid.parquet'), p => db.parquet(omidMapSql(`'${oc}/meta-ids.parquet'`, t('keys.parquet'), t('canon.parquet')), p))
await step('citing OMIDs', join(tmp, 'omid-citing.parquet'), p => db.parquet(`SELECT m.omid, m.w FROM ${t('omid.parquet')} m JOIN ${t('keys.parquet')} k ON k.w = m.w WHERE k.y BETWEEN ${from} AND ${until}`, p))
await bucketed('OpenAlex relations', 'oa', canonEdgesSql(`'${oa}/edges-*.parquet'`, t('canon.parquet')))
discard(oa, /^edges-.*\.parquet$/)
// Where the OpenCitations relations went that are not in the graph.
await step('OpenCitations account', join(tmp, 'oc-account.json'), async p => writeFileSync(p, JSON.stringify(await db.one(`
  SELECT count(*) AS relations_read, count(*) FILTER (a.w IS NULL AND k.w IS NOT NULL) AS citing_outside_years, count(*) FILTER (k.w IS NULL) AS citing_unresolved,
    count(*) FILTER (a.w IS NOT NULL AND b.w IS NULL) AS cited_unresolved, count(*) FILTER (a.w = b.w) AS self_loops
  FROM ${INDEX} e LEFT JOIN ${t('omid.parquet')} k ON k.omid = e.citing LEFT JOIN ${t('omid-citing.parquet')} a ON a.omid = e.citing LEFT JOIN ${t('omid.parquet')} b ON b.omid = e.cited`))))
await bucketed('OpenCitations relations', 'oc', `SELECT a.w AS citing, b.w AS cited FROM ${INDEX} e JOIN ${t('omid-citing.parquet')} a ON a.omid = e.citing JOIN ${t('omid.parquet')} b ON b.omid = e.cited WHERE a.w <> b.w`)
discard(oc, /^index-.*\.parquet$/)
// What citing works need to be judged by, once for all buckets.
await step('citing works', join(tmp, 'citing.parquet'), p => db.parquet(citingWorksSql(WORKS, JW, t('canon.parquet'), from, until), p))
discard(oa, /^works-.*\.parquet$/)
await db.run(`CREATE TEMP TABLE citing AS SELECT * FROM ${t('citing.parquet')}`)

const total = {}
for (let b = 0; b < buckets; b++) {
  const nn = String(b).padStart(2, '0'), file = at(`edges-${nn}.parquet`), counts = join(tmp, `counts-${nn}.json`)
  // A bucket no relation of a source falls into has no directory.
  const part = dir => (existsSync(join(tmp, dir, `b=${b}`)) ? `(SELECT * FROM read_parquet('${join(tmp, dir, `b=${b}`)}/*.parquet', hive_partitioning = false))` : '(SELECT 0::BIGINT AS citing, 0::BIGINT AS cited WHERE false)')
  await step(`bucket ${nn}`, counts, async p => {
    await db.run(`CREATE OR REPLACE TEMP TABLE edge AS ${unionSql(part('oa'), part('oc'), 'citing')}`)
    await db.parquet('SELECT cited, citing, y, src, rec FROM edge ORDER BY cited, citing', file)
    await db.parquet(workCitationsSql('edge', `(SELECT w, j FROM ${JW} WHERE w % ${buckets} = ${b})`), at(`work-citations-${nn}.parquet`))
    const reported = await db.one(`SELECT (SELECT count(*) FROM ${part('oa')}) AS openalex, (SELECT count(*) FROM ${part('oc')}) AS opencitations`)
    const by = await db.one('SELECT count(*) AS relations, count(*) FILTER (src = 1) AS openalex_only, count(*) FILTER (src = 2) AS opencitations_only, count(*) FILTER (src = 3) AS both, count(*) FILTER (rec) AS from_records, count(*) FILTER (rec AND src = 2) AS from_records_opencitations_only FROM edge')
    writeFileSync(p, JSON.stringify({ ...by, reported_openalex: reported.openalex, reported_opencitations: reported.opencitations }))
    for (const dir of ['oa', 'oc']) rmSync(join(tmp, dir, `b=${b}`), { recursive: true, force: true })
  })
  for (const [k, v] of Object.entries(JSON.parse(readFileSync(counts, 'utf-8')))) total[k] = (total[k] ?? 0) + v
}
const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0)
const summary = {
  observed_at: new Date().toISOString().slice(0, 10), graph_version: GRAPH_VERSION, inventory_version: INVENTORY_VERSION, eligible_types: ELIGIBLE_TYPES, record_types: RECORD_TYPES, citing_years: [from, until], buckets,
  sources: {
    openalex_snapshot: { date: oaReports[0].snapshot, batches: oaReports.length, batches_expected: oaReports[0].batches, works: sum(oaReports, 'records'), relations: sum(oaReports, 'edges') },
    opencitations: { dump: ocReports[0].dump, published: ocReports[0].published, files: ocReports.length, relations_all_years: sum(ocReports, 'records'), ...JSON.parse(readFileSync(join(tmp, 'oc-account.json'), 'utf-8')) },
  },
  identity: {
    works_merged_by_doi: (await db.one(`SELECT count(*) AS n FROM ${t('canon.parquet')}`)).n,
    ...(await db.one(`SELECT count(*) AS omids_linked, count(*) FILTER (works > 1) AS omids_naming_several_works FROM ${t('omid.parquet')}`)),
  },
  relations: total,
}
writeFileSync(at('graph.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
