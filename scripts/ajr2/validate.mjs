#!/usr/bin/env node
/**
 * The checks behind AJR 2.0 (posi-data audits/next-generation-phase-3b-2026-12). Prints and writes totals only.
 *
 *   node scripts/ajr2/validate.mjs --run <out dir of compute.mjs> --graph <dir> --indicators <indicators.jsonl.gz> --normalized <normalized.parquet of scripts/indicators/compute.mjs> --posi-data <dir> --out <validation.json>
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { openDuck } from '../graph/duck.mjs'
import { hasValue, ITEM_TYPES } from '../../src/indicators/definitions.mjs'
import { getAJRRating, AJR_RATING_SCALE } from '../../src/evaluation.mjs'
import { scoreOutputStability } from '../../src/ajr-mature.mjs'
import { CITATION_SHARE, FINDING_ERROR, ITEMS, PARTS, STAGE } from '../../src/ajr2/definitions.mjs'
import { evenness, percentileIn, shareOf } from '../../src/ajr2/score.mjs'

const { values: a } = parseArgs({ options: { run: { type: 'string' }, graph: { type: 'string' }, indicators: { type: 'string' }, normalized: { type: 'string' }, 'posi-data': { type: 'string' }, out: { type: 'string' }, memory: { type: 'string', default: '6GB' } } })
if (!a.run || !a.graph || !a.indicators || !a.normalized || !a['posi-data'] || !a.out) { console.error('Usage: --run <dir> --graph <dir> --indicators <file> --normalized <file> --posi-data <dir> --out <file>'); process.exit(1) }
const lines = f => gunzipSync(readFileSync(f)).toString('utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const round = (v, d = 3) => (v == null || Number.isNaN(v) ? null : Number(v.toFixed(d))), mean = x => x.reduce((s, v) => s + v, 0) / x.length
const q = (x, p) => { const s = [...x].sort((m, n) => m - n), i = (s.length - 1) * p; return s.length ? s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i % 1) : null }
const ranks = x => { const o = x.map((v, i) => [v, i]).sort((m, n) => m[0] - n[0]), r = []; for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; for (let k = i; k < j; k++) r[o[k][1]] = (i + j - 1) / 2; i = j } return r }
const sd = x => Math.sqrt(mean(x.map(v => v * v)) - mean(x) ** 2)
const pearson = (x, y) => (sd(x) && sd(y) ? (mean(x.map((v, i) => v * y[i])) - mean(x) * mean(y)) / sd(x) / sd(y) : null), spearman = (x, y) => pearson(ranks(x), ranks(y))
/** Variance inflation: the diagonal of the inverse correlation matrix. */
const vif = cols => { const n = cols.length, m = cols.map((x, i) => [...cols.map(y => pearson(x, y)), ...cols.map((_, k) => (k === i ? 1 : 0))]); for (let i = 0; i < n; i++) { const p = m[i][i]; m[i] = m[i].map(v => v / p); for (let k = 0; k < n; k++) if (k !== i) { const f = m[k][i]; m[k] = m[k].map((v, c) => v - f * m[i][c]) } } return m.map((r, i) => round(r[n + i], 2)) }
const group = (list, f) => { const m = new Map(); for (const x of list) { const k = f(x); if (k != null) m.set(k, [...(m.get(k) ?? []), x]) } return m }
const out = {}

const journals = lines(join(a.run, 'journals.jsonl.gz')), ratings = lines(join(a.run, 'ratings.jsonl.gz')), indicators = new Map(lines(a.indicators).map(r => [r.corpus_id, r]))

// 1. One citation indicator instead of three, over every mature journal.
{
  const cell = new Map(), keys = ['pci', 'pci_5yr', 'pnci']
  for (const j of journals) { const r = indicators.get(j.corpus_id); if (!j.category || !r) continue; for (const k of keys) if (hasValue(r[k].status)) { const c = `${j.category}|${k}`; if (!cell.has(c)) cell.set(c, []); cell.get(c).push(r[k].value) } }
  for (const v of cell.values()) v.sort((x, y) => x - y)
  const rows = journals.filter(j => j.stage === 'mature').map(j => ({ j, r: indicators.get(j.corpus_id) })).filter(({ r }) => keys.every(k => hasValue(r[k].status))).map(({ j, r }) => keys.map(k => percentileIn(cell.get(`${j.category}|${k}`), r[k].value)))
  const col = i => rows.map(r => r[i]), three = rows.map(([x, y, z]) => (15 * x + 10 * y + 10 * z) / 100), one = rows.map(r => 35 * r[2] / 100), gap = three.map((v, i) => Math.abs(v - one[i]))
  out.citation_block = { journals: rows.length, spearman: { pci_pci5: round(spearman(col(0), col(1))), pci_pnci: round(spearman(col(0), col(2))), pci5_pnci: round(spearman(col(1), col(2))) }, vif: { pci: vif([0, 1, 2].map(col))[0], pci5: vif([0, 1, 2].map(col))[1], pnci: vif([0, 1, 2].map(col))[2] }, points_35: { spearman: round(spearman(three, one)), median_gap: round(q(gap, 0.5), 2), p95_gap: round(q(gap, 0.95), 2) } }
}

// 2. When is PNCI steady enough? Each journal's items split in two by a hash; the halves' percentiles compared.
const db = await openDuck({ memory: a.memory })
{
  const at = new Map(journals.map(j => [j.corpus_id, j])), id = new Map((await db.rows(`SELECT j, min(corpus_id) AS c FROM '${a.graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL GROUP BY j`)).map(r => [r.j, r.c]))
  const h = (await db.rows(`SELECT j, count(v)::INTEGER AS n, avg(v) FILTER (md5(w::VARCHAR) < '8') AS a, avg(v) FILTER (md5(w::VARCHAR) >= '8') AS b, avg(v) AS v FROM '${a.normalized}' GROUP BY j HAVING count(v) >= 5 ORDER BY j`)).filter(r => r.a != null && r.b != null).map(r => ({ ...r, m: at.get(id.get(r.j))?.months })).filter(r => r.m >= 12)
  const pa = ranks(h.map(r => r.a)), pb = ranks(h.map(r => r.b))
  h.forEach((r, i) => { r.pa = pa[i]; r.pb = pb[i] })
  const reliability = list => { const r = pearson(list.map(x => x.pa), list.map(x => x.pb)); return round(2 * r / (1 + r)) }
  const n = r => [[10, '5-9'], [20, '10-19'], [30, '20-29'], [50, '30-49'], [100, '50-99'], [200, '100-199'], [Infinity, '200+']].find(([x]) => r.n < x)[1], m = r => [[24, '12-23'], [36, '24-35'], [48, '36-47'], [60, '48-59'], [72, '60-71'], [120, '72-119'], [Infinity, '120+']].find(([x]) => r.m < x)[1]
  out.split_half = {
    by_items: Object.fromEntries([...group(h, n)].sort((x, y) => parseInt(x[0]) - parseInt(y[0])).map(([k, l]) => [k, { journals: l.length, reliability: reliability(l) }])),
    by_age_30_to_99_items: Object.fromEntries([...group(h.filter(r => r.n >= 30 && r.n < 100), m)].sort((x, y) => parseInt(x[0]) - parseInt(y[0])).map(([k, l]) => [k, { journals: l.length, reliability: reliability(l), median_pnci: round(q(l.map(r => r.v), 0.5)) }])),
  }
}

// 3. Stage rules replayed over 2019-2025 on item counts (the measurement of citations is known for one year only).
{
  await db.run(`CREATE TEMP TABLE yc AS SELECT j, y, count(*)::INTEGER AS n FROM '${a.graph}/journal-works-*.parquet' WHERE ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND NOT duplicate AND y BETWEEN 2015 AND 2025 AND j IN (SELECT j FROM '${a.graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL) GROUP BY j, y`)
  const counts = new Map(); for (const r of await db.rows('SELECT * FROM yc')) { if (!counts.has(r.j)) counts.set(r.j, new Array(11).fill(0)); counts.get(r.j)[r.y - 2015] = r.n }
  const start = new Map((await db.rows(`SELECT j, min(corpus_id) AS c FROM '${a.graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL GROUP BY j`)).map(r => [r.c, r.j])), rows = journals.filter(j => j.start).map(j => ({ c: counts.get(start.get(j.corpus_id)), s: Number(j.start.slice(0, 4)) * 12 + Number(j.start.slice(5, 7)) - 1 })).filter(r => r.c)
  const replay = (enter, stay) => {
    let up = 0, down = 0, back = 0, mature = 0
    for (const r of rows) {
      const states = []
      for (let y = 2019; y <= 2025; y++) { const w = r.c.slice(y - 2019, y - 2014), need = states.at(-1) ? stay : enter; states.push((y + 1) * 12 - r.s >= STAGE.matureMonths && w.filter(n => n > 0).length >= need.activeYears && w.slice(0, 4).reduce((x, z) => x + z, 0) >= need.items) }
      mature += states.at(-1)
      states.forEach((s, i) => { if (i) { if (s && !states[i - 1]) up++; if (!s && states[i - 1]) down++; if (i > 1 && s === states[i - 2] && s !== states[i - 1]) back++ } })
    }
    return { mature_2025: mature, entered: up, left: down, back_and_forth_within_two_years: back }
  }
  out.stage_replay = { age_only: { mature_2025: rows.filter(r => 2026 * 12 - r.s >= 60).length }, one_limit_20_items_4_years: replay(STAGE.stay, STAGE.stay), one_limit_30_items_5_years: replay(STAGE.enter, STAGE.enter), chosen_two_limits: replay(STAGE.enter, STAGE.stay) }
}

// 4. Evenness: the 1.2 formula favours large journals.
{
  const m = journals.filter(j => j.stage === 'mature' && j.inventory_confirmed), size = j => { const x = mean(j.yearly); return [[10, '<10'], [25, '10-24'], [50, '25-49'], [100, '50-99'], [300, '100-299'], [Infinity, '300+']].find(([k]) => x < k)[1] }
  const trend = j => { const x = (j.yearly[0] + j.yearly[1]) / 2; return j.yearly[4] > 1.25 * x ? 'growing' : j.yearly[4] < 0.8 * x ? 'shrinking' : 'level' }
  const show = l => ({ journals: l.length, ajr_m_1_2: round(mean(l.map(j => scoreOutputStability(j.yearly).score / 4))), ajr_m_2_0: round(mean(l.map(j => evenness(j.yearly)))) })
  out.evenness = { by_items_a_year: Object.fromEntries(['<10', '10-24', '25-49', '50-99', '100-299', '300+'].map(k => [k, show(m.filter(j => size(j) === k))])), by_trend: Object.fromEntries(['growing', 'level', 'shrinking'].map(k => [k, show(m.filter(j => trend(j) === k))])) }
}

// 5. The totals of journals whose sites were read.
const rated = model => ratings.filter(r => r.model === model && r.result?.total != null)
const itemsOf = (r, key) => ITEMS.filter(i => i[key] > 0).map(i => ({ ...i, weight: i[key], value: r.result.items[i.id] }))
const rest = r => shareOf(itemsOf(r, 'm')).score, letters = (x, y) => Math.abs(AJR_RATING_SCALE.findIndex(([l]) => l === x) - AJR_RATING_SCALE.findIndex(([l]) => l === y))
const spread = list => ({ journals: list.length, median: round(q(list.map(r => r.result.total), 0.5), 1), p10: round(q(list.map(r => r.result.total), 0.1), 1), p90: round(q(list.map(r => r.result.total), 0.9), 1), half_range_median: round(q(list.map(r => (r.result.range[1] - r.result.range[0]) / 2), 0.5), 1), letters: Object.fromEntries(AJR_RATING_SCALE.map(([l]) => [l, list.filter(r => r.result.rating === l).length])), range_within_one_letter: list.filter(r => letters(...r.result.rating_range) === 0).length, range_over_three_or_more_letters: list.filter(r => letters(...r.result.rating_range) >= 2).length })
const E = rated('AJR-E'), M = rated('AJR-M')
out.totals = { ajr_e: spread(E), ajr_e_early_stage_only: spread(E.filter(r => r.stage === 'early_stage')), ajr_m: spread(M) }
{
  const col = p => M.map(r => r.result.parts[p].score), names = [...PARTS, 'citation'], full = M.filter(r => names.every(p => r.result.parts[p].score != null)), fcol = p => full.map(r => r.result.parts[p].score)
  const total = M.map(r => r.result.total), at = share => M.map((r, i) => share / 100 * col('citation')[i] + (1 - share / 100) * rest(r))
  const effect = share => { const c = col('citation'), t = at(share); const r = pearson(c, t); return r == null ? null : round(r ** 2, 2) }
  // The points at which citation decides as much of the total as its 35 points suggest; none when the sample has no spread.
  const first = Array.from({ length: 100 }, (_, i) => i + 1).find(s => effect(s) >= CITATION_SHARE / 100) ?? null
  const change = t => ({ spearman: round(spearman(total, t)), median_change: round(q(t.map((v, i) => Math.abs(v - total[i])), 0.5), 1), other_letter: round(t.filter((v, i) => getAJRRating(v) !== M[i].result.rating).length / t.length, 2) })
  const without = p => M.map(r => { const s = shareOf(itemsOf(r, 'm').filter(i => i.part !== p)).score; return CITATION_SHARE / 100 * r.result.parts.citation.score + (1 - CITATION_SHARE / 100) * s })
  const evenParts = M.map(r => CITATION_SHARE / 100 * r.result.parts.citation.score + (1 - CITATION_SHARE / 100) * mean(PARTS.map(p => r.result.parts[p].score).filter(v => v != null)))
  const evenItems = M.map(r => CITATION_SHARE / 100 * r.result.parts.citation.score + (1 - CITATION_SHARE / 100) * shareOf(itemsOf(r, 'm').map(i => ({ ...i, weight: 1 }))).score)
  out.ajr_m_parts = {
    journals_with_every_part: full.length, spearman: Object.fromEntries(names.flatMap((x, i) => names.slice(i + 1).map(y => [`${x}_${y}`, round(spearman(fcol(x), fcol(y)), 2)]))), vif: Object.fromEntries(vif(names.map(fcol)).map((v, i) => [names[i], v])),
    variance_share_of_total: Object.fromEntries(names.map(p => { const k = M.filter(r => r.result.parts[p].score != null); return [p, round(pearson(k.map(r => r.result.parts[p].score), k.map(r => r.result.total)) ** 2, 2)] })),
    citation_share: Object.fromEntries([0, 10, 15, 20, 25, 35, 50].map(s => [s, { ...change(at(s)), variance_share: s ? effect(s) : null }])), citation_share_with_35_percent_of_the_variance: first,
    without_a_part: Object.fromEntries(PARTS.map(p => [p, change(without(p))])), equal_parts: change(evenParts), equal_items: change(evenItems),
  }
}
{
  const t = E.map(r => r.result.total), change = f => { const x = E.map(f); const ok = x.map((v, i) => [v, i]).filter(([v]) => v != null); return { spearman: round(spearman(ok.map(([v]) => v), ok.map(([, i]) => t[i]))), median_change: round(q(ok.map(([v, i]) => Math.abs(v - t[i])), 0.5), 1), other_letter: round(ok.filter(([v, i]) => getAJRRating(v) !== E[i].result.rating).length / ok.length, 2) } }
  const partCol = p => E.filter(r => r.result.parts[p].score != null)
  out.ajr_e_parts = {
    variance_share_of_total: Object.fromEntries(PARTS.map(p => { const k = partCol(p); return [p, round(pearson(k.map(r => r.result.parts[p].score), k.map(r => r.result.total)) ** 2, 2)] })),
    without_a_part: Object.fromEntries(PARTS.map(p => [p, change(r => shareOf(itemsOf(r, 'e').filter(i => i.part !== p)).score)])), equal_parts: change(r => mean(PARTS.map(p => r.result.parts[p].score).filter(v => v != null))), equal_items: change(r => shareOf(itemsOf(r, 'e').map(i => ({ ...i, weight: 1 }))).score),
  }
  // The same site checked again: every settled finding is wrong with the known probability, by a fixed hash; ten rounds.
  const bands = v => (v >= 80 ? 'high' : v >= 60 ? 'middle' : 'low')
  const again = (r, key, k) => shareOf(itemsOf(r, key).map(i => (i.id.startsWith('PQF2-') && (i.value === 1 || i.value === 0) && createHash('md5').update(`${k}${r.posi_id}${i.id}`).digest().readUInt32BE(0) / 2 ** 32 < FINDING_ERROR ? { ...i, value: 1 - i.value } : i))).score
  const repeat = (list, f) => { let letter = 0, near = 0, band = 0, n = 0; const gaps = []; for (const r of list) for (let k = 0; k < 10; k += 2) { const x = f(r, k), y = f(r, k + 1), lx = getAJRRating(x), ly = getAJRRating(y); n++; gaps.push(Math.abs(x - y)); letter += lx === ly; near += letters(lx, ly) <= 1; band += bands(x) === bands(y) } return { pairs: n, median_gap: round(q(gaps, 0.5), 1), p90_gap: round(q(gaps, 0.9), 1), same_letter: round(letter / n, 2), same_or_next_letter: round(near / n, 2), same_of_three_bands: round(band / n, 2) } }
  out.checked_twice = { ajr_e: repeat(E, (r, k) => again(r, 'e', k)), ajr_m: repeat(M, (r, k) => CITATION_SHARE / 100 * r.result.parts.citation.score + (1 - CITATION_SHARE / 100) * again(r, 'm', k)) }
  // Missing data: every journal's settled site findings are dropped one in five, by a fixed hash, and the score made again.
  const drop = (r, key) => shareOf(itemsOf(r, key).map(i => (createHash('md5').update(r.posi_id + i.id).digest()[0] < 51 ? { ...i, value: null } : i))).score
  const gap = (list, f, g) => { const x = list.map(r => Math.abs(f(r) - g(r))).filter(v => !Number.isNaN(v)); return { median: round(q(x, 0.5), 1), p90: round(q(x, 0.9), 1) } }
  out.one_item_in_five_missing = { ajr_e: gap(E, r => drop(r, 'e'), r => r.result.total), ajr_m_without_citation_part: gap(M, r => drop(r, 'm'), rest) }
}

// 6. The two models on the same journals: their totals are not on one scale.
{
  const both = ratings.filter(r => r.model === 'AJR-M' && r.both.early.total != null && r.both.mature.total != null), d = both.map(r => r.both.mature.total - r.both.early.total)
  out.both_models = { journals: both.length, spearman: round(spearman(both.map(r => r.both.early.total), both.map(r => r.both.mature.total))), median_e: round(q(both.map(r => r.both.early.total), 0.5), 1), median_m: round(q(both.map(r => r.both.mature.total), 0.5), 1), change_p10: round(q(d, 0.1), 1), change_median: round(q(d, 0.5), 1), change_p90: round(q(d, 0.9), 1) }
}

// 7. Who gets which stage and score.
{
  const language = r => (r.languages?.[0] ?? null), show = l => ({ journals: l.length, median: round(q(l.map(r => r.result.total), 0.5), 1) }), byLang = list => Object.fromEntries([...group(list, language)].filter(([, l]) => l.length >= 8).sort((x, y) => y[1].length - x[1].length).map(([k, l]) => [k, show(l)]))
  const size = r => (r.items_published < 100 ? 'under 100 items' : r.items_published < 500 ? '100-499' : '500 and more')
  out.by_group = { ajr_e_language: byLang(E), ajr_m_language: byLang(M), ajr_e_size: Object.fromEntries([...group(E, size)].map(([k, l]) => [k, show(l)])), ajr_m_size: Object.fromEntries([...group(M, size)].map(([k, l]) => [k, show(l)])), ajr_m_domain: Object.fromEntries([...group(M, r => r.category?.slice(0, 2))].sort().map(([k, l]) => [k, show(l)])) }
  const langs = new Map(); for (const r of await db.rows(`SELECT c, max_by(lang, (n, lang)) AS l FROM (SELECT j, lang, count(*) AS n FROM '${a.graph}/journal-works-*.parquet' WHERE y >= 2015 AND lang IS NOT NULL GROUP BY j, lang) JOIN (SELECT j, min(corpus_id) AS c FROM '${a.graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL GROUP BY j) USING (j) GROUP BY c`)) langs.set(r.c, r.l)
  out.stage_by_language = Object.fromEntries([...group(journals.filter(j => j.months >= 60), j => langs.get(j.corpus_id))].filter(([, l]) => l.length >= 200).sort((x, y) => y[1].length - x[1].length).map(([k, l]) => [k, { journals_60_months: l.length, ...Object.fromEntries(['mature', 'transition', 'unobserved'].map(s => [s, round(l.filter(j => j.stage === s).length / l.length, 2)])) }]))
}

// 8. The Core Collection beside the published AJR-E, totals by publisher group (posi-data governance/related-parties.json).
{
  const core = JSON.parse(readFileSync(join(a['posi-data'], 'corpus/core-collection.json'), 'utf-8')), parties = JSON.parse(readFileSync(join(a['posi-data'], 'governance/related-parties.json'), 'utf-8'))
  const role = new Map((parties.parties ?? []).flatMap(p => p.publisher_names.map(n => [n, p.relation]))), now = new Map(ratings.map(r => [r.posi_id, r]))
  const rows = core.filter(j => now.has(j.posi_id)).map(j => ({ old: j.early_stage_rating?.total ?? null, r: now.get(j.posi_id), who: role.get(j.publisher) ?? 'others' })), pairs = rows.filter(x => x.old != null && x.r.model === 'AJR-E' && x.r.result.total != null)
  out.core = {
    journals: rows.length, stage: Object.fromEntries([...group(rows, x => x.r.stage)].map(([k, l]) => [k, l.length])), status: Object.fromEntries([...group(rows, x => x.r.result?.status ?? 'none')].map(([k, l]) => [k, l.length])), both_scored: pairs.length,
    spearman: pairs.length > 2 ? round(spearman(pairs.map(x => x.old), pairs.map(x => x.r.result.total)), 2) : null, median_1_2: round(q(pairs.map(x => x.old), 0.5), 1), median_2_0: round(q(pairs.map(x => x.r.result.total), 0.5), 1),
    by_publisher: Object.fromEntries([...group(rows, x => x.who)].map(([k, l]) => { const s = l.filter(x => x.r.result?.total != null), o = l.filter(x => x.old != null); return [k, { journals: l.length, scored_1_2: o.length, mean_1_2: o.length ? round(mean(o.map(x => x.old)), 1) : null, scored_2_0: s.length, mean_2_0: s.length ? round(mean(s.map(x => x.r.result.total)), 1) : null }] })),
  }
}
writeFileSync(a.out, JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify(out, null, 1))
