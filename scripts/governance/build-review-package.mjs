#!/usr/bin/env node
/**
 * build-review-package.mjs — what an independent reviewer needs to check the results of the related parties' journals
 * (posi-data GOVERNANCE-1.0.md § 5): every Core Collection result, whether the journal belongs to a related party, and
 * whether its AJR-E rating follows from the evidence stored in posi-data. It judges nothing and changes no result.
 *
 * Usage: node scripts/governance/build-review-package.mjs <posi-data> --out <dir>
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { rateJournal } from '../../src/ajr-e-rerate.mjs'
import { getAJRRating, getPQFStatus } from '../../src/evaluation.mjs'
import { relatedPartyOf } from '../../src/governance.mjs'
import { isWithdrawn } from '../../src/withdrawn.mjs'

const { values, positionals: [dir] } = parseArgs({ allowPositionals: true, options: { out: { type: 'string' } } })
if (!dir || !values.out) { console.error('Usage: node scripts/governance/build-review-package.mjs <posi-data> --out <dir>'); process.exit(1) }

const json = path => (existsSync(join(dir, path)) ? JSON.parse(readFileSync(join(dir, path), 'utf-8')) : null)
const { parties } = json('governance/related-parties.json')
const round = n => Math.round(n * 10) / 10
const median = list => { const s = [...list].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** Same status, total and sub-scores as published, and the same rating, from stored evidence on the published date. */
function reproduces(j) {
  const was = j.early_stage_rating
  const now = rateJournal({
    journal: j, journalEvidence: json(`evidence/journals/${j.posi_id}.json`), worksEvidence: json(`evidence/works/${j.posi_id}.json`),
    ratingDate: new Date(`${was.rated_at}T00:00:00Z`),
  })
  const rating = ['official', 'provisional'].includes(now.rating_status) ? getAJRRating(now.total) : null
  return now.rating_status === was.rating_status && now.total === was.total && rating === was.rating
    && JSON.stringify(now.subfactors) === JSON.stringify(was.subfactors)
}

const factors = ['jtf', 'mqf', 'egf', 'tdf', 'cvf', 'rif']
const rows = json('corpus/core-collection.json').filter(j => !isWithdrawn(j)).map(j => {
  const party = relatedPartyOf(j, parties)
  const r = j.early_stage_rating
  return {
    posi_id: j.posi_id, title: j.title, publisher: j.publisher, relation: party?.relation ?? 'none', website: j.website_url,
    pqf_total: j.pqf?.total ?? null, pqf_status: getPQFStatus(j.pqf?.total), ...Object.fromEntries(factors.map(f => [`pqf_${f}`, j.pqf?.subfactors?.[f] ?? null])),
    pqf_date: j.pqf?.evaluated_at ?? null, pqf_version: j.pqf?.version ?? null,
    ajr_stage: r?.lifecycle_stage ?? null, ajr_status: r?.rating_status ?? null, ajr_total: r?.total ?? null, ajr_rating: r?.rating ?? null,
    ajr_date: r?.rated_at ?? null, ajr_version: r?.version ?? null, ajr_reproduced: r ? reproduces(j) : null,
  }
})

const group = name => {
  const g = rows.filter(r => r.relation === name)
  const mean = key => round(g.reduce((s, r) => s + r[key], 0) / g.length)
  const rated = g.filter(r => r.ajr_total != null)
  return {
    relation: name, journals: g.length,
    pqf: { mean: mean('pqf_total'), median: median(g.map(r => r.pqf_total)), min: Math.min(...g.map(r => r.pqf_total)), max: Math.max(...g.map(r => r.pqf_total)), below_70: g.filter(r => r.pqf_total < 70).length, factor_means: Object.fromEntries(factors.map(f => [f, mean(`pqf_${f}`)])) },
    ajr: { rated: rated.length, median: rated.length ? median(rated.map(r => r.ajr_total)) : null, reproduced: g.filter(r => r.ajr_reproduced).length },
  }
}
const summary = { core_journals: rows.length, ajr_reproduced: rows.filter(r => r.ajr_reproduced).length, groups: [...new Set(rows.map(r => r.relation))].map(group) }

const cell = v => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v))
mkdirSync(values.out, { recursive: true })
writeFileSync(join(values.out, 'results.csv'), [Object.keys(rows[0]).join(','), ...rows.map(r => Object.values(r).map(cell).join(','))].join('\n') + '\n')
writeFileSync(join(values.out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
