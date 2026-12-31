#!/usr/bin/env node
/**
 * Shadow subject classification of publications (PSC-CROSSWALK-1.0), and of journals by what they published lately.
 * Reads the citation graph run (scripts/graph/); publishes nothing.
 *
 *   node scripts/subjects/classify-works.mjs --graph <dir> --out <dir> [--topics <dir>] [--since 2021] [--subjects <journal-subjects.jsonl>] [--tmp <dir>]
 *
 * --graph     folder with journal-works-*.parquet and journal-sources.parquet, on a local disk
 * --topics    folder with the topics-*.parquet that scripts/graph/extract-openalex.mjs writes; <graph>/topics if left out
 * --since     first publication year for the journals' recent subject; 0 for all years
 * --subjects  output of classify-journals.mjs, to compare the recent subject with the one over all years
 *
 * Writes work-subjects/*.parquet, journal-recent-subjects.jsonl, subject-drift.csv and work-summary.json.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg, readJsonl } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { SUBJECT_METHOD, classifyJournalFromWorks } from '../../src/subjects/classify.mjs'
import { crosswalkSql, journalWorkSubjectsSql, workSubjectsSql } from '../../src/subjects/works-sql.mjs'

const graph = arg('graph'), out = arg('out'), since = Number(arg('since') ?? 2021)
if (!graph || !out) { console.error('Usage: --graph <dir> --out <dir> [--since 2021] [--subjects <jsonl>]'); process.exit(1) }
const list = (dir, re) => readdirSync(dir).filter(f => re.test(f)).sort().map(f => join(dir, f))
const topicDir = arg('topics') ?? join(graph, 'topics')
if (!existsSync(topicDir)) throw new Error(`no topics folder at ${topicDir}; name it with --topics`)
const topicFiles = list(topicDir, /^topics-.*\.parquet$/), parts = list(graph, /^journal-works-\d+\.parquet$/)
if (!topicFiles.length || !parts.length) throw new Error(`${graph} has ${topicFiles.length} topic files and ${parts.length} journal-works files`)
mkdirSync(join(out, 'work-subjects'), { recursive: true })
// An earlier run with more topic files would leave parts that this one does not overwrite, and count works twice.
for (const f of list(join(out, 'work-subjects'), /^\d+\.parquet$/)) rmSync(f)
const db = await openDuck({ tmp: arg('tmp') ?? join(out, 'tmp') })
await db.run(`CREATE TABLE crosswalk AS ${crosswalkSql()}`)

const most = await db.one(`SELECT max(len(topic)) AS n FROM read_parquet(${JSON.stringify(topicFiles).replaceAll('"', "'")})`)
if (most.n > 3) throw new Error(`a work has ${most.n} topics; workSubjectsSql reads three`)
for (let i = 0; i < topicFiles.length; i += 40) {
  const files = topicFiles.slice(i, i + 40).map(f => `'${f}'`).join(', ')
  await db.run(`CREATE OR REPLACE TEMP VIEW works AS SELECT * FROM read_parquet([${files}])`)
  await db.parquet(workSubjectsSql('works', 'crosswalk'), join(out, 'work-subjects', `${String(i / 40).padStart(3, '0')}.parquet`))
}

const subjects = `read_parquet('${join(out, 'work-subjects')}/*.parquet')`
const ids = new Map((await db.rows(`SELECT j, min(corpus_id) AS id FROM '${join(graph, 'journal-sources.parquet')}' WHERE corpus_id IS NOT NULL GROUP BY j`)).map(r => [r.j, r.id]))
const total = { publications: 0, classified: 0, several: 0 }, recent = { publications: 0, classified: 0, several: 0 }, journals = [], byCategory = {}
for (const part of parts) {
  await db.run(`CREATE OR REPLACE TEMP TABLE jw AS SELECT q.j, q.w, q.y, q.eligible, s.category, s.discipline, s.categories, s.weights FROM '${part}' q LEFT JOIN ${subjects} s USING (w) WHERE q.eligible`)
  const all = await db.one('SELECT count(*) AS publications, count(category) AS classified, count(*) FILTER (len(categories) > 1) AS several FROM jw')
  for (const k in total) total[k] += all[k]
  for (const r of await db.rows('SELECT category, sum(weight)::DOUBLE AS n FROM (SELECT unnest(categories) AS category, unnest(weights) AS weight FROM jw) GROUP BY 1')) byCategory[r.category] = (byCategory[r.category] ?? 0) + r.n
  for (const r of await db.rows(journalWorkSubjectsSql('(SELECT j, w, y, eligible FROM jw)', '(SELECT w, category, discipline, categories, weights FROM jw WHERE category IS NOT NULL)', since))) {
    for (const k in recent) recent[k] += r[k]
    if (!ids.has(r.j)) continue
    const result = classifyJournalFromWorks({ categories: JSON.parse(r.categories ?? '{}'), disciplines: JSON.parse(r.disciplines ?? '{}'), classified: r.classified })
    journals.push({ posi_id: ids.get(r.j), since, publications: r.publications, ...result })
  }
}

journals.sort((a, b) => (a.posi_id < b.posi_id ? -1 : 1))
const tally = (rows, key) => Object.fromEntries(Object.entries(rows.reduce((a, r) => { const k = key(r) ?? 'none'; a[k] = (a[k] ?? 0) + 1; return a }, {})).sort())
const summary = {
  method: SUBJECT_METHOD, shadow: true, since,
  works_with_subject: (await db.one(`SELECT count(*) AS n FROM ${subjects}`)).n,
  eligible_journal_publications: total, eligible_since: recent,
  publications_by_category: Object.fromEntries(Object.entries(byCategory).sort().map(([k, n]) => [k, Math.round(n)])),
  journals: { since: journals.length, status: tally(journals, j => j.status), confidence: tally(journals, j => j.confidence) },
}
if (arg('subjects')) {
  const ever = new Map(readJsonl(arg('subjects')).map(r => [r.posi_id, r]))
  const both = journals.filter(j => j.confidence === 'high' && ever.get(j.posi_id)?.confidence === 'high'), drift = both.filter(j => j.primary !== ever.get(j.posi_id).primary)
  const gained = journals.filter(j => j.confidence === 'high' && ever.has(j.posi_id) && !ever.get(j.posi_id).primary)
  summary.against_all_years = { high_in_both: both.length, different_category: drift.length, high_lately_without_a_category_over_all_years: gained.length }
  writeFileSync(join(out, 'subject-drift.csv'), 'posi_id,category_all_years,category_since,since,publications_since,share_since\n' +
    drift.sort((a, b) => b.publications - a.publications).map(j => [j.posi_id, ever.get(j.posi_id).primary, j.primary, since, j.publications, j.share].join(',')).join('\n') + '\n')
}
writeFileSync(join(out, 'journal-recent-subjects.jsonl'), journals.map(j => JSON.stringify(j)).join('\n') + '\n')
writeFileSync(join(out, 'work-summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
