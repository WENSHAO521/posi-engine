/** SQL over the OpenCitations dumps: the Index (one row per citation, OMID to OMID) and Meta (which OMID is which work). Pure functions, no I/O. */
import { doiSql } from './openalex-sql.mjs'

/** br/06110243179 -> 6110243179. Every OMID number begins with the same zero, so the integer keeps it apart from all others. */
export const omidSql = col => `try_cast(regexp_extract(${col}, 'br/(0\\d+)', 1) AS BIGINT)`

const csv = (glob, columns) => `read_csv('${glob}', header = true, auto_detect = false, delim = ',', quote = '"', escape = '"', max_line_size = 20000000, columns = {${Object.entries(columns).map(([k, t]) => `'${k}': '${t}'`).join(', ')}})`

const INDEX = { id: 'VARCHAR', citing: 'VARCHAR', cited: 'VARCHAR', creation: 'VARCHAR', timespan: 'VARCHAR', journal_sc: 'VARCHAR', author_sc: 'VARCHAR' }

/** Citations the Index dates before `fromYear` are counted and left out; those without a date are kept, the citing work's own year decides later. */
export function indexBatchSql(glob) {
  return `
CREATE OR REPLACE TEMP TABLE batch AS
SELECT ${omidSql('citing')} AS citing, ${omidSql('cited')} AS cited, try_cast(left(creation, 4) AS SMALLINT) AS y FROM ${csv(glob, INDEX)}`
}
export const indexKeptSql = fromYear => `SELECT citing, cited, y FROM batch WHERE citing IS NOT NULL AND cited IS NOT NULL AND (y IS NULL OR y >= ${fromYear}) ORDER BY citing, cited`

/**
 * One row per OMID and external identifier of a work, from the first column of Meta ("doi:10.1/x openalex:W1 omid:br/06").
 * Read line by line, not as CSV: titles hold quotes and line breaks that a CSV reader stumbles over, the id column does not.
 */
export function metaIdsSql(path) {
  return `
WITH l AS (SELECT regexp_extract(line, '^(?:"([^"]*)"|([^,"]*)),', ['q', 'p']) AS f
  FROM read_csv('${path}', header = false, auto_detect = false, delim = '\x01', quote = '', escape = '', max_line_size = 20000000, ignore_errors = false, columns = {'line': 'VARCHAR'})
  WHERE contains(line, 'omid:br/')),
t AS (SELECT string_split(CASE WHEN f.q <> '' THEN f.q ELSE f.p END, ' ') AS ids FROM l),
p AS (SELECT ${omidSql("list_filter(ids, lambda x: starts_with(x, 'omid:'))[1]")} AS omid, ids FROM t),
k AS (SELECT omid, unnest(ids) AS id FROM p WHERE omid IS NOT NULL)
SELECT omid, try_cast(CASE WHEN starts_with(id, 'openalex:W') THEN substr(id, 11) END AS BIGINT) AS w,
  CASE WHEN starts_with(id, 'doi:') THEN hash(${doiSql('substr(id, 5)')}) END AS doi_h
FROM k WHERE starts_with(id, 'openalex:W') OR starts_with(id, 'doi:')`
}
