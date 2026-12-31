/**
 * The register in the citation graph (posi-data WORK-UPDATES-1.0-SPEC.md § 6). Pure functions, no I/O.
 *
 * `known` is a relation (doi, back, back_on, notice): works taken back with the first day they can have been, and
 * publications that are only a notice about another work. It replaces OpenAlex's retraction flag altogether.
 */
import { countsSql } from './policy.mjs'

/** The type given to a notice. It is in no list of items or citing works, so it leaves both sides. */
export const NOTICE_TYPE = 'notice'

export const journalWorksSql = (journalWorks, known) => `
SELECT k.* REPLACE (coalesce(r.back, false) AS retracted, CASE WHEN r.notice THEN '${NOTICE_TYPE}' ELSE k.ty END AS ty, k.eligible AND NOT coalesce(r.notice, false) AS eligible), r.back_on
FROM ${journalWorks} k LEFT JOIN ${known} r ON r.doi = k.doi`

/** Works whose citations or references may count differently: flagged before, taken back now, or a notice. */
export const touchedSql = (before, after) => `
SELECT w, b.eligible AND NOT b.retracted AS counted, a.retracted AS back, a.back_on FROM ${before} b JOIN ${after} a USING (w) WHERE b.retracted OR a.retracted OR a.eligible <> b.eligible`

/**
 * Changes to the citations of each work by citing year: nj and nj_self as in workCitationsSql() of src/graph/, and
 * `after_back`, the citations left out because the cited work had been taken back. `works`: the journal works after the change.
 */
export const changesSql = (edges, touched, works) => `
WITH e AS (SELECT cited, citing, y FROM ${edges} WHERE NOT rec AND (cited IN (SELECT w FROM ${touched} WHERE back) OR citing IN (SELECT w FROM ${touched}))),
x AS (SELECT e.cited AS w, e.y AS cy, a.j = b.j AS own, coalesce(g.counted, b.eligible) AS was, b.eligible AND NOT b.retracted AS stands,
    b.eligible AND ${countsSql({ citingBack: 'b.retracted', citedBack: 'a.retracted', backOn: 'a.back_on', citedOn: 'b.d' })} AS now
  FROM e JOIN ${works} a ON a.w = e.cited JOIN ${works} b ON b.w = e.citing LEFT JOIN ${touched} g ON g.w = e.citing)
SELECT w, cy, sum(now::INTEGER - was::INTEGER)::INTEGER AS nj, sum((now::INTEGER - was::INTEGER) * own::INTEGER)::INTEGER AS nj_self, count(*) FILTER (stands AND NOT now)::INTEGER AS after_back
FROM x GROUP BY ALL`

export const workCitationsSql = (workCitations, changes) => `
SELECT c.* REPLACE ((c.nj::INTEGER + coalesce(d.nj, 0))::UINTEGER AS nj, (c.nj_self::INTEGER + coalesce(d.nj_self, 0))::UINTEGER AS nj_self), coalesce(d.after_back, 0)::UINTEGER AS nj_after_back
FROM ${workCitations} c LEFT JOIN ${changes} d USING (w, cy)`
