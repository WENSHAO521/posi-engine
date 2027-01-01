/** Asks Semantic Scholar which works cite a list of DOIs. An interrupted run goes on from the answers it has. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { assertUse } from '../../src/sources/registry.mjs'

const sleep = ms => new Promise(r => setTimeout(r, ms)), STEP = 250

/** @returns {Promise<{ doi: string, citing: string[] }[]>} the DOIs the source knows, each with the DOIs that cite it in the years of `citing` */
export async function askCiting(dois, answers, citing) {
  const source = assertUse('semantic_scholar', 'lookup', 'edges')
  mkdirSync(answers, { recursive: true })
  for (let from = 0; from < dois.length; from += STEP) {
    const file = join(answers, `${from}.json`), ids = dois.slice(from, from + STEP)
    if (existsSync(file)) continue
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch('https://api.semanticscholar.org/graph/v1/paper/batch?fields=citations.externalIds,citations.year', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: ids.map(d => `DOI:${d}`) }), signal: AbortSignal.timeout(90_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const papers = await res.json()
        if (papers.length !== ids.length) throw new Error(`${papers.length} answers to ${ids.length} DOIs`)
        const rows = papers.flatMap((p, i) => (p ? [{ doi: ids[i], citing: [...new Set((p.citations ?? []).filter(c => c.year >= citing[0] && c.year <= citing[1]).map(c => c.externalIds?.DOI?.toLowerCase()).filter(Boolean))] }] : []))
        writeFileSync(`${file}.part`, JSON.stringify(rows)); renameSync(`${file}.part`, file)
        break
      } catch (e) { if (attempt === 20) throw e; await sleep(Math.min(3000 * attempt, 15_000)) }
    }
    await sleep(source.min_interval_ms)
  }
  return readdirSync(answers).filter(f => f.endsWith('.json')).flatMap(f => JSON.parse(readFileSync(join(answers, f), 'utf-8')))
}
