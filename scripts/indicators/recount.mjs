#!/usr/bin/env node
/**
 * Counts the citations of one bucket of works again from the raw relations, without the totals of build-graph.mjs or the
 * changes of apply-to-graph.mjs, and compares them with the items of a run.
 *
 *   node scripts/indicators/recount.mjs --run <out of compute.mjs> --graph <out of apply-to-graph.mjs> [--bucket 5] [--buckets 32]
 */
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'

const run = arg('run'), graph = arg('graph'), b = Number(arg('bucket', 5)), db = await openDuck({ memory: '11GB' })
await db.run(`CREATE TEMP TABLE citing AS SELECT w, j, d FROM '${graph}/journal-works-*.parquet' WHERE eligible AND NOT retracted AND y BETWEEN 2021 AND 2026`)
await db.run(`CREATE TEMP TABLE back AS SELECT w, back_on FROM '${graph}/journal-works-*.parquet' WHERE retracted`)
await db.run(`CREATE TEMP TABLE r AS SELECT e.cited AS w, e.y, count(*) AS c, count(*) FILTER (k.j = t.j) AS s
  FROM '${graph}/edges-${String(b).padStart(2, '0')}.parquet' e JOIN citing k ON k.w = e.citing JOIN '${run}/items.parquet' t ON t.w = e.cited LEFT JOIN back ON back.w = e.cited
  WHERE NOT e.rec AND (back.w IS NULL OR k.d < back.back_on) GROUP BY 1, 2`)
const years = [2021, 2022, 2023, 2024, 2025, 2026]
await db.run(`CREATE TEMP TABLE m AS ${years.map(y => `SELECT w, ${y} AS y, c${y} AS c, s${y} AS s FROM '${run}/items.parquet' WHERE w % ${Number(arg('buckets', 32))} = ${b} AND c${y} > 0`).join(' UNION ALL ')}`)
const result = await db.one('SELECT count(*) AS cells, count(*) FILTER (m.c IS DISTINCT FROM r.c OR m.s IS DISTINCT FROM r.s) AS different, sum(m.c)::BIGINT AS citations, sum(r.c)::BIGINT AS recounted FROM m FULL JOIN r USING (w, y)')
console.log(JSON.stringify(result))
if (result.different) process.exit(1)
