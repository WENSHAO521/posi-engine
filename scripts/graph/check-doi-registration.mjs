#!/usr/bin/env node
/**
 * Asks doi.org which DOIs of the inventory exist and who registers them. OpenAlex also holds DOIs that a journal prints
 * but that were never registered; no reference can be matched to those by DOI. Only DOIs that OpenAlex finds in
 * neither Crossref nor DataCite are asked for.
 *
 *   node scripts/graph/check-doi-registration.mjs --graph <dir with journal-works> --out <doi-registration.jsonl> [--from 2020 --to 2025]
 *
 * Resumable: DOIs already in --out are skipped. One line per DOI: { doi, agency }, agency "none" when doi.org does not
 * know the DOI. A request that keeps failing ends in an error, never in "none".
 */
import { appendFileSync, existsSync } from 'node:fs'
import { arg, readJsonl } from '../global/lib.mjs'
import { openDuck } from './duck.mjs'
import { ITEM_TYPES } from '../../src/indicators/definitions.mjs'
import { batches, mixed, readRegistration } from '../../src/graph/doi-registration.mjs'

const graph = arg('graph'), out = arg('out'), lanes = Number(arg('lanes', 10))
if (!graph || !out) { console.error('Usage: --graph <dir> --out <file.jsonl> [--from 2020 --to 2025]'); process.exit(1) }
const db = await openDuck({ memory: '4GB' })
const all = (await db.rows(`SELECT DISTINCT doi FROM '${graph}/journal-works-*.parquet' WHERE doi IS NOT NULL AND reg & 3 = 0 AND NOT duplicate AND ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')}) AND y BETWEEN ${Number(arg('from', 2020))} AND ${Number(arg('to', 2025))} ORDER BY doi`)).map(r => r.doi)
const done = new Set(existsSync(out) ? readJsonl(out).map(r => r.doi) : []), queue = mixed(batches(all.filter(d => !done.has(d))))
console.error(`${all.length} DOIs, ${done.size} known, ${queue.length} requests`)

const sleep = ms => new Promise(r => setTimeout(r, ms)), failed = []
// Each DOI is looked up at its own agency's server, and some are slow. A list that fails is halved.
async function ask(list) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`https://doi.org/ra/${list.map(encodeURIComponent).join(',')}`, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return readRegistration(list, await res.json())
    } catch (e) {
      if (attempt >= 2 && list.length > 1) { const half = list.length >> 1; return [...await ask(list.slice(0, half)), ...await ask(list.slice(half))] }
      if (attempt === 5) { failed.push({ list, error: e.message }); return [] }
      await sleep(2000 * attempt)
    }
  }
}
let at = 0, n = 0
await Promise.all(Array.from({ length: lanes }, async () => {
  while (at < queue.length) {
    const rows = await ask(queue[at++])
    if (rows.length) appendFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
    if (++n % 200 === 0) console.error(`${n}/${queue.length}`)
  }
}))
if (failed.length) { console.error(`${failed.length} requests failed, first: ${failed[0].error}, ${failed[0].list[0]}. Run again.`); process.exit(1) }
console.error('complete')
process.exit(0)
