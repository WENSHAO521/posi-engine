/**
 * Data source capability registry. capabilities.json says, for every external source, what it can supply, under which
 * terms and whether POSI may use it; assertUse() is the gate the adapters go through, so a source that is disabled, or
 * whose terms do not allow the use, cannot be read by accident. "pending" is not permission.
 */
import { readFileSync } from 'node:fs'

export const REGISTRY = JSON.parse(readFileSync(new URL('./capabilities.json', import.meta.url), 'utf-8'))

export const SOURCE_STATUSES = Object.freeze(['enabled', 'limited', 'planned', 'disabled'])
/** lookup = single records; bulk = systematic reading; store = keeping the data; redistribute = publishing it. */
export const SOURCE_USES = Object.freeze(['lookup', 'bulk', 'store', 'redistribute', 'edges'])

const byId = new Map(REGISTRY.sources.map(s => [s.id, s]))

export function getSource(id) {
  const s = byId.get(id)
  if (!s) throw new Error(`unknown data source "${id}"`)
  return s
}

/** @returns {{ allowed: boolean, reason: string|null }} */
export function checkUse(id, use) {
  if (!SOURCE_USES.includes(use)) throw new Error(`unknown use "${use}"`)
  const s = getSource(id)
  const no = reason => ({ allowed: false, reason: `${id}: ${reason}` })
  if (s.status === 'disabled') return no(`disabled (${s.note})`)
  if (s.status === 'planned') return no('planned, no adapter is in service')
  if (use === 'bulk' && s.bulk_use !== 'allowed') return no(`bulk use is ${s.bulk_use}`)
  if (use === 'store' && s.store !== 'allowed') return no(`storage is ${s.store}`)
  if (use === 'redistribute' && !s.redistribute.startsWith('allowed')) return no(`redistribution is ${s.redistribute}`)
  // A total cannot be told apart from another source's total for the same work.
  if (use === 'edges' && !s.citation_edges) return no('gives citation totals or none, not citation relations')
  return { allowed: true, reason: null }
}

export function assertUse(id, ...uses) {
  for (const use of uses) {
    const { allowed, reason } = checkUse(id, use)
    if (!allowed) throw new Error(`data source use refused: ${reason}`)
  }
  return getSource(id)
}

/** Problems in a registry document; empty when it is sound. */
export function registryFindings(registry = REGISTRY) {
  const out = []
  const seen = new Set()
  const text = ['name', 'journal_coverage', 'licence', 'bulk_use', 'store', 'redistribute', 'rate_limit', 'update_frequency', 'access_cost', 'note']
  const flags = ['metadata', 'citation_edges', 'aggregate_citations', 'licence_verified']
  for (const s of registry.sources) {
    if (seen.has(s.id)) out.push(`${s.id}: listed twice`)
    seen.add(s.id)
    if (!SOURCE_STATUSES.includes(s.status)) out.push(`${s.id}: status "${s.status}"`)
    for (const k of text) if (typeof s[k] !== 'string' || !s[k]) out.push(`${s.id}: ${k} is missing`)
    for (const k of flags) if (typeof s[k] !== 'boolean') out.push(`${s.id}: ${k} is not true or false`)
    if (!(s.min_interval_ms >= 0)) out.push(`${s.id}: min_interval_ms is missing`)
    if (s.status === 'enabled' && s.licence !== 'facts' && !s.licence_verified) out.push(`${s.id}: enabled without a verified licence`)
  }
  return out
}
