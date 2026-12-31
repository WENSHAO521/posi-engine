/** What AJR 2.0 reads from the publication inventory, as SQL over journal-works (scripts/graph/). Pure functions. */
import { ITEM_TYPES } from '../indicators/definitions.mjs'

/** Eligible items as in the citation indicators, with or without a DOI. A date after `asOf` is not yet published. */
export const eligibleSql = (works, journals, asOf) => `
SELECT j, w, y, d FROM ${works} WHERE ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND NOT duplicate AND d <= DATE '${asOf}' AND j IN (SELECT j FROM ${journals})`

/**
 * One row per journal. `start` is the first item that two others follow within 24 months, so that one wrongly dated
 * record does not make a journal old; `first` is the plain earliest date, used when no such run exists.
 * `yearly`: items in each of the five last complete calendar years.
 */
export const historySql = (items, asOf) => {
  const last = Number(asOf.slice(0, 4)) - (asOf.slice(5) === '12-31' ? 0 : 1), years = [4, 3, 2, 1, 0].map(k => last - k)
  return `
WITH r AS (SELECT *, lead(d, 2) OVER (PARTITION BY j ORDER BY d) AS third FROM ${items})
SELECT j, coalesce(min(d) FILTER (third <= d + INTERVAL 24 MONTH), min(d)) AS start, min(d) AS first, max(d) AS latest, count(*)::INTEGER AS items,
  [${years.map(y => `count(*) FILTER (y = ${y})`).join(', ')}]::INTEGER[] AS yearly,
  count(*) FILTER (d > DATE '${asOf}' - INTERVAL 60 MONTH)::INTEGER AS recent, count(*) FILTER (d > DATE '${asOf}' - INTERVAL 60 MONTH AND month(d) = 1 AND day(d) = 1)::INTEGER AS recent_year_only
FROM r GROUP BY j`
}

/** Complete months from a date to the last day of the month `asOf`. */
export const monthsTo = (date, asOf) => `(datediff('month', ${date}, DATE '${asOf}') + (day(${date}) = 1)::INTEGER)`

/**
 * Windows of `size` months counted back from `asOf` (the last day of a month), complete ones since the start and at
 * most 60 months back; `active` of them hold an item. `sizes`: table j, size.
 */
export const windowsSql = (items, history, sizes, asOf) => `
WITH h AS (SELECT j, size, least(60, ${monthsTo('start', asOf)}) // size AS windows FROM ${history} JOIN ${sizes} USING (j))
SELECT j, any_value(windows)::INTEGER AS windows, count(DISTINCT datediff('month', d, DATE '${asOf}') // size) FILTER (datediff('month', d, DATE '${asOf}') // size < windows)::INTEGER AS active
FROM h LEFT JOIN ${items} USING (j) GROUP BY j`
