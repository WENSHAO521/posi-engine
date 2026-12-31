#!/usr/bin/env node
/**
 * Compares shadow and published categories with the subjects DOAJ's editors gave the same journals.
 *
 *   node scripts/subjects/check-against-doaj.mjs --subjects <journal-subjects.jsonl> --corpus <global-corpus.json[.gz]> --doaj <doaj journal csv> [--out <file.json>]
 *
 * DOAJ's journal list (https://doaj.org/csv, CC0) covers open access journals only, so agreement here is a check on
 * those journals and not on all. Journals with an even OpenAlex id were used to choose thresholds and correct the
 * crosswalk; "held_out" is the odd half.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { parseCsv } from '../../src/subjects/csv.mjs'
import { lccToPsc } from '../../src/subjects/lcc.mjs'

if (!arg('subjects') || !arg('corpus') || !arg('doaj')) { console.error('Usage: --subjects <jsonl> --corpus <json[.gz]> --doaj <csv>'); process.exit(1) }
const corpus = JSON.parse((arg('corpus').endsWith('.gz') ? gunzipSync(readFileSync(arg('corpus'))) : readFileSync(arg('corpus'))).toString('utf-8'))
const [head, ...lines] = parseCsv(readFileSync(arg('doaj'), 'utf-8').replace(/^\uFEFF/, ''))
const column = name => { const i = head.indexOf(name); if (i < 0) throw new Error(`DOAJ file has no "${name}" column`); return i }
const print = column('Journal ISSN (print version)'), online = column('Journal EISSN (online version)'), lcc = column('LCC Codes')
const labels = new Map(lines.flatMap(l => {
  const categories = new Set((l[lcc] ?? '').split('|').flatMap(c => lccToPsc(c).categories))
  return categories.size ? [l[print], l[online]].filter(Boolean).map(issn => [issn, categories]) : []
}))

const byId = new Map(corpus.map(j => [j.posi_id, j]))
const groups = {}
for (const r of readJsonl(arg('subjects'))) {
  const j = byId.get(r.posi_id), label = (j?.issns ?? []).map(i => labels.get(i)).find(Boolean)
  if (!label) continue
  const half = Number(String(j.openalex_source_id ?? '').slice(1)) % 2 ? 'held_out' : 'development'
  const was = r.published.confidence === 'high', is = r.confidence === 'high'
  for (const [key, applies] of Object.entries({
    published_high: was, shadow_high: is, shadow_medium: r.confidence === 'medium', shadow_low: r.confidence === 'low',
    high_in_both_same: was && is && r.primary === r.published.category, high_in_both_different: was && is && r.primary !== r.published.category,
  })) {
    if (!applies) continue
    const g = ((groups[half] ??= {})[key] ??= { journals: 0, published_agrees: 0, shadow_agrees: 0 })
    g.journals++
    if (label.has(r.published.category)) g.published_agrees++
    if (label.has(r.primary)) g.shadow_agrees++
  }
}
for (const half of Object.values(groups)) for (const g of Object.values(half)) for (const k of ['published_agrees', 'shadow_agrees']) g[k] = Math.round(1000 * g[k] / g.journals) / 1000
if (arg('out')) writeFileSync(arg('out'), JSON.stringify(groups, null, 2) + '\n')
console.log(JSON.stringify(groups, null, 2))
