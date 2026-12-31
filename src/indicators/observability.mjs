/**
 * For which items "no citation found" may be read as zero (posi-data CITATION-INDICATORS-2.0-SPEC.md § 4).
 *
 * An item is observable when it has been seen cited, or when works with its kind of identifier are found cited about as
 * reliably as those at Crossref. That reliability is measured, by scripts/indicators/measure-recall.mjs, and one limit
 * holds for every kind. Who registers a DOI adds nothing to a value and takes nothing from it.
 */
import { LIMITS } from './definitions.mjs'

/** Agencies too small to be measured one by one are taken together as "other". */
export const DOI_CLASSES = Object.freeze({
  crossref: 'DOI registered at Crossref',
  datacite: 'DOI registered at DataCite',
  other: 'DOI registered at another agency (mEDRA, ISTIC, KISTI, CNKI, Airiti, JaLC and others)',
  unregistered: 'printed as a DOI, but doi.org does not know it',
  unknown: 'DOI that could not be looked up',
})
/** The class the others are compared with: the one with the most items. */
export const REFERENCE_CLASS = 'crossref'
/** A class is judged from at least this many citations, to items of at least this many journals. */
export const MIN_EVIDENCE = Object.freeze({ relations: 300, journals: 30 })

/** `reg` holds the registries OpenAlex finds the work in (bits 1 Crossref, 2 DataCite); `agency` is the answer of doi.org, null when not asked. */
export function doiClass({ doi, reg, agency }) {
  if (!doi) return null
  if (reg & 1) return 'crossref'
  if (reg & 2) return 'datacite'
  if (!agency || agency === 'unknown') return 'unknown'
  return { none: 'unregistered', Crossref: 'crossref', DataCite: 'datacite' }[agency] ?? 'other'
}
export const doiClassSql = ({ doi, reg, agency }) => `CASE WHEN ${doi} IS NULL THEN NULL WHEN ${reg} & 1 <> 0 THEN 'crossref' WHEN ${reg} & 2 <> 0 THEN 'datacite' WHEN coalesce(${agency}, 'unknown') = 'unknown' THEN 'unknown'
  WHEN ${agency} = 'none' THEN 'unregistered' WHEN ${agency} = 'Crossref' THEN 'crossref' WHEN ${agency} = 'DataCite' THEN 'datacite' ELSE 'other' END`

/**
 * The classes whose uncited items count as observed zeros.
 * @param {Record<string, { journals: number, relations: number, found: number, with_references: number, with_references_found: number }>} measured
 *   Citations known from an independent source whose citing article is in the inventory, and how many of them the graph
 *   has; then the same for citing articles whose reference list is known, where only the matching of the cited item can fail.
 * @returns {Record<string, { recall: number, recall_with_references: number, relative: number|null, observable: boolean, reason: string|null }>}
 */
export function observableClasses(measured) {
  const rates = c => ({ recall: c.found / c.relations, recall_with_references: c.with_references_found / c.with_references })
  const enough = c => c && c.relations >= MIN_EVIDENCE.relations && c.with_references >= MIN_EVIDENCE.relations && c.journals >= MIN_EVIDENCE.journals
  if (!enough(measured[REFERENCE_CLASS])) throw new Error(`too few citations measured for ${REFERENCE_CLASS}`)
  const base = measured[REFERENCE_CLASS], against = (c, hit, all) => c[hit] * base[all] / (c[all] * base[hit])
  return Object.fromEntries(Object.keys(DOI_CLASSES).map(k => {
    if (!enough(measured[k])) return [k, { relative: null, observable: false, reason: 'not_measured' }]
    const c = measured[k], r = rates(c), relative = Math.min(against(c, 'found', 'relations'), against(c, 'with_references_found', 'with_references'))
    return [k, { ...r, relative, observable: relative >= LIMITS.minimumCoverage, reason: relative >= LIMITS.minimumCoverage ? null : 'citations_missed' }]
  }))
}
