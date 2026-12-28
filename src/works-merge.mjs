/**
 * Merging a journal's DataCite articles into its Crossref works.
 *
 * A journal can register some articles with Crossref and others with
 * DataCite (Zenodo included), for example by section. Its DataCite articles
 * are then the journal's own articles as much as the Crossref ones. But
 * DataCite also holds things that name a journal's ISSN and are not further
 * articles of it: repository copies of articles whose DOI is at Crossref,
 * supplementary data sets, and older versions of one deposit. Counting those
 * would count an article twice, so for a journal with works in Crossref only
 * records that pass every test below are added. (A journal with no works in
 * Crossref at all is read from DataCite as before, see works-fetch.mjs.)
 *
 * Pure functions only, no I/O.
 */

/** Relations that say "this record is another form of, or belongs to, that DOI". */
const COPY_RELATIONS = new Set(['IsIdenticalTo', 'IsVersionOf', 'IsVariantFormOf', 'IsSupplementTo'])

/** Below this length a title ("Editorial", "Book reviews") says nothing without its year. */
const DISTINCTIVE_TITLE_LENGTH = 12

const bareDoi = doi => String(doi ?? '').trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:)/i, '').toLowerCase() || null
const doiPrefix = doi => bareDoi(doi)?.split('/')[0] ?? null

/**
 * Whether a DataCite record (`data[].attributes`) says that it is a copy,
 * version or supplement of a DOI registered elsewhere. A Zenodo version DOI
 * is `IsVersionOf` its own concept DOI, which has the same prefix and does
 * not count.
 * @param {object} a
 */
export function isDependentRecord(a) {
  return (a.relatedIdentifiers ?? []).some(r => COPY_RELATIONS.has(r?.relationType)
    && /^doi$/i.test(r.relatedIdentifierType ?? '') && bareDoi(r.relatedIdentifier) && doiPrefix(r.relatedIdentifier) !== doiPrefix(a.doi))
}

function normalizeTitle(title) {
  return String(title ?? '').replace(/<[^>]*>/g, '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

const yearOf = item => item.published?.['date-parts']?.[0]?.[0] ?? item.issued?.['date-parts']?.[0]?.[0] ?? ''

/** What a work can be recognised by: its title, or its title and year when the title is a short, common one. */
function titleKey(title, item) {
  const t = normalizeTitle(title)
  if (!t) return null
  return t.length >= DISTINCTIVE_TITLE_LENGTH ? t : `${t}|${yearOf(item)}`
}

/** Crossref keeps a subtitle apart from the title, repositories write "Title: subtitle". */
function titleKeys(item) {
  const title = item.title?.[0]
  const head = String(title ?? '').split(/[:：]/)[0]
  const keys = [titleKey(title, item)]
  if (normalizeTitle(head).length >= DISTINCTIVE_TITLE_LENGTH) keys.push(titleKey(head, item))
  return keys.filter(Boolean)
}

/**
 * The DataCite items that are further articles of a journal which also has
 * works in Crossref: typed as a journal article by the depositor (`Dataset`,
 * `Text` and `Other` are supplements as often as articles here), not a copy
 * or supplement of another DOI, and with neither the DOI nor the title of a
 * work already counted. Of several versions of one deposit the first in the
 * list counts; `fetchAllDataciteWorks()` lists the newest first. A record
 * titled like the journal itself is an issue or a cover page, not an article.
 * @param {object[]} crossrefItems - Crossref work-list items, with titles
 * @param {object[]} dataciteItems - from `dataciteToCrossrefItem()`
 * @param {string} [journalTitle]
 * @returns {object[]}
 */
export function furtherDataciteArticles(crossrefItems, dataciteItems, journalTitle = '') {
  const dois = new Set(crossrefItems.map(i => bareDoi(i.DOI)).filter(Boolean))
  const titles = new Set(crossrefItems.map(i => titleKey(i.title?.[0], i)).filter(Boolean))
  const journal = normalizeTitle(journalTitle)
  const added = []
  for (const item of dataciteItems) {
    if (item._datacite_type !== 'JournalArticle' || item._dependent) continue
    if (journal && normalizeTitle(item.title?.[0]) === journal) continue
    const doi = bareDoi(item.DOI)
    const keys = titleKeys(item)
    // Without a title there is no telling a copy from an article
    if (!doi || !keys.length || dois.has(doi) || keys.some(k => titles.has(k))) continue
    dois.add(doi)
    titles.add(keys[0])
    added.push(item)
  }
  return added
}

/**
 * A finished Crossref fetch with the journal's further DataCite articles.
 * With none to add, the Crossref result is returned as it is, so nothing
 * changes for a journal that registers only with Crossref.
 * @param {{ status: number, totalResults: number|null, pagesFetched: number }} crossref
 * @param {object[]} crossrefItems
 * @param {{ status: number|null, totalResults: number|null, items: object[], pagesFetched: number }} datacite
 * @param {string} [journalTitle]
 * @returns {{ items: object[], totalResults: number|null, pagesFetched: number, source: 'crossref'|'crossref+datacite', added: number }}
 */
export function mergeDataciteWorks(crossref, crossrefItems, datacite, journalTitle) {
  const added = datacite.status === 200 ? furtherDataciteArticles(crossrefItems, datacite.items, journalTitle) : []
  if (!added.length) {
    return { items: crossrefItems, totalResults: crossref.totalResults, pagesFetched: crossref.pagesFetched, source: 'crossref', added: 0 }
  }
  // Records past DataCite's page limit were never looked at: they stay in the
  // total, so that coverage shows the shortfall.
  const unread = Math.max(0, (datacite.totalResults ?? 0) - datacite.items.length)
  return {
    items: [...crossrefItems, ...added],
    totalResults: crossref.totalResults == null ? null : crossref.totalResults + added.length + unread,
    pagesFetched: crossref.pagesFetched + datacite.pagesFetched,
    source: 'crossref+datacite',
    added: added.length,
  }
}
