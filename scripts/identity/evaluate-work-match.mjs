#!/usr/bin/env node
/**
 * Measures src/identity/work-match.mjs on labelled pairs from live sources. Positive pair: one DOI described by two
 * sources. Negative pair: a work and the four works of the same journal and year with the most similar titles, with
 * another DOI. DOIs are hidden from the matcher.
 *
 *   node scripts/identity/evaluate-work-match.mjs --works <openalex works.jsonl> --out <dir> [--per-language 40] [--journals-per-language 8]
 *
 * --works holds raw OpenAlex works with DOIs. Writes pairs.jsonl and summary.json.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg, readJsonl } from '../global/lib.mjs'
import { createSourceClient } from '../../src/sources/client.mjs'
import { fromCrossrefWork, fromEuropePmc, fromOpenAlexWork } from '../../src/sources/adapters.mjs'
import { normalizeWorkId } from '../../src/identity/work-identifiers.mjs'
import { AUTO_MERGE, matchWorks, textSimilarity, WORK_MATCH_VERSION } from '../../src/identity/work-match.mjs'

const out = arg('out'), perLanguage = Number(arg('per-language', 40)), journalsPerLanguage = Number(arg('journals-per-language', 8))
if (!out || !arg('works')) { console.error('Usage: --works <jsonl> --out <dir>'); process.exit(1) }
mkdirSync(out, { recursive: true })

const taken = {}
const sample = readJsonl(arg('works')).filter(w => {
  const k = w.language ?? 'unknown'
  return (taken[k] = (taken[k] ?? 0) + 1) <= perLanguage
})
const crossref = createSourceClient('crossref'), epmc = createSourceClient('europe_pmc')
const describe = r => { const d = { ...r }; delete d.ids; return d }
const pairs = []
const add = (label, kind, language, a, b) => pairs.push({ label, kind, language, a_doi: normalizeWorkId('doi', a.ids.doi), b_doi: normalizeWorkId('doi', b.ids.doi), a_title: a.title, b_title: b.title, ...matchWorks(describe(a), describe(b)) })
const failed = { crossref: 0, negatives: 0, europe_pmc: 0 }

// Crossref answers one request at a time, so the DOIs are asked for together.
const doiOf = w => normalizeWorkId('doi', w.doi)
const byDoi = new Map()
for (let i = 0; i < sample.length; i += 40) {
  const batch = sample.slice(i, i + 40).map(doiOf).filter(d => d && !d.includes(','))
  const res = await crossref.get(`https://api.crossref.org/works?rows=${batch.length}&filter=${batch.map(d => `doi:${encodeURIComponent(d)}`).join(',')}`)
  if (!res.ok) { failed.crossref += batch.length; continue }
  for (const item of res.body.message.items) byDoi.set(normalizeWorkId('doi', item.DOI), fromCrossrefWork(item))
}
const journals = {}
await Promise.all(sample.map(async w => {
  const oa = fromOpenAlexWork(w), doi = doiOf(w), language = w.language ?? 'unknown', cr = byDoi.get(doi)
  if (!cr) return // another registration agency, or a failed batch
  add(true, 'openalex-crossref', language, oa, cr)
  if (oa.ids.pmid) {
    const e = await epmc.get(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(`DOI:"${doi}"`)}&format=json&resultType=core&pageSize=2`)
    const hit = e.ok ? e.body.resultList?.result?.find(r => normalizeWorkId('doi', r.doi) === doi) : null
    if (hit) add(true, 'europepmc-crossref', language, fromEuropePmc(hit), cr); else failed.europe_pmc++
  }
  if (!cr.issns.length || !cr.title || !cr.year || (journals[language] = (journals[language] ?? 0) + 1) > journalsPerLanguage) return
  const near = await crossref.get(`https://api.crossref.org/journals/${cr.issns[0]}/works?rows=100&filter=from-pub-date:${cr.year},until-pub-date:${cr.year}`)
  if (!near.ok) { failed.negatives++; return }
  near.body.message.items.map(fromCrossrefWork).filter(n => n.title && normalizeWorkId('doi', n.ids.doi) !== doi)
    .map(n => [textSimilarity(oa.title, n.title), n]).sort((x, y) => y[0] - x[0]).slice(0, 4)
    .forEach(([, n]) => add(false, 'same-journal-and-year', language, oa, n))
}))

const tally = rows => {
  const t = { pairs: rows.length, positives: 0, merged_correctly: 0, negatives: 0, merged_wrongly: 0, classes: {} }
  for (const p of rows) {
    const merged = AUTO_MERGE.has(p.match)
    if (p.label) { t.positives++; if (merged) t.merged_correctly++ } else { t.negatives++; if (merged) t.merged_wrongly++ }
    const c = (t.classes[p.match] ??= { same: 0, different: 0 })
    c[p.label ? 'same' : 'different']++
  }
  t.recall = t.positives ? t.merged_correctly / t.positives : null
  t.precision = t.merged_correctly + t.merged_wrongly ? t.merged_correctly / (t.merged_correctly + t.merged_wrongly) : null
  return t
}
const group = key => Object.fromEntries([...new Set(pairs.map(p => p[key]))].sort().map(k => [k, tally(pairs.filter(p => p[key] === k))]))
const summary = { version: WORK_MATCH_VERSION, evaluated_at: new Date().toISOString().slice(0, 10), sampled_works: sample.length, failed, all: tally(pairs), by_kind: group('kind'), by_language: group('language'), wrong_merges: pairs.filter(p => !p.label && AUTO_MERGE.has(p.match)) }
writeFileSync(join(out, 'pairs.jsonl'), pairs.map(p => JSON.stringify(p)).join('\n') + '\n')
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify({ ...summary, wrong_merges: summary.wrong_merges.length }, null, 1))
