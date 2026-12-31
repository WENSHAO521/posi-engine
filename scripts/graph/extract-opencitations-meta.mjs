#!/usr/bin/env node
/**
 * Which OMID stands for which DOI and OpenAlex number, from the OpenCitations Meta dump (CSV in one 7z file, about
 * 8 GB, 56 GB unpacked). The archive is unpacked into a pipe, never onto the disk.
 *
 *   node scripts/graph/extract-opencitations-meta.mjs --archive <meta.7z> --out <dir> [--sevenzip 7z]
 *
 * Writes meta-ids.parquet and meta-ids.json. Get the archive from the Zenodo record named on https://download.opencitations.net/.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg } from '../global/lib.mjs'
import { assertUse } from '../../src/sources/registry.mjs'
import { metaIdsSql } from '../../src/graph/opencitations-sql.mjs'
import { openDuck } from './duck.mjs'

assertUse('opencitations', 'bulk', 'store')
const archive = arg('archive'), out = arg('out')
if (!archive || !out) { console.error('Usage: --archive <meta.7z> --out <dir>'); process.exit(1) }
mkdirSync(out, { recursive: true })
const pipe = join(out, 'meta.pipe'), started = Date.now()
rmSync(pipe, { force: true }); execFileSync('mkfifo', [pipe])
// A dump cut short must not pass for a whole one, and a reader of a pipe nobody fills would wait for ever.
const stop = why => { rmSync(pipe, { force: true }); console.error(why); process.exit(1) }
let ended = false
const unpack = spawn('sh', ['-c', '"$1" x -so "$2" > "$3"', 'sh', arg('sevenzip', '7z'), archive, pipe], { stdio: ['ignore', 'inherit', 'inherit'] })
// 141: the reader gave up first, and its own error says why.
unpack.on('close', code => { if (code && code !== 141) stop(`unpacking stopped with code ${code}`); ended = true })
const db = await openDuck({ threads: arg('threads'), memory: arg('memory') })
const path = join(out, 'meta-ids.parquet')
await db.parquet(metaIdsSql(pipe), `${path}.unchecked`)
while (!ended) await new Promise(r => setTimeout(r, 200))
rmSync(pipe)
renameSync(`${path}.unchecked`, path)
const c = await db.one(`SELECT count(DISTINCT omid) AS omids, count(w) AS openalex_numbers, count(doi_h) AS dois FROM '${path}'`)
writeFileSync(join(out, 'meta-ids.json'), JSON.stringify({ archive_bytes: statSync(archive).size, ...c, seconds: (Date.now() - started) / 1000 }) + '\n')
console.log(JSON.stringify(c))
