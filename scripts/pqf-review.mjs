#!/usr/bin/env node
/**
 * pqf-review.mjs — prepares the yearly PQF review of the Core Collection.
 *
 * Certification is reassessed once a year. A review is due one year after
 * `pqf.evaluated_at` in posi-data's corpus/core-collection.json. For every
 * journal overdue or due within --days this gathers the evidence again and
 * computes the automated pre-score (scripts/directory/auto-pqf.mjs), and prints
 * a Markdown report; it prints nothing when no review is due.
 *
 * It writes no score. The pre-score reads the journal's home page and registry
 * records only, so it is not comparable point for point with the editorial PQF
 * score, and the published policy leaves the decision to editorial evaluation.
 *
 * Usage: node scripts/pqf-review.mjs --corpus <core-collection.json>
 *          [--days 45] [--today YYYY-MM-DD] [--no-prescore]
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { getPQFStatus } from '../src/evaluation.mjs'
import { isWithdrawn } from '../src/withdrawn.mjs'
import { prescoreJournal } from './directory/auto-pqf.mjs'

const DAY = 86_400_000

/** Journals whose review is overdue or due within `days` of `today`, oldest first. */
export function dueReviews(journals, today, days) {
  const now = Date.parse(today)
  if (Number.isNaN(now)) throw new Error(`invalid date "${today}"`)
  const due = []
  for (const journal of journals) {
    if (isWithdrawn(journal)) continue
    const evaluated = journal.pqf?.evaluated_at
    if (!evaluated) continue // never evaluated: no yearly review to repeat
    const date = new Date(evaluated)
    if (Number.isNaN(date.getTime())) throw new Error(`${journal.posi_id}: invalid pqf.evaluated_at "${evaluated}"`)
    date.setUTCFullYear(date.getUTCFullYear() + 1)
    if (date.getTime() <= now + days * DAY) {
      due.push({ journal, evaluated: evaluated.slice(0, 10), due: date.toISOString().slice(0, 10), overdue: date.getTime() < now })
    }
  }
  return due.sort((a, b) => a.due.localeCompare(b.due) || a.journal.posi_id.localeCompare(b.journal.posi_id))
}

const cell = v => String(v).replace(/\|/g, '\\|').replace(/\n/g, ' ')

export function buildReport(rows) {
  if (!rows.length) return ''
  return [
    'These Core Collection journals are due for their yearly PQF review. A journal leaves this list when its `pqf.evaluated_at` in posi-data is updated.',
    '',
    'The pre-score is automated, from the home page and registry records only. It is evidence for the review, not a decision, and is not comparable point for point with the editorial score.',
    '',
    '| POSI ID | Journal | Current PQF | Status | Automated pre-score | Evaluated | Review due |',
    '|---|---|---|---|---|---|---|',
    ...rows.map(({ journal: j, prescore, evaluated, due, overdue }) => {
      const pre = prescore === undefined ? '—'
        : prescore === null ? 'no evidence could be read'
          : `${prescore.total}${prescore.usedDoajFallback ? ' (from DOAJ, site unreachable)' : ''}`
      return `| ${j.posi_id} | ${cell(j.title)} | ${j.pqf.total} | ${getPQFStatus(j.pqf.total)} | ${pre} | ${evaluated} | ${due}${overdue ? ' (overdue)' : ''} |`
    }),
  ].join('\n')
}

async function main() {
  const { values } = parseArgs({
    options: {
      corpus: { type: 'string' },
      days: { type: 'string', default: '45' },
      today: { type: 'string', default: new Date().toISOString().slice(0, 10) },
      'no-prescore': { type: 'boolean', default: false },
    },
  })
  const days = Number(values.days)
  if (!values.corpus || !Number.isInteger(days) || days < 0) throw new Error('Usage: pqf-review.mjs --corpus <core-collection.json> [--days N] [--today YYYY-MM-DD] [--no-prescore]')
  const rows = dueReviews(JSON.parse(readFileSync(values.corpus, 'utf8')), values.today, days)
  if (!values['no-prescore']) {
    for (const row of rows) {
      const j = row.journal
      row.prescore = await prescoreJournal({
        issnOnline: j.issn_online ?? null,
        issnPrint: j.issn_print ?? null,
        openalex_source_id: j.openalex_source_id ?? null,
        article_count: j.article_count ?? 0,
        website_url: j.website_url || null,
      })
    }
  }
  const report = buildReport(rows)
  if (report) console.log(report)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(err => { console.error(err); process.exit(1) })
}
