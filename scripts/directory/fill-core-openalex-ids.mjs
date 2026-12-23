#!/usr/bin/env node
/**
 * fill-core-openalex-ids.mjs
 *
 * fill-openalex-ids.mjs covers the directory journals; this does the same, by
 * the same rules, for Core Collection journals with no OpenAlex source id
 * (a journal is often admitted before OpenAlex has indexed it). Writes the id
 * into corpus/core-collection.json and the journal's journals/core record.
 *
 *   node scripts/directory/fill-core-openalex-ids.mjs --data <posi-data> --directory <work/baseline.json> [--write]
 *
 * --directory: the exported directory records, so that an id one of them holds is not given twice.
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { isWithdrawn } from '../../src/withdrawn.mjs'
import { lookup, needingIds, planFills } from './fill-openalex-ids.mjs'

const { values } = parseArgs({ options: { data: { type: 'string' }, directory: { type: 'string' }, write: { type: 'boolean', default: false } } })
if (!values.data || !values.directory) throw new Error('Usage: fill-core-openalex-ids.mjs --data <posi-data> --directory <records.json> [--write]')
const load = f => JSON.parse(readFileSync(f, 'utf8'))
const save = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2) + '\n')

const corpusFile = join(values.data, 'corpus/core-collection.json')
const corpus = load(corpusFile)
const core = corpus.filter(j => !isWithdrawn(j))
const todo = needingIds(core)
const sourceByIssn = new Map()
for (const issn of new Set(todo.flatMap(j => [j.issn_online, j.issn_print].filter(Boolean).map(i => i.trim().toUpperCase())))) {
  const r = await lookup(issn, process.env.OPENALEX_API_KEY || undefined)
  if (r.done) sourceByIssn.set(issn, r.id)
}
const held = load(values.directory).filter(r => r.openalex_source_id)
const { fills, skipped, notFound, notLookedUp } = planFills([...core, ...held], sourceByIssn)
console.log(`fill-core-openalex-ids: ${todo.length} core journals without an OpenAlex id; filled ${fills.size}, unknown to OpenAlex ${notFound}, skipped ${skipped.length}, not looked up ${notLookedUp}`)
for (const s of skipped) console.log(`  skipped ${s.journal_code}: ${s.reason} (${s.source_ids.join(', ')})`)

if (values.write && fills.size) {
  const now = new Date().toISOString()
  const files = readdirSync(join(values.data, 'journals/core'), { recursive: true }).map(String)
  for (const j of corpus) {
    const id = fills.get(j.id)
    if (!id) continue
    const name = files.find(f => f.endsWith(`${j.posi_id}.json`))
    if (!name) throw new Error(`no journals/core record for ${j.posi_id}`)
    const file = join(values.data, 'journals/core', name)
    const rec = load(file)
    rec.identifiers.openalex_source_id = id
    rec.provenance = [...(rec.provenance ?? []), { source: 'openalex', source_record_id: id, retrieved_at: now, license: 'CC0-1.0' }]
    rec.updated_at = now
    save(file, rec)
    j.openalex_source_id = id
    console.log(`  ${j.posi_id} ${j.title}: ${id}`)
  }
  save(corpusFile, corpus)
}
