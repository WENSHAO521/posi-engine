#!/usr/bin/env node
/**
 * Every notice registered with Crossref that updates another work, with the publisher as the one who says so.
 *
 *   node scripts/updates/harvest-crossref.mjs --out crossref-status.jsonl.gz --types status|corrections
 *
 * Retraction Watch's assertions, which Crossref returns beside the publishers', are left out here: they are read
 * from the Retraction Watch file, which has more of them. A page that cannot be read stops the run; there is no
 * partial result.
 */
import { NO_CACHE, writeLines } from './lib.mjs'
import { arg } from '../global/lib.mjs'
import { createSourceClient } from '../../src/sources/client.mjs'
import { CROSSREF_CORRECTION_TYPES, CROSSREF_STATUS_TYPES } from '../../src/updates/kinds.mjs'
import { crossrefEvents } from '../../src/updates/parse.mjs'

const out = arg('out'), group = arg('types', 'status')
const types = { status: CROSSREF_STATUS_TYPES, corrections: CROSSREF_CORRECTION_TYPES }[group]
if (!out || !types) { console.error('Usage: --out <file.jsonl.gz> --types status|corrections'); process.exit(1) }

// Without an email address Crossref allows one request a second, one at a time. A cursor is used once: nothing to cache.
const client = createSourceClient('crossref', { uses: ['bulk', 'store'], minIntervalMs: 1100, timeoutMs: 120_000, maxAttempts: 8, cache: NO_CACHE })
const base = `https://api.crossref.org/works?filter=is-update:true,${types.map(t => `update-type:${t}`).join(',')}&select=DOI,update-to,title&rows=1000`
const events = []
let cursor = '*', notices = 0, total = null
for (;;) {
  const res = await client.get(`${base}&cursor=${encodeURIComponent(cursor)}`)
  if (!res.ok) throw new Error(`Crossref did not answer after ${notices} notices: ${res.error}`)
  const { items, 'next-cursor': next, 'total-results': n } = res.body.message
  total ??= n
  if (!items.length) break
  notices += items.length
  for (const item of items) events.push(...crossrefEvents(item))
  if (notices % 20_000 < 1000) console.log(`${notices} of ${total}`)
  cursor = next
}
// The index moves while it is read; more than a trace missing means pages were lost.
if (notices < total * 0.999) throw new Error(`Crossref announced ${total} notices and returned ${notices}`)
writeLines(out, events)
console.log(JSON.stringify({ types: group, announced: total, notices, events: events.length }))
