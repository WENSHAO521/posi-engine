// PQF 2.0 (shadow): what counts as evidence, what only leaves a criterion open, and what must never count against a journal.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { CRITERIA, ASSESSMENT_STATUSES, PQF2_VERSION } from '../src/pqf2/criteria.mjs'
import { TERM_CRITERIA, SUPPORTED_LANGUAGES, termLanguages, matchTerm, normalizeText, languageCodes, isHubText } from '../src/pqf2/terms.mjs'
import { parsePage } from '../src/pqf2/page-text.mjs'
import { crawlJournal, fetchPage, inJournalSection, isPublicHost } from '../src/pqf2/crawl.mjs'
import { assessJournal, findStatement } from '../src/pqf2/assess.mjs'
import { applyReviews, expireEvidence, pqf2Outcome, reviewProblems } from '../src/pqf2/status.mjs'
import { compareRuns, spearman, EVERY_MUST } from '../src/pqf2/compare.mjs'

const DATE = '2026-12-31'
const HOME = 'https://journal.example.org/'
const filler = 'This paragraph gives the reader some background about how the office of the journal handles the matter from week to week. '.repeat(4)
const page = (title, body, lang = 'en') => `<html lang="${lang}"><head><title>${title}</title><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`
const FULL = {
  '/': page('Home', `<a href="/aims">Aims and scope</a> <a href="/board">Editorial board</a> <a href="/review">Peer review</a> <a href="/ethics">Publication ethics</a> <a href="/fees">Fees</a> <a href="/copyright">Copyright</a> <a href="/contact">Contact</a><p>${filler}</p>`),
  '/aims': page('Aims and scope', `<h1>Aims and scope</h1><p>The journal publishes research on river ecology and the management of fresh water in all regions. ${filler}</p>`),
  '/board': page('Editorial board', `<h1>Editorial board</h1><p>Editor-in-chief: Maria Lund, University of Oslo. Members: Jan Novak, Charles University; Ana Reis, University of Porto.</p><p>${filler}</p>`),
  '/review': page('Peer review', `<h1>Peer review</h1><p>Every manuscript is read by two external reviewers, and the names of authors and reviewers are withheld. ${filler}</p>`),
  '/ethics': page('Publication ethics', `<h1>Publication ethics</h1><p>The journal examines every allegation of research misconduct and informs the institution concerned. ${filler}</p>`),
  '/fees': page('Fees', `<h1>Author fees</h1><p>The journal does not charge authors any fee for submission or for publication. ${filler}</p>`),
  '/copyright': page('Copyright', `<h1>Copyright</h1><p>Authors keep the copyright of their articles and grant the journal a right of first publication. ${filler}</p>`),
  '/contact': page('Contact', `<h1>Contact</h1><p>Editorial office, published by the River Society, office@journal.example.org</p><p>${filler}</p>`),
}
/** A website as a fetch function: path → html, a status code, or an Error. */
const site = (pages, asked = []) => async url => {
  const u = new URL(url)
  asked.push(url)
  const v = pages[u.pathname]
  if (v instanceof Error) throw v
  const status = typeof v === 'number' ? v : v === undefined ? 404 : 200
  if (typeof v === 'object') return new Response(null, { status: 302, headers: v })
  const res = new Response(status === 200 ? v : 'x', { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
  return res
}
const run = async (pages, journal = {}, opts = {}) => {
  const j = { posi_id: 'POSI-J-000001', title: 'River Ecology', publisher: 'River Society', language: 'English', website_url: HOME, ...journal }
  const crawl = await crawlJournal(j, { fetchImpl: site(pages, opts.asked), wait: async () => {}, siblings: opts.siblings })
  const a = assessJournal(j, crawl, DATE)
  return { ...a, by: Object.fromEntries(a.criteria.map(c => [c.criterion_id.slice(5), c])), outcome: pqf2Outcome(a.criteria) }
}
const without = (...paths) => Object.fromEntries(Object.entries(FULL).filter(([k]) => !paths.includes(k)))

test('the registry is complete, neutral, and covers the 18 dimensions', () => {
  assert.equal(new Set(CRITERIA.map(c => c.id)).size, CRITERIA.length)
  const dims = new Set(CRITERIA.map(c => c.dimension))
  for (const d of ['editorial_governance', 'editorial_independence', 'peer_review_transparency', 'publication_ethics', 'research_integrity', 'author_transparency', 'financial_transparency', 'copyright_and_licensing', 'digital_preservation', 'publication_regularity', 'metadata_quality', 'correction_and_retraction', 'complaints_and_appeals', 'conflict_of_interest', 'data_and_materials', 'ai_disclosure', 'accessibility', 'publisher_accountability']) assert.ok(dims.has(d), d)
  for (const c of CRITERIA) assert.ok(c.definition && c.evidence && c.principles, c.id)
  // Technical observations never decide the outcome.
  for (const c of CRITERIA.filter(x => ['metadata_quality', 'accessibility'].includes(x.dimension))) assert.equal(c.class, 'informational')
  for (const c of CRITERIA.filter(x => x.class === 'mandatory')) assert.doesNotMatch(`${c.definition} ${c.evidence}`, /doi|crossref|scopus|web of science|openalex|english/i)
})

test('every criterion judged by wording has terms in every supported language it needs', () => {
  assert.equal(SUPPORTED_LANGUAGES.length, 18)
  for (const id of TERM_CRITERIA) for (const l of termLanguages(id)) assert.ok(SUPPORTED_LANGUAGES.includes(l), `${id} ${l}`)
  for (const c of CRITERIA.filter(x => x.class === 'mandatory')) assert.deepEqual(SUPPORTED_LANGUAGES.filter(l => !termLanguages(c.id).includes(l)), [], c.id)
})

test('wording is recognised across scripts, and an empty or unrelated text matches nothing', () => {
  for (const [id, text] of [
    ['PQF2-PR-1', 'Evaluación por pares'], ['PQF2-PR-1', 'Рецензирование рукописей'], ['PQF2-PR-1', '同行评审流程'], ['PQF2-PR-1', '同行評審'], ['PQF2-PR-1', '査読について'], ['PQF2-PR-1', '동료심사 절차'], ['PQF2-PR-1', 'فرایند داوری'],
    ['PQF2-PE-1', 'Éthique de la publication'], ['PQF2-PE-1', 'أخلاقيات النشر'], ['PQF2-PE-1', 'Zasady etyki'], ['PQF2-EG-1', 'Amaç ve Kapsam'], ['PQF2-FT-1', 'Taxas de publicação'],
  ]) assert.ok(matchTerm(id, normalizeText(text)), `${id} ${text}`)
  for (const id of TERM_CRITERIA) { assert.equal(matchTerm(id, ''), null, id); assert.equal(matchTerm(id, 'zzz qqq'), null, id) }
  assert.equal(isHubText('zzz qqq'), false)
  assert.deepEqual(languageCodes('English; Chinese'), ['en', 'zh'])
})

test('a journal that states everything is eligible, and each record says where and when it was found', async () => {
  const r = await run(FULL)
  assert.equal(r.outcome.status, 'eligible', JSON.stringify(r.outcome))
  for (const c of r.criteria) {
    assert.ok(ASSESSMENT_STATUSES.includes(c.status))
    assert.equal(c.methodology_version, PQF2_VERSION)
    if (c.status !== 'verified') continue
    assert.match(c.source_url, /^https:\/\/journal\.example\.org\//)
    assert.match(c.page_sha256, /^[0-9a-f]{64}$/)
    assert.ok(c.excerpt && c.retrieved_at && c.assessed_at === DATE && c.assessed_by === 'automated')
  }
})

test('no DOI, no database listing and no article metadata change nothing in the outcome', async () => {
  const r = await run(FULL, { doaj_status: 'not_listed' })
  assert.equal(r.by['MD-2'].status, 'no_public_evidence')
  assert.equal(r.outcome.status, 'eligible')
  const any = await run({ ...FULL, '/aims': FULL['/aims'].replace('</body>', '<a href="https://hdl.handle.net/2433/1">1</a></body>') })
  assert.equal(any.by['MD-2'].status, 'verified', 'an identifier of any scheme counts')
})

test('a site in another language is judged by its own wording', async () => {
  const relleno = 'La oficina de la revista explica en esta página cómo atiende cada consulta durante la semana y a lo largo del año. '.repeat(4)
  const es = (t, h, p) => page(t, `<h1>${h}</h1><p>${p} ${relleno}</p>`, 'es')
  const r = await run({
    '/': page('Inicio', `<a href="/a">Enfoque y alcance</a> <a href="/b">Equipo editorial</a> <a href="/c">Proceso de evaluación por pares</a> <a href="/d">Código de ética</a> <a href="/e">Cargos para los autores</a> <a href="/f">Aviso de derechos de autor</a> <a href="/g">Contacto</a><p>${relleno}</p>`, 'es'),
    '/a': es('Enfoque', 'Enfoque y alcance', 'La revista publica trabajos sobre ríos.'), '/b': es('Equipo', 'Equipo editorial', 'Directora: Ana Ruiz, Universidad de Chile.'),
    '/c': es('Evaluación', 'Evaluación por pares', 'Dos personas externas leen cada manuscrito.'), '/d': es('Ética', 'Código de ética', 'La revista investiga toda acusación de mala conducta.'),
    '/e': es('Cargos', 'Cargos para los autores', 'La revista no cobra por el envío ni por la publicación.'), '/f': es('Derechos', 'Derechos de autor', 'Los autores conservan los derechos de autor.'),
    '/g': es('Contacto', 'Contacto', 'Editada por la Sociedad de Ríos, revista@journal.example.org.'),
  }, { language: 'Spanish', publisher: null })
  assert.equal(r.outcome.status, 'eligible', JSON.stringify(r.outcome))
})

test('a site that refuses, fails or cannot be read is never taken as a journal without policies', async () => {
  for (const [answer, reason] of [[403, 'site_refused'], [500, 'site_unreachable'], [new TypeError('fetch failed'), 'site_unreachable'], [404, 'address_not_found']]) {
    const r = await run({ '/': answer })
    assert.equal(r.readable, false)
    assert.equal(r.outcome.status, 'review_required')
    assert.deepEqual(r.outcome.no_public_evidence, [])
    assert.equal(r.by['PE-1'].reason, reason)
  }
  const empty = await run({ '/': '' })
  assert.equal(empty.readable, false)
  assert.equal(empty.by['PE-1'].reason, 'page_not_readable')
  assert.equal(empty.outcome.status, 'review_required')
  assert.equal((await run({}, { website_url: null })).by['PE-1'].reason, 'no_website_address')
  assert.equal((await run({ '/': page('App', '<div id="root"></div>') })).by['PE-1'].reason, 'page_needs_browser')
  const blocked = await run({ ...FULL, '/robots.txt': 'User-agent: *\nDisallow: /' })
  assert.equal(blocked.by['PE-1'].reason, 'robots_txt')
})

test('one page that fails leaves its criterion open; one that is missing after a real reading is reported as not found', async () => {
  const failed = await run({ ...FULL, '/ethics': 500 })
  assert.equal(failed.by['PE-1'].status, 'pending_verification')
  assert.equal(failed.outcome.status, 'review_required')
  const absent = await run({ ...without('/fees'), '/': FULL['/'].replace('<a href="/fees">Fees</a>', '') })
  assert.equal(absent.by['FT-1'].status, 'no_public_evidence')
  assert.equal(absent.outcome.status, 'insufficient_evidence')
  assert.notEqual(absent.outcome.status, 'not_eligible')
})

test('too few pages, a document, or a language without terms leave the question open', async () => {
  const few = await run({ '/': page('Home', `<a href="/aims">Aims and scope</a><p>${filler}</p>`), '/aims': FULL['/aims'] })
  assert.equal(few.by['PE-1'].reason, 'few_pages_read')
  const pdf = await run({ ...without('/ethics'), '/': FULL['/'].replace('"/ethics"', '"/files/ethics.pdf"') })
  assert.equal(pdf.by['PE-1'].reason, 'document_to_read')
  const other = await run({ ...without('/fees'), '/': FULL['/'].replace('<a href="/fees">Fees</a>', '').replace('lang="en"', 'lang="ka"') })
  assert.equal(other.by['FT-1'].reason, 'language_not_covered')
})

test('a menu entry is not evidence, and a passing mention only points a reviewer to it', async () => {
  const blocks = html => parsePage(page('x', html), HOME).blocks
  assert.equal(findStatement('PQF2-PE-1', blocks('<a href="/e">Publication ethics</a>')), null)
  const mention = await run({ ...without('/ethics'), '/': FULL['/'].replace('<a href="/ethics">Publication ethics</a>', ''), '/contact': FULL['/contact'].replace('<p>Editorial', '<p>Our staff attended a seminar about publication ethics in Oslo last spring, together with colleagues from other journals in the region.</p><p>Editorial') })
  assert.equal(mention.by['PE-1'].status, 'pending_verification')
  assert.equal(mention.by['PE-1'].reason, 'mentioned_only')
  assert.match(mention.by['PE-1'].excerpt, /seminar/)
})

test('the journal’s own name and the publishing software’s stock text are not evidence', async () => {
  const named = await run({ ...without('/ethics'), '/': FULL['/'].replace('<a href="/ethics">Publication ethics</a>', '') .replace('<p>', '<h2>Journal of Publication Ethics</h2><p>') }, { title: 'Journal of Publication Ethics' })
  assert.notEqual(named.by['PE-1'].status, 'verified')
  assert.ok(JSON.parse(readFileSync(new URL('../src/pqf2/ojs-default-text.json', import.meta.url), 'utf8')).fingerprints.length > 400)
})

test('another journal’s pages on the same platform do not count', async () => {
  assert.equal(inJournalSection('https://p.org/index.php/b/fees', 'https://p.org/index.php/a'), false)
  assert.equal(inJournalSection('https://p.org/a/ethics', 'https://p.org/a/about'), true)
  assert.equal(inJournalSection('https://p.org/b/ethics', 'https://p.org/a', ['https://p.org/b']), false)
  assert.equal(inJournalSection('https://p.org/ethics', 'https://p.org/a', ['https://p.org/b']), true)
  assert.equal(inJournalSection('https://www.jstage.jst.go.jp/browse/other', 'https://www.jstage.jst.go.jp/browse/mine/-char/en'), false)
  assert.equal(inJournalSection('https://www.jstage.jst.go.jp/article/mine/1/1/1_1', 'https://www.jstage.jst.go.jp/browse/mine/-char/en'), true)
  const asked = []
  await run({ '/a': page('A', `<a href="/b/ethics">Publication ethics</a><p>${filler}</p>`), '/b/ethics': FULL['/ethics'] }, { website_url: `${HOME}a` }, { asked, siblings: [`${HOME}b`] })
  assert.equal(asked.some(u => u.includes('/b/')), false)
})

test('fixed Open Journal Systems addresses are taken from this journal, not from a neighbour its front page links to', async () => {
  const asked = []
  const r = await run({
    '/index.php/mine': page('Mine', `<p>Open Journal Systems</p><a href="/index.php/other/about">Our other journal</a> <a href="/index.php/mine/about">About</a><p>${filler}</p>`),
    '/index.php/mine/about': FULL['/aims'], '/index.php/other/about': FULL['/ethics'], '/index.php/other/about/editorialTeam': FULL['/board'],
  }, { website_url: `${HOME}index.php/mine` }, { asked, siblings: [`${HOME}index.php/other`] })
  assert.equal(asked.some(u => u.includes('/other')), false)
  assert.ok(asked.some(u => u.endsWith('/mine/about/editorialTeam')))
  for (const id of ['EG-2', 'PE-1']) assert.notEqual(r.by[id].status, 'verified')
})

test('a page cannot send the reader into a private network', async () => {
  for (const h of ['localhost', '127.0.0.1', '10.0.0.8', '192.168.1.1', '169.254.169.254', '172.16.0.1', '[::1]', 'db.internal']) assert.equal(isPublicHost(h), false, h)
  assert.equal(isPublicHost('journal.example.org'), true)
  const asked = []
  await run({ ...FULL, '/': FULL['/'].replace('"/ethics"', '"http://169.254.169.254/ethics"') }, {}, { asked })
  assert.equal(asked.some(u => u.includes('169.254')), false)
})

test('a redirect is checked before it is followed', async () => {
  const asked = []
  const r = await run({ ...FULL, '/ethics': { location: 'http://127.0.0.1/ethics' } }, {}, { asked })
  assert.equal(asked.some(u => u.includes('127.0.0.1')), false)
  assert.equal(r.by['PE-1'].status, 'pending_verification')
  assert.equal(r.by['PE-1'].reason, 'on_another_site')
  const moved = await run({ ...FULL, '/ethics': { location: '/policy' }, '/policy': FULL['/ethics'] })
  assert.equal(moved.by['PE-1'].status, 'verified')
  assert.match(moved.by['PE-1'].source_url, /\/policy$/)
  assert.equal((await run({ ...FULL, '/': { location: '/' } })).readable, false, 'a redirect loop ends')
})

test('an oversized page is dropped while it is being read', async () => {
  let sent = 0
  const body = new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(1_000_000)) } })
  const page = await fetchPage(HOME, { fetchImpl: async () => new Response(body, { headers: { 'content-type': 'text/html' } }) })
  assert.equal(page.fetch_status, 'parse_error')
  assert.ok(sent < 20)
})

test('an empty section does not borrow the text of the next one', () => {
  const at = html => findStatement('PQF2-PE-1', parsePage(page('x', html), HOME).blocks)
  assert.equal(at(`<h2>Publication ethics</h2><h2>Contact</h2><p>${filler}</p>`), null)
  assert.equal(at(`<h2>Publication ethics</h2><h3>Duties of editors</h3><p>${filler}</p>`).basis, 'section')
})

test('a policy page that failed leaves open what it may have held', async () => {
  const r = await run({ ...without('/ethics'), '/': FULL['/'].replace('<a href="/ethics">Publication ethics</a>', '<a href="/policies">Policies</a>'), '/policies': 500 })
  assert.equal(r.by['PE-1'].status, 'pending_verification')
})

test('a two-letter journal code is not taken for a language', () => {
  const others = ['https://p.org/journals/other']
  assert.equal(inJournalSection('https://p.org/journals/other/fees', 'https://p.org/journals/ab', others), false)
  assert.equal(inJournalSection('https://p.org/journals/other/fees', 'https://p.org/journals/ar', others), false, 'even when the code is also a language')
  assert.equal(inJournalSection('https://p.org/journals/ab/fees', 'https://p.org/journals/ab', others), true)
})

test('who publishes the journal does not change its result', async () => {
  const [a, b] = await Promise.all(['River Society', 'Another House'].map(p => run(Object.fromEntries(Object.entries(FULL).map(([k, v]) => [k, v.replaceAll('River Society', p)])), { publisher: p, source_group: p, country: p })))
  assert.deepEqual(a.criteria.map(c => c.status), b.criteria.map(c => c.status))
  for (const f of readdirSync(new URL('../src/pqf2/', import.meta.url)).filter(x => x.endsWith('.mjs'))) assert.doesNotMatch(readFileSync(new URL(`../src/pqf2/${f}`, import.meta.url), 'utf8'), /source_group|journal\.country/, f)
})

const record = (criterion_id, status = 'verified', extra = {}) => ({ criterion_id, status, assessed_at: DATE, assessed_by: 'automated', reason: null, ...extra })
const all = (over = {}) => CRITERIA.map(c => record(c.id, over[c.id] ?? (c.class === 'critical' ? 'pending_verification' : 'verified')))

test('the outcome follows from the mandatory criteria and confirmed concerns only', () => {
  assert.equal(pqf2Outcome(all()).status, 'eligible')
  const optional = Object.fromEntries(CRITERIA.filter(c => ['recommended', 'informational'].includes(c.class)).map(c => [c.id, 'no_public_evidence']))
  assert.equal(pqf2Outcome(all(optional)).status, 'eligible')
  assert.equal(pqf2Outcome(all({ 'PQF2-FT-1': 'no_public_evidence' })).status, 'insufficient_evidence')
  assert.equal(pqf2Outcome(all({ 'PQF2-FT-1': 'pending_verification' })).status, 'review_required')
  assert.equal(pqf2Outcome(all({ 'PQF2-FT-1': 'confirmed_noncompliant' })).status, 'not_eligible')
  assert.equal(pqf2Outcome(all({ 'PQF2-X-1': 'confirmed_noncompliant' })).status, 'not_eligible')
  assert.throws(() => pqf2Outcome(all().slice(1)), /no record/)
  assert.ok(EVERY_MUST.length > 8)
})

const decision = (over = {}) => ({ review_id: 'R1', posi_id: 'POSI-J-000001', criterion_id: 'PQF2-FT-1', action: 'decision', status: 'confirmed_noncompliant', reviewer: 'A', date: '2027-01-02', evidence_url: 'https://journal.example.org/fees', note: 'Fee charged but not stated.', ...over })

test('a reviewer’s decision needs evidence, stands until appealed, and an appeal needs another reviewer', () => {
  assert.deepEqual(reviewProblems(decision()), [])
  assert.ok(reviewProblems(decision({ evidence_url: null })).length)
  assert.ok(reviewProblems(decision({ note: ' ' })).length)
  assert.ok(reviewProblems(decision({ status: 'not_applicable' })).length, 'a mandatory criterion always applies')
  const fee = rs => applyReviews(all({ 'PQF2-FT-1': 'no_public_evidence' }), rs).find(c => c.criterion_id === 'PQF2-FT-1')
  assert.equal(fee([decision()]).status, 'confirmed_noncompliant')
  assert.equal(fee([decision()]).automated_status, 'no_public_evidence')
  const appeal = { review_id: 'R2', posi_id: 'POSI-J-000001', criterion_id: 'PQF2-FT-1', action: 'appeal', appeals: 'R1', reviewer: 'Journal', date: '2027-01-10', note: 'The fee is on the author page.' }
  assert.equal(fee([decision(), appeal]).status, 'pending_verification')
  assert.throws(() => fee([decision(), appeal, decision({ review_id: 'R3', status: 'verified', date: '2027-01-20' })]), /another reviewer/)
  const closed = fee([decision(), appeal, decision({ review_id: 'R3', status: 'verified', reviewer: 'B', date: '2027-01-20' })])
  assert.equal(closed.status, 'verified')
  assert.deepEqual(closed.history.map(h => h.review_id), ['R1', 'R2', 'R3'])
  assert.throws(() => fee([decision(), decision()]), /duplicate/)
})

test('evidence expires after a year; a confirmed problem does not lapse by itself', () => {
  const [old, fresh, bad] = expireEvidence([record('PQF2-FT-1', 'verified', { assessed_at: '2025-12-30' }), record('PQF2-EG-1'), record('PQF2-PE-1', 'confirmed_noncompliant', { assessed_at: '2024-01-01' })], DATE)
  assert.deepEqual([old.status, old.reason, old.expired_status], ['pending_verification', 'evidence_expired', 'verified'])
  assert.equal(fresh.status, 'verified')
  assert.equal(bad.status, 'confirmed_noncompliant')
})

test('the comparison counts what is there and refuses results it cannot place', () => {
  const res = (posi_id, over, readable = true) => ({ posi_id, criteria: all(over), outcome: pqf2Outcome(all(over)), site: { readable, blocked_reason: readable ? null : 'site_refused' } })
  const js = [{ posi_id: 'A', language: 'English', article_count: 5, pqf1_auto: { total: 30 } }, { posi_id: 'B', language: 'Spanish', article_count: 500, pqf1_auto: { total: 80 } }, { posi_id: 'C', language: 'Spanish', pqf: { total: 60 } }]
  const out = compareRuns(js, [res('A', {}), res('B', { 'PQF2-FT-1': 'no_public_evidence' }), res('C', Object.fromEntries(EVERY_MUST.map(id => [id, 'pending_verification'])), false)])
  assert.equal(out.all.pqf2.site_read, 2)
  assert.deepEqual(out.pqf1_status_against_pqf2_outcome, { not_eligible: { eligible: 1 }, eligible: { insufficient_evidence: 1 } })
  assert.deepEqual(out.site_not_read, { site_refused: 1 })
  assert.deepEqual(Object.keys(out.by_language), ['groups under 5 journals'])
  assert.throws(() => compareRuns(js, [res('Z', {})]), /not in the journal list/)
  assert.throws(() => compareRuns(js, [res('A', {}), res('A', {})]), /two results/)
  assert.equal(spearman([1, 2, 3], [10, 20, 30]), 1)
  assert.equal(spearman([1, 1, 1], [1, 2, 3]), null)
})
