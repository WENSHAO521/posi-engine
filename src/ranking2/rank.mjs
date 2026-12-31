/**
 * Citation Ranking 2.0 (posi-data CITATION-RANK-2.0-SPEC.md). Shadow: the published ranking stays in
 * citation-ranking.mjs and nothing published reads this folder.
 *
 * Percentile, quartile, zone and tie rules are those of evaluation.mjs. New are the population (benchmark/), a category
 * that cannot separate its journals, and a position for journals without a certain subject. Pure functions, no I/O.
 */
import { calculateCitationQuartile, calculatePercentile, getRankingOutputs, RANKING_THRESHOLDS, rankWithTies, TIE_EPSILON } from '../evaluation.mjs'

export const RANK_SHADOW_VERSION = 'CITATION-RANK-2.0-shadow.1'

/** With a tied group above this share of a category, one percentile covers more journals than a quartile holds. */
export const MAX_TIED_SHARE = 0.25
/** A journal without a certain subject gets a quartile when categories with this share of its publications agree on it. */
export const POSITION_AGREEMENT = 0.9

/** Why a category gives no ranks; null when it does. */
export function categoryHold(values) {
  if (values.length < RANKING_THRESHOLDS.categoryQuartile) return 'category_under_20'
  const largest = Math.max(...[...rankWithTies(values.map((value, id) => ({ id, value }))).values()].map(r => r.tied_with.length + 1))
  return largest > MAX_TIED_SHARE * values.length ? 'category_not_separable' : null
}

/** Percentile that a value would have if its journal joined a category; `sorted` ascending. */
export function percentileAmong(sorted, value) {
  const first = test => { let a = 0, b = sorted.length; while (a < b) { const m = (a + b) >> 1; if (test(sorted[m])) b = m; else a = m + 1 } return a }
  const lower = first(v => v >= value - TIE_EPSILON), notAbove = first(v => v > value + TIE_EPSILON), n = sorted.length + 1, above = sorted.length - notAbove
  return calculatePercentile(above + 1 + (notAbove - lower) / 2, n)
}

/**
 * Position of a journal outside the population because its subject is uncertain. It has no rank and no zone and changes
 * nobody's percentile.
 * @param {number} value
 * @param {{ category: string, share: number }[]} subjects - categories of its publications in the window
 * @param {Map<string, number[]>} ranked - ascending values of the categories that give ranks
 * @returns {{ quartile: string|null, agreement: number, categories: { category: string, share: number, percentile: number|null, quartile: string|null }[] }}
 */
export function positionOf(value, subjects, ranked) {
  const total = subjects.reduce((s, c) => s + c.share, 0), support = new Map()
  const categories = subjects.map(({ category, share }) => {
    const percentile = ranked.has(category) ? percentileAmong(ranked.get(category), value) : null, quartile = calculateCitationQuartile(percentile)
    if (quartile) support.set(quartile, (support.get(quartile) ?? 0) + share / total)
    return { category, share: share / total, percentile, quartile }
  })
  const [best, agreement] = [...support].sort((a, b) => b[1] - a[1])[0] ?? [null, 0]
  // Weights are stored as FLOAT, seven digits: exactly 90% must pass whatever they were added up from.
  return { quartile: agreement >= POSITION_AGREEMENT - 1e-6 ? best : null, agreement, categories }
}

const SUBJECT_ONLY = new Set(['no_single_category', 'subject_uncertain'])

/**
 * One edition.
 * @param {{ id: string, value: number|null, benchmark: 'standard'|'provisional'|null, category: string|null, left_at: string|null, subjects?: { category: string, share: number }[] }[]} journals
 *   benchmark, category and left_at come from the benchmark snapshot
 * @returns {object[]} in input order. status: `standard`, `provisional`, `position_only` or `not_ranked`
 */
export function rankEdition(journals) {
  const by = Map.groupBy(journals.filter(j => j.benchmark), j => j.category), held = new Map(), ranks = new Map(), sorted = new Map()
  for (const [category, members] of by) {
    if (members.some(j => !Number.isFinite(j.value))) throw new Error(`${category} has a member without a value`)
    const hold = categoryHold(members.map(j => j.value))
    held.set(category, hold)
    if (hold) continue
    for (const [id, r] of rankWithTies(members)) ranks.set(id, r)
    sorted.set(category, members.map(j => j.value).sort((a, b) => a - b))
  }
  return journals.map(j => {
    const none = { id: j.id, status: 'not_ranked', reason: j.left_at, value: j.value ?? null, category: j.category, rank: null, of: null, percentile: null, quartile: null, zone: null, zone_status: null, tied: 0 }
    if (!j.benchmark) {
      if (!SUBJECT_ONLY.has(j.left_at) || !Number.isFinite(j.value) || !j.subjects?.length) return none
      const p = positionOf(j.value, j.subjects, sorted)
      return { ...none, status: 'position_only', quartile: p.quartile, position: { agreement: p.agreement, categories: p.categories } }
    }
    if (held.get(j.category)) return { ...none, reason: held.get(j.category) }
    const r = ranks.get(j.id), of = sorted.get(j.category).length, out = getRankingOutputs(j.benchmark === 'standard' ? 'official' : 'provisional', of)
    return { ...none, status: j.benchmark, reason: null, rank: r.rank, of, percentile: r.percentile, quartile: r.quartile,
      zone: out.zone ? r.zone : null, zone_status: out.zone === 'official' ? 'standard' : out.zone, tied: r.tied_with.length }
  })
}
