#!/usr/bin/env node
/**
 * Citation relations from the OpenCitations Index dump on Figshare (CSV, about 38 GB in zip files). Each zip is
 * downloaded, checked against its MD5, reduced to integer pairs and deleted, so the disk holds one zip per process.
 *
 *   node scripts/graph/extract-opencitations.mjs --out <dir> --from-year 2020 [--shard 1/2] [--max-files N] [--article 24356626] [--listing <saved Figshare article json>]
 *
 * Writes index-<file>.parquet and index-<file>.json; a file whose json exists is skipped.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { arg, getJson } from '../global/lib.mjs'
import { assertUse } from '../../src/sources/registry.mjs'
import { indexBatchSql, indexKeptSql } from '../../src/graph/opencitations-sql.mjs'
import { openDuck } from './duck.mjs'

assertUse('opencitations', 'bulk', 'store', 'edges')
const [k, n] = String(arg('shard', '1/1')).split('/').map(Number)
const out = arg('out'), from = Number(arg('from-year'))
if (!out || !from) { console.error('Usage: --out <dir> --from-year Y [--shard k/n]'); process.exit(1) }
mkdirSync(out, { recursive: true })

async function download(url, path, md5) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      await pipeline(Readable.fromWeb(res.body), createWriteStream(path))
      const h = createHash('md5')
      await pipeline(createReadStream(path), h)
      if (h.digest('hex') !== md5) throw new Error('MD5 differs')
      return
    } catch (err) {
      if (attempt >= 5) throw new Error(`${url}: ${err.message}`)
      await new Promise(r => setTimeout(r, 3000 * 2 ** attempt))
    }
  }
}

const article = arg('listing') ? JSON.parse(readFileSync(arg('listing'), 'utf-8')) : await getJson(`https://api.figshare.com/v2/articles/${arg('article', '24356626')}`)
const files = article.files.filter(f => f.name.endsWith('.zip')).sort((a, b) => (a.name < b.name ? -1 : 1)).filter((_, i) => i % n === k - 1)
const db = await openDuck({ threads: arg('threads'), memory: arg('memory'), tmp: join(out, `tmp-${k}`) })
for (const f of files.slice(0, Number(arg('max-files', Infinity)))) {
  const name = f.name.replace(/\.zip$/, ''), report = join(out, `index-${name}.json`), work = join(out, `work-${k}`)
  if (existsSync(report)) continue
  const started = Date.now()
  rmSync(work, { recursive: true, force: true }); mkdirSync(work)
  await download(f.download_url, join(work, 'd.zip'), f.computed_md5)
  execFileSync('unzip', ['-q', join(work, 'd.zip'), '-d', join(work, 'csv')])
  await db.run(indexBatchSql(join(work, 'csv', '**', '*.csv')))
  const c = await db.one('SELECT count(*) AS records, count(*) FILTER (citing IS NULL OR cited IS NULL) AS unreadable, count(*) FILTER (y IS NULL) AS undated FROM batch')
  await db.parquet(indexKeptSql(from), join(out, `index-${name}.parquet`))
  rmSync(work, { recursive: true, force: true })
  writeFileSync(report, JSON.stringify({ dump: article.doi, published: article.published_date, file: f.name, ...c, seconds: (Date.now() - started) / 1000 }) + '\n')
  console.log(`${f.name}: ${c.records} citations, ${((Date.now() - started) / 1000).toFixed(0)} s`)
}
