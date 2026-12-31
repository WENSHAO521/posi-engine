/**
 * AJR 2.0, shadow: definitions (posi-data AJR-2.0-SPEC.md). The ratings in force stay in ajr-early-stage.mjs,
 * ajr-mature.mjs and lifecycle.mjs, and nothing published reads this folder.
 */
export const AJR_E2_VERSION = 'AJR-E-2.0-shadow.2'
export const AJR_M2_VERSION = 'AJR-M-2.0-shadow.2'
export const LIFECYCLE2_VERSION = 'LIFECYCLE-2.0-shadow.2'

/**
 * Statements read on the journal's site: PQF 2.0 criteria. `e` and `m` are the points the same item has in AJR-E-1.2
 * and AJR-M-1.2; where an item of AJR-M-1.2 bundles several criteria its points are shared equally. No new weight.
 */
const s = (id, part, e, m) => Object.freeze({ id, part, e, m })
export const STATEMENT_ITEMS = Object.freeze([
  s('PQF2-EG-1', 'governance', 2, 2),
  s('PQF2-EG-2', 'governance', 3, 2),
  s('PQF2-PR-1', 'governance', 4, 1.5),
  s('PQF2-PR-2', 'governance', 2, 1.5),
  s('PQF2-CA-1', 'governance', 2, 0.75),
  s('PQF2-PE-1', 'integrity', 3, 0.75),
  s('PQF2-CR-1', 'integrity', 3, 0.75),
  s('PQF2-RI-1', 'integrity', 2, 0.75),
  s('PQF2-AT-1', 'integrity', 2, 1),
  s('PQF2-CI-1', 'integrity', 2, 1),
  s('PQF2-RI-2', 'integrity', 1, 1),
  s('PQF2-DM-1', 'integrity', 1, 1),
  s('PQF2-AI-1', 'integrity', 1, 1),
  s('PQF2-FT-1', 'transparency', 2, 2),
  s('PQF2-CL-1', 'transparency', 2, 2),
  s('PQF2-CL-2', 'transparency', 1, 1),
  s('PQF2-PA-1', 'transparency', 1, 1),
  s('PQF2-PA-2', 'transparency', 1, 1),
  s('PQF2-AT-2', 'transparency', 1, 1),
  s('PQF2-FT-3', 'transparency', 1, 1),
  s('PQF2-MD-1', 'records', 2, 2),
  s('PQF2-DP-1', 'records', 2, 2),
])
/** Read from the publication inventory. The published frequency is scored for early-stage journals only, as in 1.2. */
export const STABILITY_ITEMS = Object.freeze([
  s('PQF2-RG-1', 'stability', 2, 0),
  s('schedule', 'stability', 5, 3),
  s('continuity', 'stability', 3, 4),
  s('evenness', 'stability', 0, 4),
])
export const ITEMS = Object.freeze([...STATEMENT_ITEMS, ...STABILITY_ITEMS])
export const PARTS = Object.freeze(['governance', 'integrity', 'transparency', 'records', 'stability'])

/** Points of 100 for citation in AJR-M, as in AJR-M-1.2, now for one indicator (PNCI). The other parts share the rest. */
export const CITATION_SHARE = 35

/** Fields where research on people or animals is usual. Elsewhere PQF2-RI-2 does not apply. */
export const HUMAN_ANIMAL_FIELDS = /^(P3(\.|$)|P1\.06|P2\.06|P4\.0[23]|P5\.01)/

/** Months between issues; a frequency that is not here (continuous, irregular) promises no schedule. */
export const FREQUENCY_MONTHS = Object.freeze({ annual: 12, biannual: 6, 'semi-annual': 6, semiannual: 6, triannual: 4, quarterly: 3, bimonthly: 2, monthly: 1 })
const NO_SCHEDULE = ['continuous', 'irregular']
/** @returns {number|'none'|null} months, 'none' when no schedule is promised, null when the record does not say */
export function frequencyMonths(frequency) {
  const f = (frequency ?? '').trim().toLowerCase()
  return FREQUENCY_MONTHS[f] ?? (NO_SCHEDULE.includes(f) ? 'none' : null)
}

/** Settled weight over applicable weight: the limits of EC-1.1. */
export const COVERAGE = Object.freeze({ standard: 80, provisional: 60 })
/** Items an early-stage journal needs before it is scored, and below which the result says so. */
export const EARLY = Object.freeze({ minimumItems: 10, smallItems: 20, shortHistoryMonths: 24 })
/**
 * Share of findings that were wrong when PQF 2.0 was checked by hand: 20 of 160 "found", 5 of 39 "nothing found"
 * (posi-data audits/next-generation-phase-3a-2026-12). Both are close to one in eight.
 */
export const FINDING_ERROR = 0.126

/** Gaps in the output are believed only when Crossref confirms the inventory: this share of its DOIs held, and of items with a Crossref DOI. */
export const INVENTORY_CONFIRMED = 0.9

/** AJR-M from 60 months, once the data allow it (LIFECYCLE-2.0). `stay` is lower than `enter`, so journals do not swing. */
export const STAGE = Object.freeze({
  observationMonths: 12, matureMonths: 60, unobservedMonths: 24, windowYears: 5,
  enter: Object.freeze({ items: 30, activeYears: 5 }), stay: Object.freeze({ items: 20, activeYears: 4 }),
})
