/** Two rankings of the same journals side by side. Pure functions, no I/O. */
import { calculateCitationQuartile, calculatePOSIZone } from '../evaluation.mjs'

export const quantile = (list, p) => { if (!list.length) return null; const s = Float64Array.from(list).sort(), at = p * (s.length - 1), i = Math.floor(at); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (at - i) }
const mean = list => list.reduce((a, b) => a + b, 0) / list.length
function correlation(a, b) {
  const ma = mean(a), mb = mean(b); let ab = 0, aa = 0, bb = 0
  for (let i = 0; i < a.length; i++) { ab += (a[i] - ma) * (b[i] - mb); aa += (a[i] - ma) ** 2; bb += (b[i] - mb) ** 2 }
  return ab / Math.sqrt(aa * bb)
}
const round = (v, n) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10 ** n) / 10 ** n)

/** Rows: from; columns: to; counts of journals. */
export function migration(pairs, label, order) {
  const m = Object.fromEntries(order.map(a => [a, Object.fromEntries(order.map(b => [b, 0]))]))
  for (const [a, b] of pairs) m[label(a)][label(b)]++
  return m
}

/**
 * @param {Map<string, number>} before - percentile by journal
 * @param {Map<string, number>} after
 * @param {{ zoned?: Set<string>|null, matrices?: boolean }} [options] - `zoned`: journals that have a zone; the others count for everything except zones
 * @returns correlation of percentiles (a rank correlation, as each is a rank within a category), movement, and how many keep their quartile and zone
 */
export function compare(before, after, { zoned = null, matrices = false } = {}) {
  const pairs = [...before].filter(([id]) => after.has(id)).map(([id, p]) => [p, after.get(id), id])
  if (!pairs.length) return { journals: 0 }
  const moved = pairs.map(([a, b]) => Math.abs(a - b)), quarter = p => Number(calculateCitationQuartile(p)[1])
  const steps = pairs.map(([a, b]) => Math.abs(quarter(a) - quarter(b))), inZones = zoned ? pairs.filter(([, , id]) => zoned.has(id)) : pairs
  const out = {
    journals: pairs.length, rank_correlation: round(correlation(pairs.map(p => p[0]), pairs.map(p => p[1])), 3), median_change: round(quantile(pairs.map(([a, b]) => b - a), 0.5), 1),
    median_shift: round(quantile(moved, 0.5), 1), p90_shift: round(quantile(moved, 0.9), 1),
    same_quartile: round(steps.filter(s => s === 0).length / steps.length, 3), two_or_more_quartiles: round(steps.filter(s => s > 1).length / steps.length, 3),
    with_zone: inZones.length, same_zone: inZones.length ? round(inZones.filter(([a, b]) => calculatePOSIZone(a) === calculatePOSIZone(b)).length / inZones.length, 3) : null,
  }
  if (matrices) Object.assign(out, { quartiles: migration(pairs, calculateCitationQuartile, ['Q1', 'Q2', 'Q3', 'Q4']), zones: migration(inZones, calculatePOSIZone, [1, 2, 3, 4]) })
  return out
}
