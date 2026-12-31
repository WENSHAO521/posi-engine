#!/usr/bin/env node
/**
 * Every counted citation between journal works, regrouped by cited journal, so that one journal can be judged in one piece.
 *
 *   node scripts/integrity/extract-flows.mjs --graph <dir> --out <dir> [--year 2025] [--memory 11GB]
 *
 * --graph is the output of scripts/updates/apply-to-graph.mjs. Writes to --out: relations/p=<j % 32>/ (items published from two years
 * before the first citing year on), ages.parquet and given.parquet (items of any age),
 * references.parquet (citing works whose references only the graph knows). A stopped run resumes; one run at a time.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { agesSql, citedSql, citingSql, givenSql, otherReferencesSql, relationsSql } from '../../src/integrity/flows-sql.mjs'

const graph = arg('graph'), out = arg('out'), year = Number(arg('year', 2025))
if (!graph || !out) { console.error('Usage: --graph <dir> --out <dir> [--year 2025]'); process.exit(1) }
const { buckets, citing_years: [first, last] } = JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8'))
if (year > last) throw new Error(`the graph ends with citing year ${last}`)
if (!JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8')).updates) throw new Error('the graph has no register of retractions applied: run scripts/updates/apply-to-graph.mjs first')
const begun = join(out, 'parameters.json'), parameters = JSON.stringify({ graph: readFileSync(join(graph, 'graph.json'), 'utf-8'), year })
if (existsSync(begun) && readFileSync(begun, 'utf-8') !== parameters) throw new Error(`${out} was begun with other inputs; use another --out`)
if (existsSync(join(out, 'references.parquet'))) { console.log('already complete'); process.exit(0) }
for (const d of ['relations', 'ages', 'given', 'references']) mkdirSync(join(out, d), { recursive: true })
writeFileSync(begun, parameters)
const db = await openDuck({ tmp: join(out, 'spill'), memory: arg('memory', '11GB') })
const works = `'${graph}/journal-works-*.parquet'`
await db.run(`CREATE TEMP TABLE citing AS ${citingSql(works, [first, year])}`)
for (let b = 0; b < buckets; b++) {
  const nn = String(b).padStart(2, '0'), done = join(out, `done-${nn}`)
  if (existsSync(done)) continue
  await db.run(`CREATE OR REPLACE TEMP TABLE rel AS ${relationsSql(`'${graph}/edges-${nn}.parquet'`, 'citing', `(${citedSql(works, b, buckets)})`)}`)
  await db.parquet(agesSql('rel'), join(out, 'ages', `${nn}.parquet`))
  await db.parquet(givenSql('rel'), join(out, 'given', `${nn}.parquet`))
  // PCI of the first citing year needs items two years older.
  await db.run(`COPY (SELECT *, j % 32 AS p FROM rel WHERE y >= ${first - 2}) TO '${join(out, 'relations')}' (FORMAT parquet, COMPRESSION zstd, PARTITION_BY (p), OVERWRITE_OR_IGNORE, FILENAME_PATTERN 'b${nn}_{i}')`)
  writeFileSync(done, '')
  console.log(nn, new Date().toISOString().slice(11, 19))
}
for (let b = 0; b < buckets; b++) {
  const nn = String(b).padStart(2, '0'), file = join(out, 'references', `${nn}.parquet`)
  if (!existsSync(file)) await db.parquet(otherReferencesSql(`'${graph}/edges-${nn}.parquet'`, works, [first, year]), file)
}
await db.parquet(`SELECT j, cy, age, sum(own)::BIGINT AS own, sum(others)::BIGINT AS others FROM '${out}/ages/*.parquet' GROUP BY ALL`, join(out, 'ages.parquet'))
await db.parquet(`SELECT cj AS j, cy, sum(given)::BIGINT AS given, sum(own)::BIGINT AS own FROM '${out}/given/*.parquet' GROUP BY ALL`, join(out, 'given.parquet'))
await db.parquet(`SELECT DISTINCT w FROM '${out}/references/*.parquet'`, join(out, 'references.parquet'))
for (const d of ['ages', 'given', 'references', 'spill']) rmSync(join(out, d), { recursive: true, force: true })
