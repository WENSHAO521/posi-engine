#!/usr/bin/env node
/**
 * What the choice of benchmark population does: who is left out, how far percentiles move when a rule or a group of
 * journals changes, and how the population differs from the published ranking. Totals only; names no journal.
 *
 *   node scripts/benchmark/validate.mjs --snapshot <dir> --run <out of indicators/compute.mjs> --graph <dir> --subjects <journal-subjects.jsonl[.gz]>
 *     --corpus <global-corpus.json[.gz]> --data <posi-data checkout> --out <validation.json>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { rankWithTies } from '../../src/evaluation.mjs'
import { relatedPartyOf } from '../../src/governance.mjs'
import { membershipChanges } from '../../src/benchmark/snapshot.mjs'

const read = path => { const raw = readFileSync(path); return (path.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf-8') }
const lines = path => read(path).split('\n').filter(Boolean).map(l => JSON.parse(l))
const run = arg('run'), graph = arg('graph'), data = arg('data'), manifest = JSON.parse(read(join(arg('snapshot'), 'manifest.json')))
const rows = lines(join(arg('snapshot'), 'journals.jsonl.gz')), corpus = new Map(JSON.parse(read(arg('corpus'))).map(r => [r.posi_id, r]))
const subjects = new Map(lines(arg('subjects')).map(r => [r.posi_id, r]))
const db = await openDuck({ memory: '8GB' })
// The value before any reliability rule, so that looser rules can be tried.
const raw = new Map((await db.rows(`SELECT corpus_id, count(*)::INTEGER AS items, count(v)::INTEGER AS normalized, count(*) FILTER (obs) / count(*) AS coverage, avg(v) AS value
  FROM '${run}/normalized.parquet' JOIN (SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL) USING (j) GROUP BY 1`)).map(r => [r.corpus_id, r]))
for (const r of rows) Object.assign(r, { value: raw.get(r.corpus_id)?.value ?? null, coverage: raw.get(r.corpus_id)?.coverage ?? null, publisher: corpus.get(r.corpus_id).publisher, weights: subjects.get(r.corpus_id).categories })

const r1 = v => (v == null ? null : Math.round(v * 10) / 10), r3 = v => (v == null ? null : Number(v.toPrecision(3)))
const quantile = (list, p) => { if (!list.length) return null; const s = [...list].sort((a, b) => a - b), at = p * (s.length - 1), i = Math.floor(at); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (at - i) }
const quarter = p => Math.min(3, Math.floor(p / 25))

/** Percentiles within the category, as in the published ranking. */
function percentiles(list, category = r => r.category) {
  const by = Map.groupBy(list, category), out = new Map()
  for (const members of by.values()) for (const [id, x] of rankWithTies(members.map(r => ({ id: r.corpus_id, value: r.value })))) out.set(id, x.percentile)
  return out
}
const base = rows.filter(r => r.benchmark), before = percentiles(base), categoryOf = new Map(base.map(r => [r.corpus_id, r.category]))
/** Percentile points that the journals in both populations move by; signed median shows whether the others push them up. */
function shift(list, category = r => r.leading_category) {
  const after = percentiles(list, category), d = [], same = []
  for (const r of base) if (after.has(r.corpus_id) && category(r) === r.category) { const a = before.get(r.corpus_id), b = after.get(r.corpus_id); d.push(b - a); same.push(quarter(a) === quarter(b)) }
  const abs = d.map(Math.abs)
  return { population: list.length, compared: d.length, median_change: r1(quantile(d, 0.5)), median_absolute: r1(quantile(abs, 0.5)), p90_absolute: r1(quantile(abs, 0.9)), same_quarter: r3(same.filter(Boolean).length / same.length) }
}
const report = { snapshot: manifest.snapshot_id, journal_list: manifest.journal_list.sha256_uncompressed }

// 1. Rules
const valued = r => r.active && r.value != null, sure = r => r.subject_confidence === 'high' || r.subject_confidence === 'verified'
const drop = (r, ...ids) => r.exclusions.every(x => ids.includes(x))
report.rules = {
  standard_only: shift(base.filter(r => r.benchmark === 'standard')),
  minimum_20_items: shift(base.filter(r => r.items >= 20)), minimum_50_items: shift(base.filter(r => r.items >= 50)),
  minimum_5_items: shift(rows.filter(r => valued(r) && drop(r, 'too_few_items') && r.items >= 5)),
  coverage_50: shift(rows.filter(r => valued(r) && drop(r, 'citations_not_observable') && r.coverage >= 0.5)),
  coverage_any_unseen_as_uncited: shift(rows.filter(r => valued(r) && drop(r, 'citations_not_observable'))),
  coverage_90: shift(base.filter(r => r.coverage >= 0.9)),
  subject_medium_too: shift(rows.filter(r => valued(r) && drop(r, 'subject_uncertain') && (sure(r) || r.subject_confidence === 'medium'))),
  subject_any_confidence: shift(rows.filter(r => valued(r) && drop(r, 'subject_uncertain'))),
  all_active_with_a_leading_category: shift(rows.filter(r => valued(r) && r.leading_category)),
}
// Journals with several subjects counted in each by weight: percentile from weights below and equal.
{
  const by = new Map()
  for (const r of rows) if (r.evaluation_eligible) for (const c of r.weights) { const w = c.weight ?? c.share; if (!(w > 0)) continue; if (!by.has(c.category)) by.set(c.category, []); by.get(c.category).push({ v: r.value, w, id: r.corpus_id }) }
  const d = [], same = []
  for (const [cat, list] of by) {
    list.sort((a, b) => a.v - b.v)
    const total = list.reduce((s, x) => s + x.w, 0)
    for (let i = 0, low = 0; i < list.length;) {
      let k = i, w = 0
      while (k < list.length && list[k].v - list[i].v <= 1e-9) w += list[k++].w
      for (let n = i; n < k; n++) if (before.has(list[n].id) && cat === categoryOf.get(list[n].id)) { const a = before.get(list[n].id), b = 100 * (low + w / 2) / total; d.push(b - a); same.push(quarter(a) === quarter(b)) }
      low += w; i = k
    }
  }
  const abs = d.map(Math.abs)
  report.rules.several_subjects_by_weight = { compared: d.length, median_change: r1(quantile(d, 0.5)), median_absolute: r1(quantile(abs, 0.5)), p90_absolute: r1(quantile(abs, 0.9)), same_quarter: r3(same.filter(Boolean).length / same.length) }
}

// 2. Leaving one group of journals out of the population
const without = test => shift(base.filter(r => !test(r)))
const top = (key, n) => [...Map.groupBy(base, key)].filter(([k]) => k && k !== 'unknown').sort((a, b) => b[1].length - a[1].length).slice(0, n)
report.without_group = {
  country: Object.fromEntries(top(r => r.country, 6).map(([k, l]) => [k, { journals: l.length, ...without(r => r.country === k) }])),
  largest_publishers: Object.fromEntries(top(r => r.publisher, 3).map(([k, l], i) => [`publisher_${i + 1}`, { journals: l.length, ...without(r => r.publisher === k) }])),
  not_in_english: { journals: base.filter(r => !['en', 'unknown'].includes(r.language)).length, ...without(r => !['en', 'unknown'].includes(r.language)) },
  not_core_collection: { journals: base.filter(r => r.core).length, ...without(r => r.core) },
}
// The quarter with the lowest values taken out: what a population chosen for a better result would do.
report.without_lowest_quarter = without(r => before.get(r.corpus_id) < 25)

// 3. Those left out for their subject, beside those kept: PNCI does not depend on the journal's own category
const med = list => ({ journals: list.length, median_value: r3(quantile(list.map(r => r.value), 0.5)), median_items: quantile(list.map(r => r.items), 0.5) })
const ev = rows.filter(r => r.evaluation_eligible)
report.left_out_for_subject = Object.fromEntries([['kept', base], ...['subject_unknown', 'no_single_category', 'subject_uncertain'].map(k => [k, ev.filter(r => r.left_at === k)])].map(([k, l]) => [k, med(l)]))
report.left_out_for_data = Object.fromEntries(['too_few_items', 'citations_not_observable', 'inventory_incomplete'].map(k => [k, med(rows.filter(r => r.left_at === k && r.value != null))]))

// 4. Inclusion among active journals by several descriptions at once: share left out for each step
const share = (list, step) => r3(list.filter(r => step.includes(r.left_at)).length / list.length)
const steps = key => Object.fromEntries([...Map.groupBy(rows.filter(r => r.active), key)].filter(([, l]) => l.length >= 500).sort((a, b) => b[1].length - a[1].length)
  .map(([k, l]) => [k, { active: l.length, in_benchmark: r3(l.filter(r => r.benchmark).length / l.length), few_items: share(l, ['too_few_items']), not_observable: share(l, ['citations_not_observable']), subject: share(l, ['subject_unknown', 'no_single_category', 'subject_uncertain']) }]))
report.inclusion = { region: steps(r => r.region), language: steps(r => r.language), doi: steps(r => r.doi_kind), publisher_journals: steps(r => r.publisher_band), domain: steps(r => r.leading_category?.slice(0, 2) ?? 'none'),
  region_with_50_items_mostly_with_doi: steps(r => (r.items >= 50 && ['Crossref', 'other agency'].includes(r.doi_kind) ? r.region : 'all other journals')) }

// 5. The published ranking of 2026, whose September keys are followed to the December registry
const edition = JSON.parse(read(join(data, 'rankings/citation/citation-ranking-2026.json.gz'))).records.filter(r => r.citation_rank != null)
const successors = new Map(lines(join(data, 'audits/next-generation-phase-1-2026-12/corpus-successors.jsonl')).filter(s => s.successor).map(s => [s.old_id, s.successor]))
report.against_published_2026 = membershipChanges(edition.map(r => ({ id: r.journal_id, category: r.ranking_category_id })), rows, successors)

// 6. The curated benchmark list as a population: percentile in it, by percentile in the whole population
{
  const curated = new Set(JSON.parse(read(join(data, 'corpus/global-benchmark.json'))).map(j => j.posi_id)), list = base.filter(r => curated.has(r.corpus_id)), within = percentiles(list)
  report.curated_list_as_population = { journals: list.length, median_percentile_within_it_of_journals_in_the_global: Object.fromEntries([[20, 30], [40, 50], [60, 70], [80, 90]].map(([a, b]) => {
    const d = list.filter(r => before.get(r.corpus_id) >= a && before.get(r.corpus_id) < b); return [`${a}-${b}`, { journals: d.length, percentile: r1(quantile(d.map(r => within.get(r.corpus_id)), 0.5)) }] })) }
}

// 7. Conflict of interest: where the related parties' journals stand
const { parties } = JSON.parse(read(join(data, 'governance/related-parties.json')))
const coreJournals = new Map(JSON.parse(read(join(data, 'corpus/core-collection.json'))).map(j => [j.posi_id, j]))
report.core_collection = {}
for (const r of rows.filter(r => r.core)) { const k = relatedPartyOf(coreJournals.get(r.corpus_id), parties)?.relation ?? 'others', at = r.benchmark ? 'benchmark' : r.left_at; (report.core_collection[k] ??= {})[at] = (report.core_collection[k][at] ?? 0) + 1 }

writeFileSync(arg('out'), JSON.stringify(report, null, 1) + '\n')
console.log(JSON.stringify(report))
