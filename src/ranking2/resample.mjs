/**
 * How far a rank depends on which publications happen to be in the window: every journal's publications are drawn again
 * with replacement and the whole category is ranked again. The same seed gives the same result. No I/O.
 */
import { calculateCitationQuartile, rankWithTies } from '../evaluation.mjs'

/** xorshift32; `below(n)` is a whole number from 0 to n - 1. */
export function generator(seed) {
  let x = seed | 0 || 1
  return n => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return Math.floor((x >>> 0) / 4294967296 * n) }
}

/**
 * @param {{ id: string, category: string, quartile: string, from: number, to: number }[]} journals - `from`/`to` bound its values in `values`
 * @param {Float64Array} values - normalized value of every publication, by journal
 * @returns {Map<string, { range: [number, number], held: number }>} the middle 90% of the percentiles, and the share of draws with the quartile of the edition
 */
export function resampleRanks(journals, values, { draws = 200, seed = 20251231 } = {}) {
  const below = generator(seed), seen = new Map(journals.map(j => [j.id, new Float64Array(draws)])), by = Map.groupBy(journals, j => j.category)
  for (let d = 0; d < draws; d++) for (const members of by.values()) {
    const drawn = members.map(({ id, from, to }) => { const n = to - from; let sum = 0; for (let i = 0; i < n; i++) sum += values[from + below(n)]; return { id, value: sum / n } })
    for (const [id, r] of rankWithTies(drawn)) seen.get(id)[d] = r.percentile
  }
  const at = (list, p) => list[Math.min(list.length - 1, Math.floor(p * list.length))]
  return new Map(journals.map(j => {
    const p = seen.get(j.id).sort()
    return [j.id, { range: [at(p, 0.05), at(p, 0.95)], held: p.reduce((n, x) => n + (calculateCitationQuartile(x) === j.quartile ? 1 : 0), 0) / draws }]
  }))
}
