/**
 * Matching a record without a shared identifier to a work, by its bibliographic description. Used for works without a
 * DOI and for the same work described by two sources. A title alone never decides: every confident match also needs
 * agreement on where the work appeared. Pure functions, no I/O.
 *
 * The thresholds are measured on labelled pairs by scripts/identity/evaluate-work-match.mjs.
 */
export const WORK_MATCH_VERSION = 'WORK-MATCH-0.1'
export const MATCH_CLASSES = Object.freeze(['exact', 'high', 'medium', 'low', 'unresolved', 'conflicting'])
/** Classes that may be merged without review. */
export const AUTO_MERGE = new Set(['exact', 'high'])
export const THRESHOLDS = Object.freeze({ title: 0.9, titleWeak: 0.75 })

/** Comparison form of a text in any script: NFKC, no markup, no Latin or Greek accents, letters and digits only. */
export function foldText(v) {
  return String(v ?? '').replace(/<[^>]+>/g, ' ').replace(/&(?:amp|lt|gt|quot|nbsp|#\d+);/g, ' ').normalize('NFKC').toLowerCase()
    .normalize('NFD').replace(/(?<=[\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, '').normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
}

function bigrams(s) {
  const m = new Map()
  const t = [...s.replace(/ /g, '')]
  for (let i = 0; i < t.length - 1; i++) { const g = t[i] + t[i + 1]; m.set(g, (m.get(g) ?? 0) + 1) }
  return m
}

/** Dice coefficient over character pairs, which needs no word boundaries and so works for Chinese and Japanese too. */
export function textSimilarity(a, b) {
  const x = foldText(a), y = foldText(b)
  if (!x || !y) return 0
  if (x === y) return 1
  const p = bigrams(x), q = bigrams(y)
  let shared = 0, total = 0
  for (const [g, n] of p) { shared += Math.min(n, q.get(g) ?? 0); total += n }
  for (const n of q.values()) total += n
  return total ? (2 * shared) / total : 0
}

const titlesOf = r => [r.title, ...(r.alternate_titles ?? [])].filter(Boolean)
function bestTitle(a, b) {
  let best = 0
  for (const x of titlesOf(a)) for (const y of titlesOf(b)) best = Math.max(best, textSimilarity(x, y))
  return best
}

const locator = v => foldText(v).replace(/ /g, '').replace(/^(?:e|s|p|pp|article|art|no)?0*(?=\d)/, '') || null
/** true = same, false = different, null = one side does not say. */
function agree(a, b) { const x = locator(a), y = locator(b); return x && y ? x === y : null }
function sharesIssn(a, b) { return a.issns?.length && b.issns?.length ? a.issns.some(i => b.issns.includes(i)) : null }
function sharesAuthor(a, b) {
  const orcid = (a.authors ?? []).some(x => x.orcid && (b.authors ?? []).some(y => y.orcid === x.orcid))
  if (orcid) return true
  const p = (a.authors ?? []).filter(x => x.family || x.name), q = (b.authors ?? []).filter(x => x.family || x.name)
  return p.length && q.length ? p.some(x => q.some(y => samePerson(x, y))) : null
}
/** One side may have a family name and the other only a full name, in either order, or unspaced in Han script. */
function samePerson(x, y) {
  const fx = foldText(x.family), fy = foldText(y.family)
  if (fx && fy) return fx === fy
  const family = fx || fy
  if (!family) return foldText(x.name) === foldText(y.name)
  const full = foldText(fx ? y.name : x.name)
  return ` ${full} `.includes(` ${family} `) || (/^\p{Script=Han}|^\p{Script=Hangul}/u.test(full) && full.startsWith(family))
}

/**
 * @typedef {{ title?: string, alternate_titles?: string[], authors?: { family?: string, name?: string, orcid?: string }[], year?: number|null,
 *   issns?: string[], volume?: string|null, issue?: string|null, page?: string|null, doi?: string|null }} WorkDescription -
 *   `page` is the first page or the article number.
 * @param {WorkDescription} a
 * @param {WorkDescription} b
 * @returns {{ match: string, title_similarity: number, evidence: object }}
 */
export function matchWorks(a, b, thresholds = THRESHOLDS) {
  const title = bestTitle(a, b)
  const evidence = {
    issn: sharesIssn(a, b), author: sharesAuthor(a, b), volume: agree(a.volume, b.volume), issue: agree(a.issue, b.issue), page: agree(a.page, b.page),
    // Online and print dates commonly fall in neighbouring years.
    year: a.year && b.year ? Math.abs(a.year - b.year) <= 1 : null,
  }
  const result = match => ({ match, title_similarity: title, evidence })
  if (a.doi && b.doi) return result(a.doi === b.doi ? 'exact' : 'conflicting')
  if (!titlesOf(a).length || !titlesOf(b).length) return result('unresolved')
  const { issn, author, volume, page, year } = evidence
  const place = issn === true && volume !== false && page === true
  if (title >= thresholds.title) {
    if (year === false || issn === false || author === false) return result('conflicting')
    // Serial titles ("Editorial", "Book reviews", numbered parts) repeat within a journal: a differing page tells them apart.
    if (page === false || volume === false) return result(author ? 'low' : 'conflicting')
    if (place && year && author) return result('high')
    if (issn && year && (author || page)) return result('medium')
    return result('low')
  }
  if (title >= thresholds.titleWeak) return result(place && year && author ? 'medium' : 'low')
  // Same page of the same volume under another title: usually a translated title, sometimes another item on the page.
  return result(place && volume && year && author ? 'low' : 'unresolved')
}
