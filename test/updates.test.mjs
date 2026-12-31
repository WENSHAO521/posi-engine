import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openDuck } from '../scripts/graph/duck.mjs'
import { CROSSREF_CORRECTION_TYPES, CROSSREF_STATUS_TYPES, crossrefKind } from '../src/updates/kinds.mjs'
import { crossrefEvents, dateOf, pubmedDate, pubmedEvents, retractionWatchEvent, titleMarkEvent } from '../src/updates/parse.mjs'
import { citationCounts, countsSql } from '../src/updates/policy.mjs'
import { buildRegister, firstDay } from '../src/updates/register.mjs'

const upd = (type, doi, date, source = 'publisher') => ({ DOI: doi, type, source, updated: { 'date-parts': [date] } })
const watch = (o = {}) => ({ 'Record ID': '1', RetractionNature: 'Retraction', RetractionDate: '3/5/2023 0:00', RetractionDOI: '10.1000/n1', RetractionPubMedID: '0', OriginalPaperDOI: '10.1000/A', OriginalPaperPubMedID: '11', Reason: '', ...o })
const build = (events, opts = {}) => buildRegister(events.flat().filter(Boolean), { observedAt: '2026-12-31', ...opts })
const one = events => { const { records } = build(events); assert.equal(records.length, 1); return records[0] }

test('Crossref: only what the publisher registered, and versions are not updates', () => {
  const e = crossrefEvents({ DOI: '10.1000/N1', 'update-to': [upd('retraction', '10.1000/a', [2023, 3, 5]), upd('retraction', '10.1000/a', [2023, 3, 5], 'retraction-watch'), upd('new_version', '10.1000/b', [2023])] })
  assert.deepEqual(e, [{ source: 'crossref', record: '10.1000/n1', kind: 'retraction', work: { doi: '10.1000/a' }, notice: { doi: '10.1000/n1' }, date: '2023-03-05', date_precision: 'day' }])
  assert.equal(crossrefKind('Retraction'), 'retraction')
  assert.equal(crossrefKind('comment'), null)
  assert.ok(!CROSSREF_STATUS_TYPES.some(t => CROSSREF_CORRECTION_TYPES.includes(t)))
})

test('a work marked as retracted on its own record has no separate notice', () => {
  const [e] = crossrefEvents({ DOI: '10.1000/a', title: ['RETRACTED: Retraction of claims'], 'update-to': [upd('retraction', '10.1000/A', [2023, 1, 2])] })
  // Its date is the work's own, so it says nothing about when the work was retracted.
  assert.deepEqual([e.notice, e.date, one([[e]]).certainty], [null, null, 'one_source'])
  assert.equal(retractionWatchEvent(watch({ RetractionDOI: '10.1000/a' })).notice, null)
})

test('a mark that a publisher put on the notice is not a retraction of the notice', () => {
  const own = title => crossrefEvents({ DOI: '10.1000/n1', title: [title], 'update-to': [upd('retraction', '10.1000/n1', [2023])] })
  for (const t of ['Retraction', 'Retraction Note: On A', 'Retraction of On A', 'Notice of Retraction', 'Erratum to: On A']) assert.deepEqual(own(t), [], t)
  for (const t of ['WITHDRAWN: On A', 'Withdrawal of antiepileptic drugs', 'Retractions in medicine', undefined]) assert.equal(own(t).length, 1, t)
  const { records, misplaced } = build([retractionWatchEvent(watch()), own('On A')])
  assert.deepEqual([records.length, misplaced.length, records[0].ids.doi], [1, 1, ['10.1000/a']])
  const reversed = build([retractionWatchEvent(watch()), crossrefEvents({ DOI: '10.1000/a', 'update-to': [upd('retraction', '10.1000/n1', [2023])] })])
  assert.deepEqual([reversed.records.length, reversed.misplaced.length], [1, 1])
})

test('a title that carries the publisher\'s mark is evidence without a date', () => {
  const kind = t => titleMarkEvent({ DOI: '10.1000/A', title: [t] })?.kind ?? null
  assert.deepEqual(['RETRACTED: On A', 'Retracted Article: On A', '[Retracted] On A', '<i>Retracted</i>: On A', 'WITHDRAWN: On A', 'REMOVED: On A', 'RETRACTED On A'].map(kind), ['retraction', 'retraction', 'retraction', 'retraction', 'withdrawal', 'removal', 'retraction'])
  assert.deepEqual(['Retracted papers in medicine', 'Retraction: On A', 'Withdrawn patients', 'Removed teeth: a survey', ''].map(kind), [null, null, null, null, null])
  assert.equal(titleMarkEvent({ DOI: '10.1000/A', title: ['RETRACTED: On A'] }).date, null)
})

test('withdrawn as out of date is superseded, and citations keep counting', () => {
  const [e] = crossrefEvents({ DOI: '10.1002/14651858.CD009623.pub3', 'update-to': [upd('withdrawal', '10.1002/14651858.cd009623.pub2', [2019])] })
  const w = retractionWatchEvent(watch({ OriginalPaperDOI: '10.1002/14651858.cd009623.pub2', RetractionDOI: '10.1002/14651858.CD009623.pub3', Reason: 'Withdrawn as Out of Date;' }))
  const r = one([[e], w])
  assert.deepEqual([r.status, r.taken_back_on, r.updates.length, r.updates[0].sources.length], ['superseded', null, 1, 2])
  assert.equal(crossrefEvents({ DOI: '10.2514/6.1.c1', 'update-to': [upd('withdrawal', '10.2514/6.1', [2021])] })[0].kind, 'withdrawal')
})

test('Retraction Watch: works without a DOI are kept, reasons are not, unknown dates are not made exact', () => {
  const e = retractionWatchEvent(watch({ OriginalPaperDOI: 'Unavailable', RetractionDOI: 'unavailable', Reason: 'Plagiarism of Text;Date of Article and/or Notice Unknown;' }))
  assert.deepEqual(e, { source: 'retraction_watch', record: '1', kind: 'retraction', work: { pmid: '11' }, notice: null, date: '2023', date_precision: 'year' })
  assert.equal(retractionWatchEvent(watch({ OriginalPaperDOI: '', OriginalPaperPubMedID: '0' })), null)
})

test('PubMed: the notice names the work by PMID, and by DOI where the reference has one', () => {
  const [e] = pubmedEvents({ uid: '99', epubdate: '', pubdate: '2023 Mar', articleids: [{ idtype: 'doi', value: '10.1000/n1' }], references: [{ reftype: 'Retraction of', pmid: 11, refsource: 'J X. 2020;1(1):1-9. doi: 10.1000/a.' }, { reftype: 'Cites', pmid: 5 }] })
  assert.deepEqual(e, { source: 'pubmed', record: '99', kind: 'retraction', work: { doi: '10.1000/a', pmid: '11' }, notice: { doi: '10.1000/n1', pmid: '99' }, date: '2023-03', date_precision: 'month' })
  assert.deepEqual(pubmedDate('', '2024 Jan-Feb'), { date: '2024-01', date_precision: 'month' })
})

test('a date that cannot exist is no date', () => {
  for (const d of [[2023, 2, 30], [2023, 13, 1], [1023], [null]]) assert.equal(dateOf(...d).date, null)
  assert.equal(firstDay('2023'), '2023-01-01')
  assert.equal(firstDay('2023-04'), '2023-04-01')
})

test('three sources on one retraction are one update with three pieces of evidence', () => {
  const r = one([retractionWatchEvent(watch()), crossrefEvents({ DOI: '10.1000/n1', 'update-to': [upd('withdrawal', '10.1000/a', [2023, 3, 9])] }), pubmedEvents({ uid: '99', pubdate: '2023', references: [{ reftype: 'Retraction of', pmid: 11, refsource: '' }] })])
  assert.deepEqual([r.status, r.taken_back_on, r.certainty, r.updates.length], ['retracted', '2023-03-05', 'several_sources', 1])
  assert.deepEqual(r.updates[0].sources, ['crossref', 'pubmed', 'retraction_watch'])
  assert.deepEqual(r.ids, { doi: ['10.1000/a'], pmid: ['11'] })
})

test('separate corrections stay separate, the same one is counted once', () => {
  const fix = (n, d) => crossrefEvents({ DOI: n, 'update-to': [upd('correction', '10.1000/a', d)] })
  const r = one([fix('10.1000/c1', [2021]), fix('10.1000/c2', [2022]), pubmedEvents({ uid: '7', pubdate: '2021', articleids: [{ idtype: 'doi', value: '10.1000/C1' }], references: [{ reftype: 'Erratum for', pmid: 11, refsource: 'doi: 10.1000/a' }] })])
  assert.equal(r.status, 'corrected')
  assert.deepEqual(r.updates.map(u => u.sources.length), [2, 1])
})

test('reinstatement ends a retraction; a later retraction stands again', () => {
  const back = retractionWatchEvent(watch({ RetractionNature: 'Reinstatement', 'Record ID': '2', RetractionDate: '1/1/2024 0:00', RetractionDOI: '10.1000/n2' }))
  assert.deepEqual([one([retractionWatchEvent(watch()), back]).status, one([retractionWatchEvent(watch()), back]).taken_back_on], ['published', null])
  const again = retractionWatchEvent(watch({ 'Record ID': '3', RetractionDate: '6/1/2025 0:00', RetractionDOI: '10.1000/n3' }))
  const r = one([retractionWatchEvent(watch()), back, again])
  assert.deepEqual([r.status, r.taken_back_on, r.updates.length], ['retracted', '2025-06-01', 3])
})

test('a mark without a date does not hide a retraction that follows a reinstatement', () => {
  const mark = titleMarkEvent({ DOI: '10.1000/a', title: ['RETRACTED: On A'] })
  const back = retractionWatchEvent(watch({ RetractionNature: 'Reinstatement', 'Record ID': '2', RetractionDate: '1/1/2024 0:00', RetractionDOI: '10.1000/n2' }))
  const again = retractionWatchEvent(watch({ 'Record ID': '3', RetractionDate: '1/1/2025 0:00', RetractionDOI: '10.1000/n3' }))
  const r = one([mark, back, again])
  assert.deepEqual([r.status, r.taken_back_on], ['retracted', '2025-01-01'])
  assert.equal(one([mark, back]).status, 'published')
})

test('evidence a source took back is kept and no longer decides date or certainty', () => {
  const cr = crossrefEvents({ DOI: '10.1000/n1', 'update-to': [upd('retraction', '10.1000/a', [2024, 6, 1])] })
  const first = build([retractionWatchEvent(watch()), cr], { observedAt: '2026-01-01' }).records
  assert.deepEqual([first[0].taken_back_on, first[0].certainty], ['2023-03-05', 'several_sources'])
  const [r] = build([cr], { observedAt: '2026-02-01', previous: first }).records
  assert.deepEqual([r.taken_back_on, r.certainty, r.updates[0].evidence.length], ['2024-06-01', 'one_source', 2])
})

test('a work keeps its id when a DOI seen on its own is later tied to its PMID', () => {
  const first = build([retractionWatchEvent(watch({ OriginalPaperDOI: '' }))], { observedAt: '2026-01-01' }).records
  const pm = pubmedEvents({ uid: '99', pubdate: '2023', references: [{ reftype: 'Retraction of', pmid: 11, refsource: 'doi: 10.1000/a' }] })
  // Retraction Watch is read first and names the DOI only; PubMed then ties it to the PMID of the edition before.
  const { records } = build([retractionWatchEvent(watch({ OriginalPaperPubMedID: '0' })), pm], { observedAt: '2026-02-01', previous: first })
  assert.deepEqual(records.map(r => r.posi_work_id), [first[0].posi_work_id])
})

test('an expression of concern does not take a work back', () => {
  const r = one([retractionWatchEvent(watch({ RetractionNature: 'Expression of concern' }))])
  assert.deepEqual([r.status, r.taken_back_on], ['expression_of_concern', null])
})

test('one PMID with two DOIs is a listed conflict and two works', () => {
  const { records, conflicts } = build([retractionWatchEvent(watch()), retractionWatchEvent(watch({ 'Record ID': '2', OriginalPaperDOI: '10.1000/b' }))])
  assert.equal(records.length, 2)
  assert.equal(conflicts.length, 1)
})

test('the next edition keeps ids, first observation and what a source no longer gives', () => {
  const pmidOnly = retractionWatchEvent(watch({ OriginalPaperDOI: '' }))
  const first = build([pmidOnly], { observedAt: '2026-01-01' }).records
  const second = build([retractionWatchEvent(watch())], { observedAt: '2026-02-01', previous: first }).records
  assert.equal(second[0].posi_work_id, first[0].posi_work_id)
  assert.deepEqual([second[0].first_observed_at, second[0].updates[0].evidence[0].last_observed_at], ['2026-01-01', '2026-02-01'])
  const third = build([], { observedAt: '2026-03-01', previous: second }).records
  assert.deepEqual([third[0].posi_work_id, third[0].status, third[0].updates[0].still_reported], [first[0].posi_work_id, 'published', false])
  const fourth = build([retractionWatchEvent(watch())], { observedAt: '2026-04-01', previous: third }).records
  assert.deepEqual([fourth[0].posi_work_id, fourth[0].status, fourth[0].first_observed_at], [first[0].posi_work_id, 'retracted', '2026-01-01'])
})

test('the order of the input does not change the register', () => {
  const events = [retractionWatchEvent(watch()), retractionWatchEvent(watch({ 'Record ID': '2', OriginalPaperDOI: '10.1000/b' })), ...crossrefEvents({ DOI: '10.1000/n1', 'update-to': [upd('retraction', '10.1000/a', [2023]), upd('correction', '10.1000/b', [2020, 1])] })]
  assert.deepEqual(build(events).records, build([...events].reverse()).records)
})

test('PJR-SPEC § 7: citations from a retracted work never count, citations to it only before it was retracted', async () => {
  const db = await openDuck()
  const back = on => ({ taken_back_on: on })
  for (const [cited, citing, on, expected] of [
    [null, null, '2023-01-01', true], [null, back('2025-01-01'), '2023-01-01', false],
    [back('2023-03-05'), null, '2023-03-04', true], [back('2023-03-05'), null, '2023-03-05', false],
    [back('2023'), null, '2023-02-01', false], [back('2023'), null, '2022-12-31', true],
    [back(null), null, '2020-01-01', false], [back('2023'), null, null, false],
  ]) {
    assert.equal(citationCounts(cited, citing, on), expected)
    const date = d => (d ? `DATE '${d}'` : 'NULL::DATE')
    const sql = countsSql({ citingBack: !!citing, citedBack: !!cited, backOn: date(firstDay(cited?.taken_back_on)), citedOn: date(on) })
    assert.equal((await db.one(`SELECT ${sql} AS c`)).c, expected)
  }
})
