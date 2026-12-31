#!/usr/bin/env node
/**
 * Every notice in PubMed that retracts, questions or corrects another work.
 *
 *   node scripts/updates/harvest-pubmed.mjs --out pubmed-status.jsonl.gz --types status|corrections
 *
 * PubMed lists at most 9,999 records per search, so the search is split by entry date until every part fits. A part
 * that cannot be read stops the run.
 */
import { NO_CACHE, writeLines } from './lib.mjs'
import { arg } from '../global/lib.mjs'
import { createSourceClient } from '../../src/sources/client.mjs'
import { pubmedEvents } from '../../src/updates/parse.mjs'

const out = arg('out'), group = arg('types', 'status')
const term = { status: '(hasretractionof OR hasexpressionofconcernfor)', corrections: 'haserratumfor' }[group]
if (!out || !term) { console.error('Usage: --out <file.jsonl.gz> --types status|corrections'); process.exit(1) }
const client = createSourceClient('pubmed', { uses: ['bulk', 'store'], timeoutMs: 120_000, maxAttempts: 8, cache: NO_CACHE })
const api = async (tool, query) => {
  const res = await client.get(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/${tool}.fcgi?db=pubmed&retmode=json&${query}`)
  if (!res.ok) throw new Error(`PubMed did not answer: ${res.error}`)
  return res.body
}

const DAY = 86_400_000, day = t => new Date(t).toISOString().slice(0, 10).replaceAll('-', '/')
async function ids(from, to) {
  const { esearchresult: r } = await api('esearch', new URLSearchParams({ term, datetype: 'edat', mindate: day(from), maxdate: day(to), retmax: 9999 }))
  if (r?.count == null || r.errorlist?.phrasesnotfound?.length) throw new Error(`PubMed search failed: ${JSON.stringify(r?.errorlist ?? r?.ERROR ?? null)}`)
  if (Number(r.count) === r.idlist.length) return r.idlist
  if (to - from < DAY) throw new Error(`more than 9,999 notices on ${day(from)}`)
  const middle = from + Math.floor((to - from) / DAY / 2) * DAY
  return [...await ids(from, middle), ...await ids(middle + DAY, to)]
}
const list = [...new Set(await ids(Date.UTC(1900, 0, 1), Math.floor(Date.now() / DAY + 1) * DAY))]
console.log(`${list.length} notices`)
const events = []
let read = 0
for (let i = 0; i < list.length; i += 400) {
  const { result } = await api('esummary', `id=${list.slice(i, i + 400)}`)
  if (!result?.uids) throw new Error('PubMed answered without records')
  for (const uid of result.uids) if (!result[uid].error) { read++; events.push(...pubmedEvents(result[uid])) }
}
if (read < list.length * 0.999) throw new Error(`PubMed listed ${list.length} notices and returned ${read}`)
writeLines(out, events)
console.log(JSON.stringify({ types: group, notices: list.length, read, events: events.length }))
