#!/usr/bin/env node
/**
 * Who cites a work, with the evidence: the relation records of one journal work, one JSON line each.
 *
 *   node scripts/graph/show-relations.mjs --graph <dir of build-graph> (--doi 10.x/y | --openalex W123)
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { arg } from '../global/lib.mjs'
import { graphEdgeRecord } from '../../src/citations/edges.mjs'
import { EDGE_SOURCES } from '../../src/graph/union-sql.mjs'
import { normalizeWorkId } from '../../src/identity/work-identifiers.mjs'
import { openDuck } from './duck.mjs'

const graph = arg('graph'), doi = arg('doi') && normalizeWorkId('doi', arg('doi')), w = arg('openalex') && normalizeWorkId('openalex', arg('openalex'))
if (!graph || !(doi || w)) { console.error('Usage: --graph <dir> (--doi 10.x/y | --openalex W123)'); process.exit(1) }
const info = JSON.parse(readFileSync(join(graph, 'graph.json'), 'utf-8'))
const sources = { openalex_snapshot: { bit: EDGE_SOURCES.openalex_snapshot, version: info.sources.openalex_snapshot.date }, opencitations: { bit: EDGE_SOURCES.opencitations, version: info.sources.opencitations.dump } }
const db = await openDuck()
const JW = `(SELECT w, j, d::VARCHAR AS d, retracted, doi FROM '${graph}/journal-works-*.parquet')`
const cited = await db.one(`SELECT * FROM ${JW} WHERE ${w ? `w = ${w.slice(1)}` : `doi = '${doi.replace(/'/g, "''")}'`}`)
if (!cited) { console.error('No journal in the inventory holds this work.'); process.exit(1) }
const file = join(graph, `edges-${String(cited.w % info.buckets).padStart(2, '0')}.parquet`)
const rows = await db.rows(`SELECT e.citing, e.cited, e.src, e.rec, k.w IS NOT NULL AS known, k.j, k.d, k.retracted FROM '${file}' e LEFT JOIN ${JW} k ON k.w = e.citing WHERE e.cited = ${cited.w} ORDER BY e.citing`)
for (const r of rows) console.log(JSON.stringify(graphEdgeRecord(r, { sources, observedAt: info.observed_at, citing: r.known ? r : null, cited })))
