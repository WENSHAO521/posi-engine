#!/usr/bin/env node
/**
 * Checks of a detect.mjs run. Writes totals only; the lines of named journals go to the console with --show.
 *
 *   node scripts/integrity/validate.mjs --graph <dir> --signals <dir of detect> --indicators <indicators.jsonl.gz of the same graph> --core <core-collection.json> --parties <related-parties.json> --out <json> [--show]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg, flag } from '../global/lib.mjs'
import { openDuck } from '../graph/duck.mjs'
import { relatedPartyOf } from '../../src/governance.mjs'

const graph = arg('graph'), dir = arg('signals'), db = await openDuck({ memory: '6GB' })
const lines = path => gunzipSync(readFileSync(path)).toString('utf-8').trim().split('\n').map(l => JSON.parse(l))
const signals = new Map(lines(join(dir, 'signals.jsonl.gz')).map(l => [l.corpus_id, l.years])), summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf-8')), years = Object.keys(summary.years), Y = years.at(-1)
const share = (a, b) => (b ? Number((a / b).toFixed(4)) : null), tally = (list, f) => { const o = {}; for (const x of list) { const k = f(x); o[k] = (o[k] ?? 0) + 1 } return o }
const out = { version: summary.version, signals_sha256: summary.signals_sha256 }

// 1. The same counts as the shadow PCI, which was built another way from the same relations.
const pci = lines(arg('indicators')).filter(l => l.pci.items), mine = new Map((await db.rows(`SELECT s.corpus_id, r.* FROM '${dir}/received.parquet' r JOIN (SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL) s USING (j) WHERE t = ${Y}`)).map(r => [r.corpus_id, r]))
out.same_as_pci = { journals: pci.length, equal: pci.filter(l => { const r = mine.get(l.corpus_id); return r && r.items === l.pci.items && r.c === l.pci.citations && r.own === l.pci.self_citations }).length }

// 2. Journals whose impact factor was withheld.
const listed = JSON.parse(readFileSync(fileURLToPath(new URL('./jcr-suppressions.json', import.meta.url)), 'utf-8'))
const byIssn = new Map((await db.rows(`SELECT issn_l, min(corpus_id) AS id, min(title) AS title FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL AND issn_l IS NOT NULL GROUP BY issn_l`)).map(r => [r.issn_l, r]))
// The ISSN-L of OpenAlex and that of the corpus can differ.
for (const [, j] of [...byIssn]) if (!byIssn.has(j.id.slice(6))) byIssn.set(j.id.slice(6), j)
const issns = new Map((await db.rows(`SELECT issn_l, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL`)).map(r => [r.corpus_id, r.issn_l]))
out.withheld_elsewhere = {}
const outcome = v => (!v || v.status === 'NOT_ASSESSED' ? 'not_assessed' : v.status === 'RISK_FLAG' ? 'flagged' : v.reasons.includes('self_citation_not_observable') ? 'self_citation_not_observable' : 'not_flagged')
const bounds = Object.fromEntries(years.map(y => { const c = [...signals.values()].filter(v => v[y]).map(v => v[y].citations).sort((a, b) => a - b); return [y, Array.from({ length: 9 }, (_, i) => c[Math.floor(c.length * (i + 1) / 10)])] }))
const decile = y => n => bounds[y].filter(b => n >= b).length
for (const [y, { journals }] of Object.entries(listed.years)) {
  const found = journals.map(({ issn, kind }) => { const j = byIssn.get(issn), v = signals.get(j?.id)?.[y]; if (flag('show')) console.log(y, kind, j?.title ?? issn, outcome(v), v?.priority ?? '', v?.citations ?? '', JSON.stringify(v?.signals.map(s => [s.signal, s.share]))); return { kind, v, result: outcome(v), id: j?.id } })
  const assessed = found.filter(f => f.v), sizes = new Set(assessed.map(f => decile(y)(f.v.citations)))
  const others = [...signals].filter(([id, v]) => v[y] && !found.some(f => f.id === id)).map(([, v]) => v[y]), rate = l => share(l.filter(v => v.status === 'RISK_FLAG').length, l.length)
  const perDecile = new Map([...sizes].map(d => [d, rate(others.filter(v => decile(y)(v.citations) === d))]))
  out.withheld_elsewhere[y] = { listed: found.length, results: Object.fromEntries(['self', 'stacking', null].map(k => [k ?? 'not_stated', tally(found.filter(f => f.kind === k), f => f.result)]).filter(([, r]) => Object.keys(r).length)), high_priority: found.filter(f => f.v?.priority === 'high').length, flagged_share_of_assessed: rate(assessed.map(f => f.v)), flagged_share_of_other_journals: rate(others), same_size_other_journals: share(assessed.reduce((s, f) => s + perDecile.get(decile(y)(f.v.citations)), 0), assessed.length) }
}

// 3. From year to year.
out.repeated = Object.fromEntries(years.slice(1).map(y => { const p = String(y - 1), both = [...signals.values()].filter(v => v[y] && v[p]), was = both.filter(v => v[p].status === 'RISK_FLAG'); return [y, { assessed_in_both: both.length, flagged_before: was.length, flagged_again: was.filter(v => v[y].status === 'RISK_FLAG').length, newly_flagged: both.filter(v => v[p].status !== 'RISK_FLAG' && v[y].status === 'RISK_FLAG').length }] }))
out.flagged_in_all_years = [...signals.values()].filter(v => years.every(y => v[y]?.status === 'RISK_FLAG')).length

// 4. Who is flagged: size, category, language.
const now = [...signals].filter(([, v]) => v[Y]).map(([id, v]) => ({ id, ...v[Y] }))
const lang = new Map((await db.rows(`SELECT s.corpus_id, mode(lang) AS lang FROM '${graph}/journal-works-*.parquet' k JOIN (SELECT DISTINCT j, corpus_id FROM '${graph}/journal-sources.parquet' WHERE corpus_id IS NOT NULL) s USING (j) WHERE y BETWEEN ${Y - 2} AND ${Y - 1} AND eligible GROUP BY ALL`)).map(r => [r.corpus_id, r.lang]))
const groups = f => Object.fromEntries([...Map.groupBy(now, f)].filter(([, l]) => l.length >= 100).sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)).map(([k, l]) => [k, { assessed: l.length, flagged: share(l.filter(v => v.status === 'RISK_FLAG').length, l.length), self_citation: share(l.filter(v => v.signals.some(s => s.signal === 'self_citation')).length, l.length), self_not_observable: share(l.filter(v => v.reasons.includes('self_citation_not_observable')).length, l.length) }]))
out.by_citations = groups(v => (v.citations < 50 ? '20-49' : v.citations < 100 ? '50-99' : v.citations < 500 ? '100-499' : v.citations < 2000 ? '500-1999' : '2000+'))
out.by_language = groups(v => lang.get(v.id) ?? 'unknown')
out.by_category = groups(v => v.category ?? 'none')

// 5. Citations known from one database only: a rise of them is mostly broad and must not raise a flag by itself.
out.rises_from_one_database = Object.fromEntries(years.map(y => [y, tally([...signals.values()].map(v => v[y]).filter(v => v?.rise && v.reasons.includes('citations_from_one_database')), v => v.rise.origin)]))

// 6. The journals of parties related to POSI, by the same rules.
const core = JSON.parse(readFileSync(arg('core'), 'utf-8')), parties = JSON.parse(readFileSync(arg('parties'), 'utf-8')).parties
const idOf = new Map(); for (const [id, issn] of issns) { if (issn) idOf.set(issn, id); if (id.startsWith('ISSNL-') && !idOf.has(id.slice(6))) idOf.set(id.slice(6), id) }
out.core_collection = {}
for (const j of core) {
  const id = [j.posi_id, idOf.get(j.issn_online), idOf.get(j.issn_print)].find(i => i && (signals.has(i) || issns.has(i))), group = relatedPartyOf(j, parties)?.relation ?? 'others', o = (out.core_collection[group] ??= { journals: 0 })
  o.journals++
  if (id) o.in_the_graph = (o.in_the_graph ?? 0) + 1
  for (const y of years) { const k = `${y}_${outcome(signals.get(id)?.[y])}`; o[k] = (o[k] ?? 0) + 1 }
}
writeFileSync(arg('out'), JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify(out, null, 2))
