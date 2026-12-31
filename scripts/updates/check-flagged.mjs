#!/usr/bin/env node
/**
 * Works that only OpenAlex marks as retracted. The flag has no date, notice or source, and OpenAlex also puts it on
 * the notices themselves, so it is not evidence; it tells where to look. Their registered titles are read at
 * Crossref, and those that carry the publisher's mark ("RETRACTED: ...") become evidence.
 *
 *   node scripts/updates/check-flagged.mjs --graph <dir> --in <dir with the harvests and retraction_watch.csv>
 *
 * Writes crossref-titles.jsonl.gz and flagged-unconfirmed.jsonl.gz to --in.
 */
import { join } from 'node:path'
import { NO_CACHE, readHarvests, writeLines } from './lib.mjs'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { createSourceClient } from '../../src/sources/client.mjs'
import { titleMarkEvent } from '../../src/updates/parse.mjs'

const dir = arg('in'), graph = arg('graph')
if (!dir || !graph) { console.error('Usage: --graph <dir> --in <dir>'); process.exit(1) }
const known = new Set(readHarvests(dir, { titles: false }).events.filter(e => e.kind !== 'correction').flatMap(e => [e.work.doi, e.notice?.doi]))
const db = await openDuck({ memory: '4GB' })
const flagged = (await db.rows(`SELECT w, doi, y, ty FROM '${graph}/journal-works-*.parquet' WHERE retracted AND ty NOT IN ('retraction', 'erratum') ORDER BY w`)).filter(r => !known.has(r.doi))
// A comma separates filters, so a DOI with one cannot be asked for this way; it stays unconfirmed.
const dois = [...new Set(flagged.map(r => r.doi).filter(d => d && !d.includes(',')))]
const client = createSourceClient('crossref', { uses: ['bulk', 'store'], minIntervalMs: 1100, timeoutMs: 120_000, maxAttempts: 8, cache: NO_CACHE })
const events = []
for (let i = 0; i < dois.length; i += 50) {
  const slice = dois.slice(i, i + 50)
  const res = await client.get(`https://api.crossref.org/works?filter=${slice.map(d => `doi:${encodeURIComponent(d)}`).join(',')}&select=DOI,title&rows=50`)
  if (!res.ok) throw new Error(`Crossref did not answer: ${res.error}`)
  events.push(...res.body.message.items.map(titleMarkEvent).filter(Boolean))
}
const confirmed = new Set(events.map(e => e.work.doi)), left = flagged.filter(r => !confirmed.has(r.doi))
writeLines(join(dir, 'crossref-titles.jsonl.gz'), events)
writeLines(join(dir, 'flagged-unconfirmed.jsonl.gz'), left)
console.log(JSON.stringify({ flagged_only_by_openalex: flagged.length, looked_up: dois.length, confirmed_by_title: events.length, unconfirmed: left.length, unconfirmed_without_doi: left.filter(r => !r.doi).length }))
