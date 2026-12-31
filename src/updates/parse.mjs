/**
 * What each source says about updates to works, in one shape. Pure functions, no I/O.
 *   event { source, record, kind, work: ids, notice: ids|null, date, date_precision }
 * `work` is what was updated, `notice` the publication that says so; null when the notice is the work itself or none
 * was published. Dates are those of the notice, as exact as the source gives them; an unknown date stays null.
 * Reasons, authors and institutions are not kept: the register says what happened, not who was to blame.
 */
import { normalizeWorkId, workKeys } from '../identity/work-identifiers.mjs'
import { crossrefKind, pubmedKind, retractionWatchKind } from './kinds.mjs'

const clean = ids => { const out = {}; for (const [k, v] of Object.entries(ids)) { const n = normalizeWorkId(k, v); if (n) out[k] = n } return out }
const pad = n => String(n).padStart(2, '0')

/** Year, month and day as far as given; a date that does not exist, or lies outside 1800 to next year, is no date. */
export function dateOf(y, m = null, d = null) {
  y = Number(y); m = Number(m) || null; d = m ? Number(d) || null : null
  if (!(y >= 1800 && y <= new Date().getUTCFullYear() + 1) || m > 12 || (d && new Date(Date.UTC(y, m - 1, d)).getUTCDate() !== d)) return { date: null, date_precision: null }
  return { date: [y, m && pad(m), d && pad(d)].filter(Boolean).join('-'), date_precision: d ? 'day' : m ? 'month' : 'year' }
}

function event(source, record, kind, work, notice, date) {
  const w = clean(work), n = clean(notice ?? {}), own = new Set(workKeys(w))
  if (!own.size) return null
  // Some publishers mark a work as retracted on its own record.
  const separate = workKeys(n).length && !workKeys(n).some(k => own.has(k))
  return { source, record: record == null ? null : String(record), kind, work: w, notice: separate ? n : null, ...date }
}

/** A title that announces an update, not one that carries the mark of it ("Retraction Note: ...", not "RETRACTED: ..."). */
const NOTICE_TITLE = /^\W*(?:(?:statement|notice) of (?:retraction|withdrawal|removal|expression of concern|correction)|(?:retraction|withdrawal|removal|correction|publisher correction|author correction)\s*(?:$|[:.\u2013\u2014-]|not(?:e|ice)\b)|(?:retraction|correction) (?:of|to|for)\b|expression of concern|errat(?:um|a)\b|corrigend(?:um|a)\b)/i
export const isNoticeTitle = title => NOTICE_TITLE.test(title ?? '')
/** Cochrane registers a withdrawal as the next version of the same review: 10.1002/14651858.cd009623 and .pub2. */
const isLaterVersion = (notice, work) => notice.startsWith(work.replace(/\.pub\d+$/, '')) && /\.pub\d+$/.test(notice)

/** One Crossref record of a notice. Only what the publisher itself registered. */
export function crossrefEvents(item) {
  return (item['update-to'] ?? []).filter(u => u.source !== 'retraction-watch').map(u => {
    let kind = crossrefKind(u.type)
    const [work, notice] = [u.DOI, item.DOI].map(v => normalizeWorkId('doi', v))
    if (!kind || !work) return null
    // A notice registered as an update of itself: nothing says which work it is about.
    if (work === notice && isNoticeTitle(item.title?.[0])) return null
    if (kind === 'withdrawal' && notice && notice !== work && isLaterVersion(notice, work)) kind = 'superseded'
    // The date of a mark on the work's own record is as a rule the day the work came out, not the day it was marked.
    return event('crossref', notice, kind, { doi: work }, { doi: notice }, work === notice ? dateOf(null) : dateOf(...(u.updated?.['date-parts']?.[0] ?? [])))
  }).filter(Boolean)
}

const TITLE_MARK = /^(?:<[^>]+>|[^\p{L}<])*(retracted|withdrawn|removed)\b(?:\s+(?:article|paper|chapter))?\s*(?:<[^>]+>|\s)*[\]):.\u2013\u2014-]/iu
/**
 * A work whose registered title carries the publisher's mark ("RETRACTED: ...") though no update was registered.
 * The mark has no date.
 */
export function titleMarkEvent({ DOI, title }) {
  const word = (TITLE_MARK.exec(title?.[0] ?? '') ?? /^(RETRACTED|WITHDRAWN)\s/.exec(title?.[0] ?? ''))?.[1].toLowerCase()
  return word ? event('crossref', `${DOI.toLowerCase()}#title`, { retracted: 'retraction', withdrawn: 'withdrawal', removed: 'removal' }[word], { doi: DOI }, null, dateOf(null)) : null
}

/** One row of retraction_watch.csv, keyed by column name. */
export function retractionWatchEvent(row) {
  let kind = retractionWatchKind(row.RetractionNature)
  if (kind === 'retraction' && /(?:^|;)Withdrawn as Out of Date(?:;|$)/i.test(row.Reason ?? '')) kind = 'superseded'
  const known = v => (/^(?:unavailable|0)?$/i.test(String(v ?? '').trim()) ? null : v)
  const [, m, d, y] = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(row.RetractionDate ?? '') ?? []
  // "Date ... Unknown" does not say which of the two dates is unknown, so no day is claimed for the notice.
  const unsure = /Date of Article and\/or Notice Unknown/i.test(row.Reason ?? '')
  return kind && event('retraction_watch', row['Record ID'], kind, { doi: known(row.OriginalPaperDOI), pmid: known(row.OriginalPaperPubMedID) },
    { doi: known(row.RetractionDOI), pmid: known(row.RetractionPubMedID) }, y ? (unsure ? dateOf(y) : dateOf(y, m, d)) : dateOf(null))
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
/** "2026 Dec 30", "2026 Dec", "2026", "2026 Jan-Feb"; the electronic date first, which is when the notice could be read. */
export function pubmedDate(...texts) {
  for (const t of texts) {
    const [, y, m, d] = /^(\d{4})(?:\s+([A-Z][a-z]{2}))?(?:\s+(\d{1,2}))?/.exec(t ?? '') ?? []
    if (y) return dateOf(y, MONTHS[m?.toLowerCase()], d)
  }
  return dateOf(null)
}

/** One ESummary record of a notice in PubMed. */
export function pubmedEvents(rec) {
  const doi = rec.articleids?.find(a => a.idtype === 'doi')?.value
  return (rec.references ?? []).map(r => {
    const kind = pubmedKind(r.reftype)
    const cited = /\bdoi:\s*(10\.\d{4,9}\/\S+?)[.;,]?(?:\s|$)/i.exec(r.refsource ?? '')?.[1]
    return kind && event('pubmed', rec.uid, kind, { pmid: r.pmid, doi: cited }, { pmid: rec.uid, doi }, pubmedDate(rec.epubdate, rec.pubdate))
  }).filter(Boolean)
}
