/**
 * SQL that reads one batch of the OpenAlex works snapshot (Parquet edition) into compact tables. Only the columns
 * named here are fetched, about a tenth of the snapshot. Pure functions, no I/O.
 *
 * works   one row per OpenAlex work of any kind, because a work outside journals can still cite
 * topics  OpenAlex topics of the works in journals, up to three each, with their scores in hundredths
 * edges   one row per pair (citing, cited) for citing works published in the years asked for
 */

/** Bit per registry in OpenAlex `indexed_in`. */
export const REGISTRY_BITS = Object.freeze({ crossref: 1, datacite: 2, pubmed: 4, doaj: 8, arxiv: 16 })

const num = (col, letter) => `try_cast(regexp_extract(${col}, '/${letter}(\\d+)$', 1) AS BIGINT)`
export const doiSql = col => `nullif(lower(regexp_replace(trim(${col}), '^https?://(dx\\.)?doi\\.org/', '', 'i')), '')`
/** Same letters and digits, whatever the case, spacing and punctuation. Null when nothing is left. */
export const titleHashSql = col => `CASE WHEN regexp_matches(${col}, '[\\p{L}\\p{N}]') THEN hash(regexp_replace(lower(nfc_normalize(${col})), '[^\\p{L}\\p{N}]+', '', 'g')) END`

const quote = s => `'${String(s).replace(/'/g, "''")}'`
export const fileList = files => `[${files.map(quote).join(', ')}]`

/** Deals files into batches of at most `bytes`, in manifest order, so a batch number always means the same files. */
export function batchFiles(files, bytes) {
  const out = []
  let size = Infinity
  for (const f of files) {
    const n = f.meta?.content_length ?? 0
    if (size + n > bytes) { out.push([]); size = 0 }
    out.at(-1).push(f)
    size += n
  }
  return out
}

/**
 * `listed`: numbers of sources that are journals of the corpus although OpenAlex types them otherwise (proceedings,
 * book series, a preprint server with an ISSN). They get the works whose primary location they are, unless a location
 * in a journal-typed source exists.
 */
export function readBatchSql(urls, fromYear, untilYear, listed = []) {
  const inListed = listed.length ? `coalesce(${num('ps.id', 'S')} IN (${listed.map(Number).join(', ')}), false)` : 'false'
  const bits = Object.entries(REGISTRY_BITS).map(([name, bit]) => `CASE WHEN list_contains(indexed_in, '${name}') THEN ${bit} ELSE 0 END`).join(' + ')
  return `
CREATE OR REPLACE TEMP TABLE batch AS
WITH raw AS (
  SELECT *, primary_location.source AS ps,
    CASE WHEN primary_location.source.type IS DISTINCT FROM 'journal' THEN list_filter(locations, lambda l: l.source.type = 'journal')[1].source.id END AS other_journal
  FROM read_parquet(${fileList(urls)}, hive_partitioning = false)
)
SELECT ${num('id', 'W')} AS w, publication_year::SMALLINT AS y, publication_date AS d, type AS ty,
  CASE WHEN ps.type = 'journal' THEN ${num('ps.id', 'S')} WHEN other_journal IS NOT NULL THEN ${num('other_journal', 'S')} WHEN ${inListed} THEN ${num('ps.id', 'S')} END AS s,
  coalesce(ps.type = 'journal', false) OR (other_journal IS NULL AND ${inListed}) AS s_primary, ps.type AS st,
  ${doiSql('doi')} AS doi, (${bits})::UTINYINT AS reg,
  coalesce(is_retracted, false) AS retracted, coalesce(is_paratext, false) AS paratext, coalesce(is_xpac, false) AS xpac,
  ${titleHashSql('title')} AS title_h, ${num('authorships[1].author.id', 'A')} AS a1, len(authorships) > 0 AS has_author,
  nullif(biblio.volume, '') AS vol, nullif(biblio.issue, '') AS iss, nullif(biblio.first_page, '') AS fp, language AS lang,
  try_cast(regexp_extract(primary_topic.subfield.id, '(\\d+)$', 1) AS SMALLINT) AS subfield,
  coalesce(referenced_works_count, 0) AS refs,
  list_filter(list_transform(topics, lambda t: {'t': try_cast(regexp_extract(t.id, '/T(\\d+)$', 1) AS INTEGER), 'p': round(t.score * 100)::UTINYINT}), lambda t: t.t IS NOT NULL) AS tp,
  CASE WHEN publication_year BETWEEN ${fromYear} AND ${untilYear} THEN referenced_works END AS cited
FROM raw`
}

export const worksOfBatchSql = 'SELECT * EXCLUDE (cited, tp) FROM batch ORDER BY w'
export const topicsOfBatchSql = 'SELECT w, list_transform(tp, lambda t: t.t) AS topic, list_transform(tp, lambda t: t.p) AS score FROM batch WHERE s IS NOT NULL AND len(tp) > 0 ORDER BY w'
/** A work that lists another twice cites it once; a work never cites itself. */
export const edgesOfBatchSql = `
SELECT w AS citing, c AS cited, y FROM (
  SELECT w, y, unnest(list_distinct(list_transform(cited, lambda r: ${num('r', 'W')}))) AS c FROM batch WHERE len(cited) > 0
) WHERE c IS NOT NULL AND c <> w ORDER BY citing, cited`
