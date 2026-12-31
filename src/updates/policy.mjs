/**
 * PJR-SPEC.md § 7 as code: which citations stop counting once a work is taken back. The work itself stays in every
 * denominator. Pure functions, no I/O; the SQL and citationCounts() are held to the same results by test/updates.test.mjs.
 */
import { firstDay } from './register.mjs'

/**
 * @param {{ taken_back_on: string|null }|null} cited - register record when the cited work is taken back, else null
 * @param {{ taken_back_on: string|null }|null} citing - the same for the citing work
 * @param {string|null} citedOn - publication date of the citing work
 * A citation from a work taken back never counts. A citation to one counts when it was published before the day the
 * work was taken back; a date known only to a month or year starts with its first day. Without a date on either side
 * nothing shows that the citation came first, so it does not count.
 */
export function citationCounts(cited, citing, citedOn) {
  if (citing) return false
  if (!cited) return true
  return !!cited.taken_back_on && !!citedOn && citedOn < firstDay(cited.taken_back_on)
}

/** The rule in SQL. Columns: `citing_back`, `cited_back` booleans, `back_on` and `cited_on` dates. */
export const countsSql = ({ citingBack, citedBack, backOn, citedOn }) =>
  `(NOT ${citingBack} AND (NOT ${citedBack} OR coalesce(${citedOn} < ${backOn}, false)))`
