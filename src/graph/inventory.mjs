/** Crossref /journals item -> { issns, years: { "2024": n } }; null when it has no ISSN. */
export function fromCrossrefJournalYears(j) {
  const issns = [...new Set([...(j.ISSN ?? []), ...(j['issn-type'] ?? []).map(t => t.value)])].sort()
  return issns.length ? { issns, years: Object.fromEntries(j.breakdowns?.['dois-by-issued-year'] ?? []) } : null
}

/**
 * OpenAlex journal sources -> journals of the corpus. The journal number is the source number of its corpus entry, so
 * several sources of one journal share it.
 * @param {{ s: number, title: string, issn_l: string|null, issns: string[] }[]} sources
 * @param {{ posi_id: string, openalex_source_id: string|null, issns: string[] }[]} corpus
 */
export function linkSources(sources, corpus) {
  const byId = new Map(), byIssn = new Map()
  for (const r of corpus) {
    if (r.openalex_source_id) byId.set(Number(r.openalex_source_id.slice(1)), r)
    for (const i of new Set([r.issn_l, ...(r.issns ?? [])].filter(Boolean))) byIssn.set(i, byIssn.has(i) && byIssn.get(i) !== r ? null : r)
  }
  const number = new Map()
  const summary = { sources: sources.length, corpus_id: 0, issn: 0, several_journals: 0, outside_corpus: 0 }
  const rows = sources.map(x => {
    let entry = byId.get(x.s), rule = 'corpus_id'
    if (!entry) {
      const issns = [...new Set([x.issn_l, ...x.issns].filter(Boolean))].filter(i => byIssn.has(i))
      const hits = [...new Set(issns.map(i => byIssn.get(i)))]
      // An ISSN that two entries claim says nothing about which one this source is.
      if (hits.length === 1 && hits[0]) { entry = hits[0]; rule = 'issn' } else rule = hits.length ? 'several_journals' : 'outside_corpus'
    }
    summary[rule]++
    if (entry && !number.has(entry)) number.set(entry, entry.openalex_source_id ? Number(entry.openalex_source_id.slice(1)) : x.s)
    return { s: x.s, j: entry ? number.get(entry) : x.s, corpus_id: entry?.posi_id ?? null, title: x.title, issn_l: x.issn_l, rule }
  })
  return { rows, summary }
}

/**
 * SQL for the publication inventory: every work a source places in a journal, one row each, and the counts by journal
 * and year. Nothing is left out silently: what does not count is counted under its own name.
 *
 * identity    'doi'         has a DOI
 *             'registry'    no DOI, listed by PubMed, DOAJ or another registry
 *             'described'   neither, but title, first author, year and first page are known (what WORK-MATCH-0.1 needs)
 *             'unresolved'  cannot be told apart from another work with confidence
 * duplicate   same journal, year and title as an earlier row, and the same first page or first author; waits for a check
 */
export const INVENTORY_VERSION = 'INVENTORY-0.1'

export const journalWorksSql = (works, canon, journals, eligible) => `
WITH v AS (
  SELECT k.*, j.j, ${eligible} AS eligible,
    CASE WHEN doi IS NOT NULL THEN 'doi' WHEN reg <> 0 THEN 'registry'
      WHEN title_h IS NOT NULL AND has_author AND y IS NOT NULL AND fp IS NOT NULL THEN 'described' ELSE 'unresolved' END AS identity
  FROM ${works} k JOIN ${journals} j ON j.s = k.s ANTI JOIN ${canon} c ON c.w = k.w
)
SELECT w, j, s, y, d, ty, eligible, identity, doi, reg, retracted, xpac, s_primary, vol, iss, fp, lang, subfield, refs,
  title_h IS NOT NULL AS has_title, has_author,
  eligible AND title_h IS NOT NULL AND (
    (fp IS NOT NULL AND row_number() OVER (PARTITION BY j, y, title_h, fp, eligible ORDER BY doi IS NULL, w) > 1)
    OR (a1 IS NOT NULL AND row_number() OVER (PARTITION BY j, y, title_h, a1, eligible ORDER BY doi IS NULL, w) > 1)) AS duplicate
FROM v`

export const inventorySql = journalWorks => `
SELECT j, y, count(*)::UINTEGER AS total, count(*) FILTER (eligible)::UINTEGER AS eligible,
  count(*) FILTER (eligible AND reg <> 0)::UINTEGER AS verified,
  count(*) FILTER (eligible AND doi IS NOT NULL)::UINTEGER AS doi,
  count(*) FILTER (eligible AND doi IS NOT NULL AND reg & 1 <> 0)::UINTEGER AS crossref_doi,
  count(*) FILTER (eligible AND doi IS NOT NULL AND reg & 1 = 0)::UINTEGER AS other_doi,
  count(*) FILTER (eligible AND doi IS NULL)::UINTEGER AS no_doi,
  count(*) FILTER (eligible AND identity = 'unresolved')::UINTEGER AS unresolved,
  count(*) FILTER (duplicate)::UINTEGER AS suspected_duplicates,
  count(*) FILTER (eligible AND retracted)::UINTEGER AS retracted,
  count(*) FILTER (eligible AND NOT s_primary)::UINTEGER AS held_elsewhere,
  count(*) FILTER (eligible AND subfield IS NOT NULL)::UINTEGER AS with_subject,
  count(*) FILTER (eligible AND refs > 0)::UINTEGER AS with_references,
  count(*) FILTER (eligible AND has_title AND has_author AND lang IS NOT NULL AND (vol IS NOT NULL OR iss IS NOT NULL) AND fp IS NOT NULL)::UINTEGER AS complete_metadata,
  count(*) FILTER (reg & 1 <> 0)::UINTEGER AS crossref_records,
  histogram(ty) AS types
FROM ${journalWorks} GROUP BY j, y`
