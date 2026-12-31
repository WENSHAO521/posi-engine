#!/usr/bin/env node
/**
 * Which permanent POSI-J id each entry of the global journal corpus belongs to, and where the entries of an earlier
 * corpus went. Reads only; the corpus and the registry are left as they are.
 *
 *   node scripts/identity/resolve-corpus-identities.mjs --corpus <global-corpus.json[.gz]> --posi-data <checkout> --out <dir> [--previous <global-corpus.json[.gz]>]
 *
 * Writes journal-identities.jsonl, corpus-successors.jsonl (with --previous) and summary.json.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { parseSupersessionCsv } from '../../src/data-integrity.mjs'
import { buildSupersessionMap } from '../../src/migration/supersession.mjs'
import { corpusSuccessors, indexRegistry, resolveCorpusIdentities } from '../../src/identity/journal-identity.mjs'

const out = arg('out'), data = arg('posi-data')
if (!out || !data || !arg('corpus')) { console.error('Usage: --corpus <json[.gz]> --posi-data <dir> --out <dir> [--previous <json[.gz]>]'); process.exit(1) }
const load = f => JSON.parse((f.endsWith('.gz') ? gunzipSync(readFileSync(f)) : readFileSync(f)).toString('utf-8'))
const records = []
const core = join(data, 'journals/core')
for (const { name: shard } of readdirSync(core, { withFileTypes: true }).filter(d => d.isDirectory())) for (const f of readdirSync(join(core, shard))) if (f.endsWith('.json')) records.push(JSON.parse(readFileSync(join(core, shard, f), 'utf-8')))
for (const f of readdirSync(join(data, 'journals/discovered'))) if (f.endsWith('.jsonl')) records.push(...readJsonl(join(data, 'journals/discovered', f)))
const registered = records.map(r => ({ id: r.id, title: r.title, issns: [r.identifiers?.issn_l, r.identifiers?.issn_print, r.identifiers?.issn_online] }))
const supersession = buildSupersessionMap(parseSupersessionCsv(readFileSync(join(data, 'registry/superseded-ids.csv'), 'utf-8')))

const corpus = load(arg('corpus'))
const identities = resolveCorpusIdentities(corpus, indexRegistry(registered, supersession))
const tally = (rows, key) => rows.reduce((a, r) => { a[r[key]] = (a[r[key]] ?? 0) + 1; return a }, {})
mkdirSync(out, { recursive: true })
const write = (name, rows) => writeFileSync(join(out, name), rows.map(r => JSON.stringify(r)).join('\n') + '\n')
write('journal-identities.jsonl', identities)
const summary = { corpus: corpus.length, registered_records: registered.length, keyed_by_permanent_id: identities.filter(i => i.corpus_id === i.posi_journal_id).length, status: tally(identities, 'status') }
if (arg('previous')) {
  const successors = corpusSuccessors(load(arg('previous')), corpus)
  write('corpus-successors.jsonl', successors)
  summary.gone_keys = { total: successors.length, status: tally(successors, 'status'), title_changed: successors.filter(s => s.same_title === false).length }
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
