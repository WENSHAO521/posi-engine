#!/usr/bin/env node
/**
 * pqf2-sample.mjs — a reproducible sample of indexed journals for testing PQF 2.0.
 *
 * Strata: the record's language (N journals each, English 3N), and journals DOAJ
 * does not list (2N). Within a stratum the choice is a seeded shuffle, at most
 * two journals per host, so one platform cannot dominate.
 *
 * Usage: node scripts/pqf2-sample.mjs --posi-data <dir> --out <sample.jsonl> [--per-stratum 14] [--seed 20261231] [--languages a,b] [--exclude <earlier sample.jsonl>]
 *        node scripts/pqf2-sample.mjs --posi-data <dir> --addresses <out.jsonl>   every journal's website address
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { 'posi-data': { type: 'string' }, out: { type: 'string' }, addresses: { type: 'string' }, 'per-stratum': { type: 'string', default: '14' }, seed: { type: 'string', default: '20261231' }, exclude: { type: 'string' },
  languages: { type: 'string', default: 'Spanish,Portuguese,French,Italian,German,Polish,Russian,Ukrainian,Turkish,Indonesian,Persian,Arabic,Chinese,Catalan,Japanese,Korean' } } })
const dir = values['posi-data']
if (!dir || !(values.out || values.addresses)) { console.error('Usage: pqf2-sample.mjs --posi-data <dir> (--out <file> | --addresses <file>)'); process.exit(1) }
const lines = p => readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const discovered = readdirSync(join(dir, 'journals/discovered')).filter(f => f.endsWith('.jsonl')).flatMap(f => lines(join(dir, 'journals/discovered', f)))
if (values.addresses) {
  const core = JSON.parse(readFileSync(join(dir, 'corpus/core-collection.json'), 'utf8'))
  const rows = [...core, ...discovered].filter(j => j.website_url).map(j => JSON.stringify({ website_url: j.website_url }))
  writeFileSync(values.addresses, rows.join('\n') + '\n')
  console.log(`${rows.length} addresses`)
}
if (values.out) {
  const screening = new Map(lines(join(dir, 'screening/discovered-screening.jsonl')).map(s => [s.posi_id, s]))
  const n = Number(values['per-stratum'])
  const order = id => createHash('sha256').update(`${values.seed}:${id}`).digest('hex')
  const pool = discovered.filter(j => j.website_url && screening.get(j.id)?.auto_pqf).map(j => ({ j, s: screening.get(j.id), o: order(j.id) })).sort((a, b) => a.o.localeCompare(b.o))
  const taken = new Set(values.exclude ? lines(values.exclude).map(r => r.posi_id) : []), hosts = new Map(), out = []
  const pick = (stratum, size, test) => {
    let k = 0
    for (const { j, s } of pool) {
      if (k === size) break
      let host
      try { host = new URL(j.website_url).hostname } catch { continue }
      if (taken.has(j.id) || !test(j, s) || (hosts.get(host) ?? 0) >= 2) continue
      taken.add(j.id); hosts.set(host, (hosts.get(host) ?? 0) + 1); k++
      out.push({ posi_id: j.id, journal_code: s.journal_code, title: j.title, publisher: j.publisher, website_url: j.website_url, language: s.language, country: j.country, stratum, doaj_status: s.doaj_status, article_count: s.article_count, pqf1_auto: s.auto_pqf })
    }
    console.log(`${stratum}: ${k}`)
  }
  pick('not in DOAJ', 2 * n, (j, s) => s.doaj_status !== 'listed')
  for (const l of values.languages.split(',')) pick(l, n, (j, s) => s.language === l)
  pick('English', 3 * n, (j, s) => s.language === 'English')
  writeFileSync(values.out, out.map(r => JSON.stringify(r)).join('\n') + '\n')
}
