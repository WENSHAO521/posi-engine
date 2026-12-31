#!/usr/bin/env node
/**
 * Looks up relations of the graph in the reference list the citing work's publisher deposited with Crossref.
 *
 *   node scripts/graph/validate-relations.mjs --graph <dir> --out <json> [--n 60] [--bucket 5]
 *
 * For each kind (both sources, OpenAlex only, OpenCitations only) it draws n relations between two journal articles with
 * Crossref DOIs and reports: the DOI is in the list; no such DOI but a reference without DOI gives the cited work's
 * journal volume and first page, or its title; the list lacks it; the publisher deposited no list. Only the first two confirm.
 */
import { writeFileSync } from 'node:fs'
import { arg, getJson, MAILTO } from '../global/lib.mjs'
import { openDuck } from './duck.mjs'

const graph = arg('graph'), n = Number(arg('n', 60)), bucket = String(arg('bucket', '5')).padStart(2, '0'), db = await openDuck({ memory: '6GB' })
const key = s => String(s ?? '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '')
const out = {}, rows = []
await db.run(`CREATE TEMP TABLE jw AS SELECT w, doi, vol, fp, y FROM '${graph}/journal-works-*.parquet' WHERE doi IS NOT NULL AND reg & 1 <> 0 AND eligible`)
for (const [kind, src] of [['both', 3], ['openalex_only', 1], ['opencitations_only', 2]]) {
  const sample = await db.rows(`SELECT a.doi AS citing, b.doi AS cited, b.vol, b.fp, b.y FROM (SELECT * FROM '${graph}/edges-${bucket}.parquet' WHERE src = ${src} AND NOT rec) e JOIN jw a ON a.w = e.citing JOIN jw b ON b.w = e.cited ORDER BY hash(e.citing * 31 + e.cited) LIMIT ${n}`)
  const tally = { doi_in_list: 0, described_in_list: 0, not_in_list: 0, no_list: 0, request_failed: 0 }
  for (const s of sample) {
    let verdict
    try {
      const [m, c] = await Promise.all([s.citing, s.cited].map(d => getJson(`https://api.crossref.org/works/${encodeURIComponent(d)}?mailto=${MAILTO}`, { maxAttempts: 4 }).then(j => j.message)))
      const refs = m.reference ?? [], title = key(c.title?.[0])
      const described = r => (s.vol && s.fp && key(r.volume) === key(s.vol) && key(r['first-page']) === key(s.fp)) || (title.length > 20 && [r['article-title'], r.unstructured, r['volume-title']].some(t => key(t).includes(title)))
      verdict = !refs.length ? 'no_list' : refs.some(r => r.DOI?.toLowerCase() === s.cited) ? 'doi_in_list' : refs.some(described) ? 'described_in_list' : 'not_in_list'
    } catch { verdict = 'request_failed' }
    tally[verdict]++
    rows.push({ kind, citing: s.citing, cited: s.cited, verdict })
    await new Promise(r => setTimeout(r, 300))
  }
  out[kind] = tally
}
writeFileSync(arg('out'), JSON.stringify({ relations: out, rows }, null, 1) + '\n')
console.log(JSON.stringify(out, null, 2))
