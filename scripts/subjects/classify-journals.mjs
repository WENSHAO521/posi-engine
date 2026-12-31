#!/usr/bin/env node
/**
 * Shadow subject classification of the journal corpus (PSC-CROSSWALK-1.0). Reads only; no corpus, ranking or
 * published category is changed.
 *
 *   node scripts/subjects/classify-journals.mjs --corpus <global-corpus.json[.gz]> --sources <file or dir> --out <dir>
 *     [--previous <journal-subjects.jsonl>] [--source-changed] [--reviews <reviews.jsonl>]
 *
 * --sources    OpenAlex source records as .jsonl or .gz: the `--keep-raw` file of harvest-openalex-snapshot.mjs, or a
 *              folder of snapshot parts. Use the snapshot, whose version is fixed.
 * --previous   last edition's output; a category then moves only when the lead is large enough, with the reason kept.
 * --source-changed  OpenAlex replaced its topic classifier since the previous edition.
 * --reviews    one decision per line: posi_id, category, reviewer, date, evidence_url, reason.
 *
 * Writes journal-subjects.jsonl, review-queue.csv and summary.json.
 */
import { createReadStream, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createGunzip, gunzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { assertUse } from '../../src/sources/registry.mjs'
import { SUBJECT_METHOD, TOPICS, applyReview, classifyJournal, settleEdition } from '../../src/subjects/classify.mjs'

const out = arg('out'), sources = arg('sources')
if (!out || !sources || !arg('corpus')) { console.error('Usage: --corpus <json[.gz]> --sources <file or dir> --out <dir>'); process.exit(1) }
assertUse('openalex_snapshot', 'bulk', 'store')
const corpus = JSON.parse((arg('corpus').endsWith('.gz') ? gunzipSync(readFileSync(arg('corpus'))) : readFileSync(arg('corpus'))).toString('utf-8'))
const wanted = new Set(corpus.map(j => j.openalex_source_id).filter(Boolean))

const found = new Map()
const files = statSync(sources).isDirectory() ? readdirSync(sources).filter(f => /\.(gz|jsonl)$/.test(f)).map(f => join(sources, f)) : [sources]
await Promise.all(files.map(async file => {
  const stream = createReadStream(file)
  for await (const line of createInterface({ input: file.endsWith('.gz') ? stream.pipe(createGunzip()) : stream, crlfDelay: Infinity })) {
    if (!line) continue
    const id = /"id"\s*:\s*"https:\/\/openalex\.org\/(S\d+)"/.exec(line)?.[1]
    if (!wanted.has(id)) continue
    const s = JSON.parse(line)
    found.set(id, classifyJournal({ works: s.works_count, topics: (s.topics ?? []).map(t => ({ id: t.id, count: t.count })) }))
  }
}))

const byId = file => new Map(readJsonl(file).map(r => [r.posi_id, r]))
const previous = arg('previous') ? byId(arg('previous')) : null
const reviews = arg('reviews') ? byId(arg('reviews')) : new Map()
const known = new Set(corpus.map(j => j.posi_id)), strays = [...reviews.keys()].filter(id => !known.has(id))
if (strays.length) throw new Error(`reviews for journals that are not in the corpus: ${strays.join(', ')}`)

const none = j => ({ ...classifyJournal({ topics: [], works: null }), reason: j.openalex_source_id ? 'openalex_source_not_in_this_snapshot' : 'not_in_openalex' })
const rows = corpus.map(j => {
  let r = found.get(j.openalex_source_id) ?? none(j)
  if (previous) r = settleEdition(previous.get(j.posi_id) ?? null, r, { sourceChanged: process.argv.includes('--source-changed') })
  if (reviews.has(j.posi_id)) r = applyReview(r, reviews.get(j.posi_id))
  return { posi_id: j.posi_id, ...r, published: { category: j.psc_category ?? null, confidence: j.psc_confidence ?? null } }
})

const tally = (list, key) => Object.fromEntries(Object.entries(list.reduce((a, r) => { const k = key(r) ?? 'none'; a[k] = (a[k] ?? 0) + 1; return a }, {})).sort())
/** Journals that rank today and would leave their category: these need eyes before any switch. */
const queue = rows.flatMap((r, i) => {
  const why = r.change?.reason === 'classifier_disagrees_with_review' ? 'classifier_disagrees_with_review'
    : r.change?.event === 'held' ? 'held_against_new_data'
      : r.confidence === 'high' && r.published.confidence === 'high' && r.primary !== r.published.category ? 'high_confidence_in_both_but_different' : null
  return why ? [{ r, title: corpus[i].title, why }] : []
}).sort((a, b) => (b.r.works ?? 0) - (a.r.works ?? 0))
const cell = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replaceAll('"', '""')}"` : String(v ?? '')

const ranks = r => r.confidence === 'high' || r.confidence === 'verified'
const summary = {
  method: SUBJECT_METHOD, shadow: true, topics_in_crosswalk: TOPICS.size, corpus: corpus.length,
  status: tally(rows, r => r.status), confidence: tally(rows, r => r.confidence), not_classified_because: tally(rows.filter(r => !r.primary), r => r.reason),
  with_discipline: rows.filter(r => r.discipline).length, in_more_than_one_category: rows.filter(r => r.primary && r.categories.length > 1).length,
  against_published: {
    high_in_both: rows.filter(r => ranks(r) && r.published.confidence === 'high').length,
    high_in_both_different_category: rows.filter(r => ranks(r) && r.published.confidence === 'high' && r.primary !== r.published.category).length,
    published_high_not_high_now: rows.filter(r => !ranks(r) && r.published.confidence === 'high').length,
    high_now_not_published_high: rows.filter(r => ranks(r) && r.published.confidence !== 'high').length,
  },
  high_confidence_by_category: tally(rows.filter(ranks), r => r.primary),
  published_high_by_category: tally(rows.filter(r => r.published.confidence === 'high'), r => r.published.category),
  changes: previous ? tally(rows, r => r.change.reason ? `${r.change.event}: ${r.change.reason}` : r.change.event) : null,
  reviewed: reviews.size, review_queue: tally(queue, q => q.why),
}
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'journal-subjects.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n')
writeFileSync(join(out, 'review-queue.csv'), 'posi_id,title,works,reason,published_category,shadow_category,shadow_share,top_topics\n' +
  queue.map(({ r, title, why }) => [r.posi_id, title, r.works, why, r.published.category, r.primary, r.share, r.evidence.slice(0, 3).map(e => TOPICS.get(e.topic.slice(1)).name).join('; ')].map(cell).join(',')).join('\n') + '\n')
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
