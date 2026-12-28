// Loaded with `node --import` before a script: a journal with two articles at
// Crossref and, under the same ISSNs at DataCite, one further article and
// four records that are not further articles. No real request is made.
const json = body => new Response(JSON.stringify(body), { status: 200 })
const date = y => ({ 'date-parts': [[y, 6, 1]] })
const crossref = [
  { DOI: '10.63802/a.1', type: 'journal-article', title: ['Reading Confucius in the digital classroom'], 'is-referenced-by-count': 4, published: date(2024), author: [{ given: 'Yan', family: 'Li' }], 'container-title': ['Journal of Tests'] },
  { DOI: '10.63802/a.2', type: 'journal-article', title: ['Measuring public trust in local government'], 'is-referenced-by-count': 2, published: date(2025), author: [{ given: 'Min', family: 'Kim' }], 'container-title': ['Journal of Tests'] },
]
const record = (id, title, general, extra = {}) => ({ attributes: {
  doi: `10.5281/zenodo.${id}`, titles: [{ title }], creators: [{ name: 'Wu, Hao', givenName: 'Hao', familyName: 'Wu', nameType: 'Personal' }],
  types: { resourceTypeGeneral: general }, dates: [{ date: '2025-03-01', dateType: 'Issued' }], publicationYear: 2025, registered: '2025-03-01T00:00:00Z',
  citationCount: 3, referenceCount: 5, container: {}, relatedIdentifiers: [{ relationType: 'IsPartOf', relatedIdentifierType: 'ISSN', relatedIdentifier: '1234-5678' }], ...extra,
} })
const datacite = [
  record(5, 'A free section article registered at Zenodo', 'JournalArticle', { relatedIdentifiers: [{ relationType: 'IsVersionOf', relatedIdentifierType: 'DOI', relatedIdentifier: '10.5281/zenodo.4' }] }),
  record(3, 'A free section article registered at Zenodo', 'JournalArticle'),
  record(7, 'Reading Confucius in the Digital Classroom', 'JournalArticle'),
  record(9, 'Survey answers on public trust', 'Dataset'),
  record(11, 'Another form of an article', 'JournalArticle', { relatedIdentifiers: [{ relationType: 'IsIdenticalTo', relatedIdentifierType: 'DOI', relatedIdentifier: 'https://doi.org/10.63802/a.2' }] }),
]
globalThis.fetch = async url => {
  const u = new URL(url)
  if (u.host === 'api.crossref.org') {
    const isFirst = (u.searchParams.get('cursor') ?? '*') === '*' && !Number(u.searchParams.get('offset'))
    return json({ message: { 'total-results': crossref.length, items: isFirst ? crossref : [], 'next-cursor': isFirst ? 'next' : null } })
  }
  if (u.host === 'api.datacite.org') {
    if (process.env.DATACITE_STATUS) return new Response('{}', { status: Number(process.env.DATACITE_STATUS) })
    if (!u.searchParams.get('query').includes('1234-5678') || !u.searchParams.get('query').includes('8765-4321')) throw new Error('Both ISSNs belong in the query')
    return process.env.DATACITE_EMPTY ? json({ meta: { total: 0 }, data: [] }) : json({ meta: { total: datacite.length }, data: datacite })
  }
  if (u.host === 'doi.org') return new Response(null, { status: 302, headers: { location: 'https://example.org/' } })
  throw new Error(`Unexpected request: ${url}`)
}
