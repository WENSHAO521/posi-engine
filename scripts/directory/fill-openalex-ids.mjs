#!/usr/bin/env node
/**
 * fill-openalex-ids.mjs
 *
 * Fills the OpenAlex source id of directory journals that have none, by ISSN. A journal without an OpenAlex id
 * shows no OpenAlex link and is left out of the per-journal OpenAlex figures. On 2026-12-22, 2,458 of 25,878
 * directory journals had none (1,385 of them Wiley titles added from publisher lists, which carry no OpenAlex id),
 * though OpenAlex had a source for nearly all of them.
 *
 * For each journal with no id, looks up every ISSN it has with OpenAlex's "get a source by ISSN" call
 * (GET /sources/issn:{issn}, free of charge). The id is filled only when it is unambiguous:
 *   - all its ISSNs that OpenAlex knows resolve to one and the same source (two different sources: skipped);
 *   - no other directory journal already has that source id, and no other journal without an id resolves to it
 *     (the same journal listed twice is for a person to merge, not to give one id twice: skipped).
 * Skipped journals are listed. An ISSN OpenAlex does not know is a normal answer; the journal is tried again on
 * the next run, once OpenAlex has indexed it.
 *
 * Run in the directory-sync workflow before apply-site-records.mjs, which writes a filled id into posi-data
 * (only where the record has none).
 *
 *   node scripts/directory/fill-openalex-ids.mjs [--write] [--budget-minutes 10] [--concurrency 4] [--limit N]
 *
 * OPENALEX_API_KEY is optional (read from the environment only).
 */
import { pathToFileURL } from 'url'
import { loadDiscovered, saveDiscovered, DISCOVERED_FILE } from './lib/discovered-store.mjs'
import { fetchOpenAlexSourceByIssn } from '../../src/migration/openalex-enrich.mjs'
import { isConflictingOpenAlexIssn } from '../../src/global-index.mjs'

const ISSN_RE = /^\d{4}-\d{3}[\dX]$/
const issnsOf = (r) => [...new Set([r.issn_online, r.issn_print].map((i) => String(i ?? '').trim().toUpperCase()).filter((i) => ISSN_RE.test(i)))]
const bareId = (id) => (id ? String(id).replace(/^https?:\/\/openalex\.org\//, '') : null)

/** The journals that need an id: none yet, and at least one valid ISSN. */
export function needingIds(records) {
  return records.filter((r) => !bareId(r.openalex_source_id) && issnsOf(r).length)
}

/**
 * Decides which journals get which id.
 * @param {object[]} records - all site-shaped directory records
 * @param {Map<string, string|null>} sourceByIssn - ISSN -> OpenAlex source id (null: OpenAlex has no source for it);
 *   an ISSN missing from the map was not looked up (failure or time budget)
 * @returns {{ fills: Map<string, string>, skipped: { journal_code: string, reason: string, source_ids: string[] }[], notFound: number, notLookedUp: number }}
 */
export function planFills(records, sourceByIssn) {
  const taken = new Map()
  for (const r of records) { const id = bareId(r.openalex_source_id); if (id) taken.set(id, r.journal_code) }
  const want = new Map()  // record id -> source id
  const claims = new Map() // source id -> record ids
  const skipped = []
  let notFound = 0, notLookedUp = 0
  for (const r of needingIds(records)) {
    const issns = issnsOf(r)
    const ids = [...new Set(issns.map((i) => sourceByIssn.get(i)).filter((id, k) => id && !isConflictingOpenAlexIssn(issns[k], id)))]
    // A journal that is not filled itself (a lookup missing, two sources) still claims the sources its ISSNs resolve to.
    for (const id of ids) claims.set(id, [...(claims.get(id) ?? []), r])
    if (issns.some((i) => !sourceByIssn.has(i))) { notLookedUp++; continue }
    if (!ids.length) { notFound++; continue }
    if (ids.length > 1) { skipped.push({ journal_code: r.journal_code, reason: 'ISSNs resolve to different OpenAlex sources', source_ids: ids }); continue }
    const id = ids[0]
    if (taken.has(id)) { skipped.push({ journal_code: r.journal_code, reason: `source already held by ${taken.get(id)}`, source_ids: ids }); continue }
    want.set(r.id, id)
  }
  const fills = new Map()
  for (const [recId, id] of want) {
    const c = claims.get(id)
    if (c.length > 1) {
      const self = c.find((x) => x.id === recId)
      skipped.push({ journal_code: self.journal_code, reason: `source also resolved for ${c.filter((x) => x !== self).map((x) => x.journal_code).join(', ')}`, source_ids: [id] })
      continue
    }
    fills.set(recId, id)
  }
  return { fills, skipped, notFound, notLookedUp }
}

export async function lookup(issn, apiKey) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const r = await fetchOpenAlexSourceByIssn(issn, { apiKey })
    if (r.status === 200) return { done: true, id: r.source?.id ?? null }
    if (r.status === 404) return { done: true, id: null }
    if (r.status != null && r.status !== 429 && r.status < 500) return { done: false }
    await new Promise((ok) => setTimeout(ok, 2 ** attempt * 500))
  }
  return { done: false }
}

async function main() {
  const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d }
  const write = process.argv.includes('--write')
  const deadline = Date.now() + Number(arg('budget-minutes', 10)) * 60_000
  const concurrency = Number(arg('concurrency', 4))
  const limit = arg('limit') ? Number(arg('limit')) : Infinity
  const apiKey = process.env.OPENALEX_API_KEY || undefined

  const records = loadDiscovered()
  const todo = needingIds(records).slice(0, limit)
  const issns = [...new Set(todo.flatMap(issnsOf))]
  const sourceByIssn = new Map()
  let next = 0, failed = 0
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (next < issns.length && Date.now() < deadline) {
      const issn = issns[next++]
      const r = await lookup(issn, apiKey)
      if (r.done) sourceByIssn.set(issn, r.id); else failed++
    }
  }))

  const { fills, skipped, notFound, notLookedUp } = planFills(records, sourceByIssn)
  for (const r of records) if (fills.has(r.id)) r.openalex_source_id = fills.get(r.id)
  console.log(`fill-openalex-ids: ${todo.length} journals without an OpenAlex id, ${issns.length} ISSNs, ${sourceByIssn.size} looked up (${failed} failed)`)
  console.log(`  filled ${fills.size}; OpenAlex has no source ${notFound}; skipped ${skipped.length}; not looked up this run ${notLookedUp}`)
  for (const s of skipped.slice(0, 50)) console.log(`  skipped ${s.journal_code}: ${s.reason} (${s.source_ids.join(', ')})`)
  if (skipped.length > 50) console.log(`  ... and ${skipped.length - 50} more`)
  if (write && fills.size) { saveDiscovered(records); console.log(`Written to ${DISCOVERED_FILE}`) }
  else if (!write) console.log('Dry run — pass --write to apply.')
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main()
