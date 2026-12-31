/**
 * Source adapters: each turns one source's answers into the shapes the identity and citation layers read.
 *   work description  { ids, title, authors, year, issns, volume, issue, page, type, language, retracted }
 *   citation edge     { citing: ids, cited: ids, source, citing_date? }
 * The parse functions are pure; the lookups take a client from ./client.mjs.
 */
import { normIssn } from '../global-index.mjs'
import { normalizeWorkId } from '../identity/work-identifiers.mjs'

const yearOf = d => d?.['date-parts']?.[0]?.[0] ?? null
const firstPage = p => (p ? String(p).split(/[-–]/)[0].trim() : null) || null
const issnsOf = list => [...new Set((list ?? []).map(normIssn).filter(Boolean))]
const orcidOf = v => /\d{4}-\d{4}-\d{4}-\d{3}[\dX]/.exec(String(v ?? ''))?.[0] ?? null

// --- DOI registration agency -------------------------------------------------------------------------------------

/** doi.org's `RA` names. Technical metadata only: no evaluation module may read it. */
const AGENCY = { crossref: 'Crossref', datacite: 'DataCite', jalc: 'JaLC', kisti: 'KISTI', medra: 'mEDRA', istic: 'ISTIC', airiti: 'Airiti', cnki: 'CNKI', op: 'OP', public: 'Public', eidr: 'EIDR', bsi: 'BSI' }

/** @param {{ DOI: string, RA?: string, status?: string }[]} body */
export function parseAgencies(body) {
  return new Map(body.map(r => [normalizeWorkId('doi', r.DOI) ?? String(r.DOI).toLowerCase(), r.RA
    ? { status: 'resolved', agency: AGENCY[r.RA.toLowerCase()] ?? r.RA }
    : { status: /not exist/i.test(r.status ?? '') ? 'doi_not_registered' : /invalid/i.test(r.status ?? '') ? 'invalid_doi' : 'unknown', agency: null }]))
}

/** The agency of each DOI, read from doi.org, never guessed from the prefix. A failed request leaves its DOIs as `source_unavailable`. */
export async function resolveAgencies(dois, client, { batch = 20 } = {}) {
  const wanted = [...new Set(dois.map(d => normalizeWorkId('doi', d)).filter(Boolean))]
  const out = new Map()
  for (let i = 0; i < wanted.length; i += batch) {
    const slice = wanted.slice(i, i + batch)
    const res = await client.get(`https://doi.org/ra/${slice.map(encodeURIComponent).join(',')}`)
    const found = res.ok && Array.isArray(res.body) ? parseAgencies(res.body) : new Map()
    for (const d of slice) out.set(d, found.get(d) ?? { status: res.ok ? 'unknown' : 'source_unavailable', agency: null })
  }
  return out
}

// --- Work descriptions -------------------------------------------------------------------------------------------

export function fromCrossrefWork(w) {
  return {
    ids: { doi: w.DOI }, title: w.title?.[0] ?? null,
    alternate_titles: [...(w['original-title'] ?? []), ...(w.title?.[0] && w.subtitle?.[0] ? [`${w.title[0]} ${w.subtitle[0]}`] : [])],
    authors: (w.author ?? []).map(a => ({ family: a.family ?? null, name: a.name ?? null, orcid: orcidOf(a.ORCID) })),
    year: yearOf(w.published) ?? yearOf(w.issued), issns: issnsOf(w.ISSN), volume: w.volume ?? null, issue: w.issue ?? null,
    page: firstPage(w.page) ?? w['article-number'] ?? null, type: w.type ?? null, language: w.language ?? null, retracted: null,
  }
}

export function fromOpenAlexWork(w) {
  const source = w.primary_location?.source
  return {
    ids: { openalex: w.id, doi: w.doi, pmid: w.ids?.pmid, pmcid: w.ids?.pmcid }, title: w.title ?? w.display_name ?? null, alternate_titles: [],
    authors: (w.authorships ?? []).map(a => ({ name: a.raw_author_name ?? a.author?.display_name ?? null, orcid: orcidOf(a.author?.orcid) })),
    year: w.publication_year ?? null, issns: issnsOf([source?.issn_l, ...(source?.issn ?? [])]), volume: w.biblio?.volume ?? null, issue: w.biblio?.issue ?? null,
    page: w.biblio?.first_page ?? null, type: w.type ?? null, language: w.language ?? null, retracted: w.is_retracted ?? null,
  }
}

export function fromEuropePmc(r) {
  const j = r.journalInfo ?? {}
  return {
    ids: { doi: r.doi, pmid: r.pmid, pmcid: r.pmcid }, title: r.title ?? null, alternate_titles: [],
    authors: (r.authorList?.author ?? []).map(a => ({ family: a.lastName ?? null, name: a.fullName ?? a.collectiveName ?? null, orcid: a.authorId?.type === 'ORCID' ? orcidOf(a.authorId.value) : null })),
    year: Number(r.pubYear) || null, issns: issnsOf([j.journal?.issn, j.journal?.essn]), volume: j.volume ?? null, issue: j.issue ?? null,
    page: firstPage(r.pageInfo), type: r.pubTypeList?.pubType?.[0] ?? null, language: r.language ?? null, retracted: (r.pubTypeList?.pubType ?? []).some(t => /^retracted publication$/i.test(t)),
  }
}

// --- Citation edges ----------------------------------------------------------------------------------------------

/** OpenCitations writes one work as space-separated `scheme:value` pairs. */
export function parseOpenCitationsIds(text) {
  const ids = {}
  for (const part of String(text ?? '').split(/\s+/)) {
    const m = /^(omid|doi|pmid|openalex):(.+)$/i.exec(part)
    if (m) (ids[m[1].toLowerCase()] ??= []).push(m[2])
  }
  return ids
}

export function parseOpenCitationsEdges(body) {
  return body.map(r => ({ citing: parseOpenCitationsIds(r.citing), cited: parseOpenCitationsIds(r.cited), source: 'opencitations', source_record: r.oci, citing_date: r.creation || null }))
}

/** @param {'references'|'citations'} direction */
export async function openCitationsEdges(doi, direction, client) {
  const res = await client.get(`https://api.opencitations.net/index/v2/${direction}/doi:${normalizeWorkId('doi', doi)}`)
  return { ...res, edges: res.ok ? parseOpenCitationsEdges(res.body) : null }
}

export function openAlexEdges(w) {
  return (w.referenced_works ?? []).map(c => ({ citing: { openalex: w.id, doi: w.doi }, cited: { openalex: c }, source: 'openalex_snapshot', source_record: w.id, citing_date: w.publication_date ?? null }))
}
