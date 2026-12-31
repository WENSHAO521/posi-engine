/** The indicators as SQL over the citation graph run (scripts/graph/). Pure functions, no I/O. */
import { doiClassSql } from './observability.mjs'
import { BASELINE_COVERAGE, ITEM_TYPES, MIN_GROUP_ITEMS, OTHER_PAPER_TYPES } from './definitions.mjs'

const years = ([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)
const total = (prefix, range) => years(range).map(y => `${prefix}${y}`).join(' + ')

const CLASS = doiClassSql({ doi: 'k.doi', reg: 'k.reg', agency: 'r.agency' })

/**
 * One row per item with its citations by citing year: c<year> from eligible journal works, s<year> those from the same
 * journal, a<year> from every scholarly work, o<year> those of a<year> that only OpenAlex reports. Which citations from
 * and to retracted works count was decided when the register was applied to the graph (scripts/updates/apply-to-graph.mjs);
 * lost holds how many were left out because the item had been taken back.
 *
 * `registration` is a relation (doi, agency) of doi.org's answers; `classes` lists the DOI classes whose uncited items
 * are observed zeros (observableClasses()), and `nameable` marks the items in one.
 */
export const itemsSql = (journalWorks, workCitations, items, citing, { registration, classes }) => `
SELECT k.j, k.w, k.y, k.ty, k.doi IS NOT NULL AS doi, ${CLASS} AS doi_class, coalesce(${CLASS} IN (${classes.map(c => `'${c}'`).join(', ')}), false) AS nameable, k.identity = 'unresolved' AS unresolved, k.retracted,
  ${years(citing).map(y => `coalesce(c.c${y}, 0) AS c${y}, coalesce(c.s${y}, 0) AS s${y}, coalesce(c.a${y}, 0) AS a${y}, coalesce(c.o${y}, 0) AS o${y}`).join(',\n  ')},
  coalesce(c.t, 0) AS lost
FROM ${journalWorks} k LEFT JOIN ${registration} r ON r.doi = k.doi LEFT JOIN (
  SELECT w, sum(nj_after_back)::INTEGER AS t, ${years(citing).map(y => `coalesce(sum(nj) FILTER (cy = ${y}), 0)::INTEGER AS c${y}, coalesce(sum(nj_self) FILTER (cy = ${y}), 0)::INTEGER AS s${y}, coalesce(sum(n) FILTER (cy = ${y}), 0)::INTEGER AS a${y}, coalesce(sum(n_openalex_only) FILTER (cy = ${y}), 0)::INTEGER AS o${y}`).join(', ')}
  FROM ${workCitations} GROUP BY w) c ON c.w = k.w
WHERE k.ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND NOT k.duplicate AND k.y BETWEEN ${items[0]} AND ${items[1]}`

/** `first` is the earliest citing year held: a work of any other kind is observable once anything up to the end of the window cites it. */
const observable = (first, citing) => `(nameable OR ${total('a', [first, citing[1]])} > 0)`

/** Citations to items that both sources can match, and those of them that only OpenAlex reports. */
const oneSource = `sum(n) FILTER (nameable)::BIGINT AS doi_citations, sum(o) FILTER (nameable)::BIGINT AS doi_citations_openalex_only`

/** Papers of the types that are not counted, by journal, in the years of a window. */
export const otherPapersSql = (journalWorks, w) => `
SELECT j, count(*)::INTEGER AS other_papers FROM ${journalWorks} WHERE ty IN (${OTHER_PAPER_TYPES.map(t => `'${t}'`).join(', ')}) AND y BETWEEN ${w.items[0]} AND ${w.items[1]} GROUP BY j`

/** PCI, PCI-5, PCS: one row per journal with the counts everything else is derived from. */
export const meanCitationsSql = (items, w, first, count = 'c') => `
SELECT j, count(*)::INTEGER AS items, sum(c)::BIGINT AS citations, ${count === 'c' ? 'sum(s)::BIGINT' : 'NULL'} AS self, stddev_samp(c) AS sd, count(*) FILTER (obs)::INTEGER AS observable,
  count(*) FILTER (doi)::INTEGER AS doi, count(*) FILTER (doi_class = 'crossref')::INTEGER AS crossref_doi, count(*) FILTER (nameable)::INTEGER AS nameable, count(*) FILTER (unresolved)::INTEGER AS unresolved, count(*) FILTER (retracted)::INTEGER AS retracted, ${oneSource}
FROM (SELECT *, ${total('a', w.citing)} AS n, ${total('o', w.citing)} AS o, ${total(count, w.citing)} AS c, ${total('s', w.citing)} AS s, ${observable(first, w.citing)} AS obs FROM ${items} WHERE y BETWEEN ${w.items[0]} AND ${w.items[1]}) GROUP BY j`

/** Items of the PNCI window with their categories: j, w, y, ty, c, own (from the same journal), obs, nameable, n, o, unresolved, cats, weights. */
export const subjectItemsSql = (items, subjects, w, first) => `
SELECT i.j, i.w, i.y, i.ty, ${total('c', w.citing)} AS c, ${total('s', w.citing)} AS own, ${observable(first, w.citing)} AS obs, i.nameable, ${total('a', w.citing)} AS n, ${total('o', w.citing)} AS o, i.unresolved, s.cats, s.weights
FROM ${items} i LEFT JOIN ${subjects} s ON s.w = i.w WHERE i.y BETWEEN ${w.items[0]} AND ${w.items[1]}`

/** Expected citations per category, year and type (ty null: all types), from the listed journals that can be observed well enough. */
export const groupsSql = (subjectItems, population) => `
WITH good AS (SELECT j FROM ${subjectItems} WHERE j IN (SELECT j FROM ${population}) GROUP BY j HAVING count(*) FILTER (obs) >= ${BASELINE_COVERAGE} * count(*)),
x AS (SELECT y, ty, c, unnest(cats) AS cat, unnest(weights)::DOUBLE AS weight FROM ${subjectItems} WHERE j IN (SELECT j FROM good))
SELECT cat, y, ty, count(*)::INTEGER AS works, sum(weight) AS items, sum(weight * c) / sum(weight) AS mean,
  sqrt(greatest(sum(weight * c * c) / sum(weight) - (sum(weight * c) / sum(weight)) ** 2, 0) / count(*)) AS se
FROM x GROUP BY GROUPING SETS ((cat, y, ty), (cat, y))`

/** The value of each item: citations over expected citations, by category weight; null when a category has no usable group. */
export const normalizedItemsSql = (subjectItems, groups) => `
WITH e AS (SELECT t.cat, t.y, t.ty, CASE WHEN g.items >= ${MIN_GROUP_ITEMS} AND g.mean > 0 THEN g.mean WHEN f.items >= ${MIN_GROUP_ITEMS} AND f.mean > 0 THEN f.mean END AS mean
  FROM (SELECT DISTINCT p.cat, p.y, k.ty FROM ${groups} p, (SELECT DISTINCT ty FROM ${groups} WHERE ty IS NOT NULL) k) t
  LEFT JOIN ${groups} g ON g.cat = t.cat AND g.y = t.y AND g.ty = t.ty LEFT JOIN ${groups} f ON f.cat = t.cat AND f.y = t.y AND f.ty IS NULL),
-- A subject list never holds more than three categories.
m AS (SELECT i.*, ${[1, 2, 3].map(k => `e${k}.mean AS m${k}`).join(', ')} FROM ${subjectItems} i ${[1, 2, 3].map(k => `LEFT JOIN e e${k} ON e${k}.cat = i.cats[${k}] AND e${k}.y = i.y AND e${k}.ty = i.ty`).join(' ')})
SELECT j, w, y, ty, c, own, obs, nameable, n, o, unresolved, CASE WHEN len(cats) > 0 ${[1, 2, 3].map(k => `AND (len(cats) < ${k} OR m${k} IS NOT NULL)`).join(' ')}
  THEN c * (${[1, 2, 3].map(k => `coalesce(weights[${k}]::DOUBLE / m${k}, 0)`).join(' + ')}) END AS v FROM m`

export const normalizedImpactSql = normalizedItems => `
SELECT j, count(*)::INTEGER AS items, count(v)::INTEGER AS normalized, avg(v) AS value, stddev_samp(v) AS sd, median(v) AS median, max(v) / nullif(sum(v), 0) AS top_item_share, sum(v * own / nullif(c, 0)) / nullif(sum(v), 0) AS self_share,
  sum(c)::BIGINT AS citations, count(*) FILTER (obs)::INTEGER AS observable, count(*) FILTER (unresolved)::INTEGER AS unresolved, ${oneSource}
FROM ${normalizedItems} GROUP BY j`
