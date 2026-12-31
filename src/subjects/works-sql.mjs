/**
 * classifyWork() as SQL, for the 168 million works of a snapshot. test/subjects-works.test.mjs holds the two to the
 * same results.
 *
 * OpenAlex gives a work at most three topics. Each keeps its own slot (1-3), so no grouping is needed: a category's
 * amount is held by the first slot that has it, and the later slots with the same category hold 0.
 */
import { RULES, TOPICS } from './classify.mjs'

const SLOTS = [1, 2, 3]
const each = (f, sep = ', ') => SLOTS.map(f).join(sep)
const before = i => SLOTS.filter(k => k < i)

/** The crosswalk as a table: topic, code (null for a mixed topic). */
export const crosswalkSql = () => `SELECT * FROM (VALUES ${[...TOPICS].map(([id, t]) => `(${Number(id)}, ${t.psc ? `'${t.psc}'` : 'NULL'})`).join(', ')}) t(topic, code)`

/**
 * The largest amount among the slots, equal amounts going to the first code.
 * `amount${i}` is 0 for an empty slot. Gives the slot number.
 */
const largest = (amount, code) => `CASE ${SLOTS.map(i => `WHEN ${amount}${i} > 0 ${SLOTS.filter(k => k !== i)
  .map(k => `AND (${amount}${k} = 0 OR ${amount}${i} > ${amount}${k} OR (${amount}${i} = ${amount}${k} AND ${code}${i} < ${code}${k}))`).join(' ')} THEN ${i}`).join(' ')} END`
/** Per slot, the amount of the slots that share its `key`, held by the first of them. */
const merged = (name, amount, key) => each(i => `CASE WHEN ${amount}${i} > 0 ${before(i).map(k => `AND NOT (${amount}${k} > 0 AND ${key}${k} = ${key}${i})`).join(' ')}
  THEN ${SLOTS.filter(k => k >= i).map(k => `CASE WHEN ${key}${k} = ${key}${i} THEN ${amount}${k} ELSE 0 END`).join(' + ')} ELSE 0 END AS ${name}${i}`)

/**
 * @param {string} works relation of w, topic (list of topic numbers), score (list in the same order)
 * @param {string} crosswalk table from crosswalkSql
 * @returns {string} w, category (primary), discipline, categories and weights (lists); works without a subject are left out
 */
export const workSubjectsSql = (works, crosswalk) => `WITH
  coded AS (SELECT w, ${each(i => `x${i}.code AS code${i}, x${i}.code[1:5] AS cat${i}, CASE WHEN x${i}.code IS NULL THEN 0 ELSE coalesce(score[${i}], 0)::INTEGER END AS s${i}`)}
    FROM ${works} ${each(i => `LEFT JOIN ${crosswalk} x${i} ON x${i}.topic = ${works}.topic[${i}]`, ' ')}),
  summed AS (SELECT *, s1 + s2 + s3 AS total, ${merged('m', 's', 'cat')} FROM coded WHERE s1 + s2 + s3 > 0),
  ranked AS (SELECT *, ${largest('m', 'cat')} AS top FROM summed),
  kept AS (SELECT *, CASE top ${each(i => `WHEN ${i} THEN cat${i}`, ' ')} END AS category,
    ${each(i => `CASE WHEN m${i} > 0 AND (top = ${i} OR m${i} >= ${RULES.secondary} * total) THEN m${i} ELSE 0 END AS k${i}`)} FROM ranked),
  inside AS (SELECT *, ${each(i => `CASE WHEN cat${i} = category THEN s${i} ELSE 0 END AS p${i}`)} FROM kept),
  codes AS (SELECT *, p1 + p2 + p3 AS within, ${merged('d', 'p', 'code')} FROM inside),
  -- Only level 3 codes can be a discipline, but the share is taken within the whole category.
  deep AS (SELECT *, ${each(i => `CASE WHEN len(code${i}) = 8 THEN d${i} ELSE 0 END AS e${i}`)} FROM codes),
  best AS (SELECT *, ${largest('e', 'code')} AS deepest FROM deep)
  SELECT w, category,
    CASE deepest ${each(i => `WHEN ${i} THEN CASE WHEN e${i} >= ${RULES.discipline} * within THEN code${i} END`, ' ')} END AS discipline,
    list_filter([${each(i => `CASE WHEN k${i} > 0 THEN cat${i} END`)}], lambda c: c IS NOT NULL) AS categories,
    list_filter([${each(i => `CASE WHEN k${i} > 0 THEN (k${i} / (k1 + k2 + k3))::FLOAT END`)}], lambda c: c IS NOT NULL) AS weights
  FROM best`

/**
 * What each journal published, by category and discipline.
 * @param {string} journalWorks relation of j, w, y, eligible
 * @param {string} subjects relation from workSubjectsSql
 * @param {number|null} since first publication year; null for all
 * @returns {string} j, publications, classified, categories (map to summed weight), disciplines (map to publications)
 */
export const journalWorkSubjectsSql = (journalWorks, subjects, since = null) => `WITH
  x AS (SELECT q.j, s.category, s.discipline, s.categories, s.weights FROM ${journalWorks} q LEFT JOIN ${subjects} s USING (w) WHERE q.eligible ${since ? `AND q.y >= ${Number(since)}` : ''}),
  n AS (SELECT j, count(*) AS publications, count(category) AS classified, count(*) FILTER (len(categories) > 1) AS several FROM x GROUP BY j),
  c AS (SELECT j, map_from_entries(list((category, amount))) AS categories FROM (
    SELECT j, category, sum(weight)::DOUBLE AS amount FROM (SELECT j, unnest(categories) AS category, unnest(weights) AS weight FROM x) GROUP BY ALL) GROUP BY j),
  d AS (SELECT j, map_from_entries(list((code, amount))) AS disciplines FROM (
    SELECT j, coalesce(discipline, category) AS code, count(*)::DOUBLE AS amount FROM x WHERE category IS NOT NULL GROUP BY ALL) GROUP BY j)
  SELECT n.*, to_json(c.categories)::VARCHAR AS categories, to_json(d.disciplines)::VARCHAR AS disciplines FROM n LEFT JOIN c USING (j) LEFT JOIN d USING (j)`
