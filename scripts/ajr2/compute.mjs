#!/usr/bin/env node
/**
 * AJR 2.0 as shadow: the stage of every corpus journal, and AJR-E 2.0 or AJR-M 2.0 for the journals whose sites were
 * read for PQF 2.0. Publishes nothing and writes nothing to posi-data's records.
 *
 *   node scripts/ajr2/compute.mjs --posi-data <dir> --graph <dir> --indicators <indicators.jsonl.gz> --subjects <journal-subjects.jsonl.gz>
 *     --pqf2 <results.jsonl[.gz]> [--pqf2 ...] --out <dir> [--as-of 2026-09-30] [--previous <stages.jsonl.gz of the check a year before>]
 *
 * --graph is the output of scripts/updates/apply-to-graph.mjs, the one --indicators was made from. --as-of is the last day of a month the graph covers;
 * it dates the publications, while the sites keep the day they were read.
 * --out gets journals.jsonl.gz (one line per corpus journal: history, stage, citation percentile), ratings.jsonl.gz
 * (one per journal with a PQF 2.0 record) and summary.json.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import { openDuck } from '../graph/duck.mjs'
import { hasValue } from '../../src/indicators/definitions.mjs'
import { MIN_CATEGORY_SIZE } from '../../src/ranking.mjs'
import { AJR_E2_VERSION, AJR_M2_VERSION, frequencyMonths, INVENTORY_CONFIRMED, LIFECYCLE2_VERSION } from '../../src/ajr2/definitions.mjs'
import { eligibleSql, historySql, monthsTo, windowsSql } from '../../src/ajr2/journal-sql.mjs'
import { percentileIn, rateEarly, rateMature } from '../../src/ajr2/score.mjs'
import { classifyStage } from '../../src/ajr2/stage.mjs'

const { values: a } = parseArgs({ options: { 'posi-data': { type: 'string' }, graph: { type: 'string' }, indicators: { type: 'string' }, subjects: { type: 'string' }, pqf2: { type: 'string', multiple: true, default: [] }, out: { type: 'string' }, 'as-of': { type: 'string', default: '2026-09-30' }, previous: { type: 'string' }, memory: { type: 'string', default: '9GB' } } })
const asOf = a['as-of'], next = new Date(Date.parse(`${asOf}T00:00:00Z`) + 86400000)
if (!a['posi-data'] || !a.graph || !a.indicators || !a.subjects || !a.out || next.getUTCDate() !== 1) { console.error('Usage: --posi-data <dir> --graph <dir> --indicators <file> --subjects <file> --pqf2 <file> --out <dir> [--as-of <last day of a month>]'); process.exit(1) }
mkdirSync(a.out, { recursive: true })
const lines = f => { const b = readFileSync(f); return (f.endsWith('.gz') ? gunzipSync(b) : b).toString('utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)) }
const put = (name, rows) => { const body = rows.map(r => JSON.stringify(r)).join('\n') + '\n'; writeFileSync(join(a.out, name), gzipSync(body)); return createHash('sha256').update(body).digest('hex') }
const round = (v, d = 2) => (v == null ? null : Number(v.toFixed(d))), iso = d => d?.toISOString().slice(0, 10) ?? null

// The journals: the Core Collection and the directory carry other ids than the corpus, and a frequency.
const dir = a['posi-data'], records = [...readdirSync(join(dir, 'journals/discovered')).filter(f => f.endsWith('.jsonl')).flatMap(f => lines(join(dir, 'journals/discovered', f))),
  ...JSON.parse(readFileSync(join(dir, 'corpus/core-collection.json'), 'utf-8'))]
const db = await openDuck({ tmp: join(a.out, 'spill'), memory: a.memory })
const sources = await db.rows(`SELECT s, j, corpus_id, issn_l FROM '${a.graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)
const journalOf = new Map(), corpusOf = new Map()
for (const s of sources) { journalOf.set(`S${s.s}`, s.j); journalOf.set(s.corpus_id, s.j); if (s.issn_l && !journalOf.has(s.issn_l)) journalOf.set(s.issn_l, s.j); if (!corpusOf.has(s.j) || s.corpus_id < corpusOf.get(s.j)) corpusOf.set(s.j, s.corpus_id) }
const find = r => { const i = r.identifiers ?? r; return [r.posi_id ?? r.id, i.openalex_source_id, i.issn_l, i.issn_online, i.issn_print].map(k => k && journalOf.get(k)).find(j => j != null) ?? null }
// The Core Collection comes last: its journals are in the directory too, without a frequency.
const directory = new Map(records.map(r => [r.posi_id ?? r.id, { j: find(r), frequency: r.frequency ?? null }]))
const frequency = new Map([...directory.values()].filter(r => r.j != null && r.frequency).map(r => [r.j, r.frequency]))

// History of every corpus journal.
await db.run(`CREATE TEMP TABLE corpus AS SELECT DISTINCT j FROM '${a.graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)
await db.run(`CREATE TEMP TABLE items AS ${eligibleSql(`'${a.graph}/journal-works-*.parquet'`, 'corpus', asOf)}`)
await db.run(`CREATE TEMP TABLE history AS ${historySql('items', asOf)}`)
const schedules = [...frequency].filter(([, f]) => Number.isInteger(frequencyMonths(f)))
await db.run('CREATE TEMP TABLE yearly_size AS SELECT j, 12 AS size FROM history')
await db.run('CREATE TEMP TABLE schedule_size (j BIGINT, size INTEGER)')
if (schedules.length) await db.run(`INSERT INTO schedule_size VALUES ${schedules.map(([j, f]) => `(${j}, ${frequencyMonths(f)})`).join(', ')}`)
const continuity = new Map((await db.rows(windowsSql('items', 'history', 'yearly_size', asOf))).map(r => [r.j, r]))
const schedule = new Map((await db.rows(windowsSql('items', 'history', 'schedule_size', asOf))).map(r => [r.j, r]))
const history = await db.rows(`SELECT * REPLACE (yearly::VARCHAR AS yearly), ${monthsTo('start', asOf)}::INTEGER AS months, ${monthsTo('latest', asOf)}::INTEGER AS months_since_last FROM history`)
// A journal without one dated eligible item keeps its line, as unknown.
for (const { j } of await db.rows('SELECT j FROM corpus WHERE j NOT IN (SELECT j FROM history)')) history.push({ j, start: null, first: null, latest: null, months: null, months_since_last: null, items: 0, yearly: '[0,0,0,0,0]', recent: 0 })

// Citation percentile within the subject category, among all journals with a PNCI. Being in the Core Collection plays no part.
const pnci = new Map(lines(a.indicators).map(r => [r.corpus_id, r])), category = new Map()
for (const s of lines(a.subjects)) if (s.status === 'classified' && s.primary) category.set(s.posi_id, s.primary)
const confirmed = new Set(lines(join(a.graph, 'journal-quality.jsonl.gz')).filter(q => q.inventory?.ratio >= INVENTORY_CONFIRMED && q.crossref_doi?.ratio >= INVENTORY_CONFIRMED).map(q => q.corpus_id))
const peers = new Map()
for (const h of history) { const id = corpusOf.get(h.j), c = category.get(id), p = pnci.get(id)?.pnci; if (c && p && hasValue(p.status)) peers.set(c, [...(peers.get(c) ?? []), p.value]) }
for (const v of peers.values()) v.sort((x, y) => x - y)
const previous = new Map(a.previous ? lines(a.previous).map(r => [r.corpus_id, r.stage]) : [])

const journals = new Map()
for (const h of history.sort((x, y) => x.j - y.j)) {
  const id = corpusOf.get(h.j), p = pnci.get(id)?.pnci, c = category.get(id) ?? null, sorted = peers.get(c) ?? [], yearly = JSON.parse(h.yearly)
  const measured = p != null && hasValue(p.status) && sorted.length >= MIN_CATEGORY_SIZE, at = v => round(percentileIn(sorted, v))
  const citation = measured ? { percentile: at(p.value), low: at(p.interval?.[0] ?? p.value), high: at(p.interval?.[1] ?? p.value), provisional: p.status === 'PROVISIONAL', self_share: p.self_share } : null
  const s = classifyStage({ months: h.months, months_since_last: h.months_since_last, active_years: yearly.filter(n => n > 0).length, window_items: yearly.slice(0, 4).reduce((x, y) => x + y, 0), citation_measured: measured }, previous.get(id) ?? null)
  journals.set(h.j, { corpus_id: id, start: iso(h.start), first: iso(h.first), latest: iso(h.latest), months: h.months, items: h.items, yearly, inventory_confirmed: confirmed.has(id), year_only: h.recent ? h.recent_year_only / h.recent > 0.5 : null, category: c, citation, stage: s.stage, model: s.model, reasons: s.reasons })
}

const ratings = [], seen = new Set()
for (const f of a.pqf2) for (const r of lines(f)) {
  if (seen.has(r.posi_id)) continue
  seen.add(r.posi_id)
  const d = directory.get(r.posi_id) ?? {}, h = journals.get(d.j), base = { posi_id: r.posi_id, corpus_id: h?.corpus_id ?? null, site_read: r.site.readable, site_assessed_at: r.assessed_at }
  if (!h || h.stage === 'unknown') { ratings.push({ ...base, stage: 'unknown', model: null, reasons: h?.reasons ?? ['not_in_the_inventory'] }); continue }
  const p = pnci.get(h.corpus_id), w = continuity.get(d.j), sch = schedule.get(d.j)
  const input = { statuses: Object.fromEntries(r.criteria.map(c => [c.criterion_id, c.status])), category: h.category, frequency: d.frequency, schedule: sch ? { expected: sch.windows, met: sch.active } : null, year_only: h.year_only, inventory_confirmed: h.inventory_confirmed, yearly: h.yearly, items: h.items, months: h.months, citation: h.citation,
    early_citations: p?.pcs && hasValue(p.pcs.status) ? { pcs: p.pcs.value, status: p.pcs.status, items: p.pcs.items } : null }
  const early = rateEarly({ ...input, continuity: w }), mature = rateMature({ ...input, continuity: { windows: 5, active: h.yearly.filter(n => n > 0).length } })
  // Both models are kept for the comparison; `result` is the one the stage calls for.
  ratings.push({ ...base, stage: h.stage, model: h.model, reasons: h.reasons, months: h.months, items_published: h.items, category: h.category, languages: r.site.languages, result: h.model === 'AJR-M' ? mature : h.model === 'AJR-E' ? early : null, both: { early, mature } })
}

const siteDates = ratings.map(r => r.site_assessed_at).sort()
const count = (list, f) => list.reduce((m, x) => { const k = f(x); if (k != null) m[k] = (m[k] ?? 0) + 1; return m }, {})
const all = [...journals.values()], old = all.filter(j => j.stage === 'transition')
const summary = {
  shadow: true, as_of: asOf, site_assessed: { from: siteDates[0] ?? null, to: siteDates.at(-1) ?? null }, versions: { ajr_e: AJR_E2_VERSION, ajr_m: AJR_M2_VERSION, lifecycle: LIFECYCLE2_VERSION },
  journals: all.length, stages: count(all, j => j.stage), transition_reasons: old.flatMap(j => j.reasons).reduce((m, r) => ({ ...m, [r]: (m[r] ?? 0) + 1 }), {}),
  mature_by_age_alone: all.filter(j => j.months >= 60).length, start_after_first_record: all.filter(j => j.start !== j.first).length,
  ratings: { journals: ratings.length, by_stage: count(ratings, r => r.stage), by_model_and_status: count(ratings.filter(r => r.result), r => `${r.model} ${r.result.status}`) },
  journals_sha256: put('journals.jsonl.gz', all), ratings_sha256: put('ratings.jsonl.gz', ratings),
}
writeFileSync(join(a.out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
