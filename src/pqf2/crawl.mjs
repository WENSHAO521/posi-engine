/**
 * crawl.mjs — reads one journal's public pages for PQF 2.0.
 *
 * Follows the links whose wording (in any supported language) names a
 * criterion, so nothing depends on English URL paths. Obeys robots.txt, stays
 * on the journal's own part of its site, reads at most MAX_PAGES pages. Every request keeps
 * its outcome; a failed one is never turned into "not found".
 */
import { classifyHttpStatus, classifyFetchException, isPathDisallowedByRobots, MAX_BODY_BYTES } from '../evidence-fetch.mjs'
import { parsePage, decodeBody, isChallengePage } from './page-text.mjs'
import { TERM_CRITERIA, matchTerm, isHubText, normalizeText } from './terms.mjs'

export const USER_AGENT = 'POSI-EvidenceETL/1.0 (+https://posi.panorama-sg.com; posi@panorama-sg.com)'
export const MAX_PAGES = 26
const PER_CRITERION = 2
const MAX_LINK_TEXT = 90

/** Documents that hold a policy but that this reader cannot open. */
const DOCUMENT = /\.(pdf|docx?|odt|rtf)(?:$|[?#])/i
const SKIP = /\/(article|articles|issue|issues|login|signin|register|user|search|download|galley|rss|feed|gateway|authors?\/index|cart|statistics|announcement|announcements|news)(\/|$|\?)|\.(jpe?g|png|gif|svg|zip|xml|css|js|mp4|epub)(?:$|[?#])|[?&](q|query|doi)=|\/article_\d+|_article_|\/wp-login|privacy|cookie|kvkk|gdpr/i

/** The part of a host that identifies one site ("journals.uni.edu.co" -> "uni.edu.co"). */
export function siteOf(host) {
  const p = host.toLowerCase().split('.')
  if (p.length <= 2) return p.join('.')
  const secondLevel = p[p.length - 1].length === 2 && /^(ac|co|com|edu|gob|gov|gv|go|net|org|or|ne|re|sch|mil|gouv|nic|in|web|my|biz)$/.test(p[p.length - 2])
  return p.slice(secondLevel ? -3 : -2).join('.')
}

const PAGE_NAME = /^(index|home|main|default|about|issue|issues|current|archive|archives|information|announcement|editorialteam)(\.\w{3,5})?$|^(en|es|pt|fr|it|ca|de|pl|ru|uk|ua|tr|id|ms|fa|ar|zh|cn|ja|jp|ko|kr|nl|cs|cz|sk|hu|ro|sv|no|da|fi|el|gr|lt|lv|et|hr|sr|sl|bg|vi|th|he|ka|kk)([_-][a-z]{2,4})?$/
const pathOf = url => new URL(url).pathname.toLowerCase().split('/').filter(Boolean)
/** Path segments of the journal's own section: its address without a language or page name at the end. */
const rootOf = url => { const p = pathOf(url); while (p.length && PAGE_NAME.test(p[p.length - 1]) && p[p.length - 2] !== 'index.php') p.pop(); return p }
const hostOf = url => new URL(url).hostname.toLowerCase().replace(/^www\./, '')

/**
 * Whether a link stays with this journal: its own section of the site, or a
 * page of the site as a whole. On a shared platform the neighbouring journals'
 * pages must not count (seen 2026-12-31: another journal's fee page read as this
 * journal's). `siblings` are the addresses of other journals on the host.
 */
export function inJournalSection(url, homeUrl, siblings = []) {
  if (hostOf(url) !== hostOf(homeUrl)) return false
  // J-STAGE keeps a journal's pages under /browse/<code>, /pub/<code> and /article/<code>; the rest is the platform's.
  if (/(^|\.)jstage\.jst\.go\.jp$/.test(hostOf(homeUrl))) { const code = pathOf(homeUrl)[1]; return !!code && pathOf(url)[1] === code }
  const link = pathOf(url), home = rootOf(homeUrl)
  const within = base => base.length > 0 && base.every((s, i) => link[i] === s)
  // First: a neighbour's section may lie inside what is taken for this journal's own.
  for (const s of siblings) { const base = rootOf(s); if (within(base) && base.length >= home.length && base.join('/') !== home.join('/')) return false }
  if (within(home)) return true
  const php = home.indexOf('index.php')
  if (php >= 0 && link[php] === 'index.php') return link[php + 1] === undefined || link[php + 1] === 'index' || link[php + 1] === home[php + 1]
  // /journal/aimed and /journal/other: same parent, another journal.
  if (home.length >= 2 && link.length >= home.length && home.slice(0, -1).every((s, i) => link[i] === s)) return false
  return true
}

/** Refuses addresses inside a private network: a page's links decide what is requested. */
export function isPublicHost(host) {
  if (/^(localhost|.*\.local|.*\.internal|\[.*\])$/i.test(host) || !host.includes('.')) return false
  // The URL parser has already turned every spelling of an IPv4 address into dotted decimals.
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host)
  if (!ip) return true
  const [a, b] = [Number(ip[1]), Number(ip[2])]
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)))
}

const slug = url => { try { const u = new URL(url); return normalizeText(decodeURIComponent(u.pathname + ' ' + u.search).replace(/[-_/+=.]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')) } catch { return '' } }

/** Labels too short to count inside a text, but clear when they are the whole of a link. */
const WHOLE_LABEL = {
  'PQF2-FT-1': new Set(['fee', 'fees', 'charges', 'author fees', 'publication costs', 'costs', 'tarifas', 'tasas', 'costos', 'taxas', 'custos', 'tarifs', 'frais', 'costi', 'tariffe', 'gebuhren', 'kosten', 'oplaty', 'оплата', 'ucretler', 'ucret', 'biaya', '费用', '費用', '料金', '비용']),
  'PQF2-CL-1': new Set(['copyright', 'copyrights', 'license', 'licence', 'licensing', 'licencia', 'licencias', 'licenca', 'licencas', 'licenze', 'licenza', 'lizenz', 'lizenzen', 'licencja', 'лицензия', 'ліцензія', '版权', '版權', '著作権', '저작권']),
}

/** The criteria a link is about, judged by its text, then by its path. */
export function linkCriteria({ url, text }, homeSlug = '') {
  if (text.length > MAX_LINK_TEXT) return []
  const t = normalizeText(text)
  const byText = t ? TERM_CRITERIA.filter(id => matchTerm(id, t)) : []
  if (byText.length) return byText
  const byLabel = Object.keys(WHOLE_LABEL).filter(id => WHOLE_LABEL[id].has(t))
  if (byLabel.length) return byLabel
  const s = slug(url)
  const own = homeSlug && s.startsWith(homeSlug) ? s.slice(homeSlug.length).trim() : s
  return own ? TERM_CRITERIA.filter(id => matchTerm(id, own)) : []
}

/** The body, or null once it passes the limit; the rest is not downloaded. */
async function readCapped(res, limit) {
  if (!res.body) return new Uint8Array(await res.arrayBuffer())
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.byteLength
    if (size > limit) return null
    chunks.push(chunk)
  }
  return new Uint8Array(Buffer.concat(chunks))
}

const MAX_REDIRECTS = 8

/**
 * Reads one page. Redirects are followed one at a time: `refuse(target)` is asked
 * before each request and returns a fetch_status to stop with, or null. An
 * address inside a private network is always refused.
 */
export async function fetchPage(url, { fetchImpl = fetch, timeoutMs = 15000, refuse = async () => null } = {}) {
  const retrieved_at = new Date().toISOString()
  try {
    const signal = AbortSignal.timeout(timeoutMs)
    let res, final_url = url
    for (let hop = 0; ; hop++) {
      res = await fetchImpl(final_url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' }, redirect: 'manual', signal })
      const location = [301, 302, 303, 307, 308].includes(res.status) ? res.headers?.get?.('location') : null
      if (!location) break
      await res.body?.cancel?.()
      const target = new URL(location, final_url)
      target.hash = ''
      const stop = hop >= MAX_REDIRECTS ? 'http_error' : !/^https?:$/.test(target.protocol) || !isPublicHost(target.hostname) ? 'other_site' : await refuse(target.href)
      if (stop) return { url, final_url: target.href, fetch_status: stop, http_status: res.status, html: null, retrieved_at }
      final_url = target.href
    }
    let fetch_status = classifyHttpStatus(res.status)
    // 401 is a refusal, and 503 is how several bot checks answer; neither says the page is missing.
    if (res.status === 401) fetch_status = 'forbidden'
    if (fetch_status !== 'ok') { await res.body?.cancel?.(); return { url, final_url, fetch_status, http_status: res.status, html: null, retrieved_at } }
    const type = res.headers?.get?.('content-type') ?? ''
    if (type && !/html|text\/plain|xml/i.test(type)) { await res.body?.cancel?.(); return { url, final_url, fetch_status: 'parse_error', http_status: res.status, document: true, html: null, retrieved_at } }
    const bytes = await readCapped(res, MAX_BODY_BYTES)
    if (!bytes) return { url, final_url, fetch_status: 'parse_error', http_status: res.status, html: null, retrieved_at }
    // An office file or PDF served under the wrong type.
    if (/^(PK\x03\x04|%PDF|\xd0\xcf\x11\xe0)/.test(Buffer.from(bytes.subarray(0, 4)).toString('latin1'))) return { url, final_url, fetch_status: 'parse_error', http_status: res.status, document: true, html: null, retrieved_at }
    const html = decodeBody(bytes, type)
    if (isChallengePage(html)) return { url, final_url, fetch_status: 'forbidden', http_status: res.status, html: null, retrieved_at }
    return { url, final_url, fetch_status: 'ok', http_status: res.status, html, retrieved_at }
  } catch (err) {
    return { url, final_url: url, fetch_status: classifyFetchException(err), http_status: null, html: null, retrieved_at }
  }
}

const TRANSIENT = new Set(['timeout', 'network_error', 'server_error', 'rate_limited'])

/**
 * @returns {Promise<{ home: object|null, pages: object[], unread: { url: string, criteria: string[], kind: string }[] }>}
 *   pages: every page asked for, with its parsed text when it was read.
 *   unread: links that name a criterion but could not be read here (a document, another site, over the page limit).
 */
export async function crawlJournal(journal, { fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms)), delayMs = 250, maxPages = MAX_PAGES, siblings = [] } = {}) {
  let start
  try { start = new URL(journal.website_url) } catch { return { home: null, pages: [], unread: [] } }
  if (!/^https?:$/.test(start.protocol) || !isPublicHost(start.hostname)) return { home: null, pages: [], unread: [] }

  const robots = new Map()
  let homeUrl = null
  const allowed = async url => {
    const u = new URL(url)
    if (!robots.has(u.origin)) {
      const r = await fetchPage(`${u.origin}/robots.txt`, { fetchImpl, timeoutMs: 8000 })
      robots.set(u.origin, r.fetch_status === 'ok' && !/<html/i.test(r.html) ? r.html : '')
    }
    return !isPathDisallowedByRobots(robots.get(u.origin), u.pathname + u.search, USER_AGENT)
  }
  const read = async (url, criteria = []) => {
    if (!(await allowed(url))) return { url, final_url: url, fetch_status: 'robots_blocked', http_status: null, criteria, retrieved_at: new Date().toISOString() }
    // Once the home page is known, a redirect out of the journal's section is not its own page.
    const refuse = async to => (homeUrl && !inJournalSection(to, homeUrl, siblings) ? 'other_site' : (await allowed(to)) ? null : 'robots_blocked')
    let page = await fetchPage(url, { fetchImpl, refuse })
    if (TRANSIENT.has(page.fetch_status)) { await wait(2000); page = await fetchPage(url, { fetchImpl, refuse }) }
    const { html, ...rest } = page
    return { ...rest, criteria, parsed: html ? parsePage(html, page.final_url) : null, html }
  }

  // Some records point at one issue of a journal on Open Journal Systems; its front page is what is meant.
  const front = start.href.replace(/(\/index\.php\/[^/?#]+)\/(issue|about|index)(\/.*)?$/i, '$1').replace(/\/about\/?$/i, '')
  let home = await read(front)
  // An address recorded as http may have moved to https without a redirect.
  if (TRANSIENT.has(home.fetch_status) && front.startsWith('http:')) {
    const secure = await read(front.replace(/^http:/, 'https:'))
    if (secure.fetch_status === 'ok') home = secure
  }
  const pages = [home]
  const unread = []
  if (home.fetch_status !== 'ok') return { home, pages, unread }

  homeUrl = home.final_url
  const site = siteOf(new URL(home.final_url).hostname)
  const key = url => url.replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase()
  const homeSlug = slug(home.final_url)
  const done = new Set([key(start.href), key(front), key(home.final_url)])
  const taken = Object.fromEntries(TERM_CRITERIA.map(id => [id, 0]))
  const noted = new Set()

  // Links of a page worth reading, those that name a criterion not yet looked at first.
  const queue = new Map()
  const collect = page => {
    const p = page.parsed
    if (!p) return
    for (const link of p.links) {
      const k = key(link.url)
      if (done.has(k) || queue.has(k)) continue
      const u = new URL(link.url)
      if (SKIP.test(u.pathname + u.search) && !DOCUMENT.test(u.pathname)) continue
      const criteria = linkCriteria(link, homeSlug)
      const own = isPublicHost(u.hostname) && hostOf(link.url) === hostOf(home.final_url)
      if (own && !inJournalSection(link.url, home.final_url, siblings)) continue
      if (!own || DOCUMENT.test(u.pathname)) {
        const kind = own ? 'document' : 'other_site'
        // A licence or a policy body's own site is not the journal's policy.
        if (criteria.length && (own || siteOf(u.hostname) === site || link.text) && !noted.has(k) && !/creativecommons|publicationethics\.org|doaj\.org|doi\.org|orcid|facebook|twitter|google|linkedin|pkp\.sfu|icmje|lockss|clockss|issn\.org|wikipedia|budapestopen/i.test(u.hostname)) { noted.add(k); unread.push({ url: link.url, criteria, kind }) }
        continue
      }
      const hub = isHubText(normalizeText(link.text)) || isHubText(slug(link.url).slice(homeSlug.length))
      if (criteria.length || (hub && link.text.length <= 60)) queue.set(k, { url: link.url, criteria, hub })
    }
  }
  collect(home)
  // Open Journal Systems keeps its policies at fixed addresses, linked or not.
  if (/open journal systems|pkp_|\/index\.php\/[^/"']+\/about/i.test(home.html)) {
    // On a shared host the front page may link to a neighbour's pages first.
    const own = url => hostOf(url) === hostOf(home.final_url) && inJournalSection(url, home.final_url, siblings)
    const about = home.parsed.links.filter(l => own(l.url)).map(l => /^(https?:\/\/[^?#]+?)\/about(?:\/|$|\?)/i.exec(l.url)?.[1]).find(Boolean)
    const base = about ?? home.final_url.replace(/\/(index|home)?\/*$/i, '')
    for (const [path, criteria] of [['/about', []], ['/about/submissions', ['PQF2-AT-2']], ['/about/editorialTeam', ['PQF2-EG-2']], ['/about/contact', ['PQF2-PA-2']]]) {
      const url = base + path
      if (!done.has(key(url)) && !queue.has(key(url)) && own(url)) queue.set(key(url), { url, criteria, hub: path === '/about', guessed: true })
    }
  }

  const rank = l => {
    const open = l.criteria.filter(id => taken[id] === 0).length
    if (open) return 0
    if (l.hub) return 1
    return l.criteria.some(id => taken[id] < PER_CRITERION) ? 2 : 3
  }
  while (pages.length < maxPages && queue.size) {
    let best = null, bestRank = 9
    for (const [k, l] of queue) { const r = rank(l); if (r < bestRank) { best = [k, l]; bestRank = r; if (!r) break } }
    if (bestRank > 2) break
    const [k, link] = best
    queue.delete(k); done.add(k)
    for (const id of link.criteria) taken[id]++
    await wait(delayMs)
    const page = await read(link.url, link.criteria)
    page.guessed = !!link.guessed
    page.hub = !!link.hub
    pages.push(page)
    done.add(key(page.final_url))
    if (page.document) unread.push({ url: link.url, criteria: link.criteria, kind: 'document' })
    collect(page)
  }
  for (const l of queue.values()) if (l.criteria.some(id => taken[id] === 0)) unread.push({ url: l.url, criteria: l.criteria, kind: 'page_limit' })

  // One article page, only to see whether it carries machine-readable metadata.
  const article = pages.flatMap(p => p.parsed?.links ?? []).find(l => hostOf(l.url) === hostOf(home.final_url) && inJournalSection(l.url, home.final_url, siblings) && /\/article\/view\/\d+\/?$|\/article_\d+\.html|\/articles?\/[^/]*\d/i.test(l.url))
  if (article) {
    await wait(delayMs)
    pages.push({ ...(await read(article.url)), article: true })
  }
  return { home, pages, unread }
}
