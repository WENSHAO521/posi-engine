/**
 * Which journals form the comparison population of a citation ranking, and why the others do not
 * (posi-data GLOBAL-BENCHMARK-1.0-SPEC.md). Shadow: the published ranking keeps the cohort rule of evaluation.mjs.
 *
 * The rules never see a citation count or an indicator value, nor who publishes a journal, where, or in what language.
 * Pure functions, no I/O.
 */
import { LIMITS } from '../indicators/definitions.mjs'
import { RANKING_THRESHOLDS } from '../evaluation.mjs'

export const BENCHMARK_VERSION = 'GLOBAL-BENCHMARK-1.0-shadow.1'

/**
 * Every reason a journal is left out, in the order the steps are taken. All that apply are recorded; the first one is
 * the step at which the journal leaves.
 */
export const EXCLUSIONS = Object.freeze([
  ['identity_conflict', 'identity', 'Its ISSNs belong to more than one registered journal.'],
  ['identity_shared', 'identity', 'It shares a registered journal with another entry.'],
  ['not_in_sources', 'publications', 'No source used places a publication in it.'],
  ['no_items_in_window', 'publications', 'No article, review, data paper or software paper in the window.'],
  ['mostly_other_paper_types', 'publications', 'More conference papers, preprints and book chapters than eligible items.'],
  ['too_few_items', 'data', `Fewer than ${LIMITS.minimumItems} eligible items in the window.`],
  ['citations_not_observable', 'data', `Citations can be observed for under ${LIMITS.minimumCoverage * 100}% of the items.`],
  ['inventory_incomplete', 'data', `Under ${LIMITS.minimumInventory * 100}% of the DOIs Crossref counts are in the inventory.`],
  ['no_comparison_group', 'data', 'No item has a usable group for expected citations.'],
  ['subject_unknown', 'subject', 'No subject could be derived from its publications.'],
  ['no_single_category', 'subject', 'No category holds 35% of its publications.'],
  ['subject_uncertain', 'subject', 'A leading category, but not at high confidence.'],
].map(([id, step, text]) => Object.freeze({ id, step, text })))

const ORDER = new Map(EXCLUSIONS.map((e, i) => [e.id, i])), stepOf = id => EXCLUSIONS[ORDER.get(id)].step

/** Reasons of reliability() (indicators/definitions.mjs) for which it gives no value. */
const FROM_RELIABILITY = Object.freeze({ no_eligible_items: 'no_items_in_window', mostly_other_paper_types: 'mostly_other_paper_types', few_items: 'too_few_items',
  citations_not_observable: 'citations_not_observable', inventory_incomplete: 'inventory_incomplete', no_comparison_group: 'no_comparison_group' })

/**
 * @param {object} j
 * @param {'registered'|'unregistered'|'conflict'|'shared'} j.identity - resolveCorpusIdentities()
 * @param {boolean} j.in_sources - a source used places at least one publication in the journal
 * @param {{ status: string, reasons: string[] }|null} j.reliability - of the ranking indicator; null when not in the sources
 * @param {number} j.publication_years - years of the window with an item that has a normalized value
 * @param {{ status: string, confidence: string|null, primary: string|null }} j.subject - classifyJournal()
 * @returns {{ active: boolean, evaluation_eligible: boolean, benchmark: 'standard'|'provisional'|null, category: string|null, left_at: string|null, exclusions: string[], provisional: string[] }}
 *   active               publishes eligible items in the window and is a journal of its own
 *   evaluation_eligible  the indicator can be stated for it
 *   benchmark            it counts in the comparison population of `category`
 */
export function benchmarkEligibility({ identity, in_sources, reliability, publication_years, subject }) {
  const out = new Set()
  if (identity === 'conflict') out.add('identity_conflict')
  if (identity === 'shared') out.add('identity_shared')
  const withheld = reliability && reliability.status !== 'STANDARD' && reliability.status !== 'PROVISIONAL'
  if (!in_sources || !reliability) out.add('not_in_sources')
  else if (withheld) for (const r of reliability.reasons) {
    if (!FROM_RELIABILITY[r]) throw new Error(`no exclusion is defined for the reliability reason "${r}"`)
    out.add(FROM_RELIABILITY[r])
  }
  if (subject.status === 'unclassified') out.add('subject_unknown')
  else if (subject.status !== 'classified') out.add('no_single_category')
  else if (subject.confidence !== 'high' && subject.confidence !== 'verified') out.add('subject_uncertain')

  const exclusions = [...out].sort((a, b) => ORDER.get(a) - ORDER.get(b))
  const lacks = steps => exclusions.some(id => steps.includes(stepOf(id)))
  const benchmark = !exclusions.length
  const provisional = !benchmark ? [] : [...reliability.reasons, ...(publication_years < RANKING_THRESHOLDS.officialPublicationYears ? ['one_publication_year'] : [])]
  return {
    active: !lacks(['identity', 'publications']), evaluation_eligible: !lacks(['identity', 'publications', 'data']),
    benchmark: benchmark ? (provisional.length ? 'provisional' : 'standard') : null, category: benchmark ? subject.primary : null,
    left_at: exclusions[0] ?? null, exclusions, provisional,
  }
}

/** What the size of a category's population allows (evaluation.mjs, POSI-EVAL-1.0 § 9). */
export function categoryUse(size) {
  if (size >= RANKING_THRESHOLDS.categoryOfficialZone) return 'rank_and_zone'
  if (size >= RANKING_THRESHOLDS.categoryProvisionalZone) return 'rank_and_provisional_zone'
  return size >= RANKING_THRESHOLDS.categoryQuartile ? 'rank_only' : 'not_ranked'
}

/** The rules as data, for the snapshot. */
export const criteria = () => ({
  method: BENCHMARK_VERSION,
  exclusions: EXCLUSIONS,
  subject_confidence: ['high', 'verified'],
  provisional: { items_under: LIMITS.standardItems, coverage_under: LIMITS.standardCoverage, inventory_under: LIMITS.inventory, unresolved_over: LIMITS.unresolved,
    one_source_from: LIMITS.oneSource, normalized_under: LIMITS.normalized, publication_years_under: RANKING_THRESHOLDS.officialPublicationYears },
  category_size: { rank: RANKING_THRESHOLDS.categoryQuartile, provisional_zone: RANKING_THRESHOLDS.categoryProvisionalZone, zone: RANKING_THRESHOLDS.categoryOfficialZone },
})
