/**
 * Identifiers of scholarly works. External identifiers are mappings to a POSI work id, never the primary key: a work
 * keeps its id when it gains a DOI, and one without a DOI has an id like any other. Pure functions, no I/O.
 */
import { createHash } from 'node:crypto'
import { isValidDoi, normalizeDoi } from '../data-integrity.mjs'

const strip = (v, re) => String(v ?? '').trim().replace(re, '')

/** scheme -> normaliser; each returns the canonical value or null for anything malformed. */
const SCHEMES = {
  doi: v => { const d = normalizeDoi(v); return isValidDoi(d) ? d : null },
  pmid: v => /^[1-9]\d{0,8}$/.exec(strip(v, /^(?:https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/|pmid:\s*)/i).replace(/\/$/, ''))?.[0] ?? null,
  pmcid: v => { const m = /^(?:PMC)?([1-9]\d*)$/i.exec(strip(v, /^(?:https?:\/\/(?:www\.ncbi\.nlm\.nih\.gov\/pmc|pmc\.ncbi\.nlm\.nih\.gov)\/articles\/|pmcid:\s*)/i).replace(/\/$/, '')); return m ? `PMC${m[1]}` : null },
  openalex: v => /^W\d+$/.exec(strip(v, /^(?:https?:\/\/openalex\.org\/|openalex:)/i).toUpperCase())?.[0] ?? null,
  omid: v => /^br\/\d+$/.exec(strip(v, /^(?:https?:\/\/w3id\.org\/oc\/meta\/|omid:)/i))?.[0] ?? null,
  // A version suffix names a version of the same work.
  arxiv: v => /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?=v\d+$|$)/i.exec(strip(v, /^(?:https?:\/\/arxiv\.org\/(?:abs|pdf)\/|arxiv:)/i))?.[0].toLowerCase() ?? null,
  isbn: v => { const s = String(v ?? '').replace(/[\s-]/g, '').toUpperCase(); return /^(?:\d{13}|\d{9}[\dX])$/.test(s) ? s : null },
  url: v => { try { const u = new URL(String(v)); return /^https?:$/.test(u.protocol) ? `${u.host.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}` : null } catch { return null } },
}
export const WORK_ID_SCHEMES = Object.freeze(Object.keys(SCHEMES))

export function normalizeWorkId(scheme, value) {
  // An ISSN names a journal: it must never stand for one article.
  if (!SCHEMES[scheme]) throw new Error(`"${scheme}" does not identify a work`)
  return value == null || value === '' ? null : SCHEMES[scheme](value)
}

/** Distinct `scheme:value` keys, strongest scheme first; malformed values are left out. */
export function workKeys(ids) {
  return WORK_ID_SCHEMES.flatMap(s => [...new Set([ids?.[s]].flat().map(v => normalizeWorkId(s, v)).filter(Boolean))].map(v => `${s}:${v}`))
}

/** A new POSI work id, derived from the key the work was first seen under, so that a rerun mints the same one. */
export function mintWorkId(firstKey) {
  return `POSI-W-${createHash('sha256').update(firstKey).digest('hex').slice(0, 20)}`
}

/**
 * Identifier -> POSI work id. Records that share an identifier are one work; when a record links works that were
 * apart, the earlier id survives and the later one is kept as superseded. A work may hold several DOIs (a publisher's
 * and a repository copy's) when one source record names them together; two DOIs joined only through another identifier
 * are a conflict, not a merge.
 */
export class WorkRegistry {
  #byKey = new Map()
  #keys = new Map()
  superseded = new Map()
  conflicts = []

  current(id) { let i = id; while (this.superseded.has(i)) i = this.superseded.get(i); return i }
  find(scheme, value) { const v = normalizeWorkId(scheme, value); const id = v && this.#byKey.get(`${scheme}:${v}`); return id ? this.current(id) : null }
  identifiers(id) { return [...(this.#keys.get(this.current(id)) ?? [])] }
  get size() { return this.#keys.size }

  /** @returns {{ posi_work_id: string|null, status: 'existing'|'minted'|'conflict'|'unresolved' }} */
  resolve(ids) {
    const keys = workKeys(ids)
    if (!keys.length) return { posi_work_id: null, status: 'unresolved' }
    const found = [...new Set(keys.map(k => this.#byKey.get(k)).filter(Boolean).map(i => this.current(i)))]
    const own = keys.filter(k => k.startsWith('doi:'))
    const held = found.map(i => [...this.#keys.get(i)].filter(k => k.startsWith('doi:'))).filter(d => d.length)
    if (own.length ? held.some(d => !d.some(k => own.includes(k))) : held.length > 1) {
      this.conflicts.push({ keys, works: found })
      return { posi_work_id: null, status: 'conflict' }
    }
    const id = found[0] ?? mintWorkId(keys[0])
    const all = this.#keys.get(id) ?? new Set()
    for (const other of found.slice(1)) {
      for (const k of this.#keys.get(other)) all.add(k)
      this.#keys.delete(other)
      this.superseded.set(other, id)
    }
    for (const k of keys) all.add(k)
    for (const k of all) this.#byKey.set(k, id)
    this.#keys.set(id, all)
    return { posi_work_id: id, status: found.length ? 'existing' : 'minted' }
  }
}
