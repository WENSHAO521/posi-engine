#!/usr/bin/env node
/**
 * DOIs per journal and year of issue as Crossref counts them, to check the publication inventory against. The figure
 * covers every DOI under the journal's ISSNs, issue and cover records included.
 *
 *   node scripts/graph/harvest-crossref-years.mjs --out <crossref-years.jsonl>      (resumable)
 */
import { arg, harvestCursor, MAILTO } from '../global/lib.mjs'
import { fromCrossrefJournalYears } from '../../src/graph/inventory.mjs'

const out = arg('out')
if (!out) { console.error('Usage: --out <file.jsonl>'); process.exit(1) }
await harvestCursor({
  label: 'Crossref journal years', out, limit: Number(arg('limit')) || Infinity,
  firstUrl: cursor => `https://api.crossref.org/journals?rows=1000&cursor=${encodeURIComponent(cursor)}&mailto=${MAILTO}`,
  pick: j => ({ items: j.message?.items ?? [], next: j.message?.['next-cursor'] ?? null, total: j.message?.['total-results'] }),
  map: fromCrossrefJournalYears,
})
