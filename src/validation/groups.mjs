/**
 * How groups of journals compare, raw and with other differences between them held still. A difference between groups is
 * a description and not yet a bias. Pure functions, no I/O.
 */
import { generator } from '../ranking2/resample.mjs'

const meanOf = (list, f) => list.reduce((s, r) => s + f(r), 0) / list.length

/** Names of groups under `minimum` rows become `other`. */
export function foldSmall(rows, key, minimum) {
  const n = new Map()
  for (const r of rows) n.set(key(r), (n.get(key(r)) ?? 0) + 1)
  return r => (n.get(key(r)) >= minimum ? key(r) : 'other')
}

/** Number of times each cluster is drawn when as many clusters are drawn again with replacement. */
export function drawClusters(count, below) {
  const times = new Uint32Array(count)
  for (let i = 0; i < count; i++) times[below(count)]++
  return times
}

/** Whole-number index of each row's cluster; rows without a name are clusters of their own. */
export function clusterIndex(rows, name) {
  const seen = new Map()
  return { index: Int32Array.from(rows, (r, i) => { const k = name(r) ?? `row ${i}`; if (!seen.has(k)) seen.set(k, seen.size); return seen.get(k) }), count: seen.size }
}

/** Solves A x = b for a symmetric positive A by Cholesky; `a` is changed. Throws when a column depends on the others. */
export function solve(a, b) {
  const n = b.length, x = Float64Array.from(b)
  for (let j = 0; j < n; j++) {
    const diagonal = a[j][j]
    for (let k = 0; k < j; k++) a[j][j] -= a[j][k] ** 2
    if (!(a[j][j] > 1e-9 * diagonal)) throw new Error(`column ${j} depends on the others`)
    a[j][j] = Math.sqrt(a[j][j])
    for (let i = j + 1; i < n; i++) { for (let k = 0; k < j; k++) a[i][j] -= a[i][k] * a[j][k]; a[i][j] /= a[j][j] }
  }
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= a[i][k] * x[k]; x[i] /= a[i][i] }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= a[k][i] * x[k]; x[i] /= a[i][i] }
  return x
}

/**
 * Least squares of `value` on several groupings at once. The result for each group is the distance to the average journal
 * that remains when the other groupings are held still; distances of a grouping average 0 over the rows.
 * @param {object[]} rows
 * @param {(r: object) => number} value
 * @param {Record<string, (r: object) => string>} groupings
 * @param {{ weights?: ArrayLike<number>|null }} [options]
 * @returns {{ explained: number, effects: Record<string, Record<string, number>> }}
 */
export function adjusted(rows, value, groupings, { weights = null } = {}) {
  const used = rows.map((_, i) => i).filter(i => !weights || weights[i] > 0), w = i => (weights ? weights[i] : 1)
  const names = Object.keys(groupings), labels = names.map(g => rows.map(groupings[g])), levels = labels.map(l => [...new Set(used.map(i => l[i]))].sort()); let size = 1
  // The first level of each grouping is the base; its column would repeat the constant.
  const at = levels.map(l => new Map(l.map((k, i) => [k, i ? size++ : -1])))
  const a = Array.from({ length: size }, () => new Float64Array(size)), b = new Float64Array(size), columns = new Array(rows.length)
  for (const i of used) {
    const c = [0], y = value(rows[i])
    for (let k = 0; k < at.length; k++) { const x = at[k].get(labels[k][i]); if (x > 0) c.push(x) }
    columns[i] = c
    for (const p of c) { b[p] += w(i) * y; for (const q of c) a[p][q] += w(i) }
  }
  const x = solve(a, b), total = used.reduce((s, i) => s + w(i), 0), mean = used.reduce((s, i) => s + w(i) * value(rows[i]), 0) / total
  let left = 0, all = 0
  for (const i of used) { const y = value(rows[i]); left += w(i) * (y - columns[i].reduce((s, c) => s + x[c], 0)) ** 2; all += w(i) * (y - mean) ** 2 }
  const effects = {}
  names.forEach((g, k) => {
    const e = new Map([...at[k]].map(([l, c]) => [l, c > 0 ? x[c] : 0])), centre = used.reduce((s, i) => s + w(i) * e.get(labels[k][i]), 0) / total
    effects[g] = Object.fromEntries([...e].map(([l, v]) => [l, v - centre]))
  })
  return { explained: 1 - left / all, effects }
}

/** Share of all differences in `value` that lies between the groups. */
export function between(rows, value, key) {
  const mean = meanOf(rows, value), all = rows.reduce((s, r) => s + (value(r) - mean) ** 2, 0)
  return [...Map.groupBy(rows, key).values()].reduce((s, l) => s + l.length * (meanOf(l, value) - mean) ** 2, 0) / all
}

/** Middle 95% of a statistic of groups over draws of clusters. `statistic(weights)` returns { name: number }. */
export function clusterRanges(clusters, statistic, { draws = 300, seed = 7 } = {}) {
  const below = generator(seed), seen = new Map(), weights = new Float64Array(clusters.index.length)
  for (let d = 0; d < draws; d++) {
    const times = drawClusters(clusters.count, below)
    for (let i = 0; i < weights.length; i++) weights[i] = times[clusters.index[i]]
    for (const [k, v] of Object.entries(statistic(weights))) if (Number.isFinite(v)) { if (!seen.has(k)) seen.set(k, []); seen.get(k).push(v) }
  }
  return Object.fromEntries([...seen].map(([k, l]) => { l.sort((a, b) => a - b); return [k, [l[Math.floor(0.025 * l.length)], l[Math.ceil(0.975 * l.length) - 1]]] }))
}

/**
 * Rate of something in each group against the rate expected from the strata its members belong to (same field, same size).
 * @returns {Record<string, { journals: number, rate: number, expected: number }>}
 */
export function standardized(rows, test, key, stratum) {
  const rate = new Map([...Map.groupBy(rows, stratum)].map(([k, l]) => [k, l.filter(test).length / l.length]))
  return Object.fromEntries([...Map.groupBy(rows, key)].map(([k, l]) => [k, { journals: l.length, rate: l.filter(test).length / l.length, expected: meanOf(l, r => rate.get(stratum(r))) }]))
}
