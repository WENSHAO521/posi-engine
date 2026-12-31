/**
 * Citation anomaly signals (posi-data CITATION-INTEGRITY-1.0-SPEC.md): excessive self-citation, one journal giving much
 * of another's citations, reciprocal citation, and sudden rises with a narrow origin. Shadow.
 *
 * A signal is a reason for a person to look. It is no finding of misconduct, changes no metric and is not published by
 * journal. Only a person can put a journal under review, confirm a finding or resolve it; nothing here returns those states.
 *
 * citation-integrity.mjs holds the first form of these checks, on edge lists in memory; its limits are used here where
 * they are the same. Pure functions, no I/O.
 */
import {
  CITATION_STACKING_SHARE_THRESHOLD, MIN_CITATIONS_FOR_SELF_CITATION_CHECK, MIN_EDGES_FOR_STACKING_CHECK,
  MIN_PRIOR_PCI_FOR_SPIKE_CHECK, SELF_CITATION_RATE_THRESHOLD, SPIKE_MULTIPLE_THRESHOLD,
} from '../citation-integrity.mjs'

export const INTEGRITY_VERSION = 'CITATION-INTEGRITY-1.0-shadow.1'

/** Candidate limits. */
export const LIMITS = Object.freeze({
  citations: MIN_CITATIONS_FOR_SELF_CITATION_CHECK, items: 10,
  selfRate: SELF_CITATION_RATE_THRESHOLD, selfPercentile: 0.95, selfCeiling: 0.5, categoryJournals: 50,
  sourceShare: CITATION_STACKING_SHARE_THRESHOLD, sourceCitations: MIN_EDGES_FOR_STACKING_CHECK, sourceLift: 5,
  rise: SPIKE_MULTIPLE_THRESHOLD, priorPci: MIN_PRIOR_PCI_FOR_SPIKE_CHECK, priorCitations: 10, driver: 0.5,
  references: 0.5, referencesChange: 0.25, oneSource: 0.8, focus: 0.1, z: 1.96,
})

/** Lower end of the 95% Wilson interval of a share, so that small counts need a larger share. */
export function shareAtLeast(k, n, z = LIMITS.z) {
  if (!(n > 0)) return 0
  const p = k / n, z2 = z * z
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n)
}

/**
 * Whether citations go to the two years an impact indicator counts more than those of everyone else do. `recent` of
 * `four`: citations to items of the last two years, of those of the last four. Null when there is nothing to compare.
 */
export function windowFocused([recent, four], [othersRecent, othersFour]) {
  if (!(four > 0) || !(othersFour > 0)) return null
  const p = (recent + othersRecent) / (four + othersFour), se = Math.sqrt(p * (1 - p) * (1 / four + 1 / othersFour))
  const more = recent / four - othersRecent / othersFour
  // In a large journal the smallest difference is beyond chance, so it must also be a real one.
  return se > 0 && more >= LIMITS.focus && more / se > LIMITS.z
}

export const quantile = (values, q) => {
  const v = [...values].sort((a, b) => a - b), i = (v.length - 1) * q, lo = Math.floor(i)
  return v.length ? v[lo] + (v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (i - lo) : null
}

const enough = r => r.citations >= LIMITS.citations && r.items >= LIMITS.items
/** Self-citation can be seen when enough of the journal's own articles of the year have a reference in the graph. */
const referencesSeen = r => r.works > 0 && r.works_with_references / r.works >= LIMITS.references

/**
 * What is usual in each category in one year: the 95th percentile of the self-citation rate, never under the fixed limit
 * nor over one half, so that a category where the practice is common does not excuse it, and the median change of PCI. Small categories and journals without a category use all journals.
 * @param {object[]} rows - evidence rows of one year
 */
export function usualByCategory(rows) {
  const of = list => {
    const rates = list.filter(r => enough(r) && referencesSeen(r)).map(r => r.self / r.citations)
    const changes = list.filter(r => enough(r) && r.prior && enough(r.prior)).map(r => (r.citations / r.items) / (r.prior.citations / r.prior.items))
    return { rates, changes }
  }
  const all = of(rows), limit = rates => Math.min(Math.max(LIMITS.selfRate, quantile(rates, LIMITS.selfPercentile) ?? 0), LIMITS.selfCeiling), change = v => quantile(v, 0.5) ?? 1
  const fallback = { self: limit(all.rates), change: change(all.changes) }, out = new Map([[null, fallback]])
  for (const [category, list] of Map.groupBy(rows.filter(r => r.category), r => r.category)) {
    const c = of(list)
    out.set(category, { self: c.rates.length >= LIMITS.categoryJournals ? limit(c.rates) : fallback.self, change: c.changes.length >= LIMITS.categoryJournals ? change(c.changes) : fallback.change })
  }
  return out
}

function selfSignal(r, usual) {
  return shareAtLeast(r.self, r.citations) > usual.self
    ? { signal: 'self_citation', share: r.self / r.citations, limit: usual.self, window_focused: windowFocused(r.self_ages ?? [], r.other_ages ?? []) } : null
}

/** Journals that give much of the citations, far more than they give the field. `back` is what they receive in return. */
function sourceSignals(r) {
  return (r.sources ?? []).flatMap(s => {
    if (s.citations < LIMITS.sourceCitations) return []
    const share = s.citations / r.citations, back = s.source_citations ? s.back / s.source_citations : 0
    // The rule of PJR-SPEC.md § 9: each gives the other over 15%.
    const reciprocal = share > LIMITS.sourceShare && back > LIMITS.sourceShare && s.back >= LIMITS.sourceCitations
    const concentrated = shareAtLeast(s.citations, r.citations) > LIMITS.sourceShare
    const unusual = !(s.expected > 0) || share / s.expected >= LIMITS.sourceLift
    if (!unusual || !(reciprocal || concentrated)) return []
    return [{ signal: reciprocal ? 'reciprocal_citation' : 'concentrated_source', source: s.j, share, back_share: back, citations: s.citations, citing_works: s.works, window_focused: windowFocused(s.ages ?? [], r.other_ages ?? []) }]
  })
}

/**
 * A rise of PCI beyond that of the category and beyond chance, and where it comes from. Only a narrow origin is a signal: the
 * journal itself, one other journal, or few works with ten or more references each. One much cited article and a broad
 * rise are described, not flagged. A rise that follows references becoming visible is a matter of the data.
 */
export function riseOf(r, usual) {
  const p = r.prior
  if (!p || !enough(r) || p.items < LIMITS.items || p.citations < LIMITS.priorCitations) return null
  const now = r.citations / r.items, before = p.citations / p.items, ratio = now / before / usual.change
  if (before < LIMITS.priorPci || ratio <= LIMITS.rise) return null
  const relative = x => Math.max(x.squares / x.items - (x.citations / x.items) ** 2, 0) / x.items / (x.citations / x.items) ** 2
  if (Math.log(ratio) <= LIMITS.z * Math.sqrt(relative(r) + relative(p))) return null
  // What each origin would give had it only followed the number of items and the category, as in the ratio above.
  const scale = r.items / p.items * usual.change, extra = r.citations - p.citations * scale, part = (a, b) => (a - (b ?? 0) * scale) / extra
  const top = (r.sources ?? []).reduce((best, s) => (!best || part(s.citations, s.prior) > part(best.citations, best.prior) ? s : best), null), seen = x => (x?.works ? x.works_with_references / x.works : null)
  const appeared = (a, b) => a != null && b != null && a - b > LIMITS.referencesChange
  const origins = [
    { origin: 'self_citation', share: part(r.self, p.self), data: appeared(seen(r), seen(p)) },
    { origin: 'one_source', share: top ? part(top.citations, top.prior) : 0, data: appeared(top?.references, top?.references_before) },
    { origin: 'few_citing_works', share: part(r.bulk, p.bulk), data: false },
    { origin: 'one_item', share: r.top_item / extra, data: false },
  ].filter(o => o.share >= LIMITS.driver)
  const found = origins[0]
  return { ratio, origin: found?.data ? 'references_became_visible' : found?.origin ?? 'broad', share: found?.share ?? null }
}
const NARROW = new Set(['self_citation', 'one_source', 'few_citing_works'])

/**
 * @param {object} r - evidence of one journal and year, see evidenceSql in flows-sql.mjs; publisher, title and country are not part of it
 * @param {Map} usual - usualByCategory of the same year
 * @returns {{ status: 'NOT_ASSESSED'|'NO_SIGNAL'|'RISK_FLAG', priority: 'high'|'normal'|null, reasons: string[], signals: object[], rise: object|null }}
 *   `reasons`: why it was not assessed, or which part could not be seen or needs a look at the data first
 */
export function assess(r, usual) {
  if (!enough(r)) return { status: 'NOT_ASSESSED', priority: null, reasons: [r.items < LIMITS.items ? 'few_items' : 'few_citations'], signals: [], rise: null }
  const u = usual.get(r.category ?? null) ?? usual.get(null), rise = riseOf(r, u)
  const self = selfSignal(r, u)
  const signals = [self, ...sourceSignals(r), rise && NARROW.has(rise.origin) ? { signal: 'sudden_rise', ...rise } : null].filter(Boolean)
  const reasons = [
    // Silence about self-citation is not a clean result when the journal's reference lists are missing.
    !self && !referencesSeen(r) && 'self_citation_not_observable',
    r.one_source / r.citations >= LIMITS.oneSource && 'citations_from_one_database',
  ].filter(Boolean)
  // Which to read first, not how grave it is.
  const high = signals.some(s => s.window_focused) || new Set(signals.map(s => ('source' in s ? 'source' : s.signal))).size > 1
  return { status: signals.length ? 'RISK_FLAG' : 'NO_SIGNAL', priority: signals.length ? (high ? 'high' : 'normal') : null, reasons, signals, rise }
}
