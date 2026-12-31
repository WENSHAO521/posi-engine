#!/usr/bin/env node
/**
 * Which journal each OpenAlex source belongs to: the corpus entry that names it, else the one entry that holds one of
 * its ISSNs. Sources outside the corpus keep a number of their own, so that their works are still counted.
 *
 *   node scripts/graph/build-journal-sources.mjs --corpus <global-corpus.json.gz> --out <dir>
 *
 * Writes journal-sources.parquet: s (source number), j (journal number), corpus_id or null, title, issn_l, type, rule.
 * A source the corpus names is kept whatever type OpenAlex gives it. Run this first: extract-openalex.mjs needs the list.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { arg } from '../global/lib.mjs'
import { fileList } from '../../src/graph/openalex-sql.mjs'
import { linkSources } from '../../src/graph/inventory.mjs'
import { openDuck } from './duck.mjs'

const out = arg('out')
if (!out || !arg('corpus')) { console.error('Usage: --corpus <json.gz> --out <dir>'); process.exit(1) }
mkdirSync(out, { recursive: true })
const BASE = 'https://openalex.s3.amazonaws.com'
const manifest = await (await fetch(`${BASE}/data/parquet/sources/manifest.json`)).json()
const db = await openDuck({ web: true, threads: 2 })
const corpus = JSON.parse(gunzipSync(readFileSync(arg('corpus'))).toString('utf-8'))
const named = corpus.filter(e => e.openalex_source_id).map(e => Number(e.openalex_source_id.slice(1)))
await db.run(`CREATE TEMP TABLE named AS SELECT unnest([${named.join(', ')}]::BIGINT[]) AS s`)
const sources = await db.rows(`SELECT try_cast(regexp_extract(id, '/S(\\d+)$', 1) AS BIGINT) AS s, display_name AS title, issn_l, type, to_json(issn)::VARCHAR AS issns
  FROM read_parquet(${fileList(manifest.files.map(f => f.url.replace(/^s3:\/\/openalex/, BASE)))}, hive_partitioning = false) WHERE type = 'journal' OR try_cast(regexp_extract(id, '/S(\\d+)$', 1) AS BIGINT) IN (SELECT s FROM named) ORDER BY s`)
const { rows, summary } = linkSources(sources.map(r => ({ ...r, issns: JSON.parse(r.issns ?? '[]') })), corpus)
const tmp = join(out, 'journal-sources.jsonl')
writeFileSync(tmp, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
await db.parquet(`SELECT * FROM read_json('${tmp}', format = 'newline_delimited', columns = {s: 'BIGINT', j: 'BIGINT', corpus_id: 'VARCHAR', title: 'VARCHAR', issn_l: 'VARCHAR', type: 'VARCHAR', rule: 'VARCHAR'}) ORDER BY s`, join(out, 'journal-sources.parquet'))
rmSync(tmp)
writeFileSync(join(out, 'journal-sources.json'), JSON.stringify({ snapshot: manifest.date, corpus: corpus.length, ...summary, not_typed_journal: rows.filter(r => r.type !== 'journal').length }, null, 2) + '\n')
console.log(JSON.stringify(summary))
