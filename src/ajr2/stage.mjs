/**
 * LIFECYCLE-2.0: which AJR model fits a journal. Age alone does not decide; the reason is always given.
 *
 *   observation  under 12 months: no rating
 *   unobserved   the index holds nothing of the last 24 months: no rating. Often the index stops, not the journal
 *   early_stage  under 60 months: AJR-E
 *   transition   60 months or more, but the data cannot carry AJR-M yet: AJR-E
 *   mature       60 months or more and the citation window is filled and measured: AJR-M
 */
import { STAGE } from './definitions.mjs'

const MODEL = { early_stage: 'AJR-E', transition: 'AJR-E', mature: 'AJR-M' }

/**
 * @param {{ months: number|null, months_since_last: number|null, active_years: number, window_items: number, citation_measured: boolean }} j
 *   `active_years`: of the last five complete calendar years, those with an eligible item; `window_items`: eligible
 *   items in the four years PNCI looks at; `citation_measured`: PNCI has a value
 * @param {string|null} previous - stage at the last yearly check
 * @returns {{ stage: string, model: 'AJR-E'|'AJR-M'|null, reasons: string[] }}
 */
export function classifyStage(j, previous = null) {
  const as = (stage, reasons = []) => ({ stage, model: MODEL[stage] ?? null, reasons })
  if (j.months == null || j.months < 0) return as('unknown', ['no_publication_date'])
  if (j.months_since_last >= STAGE.unobservedMonths) return as('unobserved', ['no_recent_item_in_the_index'])
  if (j.months < STAGE.observationMonths) return as('observation', ['under_12_months'])
  if (j.months < STAGE.matureMonths) return as('early_stage')
  const need = previous === 'mature' ? STAGE.stay : STAGE.enter
  const missing = [
    j.active_years < need.activeYears && 'years_without_items',
    j.window_items < need.items && 'few_items',
    !j.citation_measured && 'citations_not_measured',
  ].filter(Boolean)
  return missing.length ? as('transition', missing) : as('mature')
}
