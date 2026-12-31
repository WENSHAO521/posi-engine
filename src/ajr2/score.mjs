/**
 * AJR-E 2.0 and AJR-M 2.0. Pure functions. Points obtained over points that could be settled; what could not be
 * settled lowers the coverage and is never a zero. A total needs every part it is made of, so that two totals of one
 * model always mean the same. Totals of the two models are not on one scale and are never ranked together.
 */
import { getAJRRating } from '../evaluation.mjs'
import { AJR_E2_VERSION, AJR_M2_VERSION, CITATION_SHARE, COVERAGE, EARLY, FINDING_ERROR, frequencyMonths, HUMAN_ANIMAL_FIELDS, ITEMS, PARTS } from './definitions.mjs'

const round = (v, d = 2) => (v == null ? null : Number(v.toFixed(d)))
const NA = 'not_applicable'

/** Value of a PQF 2.0 record: 1 stated, 0 looked for and not found (or refuted), null not settled. */
export function statementValue(status) {
  if (status === 'verified') return 1
  if (status === 'no_public_evidence' || status === 'confirmed_noncompliant') return 0
  return status === NA ? NA : null
}

/**
 * Yearly output held against chance and against growth: a small journal's counts vary by chance (Poisson), and a
 * steady rise is not unevenness. 1 at no excess variation, 0 when it equals the mean.
 * @param {number[]} counts - complete calendar years, oldest first
 */
export function evenness(counts) {
  const n = counts.length, mean = counts.reduce((a, b) => a + b, 0) / n
  if (n < 4 || !(mean > 0)) return null
  const mid = (n - 1) / 2, sxx = counts.reduce((a, _, i) => a + (i - mid) ** 2, 0)
  const slope = Math.max(0, counts.reduce((a, c, i) => a + (i - mid) * (c - mean), 0) / sxx)
  const variance = counts.reduce((a, c, i) => a + (c - mean - slope * (i - mid)) ** 2, 0) / (n - (slope > 0 ? 2 : 1))
  return Math.max(0, 1 - Math.sqrt(Math.max(0, variance - mean)) / mean)
}

/** Share of the windows promised by the stated frequency that hold an item. The tiers are those of 1.2. */
export function scheduleValue({ expected, met }) {
  if (!expected) return null
  const share = Math.min(1, met / expected)
  return share >= 0.9 ? 1 : share >= 0.75 ? 0.8 : share >= 0.6 ? 0.4 : 0
}

/**
 * @param {'e'|'m'} model
 * @param {{ statuses: Object<string,string>, category: string|null, frequency: string|null, schedule: {expected:number,met:number}|null,
 *   year_only: boolean, inventory_confirmed: boolean, continuity: {windows:number,active:number}, yearly: number[] }} j
 *   `year_only`: most items carry no month, so a schedule cannot be checked
 */
export function itemValues(model, j) {
  // An item the index holds was published; one it does not hold may only be missing. Without confirmation of the
  // inventory a gap stays open instead of counting against the journal.
  const seen = v => (v === 1 || j.inventory_confirmed ? v : null)
  const own = {
    schedule: frequencyMonths(j.frequency) === 'none' ? NA : j.year_only || !j.schedule ? null : seen(scheduleValue(j.schedule)),
    continuity: j.continuity?.windows ? seen(j.continuity.active / j.continuity.windows) : null,
    evenness: j.yearly && j.inventory_confirmed ? evenness(j.yearly) : null,
  }
  return ITEMS.filter(i => i[model] > 0).map(i => {
    let value = i.id in own ? own[i.id] : statementValue(j.statuses?.[i.id])
    // The need for an ethics statement depends on the field; with no field on record it stays open.
    if (i.id === 'PQF2-RI-2') value = j.category == null ? null : HUMAN_ANIMAL_FIELDS.test(j.category) ? value : NA
    return { id: i.id, part: i.part, weight: i[model], value }
  })
}

const sum = (list, f) => list.reduce((a, x) => a + f(x), 0)

/** One share of 100 with its coverage and the variance the known error of the site check gives it. */
export function shareOf(items) {
  const applicable = items.filter(i => i.value !== NA), settled = applicable.filter(i => i.value != null)
  const w = sum(settled, i => i.weight), all = sum(applicable, i => i.weight)
  return {
    score: w ? 100 * sum(settled, i => i.weight * i.value) / w : null, settled: w, applicable: all,
    variance: w ? sum(settled.filter(i => i.id.startsWith('PQF2-')), i => i.weight ** 2) * FINDING_ERROR * (1 - FINDING_ERROR) * (100 / w) ** 2 : 0,
  }
}

function result(version, items, parts, total, sd, coverage, blockers, notes) {
  const status = blockers.length || coverage < COVERAGE.provisional ? 'INSUFFICIENT_DATA' : coverage < COVERAGE.standard || notes.some(n => n.startsWith('provisional:')) ? 'PROVISIONAL' : 'STANDARD'
  const scored = status !== 'INSUFFICIENT_DATA', clamp = v => Math.min(100, Math.max(0, v)), range = scored ? [clamp(total - 1.96 * sd), clamp(total + 1.96 * sd)] : null
  return {
    methodology_version: version, official: false, status, coverage: round(coverage),
    reasons: [...blockers, ...(coverage < COVERAGE.standard ? ['coverage'] : []), ...notes.map(n => n.replace('provisional:', ''))],
    total: scored ? round(total) : null, rating: scored ? getAJRRating(total) : null,
    // What the known errors of the inputs could change. Not a confidence interval of the journal's quality.
    range: range?.map(v => round(v)) ?? null, rating_range: range?.map(getAJRRating) ?? null,
    parts: Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, { score: round(p.score), settled: round(p.settled), applicable: round(p.applicable) }])),
    items: Object.fromEntries(items.map(i => [i.id, i.value === NA || i.value == null ? i.value : round(i.value, 3)])),
  }
}
const partsOf = items => Object.fromEntries(PARTS.map(p => [p, shareOf(items.filter(i => i.part === p))]))
/** Parts read on the site and the stability part must each have something settled. */
const openParts = parts => PARTS.filter(p => p !== 'records' && !parts[p].settled).map(p => `${p}_not_measured`)

/** AJR-E. Citations are never part of it; `early_citations` is passed through for display beside the rating. */
export function rateEarly(j) {
  const items = itemValues('e', j), parts = partsOf(items), all = shareOf(items)
  const blockers = [...openParts(parts), ...(j.items < EARLY.minimumItems ? ['few_items'] : [])]
  const notes = [...(j.items < EARLY.smallItems && !blockers.includes('few_items') ? ['provisional:small_sample'] : []), ...(j.months < EARLY.shortHistoryMonths ? ['short_history'] : [])]
  return { ...result(AJR_E2_VERSION, items, parts, all.score, Math.sqrt(all.variance), 100 * all.settled / all.applicable, blockers, notes), early_citations: j.early_citations ?? null }
}

/**
 * AJR-M. @param j as for AJR-E, with `citation`: { percentile, low, high, provisional } or null. `percentile` is the
 * PNCI percentile in the journal's subject category; `low` and `high` those of the ends of the PNCI interval.
 */
export function rateMature(j) {
  const items = itemValues('m', j), parts = partsOf(items), rest = shareOf(items), c = j.citation
  const blockers = [...openParts(parts), ...(c ? [] : ['citation_not_measured'])]
  const a = CITATION_SHARE / 100, total = c ? a * c.percentile + (1 - a) * rest.score : null
  const sd = c ? Math.hypot(a * (c.high - c.low) / (2 * 1.96), (1 - a) * Math.sqrt(rest.variance)) : 0
  const coverage = (c ? CITATION_SHARE : 0) + (100 - CITATION_SHARE) * rest.settled / rest.applicable
  parts.citation = { score: c?.percentile ?? null, settled: c ? CITATION_SHARE : 0, applicable: CITATION_SHARE }
  return result(AJR_M2_VERSION, items, parts, total, sd, coverage, blockers, c?.provisional ? ['provisional:citation_provisional'] : [])
}

/** Percentile of a value among others, ties at the middle: the formula of the Citation Ranking. `sorted` ascending. */
export function percentileIn(sorted, v) {
  const at = upper => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (upper ? sorted[m] <= v : sorted[m] < v) lo = m + 1; else hi = m } return lo }
  const lower = at(false), equal = at(true) - lower
  return 100 * (lower + 0.5 * equal) / sorted.length
}
