/**
 * PCI, PCS and PNCI computed from citation relations (posi-data CITATION-INDICATORS-2.0-SPEC.md). Shadow versions: the
 * published indicators stay in pci.mjs, pcs.mjs and pnci.mjs, and nothing published reads this folder.
 */
import { ELIGIBLE_TYPES } from '../graph/union-sql.mjs'

export const PCI_SHADOW_VERSION = 'PCI-2.0-shadow.3'
export const PCS_SHADOW_VERSION = 'PCS-2.0-shadow.3'
export const PNCI_SHADOW_VERSION = 'PNCI-2.0-shadow.3'

/**
 * PJR-SPEC.md § 5 counts data articles. OpenAlex had no type for data and software papers when ELIGIBLE_TYPES was
 * written and called them articles; without them the journals that publish nothing else would seem empty.
 */
export const ITEM_TYPES = Object.freeze([...ELIGIBLE_TYPES, 'data-paper', 'software-paper'])
/** Papers the published rule does not name and that are not counted. A serial made mostly of them gets no value. */
export const OTHER_PAPER_TYPES = Object.freeze(['conference-paper', 'preprint', 'book-chapter'])

/** Publication years of the cited items and years of the citing works, both ends included, for metric year Y. */
export const WINDOWS = Object.freeze({
  pci: y => ({ items: [y - 2, y - 1], citing: [y, y] }),
  pci_5yr: y => ({ items: [y - 5, y - 1], citing: [y, y] }),
  pcs: y => ({ items: [y - 3, y], citing: [y - 3, y] }),
  // Four complete years as in PNCI-1.0. The metric year itself is left out: its items had no full year to be cited in.
  pnci: y => ({ items: [y - 4, y - 1], citing: [y - 4, y] }),
})

/** A comparison group is used on its own from this many items, as in PNCI-1.0. */
export const MIN_GROUP_ITEMS = 50
/** Journals below this share of observable items are not part of the comparison group, as in PNCI-1.0. */
export const BASELINE_COVERAGE = 0.9

/** Candidate limits. The item limits are those of the Citation Ranking (evaluation.mjs). */
export const LIMITS = Object.freeze({ standardItems: 20, minimumItems: 10, standardCoverage: 0.9, minimumCoverage: 0.75, inventory: 0.9, minimumInventory: 0.5, oneSource: 0.8, oneSourceFrom: 20, unresolved: 0.1, normalized: 0.9 })

/**
 * How far a value can be relied on. Says nothing about the journal. "Verified" is never given here: it needs a person.
 * @param {{ items: number, observable: number, unresolved: number, normalized?: number, other_papers?: number, doi_citations?: number, doi_citations_openalex_only?: number }} r
 *   `other_papers`: papers of OTHER_PAPER_TYPES in the window; `doi_citations`: citations to items whose identifier both sources can match
 * @param {number|null} inventory - share of the DOIs Crossref counts that the inventory holds; null when not checked
 * @returns {{ status: 'STANDARD'|'PROVISIONAL'|'INSUFFICIENT_DATA'|'NOT_APPLICABLE', reasons: string[] }}
 */
export function reliability(r, inventory = null) {
  if (!r.items) return { status: 'NOT_APPLICABLE', reasons: ['no_eligible_items'] }
  if (r.other_papers > r.items) return { status: 'NOT_APPLICABLE', reasons: ['mostly_other_paper_types'] }
  const coverage = r.observable / r.items
  const insufficient = [
    r.items < LIMITS.minimumItems && 'few_items',
    coverage < LIMITS.minimumCoverage && 'citations_not_observable',
    inventory != null && inventory < LIMITS.minimumInventory && 'inventory_incomplete',
    r.normalized === 0 && 'no_comparison_group',
  ].filter(Boolean)
  if (insufficient.length) return { status: 'INSUFFICIENT_DATA', reasons: insufficient }
  const provisional = [
    r.items < LIMITS.standardItems && 'few_items',
    coverage < LIMITS.standardCoverage && 'citations_partly_observable',
    inventory != null && inventory < LIMITS.inventory && 'inventory_incomplete',
    r.unresolved / r.items > LIMITS.unresolved && 'unresolved_items',
    // Citations of a book land on its review, and those of one journal's article on its namesake, when only the title is matched.
    r.doi_citations >= LIMITS.oneSourceFrom && r.doi_citations_openalex_only / r.doi_citations >= LIMITS.oneSource && 'citations_from_one_source',
    r.normalized != null && r.normalized / r.items < LIMITS.normalized && 'items_without_subject',
  ].filter(Boolean)
  return provisional.length ? { status: 'PROVISIONAL', reasons: provisional } : { status: 'STANDARD', reasons: [] }
}

/** Only these states carry a value; the counts stay visible for the others. */
export const hasValue = status => status === 'STANDARD' || status === 'PROVISIONAL'

/**
 * 95% interval of a mean of n items, on the log scale, so that it stays above 0. It shows how much the mean depends on
 * which items happen to be in the window; it is not an error of the citation data.
 */
export function meanInterval(mean, sd, n) {
  if (!(n > 1) || !(mean > 0) || sd == null) return null
  const f = Math.exp(1.96 * sd / Math.sqrt(n) / mean)
  return [mean / f, mean * f]
}
