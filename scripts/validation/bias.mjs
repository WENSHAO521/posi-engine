#!/usr/bin/env node
/**
 * The bias and sensitivity analysis of every shadow method together (posi-data audits/next-generation-phase-7-2027-01).
 * Totals only; names no journal. Publishes nothing and changes no value.
 *
 *   node scripts/validation/bias.mjs --ranking <ranking.jsonl.gz> --journals <benchmark journals.jsonl.gz> --run <out of indicators/compute.mjs> --graph <dir> --subjects <dir>
 *     --corpus <global-corpus.json.gz> --recall <recall-by-group.json> --ajr-journals <jsonl.gz> --ajr-ratings <jsonl.gz> --pqf <sample-results.jsonl.gz,core-results.jsonl.gz> --signals <jsonl.gz>
 *     --data <posi-data checkout> --out <dir> [--only <section,section>]
 *
 * Writes <out>/<section>.json. --only runs some sections, so that parts can run side by side.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { publisherBand, regionOf } from '../../src/benchmark/describe.mjs'
import { calculateCitationQuartile, rankWithTies } from '../../src/evaluation.mjs'
import { relatedPartyOf } from '../../src/governance.mjs'
import { hasValue } from '../../src/indicators/definitions.mjs'
import { groupsSql, normalizedImpactSql, normalizedItemsSql } from '../../src/indicators/indicators-sql.mjs'
import { compare, quantile } from '../../src/ranking2/compare.mjs'
import { adjusted, between, clusterIndex, clusterRanges, foldSmall, standardized } from '../../src/validation/groups.mjs'

const need = ['ranking', 'journals', 'run', 'graph', 'subjects', 'corpus', 'recall', 'ajr-journals', 'ajr-ratings', 'pqf', 'signals', 'data', 'out']
if (need.some(n => !arg(n))) { console.error(`Usage: ${need.map(n => `--${n}`).join(' ')}`); process.exit(1) }
const out = arg('out'), data = arg('data'), run = arg('run'), only = arg('only')?.split(',')
mkdirSync(out, { recursive: true })
const unzip = p => gunzipSync(readFileSync(p)).toString('utf-8'), lines = p => unzip(p).split('\n').filter(Boolean).map(l => JSON.parse(l))
const r1 = v => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10), r3 = v => (v == null || Number.isNaN(v) ? null : Math.round(v * 1000) / 1000)
const mean = l => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null), share = (l, test) => (l.length ? r3(l.filter(test).length / l.length) : null)
const section = async (name, f) => { if (only && !only.includes(name)) return; const t = Date.now(); writeFileSync(join(out, `${name}.json`), JSON.stringify(await f(), null, 1) + '\n'); console.error(`${name}: ${((Date.now() - t) / 1000).toFixed(0)} s`) }

// One record per registry journal with everything the sections need.
const publisherKey = p => (p ?? '').normalize('NFKC').toLowerCase().replace(/[\s.,]+/g, ' ').trim() || null
const corpus = new Map(JSON.parse(unzip(arg('corpus'))).map(r => [r.posi_id, r])), place = new Map(lines(arg('ranking')).map(r => [r.id, r])), indicators = new Map(lines(join(run, 'indicators.jsonl.gz')).map(r => [r.corpus_id, r]))
const subjects = new Map(lines(join(arg('subjects'), readdirSync(arg('subjects')).find(f => /^journal-subjects-.*\.gz$/.test(f)))).map(s => [s.posi_id, s]))
const successor = new Map(readJsonl(join(data, 'audits/next-generation-phase-1-2026-12/corpus-successors.jsonl')).map(s => [s.old_id, s.successor])), now = id => (corpus.has(id) ? id : successor.get(id))
const first = (list, test) => { const m = new Map(); for (const r of list) { const id = now(r.journal_id); if (id && test(r) && !m.has(id)) m.set(id, r) } return m }
const edition = first(JSON.parse(unzip(join(data, 'rankings/citation/citation-ranking-2026.json.gz'))).records, r => r.citation_percentile != null)
const pcsq = first(JSON.parse(unzip(join(data, 'rankings/pcs-q/pcs-q-2026.json.gz'))).records, r => r.percentile != null)
const all = lines(arg('journals')).map(f => ({ ...f, id: f.corpus_id, publisher: publisherKey(corpus.get(f.corpus_id).publisher), rank: place.get(f.corpus_id) ?? null, was: edition.get(f.corpus_id) ?? null, subject: subjects.get(f.corpus_id) }))
const active = all.filter(r => r.active), members = all.filter(r => r.rank?.percentile != null), byId = new Map(all.map(r => [r.id, r]))

const domain = r => r.category?.slice(0, 2) ?? 'none', anglo = r => (r.language === 'en' ? 'English' : r.language === 'unknown' ? 'unknown' : 'another language')
const country = foldSmall(members, r => r.country, 200), language = foldSmall(members, r => r.language, 150)
const DIMENSIONS = { region: r => r.region, country, language, publisher_journals: r => r.publisher_band, items: r => r.items_band, age: r => r.age_band, access: r => r.access, doi: r => r.doi_kind }
/** Mid-rank percentiles within a category over exactly the journals given. */
const percentiles = (list, category, value) => { const m = new Map(); for (const l of Map.groupBy(list, category).values()) if (l.length >= 20) for (const [id, r] of rankWithTies(l.map(j => ({ id: j.id, value: value(j) })))) m.set(id, r.percentile); return m }
const byMean = (list, key, f) => Object.fromEntries([...Map.groupBy(list, key)].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1)).map(([k, l]) => [k, f(l)]))
/** Weighted means of groups, for clusterRanges. */
const groupMeans = (list, key, value) => { const k = list.map(key), v = list.map(value); return w => { const s = {}, n = {}; for (let i = 0; i < k.length; i++) if (w[i]) { s[k[i]] = (s[k[i]] ?? 0) + w[i] * v[i]; n[k[i]] = (n[k[i]] ?? 0) + w[i] } return Object.fromEntries(Object.keys(s).map(g => [g, s[g] / n[g]])) } }

// 1. Old against new. The same journals ranked among themselves by each version, so that the average is 50 on both sides.
await section('old-and-new', async () => {
  const pair = (list, oldCategory, oldValue, newCategory, newValue) => {
    const a = percentiles(list, oldCategory, oldValue), b = percentiles(list, newCategory, newValue), both = list.filter(r => a.has(r.id) && b.has(r.id)), clusters = clusterIndex(both, r => r.publisher)
    const groups = Object.fromEntries(Object.entries(DIMENSIONS).map(([d, key]) => {
      const range = clusterRanges(clusters, groupMeans(both, key, r => b.get(r.id) - a.get(r.id)), { draws: 200 })
      return [d, { between_groups: { old: r3(between(both, r => a.get(r.id), key)), new: r3(between(both, r => b.get(r.id), key)) }, groups: byMean(both, key, l => ({ journals: l.length, old: r1(mean(l.map(r => a.get(r.id)))), new: r1(mean(l.map(r => b.get(r.id)))), change: r1(mean(l.map(r => b.get(r.id) - a.get(r.id)))), change_range_95: range[key(l[0])].map(r1) })) }]
    }))
    return { ...compare(new Map(both.map(r => [r.id, a.get(r.id)])), new Map(both.map(r => [r.id, b.get(r.id)]))), dimensions: groups }
  }
  const pnci = members.filter(r => r.was), pcs = all.filter(r => r.benchmark && pcsq.has(r.id) && hasValue(indicators.get(r.id).pcs.status))
  return {
    citation_ranking: pair(pnci, r => r.was.ranking_category_id, r => r.was.pnci, r => r.category, r => r.rank.value),
    pcs: pair(pcs, r => pcsq.get(r.id).category_code, r => pcsq.get(r.id).pcs, r => r.category, r => indicators.get(r.id).pcs.value),
  }
})

// 2. Who gets a value and a place. Every active journal, old edition and new.
await section('coverage', async () => {
  const country = foldSmall(active, r => r.country, 500), language = foldSmall(active, r => r.language, 400), keys = { region: r => r.region, country, language, publisher_journals: r => r.publisher_band, items: r => r.items_band, access: r => r.access, doi: r => r.doi_kind, domain: r => r.leading_category?.slice(0, 2) ?? 'none' }
  const show = l => ({ active: l.length, ranked_in_2026: share(l, r => r.was), ranked_now: share(l, r => r.rank?.percentile != null), ranked_or_with_a_quartile_now: share(l, r => r.rank?.quartile), lost_for_observability: share(l, r => r.left_at === 'citations_not_observable'), lost_for_few_items: share(l, r => r.left_at === 'too_few_items'), lost_for_subject: share(l, r => ['subject_uncertain', 'no_single_category', 'subject_unknown'].includes(r.left_at)) })
  const observed = active.filter(r => r.evaluation_eligible)
  return { all: show(active), dimensions: Object.fromEntries(Object.entries(keys).map(([k, f]) => [k, byMean(active, f, show)])),
    certain_subject_among_journals_with_a_value: Object.fromEntries(['region', 'language', 'publisher_journals', 'items', 'domain'].map(k => [k, byMean(observed, keys[k], l => ({ journals: l.length, certain: share(l, r => r.benchmark) }))])) }
})

// 3. The gaps in the shadow ranking: as they are, and with other differences held still.
const P = r => r.rank.percentile
await section('gaps', async () => {
  const clusters = clusterIndex(members, r => r.publisher), { region, language, items, age, access, doi, publisher_journals } = DIMENSIONS
  const own = { items, age, access, doi, field: r => r.category }, models = { region_language: { region, language }, and_size_age_access_doi: { region, language, ...own }, and_publisher: { region, language, ...own, publisher_journals }, countries: { country, language, ...own, publisher_journals } }
  const result = {}
  for (const [name, g] of Object.entries(models)) {
    const fit = adjusted(members, P, g), flat = f => Object.fromEntries(Object.entries(f.effects).flatMap(([d, e]) => (d === 'field' ? [] : Object.entries(e).map(([k, v]) => [`${d}|${k}`, v]))))
    const range = clusterRanges(clusters, w => { try { return flat(adjusted(members, P, g, { weights: w })) } catch { return {} } }, { draws: 200 }), e = {}
    for (const [k, v] of Object.entries(flat(fit))) { const [d, l] = k.split('|'); (e[d] ??= {})[l] = { points: r1(v), range_95: range[k].map(r1) } }
    result[name] = { explained: r3(fit.explained), effects: e }
  }
  const full = { ...models.and_publisher }, whole = adjusted(members, P, full).explained
  const raw = Object.fromEntries(Object.entries(DIMENSIONS).map(([d, key]) => { const range = clusterRanges(clusters, groupMeans(members, key, P), { draws: 200 }); return [d, { between_groups: r3(between(members, P, key)), groups: byMean(members, key, l => ({ journals: l.length, mean: r1(mean(l.map(P))), range_95: range[key(l[0])].map(r1), Q1: share(l, r => r.rank.quartile === 'Q1'), Q4: share(l, r => r.rank.quartile === 'Q4'), zone_1: share(l.filter(r => r.rank.zone), r => r.rank.zone === 1), without_citations: share(l, r => r.rank.value === 0), quartile_held_in_90_percent: share(l, r => r.rank.quartile_held >= 0.9) })) }] }))
  // The same publisher, different journals: whatever the publisher does for its articles is the same on both sides.
  const inside = (key, a, b) => { const d = []; for (const [p, l] of Map.groupBy(members.filter(r => r.publisher), r => r.publisher)) { const x = l.filter(r => key(r) === a), y = l.filter(r => (b ? key(r) === b : key(r) === 'another language')); if (x.length >= 3 && y.length >= 3) d.push({ p, n: Math.min(x.length, y.length), v: mean(y.map(P)) - mean(x.map(P)) }) } return { publishers: d.length, mean_difference: r1(mean(d.map(x => x.v))), median_difference: r1(quantile(d.map(x => x.v), 0.5)), publishers_with_lower: share(d, x => x.v < 0) } }
  return { raw, adjusted: result, explained_lost_without: Object.fromEntries(Object.keys(full).filter(k => k !== 'field').map(k => { const { [k]: _, ...rest } = full; return [k, r3(whole - adjusted(members, P, rest).explained)] })),
    another_language_against_english: { members: byMean(members, anglo, l => ({ journals: l.length, mean: r1(mean(l.map(P))) })), by_domain: byMean(members, domain, l => ({ english: l.filter(r => anglo(r) === 'English').length, another: l.filter(r => anglo(r) === 'another language').length, difference: r1(mean(l.filter(r => anglo(r) === 'another language').map(P)) - mean(l.filter(r => anglo(r) === 'English').map(P))) })), same_publisher: inside(anglo, 'English') } }
})

// 4. Fields. Percentiles are made inside a category, so a category cannot be favoured; a discipline inside it can.
await section('disciplines', async () => {
  // Names of disciplines exist only in the draft taxonomy that the shadow classification uses.
  const names = new Map(JSON.parse(readFileSync(join(data, 'taxonomy/psc/v1.1-draft.json'), 'utf-8')).categories.map(c => [c.code, c.name]))
  const known = members.filter(r => r.subject.discipline), groups = [...Map.groupBy(known, r => r.subject.discipline)].filter(([, l]) => l.length >= 50)
  const clusters = clusterIndex(known, r => r.publisher), range = clusterRanges(clusters, groupMeans(known, r => r.subject.discipline, P), { draws: 200 })
  const list = groups.map(([k, l]) => ({ discipline: k, name: names.get(k) ?? null, category: l[0].category, journals: l.length, mean: r1(mean(l.map(P))), range_95: range[k].map(r1), Q1: share(l, r => r.rank.quartile === 'Q1') })).sort((a, b) => b.mean - a.mean)
  // Ranked among its own discipline instead of its category.
  const narrow = percentiles(known, r => r.subject.discipline, r => r.rank.value), wide = new Map(known.filter(r => narrow.has(r.id)).map(r => [r.id, P(r)]))
  return { journals_with_a_discipline: known.length, disciplines_with_50_journals: list.length, between_disciplines: r3(between(known, P, r => r.subject.discipline)), outside_40_to_60: list.filter(d => d.range_95[0] > 60 || d.range_95[1] < 40).length, ranked_in_discipline_instead: compare(wide, narrow), disciplines: list,
    categories: byMean(members, r => r.category, l => ({ name: names.get(l[0].category) ?? null, journals: l.length, without_citations: share(l, r => r.rank.value === 0), quartile_held_in_90_percent: share(l, r => r.rank.quartile_held >= 0.9), english: share(l, r => r.language === 'en'), difference_another_language: l.filter(r => anglo(r) === 'another language').length >= 20 && l.filter(r => r.language === 'en').length >= 20 ? r1(mean(l.filter(r => anglo(r) === 'another language').map(P)) - mean(l.filter(r => r.language === 'en').map(P))) : null, median_self_share: r3(quantile(l.map(r => indicators.get(r.id).pnci.self_share ?? 0), 0.5)) })) }
})

const db = await openDuck({ tmp: join(out, `spill-${process.pid}`), memory: arg('memory', '6GB'), threads: arg('threads', null) })
await db.run(`CREATE TEMP TABLE ids AS SELECT DISTINCT j, corpus_id FROM '${arg('graph')}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)

// 5. Two articles of one journal, one in English and one not: the journal, its country and its publisher are the same.
await section('language-inside-journals', async () => {
  await db.run(`CREATE TEMP TABLE lang AS SELECT w, any_value(lang) AS lang FROM '${arg('graph')}/journal-works-*.parquet' WHERE lang IS NOT NULL AND y BETWEEN 2021 AND 2024 AND eligible AND NOT duplicate GROUP BY w`)
  const rows = await db.rows(`SELECT corpus_id, lang = 'en' AS english, lang, y, ty, count(*)::INTEGER AS n, sum(v) AS v, count(*) FILTER (c > 0)::INTEGER AS cited FROM '${run}/normalized.parquet' JOIN lang USING (w) JOIN ids USING (j) WHERE v IS NOT NULL GROUP BY ALL ORDER BY corpus_id, lang, y, ty`)
  const journals = []
  for (const [id, l] of Map.groupBy(rows, r => r.corpus_id)) {
    const r = byId.get(id); if (!r?.rank?.percentile && !r?.evaluation_eligible) continue
    const others = l.filter(x => !x.english), top = [...Map.groupBy(others, x => x.lang)].map(([k, m]) => [k, m.reduce((s, x) => s + x.n, 0)]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]
    // Only years and types in which the journal has both; each year and type weighs as much as its smaller side.
    let weight = 0, en = 0, other = 0, citedEn = 0, citedOther = 0, nEn = 0, nOther = 0
    for (const cell of Map.groupBy(l.filter(x => x.english || x.lang === top?.[0]), x => `${x.y}|${x.ty}`).values()) { const a = cell.find(x => x.english), b = cell.find(x => !x.english); if (!a || !b) continue; const w = Math.min(a.n, b.n); weight += w; en += w * a.v / a.n; other += w * b.v / b.n; citedEn += w * a.cited / a.n; citedOther += w * b.cited / b.n; nEn += a.n; nOther += b.n }
    if (nEn >= 10 && nOther >= 10 && weight >= 10) journals.push({ id, publisher: r.publisher, language: top[0], main: r.language, domain: r.leading_category?.slice(0, 2) ?? 'none', region: r.region, en: en / weight, other: other / weight, citedEn: citedEn / weight, citedOther: citedOther / weight })
  }
  const show = l => { const c = clusterIndex(l, r => r.publisher), s = k => l.reduce((t, r) => t + r[k], 0), range = clusterRanges(c, w => { let a = 0, b = 0; l.forEach((r, i) => { a += w[i] * r.en; b += w[i] * r.other }); return { ratio: b / a } }); return { journals: l.length, normalized_english: r3(s('en') / l.length), normalized_other: r3(s('other') / l.length), ratio: r3(s('other') / s('en')), ratio_range_95: range.ratio.map(r3), cited_english: r3(s('citedEn') / l.length), cited_other: r3(s('citedOther') / l.length), journals_where_english_is_higher: share(l, r => r.en > r.other) } }
  const big = key => Object.fromEntries([...Map.groupBy(journals, key)].filter(([, l]) => l.length >= 50).sort((a, b) => b[1].length - a[1].length).map(([k, l]) => [k, show(l)]))
  return { rule: 'journals with a value and 10 or more items in English and in one other language in the same years and types', all: show(journals), by_language: big(r => r.language), by_domain: big(r => r.domain), by_region: big(r => r.region) }
})

// 6. How much the gaps depend on choices in the method. The same journals throughout.
await section('sensitivity', async () => {
  const value = k => r => indicators.get(r.id)[k].value, base = new Map(members.map(r => [r.id, P(r)])), variants = {}
  const add = (name, map) => { variants[name] = map }
  add('as_specified', base)
  await db.run(`CREATE TEMP TABLE n AS SELECT * FROM '${run}/normalized.parquet'`)
  // Citing works counted in another way need expected citations counted the same way.
  const recount = async (name, sql) => {
    await db.run(`CREATE OR REPLACE TEMP TABLE si AS SELECT i.* REPLACE (${sql}), s.categories AS cats, s.weights FROM (SELECT * EXCLUDE (v) FROM n) i LEFT JOIN '${arg('subjects')}/work-subjects-*.parquet' s USING (w)`)
    await db.run(`CREATE OR REPLACE TEMP TABLE g AS ${groupsSql('si', 'ids')}`)
    const v = new Map((await db.rows(`SELECT corpus_id, m.value FROM (${normalizedImpactSql(`(${normalizedItemsSql('si', 'g')})`)}) m JOIN ids USING (j)`)).map(r => [r.corpus_id, r.value]))
    add(name, percentiles(members.filter(r => v.get(r.id) != null), r => r.category, r => v.get(r.id)))
  }
  await recount('same_count_again', 'i.c AS c')
  await recount('every_citing_work', 'i.n AS c, 0 AS own')
  await recount('only_citations_opencitations_has', 'i.n - i.o AS c, 0 AS own')
  await recount('without_self_citations', 'i.c - i.own AS c, 0 AS own')
  const other = new Map((await db.rows(`SELECT corpus_id, avg(ln(1 + v)) AS log, avg(least(v, 5)) AS capped, avg((c > 0)::INT) AS cited FROM n JOIN ids USING (j) WHERE v IS NOT NULL GROUP BY 1`)).map(r => [r.corpus_id, r]))
  for (const [name, k] of [['mean_of_logarithms', 'log'], ['items_capped_at_5_times_expected', 'capped'], ['share_of_items_cited', 'cited']]) add(name, percentiles(members, r => r.category, r => other.get(r.id)[k]))
  for (const [name, k] of [['pci', 'pci'], ['five_year_pci', 'pci_5yr'], ['pcs', 'pcs']]) add(name, percentiles(members.filter(r => hasValue(indicators.get(r.id)[k].status)), r => r.category, value(k)))
  add('standard_members_only', percentiles(members.filter(r => r.benchmark === 'standard'), r => r.category, r => r.rank.value))
  const wide = all.filter(r => r.benchmark ? r.rank?.percentile != null : r.rank?.status === 'position_only' && r.subject.primary), w = percentiles(wide, r => r.category ?? r.subject.primary, r => r.rank.value)
  add('uncertain_subjects_as_members', new Map(members.filter(r => w.has(r.id)).map(r => [r.id, w.get(r.id)])))
  const few = new Set([...Map.groupBy(members.filter(r => r.publisher), r => r.publisher)].sort((a, b) => b[1].length - a[1].length).slice(0, 5).map(([p]) => p))
  add('without_the_five_largest_publishers', percentiles(members.filter(r => !few.has(r.publisher)), r => r.category, r => r.rank.value))
  add('only_journals_with_200_items', percentiles(members.filter(r => r.items >= 200), r => r.category, r => r.rank.value))
  // What a correction for the measured recall would do; not a proposal.
  const recall = JSON.parse(readFileSync(arg('recall'), 'utf-8')).by_language, cell = r => recall[r.language === 'en' ? `en, ${r.region}` : r.language]?.recall ?? null, reference = recall['en, Northern, Southern and Western Europe'].recall
  add('if_citations_were_found_equally_well', percentiles(members, r => r.category, r => r.rank.value * (cell(r) ? reference / cell(r) : 1)))
  const dims = { region: DIMENSIONS.region, language, publisher_journals: DIMENSIONS.publisher_journals, items: DIMENSIONS.items }, tables = {}
  for (const [d, key] of Object.entries(dims)) { const gs = [...Map.groupBy(members, key)].sort((a, b) => b[1].length - a[1].length); tables[d] = Object.fromEntries(gs.map(([k, l]) => [k, Object.fromEntries(Object.entries(variants).map(([n, m]) => { const s = l.filter(r => m.has(r.id)); return [n, s.length >= 20 ? r1(mean(s.map(r => m.get(r.id)))) : null] }))])) }
  return { variants: Object.fromEntries(Object.entries(variants).map(([n, m]) => [n, compare(base, m)])), another_language_against_english: Object.fromEntries(Object.entries(variants).map(([n, m]) => { const at = k => mean(members.filter(r => anglo(r) === k && m.has(r.id)).map(r => m.get(r.id))); return [n, r1(at('another language') - at('English'))] })), groups: tables }
})

// 7. Citation signals: flags set against those expected from the field and size of the journals of a group.
await section('signals', async () => {
  const y = '2025', rows = lines(arg('signals')).filter(r => r.years[y] && !['NOT_ASSESSED', 'INSUFFICIENT_DATA'].includes(r.years[y].status)).map(r => ({ ...byId.get(r.corpus_id), s: r.years[y] })), flagged = r => r.s.signals.length > 0
  const size = r => [[50, 1], [100, 2], [500, 3], [2000, 4]].find(([n]) => r.s.citations < n)?.[1] ?? 5, language = foldSmall(rows, r => r.language, 100), country = foldSmall(rows, r => r.country, 300)
  const keys = { region: r => r.region, country, language, publisher_journals: r => r.publisher_band, domain: r => r.s.category?.slice(0, 2) ?? 'none' }
  return { states: Object.fromEntries([...Map.groupBy(rows, r => r.s.status)].map(([k, l]) => [k, l.length])), assessed: rows.length, flagged: rows.filter(flagged).length,
    dimensions: Object.fromEntries(Object.entries(keys).map(([d, key]) => [d, Object.fromEntries(Object.entries(standardized(rows, flagged, key, r => `${r.s.category}|${size(r)}`)).sort((a, b) => b[1].journals - a[1].journals).map(([k, r]) => [k, { journals: r.journals, rate: r3(r.rate), expected: r3(r.expected), ratio: r3(r.rate / r.expected) }]))])) }
})

// 8. Ratings that rest on reading websites: AJR 2.0 and PQF 2.0. Small samples.
await section('ratings', async () => {
  const core = new Map(JSON.parse(readFileSync(join(data, 'corpus/core-collection.json'), 'utf-8')).map(j => [j.posi_id, j])), { parties } = JSON.parse(readFileSync(join(data, 'governance/related-parties.json'), 'utf-8')), relation = id => (core.has(id) ? `core: ${relatedPartyOf(core.get(id), parties)?.relation ?? 'others'}` : 'sample')
  const size = new Map(); for (const r of all) if (r.publisher) size.set(r.publisher, (size.get(r.publisher) ?? 0) + 1)
  const identity = new Map(all.filter(r => r.posi_journal_id).map(r => [r.posi_journal_id, r])), info = (posi, c) => byId.get(c) ?? identity.get(posi) ?? byId.get(posi) ?? null
  const describe = r => ({ region: r.f?.region ?? 'unknown', language: r.languages?.[0] ?? 'unknown', publisher_journals: r.f ? r.f.publisher_band : 'unknown', relation: relation(r.posi_id) })
  const ajr = lines(arg('ajr-ratings')).map(r => ({ ...r, f: info(r.posi_id, r.corpus_id) })).map(r => ({ ...r, d: describe(r) }))
  const score = r => r.result?.total, tests = l => { const s = l.filter(r => score(r) != null).map(score); return { applied: l.length, site_read: share(l, r => r.site_read), scored: s.length, median: r1(quantile(s, 0.5)), mean: r1(mean(s)) } }
  const tables = (list, f, minimum) => Object.fromEntries(['region', 'language', 'publisher_journals', 'relation'].map(d => [d, Object.fromEntries([...Map.groupBy(list, r => r.d[d])].filter(([k, l]) => l.length >= minimum || k.startsWith('core')).sort((a, b) => b[1].length - a[1].length).map(([k, l]) => [k, f(l)]))]))
  const pqf = arg('pqf').split(',').flatMap(lines).map(r => ({ ...r, f: info(r.posi_id, null), languages: r.site.languages })).map(r => ({ ...r, d: describe(r) })), verified = r => r.counts.mandatory.verified + r.counts.recommended.verified
  const outcome = l => { const read = l.filter(r => r.site.readable); return { journals: l.length, site_read: share(l, r => r.site.readable), eligible_of_read: share(read, r => r.outcome.status === 'eligible'), insufficient_evidence_of_read: share(read, r => r.outcome.status === 'insufficient_evidence'), mean_criteria_verified: r1(mean(read.map(verified))) } }
  const criteria = [...new Set(pqf.flatMap(r => r.criteria.map(c => c.criterion_id)))].sort(), read = pqf.filter(r => r.site.readable), stated = (l, c) => { const s = l.map(r => r.criteria.find(x => x.criterion_id === c)?.status).filter(x => x && x !== 'not_applicable'); return s.length ? r3(s.filter(x => x === 'verified').length / s.length) : null }
  return {
    ajr: Object.fromEntries(['AJR-E', 'AJR-M'].map(m => [m, tables(ajr.filter(r => r.model === m), tests, 8)])),
    pqf: tables(pqf, outcome, 8),
    pqf_criteria_verified: Object.fromEntries(criteria.map(c => [c, Object.fromEntries(['sample', 'core: others', 'core: operator'].map(k => [k, stated(read.filter(r => r.d.relation === k), c)]))])),
    stages: byMean(lines(arg('ajr-journals')).map(r => ({ ...byId.get(r.corpus_id), stage: r.stage })).filter(r => r.active), r => r.region, l => ({ journals: l.length, mature: share(l, r => r.stage === 'mature'), early: share(l, r => r.stage === 'early_stage'), transition: share(l, r => r.stage === 'transition'), unobserved: share(l, r => r.stage === 'unobserved') })),
    core_collection_in_the_ranking: byMean(all.filter(r => r.core || core.has(r.id)), r => relation(r.id), l => ({ journals: l.length, active: l.filter(r => r.active).length, ranked_in_2026: l.filter(r => r.was).length, in_Q1_in_2026: l.filter(r => r.was?.citation_quartile === 'Q1').length, ranked_now: l.filter(r => r.rank?.percentile != null).length, with_any_citation_indicator: l.filter(r => { const i = indicators.get(r.id); return i && ['pci', 'pcs', 'pnci'].some(k => hasValue(i[k].status)) }).length })),
  }
})
