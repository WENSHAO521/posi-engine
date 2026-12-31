/**
 * SQL that turns the extracts into one citation graph. Every relation is one row however many sources report it; the
 * sources are kept as bits. Totals are never added. Pure functions, no I/O.
 *
 * Works are named by their OpenAlex number. Two numbers are one work when they carry the same DOI;
 * `canon` maps the number left out to the one kept, a journal's record first.
 */
import { isOpenAlexTypeCitable, OPENALEX_TYPE_TO_DOCUMENT_TYPE } from '../openalex-document-type.mjs'

export const GRAPH_VERSION = 'GRAPH-0.1'
export const EDGE_SOURCES = Object.freeze({ openalex_snapshot: 1, opencitations: 2 })

/** The document types the published rules count, so that the graph and the metrics cannot disagree. */
export const ELIGIBLE_TYPES = Object.freeze(Object.keys(OPENALEX_TYPE_TO_DOCUMENT_TYPE).filter(isOpenAlexTypeCitable))
export const eligibleSql = (a = '') => `(${a}ty IN (${ELIGIBLE_TYPES.map(t => `'${t}'`).join(', ')}) AND NOT ${a}paratext)`

/** Work numbers left out because another number carries the same DOI: w -> c, the journal's own record first, then the lowest number. */
export const doiDuplicatesSql = keys => `
SELECT w, c FROM (
  SELECT w, first_value(w) OVER (PARTITION BY doi_h ORDER BY s_primary DESC, in_journal DESC, w) AS c
  FROM ${keys} WHERE doi_h IN (SELECT doi_h FROM ${keys} WHERE doi_h IS NOT NULL GROUP BY doi_h HAVING count(*) > 1)
) WHERE w <> c`

/**
 * OMID -> work: by DOI, else by the OpenAlex number the OpenCitations record gives, when the snapshot still holds it.
 * A record that leads to several works is given the lowest number found by DOI; `works` says how many there were.
 */
export const omidMapSql = (ids, keys, canon) => `
WITH hit AS (
  SELECT i.omid, k.w, 1 AS via FROM ${ids} i JOIN ${keys} k ON k.w = i.w
  UNION ALL SELECT i.omid, k.w, 0 AS via FROM ${ids} i JOIN ${keys} k ON k.doi_h = i.doi_h WHERE i.doi_h IS NOT NULL
), kept AS (SELECT DISTINCT h.omid, coalesce(c.c, h.w) AS w, via FROM hit h LEFT JOIN ${canon} c ON c.w = h.w)
SELECT omid, arg_min(w, via * 1e12 + w) AS w, count(DISTINCT w) AS works FROM kept GROUP BY omid`

/** Relations of one source with every work under its kept number; a relation that became a loop is dropped. */
export const canonEdgesSql = (edges, canon) => `
SELECT coalesce(a.c, e.citing) AS citing, coalesce(b.c, e.cited) AS cited, e.y
FROM ${edges} e LEFT JOIN ${canon} a ON a.w = e.citing LEFT JOIN ${canon} b ON b.w = e.cited
WHERE coalesce(a.c, e.citing) <> coalesce(b.c, e.cited)`

/** One bucket of the union. `y` is the citing work's year in OpenAlex, whichever source reports the relation. */
export const unionSql = (openalex, opencitations) => `
SELECT cited, citing, max(y) AS y, bit_or(src)::UTINYINT AS src FROM (
  SELECT cited, citing, y, ${EDGE_SOURCES.openalex_snapshot} AS src FROM ${openalex}
  UNION ALL SELECT cited, citing, y, ${EDGE_SOURCES.opencitations} AS src FROM ${opencitations}
) GROUP BY cited, citing`

/**
 * Citations of each work published in a journal, by citing year. `n` counts every citing work; `nj` only eligible
 * works in journals that are not retracted; `nj_self` those of `nj` from the same journal.
 */
export const workCitationsSql = (edges, citing, cited) => `
SELECT e.cited AS w, e.y AS cy, count(*)::UINTEGER AS n,
  count(*) FILTER (e.src = 1)::UINTEGER AS n_openalex_only, count(*) FILTER (e.src = 2)::UINTEGER AS n_opencitations_only,
  count(*) FILTER (g.countable)::UINTEGER AS nj, count(*) FILTER (g.countable AND g.j = t.j)::UINTEGER AS nj_self,
  count(*) FILTER (g.retracted)::UINTEGER AS n_from_retracted
FROM ${edges} e JOIN ${cited} t ON t.w = e.cited LEFT JOIN ${citing} g ON g.w = e.citing
GROUP BY e.cited, e.y ORDER BY w, cy`
