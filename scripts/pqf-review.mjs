#!/usr/bin/env node
/**
 * pqf-review.mjs — the yearly PQF review of the Core Collection.
 *
 * Certification is reassessed once a year. A review is due one year after
 * `pqf.evaluated_at` in posi-data's corpus/core-collection.json; a journal with
 * no PQF yet is due at once. Each one is scored again with src/core-pqf.mjs
 * (PQF v1.0, unchanged criteria).
 *
 * The new score is written when every source answered, the score is Eligible
 * (>= 70) and it is not more than 10 points below the last one. Everything else
 * is left as it is and listed for editorial review: by the published policy a
 * score below 70 needs an editorial decision, and a sudden fall is more often a
 * broken page than a changed journal. Certification is never changed here.
 *
 * Usage: node scripts/pqf-review.mjs --corpus <core-collection.json> [--write]
 *          [--report <file.md>] [--days 45] [--today YYYY-MM-DD]
 *          [--only code,code]   score these journals now, due or not
 *
 * --report gets the journals left for review (empty file when there are none).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { isWithdrawn } from '../src/withdrawn.mjs'
import { scoreCoreJournal, withPqf } from '../src/core-pqf.mjs'

const DAY = 86_400_000
const ELIGIBLE = 70
const MAX_FALL = 10

/** Journals whose review is overdue or due within `days` of `today`, oldest first. */
export function dueReviews(journals, today, days) {
  const now = Date.parse(today)
  if (Number.isNaN(now)) throw new Error(`invalid date "${today}"`)
  const due = []
  for (const journal of journals) {
    if (isWithdrawn(journal)) continue
    const evaluated = journal.pqf?.evaluated_at
    if (!evaluated) { due.push({ journal, evaluated: null, due: today }); continue }
    const date = new Date(evaluated)
    if (Number.isNaN(date.getTime())) throw new Error(`${journal.posi_id}: invalid pqf.evaluated_at "${evaluated}"`)
    date.setUTCFullYear(date.getUTCFullYear() + 1)
    if (date.getTime() <= now + days * DAY) due.push({ journal, evaluated: evaluated.slice(0, 10), due: date.toISOString().slice(0, 10) })
  }
  return due.sort((a, b) => a.due.localeCompare(b.due) || a.journal.posi_id.localeCompare(b.journal.posi_id))
}

/** Why a result needs an editor, or null when it can be written. */
export function reviewReason({ scores, missing }, previous) {
  if (!scores) return `could not be scored, no answer from: ${missing.join(', ')}; tried again next month`
  if (scores.total < ELIGIBLE) return `below ${ELIGIBLE}: an editorial decision is needed`
  if (previous != null && previous - scores.total > MAX_FALL) return `fell by ${previous - scores.total} points: check before accepting`
  return null
}

const cell = v => String(v).replace(/\|/g, '\\|').replace(/\n/g, ' ')

export function buildReport(rows) {
  if (!rows.length) return ''
  return [
    'These Core Collection journals were due for their yearly PQF review and need an editor. Their published PQF has not been changed. The new score uses the published PQF v1.0 criteria.',
    '',
    '| POSI ID | Journal | Published PQF | New score | Subfactors (JTF/MQF/EGF/TDF/CVF/RIF) | Due | Reason |',
    '|---|---|---|---|---|---|---|',
    ...rows.map(({ journal: j, result: { scores: s }, due, reason }) =>
      `| ${j.posi_id} | ${cell(j.title)} | ${j.pqf?.total ?? 'none'} | ${s?.total ?? '—'} | ${s ? [s.jtf, s.mqf, s.egf, s.tdf, s.cvf, s.rif].join('/') : '—'} | ${due} | ${cell(reason)} |`),
    '',
  ].join('\n')
}

async function main() {
  const { values } = parseArgs({
    options: {
      corpus: { type: 'string' },
      write: { type: 'boolean', default: false },
      report: { type: 'string' },
      days: { type: 'string', default: '45' },
      today: { type: 'string', default: new Date().toISOString().slice(0, 10) },
      only: { type: 'string' },
    },
  })
  const days = Number(values.days)
  if (!values.corpus || !Number.isInteger(days) || days < 0) throw new Error('Usage: pqf-review.mjs --corpus <core-collection.json> [--write] [--report <file.md>] [--days N] [--today YYYY-MM-DD] [--only codes]')
  const journals = JSON.parse(readFileSync(values.corpus, 'utf8'))
  const only = values.only?.split(',').map(s => s.trim()).filter(Boolean)
  const rows = only
    ? journals.filter(j => only.includes(j.journal_code) && !isWithdrawn(j)).map(journal => ({ journal, due: values.today }))
    : dueReviews(journals, values.today, days)
  const review = []
  let accepted = 0
  // One journal at a time: Crossref refuses bursts.
  for (const row of rows) {
    const result = await scoreCoreJournal(row.journal, { openAlexKey: process.env.OPENALEX_API_KEY || undefined })
    const before = row.journal.pqf?.total ?? null
    const reason = reviewReason(result, before)
    console.log(`${row.journal.journal_code}: ${before ?? 'none'} -> ${result.scores?.total ?? '—'}${reason ? ` (review: ${reason})` : ''}`)
    if (reason) { review.push({ ...row, result, reason }); continue }
    journals[journals.indexOf(row.journal)] = withPqf(row.journal, result.scores, values.today)
    accepted++
  }
  console.log(`${rows.length} due, ${accepted} accepted, ${review.length} for review`)
  if (values.write && accepted) writeFileSync(values.corpus, JSON.stringify(journals, null, 2) + '\n')
  if (values.report) writeFileSync(values.report, buildReport(review))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(err => { console.error(err); process.exit(1) })
}
