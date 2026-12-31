/**
 * Data quality of the inventory and the graph. It says how much of a journal's work can be seen, not how good the
 * journal is. Every ratio is published with its numerator and denominator. Pure functions, no I/O.
 */
import { OBSERVATION_STATES } from '../observation.mjs'

export const QUALITY_VERSION = 'QUALITY-0.1'

/**
 * State of one work's citation count. Zero is only stated for a work that both sources can name: without a DOI a work
 * is missing from OpenCitations and found by OpenAlex only when a reference could be matched by its text.
 */
export const workStateSql = `CASE
  WHEN NOT eligible THEN 'NOT_APPLICABLE'
  WHEN y IS NULL THEN 'INSUFFICIENT_DATA'
  WHEN duplicate THEN 'PENDING_VERIFICATION'
  WHEN n > 0 THEN 'OBSERVED_POSITIVE'
  WHEN identity = 'unresolved' THEN 'UNRESOLVED_IDENTITY'
  WHEN doi IS NULL THEN 'NOT_OBSERVABLE'
  ELSE 'OBSERVED_ZERO' END`

/** Journal works with their citations up to and including `until`. */
export const worksWithCitationsSql = (journalWorks, workCitations, until) => `
SELECT k.*, coalesce(c.n, 0) AS n, coalesce(c.nj, 0) AS nj, coalesce(c.nj_self, 0) AS nj_self, coalesce(c.both, 0) AS n_both
FROM ${journalWorks} k LEFT JOIN (
  SELECT w, sum(n)::BIGINT AS n, sum(nj)::BIGINT AS nj, sum(nj_self)::BIGINT AS nj_self, sum(n - n_openalex_only - n_opencitations_only)::BIGINT AS both
  FROM ${workCitations} WHERE cy <= ${until} GROUP BY w
) c ON c.w = k.w`

/** One row per journal for works published in the years given. */
export const journalQualitySql = (works, from, until) => `
SELECT j, count(*) FILTER (eligible) AS eligible,
  ${OBSERVATION_STATES.filter(s => s !== 'NOT_INDEXED' && s !== 'SOURCE_UNAVAILABLE').map(s => `count(*) FILTER (state = '${s}') AS ${s.toLowerCase()}`).join(',\n  ')},
  count(*) FILTER (eligible AND identity <> 'unresolved') AS identified,
  count(*) FILTER (eligible AND doi IS NOT NULL) AS doi,
  count(*) FILTER (eligible AND doi IS NOT NULL AND reg & 1 <> 0) AS crossref_doi,
  count(*) FILTER (eligible AND doi IS NOT NULL AND reg & 1 = 0) AS other_doi,
  count(*) FILTER (eligible AND doi IS NULL) AS no_doi,
  count(*) FILTER (eligible AND subfield IS NOT NULL) AS with_subject,
  count(*) FILTER (eligible AND refs > 0) AS with_references,
  count(*) FILTER (eligible AND has_title AND has_author AND lang IS NOT NULL AND (vol IS NOT NULL OR iss IS NOT NULL) AND fp IS NOT NULL) AS complete_metadata,
  count(*) FILTER (reg & 1 <> 0) AS crossref_records,
  coalesce(sum(n) FILTER (eligible), 0)::BIGINT AS citations, coalesce(sum(n_both) FILTER (eligible), 0)::BIGINT AS citations_two_sources,
  coalesce(sum(nj) FILTER (eligible), 0)::BIGINT AS journal_citations, coalesce(sum(nj_self) FILTER (eligible), 0)::BIGINT AS journal_self_citations
FROM ${works} WHERE y BETWEEN ${from} AND ${until} GROUP BY j`

/**
 * How many works share each count of citations: what PNCI and its confidence intervals are computed from. The state is
 * kept, because a count of 0 is a measured zero only where the state is OBSERVED_ZERO.
 */
export const distributionSql = (works, from, until) => `
SELECT j, y, ty, subfield, state, n, nj, count(*)::UINTEGER AS works FROM ${works}
WHERE eligible AND NOT duplicate AND y BETWEEN ${from} AND ${until} GROUP BY ALL ORDER BY ALL`

/** Candidate bands of the brief, still to be tested against real use. They label coverage and decide nothing. */
export function coverageBand(ratio) {
  if (ratio == null) return null
  return ratio >= 0.9 ? 'high' : ratio >= 0.75 ? 'standard' : ratio >= 0.5 ? 'limited' : 'insufficient'
}

const ratio = (of, all) => ({ of, all, ratio: all > 0 ? of / all : null })

/**
 * @param {object|null} row - of journalQualitySql; null when no source places a work in the journal
 * @param {{ expected: number }|null} crossref - DOIs Crossref counts for the same journal and years; null when it holds
 *   no such journal, undefined when it was not asked or did not answer
 * @param {boolean} listed - whether the inventory holds works of the journal in any year
 */
export function journalQuality(row, crossref, listed = !!row) {
  const inventory = crossref === undefined ? { state: 'SOURCE_UNAVAILABLE' } : crossref === null ? { state: 'NOT_INDEXED' }
    : crossref.expected === 0 ? { state: 'OBSERVED_ZERO', of: 0, all: 0, ratio: null }
      // Crossref also counts issue and cover records, so a ratio below 1 is a sign to look, not a count of missing works.
      : { state: 'OBSERVED_POSITIVE', ...ratio(row?.crossref_records ?? 0, crossref.expected) }
  // Nothing published in these years is not the same as unknown to the sources.
  if (!row) return { state: listed ? 'NOT_APPLICABLE' : 'NOT_INDEXED', eligible: null, inventory }
  const e = row.eligible
  if (!e) return { state: 'INSUFFICIENT_DATA', eligible: 0, inventory }
  const observable = row.observed_positive + row.observed_zero
  return {
    state: observable === 0 ? 'NOT_OBSERVABLE' : row.citations > 0 ? 'OBSERVED_POSITIVE' : 'OBSERVED_ZERO',
    eligible: e, inventory,
    identity: ratio(row.identified, e), citation_observability: ratio(observable, e), band: coverageBand(observable / e),
    doi: ratio(row.doi, e), crossref_doi: ratio(row.crossref_doi, e), other_doi: ratio(row.other_doi, e), no_doi: ratio(row.no_doi, e),
    subject: ratio(row.with_subject, e), references: ratio(row.with_references, e), metadata: ratio(row.complete_metadata, e),
    two_sources: ratio(row.citations_two_sources, row.citations), self_citation: ratio(row.journal_self_citations, row.journal_citations),
  }
}
