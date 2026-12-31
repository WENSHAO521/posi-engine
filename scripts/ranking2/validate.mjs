#!/usr/bin/env node
/**
 * How stable Citation Ranking 2.0 is, and what separates it from the published edition. Totals only; names no journal.
 *
 *   node scripts/ranking2/validate.mjs --ranking <out of build.mjs> --snapshot <dir> --run <out of indicators/compute.mjs> --graph <dir> --subjects <dir>
 *     --data <posi-data checkout> --out <validation.json> [--only <section,section>]
 *
 * --subjects also holds journal-subjects-*.jsonl.gz. --only runs some sections and writes only those, so that parts can run side by side.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { calculateCitationQuartile, calculatePercentile, calculatePOSIZone, rankWithTies } from '../../src/evaluation.mjs'
import { relatedPartyOf } from '../../src/governance.mjs'
import { groupsSql, normalizedImpactSql, normalizedItemsSql, subjectItemsSql } from '../../src/indicators/indicators-sql.mjs'
import { compare as compareAll, migration, quantile } from '../../src/ranking2/compare.mjs'
import { percentileAmong } from '../../src/ranking2/rank.mjs'
import { generator } from '../../src/ranking2/resample.mjs'

const dir = arg('ranking'), run = arg('run'), graph = arg('graph'), subjects = arg('subjects'), data = arg('data')
if (!dir || !run || !graph || !subjects || !data || !arg('snapshot') || !arg('out')) { console.error('Usage: --ranking --snapshot --run --graph --subjects --data --out'); process.exit(1) }
const unzip = p => gunzipSync(readFileSync(p)).toString('utf-8'), lines = t => t.split('\n').filter(Boolean).map(l => JSON.parse(l))
const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf-8')), text = unzip(join(dir, 'ranking.jsonl.gz'))
if (createHash('sha256').update(text).digest('hex') !== summary.ranking_sha256) throw new Error('ranking.jsonl.gz is not the file summary.json describes')
const rows = lines(text), facts = new Map(lines(unzip(join(arg('snapshot'), 'journals.jsonl.gz'))).map(r => [r.corpus_id, r]))
const members = rows.filter(r => r.rank != null), positions = rows.filter(r => r.status === 'position_only'), base = new Map(members.map(r => [r.id, r.percentile]))
// Provisional journals have no zone, so they count for percentiles and quartiles only.
const zoned = new Set(members.filter(r => r.zone).map(r => r.id)), compare = (a, b, options) => compareAll(a, b, { zoned, ...options })
const subject = new Map(lines(unzip(join(subjects, readdirSync(subjects).find(f => /^journal-subjects-.*\.gz$/.test(f))))).map(s => [s.posi_id, s]))
const db = await openDuck({ tmp: join(dir, `spill-${process.pid}`), memory: arg('memory', '6GB') })
await db.run(`CREATE TEMP TABLE ids AS SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)

const report = { ranking_sha256: summary.ranking_sha256 }, only = arg('only')?.split(',')
const section = async (name, f) => { if (only && !only.includes(name)) return; const t = Date.now(); report[name] = await f(); console.error(`${name}: ${((Date.now() - t) / 1000).toFixed(0)} s`) }
const r3 = v => (v == null ? null : Math.round(v * 1000) / 1000), share = (l, test) => (l.length ? r3(l.filter(test).length / l.length) : null)
/** Percentiles in the category; categories too small to be ranked are left out. */
const percentiles = (list, category = r => r.category, value = r => r.value) => {
  const out = new Map()
  for (const l of Map.groupBy(list, category).values()) if (l.length >= 20) for (const [id, r] of rankWithTies(l.map(m => ({ id: m.id, value: value(m) })))) out.set(id, r.percentile)
  return out
}
const table = (list, key, order, f) => Object.fromEntries(order.map(k => [k, list.filter(r => key(r) === k)]).filter(([, l]) => l.length).map(([k, l]) => [k, { journals: l.length, ...f(l) }]))
const BANDS = ['10 to 19', '20 to 49', '50 to 199', '200 to 999', '1,000 or more'], band = r => facts.get(r.id).items_band

// The same percentiles by another route: counted in SQL from the values.
await section('recount', async () => {
  const c = await db.one(`WITH r AS (SELECT * FROM read_json('${join(dir, 'ranking.jsonl.gz')}', sample_size = -1, union_by_name = true) WHERE rank IS NOT NULL),
    x AS (SELECT a.id, any_value(a.percentile) AS p, any_value(a.quartile) AS q, 100 * (count(*) FILTER (b.value < a.value) + 0.5 * count(*) FILTER (b.value = a.value)) / count(*) AS again FROM r a JOIN r b USING (category) GROUP BY a.id)
    SELECT count(*) AS journals, count(*) FILTER (abs(p - again) > 1e-6) AS other_percentile, count(*) FILTER (q <> CASE WHEN again >= 75 THEN 'Q1' WHEN again >= 50 THEN 'Q2' WHEN again >= 25 THEN 'Q3' ELSE 'Q4' END) AS other_quartile FROM x`)
  return c
})

// From the published edition, one change at a time, always the same journals. What is left at the end is the change of method, not of the journals.
await section('from_published', async () => {
  const successor = new Map(readJsonl(join(data, 'audits/next-generation-phase-1-2026-12/corpus-successors.jsonl')).map(s => [s.old_id, s.successor])), value = new Map(rows.map(r => [r.id, r]))
  const published = JSON.parse(unzip(join(data, 'rankings/citation/citation-ranking-2026.json.gz'))).records.filter(r => r.citation_rank != null), seen = new Set(), both = []
  let positioned = 0, withQuartile = 0
  for (const p of published) {
    const id = facts.has(p.journal_id) ? p.journal_id : successor.get(p.journal_id), now = value.get(id)
    if (now?.rank == null || seen.has(id)) { if (now?.status === 'position_only') { positioned++; if (now.quartile) withQuartile++ } continue }
    seen.add(id); both.push({ id, value: now.value, old: p.pnci, category: now.category, was: p.ranking_category_id, edition: p.citation_percentile, zones: p.posi_zone != null && now.zone != null })
  }
  const edition = new Map(both.map(r => [r.id, r.edition])), s1 = percentiles(both, r => r.was, r => r.old), s2 = percentiles(both, r => r.was), s3 = percentiles(both), s4 = new Map(both.map(r => [r.id, base.get(r.id)])), same = new Set(both.filter(r => r.was === r.category).map(r => r.id)), z = { zoned: new Set(both.filter(r => r.zones).map(r => r.id)) }, zm = { ...z, matrices: true }
  const part = m => new Map([...m].filter(([id]) => same.has(id)))
  return {
    ranked_in_both: both.length, ranked_before_position_only_now: positioned, of_these_with_a_quartile: withQuartile, same_category: same.size,
    whole_change: compare(edition, s4, zm), whole_change_same_category: compare(part(edition), part(s4), z),
    step_1_only_journals_in_both: compare(edition, s1, z), step_2_new_indicator: compare(s1, s2, zm), step_3_new_category: compare(s2, s3, zm), step_4_whole_population: compare(s3, s4, z),
  }
})

// Real years apart against the same years cut in two: the second has no change in it, only the choice of publications.
await section('time', async () => {
  const items = `'${run}/items.parquet'`, subj = `(SELECT w, categories AS cats, weights FROM '${subjects}/work-subjects-*.parquet')`, y = summary.metric_year, category = new Map(members.map(r => [r.id, r.category]))
  const measure = async w => {
    await db.run(`CREATE OR REPLACE TEMP TABLE si AS ${subjectItemsSql(items, subj, w, y - 4)}`)
    await db.run(`CREATE OR REPLACE TEMP TABLE g AS ${groupsSql('si', 'ids')}`)
    await db.run(`CREATE OR REPLACE TEMP TABLE n AS ${normalizedItemsSql('si', 'g')}`)
    const read = async where => new Map((await db.rows(`SELECT corpus_id, m.value, m.normalized FROM (${normalizedImpactSql(`(SELECT * FROM n ${where})`)}) m JOIN ids USING (j) WHERE m.normalized >= 10`)).map(r => [r.corpus_id, r.value]))
    return { whole: await read(''), halves: [await read('WHERE hash(w) % 2 = 0'), await read('WHERE hash(w) % 2 = 1')] }
  }
  const against = (a, b, least = 0) => {
    const ids = members.filter(r => a.has(r.id) && b.has(r.id) && facts.get(r.id).items >= least).map(r => ({ id: r.id, category: category.get(r.id), a: a.get(r.id), b: b.get(r.id) }))
    return compare(percentiles(ids, undefined, r => r.a), percentiles(ids, undefined, r => r.b), { matrices: least === 0 })
  }
  const windows = { a: { items: [y - 4, y - 2], citing: [y - 4, y - 1] }, b: { items: [y - 3, y - 1], citing: [y - 3, y] }, c: { items: [y - 4, y - 3], citing: [y - 4, y - 2] }, d: { items: [y - 2, y - 1], citing: [y - 2, y] } }, m = {}
  for (const k in windows) m[k] = await measure(windows[k])
  const three = [m.a.whole, m.b.whole], two = [m.c.whole, m.d.whole]
  return { windows, one_year_apart_three_year_windows: against(...three), two_years_apart_no_publication_in_common: against(...two), same_two_years_cut_in_half: against(...m.d.halves),
    from_200_items: { one_year_apart: against(...three, 200), two_years_apart: against(...two, 200), cut_in_half: against(...m.d.halves, 200) } }
})

// Which publications happen to be in the window.
await section('resampling', async () => ({
  draws: summary.parameters.draws,
  by_items: table(members, band, BANDS, l => ({ median_range: r3(quantile(l.map(r => r.percentile_range[1] - r.percentile_range[0]), 0.5)), quartile_held_in_90_percent: share(l, r => r.quartile_held >= 0.9), quartile_held_in_under_half: share(l, r => r.quartile_held < 0.5) })),
  all: { journals: members.length, median_range: r3(quantile(members.map(r => r.percentile_range[1] - r.percentile_range[0]), 0.5)), quartile_held_in_90_percent: share(members, r => r.quartile_held >= 0.9), quartile_held_in_under_half: share(members, r => r.quartile_held < 0.5) },
  by_quartile: table(members, r => r.quartile, ['Q1', 'Q2', 'Q3', 'Q4'], l => ({ quartile_held_in_90_percent: share(l, r => r.quartile_held >= 0.9) })),
  zone_reached_even_at_the_lower_end: migration(members.filter(r => r.zone).map(r => [r.percentile, r.percentile_range[0]]), calculatePOSIZone, [1, 2, 3, 4]),
  zone_1_by_items: table(members.filter(r => r.zone), band, BANDS, l => ({ in_zone_1: share(l, r => r.zone === 1), still_zone_1_at_the_lower_end: share(l, r => r.percentile_range[0] >= 95) })),
}))

await section('ties', async () => {
  const tied = members.filter(r => r.tied), n = r => r.of, best = new Map(members.map(r => [r.id, calculatePercentile(r.rank, n(r))])), worst = new Map(members.map(r => [r.id, calculatePercentile(r.rank + r.tied, n(r))]))
  const zero = summary.categories.map(c => { const l = members.filter(r => r.category === c.category); return { category: c.category, journals: l.length, without_citations: l.filter(r => r.value === 0).length } })
  // The largest share of one tied group decides whether a category can be ranked.
  const highest = zero.sort((a, b) => b.without_citations / b.journals - a.without_citations / a.journals)[0]
  return { tied: tied.length, tied_without_citations: tied.filter(r => r.value === 0).length, best_rank_of_the_group: compare(base, best), worst_rank_of_the_group: compare(base, worst), largest_share_without_citations: { ...highest, share: r3(highest.without_citations / highest.journals) } }
})

await section('population', async () => {
  const f = r => facts.get(r.id), out = {}, without = test => compare(base, percentiles(members.filter(r => !test(r))))
  out.standard_only = without(r => r.status !== 'standard')
  out.medium_subjects_too = compare(base, percentiles([...members, ...positions.filter(r => subject.get(r.id).confidence === 'medium').map(r => ({ ...r, category: subject.get(r.id).primary }))]))
  out.every_leading_category_too = compare(base, percentiles([...members, ...positions.filter(r => subject.get(r.id).primary).map(r => ({ ...r, category: subject.get(r.id).primary }))]))
  for (const [name, k] of [['United States', 'US'], ['United Kingdom', 'GB'], ['Indonesia', 'ID']]) out[`without_${name}`] = without(r => f(r).country === k)
  const half = generator(7), pick = new Set(members.filter(() => half(2)).map(r => r.id))
  out.random_half = without(r => !pick.has(r.id))
  // How large a category must be: each journal placed among n - 1 others of its category, drawn at random.
  const below = generator(11), by = Map.groupBy(members, r => r.category), sizes = {}
  for (const n of [20, 30, 50, 100, 200]) {
    const pairs = []
    for (const l of by.values()) if (l.length >= 1000) for (let k = 0; k < 300; k++) { const own = l[below(l.length)], others = []; while (others.length < n - 1) { const o = l[below(l.length)]; if (o !== own) others.push(o.value) } pairs.push([own.percentile, percentileAmong(others.sort((a, b) => a - b), own.value), own.id]) }
    sizes[n] = { draws: pairs.length, median_shift: r3(quantile(pairs.map(([a, b]) => Math.abs(a - b)), 0.5)), p90_shift: r3(quantile(pairs.map(([a, b]) => Math.abs(a - b)), 0.9)), same_quartile: share(pairs, ([a, b]) => calculateCitationQuartile(a) === calculateCitationQuartile(b)), same_zone: share(pairs.filter(([, , id]) => zoned.has(id)), ([a, b]) => calculatePOSIZone(a) === calculatePOSIZone(b)) }
  }
  return { ...out, category_size: sizes }
})

await section('coverage_and_self_citations', async () => {
  const seen = new Map((await db.rows(`SELECT corpus_id, count(*) FILTER (obs) / count(*) AS coverage, avg(v) FILTER (obs) AS seen, avg(CASE WHEN c > 0 THEN v * (c - own) / c ELSE v END) AS others FROM '${run}/normalized.parquet' JOIN ids USING (j) GROUP BY 1`)).map(r => [r.corpus_id, r]))
  const at = new Map(), scaled = percentiles(members, undefined, r => seen.get(r.id).seen ?? 0), noSelf = percentiles(members, undefined, r => seen.get(r.id).others), partly = members.filter(r => seen.get(r.id).coverage < 0.9)
  for (const r of partly) at.set(r.id, r.percentile)
  return { unseen_cited_like_the_seen: compare(base, scaled), those_under_90_percent: compare(at, scaled), without_self_citations: compare(base, noSelf, { matrices: true }) }
})

await section('subject', async () => {
  const sorted = new Map([...Map.groupBy(members, r => r.category)].map(([c, l]) => [c, l.map(r => r.value).sort((a, b) => a - b)]))
  const kind = r => { const s = subject.get(r.id); return s.status === 'classified' ? s.confidence : 'no single category' }
  const best = r => { const q = new Map(); for (const c of r.position.categories) if (c.quartile) q.set(c.quartile, (q.get(c.quartile) ?? 0) + c.share); return Math.max(0, ...q.values()) }
  const second = members.flatMap(r => { const c = subject.get(r.id).categories[1]?.category; return sorted.has(c) ? [{ a: r.percentile, b: percentileAmong(sorted.get(c), r.value), id: r.id }] : [] })
  return {
    positions: table(positions, kind, ['medium', 'low', 'no single category'], l => ({ with_a_quartile: share(l, r => r.quartile), at_80_percent: share(l, r => best(r) >= 0.8), at_all: share(l, r => best(r) >= 1 - 1e-9) })),
    quartiles_of_positions: Object.fromEntries(['Q1', 'Q2', 'Q3', 'Q4', null].map(q => [q ?? 'none', positions.filter(r => r.quartile === q).length])),
    spread_between_categories: (d => ({ median: r3(quantile(d, 0.5)), p90: r3(quantile(d, 0.9)) }))(positions.map(r => { const p = r.position.categories.filter(c => c.percentile != null && c.share >= 0.1).map(c => c.percentile); return p.length ? Math.max(...p) - Math.min(...p) : 0 })),
    members_in_their_second_category: compare(new Map(second.map(r => [r.id, r.a])), new Map(second.map(r => [r.id, r.b]))),
  }
})

// Items with a DOI count as observable whoever registered it. Are they?
await section('registration_agency', async () => {
  const f = r => facts.get(r.id), of = k => members.filter(r => f(r).doi_kind === k), d = []
  for (const l of Map.groupBy(members.filter(r => f(r).country !== 'unknown'), r => [f(r).country, f(r).language, r.category, f(r).items_band].join()).values()) {
    const c = l.filter(r => f(r).doi_kind === 'Crossref')
    if (c.length) for (const r of l) if (f(r).doi_kind === 'other agency') d.push(r.percentile - c.reduce((s, x) => s + x.percentile, 0) / c.length)
  }
  const every = p => [0, 1, 2, 3, 4].map(k => `${p}${summary.metric_year - k}`).join(' + ')
  const items = await db.rows(`SELECT CASE WHEN doi_class = 'crossref' THEN 'Crossref' ELSE 'other agency' END AS agency, count(*) AS items, round(avg((${every('a')} > 0)::INT), 3) AS cited, round(sum(${every('o')}) / sum(${every('a')}), 3) AS known_from_openalex_alone
    FROM '${run}/items.parquet' WHERE doi AND y BETWEEN ${summary.metric_year - 4} AND ${summary.metric_year - 1} GROUP BY 1 ORDER BY 1`)
  return { without_citations: Object.fromEntries(['Crossref', 'other agency'].map(k => [k, { journals: of(k).length, share: share(of(k), r => r.value === 0) }])), items,
    against_crossref_journals_of_same_country_language_category_and_size: { journals: d.length, median_difference: r3(quantile(d, 0.5)), mean_difference: r3(d.reduce((a, b) => a + b, 0) / d.length) } }
})

// Where the quartiles fall. A difference between groups is not yet a bias; phase 7 examines that.
await section('groups', async () => {
  const f = r => facts.get(r.id), dist = l => ({ Q1: share(l, r => r.quartile === 'Q1'), Q4: share(l, r => r.quartile === 'Q4') }), by = key => Object.fromEntries([...Map.groupBy(members, key)].filter(([, l]) => l.length >= 500).sort((a, b) => b[1].length - a[1].length).map(([k, l]) => [k, { journals: l.length, ...dist(l) }]))
  const { parties } = JSON.parse(readFileSync(join(data, 'governance/related-parties.json'), 'utf-8')), core = new Map(JSON.parse(readFileSync(join(data, 'corpus/core-collection.json'), 'utf-8')).map(j => [j.posi_id, j])), place = new Map(rows.map(r => [r.id, r.status])), related = {}
  for (const r of facts.values()) if (r.core) { const k = relatedPartyOf(core.get(r.corpus_id), parties)?.relation ?? 'others', s = place.get(r.corpus_id) ?? 'not_ranked'; (related[k] ??= {})[s] = (related[k][s] ?? 0) + 1 }
  return { region: by(r => f(r).region), items: by(band), doi: by(r => f(r).doi_kind), language: by(r => f(r).language), core_collection: related, without_core_collection: compare(base, percentiles(members.filter(r => !f(r).core))) }
})

writeFileSync(arg('out'), JSON.stringify(report, null, 1) + '\n')
