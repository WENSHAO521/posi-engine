#!/usr/bin/env node
/**
 * Shadow PCI, PCI-5, PCS and PNCI from the citation graph run. Publishes nothing.
 *
 *   node scripts/indicators/compute.mjs --graph <dir> --subjects <dir with work-subjects-*.parquet> --registration <doi-registration.jsonl> --recall <recall.json> --out <dir> [--year 2025]
 *
 * --graph is the output of scripts/updates/apply-to-graph.mjs: the citation graph run with the register of retractions.
 * --trial accepts a graph that still holds notices, to measure their effect. --year is the
 * metric year: the last year whose citing works are complete. --registration comes from scripts/graph/check-doi-registration.mjs and
 * --recall from measure-recall.mjs: together they say for which items no citation means zero. Writes to --out:
 *   items.parquet        every eligible item with its citations by year
 *   groups.parquet       expected citations by category, year and type
 *   normalized.parquet   the normalized citation value of each item of the PNCI window
 *   indicators.jsonl.gz  one line per corpus journal, with states, counts and coverage
 *   summary.json
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { arg, flag } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { hasValue, meanInterval, PCI_SHADOW_VERSION, PCS_SHADOW_VERSION, PNCI_SHADOW_VERSION, reliability, WINDOWS } from '../../src/indicators/definitions.mjs'
import { observableClasses } from '../../src/indicators/observability.mjs'
import { groupsSql, itemsSql, meanCitationsSql, normalizedImpactSql, normalizedItemsSql, otherPapersSql, subjectItemsSql } from '../../src/indicators/indicators-sql.mjs'

const graph = arg('graph'), out = arg('out'), year = Number(arg('year', 2025))
if (!graph || !out || !arg('subjects') || !arg('registration') || !arg('recall')) { console.error('Usage: --graph <dir> --subjects <dir> --registration <jsonl> --recall <json> --out <dir> [--year 2025]'); process.exit(1) }
mkdirSync(out, { recursive: true })
const run = JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8')), [first, last] = run.citing_years
if (year > last) throw new Error(`the graph ends with citing year ${last}`)
if (WINDOWS.pnci(year).citing[0] < first) throw new Error(`PNCI ${year} needs citing works from ${WINDOWS.pnci(year).citing[0]}; the graph begins in ${first}`)
if (!run.updates?.notices_left_out && !flag('trial')) throw new Error('the graph has no register of retractions applied: run scripts/updates/apply-to-graph.mjs first')
const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '11GB') })
const file = name => `'${join(out, name)}'`
const recall = JSON.parse(readFileSync(arg('recall'), 'utf-8')), judged = observableClasses(recall.classes), classes = Object.keys(judged).filter(k => judged[k].observable)
await db.run(`CREATE TEMP TABLE registration AS SELECT doi, any_value(agency) AS agency FROM read_json('${arg('registration')}', columns = {doi: 'VARCHAR', agency: 'VARCHAR'}) GROUP BY doi`)
await db.parquet(itemsSql(`'${graph}/journal-works-*.parquet'`, `'${graph}/work-citations-*.parquet'`, [year - 5, year], [first, last], { registration: 'registration', classes }), join(out, 'items.parquet'))
const ITEMS = file('items.parquet')
await db.run(`CREATE TEMP TABLE corpus AS SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)

const w = Object.fromEntries(Object.entries(WINDOWS).map(([k, f]) => [k, f(year)]))
await db.run(`CREATE TEMP TABLE si AS ${subjectItemsSql(ITEMS, `(SELECT w, categories AS cats, weights FROM '${arg('subjects')}/work-subjects-*.parquet')`, w.pnci, first)}`)
await db.parquet(groupsSql('si', 'corpus'), join(out, 'groups.parquet'))
await db.parquet(normalizedItemsSql('si', file('groups.parquet')), join(out, 'normalized.parquet'))

const rows = {}
for (const k of ['pci', 'pci_5yr', 'pcs']) rows[k] = new Map((await db.rows(meanCitationsSql(ITEMS, w[k], first))).map(r => [r.j, r]))
rows.pnci = new Map((await db.rows(normalizedImpactSql(file('normalized.parquet')))).map(r => [r.j, r]))
const others = {}
for (const k in rows) others[k] = new Map((await db.rows(otherPapersSql(`'${graph}/journal-works-*.parquet'`, w[k]))).map(r => [r.j, r.other_papers]))
const quality = new Map(gunzipSync(readFileSync(join(graph, 'journal-quality.jsonl.gz'))).toString('utf-8').trim().split('\n').map(l => { const q = JSON.parse(l); return [q.corpus_id, q.inventory?.ratio ?? null] }))

const round = v => (v == null ? null : Number(v.toPrecision(6))), share = (a, b) => (b ? round(a / b) : null)
const states = { pci: {}, pci_5yr: {}, pcs: {}, pnci: {} }, why = { pci: {}, pci_5yr: {}, pcs: {}, pnci: {} }
const version = { pci: PCI_SHADOW_VERSION, pci_5yr: PCI_SHADOW_VERSION, pcs: PCS_SHADOW_VERSION, pnci: PNCI_SHADOW_VERSION }
const lines = (await db.rows('SELECT * FROM corpus ORDER BY corpus_id')).map(({ j, corpus_id }) => {
  const line = { corpus_id, inventory_check: quality.get(corpus_id) ?? null }
  for (const k in rows) {
    const r = { ...(rows[k].get(j) ?? { items: 0 }), other_papers: others[k].get(j) ?? 0 }, { status, reasons } = reliability(r, line.inventory_check)
    states[k][status] = (states[k][status] ?? 0) + 1
    for (const x of reasons) why[k][x] = (why[k][x] ?? 0) + 1
    line[k] = { status, reasons, value: null, items: r.items, other_papers: r.other_papers }
    if (!r.items) continue
    const mean = k === 'pnci' ? r.value : r.citations / r.items
    Object.assign(line[k], { citations: r.citations, coverage: share(r.observable, r.items), openalex_only: share(r.doi_citations_openalex_only, r.doi_citations) })
    if (k === 'pnci') line[k].normalized_items = r.normalized
    else Object.assign(line[k], { self_citations: r.self, crossref_doi: share(r.crossref_doi, r.items), non_doi: share(r.items - r.doi, r.items), zero_observable: share(r.nameable, r.items), retracted: r.retracted })
    if (!hasValue(status)) continue
    line[k].value = round(mean)
    line[k].interval = meanInterval(mean, r.sd, r.normalized ?? r.items)?.map(round) ?? null
    if (k === 'pnci') Object.assign(line[k], { median: round(r.median), top_item_share: round(r.top_item_share), self_share: round(r.self_share) })
    else Object.assign(line[k], { without_self: round((r.citations - r.self) / r.items), self_rate: share(r.self, r.citations) })
  }
  return JSON.stringify(line)
})
const body = lines.join('\n') + '\n'
writeFileSync(join(out, 'indicators.jsonl.gz'), gzipSync(body))
const summary = {
  shadow: true, metric_year: year, versions: version, windows: w,
  graph: { graph_version: run.graph_version, openalex_snapshot: run.sources.openalex_snapshot.date, opencitations: run.sources.opencitations.dump },
  updates: run.updates,
  observability: { measured_at: recall.measured_at, graph_version: recall.graph_version, classes: judged, items: Object.fromEntries((await db.rows(`SELECT coalesce(doi_class, 'no DOI') AS k, count(*) AS n FROM ${ITEMS} WHERE y BETWEEN ${w.pnci.items[0]} AND ${w.pnci.items[1]} GROUP BY 1 ORDER BY 2 DESC`)).map(r => [r.k, r.n])) },
  journals: lines.length, states, reasons: why,
  items: Object.fromEntries(Object.entries(rows).map(([k, m]) => [k, [...m.values()].reduce((s, r) => ({ journals: s.journals + 1, items: s.items + r.items, citations: s.citations + r.citations, ...(k === 'pnci' ? { normalized: s.normalized + r.normalized } : { self: s.self + r.self, retracted: s.retracted + r.retracted }) }), { journals: 0, items: 0, citations: 0, ...(k === 'pnci' ? { normalized: 0 } : { self: 0, retracted: 0 }) })])),
  indicators_sha256: createHash('sha256').update(body).digest('hex'),
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
