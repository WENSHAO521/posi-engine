#!/usr/bin/env node
/**
 * The register of retractions, corrections and expressions of concern (posi-data/WORK-UPDATES-1.0-SPEC.md).
 * Publishes nothing and changes no metric.
 *
 *   node scripts/updates/build-register.mjs --in <dir> --out <dir> [--previous <register.jsonl.gz>] [--observed 2026-12-31]
 *
 * --in holds crossref-*.jsonl.gz and pubmed-*.jsonl.gz (harvest-crossref.mjs, check-flagged.mjs, harvest-pubmed.mjs) and
 * retraction_watch.csv (https://gitlab.com/crossref/retraction-watch-data). --previous is the last edition: records
 * keep their ids and the day they were first seen, and nothing is dropped. Writes register.jsonl.gz, conflicts.json
 * and summary.json.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readHarvests, readLines, writeLines } from './lib.mjs'
import { arg } from '../global/lib.mjs'
import { REGISTER_VERSION } from '../../src/updates/kinds.mjs'
import { buildRegister } from '../../src/updates/register.mjs'

const dir = arg('in'), out = arg('out'), observedAt = arg('observed', new Date().toISOString().slice(0, 10))
if (!dir || !out) { console.error('Usage: --in <dir> --out <dir> [--previous <register.jsonl.gz>] [--observed YYYY-MM-DD]'); process.exit(1) }
mkdirSync(out, { recursive: true })
const { events, watch } = readHarvests(dir)
const { records, conflicts, misplaced } = buildRegister(events, { observedAt, previous: arg('previous') ? readLines(arg('previous')) : [] })
writeLines(join(out, 'register.jsonl.gz'), records)
writeFileSync(join(out, 'conflicts.json'), JSON.stringify(conflicts, null, 1) + '\n')

const count = (list, f) => Object.fromEntries([...list.reduce((m, x) => { for (const k of [f(x)].flat()) m.set(k, (m.get(k) ?? 0) + 1); return m }, new Map())].sort((a, b) => b[1] - a[1]))
const back = records.filter(r => ['retracted', 'withdrawn'].includes(r.status))
const summary = {
  register_version: REGISTER_VERSION, observed_at: observedAt, retraction_watch_sha256: watch.sha256,
  retraction_watch_rows: watch.rows, retraction_watch_without_identifier: watch.unidentified,
  events: count(events, e => e.source), events_by_kind: count(events, e => `${e.source}:${e.kind}`),
  works: records.length, status: count(records, r => r.status), updates: count(records.flatMap(r => r.updates), u => u.kind),
  no_longer_reported: records.flatMap(r => r.updates).filter(u => !u.still_reported).length,
  taken_back: {
    works: back.length, without_doi: back.filter(r => !r.ids.doi).length, certainty: count(back, r => r.certainty),
    sources: count(back, r => r.updates.filter(u => u.date === r.taken_back_on && ['retraction', 'withdrawal', 'removal'].includes(u.kind)).at(-1)?.sources.join('+') ?? 'undated'),
    date_precision: count(back, r => r.taken_back_precision ?? 'none'), by_year: count(back, r => r.taken_back_on?.slice(0, 4) ?? 'none'),
  },
  identity_conflicts: conflicts.length, marks_on_the_notice_left_out: misplaced.length,
  register_sha256: createHash('sha256').update(records.map(r => JSON.stringify(r) + '\n').join('')).digest('hex'),
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
