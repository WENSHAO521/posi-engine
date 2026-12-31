#!/usr/bin/env node
/**
 * What a new indicator run changes in the shadow ranking, by the kind of DOI most items of a journal have. Totals only.
 *
 *   node scripts/ranking2/compare-runs.mjs --before <ranking dir> --before-snapshot <dir> --after <ranking dir> --after-snapshot <dir> --run <new out of indicators/compute.mjs> --graph <dir>
 *     --recall <recall.json of indicators/measure-recall.mjs> --out <comparison.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { observableClasses } from '../../src/indicators/observability.mjs'
import { compare, quantile } from '../../src/ranking2/compare.mjs'
import { percentileAmong } from '../../src/ranking2/rank.mjs'

const need = ['before', 'before-snapshot', 'after', 'after-snapshot', 'run', 'graph', 'recall', 'out']
if (need.some(n => !arg(n))) { console.error(`Usage: ${need.map(n => `--${n}`).join(' ')}`); process.exit(1) }
const lines = path => gunzipSync(readFileSync(path)).toString('utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const [before, after] = ['before', 'after'].map(k => ({ rows: lines(join(arg(k), 'ranking.jsonl.gz')).filter(r => r.rank != null), facts: new Map(lines(join(arg(`${k}-snapshot`), 'journals.jsonl.gz')).map(r => [r.corpus_id, r])), versions: JSON.parse(readFileSync(join(arg(k), 'summary.json'), 'utf-8')).versions }))
const db = await openDuck({ tmp: join(arg('run'), 'spill-compare'), memory: '5GB' }), { metric_year: y } = JSON.parse(readFileSync(join(arg('run'), 'summary.json'), 'utf-8'))
// The kind that half of the items or more have.
const kind = new Map((await db.rows(`WITH n AS (SELECT corpus_id, coalesce(doi_class, 'no DOI') AS k, count(*) AS n FROM '${arg('run')}/items.parquet' JOIN (SELECT DISTINCT j, corpus_id FROM '${arg('graph')}/journal-sources.parquet' WHERE corpus_id IS NOT NULL) USING (j) WHERE y BETWEEN ${y - 4} AND ${y - 1} GROUP BY ALL)
  SELECT corpus_id, k FROM n QUALIFY n * 2 >= sum(n) OVER (PARTITION BY corpus_id) AND row_number() OVER (PARTITION BY corpus_id ORDER BY n DESC, k) = 1`)).map(r => [r.corpus_id, r.k])), kindOf = id => kind.get(id) ?? 'mixed'
const KINDS = ['crossref', 'other', 'datacite', 'unregistered', 'unknown', 'no DOI', 'mixed'], r3 = v => (v == null ? null : Math.round(v * 1000) / 1000), share = (l, f) => (l.length ? r3(l.filter(f).length / l.length) : null)

/** Percentile of each journal of a kind less the mean of the Crossref journals of its country, language, category and size. */
function gap({ rows, facts }, place = r => r.percentile) {
  const d = Object.fromEntries(KINDS.map(k => [k, []])), cell = r => { const f = facts.get(r.id); return [f.country, f.language, r.category, f.items_band].join() }
  for (const l of Map.groupBy(rows.filter(r => facts.get(r.id).country !== 'unknown'), cell).values()) {
    const c = l.filter(r => kindOf(r.id) === 'crossref')
    if (c.length) for (const r of l) if (kindOf(r.id) !== 'crossref') d[kindOf(r.id)].push(place(r) - c.reduce((s, x) => s + x.percentile, 0) / c.length)
  }
  return Object.fromEntries(Object.entries(d).filter(([, l]) => l.length >= 20).map(([k, l]) => [k, { journals: l.length, median: r3(quantile(l, 0.5)), mean: r3(l.reduce((a, b) => a + b, 0) / l.length) }]))
}
// Where a journal would stand if its class were seen as well as Crossref: an estimate of how much of the gap is missing
// data. It lifts every value alike and cannot mend a journal without any citation, so it tends to be too low.
const recall = observableClasses(JSON.parse(readFileSync(arg('recall'), 'utf-8')).classes), values = new Map([...Map.groupBy(before.rows, r => r.category)].map(([c, l]) => [c, l.map(r => r.value).sort((a, b) => a - b)]))
const asIfSeen = r => { const x = recall[kindOf(r.id)]?.relative; return x && x < 1 ? percentileAmong(values.get(r.category), r.value / x) : r.percentile }
const now = new Map(after.rows.map(r => [r.id, r])), was = new Map(before.rows.map(r => [r.id, r])), stay = before.rows.filter(r => now.has(r.id))
const shifts = l => { const d = l.map(r => now.get(r.id).percentile - r.percentile); return l.length < 20 ? { journals: l.length } : { journals: l.length, median_shift: r3(quantile(d, 0.5)), p05: r3(quantile(d, 0.05)), p95: r3(quantile(d, 0.95)), same_quartile: share(l, r => now.get(r.id).quartile === r.quartile), same_zone: share(l.filter(r => r.zone && now.get(r.id).zone), r => now.get(r.id).zone === r.zone) } }
const percentiles = l => new Map(l.map(r => [r.id, r.percentile]))
const report = {
  before: before.versions, after: after.versions,
  ranked: { before: before.rows.length, after: after.rows.length, in_both: stay.length, joined: after.rows.filter(r => !was.has(r.id)).length },
  by_kind: Object.fromEntries(KINDS.map(k => { const b = before.rows.filter(r => kindOf(r.id) === k), a = after.rows.filter(r => kindOf(r.id) === k); return [k, { ranked_before: b.length, ranked_after: a.length, without_citation_before: share(b, r => r.value === 0), without_citation_after: share(a, r => r.value === 0), provisional_after: share(a, r => r.status === 'provisional'), provisional_as_citations_come_from_one_source: share(a, r => after.facts.get(r.id).provisional.includes('citations_from_one_source')), stay: shifts(b.filter(r => now.has(r.id))) }] })),
  gap_to_comparable_crossref_journals: { before: gap(before), before_if_seen_as_well_as_crossref: gap(before, asIfSeen), after: gap(after) },
  journals_in_both: compare(percentiles(stay), percentiles(after.rows.filter(r => was.has(r.id))), { zoned: new Set(stay.filter(r => r.zone && now.get(r.id).zone).map(r => r.id)) }),
  quartiles_of_those_that_leave: Object.fromEntries(['Q1', 'Q2', 'Q3', 'Q4'].map(q => [q, before.rows.filter(r => !now.has(r.id) && r.quartile === q).length])),
  leave_for: Object.fromEntries([...Map.groupBy(before.rows.filter(r => !now.has(r.id)), r => after.facts.get(r.id).left_at ?? 'category')].map(([k, l]) => [k, l.length])),
  benchmark_by_region: Object.fromEntries([...Map.groupBy([...after.facts.values()].filter(f => f.active), f => f.region)].filter(([, l]) => l.length >= 500).map(([k, l]) => [k, { active: l.length, before: share(l, f => before.facts.get(f.corpus_id)?.benchmark), after: share(l, f => f.benchmark) }])),
}
writeFileSync(arg('out'), JSON.stringify(report, null, 1) + '\n')
console.log(JSON.stringify(report, null, 1))
process.exit(0)
