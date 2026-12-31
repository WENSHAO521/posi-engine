#!/usr/bin/env node
/**
 * A citation graph run with the register of retractions in place of OpenAlex's flag. The run itself is not changed.
 *
 *   node scripts/updates/apply-to-graph.mjs --graph <dir> --register <register.jsonl.gz> --notice-titles <notice-titles.jsonl.gz> --out <dir> [--keep-notices]
 *
 * --notice-titles comes from harvest-notice-titles.mjs. Writes to --out what the shadow indicators, AJR 2.0 and the
 * citation signals read: journal-works-*.parquet (retracted, back_on, eligible and type by the register),
 * work-citations-*.parquet (nj and nj_self by PJR-SPEC.md § 7), inventory.parquet counted from the former, links to the files that stay the same, and graph.json
 * with what was applied. --keep-notices leaves notices among the items, to tell the two effects apart.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { noticesOf, readLines } from './lib.mjs'
import { arg, flag } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { inventorySql } from '../../src/graph/inventory.mjs'
import { changesSql, journalWorksSql, touchedSql, workCitationsSql } from '../../src/updates/graph-sql.mjs'
import { REGISTER_VERSION, TAKEN_BACK_STATUSES } from '../../src/updates/kinds.mjs'
import { articleInstead, isNotice } from '../../src/updates/notices.mjs'
import { firstDay } from '../../src/updates/register.mjs'

const graph = arg('graph'), out = arg('out')
if (!graph || !out || !arg('register') || !arg('notice-titles')) { console.error('Usage: --graph <dir> --register <jsonl.gz> --notice-titles <jsonl.gz> --out <dir> [--keep-notices]'); process.exit(1) }
const run = JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8'))
if (run.updates) throw new Error(`${graph} already has a register applied; start from the run of build-graph.mjs`)
if (existsSync(join(out, 'graph.json'))) throw new Error(`${out} is complete; use another --out`)
mkdirSync(out, { recursive: true })
const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '10GB') })

const records = readLines(arg('register')), notices = flag('keep-notices') ? new Map() : noticesOf(records), known = new Map()
for (const r of records) if (TAKEN_BACK_STATUSES.includes(r.status)) for (const doi of r.ids.doi ?? []) known.set(doi, { doi, back: true, back_on: firstDay(r.taken_back_on), notice: false })
const seen = { named_as_notice: 0, title_unknown: 0, title_of_an_article: 0, itself_taken_back: 0, has_the_references_of_an_article: 0, came_out_before_what_it_is_about: 0, notices: 0 }
// References and dates of the publications named, and the first date among the works each is about.
writeFileSync(join(out, 'pairs.jsonl'), [...notices].flatMap(([doi, { works }]) => [...works].map(work => JSON.stringify({ doi, work }) + '\n')).join('') || '\n')
await db.run(`CREATE TEMP TABLE pairs AS SELECT * FROM read_json('${join(out, 'pairs.jsonl')}', columns = {doi: 'VARCHAR', work: 'VARCHAR'})`)
await db.run(`CREATE TEMP TABLE named AS SELECT doi, max(refs) AS refs, min(d) AS d FROM '${graph}/journal-works-*.parquet' WHERE doi IN (SELECT doi FROM pairs UNION SELECT work FROM pairs) GROUP BY doi`)
const facts = new Map((await db.rows('SELECT p.doi, any_value(a.refs) AS refs, any_value(a.d)::VARCHAR AS date, min(b.d)::VARCHAR AS about FROM pairs p JOIN named a ON a.doi = p.doi LEFT JOIN named b ON b.doi = p.work GROUP BY p.doi')).map(r => [r.doi, r]))
for (const { doi, title, works } of readLines(arg('notice-titles'))) {
  if (!notices.has(doi)) continue
  seen.named_as_notice++
  if (title == null) seen.title_unknown++
  else if (!isNotice(title, [...notices.get(doi).kinds], works)) seen.title_of_an_article++
  // A work that was itself taken back is a work, whatever else a source calls it.
  else if (known.has(doi)) seen.itself_taken_back++
  else {
    const article = articleInstead(facts.get(doi) ?? {})
    if (article) { seen[article === 'references' ? 'has_the_references_of_an_article' : 'came_out_before_what_it_is_about']++; continue }
    seen.notices++; known.set(doi, { doi, back: false, back_on: null, notice: true })
  }
}
writeFileSync(join(out, 'known.jsonl'), [...known.values()].map(r => JSON.stringify(r)).join('\n') + '\n')
await db.run(`CREATE TEMP TABLE known AS SELECT * FROM read_json('${join(out, 'known.jsonl')}', columns = {doi: 'VARCHAR', back: 'BOOLEAN', back_on: 'DATE', notice: 'BOOLEAN'})`)

const files = re => readdirSync(graph).filter(f => re.test(f)).sort()
for (const f of files(/^journal-works-\d+\.parquet$/)) await db.parquet(`${journalWorksSql(`'${graph}/${f}'`, 'known')} ORDER BY j, y, w`, join(out, f))
const after = `'${out}/journal-works-*.parquet'`
await db.parquet(`${inventorySql(after)} ORDER BY j, y`, join(out, 'inventory.parquet'))
await db.run(`CREATE TEMP TABLE touched AS ${touchedSql(`'${graph}/journal-works-*.parquet'`, after)}`)
await db.run(`CREATE TEMP TABLE changes AS ${changesSql(`'${graph}/edges-*.parquet'`, 'touched', after)}`)
for (const f of files(/^work-citations-\d+\.parquet$/)) await db.parquet(`${workCitationsSql(`'${graph}/${f}'`, 'changes')} ORDER BY w, cy`, join(out, f))
for (const f of files(/^(?:edges-\d+\.parquet|journal-sources\.parquet|journal-quality\.jsonl\.gz)$/)) if (!existsSync(join(out, f))) symlinkSync(resolve(graph, f), join(out, f))
const total = async (dir, cols) => db.one(`SELECT ${cols} FROM '${dir}/work-citations-*.parquet'`)
const [was, now] = [await total(graph, 'sum(nj)::BIGINT AS nj, count(*) AS n'), await total(out, 'sum(nj)::BIGINT AS nj, sum(nj_after_back)::BIGINT AS after_back, count(*) AS n')], change = await db.one('SELECT sum(nj)::BIGINT AS nj FROM changes')
// Every relation that changed has a line to change: nothing is lost in the join.
if (was.nj + change.nj !== now.nj || was.n !== now.n) throw new Error(`the changes do not add up: ${was.nj} + ${change.nj} is not ${now.nj}`)
run.updates = {
  register_version: REGISTER_VERSION, register_observed_at: records.flatMap(r => r.updates.flatMap(u => u.evidence.map(e => e.last_observed_at))).reduce((a, b) => (a > b ? a : b)),
  register_sha256: createHash('sha256').update(readFileSync(arg('register'))).digest('hex'), notices_left_out: !flag('keep-notices'), notices: seen,
  journal_works: await db.one(`SELECT count(*) FILTER (retracted) AS taken_back, count(*) FILTER (retracted AND back_on IS NULL) AS date_unknown, count(*) FILTER (ty = 'notice') AS notices FROM ${after}`),
  flagged_by_openalex: (await db.one(`SELECT count(*) AS n FROM '${graph}/journal-works-*.parquet' WHERE retracted`)).n,
  flagged_without_doi: (await db.one(`SELECT count(*) AS n FROM '${graph}/journal-works-*.parquet' WHERE retracted AND doi IS NULL`)).n,
  citations: { before: was.nj, after: now.nj, not_counted_after_taken_back: now.after_back },
}
writeFileSync(join(out, 'graph.json'), JSON.stringify(run, null, 2) + '\n')
console.log(JSON.stringify(run.updates, null, 2))
