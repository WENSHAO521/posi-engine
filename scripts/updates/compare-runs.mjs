#!/usr/bin/env node
/**
 * What a change of data did to the shadow results, step by step. Totals only; names no journal.
 *
 *   node scripts/updates/compare-runs.mjs --subjects <journal-subjects.jsonl.gz> --out <comparison.json>
 *     --indicators <label>=<out dir of indicators/compute.mjs> ... --ajr <label>=<out dir of ajr2/compute.mjs> ... --signals <label>=<out dir of integrity/detect.mjs> ...
 *
 * Runs of one kind are compared in the order given, each with the one before, and the last with the first.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readLines } from './lib.mjs'
import { percentileIn } from '../../src/ajr2/score.mjs'
import { MIN_CATEGORY_SIZE } from '../../src/ranking.mjs'

const many = { type: 'string', multiple: true, default: [] }
const { values: a } = parseArgs({ options: { subjects: { type: 'string' }, out: { type: 'string' }, indicators: many, ajr: many, signals: many } })
if (!a.subjects || !a.out) { console.error('Usage: --subjects <file> --out <json> --indicators <label>=<dir> ... --ajr <label>=<dir> ... --signals <label>=<dir> ...'); process.exit(1) }
const round = (v, d = 3) => (v == null || Number.isNaN(v) ? null : Number(v.toFixed(d)))
const q = (x, p) => { const s = [...x].sort((m, n) => m - n), i = (s.length - 1) * p; return s.length ? s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i % 1) : null }
const tally = (list, f) => { const o = {}; for (const x of list) { const k = f(x); if (k != null) o[k] = (o[k] ?? 0) + 1 } return Object.fromEntries(Object.entries(o).sort((x, y) => y[1] - x[1])) }
const category = new Map(readLines(a.subjects).filter(s => s.status === 'classified' && s.primary).map(s => [s.posi_id, s.primary]))
/** [label of the step, before, after] for each pair to compare. */
const steps = (list, load) => {
  const runs = list.map(x => { const i = x.indexOf('='); return [x.slice(0, i), load(x.slice(i + 1))] }), out = runs.slice(1).map((r, i) => [`${runs[i][0]} -> ${r[0]}`, runs[i][1], r[1]])
  return runs.length > 2 ? [...out, [`${runs[0][0]} -> ${runs.at(-1)[0]}`, runs[0][1], runs.at(-1)[1]]] : out
}
const out = {}

function indicators(before, after) {
  const o = {}
  for (const k of ['pci', 'pci_5yr', 'pcs', 'pnci']) {
    const rows = [...after].map(([id, l]) => ({ id, a: before.get(id)?.[k], b: l[k] })).filter(r => r.a), both = rows.filter(r => r.a.value != null && r.b.value != null), sum = (s, f) => rows.reduce((n, r) => n + (r[s][f] ?? 0), 0)
    // A relative change says little about a value near 0, so journals under 20 items are left out here as well.
    const big = both.filter(r => r.a.items >= 20), rel = r => (r.a.value ? Math.abs(r.b.value / r.a.value - 1) : r.b.value ? Infinity : 0), diff = big.map(r => r.b.value - r.a.value)
    o[k] = {
      items: [sum('a', 'items'), sum('b', 'items')], citations: [sum('a', 'citations'), sum('b', 'citations')], journals_with_fewer_items: rows.filter(r => r.b.items < r.a.items).length,
      with_a_value: [rows.filter(r => r.a.value != null).length, rows.filter(r => r.b.value != null).length], value_lost: rows.filter(r => r.a.value != null && r.b.value == null).length, value_gained: rows.filter(r => r.a.value == null && r.b.value != null).length,
      journals_with_20_items: big.length, changed: big.filter(r => r.a.value !== r.b.value).length, by_1_percent: big.filter(r => rel(r) >= 0.01).length, by_5_percent: big.filter(r => rel(r) >= 0.05).length, by_20_percent: big.filter(r => rel(r) >= 0.2).length,
      rose_by_5_percent: big.filter(r => rel(r) >= 0.05 && r.b.value > r.a.value).length, largest_rise: round(diff.reduce((m, d) => Math.max(m, d), 0)), largest_fall: round(diff.reduce((m, d) => Math.min(m, d), 0)),
    }
  }
  // Each place is among the journals with a value in that run, as AJR 2.0 has it; only journals with both are compared.
  const cellsOf = m => Map.groupBy([...m].filter(([id, l]) => category.has(id) && l.pnci.value != null).map(([id, l]) => ({ id, v: l.pnci.value })), r => category.get(r.id)), cells = cellsOf(before), later = cellsOf(after), shifts = [], quarter = p => Math.min(3, Math.floor(p / 25))
  let moved = 0
  for (const [c, was] of cells) {
    const now = later.get(c) ?? []
    if (was.length < MIN_CATEGORY_SIZE || now.length < MIN_CATEGORY_SIZE) continue
    const [x, y] = [was, now].map(l => l.map(r => r.v).sort((s, t) => s - t))
    for (const { id, v } of was) { const w = after.get(id)?.pnci.value; if (w == null) continue; const p = percentileIn(x, v), r = percentileIn(y, w); shifts.push(Math.abs(p - r)); moved += quarter(p) !== quarter(r) }
  }
  o.pnci_place_in_category = { journals: shifts.length, median_shift: round(q(shifts, 0.5)), p99_shift: round(q(shifts, 0.99), 2), largest_shift: round(shifts.reduce((m, d) => Math.max(m, d), 0), 1), over_1_point: shifts.filter(s => s > 1).length, over_5_points: shifts.filter(s => s > 5).length, other_quarter: moved }
  return o
}
out.indicators = Object.fromEntries(steps(a.indicators, d => new Map(readLines(join(d, 'indicators.jsonl.gz')).map(l => [l.corpus_id, l]))).map(([k, x, y]) => [k, indicators(x, y)]))

function ajr(before, after) {
  const pairs = [...after.journals].map(([id, b]) => ({ a: before.journals.get(id), b })).filter(p => p.a), moved = pairs.filter(p => p.a.stage !== p.b.stage), cited = pairs.filter(p => p.a.citation && p.b.citation), d = cited.map(p => Math.abs(p.a.citation.percentile - p.b.citation.percentile))
  const rated = [...after.ratings].map(([id, b]) => ({ a: before.ratings.get(id), b })).filter(p => p.a), total = r => r.result?.total ?? null, same = rated.filter(p => p.a.model === p.b.model && total(p.a) != null && total(p.b) != null)
  const t = m => { const l = same.filter(p => p.b.model === m), x = l.map(p => Math.abs(total(p.a) - total(p.b))); return { journals: l.length, changed: x.filter(v => v > 0).length, median_change: round(q(x, 0.5), 2), largest_change: round(x.reduce((n, v) => Math.max(n, v), 0), 2), other_letter: l.filter(p => p.a.result.rating !== p.b.result.rating).length } }
  return {
    stages: { journals: pairs.length, changed: moved.length, moves: tally(moved, p => `${p.a.stage} -> ${p.b.stage}`) },
    citation_percentile: { journals: cited.length, median_shift: round(q(d, 0.5), 2), p99_shift: round(q(d, 0.99), 2), over_5_points: d.filter(v => v > 5).length },
    ratings: { journals: rated.length, other_model: rated.filter(p => p.a.model !== p.b.model).length, score_lost: rated.filter(p => total(p.a) != null && total(p.b) == null).length, score_gained: rated.filter(p => total(p.a) == null && total(p.b) != null).length, same_model: { 'AJR-E': t('AJR-E'), 'AJR-M': t('AJR-M') } },
  }
}
out.ajr = Object.fromEntries(steps(a.ajr, d => ({ journals: new Map(readLines(join(d, 'journals.jsonl.gz')).map(l => [l.corpus_id, l])), ratings: new Map(readLines(join(d, 'ratings.jsonl.gz')).map(l => [l.posi_id, l])) })).map(([k, x, y]) => [k, ajr(x, y)]))

function signals(before, after) {
  const years = Object.keys(JSON.parse(readFileSync(join(after.dir, 'summary.json'), 'utf-8')).years), ids = new Set([...before.lines.keys(), ...after.lines.keys()])
  return Object.fromEntries(years.map(y => {
    const list = [...ids].map(id => [before, after].map(r => r.lines.get(id)?.[y] ?? { status: 'NOT_ASSESSED', signals: [], citations: null })), flagged = v => v.status === 'RISK_FLAG', kinds = v => [...new Set(v.signals.map(s => s.signal))].sort().join('+')
    const both = list.filter(p => p.every(flagged))
    return [y, { assessed: [0, 1].map(i => list.filter(p => p[i].status !== 'NOT_ASSESSED').length), flagged: [0, 1].map(i => list.filter(p => flagged(p[i])).length), still_flagged: both.length, same_signals: both.filter(([x, z]) => kinds(x) === kinds(z)).length, no_longer_flagged: tally(list.filter(([x, z]) => flagged(x) && !flagged(z)), p => p[1].status), newly_flagged: tally(list.filter(([x, z]) => !flagged(x) && flagged(z)), p => kinds(p[1])), other_citations: list.filter(([x, z]) => x.citations !== z.citations).length }]
  }))
}
out.signals = Object.fromEntries(steps(a.signals, dir => ({ dir, lines: new Map(readLines(join(dir, 'signals.jsonl.gz')).map(l => [l.corpus_id, l.years])) })).map(([k, x, y]) => [k, signals(x, y)]))
writeFileSync(a.out, JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify(out, null, 1))
