#!/usr/bin/env node
/**
 * The registered titles of works that a source of the register names as a notice but the inventory holds as an item,
 * so that apply-to-graph.mjs can tell a notice from an article that was registered as one by mistake.
 *
 *   node scripts/updates/harvest-notice-titles.mjs --graph <dir> --register <register.jsonl.gz> --out <notice-titles.jsonl.gz> [--from-year 2020]
 *
 * Crossref's list of updating records is read first, 1000 at a time, then what is left by DOI: about 30 minutes at one
 * request a second. Where the title says nothing of a notice, the titles of the works it is about are read too. A line
 * { doi, title, works }; the title is null when Crossref does not hold the DOI. Items before --from-year are in no
 * window of the indicators. AJR 2.0 reads the whole history, but leaving out every earlier candidate as well changed no
 * stage and moved the start of one journal (posi-data audits/next-generation-retractions-2026-12); measure it again when
 * the register or the rules of the stages change.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { NO_CACHE, noticesOf, readLines, writeLines } from './lib.mjs'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { createSourceClient } from '../../src/sources/client.mjs'
import { isNotice } from '../../src/updates/notices.mjs'
import { ITEM_TYPES } from '../../src/indicators/definitions.mjs'

const graph = arg('graph'), out = arg('out'), from = Number(arg('from-year', 2020))
if (!graph || !out || !arg('register')) { console.error('Usage: --graph <dir> --register <register.jsonl.gz> --out <jsonl.gz> [--from-year 2020]'); process.exit(1) }
const db = await openDuck({ memory: '4GB' }), list = `${out}.dois`, notices = noticesOf(readLines(arg('register')))
writeFileSync(list, [...notices.keys()].map(doi => JSON.stringify({ doi })).join('\n') + '\n')
const wanted = new Set((await db.rows(`SELECT DISTINCT doi FROM '${graph}/journal-works-*.parquet' SEMI JOIN read_json('${list}', columns = {doi: 'VARCHAR'}) USING (doi)
  WHERE ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND NOT duplicate AND y >= ${from} ORDER BY doi`)).map(r => r.doi))
const titles = new Map()
const client = createSourceClient('crossref', { uses: ['bulk', 'store'], minIntervalMs: 1100, timeoutMs: 120_000, maxAttempts: 8, cache: NO_CACHE })
const read = async query => {
  const res = await client.get(`https://api.crossref.org/works?select=DOI,title&${query}`)
  if (!res.ok) throw new Error(`Crossref did not answer: ${res.error}`)
  for (const m of res.body.message.items) if (wanted.has(m.DOI.toLowerCase())) titles.set(m.DOI.toLowerCase(), m.title?.[0] ?? '')
  return res.body.message
}
// A stopped run goes on where it was: the cursor of Crossref stays good for some minutes only, so the list is read in parts.
const partFile = `${out}.part`, kept = existsSync(partFile) ? JSON.parse(readFileSync(partFile, 'utf-8')) : { years: [], titles: [] }
for (const [d, t] of kept.titles) titles.set(d, t)
const save = () => writeFileSync(partFile, JSON.stringify({ years: kept.years, titles: [...titles] }))
for (let y = from; y <= new Date().getUTCFullYear(); y++) {
  if (kept.years.includes(y)) continue
  for (let cursor = '*', n = 0; ;) {
    const m = await read(`filter=is-update:true,type:journal-article,from-pub-date:${y},until-pub-date:${y}&rows=1000&cursor=${encodeURIComponent(cursor)}`)
    if (!m.items.length) break
    n += m.items.length; cursor = m['next-cursor']
    if (n >= m['total-results']) break
  }
  kept.years.push(y); save()
  console.log(y, titles.size, 'of', wanted.size, new Date().toISOString().slice(11, 19))
}
/** A comma separates filters, so a DOI with one cannot be asked for. */
async function byDoi(dois) {
  const plain = dois.filter(d => !titles.has(d) && !d.includes(','))
  for (const d of plain) wanted.add(d)
  for (let i = 0; i < plain.length; i += 60) { await read(`rows=100&filter=${encodeURIComponent(plain.slice(i, i + 60).map(d => `doi:${d}`).join(','))}`); if (i % 1200 === 0) save() }
  save()
}
const named = [...wanted], listed = named.filter(d => titles.has(d)).length
await byDoi(named)
const kinds = d => [...notices.get(d).kinds], unclear = named.filter(d => titles.has(d) && !kinds(d).every(k => k === 'superseded') && !isNotice(titles.get(d), kinds(d)))
console.log(`${unclear.length} titles say nothing of a notice`)
await byDoi([...new Set(unclear.flatMap(d => [...notices.get(d).works]))])
const about = new Set(unclear)
writeLines(out, named.map(doi => ({ doi, title: titles.get(doi) ?? null, works: about.has(doi) ? [...notices.get(doi).works].map(w => titles.get(w)).filter(Boolean) : [] })))
const found = named.filter(d => titles.has(d)).length
console.log(JSON.stringify({ named: named.length, in_the_list_of_updates: listed, by_doi: found - listed, not_found: named.length - found, compared_with_the_works: unclear.length }))
