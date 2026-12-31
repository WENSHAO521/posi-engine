/**
 * page-text.mjs — HTML to text blocks and links, for PQF 2.0.
 *
 * Keeps apart what a page says and what its menus link to: a menu entry
 * "Publication ethics" is a place to look, not a policy. No HTML parser, as in
 * the rest of this repository.
 */
import { normalizeText } from './terms.mjs'

const BLOCK = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'tr', 'dt', 'dd', 'dl', 'section', 'article', 'br', 'ul', 'ol', 'table', 'header', 'footer', 'nav', 'main', 'aside', 'form', 'option', 'select', 'button', 'label', 'legend', 'fieldset', 'blockquote', 'pre', 'figure', 'figcaption', 'title', 'body', 'hr', 'summary', 'details'])
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '', ndash: '-', mdash: '-', rsquo: "'", lsquo: "'", copy: '©', laquo: '«', raquo: '»' }
const ACCENT = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327', ring: '\u030a', caron: '\u030c' }

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d?);/gi, (all, e) => {
    if (e[0] === '#') {
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' '
    }
    if (NAMED[e.toLowerCase()] !== undefined) return NAMED[e.toLowerCase()]
    const m = /^([a-z])(acute|grave|circ|tilde|uml|cedil|ring|caron)$/i.exec(e)
    return m ? (m[1] + ACCENT[m[2].toLowerCase()]).normalize('NFC') : all
  })
}

const attr = (tag, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim() : null
}

/**
 * Length of text in units comparable between scripts: a CJK character carries
 * about as much as three letters.
 */
export function textWeight(text) {
  const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length
  return text.length + 2 * cjk
}

/**
 * @returns {{ lang: string|null, title: string, viewport: boolean, blocks: { text: string, norm: string, heading: boolean, level: number, link: boolean, weight: number }[], links: { url: string, text: string }[] }}
 *   `link` marks a block that is only (or mostly) link text, such as a menu entry.
 */
export function parsePage(html, baseUrl) {
  const src = String(html ?? '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  const lang = attr(/<html\b([^>]*)>/i.exec(src)?.[1] ?? '', 'lang')
  const viewport = /<meta\b[^>]*name\s*=\s*["']?viewport/i.test(src)
  let base = baseUrl
  try { const href = attr(/<base\b([^>]*)>/i.exec(src)?.[1] ?? '', 'href'); if (href) base = new URL(href, baseUrl).href } catch { /* keep the page's own URL */ }

  const blocks = []
  const links = []
  let title = ''
  let buf = '', linkLen = 0, level = 0, anchor = null, nav = 0
  const flush = () => {
    const text = decodeEntities(buf).replace(/\s+/g, ' ').trim()
    if (text) {
      const link = nav > 0 || linkLen >= text.length * 0.6
      blocks.push({ text, norm: normalizeText(text), heading: level > 0, level, link, weight: textWeight(text) })
    }
    buf = ''; linkLen = 0
  }
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)|</g
  for (let m; (m = re.exec(src));) {
    if (m[4] !== undefined) {
      buf += m[4]
      if (anchor) { anchor.text += m[4]; linkLen += m[4].trim().length }
      continue
    }
    if (!m[2]) { buf += '<'; continue }
    const tag = m[2].toLowerCase()
    const closing = m[1] === '/'
    if (BLOCK.has(tag)) {
      if (tag === 'title' && closing && !title) { title = decodeEntities(buf).replace(/\s+/g, ' ').trim(); buf = ''; linkLen = 0; continue }
      flush()
      if (/^h[1-6]$/.test(tag)) level = closing ? 0 : Number(tag[1])
      if (tag === 'nav') nav = Math.max(0, nav + (closing ? -1 : 1))
    } else if (tag === 'a') {
      if (closing) {
        if (anchor) links.push(anchor)
        anchor = null
      } else {
        if (anchor) links.push(anchor)
        const href = attr(m[3], 'href')
        anchor = href ? { href, text: '', label: attr(m[3], 'title') ?? attr(m[3], 'aria-label') ?? '' } : null
      }
    } else if (tag === 'img' && anchor) anchor.label ||= attr(m[3], 'alt') ?? ''
    else buf += ' '
  }
  if (anchor) links.push(anchor)
  flush()
  const seen = new Set()
  const out = []
  for (const l of links) {
    if (/^(mailto|tel|javascript|data):|^#/i.test(l.href)) continue
    let url
    try { url = new URL(l.href, base) } catch { continue }
    if (!/^https?:$/.test(url.protocol)) continue
    url.hash = ''
    const text = decodeEntities(l.text).replace(/\s+/g, ' ').trim() || l.label
    const key = `${url.href}\n${text}`
    if (!seen.has(key)) { seen.add(key); out.push({ url: url.href, text }) }
  }
  const code = lang?.toLowerCase().split(/[-_]/)[0] || null
  // Country codes written where a language code belongs.
  return { lang: { jp: 'ja', kr: 'ko', cn: 'zh', ua: 'uk' }[code] ?? code, title, viewport, blocks, links: out }
}

/** Decodes a response body by its declared charset (header, then meta), UTF-8 otherwise. */
export function decodeBody(bytes, contentType) {
  const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1')
  const label = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType ?? '')?.[1] ?? /<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8'
  try { return new TextDecoder(label).decode(bytes) } catch { return new TextDecoder('utf-8').decode(bytes) }
}

/** A page that answers 200 but shows a bot check instead of its content. */
export function isChallengePage(html) {
  return /cf-chl-|challenge-platform|_Incapsula_Resource|captcha-delivery|<title>\s*(just a moment|attention required|access denied|robot check|human verification|one moment, please|verifying|checking your browser)|sgcaptcha|awswaf|ddos-guard|making sure you.{0,3}re not a bot/i.test(html.slice(0, 60000)) && textWeight(html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')) < 3000
}
