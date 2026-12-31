/** Journal-to-journal citation flows from the citation graph run (scripts/graph/). Pure functions, no I/O. */
import { ITEM_TYPES } from '../indicators/definitions.mjs'
import { countsSql } from '../updates/policy.mjs'

/** One work that gives a journal this many citations in one window is counted as a bulk source. */
export const BULK_FROM = 10

const types = ITEM_TYPES.map(t => `'${t}'`).join(', ')

/** Citing works as the shadow indicators count them: articles and reviews in journals, not retracted. */
export const citingSql = (journalWorks, [from, until]) => `
SELECT w, j, y, d FROM ${journalWorks} WHERE eligible AND NOT retracted AND y BETWEEN ${from} AND ${until}`

/** Citing works for which OpenAlex holds no reference, but which the graph has citing something, whatever its age or type. */
export const otherReferencesSql = (edges, journalWorks, [from, until]) => `
SELECT DISTINCT e.citing AS w FROM ${edges} e SEMI JOIN (${citingSql(journalWorks, [from, until])} AND coalesce(refs, 0) = 0) k ON k.w = e.citing`

/** Items as the shadow indicators count them, with the day a work was taken back. */
export const citedSql = (journalWorks, bucket, buckets) => `
SELECT w, j, y, doi IS NOT NULL AS doi, retracted, back_on FROM ${journalWorks} WHERE ty IN (${types}) AND NOT duplicate AND w % ${buckets} = ${bucket}`

/** One row per counted citation: citing work and journal (cw, cj, cy), cited item and journal (w, j, y), reported by OpenAlex alone (one). */
export const relationsSql = (edges, citing, cited) => `
SELECT e.citing AS cw, a.j AS cj, a.y AS cy, e.cited AS w, b.j, b.y, b.doi AND e.src = 1 AS one, b.doi
FROM ${edges} e JOIN ${citing} a ON a.w = e.citing JOIN ${cited} b ON b.w = e.cited WHERE NOT e.rec AND ${countsSql({ citingBack: 'false', citedBack: 'b.retracted', backOn: 'b.back_on', citedOn: 'a.d' })}`

/** What a journal receives by year and age of the item, from itself and from others, for items of any age. */
export const agesSql = relations => `
SELECT j, cy, least(greatest(cy - y, 0), 10)::TINYINT AS age, count(*) FILTER (cj = j)::BIGINT AS own, count(*) FILTER (cj <> j)::BIGINT AS others FROM ${relations} WHERE y IS NOT NULL GROUP BY ALL`

/** What a journal gives by year. */
export const givenSql = relations => `
SELECT cj, cy, count(*)::BIGINT AS given, count(*) FILTER (cj = j)::BIGINT AS own FROM ${relations} GROUP BY ALL`

/** Citations in the PCI window of year t: given in t to items of the two years before. */
export const IN_WINDOW = 'cy - y BETWEEN 1 AND 2'

/** Citations of a pair in one window with the works that give them, and the largest number one work gives. */
export const pairsSql = relations => `
SELECT j, cy AS t, cj, sum(n)::INTEGER AS n, count(*)::INTEGER AS works, max(n)::INTEGER AS most, sum(one)::INTEGER AS one, sum(n) FILTER (n >= ${BULK_FROM})::INTEGER AS bulk
FROM (SELECT j, cy, cj, cw, count(*) AS n, count(*) FILTER (one) AS one FROM ${relations} WHERE ${IN_WINDOW} GROUP BY ALL) GROUP BY ALL`

/** The most cited item of each journal and window, and the sum of squares that gives the variance over items. */
export const topItemsSql = relations => `
SELECT j, t, max(n)::INTEGER AS top_item, sum(n * n)::DOUBLE AS squares FROM (SELECT j, cy AS t, w, count(*) AS n FROM ${relations} WHERE ${IN_WINDOW} GROUP BY ALL) GROUP BY ALL`

/** Eligible items per window and the journal's own articles of the year, with those that have a reference in the graph. */
export const outputSql = (journalWorks, otherReferences, [from, until]) => `
WITH g AS (SELECT DISTINCT w FROM ${otherReferences}),
i AS (SELECT j, t, count(*)::INTEGER AS items FROM ${journalWorks}, (SELECT unnest(range(${from}, ${until + 1})) AS t) WHERE ty IN (${types}) AND NOT duplicate AND t - y BETWEEN 1 AND 2 GROUP BY ALL),
o AS (SELECT j, y AS t, count(*)::INTEGER AS works, count(*) FILTER (refs > 0 OR g.w IS NOT NULL)::INTEGER AS with_references
  FROM ${journalWorks} k LEFT JOIN g ON g.w = k.w WHERE eligible AND NOT retracted AND y BETWEEN ${from} AND ${until} GROUP BY ALL)
SELECT j, t, coalesce(items, 0) AS items, coalesce(works, 0) AS works, coalesce(with_references, 0) AS with_references FROM i FULL JOIN o USING (j, t)`

/** Citations of a pair to items of the last two and of the last four years, for the pairs named. */
export const focusSql = (relations, pairs) => `
SELECT j, t, cj, count(*) FILTER (cy - y <= 2)::INTEGER AS two, count(*)::INTEGER AS four FROM (SELECT *, cy AS t FROM ${relations} WHERE cy - y BETWEEN 1 AND 4) SEMI JOIN ${pairs} USING (j, t, cj) GROUP BY ALL`

/** One row per journal and window: what it received. */
export const receivedSql = (pairs, top, output) => `
SELECT o.j, o.t, o.items, o.works, o.with_references, coalesce(c, 0) AS c, coalesce(own, 0) AS own, coalesce(one, 0) AS one, coalesce(bulk, 0) AS bulk, coalesce(top_item, 0) AS top_item, coalesce(squares, 0) AS squares
FROM ${output} o LEFT JOIN (SELECT j, t, sum(n)::INTEGER AS c, sum(n) FILTER (cj = j)::INTEGER AS own, sum(one)::INTEGER AS one, sum(bulk)::INTEGER AS bulk FROM ${pairs} GROUP BY ALL) USING (j, t) LEFT JOIN ${top} USING (j, t)`

/**
 * The other journals that give a journal at least `share` of its citations and at least `least` citations, the largest first, with the share they
 * give to the rest of its category (`expected`) and what they gave it a year before.
 */
export const sourcesSql = (pairs, received, journals, { share, least }) => `
WITH p AS (SELECT p.*, u.cat FROM ${pairs} p JOIN ${journals} u USING (j) WHERE p.cj <> p.j),
k AS (SELECT cat, t, cj, sum(n) AS given FROM p WHERE cat IS NOT NULL GROUP BY ALL), a AS (SELECT cat, t, sum(n) AS given FROM p WHERE cat IS NOT NULL GROUP BY ALL)
SELECT p.j, p.t, p.cj, p.n, p.works, (k.given - p.n) / nullif(a.given - (r.c - r.own), 0)::DOUBLE AS expected, coalesce(b.n, 0) AS back, coalesce(d.c, 0) AS source_citations, coalesce(q.n, 0) AS prior,
  d.with_references / nullif(d.works, 0) AS refs, e.with_references / nullif(e.works, 0) AS refs_before
FROM p JOIN ${received} r USING (j, t) LEFT JOIN k ON k.cat = p.cat AND k.t = p.t AND k.cj = p.cj LEFT JOIN a ON a.cat = p.cat AND a.t = p.t
LEFT JOIN ${pairs} b ON b.j = p.cj AND b.cj = p.j AND b.t = p.t LEFT JOIN ${pairs} q ON q.j = p.j AND q.cj = p.cj AND q.t = p.t - 1
LEFT JOIN ${received} d ON d.j = p.cj AND d.t = p.t LEFT JOIN ${received} e ON e.j = p.cj AND e.t = p.t - 1
WHERE p.n >= ${least} AND p.n >= ${share} * r.c ORDER BY p.n DESC, p.cj`
