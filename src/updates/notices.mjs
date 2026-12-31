/**
 * Which publications named as notices are nothing but a notice. A source names them, yet some are
 * articles: a comment, a later version of a review, or a pair registered by mistake. So the title has to say it too, or
 * be that of the work the notice is about, and nothing else may show an article: see articleInstead(). In doubt the
 * publication stays an item. Pure functions, no I/O.
 */
/** Words that announce an update wherever they stand. */
const ANYWHERE = /\b(?:errat(?:um|a)|corrigend(?:um|a)|expres+ions? of concerns?|fe de (?:erratas?|errores)|correcci(?:[oó]n|ones)|retractaci[oó]n|rettelse|berichtigung|publication notice|(?:publisher|editor|author)[’'`]?s?[’'`]? (?:note|correction)|department of error)\b|正誤表|訂正|撤回|更正|勘误|勘誤|정오표|정정/i
/** Words that also have a plain meaning ("clot retraction", "removal of dyes"): at the start with what follows in a notice, set off by punctuation, or at the end. */
const START = /^\W*(?:(?:notice|statement) of\b|(?:retraction|withdrawal|removal|correction|addendum|corrected|retracted|withdrawn|removed)s?(?:\s*[:.\u2013\u2014[(-]|\s*$|\s+(?:notice|note|statement|to|for)\b)|(?:retraction|correction|addendum) )/i
const SET_OFF = /[:.[(\u2013\u2014-]\s*(?:retraction|retracted(?: article)?|withdrawal|withdrawn|removal|correction|corrected|addendum)s?\s*(?:[\])]|$|notice\b)/i
/** Headings of journals that name the mistake: "Error in Figure 2", "Incorrect Author Name", "Omission in the Funding Section". */
const MISTAKE = /\b(?:errors?|incorrect(?:ly)?|misspell(?:ed|ing)|omission|omitted|missing|inaccurac(?:y|ies)|clarifications?)\b/i
const CHANGE = /^\W*(?:incomplete|omission|addition of|changes? to|clarifications?|missing)\b/i
/** The corrected article given as a reference instead of a title: "2020;25(3)", "June 2020 (vol. 222, no. 6, page 624)". */
const REFERENCE = /\b(?:19|20)\d\d\s*;\s*\d+|\(vol\.? ?\d+/i
const WORDS_OF_A_HEADING = 14

const plain = title => String(title ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/<[^>]+>/g, '').replace(/&(?:amp;)?[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim()

/** With this many references a publication is an article: a corrected edition printed in full, or the wrong end of a pair. */
export const REFERENCES_OF_AN_ARTICLE = 10

/**
 * Some publishers register a pair the wrong way round, so that the article is named as the notice about its notice. It
 * came out first. A date of 1 January may stand for a year alone and shows nothing within that year.
 * @param {{ refs: number|null, date: string|null, about: string|null }} p - `about`: date of the earliest work it is about
 */
export function articleInstead({ refs, date, about }) {
  if (refs >= REFERENCES_OF_AN_ARTICLE) return 'references'
  if (!date || !about || date >= about || (date.endsWith('-01-01') && date.slice(0, 4) === about.slice(0, 4))) return null
  return 'earlier'
}

const MARK = /^\W*(?:retracted|withdrawn|removed|retraction)(?: article)?\s*[:\])]/i
/** Letters and digits of a title, without the mark a publisher puts before it. */
const key = title => plain(title).replace(MARK, '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '')
/** Shorter titles ("Editorial") say nothing when they are the same. */
const TELLING = 20
/** A comment names the article it discusses and is a publication of its own. */
const COMMENT = /^\W*(?:comments? (?:on|to)|commentary|repl(?:y|ies) to|response to|letter|re:)/i

/**
 * @param {string} title - as registered
 * @param {string[]} kinds - what the register says it announces
 * @param {string[]} [works] - titles of the works it is about: many notices carry the title of the article and nothing else
 */
export function isNotice(title, kinds, works = []) {
  // A later version that takes the place of an earlier one is a publication of its own.
  if (kinds.every(k => k === 'superseded')) return false
  const t = plain(title)
  if (works.some(w => key(w).length >= TELLING && (key(t) === key(w) || (!COMMENT.test(t) && key(t).includes(key(w)))))) return true
  return ANYWHERE.test(t) || START.test(t) || SET_OFF.test(t) || CHANGE.test(t) || REFERENCE.test(t) || (MISTAKE.test(t) && t.split(' ').length <= WORDS_OF_A_HEADING)
}
