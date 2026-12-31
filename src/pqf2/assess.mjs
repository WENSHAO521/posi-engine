/**
 * assess.mjs — PQF 2.0 criterion records from the pages read. Pure.
 *
 * Evidence is a statement in running text, or a page of its own about the
 * subject. A menu entry or a bare mention is not evidence. What could not be
 * settled is `pending_verification` with the reason; it never counts as absent.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { CRITERIA, PQF2_VERSION } from './criteria.mjs'
import { TERM_CRITERIA, SUPPORTED_LANGUAGES, matchTerm, mentionsCharge, normalizeText, languageCodes } from './terms.mjs'

/** Text (page-text.mjs textWeight units) that makes a mention a statement, and a page one about its subject. */
export const STATEMENT_WEIGHT = 60
export const PAGE_WEIGHT = 300
/** A publisher's name or a contact is short, and the name is often a link. */
const SECTION_WEIGHT = { 'PQF2-PA-1': 8, 'PQF2-PA-2': 20 }
const EMAIL = /[\w.+-]+\s?(?:@|\[at\]|\(at\)|＠)\s?[\w-]+(?:\s?(?:\.|\[dot\]|\(dot\))\s?[\w-]+)+/i
const PID = /\bdoi\.org\/10\.\d{4,}|\b10\.\d{4,9}\/[^\s"<>]+|hdl\.handle\.net\/|\bark:\/|\burn:nbn:/i

/** Subjects a journal may also be about; its field, a call or its aims must not pass for a policy. */
const ALSO_A_TOPIC = new Set(['PQF2-AI-1', 'PQF2-DM-1', 'PQF2-RI-2', 'PQF2-PE-1', 'PQF2-CI-1'])

/**
 * Criteria that one sentence can settle ("the journal is peer reviewed", "no
 * fees are charged"). For the others a sentence counts only on a page about the
 * subject, about ethics or for authors; elsewhere it is a passing mention.
 */
const ONE_SENTENCE = new Set(['PQF2-EG-1', 'PQF2-PR-1', 'PQF2-FT-1', 'PQF2-CL-1', 'PQF2-CL-2', 'PQF2-PA-1', 'PQF2-RG-1', 'PQF2-DP-1', 'PQF2-RI-1'])
/** Wording specific enough that a short label standing alone works as a heading, whatever its markup. */
const LABEL_ENOUGH = new Set(['PQF2-PE-1', 'PQF2-PA-2'])
const OWN_PAGE_ONLY = new Set(['PQF2-PE-1', 'PQF2-EG-2'])
/** Inner pages with text of their own that must have been read before "nothing found" is an answer. */
export const MIN_INNER_PAGES = 3
const INNER_PAGE_WEIGHT = 200

const sha = s => createHash('sha256').update(s).digest('hex')
export const textFingerprint = text => sha(normalizeText(text)).slice(0, 16)
/** Cookie and personal-data notices use the words of several criteria. */
const PRIVACY_NOTICE = /(?<![\p{L}])(cookies?|gdpr|kvkk|cerez|personal data|datos personales|dados pessoais|donnees personnelles|dati personali|personenbezogen|kisisel veri|персональн|особист\p{L}* дан|danych osobowych|data pribadi)/u
const OJS_DEFAULTS = new Set(JSON.parse(readFileSync(new URL('./ojs-default-text.json', import.meta.url), 'utf8')).fingerprints)
const clip = (s, n = 240) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** The part of a block around the matched wording. */
function excerptAt(block, index) {
  const ratio = block.norm.length ? index / block.norm.length : 0
  const from = Math.max(0, Math.floor(block.text.length * ratio) - 80)
  return clip((from ? '…' : '') + block.text.slice(from))
}

/** A statement about `id` in a page's running text, or else a passing mention of it (basis 'mention'), or null. */
export function findStatement(id, blocks, { headingOnly = false, sentences = true } = {}) {
  let mention = null
  const enough = SECTION_WEIGHT[id] ?? STATEMENT_WEIGHT
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    if (b.link || (headingOnly && !b.heading && !(LABEL_ENOUGH.has(id) && b.norm.split(' ').length <= 5))) continue
    const hit = matchTerm(id, b.norm, { sentence: !b.heading && b.weight >= STATEMENT_WEIGHT })
    if (!hit) continue
    if (b.weight >= STATEMENT_WEIGHT && !b.heading) {
      const found = { basis: 'statement', term: hit.term, excerpt: excerptAt(b, hit.index) }
      if (sentences && (id !== 'PQF2-FT-1' || mentionsCharge(b.norm))) return found
      mention ??= { ...found, basis: 'mention' }
      continue
    }
    // A heading or label: the text that follows, up to the next heading.
    let weight = 0
    const parts = []
    for (let j = i + 1; j < blocks.length && j <= i + 12; j++) {
      // A heading of the same or a higher level starts another section, even when this one is empty.
      if (blocks[j].heading && (parts.length || (blocks[j].level <= (b.level || 6) && blocks[j].norm !== b.norm))) break
      if (blocks[j].link && id !== 'PQF2-PA-1') { if (parts.length === 0 && j > i + 3) break; continue }
      weight += blocks[j].weight
      parts.push(blocks[j].text)
      if (weight >= enough) return { basis: 'section', term: hit.term, excerpt: clip(`${b.text}: ${parts.join(' ')}`) }
    }
  }
  return mention
}

const isRead = p => p.fetch_status === 'ok' && p.parsed
const PENDING_BY_FETCH = { forbidden: 'site_refused', rate_limited: 'site_refused', robots_blocked: 'robots_txt', timeout: 'site_unreachable', network_error: 'site_unreachable', server_error: 'site_unreachable', http_error: 'site_unreachable', not_found: 'address_not_found', parse_error: 'page_not_readable', other_site: 'on_another_site' }

/**
 * @param {{ posi_id?: string, title?: string, publisher?: string|null, language?: string|null }} journal
 * @param {{ home: object|null, pages: object[], unread: object[] }} crawl
 * @param {string} date - YYYY-MM-DD
 * @returns {{ criteria: object[], readable: boolean, pages_read: number, languages: string[] }}
 */
export function assessJournal(journal, crawl, date) {
  const { home, pages, unread } = crawl
  const ownTitle = normalizeText(journal.title)
  // The journal's own name is not evidence ("Journal of Publication Ethics"), nor is the
  // publishing software's stock text.
  const untitled = norm => (ownTitle.length > 3 ? norm.replaceAll(ownTitle, ' ').trim() : norm)
  const read = pages.filter(p => isRead(p) && !p.article).map(p => ({ ...p, stated: p.parsed.blocks.filter(b => !PRIVACY_NOTICE.test(b.norm) && !OJS_DEFAULTS.has(textFingerprint(b.text))).map(b => ({ ...b, norm: untitled(b.norm) })) }))
  const homeText = home?.parsed ? home.parsed.blocks.reduce((s, b) => s + b.weight, 0) : 0
  const homeNorms = new Set((read.find(p => p.url === home?.url)?.stated ?? []).map(b => b.norm))
  const inner = read.filter(p => p.url !== home?.url && p.stated.reduce((n, b) => n + (b.link || homeNorms.has(b.norm) ? 0 : b.weight), 0) >= INNER_PAGE_WEIGHT).length
  const recordLanguages = languageCodes(journal.language)
  const pageLanguages = [...new Set(read.map(p => p.parsed.lang).filter(Boolean))]
  const languages = pageLanguages.length ? pageLanguages : recordLanguages
  const unsupported = languages.filter(l => !SUPPORTED_LANGUAGES.includes(l))

  // Why the site as a whole could not be judged, or null.
  let blocked = null
  if (!home) blocked = 'no_website_address'
  else if (home.fetch_status !== 'ok') blocked = PENDING_BY_FETCH[home.fetch_status] ?? 'site_unreachable'
  else if (!home.parsed) blocked = 'page_not_readable' // answered with an empty page
  else if (read.length === 1 && homeText < 400) blocked = 'page_needs_browser'

  const record = (c, status, extra = {}) => ({
    criterion_id: c.id, status, source_url: null, excerpt: null, page_sha256: null, retrieved_at: null, reason: null,
    assessed_at: date, assessed_by: 'automated', methodology_version: PQF2_VERSION, ...extra,
  })
  const from = (page, extra) => ({ source_url: page.final_url, page_sha256: sha(page.html), retrieved_at: page.retrieved_at, ...extra })

  const found = c => {
    if (c.id === 'PQF2-PA-2') {
      for (const p of read) {
        const b = p.parsed.blocks.find(x => EMAIL.test(x.text))
        if (b) return from(p, { basis: 'contact', term: 'e-mail address', excerpt: excerptAt(b, Math.max(0, normalizeText(b.text.slice(0, b.text.search(EMAIL))).length)) })
        // Addresses hidden from harvesters: Cloudflare, Joomla, and Open Journal Systems' own encoding.
        if (/data-cfemail=|protected from spambots|eval\(unescape\(|document\.write\(unescape\(|href\s*=\s*["']?mailto:[^"'?\s]+@/i.test(p.html)) return from(p, { basis: 'contact', term: 'e-mail link', excerpt: 'mailto link' })
      }
    }
    if (c.id === 'PQF2-CL-1') {
      for (const p of read) {
        const m = /creativecommons\.org\/(?:licenses|publicdomain)\/[a-z-]+\/\d\.\d/i.exec(p.html)
        if (m) return from(p, { basis: 'licence_link', term: 'Creative Commons link', excerpt: m[0] })
      }
    }
    if (c.id === 'PQF2-PA-1') {
      const name = normalizeText(journal.publisher)
      if (name.length >= 4 || /[\u3040-\u9fff\uac00-\ud7af]{2}/.test(name)) {
        for (const p of read) {
          const b = p.parsed.blocks.find(x => ` ${x.norm} `.includes(` ${name} `) || (/[\u3040-\u9fff]/.test(name) && x.norm.includes(name)))
          if (b) return from(p, { basis: 'publisher_name', term: journal.publisher, excerpt: excerptAt(b, b.norm.indexOf(name)) })
        }
      }
    }
    // Any page may name an address or a contact; only a contact section or page counts from here on.
    const topic = ALSO_A_TOPIC.has(c.id)
    // Pages reached through a link about the subject first, then the others.
    let mention = null
    const ordered = [...read.filter(p => p.criteria?.includes(c.id)), ...read.filter(p => !p.criteria?.includes(c.id))]
    for (const p of ordered) {
      const isHome = p.url === home.url
      const aboutAims = isHome || p.criteria?.includes('PQF2-EG-1')
      const headingOnly = c.id === 'PQF2-PA-2' || (topic && aboutAims)
      const on = ids => ids.some(id => p.criteria?.includes(id))
      const sentences = ONE_SENTENCE.has(c.id) || on([c.id]) || (!OWN_PAGE_ONLY.has(c.id) && on(['PQF2-PE-1', 'PQF2-AT-2']))
      const hit = findStatement(c.id, p.stated, { headingOnly, sentences })
      if (hit && hit.basis !== 'mention') return from(p, hit)
      if (hit) mention ??= from(p, hit)
      // On an aims page the ethics wording may be the journal's subject; it is still a lead for a reviewer.
      if (!hit && headingOnly && c.id === 'PQF2-PE-1') { const lead = findStatement(c.id, p.stated, { sentences: false }); if (lead?.basis === 'mention') mention ??= from(p, lead) }
      if (isHome) continue
      // A page about the subject: named so by its own title or heading, or by the link that led here.
      const named = matchTerm(c.id, untitled(normalizeText(p.parsed.title))) || p.stated.some(b => b.heading && matchTerm(c.id, b.norm)) || (!p.guessed && p.criteria?.length <= 2 && p.criteria.includes(c.id))
      if (!named) continue
      const own = p.stated.filter(b => !b.link && !homeNorms.has(b.norm))
      if (own.reduce((s, b) => s + b.weight, 0) >= PAGE_WEIGHT) return from(p, { basis: 'page', term: p.parsed.title || null, excerpt: clip(own.map(b => b.text).join(' ')) })
    }
    return mention
  }

  const criteria = CRITERIA.map(c => {
    if (c.class === 'critical') return record(c, 'pending_verification', { reason: 'reviewer_only' })
    if (c.id === 'PQF2-MD-1') {
      const a = pages.find(p => p.article && p.fetch_status === 'ok' && p.html)
      if (!a) return record(c, 'pending_verification', { reason: 'no_article_page_read' })
      const m = /<meta\b[^>]*name\s*=\s*["'](citation_title|dc\.title|dcterms\.title)["']|"@type"\s*:\s*"ScholarlyArticle"/i.exec(a.html)
      return m ? record(c, 'verified', from(a, { basis: 'metadata', term: m[1] ?? 'ScholarlyArticle', excerpt: clip(m[0]) })) : record(c, 'no_public_evidence', { source_url: a.final_url })
    }
    if (blocked) return record(c, 'pending_verification', { reason: blocked, source_url: home?.final_url ?? null })
    if (c.id === 'PQF2-MD-2') {
      for (const p of pages.filter(isRead)) { const m = PID.exec(p.html); if (m) return record(c, 'verified', from(p, { basis: 'identifier', term: 'persistent identifier', excerpt: clip(m[0], 80) })) }
      return record(c, 'no_public_evidence')
    }
    if (c.id === 'PQF2-AC-1') {
      const ok = home.parsed.lang && home.parsed.viewport
      return record(c, ok ? 'verified' : 'no_public_evidence', from(home, ok ? { basis: 'markup', term: 'lang, viewport', excerpt: `lang="${home.parsed.lang}", viewport` } : {}))
    }
    if (!TERM_CRITERIA.includes(c.id)) throw new Error(`${c.id} has no wording`)
    const hit = found(c)
    if (hit) return hit.basis === 'mention' ? record(c, 'pending_verification', { ...hit, reason: 'mentioned_only' }) : record(c, 'verified', hit)
    // Nothing found: is that an answer?
    const failed = pages.find(p => !p.guessed && p.criteria?.includes(c.id) && !isRead(p) && p.fetch_status !== 'not_found')
    if (failed) return record(c, 'pending_verification', { reason: failed.document ? 'document_to_read' : PENDING_BY_FETCH[failed.fetch_status] ?? 'page_not_readable', source_url: failed.url })
    // A page that usually gathers several policies ("Policies") may hold this one.
    const hub = pages.find(p => p.hub && !p.article && !isRead(p) && p.fetch_status !== 'not_found')
    if (hub) return record(c, 'pending_verification', { reason: hub.document ? 'document_to_read' : PENDING_BY_FETCH[hub.fetch_status] ?? 'page_not_readable', source_url: hub.url })
    const other = unread.find(u => u.criteria.includes(c.id))
    if (other) return record(c, 'pending_verification', { reason: { document: 'document_to_read', other_site: 'on_another_site', page_limit: 'page_limit' }[other.kind], source_url: other.url })
    if (unsupported.length) return record(c, 'pending_verification', { reason: 'language_not_covered' })
    if (inner < MIN_INNER_PAGES) return record(c, 'pending_verification', { reason: 'few_pages_read' })
    return record(c, 'no_public_evidence', { source_url: home.final_url })
  })
  return { criteria, readable: !blocked, blocked_reason: blocked, pages_read: read.length, languages }
}
