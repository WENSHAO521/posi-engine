#!/usr/bin/env node
/**
 * A reproducible sample of directory journals for testing AJR 2.0: N early-stage and N older journals with a website,
 * drawn by a seeded shuffle, at most two per host, none that an earlier sample holds. The output is a --journals file
 * for scripts/pqf2-shadow.mjs.
 *
 *   node scripts/ajr2/sample.mjs --posi-data <dir> --graph <dir> --journals <journals.jsonl.gz of compute.mjs> --out <sample.jsonl> [--n 200] [--seed 3B] [--exclude <results.jsonl.gz>]...
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { openDuck } from '../graph/duck.mjs'

const { values: a } = parseArgs({ options: { 'posi-data': { type: 'string' }, graph: { type: 'string' }, journals: { type: 'string' }, out: { type: 'string' }, n: { type: 'string', default: '200' }, seed: { type: 'string', default: '3B' }, exclude: { type: 'string', multiple: true, default: [] } } })
if (!a['posi-data'] || !a.graph || !a.journals || !a.out) { console.error('Usage: --posi-data <dir> --graph <dir> --journals <file> --out <file> [--n 200] [--seed 3B] [--exclude <file>]'); process.exit(1) }
const lines = f => { const b = readFileSync(f); return (f.endsWith('.gz') ? gunzipSync(b) : b).toString('utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l)) }
const db = await openDuck(), stage = new Map(lines(a.journals).map(r => [r.corpus_id, r.stage]))
const bySource = new Map((await db.rows(`SELECT s, corpus_id FROM '${a.graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)).map(r => [`S${r.s}`, r.corpus_id]))
const dir = join(a['posi-data'], 'journals/discovered'), used = new Set(a.exclude.flatMap(lines).map(r => r.posi_id)), hosts = new Map(), out = []
const order = id => createHash('sha256').update(`${a.seed}:${id}`).digest('hex')
const pool = readdirSync(dir).filter(f => f.endsWith('.jsonl')).flatMap(f => lines(join(dir, f))).filter(j => j.website_url && !used.has(j.id)).map(j => ({ j, o: order(j.id), s: stage.get(bySource.get(j.identifiers?.openalex_source_id)) })).sort((x, y) => (x.o < y.o ? -1 : 1))
for (const [stratum, stages] of [['early', ['early_stage']], ['older', ['mature', 'transition']]]) {
  let k = 0
  for (const { j, s } of pool) {
    if (k === Number(a.n)) break
    let host
    try { host = new URL(j.website_url).hostname } catch { continue }
    if (!stages.includes(s) || (hosts.get(host) ?? 0) >= 2) continue
    hosts.set(host, (hosts.get(host) ?? 0) + 1); k++
    out.push({ posi_id: j.id, journal_code: j.id, title: j.title, publisher: j.publisher, website_url: j.website_url, language: j.language, country: j.country, stratum })
  }
  console.log(`${stratum}: ${k}`)
}
writeFileSync(a.out, out.map(r => JSON.stringify(r)).join('\n') + '\n')
