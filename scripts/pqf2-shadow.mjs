#!/usr/bin/env node
/**
 * pqf2-shadow.mjs — PQF 2.0 for a list of journals, as an experiment.
 *
 * Reads each journal's public site and writes one JSON line per journal with a
 * record for every criterion. Writes nothing to posi-data and never touches a
 * published PQF: PQF v1.0 stays in force (scripts/pqf-review.mjs).
 *
 * Usage: node scripts/pqf2-shadow.mjs --journals <file.json|jsonl> --out <results.jsonl>
 *          [--reviews <reviews.jsonl>] [--concurrency 24] [--today YYYY-MM-DD] [--only code,code]
 *          [--directory <discovered-screening or journals .json/.jsonl with website_url>]...
 *
 * --journals: records with posi_id, journal_code, title, website_url, publisher, language
 *             (posi-data corpus/core-collection.json, or a list from scripts/pqf2-sample.mjs).
 * --out:      journals already in the file are skipped, so a stopped run resumes.
 * --directory: every journal address known, so that pages of other journals on a shared host are left alone.
 * --reviews:  reviewers' decisions and appeals (src/pqf2/status.mjs), optional.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { isWithdrawn } from '../src/withdrawn.mjs'
import { PQF2_VERSION } from '../src/pqf2/criteria.mjs'
import { crawlJournal } from '../src/pqf2/crawl.mjs'
import { assessJournal } from '../src/pqf2/assess.mjs'
import { applyReviews, expireEvidence, pqf2Counts, pqf2Outcome } from '../src/pqf2/status.mjs'

const lines = path => readFileSync(path, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
const load = f => (f.endsWith('.json') ? JSON.parse(readFileSync(f, 'utf8')) : lines(f))
const { values } = parseArgs({ options: {
  journals: { type: 'string' }, out: { type: 'string' }, reviews: { type: 'string' }, only: { type: 'string' }, directory: { type: 'string', multiple: true, default: [] },
  concurrency: { type: 'string', default: '24' }, today: { type: 'string', default: new Date().toISOString().slice(0, 10) },
} })
const concurrency = Number(values.concurrency)
if (!values.journals || !values.out || !Number.isInteger(concurrency) || concurrency < 1) {
  console.error('Usage: pqf2-shadow.mjs --journals <file> --out <results.jsonl> [--reviews <file>] [--concurrency N] [--today YYYY-MM-DD] [--only codes]')
  process.exit(1)
}
const only = values.only?.split(',').map(s => s.trim())
const reviews = values.reviews ? lines(values.reviews) : []
const done = new Set(existsSync(values.out) ? lines(values.out).map(r => r.posi_id) : [])
if (!done.size) writeFileSync(values.out, '')
const journals = load(values.journals)
  .filter(j => !isWithdrawn(j) && !done.has(j.posi_id) && (!only || only.includes(j.journal_code)))

// Journals of one host one after another, hosts side by side.
const byHost = new Map()
for (const j of journals) {
  let host = j.posi_id
  try { host = new URL(j.website_url).hostname } catch { /* no usable address: its own group */ }
  byHost.set(host, [...(byHost.get(host) ?? []), j])
}
const addresses = new Map()
for (const r of [values.journals, ...values.directory].flatMap(load)) {
  try { const h = new URL(r.website_url).hostname.replace(/^www\./, ''); addresses.set(h, (addresses.get(h) ?? new Set()).add(r.website_url)) } catch { /* no usable address */ }
}
const siblingsOf = j => { try { return [...(addresses.get(new URL(j.website_url).hostname.replace(/^www\./, '')) ?? [])].filter(a => a !== j.website_url) } catch { return [] } }
const groups = [...byHost.values()].sort((a, b) => b.length - a.length)
const tally = {}
const worker = async () => {
  for (let g; (g = groups.shift());) for (const j of g) {
    const crawl = await crawlJournal(j, { siblings: siblingsOf(j) })
    const a = assessJournal(j, crawl, values.today)
    const criteria = expireEvidence(applyReviews(a.criteria, reviews.filter(r => r.posi_id === j.posi_id)), values.today)
    const outcome = pqf2Outcome(criteria)
    tally[outcome.status] = (tally[outcome.status] ?? 0) + 1
    appendFileSync(values.out, JSON.stringify({
      posi_id: j.posi_id, journal_code: j.journal_code, title: j.title, website_url: j.website_url ?? null, methodology_version: PQF2_VERSION, official: false, assessed_at: values.today,
      outcome, counts: pqf2Counts(criteria), site: { readable: a.readable, blocked_reason: a.blocked_reason, pages_read: a.pages_read, languages: a.languages },
      pages: crawl.pages.map(p => ({ url: p.url, fetch_status: p.fetch_status, http_status: p.http_status })), criteria,
    }) + '\n')
  }
}
await Promise.all(Array.from({ length: concurrency }, worker))
console.log(`${PQF2_VERSION}: ${journals.length} journals, ${JSON.stringify(tally)}`)
