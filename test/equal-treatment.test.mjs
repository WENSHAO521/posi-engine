// Every journal is scored by the same rules, whoever publishes it (posi-data GOVERNANCE-1.0.md § 3). The scoring
// functions are given records whose identity fields throw when read, so a rule that so much as looks at the publisher
// fails here; and no source file may name a related party.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { rateJournal } from '../src/ajr-e-rerate.mjs'
import { rateMatureJournal, buildCitationPeerSets } from '../src/ajr-m-rerate.mjs'
import { computeAutoPqf } from '../scripts/directory/auto-pqf.mjs'
import { rankCitationEdition } from '../src/citation-ranking.mjs'
import { calculatePNCI, buildBaselines } from '../src/pnci.mjs'
import { EDITORIAL_GOVERNANCE_ITEMS, RESEARCH_INTEGRITY_ITEMS, INFRASTRUCTURE_ITEMS } from '../src/ajr-early-stage.mjs'
import { assess, usualByCategory } from '../src/integrity/signals.mjs'
import { TRANSPARENCY_ITEMS } from '../src/shared-dimensions.mjs'
import { rateEarly, rateMature } from '../src/ajr2/score.mjs'
import { classifyStage } from '../src/ajr2/stage.mjs'
import { rankEdition } from '../src/ranking2/rank.mjs'

const IDENTITY = ['publisher', 'source_group', 'title', 'short_title', 'website_url', 'oai_base_url', 'country', 'registration_country', 'journal_code']
const blind = record => new Proxy(record, {
  get(target, key) {
    if (IDENTITY.includes(key)) throw new Error(`scoring read "${key}"`)
    return target[key]
  },
  ownKeys() { throw new Error('scoring copied the whole record') },
})

const articles = Array.from({ length: 30 }, (_, i) => ({
  title: `Study ${i}`, hasAbstract: true, referenceCount: 20, hasLicense: true, documentType: 'journal-article',
  publishedDate: `2025-01-${String(1 + (i % 28)).padStart(2, '0')}`, issueOrPeriod: 'v1i1',
  authors: [{ affiliation: `Univ ${i}`, orcid: `0000-${i}`, given_name: 'A', family_name: `N${i}` }],
}))
const journalEvidence = { evidence_items: [...EDITORIAL_GOVERNANCE_ITEMS, ...RESEARCH_INTEGRITY_ITEMS, ...TRANSPARENCY_ITEMS].map(i => ({ id: i.id, status: 'met' })) }
const worksEvidence = {
  total_results: 60, article_sample: articles, sample_adequacy: { sufficient: true, size: 30, meets_target: true },
  infrastructure_item_statuses: Object.fromEntries(INFRASTRUCTURE_ITEMS.map(i => [i.id, 'met'])),
  publishing_stability: { cadence: { expectedWindows: 10, metWindows: 10 }, continuity: { totalWindows: 10, activeWindows: 10 }, deposit_timeliness: 'met' },
}
const ratingDate = new Date('2026-12-07T00:00:00Z')
const journal = first_published => blind({ posi_id: 'POSI-J-000001', issn_online: '1234-5678', issn_print: null, frequency: 'Quarterly', early_stage_rating: { first_published } })

test('AJR-E does not read who publishes the journal', () => {
  const r = rateJournal({ journal: journal('2025-01-01'), journalEvidence, worksEvidence, ratingDate })
  assert.equal(r.rating_status, 'official')
  assert.ok(r.total > 0)
})

test('AJR-M does not read who publishes the journal', () => {
  const ranking = Array.from({ length: 30 }, (_, i) => ({ journal_id: `POSI-J-${String(i + 1).padStart(6, '0')}`, pnci: i, ranking_category_id: 'P1.01', citation_ranking_status: 'official' }))
  const peerSets = buildCitationPeerSets(ranking, ranking.map((r, i) => ({ journal_id: r.journal_id, pci: i, pci_5yr: i })))
  const { rating } = rateMatureJournal({ journal: journal('1990-01-01'), journalEvidence, worksEvidence, peerSets, countsByYear: { 2021: 50, 2022: 50, 2023: 50, 2024: 50, 2025: 50 }, ratingDate })
  assert.ok(rating.total_score > 0)
})

test('AJR 2.0 (shadow) does not read who publishes the journal', () => {
  const j = blind({ statuses: {}, category: null, frequency: null, schedule: null, year_only: false, inventory_confirmed: true, continuity: { windows: 1, active: 1 }, yearly: [1, 1, 1, 1, 1], items: 5, months: 70, months_since_last: 1, active_years: 5, window_items: 4, citation_measured: false, citation: null })
  assert.equal(rateEarly(j).total, null)
  assert.equal(rateMature(j).total, null)
  assert.equal(classifyStage(j).stage, 'transition')
})

test('PQF does not read who publishes the journal', () => {
  const site = Object.fromEntries(['aimScope', 'peerReview', 'editorialBoard', 'ethics'].map(k => [k, true]))
  const s = computeAutoPqf({ site, journal: blind({ article_count: 10, issn_print: null, issn_online: '1234-5678' }), crSample: null, sitemapOk: true, robotsOk: true, doiResolves: true, openAlexStats: null, openCitationsCount: null })
  assert.ok(s.total > 0)
})

test('PNCI and the Citation Ranking do not read who publishes the journal', () => {
  const cells = i => [{ y: 2024, t: 'research-article', h: [[i, 60]] }, { y: 2025, t: 'research-article', h: [[i, 60]] }]
  const baselines = buildBaselines(Array.from({ length: 60 }, (_, i) => ({ field: 'P1.01', cells: cells(i + 1) })))
  const entries = Array.from({ length: 60 }, (_, i) => {
    const p = calculatePNCI(blind({ field: 'P1.01', cells: cells(i + 1) }), baselines)
    return blind({ journal_id: `J${i}`, ...p, coverage: 1, psc_category: 'P1.01', psc_confidence: 'high' })
  })
  const ranked = rankCitationEdition(entries, { metric_year: 2026, snapshot_date: '2026-12-01' })
  assert.equal(ranked.find(r => r.journal_id === 'J59').citation_rank, 1)
  assert.equal(ranked.filter(r => r.citation_ranking_status === 'official').length, 60)
})

test('Citation Ranking 2.0 (shadow) does not read who publishes the journal', () => {
  const js = Array.from({ length: 60 }, (_, i) => blind({ id: `J${i}`, value: i, benchmark: 'standard', category: 'P1.01', left_at: null }))
  const guest = blind({ id: 'G', value: 99, benchmark: null, category: null, left_at: 'subject_uncertain', subjects: [{ category: 'P1.01', share: 1 }] })
  assert.deepEqual(rankEdition([...js, guest]).slice(-2).map(r => r.quartile), ['Q1', 'Q1'])
})

test('citation anomaly signals do not read who publishes the journal', () => {
  const row = blind({ j: 1, category: 'P1.01', items: 50, citations: 100, self: 60, one_source: 0, bulk: 0, top_item: 5, squares: 400, works: 20, works_with_references: 20, sources: [], prior: null })
  assert.equal(assess(row, usualByCategory([row])).status, 'RISK_FLAG')
})

test('no engine source names a related party or its journals\' sites', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const named = /panorama scholarly|asia technology research|atripress|journals\.panorama-sg|source_group\s*===?\s*['"]psg/i
  const hits = ['src', 'scripts'].flatMap(d => readdirSync(join(root, d), { recursive: true }).filter(f => /\.(mjs|sh|json)$/.test(f)).map(f => join(d, f)))
    .filter(f => named.test(readFileSync(join(root, f), 'utf-8')))
  assert.deepEqual(hits, [])
})
