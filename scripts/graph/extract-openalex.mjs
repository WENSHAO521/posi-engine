#!/usr/bin/env node
/**
 * Works and citation relations from the public OpenAlex snapshot (Parquet edition), read column by column over HTTP.
 *
 *   node scripts/graph/extract-openalex.mjs --out <dir> --sources <journal-sources.parquet> --from-year 2021 --until-year 2026 [--shard 1/3] [--batch-gb 3] [--max-batches N] [--manifest <json>]
 *
 * Writes works-, topics- and edges-<batch>.parquet and batch-<batch>.json for every batch. A batch whose json
 * exists is skipped, so a stopped run resumes. A batch is written only when its record count equals the manifest's.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg } from '../global/lib.mjs'
import { assertUse } from '../../src/sources/registry.mjs'
import { batchFiles, edgesOfBatchSql, readBatchSql, topicsOfBatchSql, worksOfBatchSql } from '../../src/graph/openalex-sql.mjs'
import { openDuck } from './duck.mjs'

assertUse('openalex_snapshot', 'bulk', 'store', 'edges')
const BASE = 'https://openalex.s3.amazonaws.com'
const [k, n] = String(arg('shard', '1/1')).split('/').map(Number)
const from = Number(arg('from-year')), until = Number(arg('until-year')), out = arg('out')
if (!out || !arg('sources') || !(k >= 1 && k <= n) || !(from <= until)) { console.error('Usage: --out <dir> --sources <parquet> --from-year Y --until-year Y [--shard k/n]'); process.exit(1) }
mkdirSync(out, { recursive: true })

const manifest = arg('manifest') ? JSON.parse(readFileSync(arg('manifest'), 'utf-8')) : await (await fetch(`${BASE}/data/parquet/works/manifest.json`)).json()
const batches = batchFiles(manifest.files, Number(arg('batch-gb', 3)) * 1e9).map((files, i) => ({ i, files }))
const db = await openDuck({ web: true, threads: arg('threads'), memory: arg('memory'), tmp: join(out, `tmp-${k}`) })
const listed = (await db.rows(`SELECT s FROM '${arg('sources')}' WHERE type <> 'journal' ORDER BY s`)).map(r => r.s)

let done = 0
for (const { i, files } of batches.filter(b => b.i % n === k - 1).slice(0, Number(arg('max-batches', Infinity)))) {
  const name = String(i).padStart(4, '0'), report = join(out, `batch-${name}.json`)
  if (existsSync(report)) continue
  const expected = files.reduce((s, f) => s + f.meta.record_count, 0), started = Date.now()
  for (let attempt = 1; ; attempt++) {
    try {
      await db.run(readBatchSql(files.map(f => f.url.replace(/^s3:\/\/openalex/, BASE)), from, until, listed))
      const { records } = await db.one('SELECT count(*) AS records FROM batch')
      if (records !== expected) throw new Error(`${records} records read, ${expected} expected`)
      break
    } catch (err) {
      if (attempt >= 5) throw new Error(`batch ${name}: ${err.message}`)
      console.error(`batch ${name}, attempt ${attempt}: ${String(err.message).slice(0, 200)}`)
      await new Promise(r => setTimeout(r, 2000 * 2 ** attempt))
    }
  }
  await db.parquet(worksOfBatchSql, join(out, `works-${name}.parquet`))
  await db.parquet(topicsOfBatchSql, join(out, `topics-${name}.parquet`))
  await db.parquet(edgesOfBatchSql, join(out, `edges-${name}.parquet`))
  const { edges } = await db.one(`SELECT count(*) AS edges FROM '${join(out, `edges-${name}.parquet`)}'`)
  writeFileSync(report, JSON.stringify({ snapshot: manifest.date, batch: i, batches: batches.length, files: files.length, bytes: files.reduce((s, f) => s + f.meta.content_length, 0), records: expected, edges, years: [from, until], listed_sources: listed.length, seconds: (Date.now() - started) / 1000 }) + '\n')
  console.log(`${++done} batch ${name}: ${expected} works, ${edges} edges, ${((Date.now() - started) / 1000).toFixed(0)} s`)
}
