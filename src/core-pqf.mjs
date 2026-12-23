/**
 * core-pqf.mjs — PQF v1.0 for one Core Collection journal.
 *
 * Same criteria, points and evidence sources as the script that produced the
 * Core Collection's published PQF scores (website scripts/rate-core-pqf.mjs):
 * home page, /about and /about/submissions, one Crossref work, sitemap,
 * robots.txt, DOI resolution, OpenAlex and OpenCitations.
 *
 * One difference: that script read a failed request (rate limit, timeout,
 * server error) as "criterion not met", so one failed Crossref call cost up to
 * 19 points (POSI-J-028380 scored 87, then 68 two minutes later, 2026-12-23).
 * Here a failed request is retried and then reported in `missing`; a score
 * exists only when every source answered. "Not found" is an answer (not met); a
 * refusal such as 403 is not.
 */
import { computeAutoPqf } from '../scripts/directory/auto-pqf.mjs'

const UA = 'POSI/0.1 (mailto:posi@panoramagroup.org)'
const MAILTO = 'mailto=posi@panoramagroup.org'

const TERMS = {
  aimScope: ['aim and scope', 'aims and scope', 'about the journal', 'journal focus', 'focus and scope', '本刊简介', '关于本刊', '期刊简介', '办刊宗旨', '征稿范围', '投稿范围'],
  peerReview: ['peer review', 'peer-review', 'peer reviewed', 'double-blind', 'single-blind', 'double blind review', '同行评审', '同行评议', '同行审阅', '双盲评审', '双盲评议', '匿名评审', '专家评审'],
  editorialBoard: ['editorial board', 'editorial team', 'board of editors', '编委会', '编委成员', '编辑委员会', '编辑部'],
  apc: ['article processing charge', 'apc', 'publication fee', 'processing fee', '版面费', '审稿费', '发表费', '稿件处理费', '超页费'],
  waiver: ['waiver', 'fee waiver', 'fee discount', 'no charge', '减免', '费用减免', '免收费用', '全部免费'],
  openAccess: ['open access', '开放获取', '开放存取'],
  license: ['creative commons', 'cc by', 'copyright notice', '知识共享', '署名', '版权声明', '著作权声明'],
  ethics: ['publication ethics', 'committee on publication ethics', 'cope guidelines', '出版伦理', '学术道德', '科研诚信', '学术不端', '伦理委员会'],
  corrections: ['retraction', 'correction policy', 'errata', '撤稿', '勘误', '更正声明'],
  plagiarism: ['plagiarism', 'similarity check', 'turnitin', 'ithenticate', 'similarity index', '查重', '抄袭', '剽窃', '相似度检测'],
  dataAvailability: ['data availability', 'data sharing', 'data accessibility', '数据可用性', '数据共享', '数据获取声明'],
  authorshipCriteria: ['authorship criteria', 'icmje', 'author contribution', '作者贡献', '署名规范', '作者资格', '同意署名'],
}

export function siteCriteria(text) {
  const lower = text.toLowerCase()
  return Object.fromEntries(Object.entries(TERMS).map(([k, terms]) => [k, terms.some(t => lower.includes(t))]))
}

/** { ok, status, body } once the server answers for itself; null when it never did. */
async function ask(url, { fetchImpl, wait, method = 'GET', json = false, attempts = 4 }) {
  for (let i = 0; i < attempts; i++) {
    if (i) await wait(1500 * 2 ** (i - 1))
    try {
      const res = await fetchImpl(url, { method, headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(20000) })
      if (res.status === 429 || res.status >= 500) continue
      return { ok: res.ok, status: res.status, body: method === 'HEAD' || !res.ok ? null : json ? await res.json() : await res.text() }
    } catch { /* timeout or network error: try again */ }
  }
  return null
}

/**
 * @param {object} journal - a corpus/core-collection.json record
 * @returns {Promise<{ scores: object|null, missing: string[] }>} scores is null when any source did not answer
 */
export async function scoreCoreJournal(journal, { fetchImpl = fetch, wait = ms => new Promise(r => setTimeout(r, ms)), openAlexKey } = {}) {
  const missing = []
  const opts = { fetchImpl, wait }
  const get = async (name, url, extra = {}) => {
    const r = await ask(url, { ...opts, ...extra })
    if (!r) missing.push(name)
    // Only "not found" is evidence of absence; a refusal (403 …) says nothing.
    else if (!r.ok && r.status !== 404 && r.status !== 410) missing.push(`${name} (HTTP ${r.status})`)
    return r
  }
  const issn = journal.issn_online ?? journal.issn_print
  const base = (journal.website_url ?? '').replace(/\/+$/, '')
  if (!issn || !base) return { scores: null, missing: [!issn ? 'ISSN' : 'website address'] }

  const [home, about, submissions, sitemap, robots, openAlex, works] = await Promise.all([
    get('home page', base),
    get('about page', `${base}/about`),
    get('submissions page', `${base}/about/submissions`),
    get('sitemap', `${base}/sitemap.xml`),
    get('robots.txt', `${base}/robots.txt`),
    get('OpenAlex', `https://api.openalex.org/sources?filter=issn:${issn}&select=id&${MAILTO}${openAlexKey ? `&api_key=${openAlexKey}` : ''}`, { json: true }),
    get('Crossref works', `https://api.crossref.org/journals/${issn}/works?rows=1&select=DOI&${MAILTO}`, { json: true }),
  ])
  // These two always exist, so for them "not found" is a failure as well.
  for (const [name, r] of [['home page', home], ['OpenAlex', openAlex]]) {
    if (r?.status === 404 || r?.status === 410) missing.push(`${name} (HTTP ${r.status})`)
  }

  const doi = works?.body?.message?.items?.[0]?.DOI ?? null
  let work = null, resolves = null, citations = null
  if (doi) {
    [work, resolves, citations] = await Promise.all([
      get('Crossref work', `https://api.crossref.org/works/${encodeURIComponent(doi)}`, { json: true }),
      get('DOI resolution', `https://doi.org/${encodeURIComponent(doi)}`, { method: 'HEAD' }),
      get('OpenCitations', `https://api.opencitations.net/index/v1/citation-count/${encodeURIComponent(doi)}`, { json: true }),
    ])
  }
  if (missing.length) return { scores: null, missing }

  const w = work?.body?.message
  const count = citations?.body?.[0]?.count
  const scores = computeAutoPqf({
    site: siteCriteria([home, about, submissions].map(p => p.body ?? '').join(' ')),
    journal,
    crSample: w ? {
      hasAbstract: !!w.abstract,
      hasLicense: (w.license ?? []).length > 0,
      hasReferences: (w['reference-count'] ?? 0) > 0,
      hasOrcid: (w.author ?? []).some(a => !!a.ORCID),
    } : null,
    sitemapOk: /<urlset|<sitemapindex/.test(sitemap.body ?? ''),
    robotsOk: robots.ok && !/^\s*disallow:\s*\/\s*$/im.test(robots.body),
    doiResolves: !!resolves?.ok,
    openAlexStats: openAlex.body.results?.[0] ?? null,
    openCitationsCount: count != null ? Number(count) : null,
  })
  return { scores, missing }
}

/** The record with a new PQF, and the three figures published from it. */
export function withPqf(journal, { total, grade, ...rest }, date) {
  const { jtf, mqf, egf, tdf, cvf, rif } = rest
  const letter = grade.replace('+', '')
  return {
    ...journal,
    pqf: { total, grade, subfactors: { jtf, mqf, egf, tdf, cvf, rif }, evaluated_at: date, version: 'PQF v1.0' },
    metadata_quality_score: mqf * 4,
    transparency_score: jtf * 4,
    indexing_readiness: 'ABC'.includes(letter) ? letter : 'D',
    updated_at: `${date}T00:00:00Z`,
  }
}
