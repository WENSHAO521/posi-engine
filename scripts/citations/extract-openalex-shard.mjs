#!/usr/bin/env node
/**
 * Citation relations from one shard of the public OpenAlex works snapshot. Files are streamed, never stored, because
 * the snapshot (about 675 GB) is far larger than a runner's disk.
 *
 *   node scripts/citations/extract-openalex-shard.mjs --shard 1/200 --from-year 2021 --until-year 2026 --out <dir> [--max-files N] [--manifest <json>]
 *
 * Writes, tab separated and gzipped:
 *   works-<k>.tsv.gz  journal works: W id, year, type, source id, ISSN-L, language, DOI, retracted (1/0), paratext (1/0)
 *   edges-<k>.tsv.gz  citing W id, cited W id, citing year, for citing works published in the years asked for
 *   shard-<k>.json    counts, timing and the snapshot date
 * Files are dealt to shards by size, so shards take about the same time. The same snapshot and shard give the same
 * output. A file that cannot be read after four attempts stops the shard: a partial result is never written as a whole one.
 */
import { createWriteStream, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { finished } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { assertUse } from '../../src/sources/registry.mjs'
import { dealBySize, workLines } from '../../src/citations/openalex-extract.mjs'

assertUse('openalex_snapshot', 'bulk', 'store', 'edges')
const BASE = 'https://openalex.s3.amazonaws.com'
const [k, n] = String(arg('shard', '1/1')).split('/').map(Number)
const from = Number(arg('from-year')), until = Number(arg('until-year')), out = arg('out')
if (!out || !(k >= 1 && k <= n) || !(from <= until)) { console.error('Usage: --shard k/n --from-year Y --until-year Y --out <dir>'); process.exit(1) }
mkdirSync(out, { recursive: true })

const manifest = arg('manifest') ? JSON.parse(readFileSync(arg('manifest'), 'utf-8')) : await (await fetch(`${BASE}/data/jsonl/works/manifest.json`)).json()
const files = dealBySize(manifest.files, n)[k - 1].slice(0, Number(arg('max-files', Infinity)))
const count = { files: files.length, bytes: 0, records: 0, journal_works: 0, citing_works: 0, edges: 0 }
const started = Date.now()

const open = name => { const gz = createGzip({ level: 4 }); const path = join(out, `${name}-${k}.tsv.gz`); const file = gz.pipe(createWriteStream(`${path}.part`)); return { gz, file, path } }
const works = open('works'), edges = open('edges')
const put = async (s, text) => { if (text && !s.gz.write(text)) await new Promise(r => s.gz.once('drain', r)) }

for (const f of files) {
  const url = f.url.replace(/^s3:\/\/openalex/, BASE)
  for (let attempt = 1; ; attempt++) {
    // Held back until the file has been read to its end, so that a retry cannot write a record twice.
    const w = [], e = [], c = { records: 0, journal_works: 0, citing_works: 0, edges: 0 }
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const body = Readable.fromWeb(res.body), gunzip = createGunzip()
      body.on('error', err => gunzip.destroy(err))
      for await (const line of createInterface({ input: body.pipe(gunzip), crlfDelay: Infinity })) {
        if (!line) continue
        c.records++
        const r = workLines(JSON.parse(line), from, until)
        if (r.work) { w.push(r.work); c.journal_works++ }
        if (r.edges) { e.push(r.edges); c.citing_works++; c.edges += r.edge_count }
      }
      if (f.meta?.record_count != null && c.records !== f.meta.record_count) throw new Error(`${c.records} records read, ${f.meta.record_count} expected`)
      await put(works, w.join(''))
      await put(edges, e.join(''))
      for (const key of Object.keys(c)) count[key] += c[key]
      count.bytes += f.meta?.content_length ?? 0
      break
    } catch (err) {
      if (attempt >= 4) throw new Error(`${url}: ${err.message}`)
      await new Promise(r => setTimeout(r, 2000 * 2 ** attempt))
    }
  }
}
for (const s of [works, edges]) { s.gz.end(); await finished(s.file); renameSync(`${s.path}.part`, s.path) }
const report = { snapshot: manifest.date, shard: `${k}/${n}`, years: [from, until], ...count, seconds: (Date.now() - started) / 1000 }
writeFileSync(join(out, `shard-${k}.json`), JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify(report))
