#!/usr/bin/env node
/**
 * Checks of a register run: do publishers' own titles say what the register says, do the sources agree on the dates,
 * and does plain code over the raw relations give the counts of measure-policy.mjs?
 *
 *   node scripts/updates/validate.mjs --graph <dir> --register <register.jsonl.gz> --measure <dir> --out validation.json [--sample 100]
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NO_CACHE, readLines } from './lib.mjs'
import { arg } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { ITEM_TYPES, WINDOWS } from '../../src/indicators/definitions.mjs'
import { createSourceClient } from '../../src/sources/client.mjs'
import { TAKEN_BACK } from '../../src/updates/kinds.mjs'
import { isNoticeTitle, titleMarkEvent } from '../../src/updates/parse.mjs'
import { citationCounts } from '../../src/updates/policy.mjs'
import { firstDay } from '../../src/updates/register.mjs'

const graph = arg('graph'), out = arg('out'), size = Math.min(100, Number(arg('sample', 100)))
if (!graph || !out || !arg('register') || !arg('measure')) { console.error('Usage: --graph <dir> --register <register.jsonl.gz> --measure <dir> --out <file> [--sample 100]'); process.exit(1) }
const records = readLines(arg('register')), back = records.filter(r => r.certainty)
const evidenceOf = r => r.updates.filter(u => TAKEN_BACK.includes(u.kind)).flatMap(u => u.evidence)

// 1. Titles. The sample is drawn by a hash of the id, so a rerun draws the same works.
const strata = { several_sources: r => r.certainty === 'several_sources', only_retraction_watch: r => only(r, 'retraction_watch'), only_pubmed: r => only(r, 'pubmed'), only_crossref_notice: r => only(r, 'crossref') && evidenceOf(r).some(e => e.date), only_crossref_own_record: r => only(r, 'crossref') && !evidenceOf(r).some(e => e.date || e.record.endsWith('#title')) }
function only(r, source) { return r.certainty === 'one_source' && evidenceOf(r)[0].source === source }
const draw = r => createHash('sha256').update(`updates:${r.posi_work_id}`).digest('hex')
const client = createSourceClient('crossref', { uses: ['bulk'], minIntervalMs: 1100, timeoutMs: 120_000, maxAttempts: 10, cache: NO_CACHE })
const titles = {}
for (const [name, test] of Object.entries(strata)) {
  const all = back.filter(r => test(r) && r.ids.doi && !r.ids.doi[0].includes(',')), dois = all.map(r => [draw(r), r.ids.doi[0]]).sort().slice(0, size).map(x => x[1])
  const res = await client.get(`https://api.crossref.org/works?filter=${dois.map(d => `doi:${encodeURIComponent(d)}`).join(',')}&select=DOI,title&rows=100`)
  if (!res.ok) throw new Error(`Crossref did not answer: ${res.error}`)
  const items = res.body.message.items, unmarked = items.filter(i => !titleMarkEvent(i) && !isNoticeTitle(i.title?.[0])) // IEEE retitles the work itself "Notice of Retraction: ..."
  titles[name] = { works: all.length, sampled: dois.length, at_crossref: items.length, title_says_so: items.length - unmarked.length, not_marked: unmarked.map(i => ({ doi: i.DOI, title: (i.title?.[0] ?? '').slice(0, 120) })) }
}

// 2. Dates of the same retraction in two sources, both exact to the day.
const dates = {}
for (const [a, b] of [['retraction_watch', 'pubmed'], ['retraction_watch', 'crossref'], ['pubmed', 'crossref']]) {
  const gaps = back.map(r => { const day = s => evidenceOf(r).filter(e => e.source === s && e.date_precision === 'day').map(e => e.date).sort()[0]; const [x, y] = [day(a), day(b)]; return x && y ? Math.abs(new Date(x) - new Date(y)) / 86_400_000 : null }).filter(g => g != null)
  const share = n => Number((gaps.filter(g => g <= n).length / gaps.length).toFixed(4))
  dates[`${a}/${b}`] = { works: gaps.length, same_day: share(0), within_31_days: share(31), within_a_year: share(365) }
}

// 3. Three journals counted again, citation by citation: the most changed of each indicator that has under 3,000 items.
const db = await openDuck({ memory: '7GB' })
const { metric_year: year } = JSON.parse(readFileSync(join(arg('measure'), 'measure.json'), 'utf-8'))
const lines = readLines(join(arg('measure'), 'journal-differences.jsonl.gz')), byDoi = new Map(back.flatMap(r => (r.ids.doi ?? []).map(d => [d, r])))
const recount = []
for (const k of ['pci', 'pci_5yr', 'pcs']) {
  const l = lines.filter(x => x.indicator === k && x.items < 3000).sort((a, b) => Math.abs(b.added - b.removed) - Math.abs(a.added - a.removed))[0], w = WINDOWS[k](year)
  if (!l) { recount.push({ indicator: k, corpus_id: null, same: null }); continue } // no journal of that size changed
  await db.run(`CREATE OR REPLACE TEMP TABLE it AS SELECT k.w, k.doi, k.retracted FROM '${graph}/journal-works-*.parquet' k WHERE k.j IN (SELECT j FROM '${graph}/journal-sources.parquet' WHERE corpus_id = '${l.corpus_id}') AND k.y BETWEEN ${w.items[0]} AND ${w.items[1]} AND NOT k.duplicate AND k.ty IN (${ITEM_TYPES.map(t => `'${t}'`).join(', ')})`)
  await db.run(`CREATE OR REPLACE TEMP TABLE ed AS SELECT it.doi AS cited, it.retracted AS cited_flag, e.citing FROM '${graph}/edges-*.parquet' e JOIN it ON it.w = e.cited WHERE NOT e.rec AND e.y BETWEEN ${w.citing[0]} AND ${w.citing[1]}`)
  const cites = await db.rows(`SELECT ed.cited, ed.cited_flag, k.doi AS citing, k.d::VARCHAR AS d, k.retracted AS citing_flag FROM ed JOIN '${graph}/journal-works-*.parquet' k ON k.w = ed.citing WHERE k.eligible`)
  const now = cites.filter(c => !c.cited_flag && !c.citing_flag).length
  const rule = cites.filter(c => citationCounts(byDoi.get(c.cited) ?? null, byDoi.get(c.citing) ?? null, c.d)).length
  recount.push({ indicator: k, corpus_id: l.corpus_id, measured: { now: l.now, with_register: l.now + l.added - l.removed }, counted_again: { now, with_register: rule }, same: l.now === now && l.now + l.added - l.removed === rule })
}
const result = { titles, dates, recount, undated: back.filter(r => !firstDay(r.taken_back_on)).length }
writeFileSync(out, JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify({ ...result, titles: Object.fromEntries(Object.entries(titles).map(([k, v]) => [k, { ...v, not_marked: v.not_marked.slice(0, 12) }])) }, null, 2))
