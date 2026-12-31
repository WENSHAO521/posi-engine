/** Files of the work update scripts: gzipped JSON lines, written whole or not at all. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { writeFileAtomicSync } from '../../src/atomic-write.mjs'
import { assertUse } from '../../src/sources/registry.mjs'
import { parseCsv } from '../../src/subjects/csv.mjs'
import { retractionWatchEvent } from '../../src/updates/parse.mjs'

export const readLines = path => gunzipSync(readFileSync(path)).toString('utf-8').split('\n').filter(Boolean).map(l => JSON.parse(l))
export const writeLines = (path, rows) => writeFileAtomicSync(path, gzipSync(rows.map(r => JSON.stringify(r) + '\n').join('')))
/** For the source clients: pages of a full read are used once, so nothing is kept in memory. */
export const NO_CACHE = Object.freeze({ get: () => undefined, set() {} })

const COLUMNS = ['Record ID', 'RetractionDate', 'RetractionDOI', 'RetractionPubMedID', 'OriginalPaperDOI', 'OriginalPaperPubMedID', 'RetractionNature', 'Reason']
/** Every event of one harvest. A missing file or a broken row stops the run. */
export function readHarvests(dir, { titles = true } = {}) {
  assertUse('retraction_watch', 'bulk', 'store')
  const csv = readFileSync(join(dir, 'retraction_watch.csv'))
  const [header, ...rows] = parseCsv(csv.toString('utf-8').replace(/^\uFEFF/, ''))
  for (const h of COLUMNS) if (!header.includes(h)) throw new Error(`retraction_watch.csv has no column "${h}"`)
  // The file ends every row with an empty column; a row cut short means a broken download.
  if (rows.some(r => r.length < header.length - 1)) throw new Error('retraction_watch.csv has a broken row')
  const watch = rows.map(r => retractionWatchEvent(Object.fromEntries(header.map((h, i) => [h, r[i]]))))
  const files = ['crossref-status', 'crossref-corrections', ...(titles ? ['crossref-titles'] : []), 'pubmed-status', 'pubmed-corrections']
  return {
    events: [watch.filter(Boolean), ...files.map(f => readLines(join(dir, `${f}.jsonl.gz`)))].flat(),
    watch: { rows: rows.length, unidentified: watch.filter(e => !e).length, sha256: createHash('sha256').update(csv).digest('hex') },
  }
}

/** DOIs that the register names as notices, with the kinds of update they announce and the works they are about; a mark on the work's own record is no notice. */
export function noticesOf(records) {
  const out = new Map()
  for (const r of records) for (const u of r.updates) for (const k of u.notices) {
    const doi = k.startsWith('doi:') ? k.slice(4) : null
    if (!doi || r.ids.doi?.includes(doi)) continue
    if (!out.has(doi)) out.set(doi, { kinds: new Set(), works: new Set() })
    out.get(doi).kinds.add(u.kind)
    for (const w of r.ids.doi ?? []) out.get(doi).works.add(w)
  }
  return out
}
