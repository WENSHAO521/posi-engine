/**
 * The indicators written out for one set of works in memory. The full run uses indicators-sql.mjs;
 * test/indicators.test.mjs holds the two to the same results.
 *
 * A work: { j, y, type, nameable, retracted, duplicate, cites: { [year]: { nj, self } }, subjects: [[category, weight]] }
 */
import { BASELINE_COVERAGE, ITEM_TYPES, MIN_GROUP_ITEMS } from './definitions.mjs'

const within = (y, [a, b]) => y >= a && y <= b
export const isItem = w => ITEM_TYPES.includes(w.type) && !w.duplicate
const sumCites = (w, [a, b], key) => Object.entries(w.cites ?? {}).reduce((s, [y, c]) => s + (within(Number(y), [a, b]) ? c[key] ?? 0 : 0), 0)

/** Citations to a retracted work are not counted; the work stays in the denominator (PJR-SPEC.md § 7). */
export const citationsOf = (w, citing, key = 'nj') => (w.retracted ? 0 : sumCites(w, citing, key))

/** PCI, PCI-5 and PCS: citations in the window over all eligible items of the window. */
export function meanCitations(works, { items, citing }) {
  const its = works.filter(w => isItem(w) && within(w.y, items))
  const citations = its.reduce((s, w) => s + citationsOf(w, citing), 0), self = its.reduce((s, w) => s + citationsOf(w, citing, 'self'), 0)
  return { items: its.length, citations, self, value: its.length ? citations / its.length : null, value_ns: its.length ? (citations - self) / its.length : null }
}

/** Expected citations by category, year and type. A work in several categories counts by its weights, in total once. */
export function comparisonGroups(works, { items, citing }) {
  const its = works.filter(w => isItem(w) && within(w.y, items)), journals = Map.groupBy(its, w => w.j), groups = new Map()
  for (const own of journals.values()) {
    if (own.filter(w => w.nameable || sumCites(w, [-Infinity, citing[1]], 'n') > 0).length / own.length < BASELINE_COVERAGE) continue
    for (const w of own) for (const [category, weight] of w.subjects ?? []) for (const key of [`${category}|${w.y}|${w.type}`, `${category}|${w.y}`]) {
      const g = groups.get(key) ?? { items: 0, citations: 0 }
      g.items += weight; g.citations += weight * citationsOf(w, citing)
      groups.set(key, g)
    }
  }
  return groups
}

const usable = g => g && g.items >= MIN_GROUP_ITEMS && g.citations > 0
/** The work's own group, else all types of the same category and year; null when neither can be divided by. */
export function expected(groups, category, w) {
  const g = [groups.get(`${category}|${w.y}|${w.type}`), groups.get(`${category}|${w.y}`)].find(usable)
  return g ? g.citations / g.items : null
}

/** PNCI: mean of citations over expected citations. A work is left out when any of its categories has no usable group. */
export function normalizedImpact(works, groups, { items, citing }) {
  const its = works.filter(w => isItem(w) && within(w.y, items)), values = []
  for (const w of its) {
    const e = (w.subjects ?? []).map(([category, weight]) => [weight, expected(groups, category, w)])
    if (e.length && e.every(([, x]) => x != null)) values.push(e.reduce((s, [weight, x]) => s + weight * citationsOf(w, citing) / x, 0))
  }
  return { items: its.length, normalized: values.length, value: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null }
}
