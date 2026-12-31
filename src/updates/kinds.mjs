/**
 * What can happen to a work after it is published, and what each event means for its status and for citation counts
 * (posi-data/WORK-UPDATES-1.0-SPEC.md, which carries out PJR-SPEC.md § 7). Pure functions, no I/O.
 */
export const REGISTER_VERSION = 'WORK-UPDATES-1.0'

export const UPDATE_KINDS = Object.freeze(['retraction', 'withdrawal', 'removal', 'partial_retraction', 'expression_of_concern', 'superseded', 'correction', 'reinstatement'])

// `superseded`: withdrawn because it is out of date or a later version took its place. Nothing in it was called wrong.
/** Kinds that take the whole work back. Citations to and from it stop counting (PJR-SPEC.md § 7). */
export const TAKEN_BACK = Object.freeze(['retraction', 'withdrawal', 'removal'])
/** The statuses such a work has in the register. */
export const TAKEN_BACK_STATUSES = Object.freeze(['retracted', 'withdrawn'])

/**
 * Crossref's update types. Members write them by hand, so misspellings occur; each one seen is listed, none is
 * guessed. New versions and editions are version relations and belong to work identity, not to this register.
 */
const CROSSREF_KINDS = {
  retraction: 'retraction', retration: 'retraction', retracion: 'retraction', withdrawal: 'withdrawal', removal: 'removal',
  partial_retraction: 'partial_retraction', expression_of_concern: 'expression_of_concern', 'expression-of-concern': 'expression_of_concern',
  correction: 'correction', corrected: 'correction', 'corrected-article': 'correction', erratum: 'correction', err: 'correction', corrigendum: 'correction',
  addendum: 'correction', clarification: 'correction',
}
export const CROSSREF_STATUS_TYPES = Object.freeze(Object.keys(CROSSREF_KINDS).filter(t => CROSSREF_KINDS[t] !== 'correction'))
export const CROSSREF_CORRECTION_TYPES = Object.freeze(Object.keys(CROSSREF_KINDS).filter(t => CROSSREF_KINDS[t] === 'correction'))
export const crossrefKind = type => CROSSREF_KINDS[String(type ?? '').toLowerCase()] ?? null

const RETRACTION_WATCH_KINDS = { retraction: 'retraction', 'expression of concern': 'expression_of_concern', correction: 'correction', reinstatement: 'reinstatement' }
export const retractionWatchKind = nature => RETRACTION_WATCH_KINDS[String(nature ?? '').trim().toLowerCase()] ?? null

const PUBMED_KINDS = { 'retraction of': 'retraction', 'partial retraction of': 'partial_retraction', 'expression of concern for': 'expression_of_concern', 'erratum for': 'correction' }
export const pubmedKind = reftype => PUBMED_KINDS[String(reftype ?? '').trim().toLowerCase()] ?? null
