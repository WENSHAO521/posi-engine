/** DuckDB for the citation graph scripts: one in-memory database, spilling to --tmp, that can read public S3 files. */
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'

export async function openDuck({ tmp = null, memory = null, threads = null, web = false } = {}) {
  const db = await (await DuckDBInstance.create(':memory:')).connect()
  // Never the default, a .tmp folder in the working directory, where it can end up in a commit.
  await db.run(`SET temp_directory = '${tmp ?? join(tmpdir(), 'posi-duckdb')}'`)
  if (memory) await db.run(`SET memory_limit = '${memory}'`)
  if (threads) await db.run(`SET threads = ${Number(threads)}`)
  await db.run('SET preserve_insertion_order = false')
  if (web) {
    await db.run('INSTALL httpfs; LOAD httpfs')
    await db.run('SET http_retries = 6; SET http_timeout = 120')
    if (process.env.HTTPS_PROXY) await db.run(`SET http_proxy = '${process.env.HTTPS_PROXY.replace(/^https?:\/\//, '')}'`)
  }
  const plain = v => (typeof v === 'bigint' ? Number(v) : v)
  return {
    run: sql => db.run(sql),
    /** Rows as plain objects; counts are far below 2^53. */
    rows: async sql => (await db.runAndReadAll(sql)).getRowObjectsJS().map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)]))),
    /** One DOUBLE column without nulls, far faster than rows() for millions of values. */
    async doubles(sql) {
      const parts = (await (await db.run(sql)).fetchAllChunks()).map(c => c.getColumnVector(0).toArray()), out = new Float64Array(parts.reduce((n, p) => n + p.length, 0))
      parts.reduce((at, p) => { out.set(p, at); return at + p.length }, 0)
      return out
    },
    async one(sql) { return (await this.rows(sql))[0] },
    /** Written beside its final name first: a file that exists is whole. */
    async parquet(sql, path) {
      const { renameSync } = await import('node:fs')
      await db.run(`COPY (${sql}) TO '${path}.part' (FORMAT parquet, COMPRESSION zstd)`)
      renameSync(`${path}.part`, path)
    },
  }
}
