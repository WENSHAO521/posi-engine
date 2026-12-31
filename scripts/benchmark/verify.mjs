#!/usr/bin/env node
/**
 * Checks a benchmark snapshot against its manifest and, when the journal list is at hand, derives every total from it
 * again. With --previous, also says who joined and left since that snapshot.
 *
 *   node scripts/benchmark/verify.mjs --snapshot <dir> [--journals <journals.jsonl.gz>] [--previous <journals.jsonl.gz> [--successors <corpus-successors.jsonl>]]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg, readJsonl } from '../global/lib.mjs'
import { membershipChanges, snapshotFindings } from '../../src/benchmark/snapshot.mjs'

const dir = resolve(arg('snapshot')), own = join(dir, 'journals.jsonl.gz'), path = arg('journals') ?? (existsSync(own) ? own : null)
const read = p => gunzipSync(readFileSync(p)).toString('utf-8'), rows = text => text.split('\n').filter(Boolean).map(l => JSON.parse(l))
const files = Object.fromEntries(readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f, readFileSync(join(dir, f), 'utf-8')])), journals = path ? read(path) : null
const findings = snapshotFindings(basename(dir), files, journals)
for (const f of findings) console.error(f)
if (findings.length) process.exit(1)
console.log(`${basename(dir)}: ${journals ? 'agrees with its journal list' : 'files agree with the manifest; the journal list was not checked'}`)
if (arg('previous')) {
  if (!journals) throw new Error('--previous needs the journal list')
  const successors = new Map((arg('successors') ? readJsonl(arg('successors')) : []).filter(s => s.successor).map(s => [s.old_id, s.successor]))
  console.log(JSON.stringify(membershipChanges(rows(read(arg('previous'))).filter(r => r.benchmark).map(r => ({ id: r.corpus_id, category: r.category })), rows(journals), successors), null, 1))
}
