# posi-engine

The calculation engine of **POSI (Panorama Open Scholarly Index)**. It
harvests the global journal index, computes every POSI indicator, rating and
ranking, and publishes the results as GitHub releases that
[posi-data](https://github.com/WENSHAO521/posi-data) imports. It has no
database of its own; posi-data is the canonical store.

Every formula is a pure function of documented inputs, so a published number
can be reproduced from the posi-data commit and engine commit recorded with it.

## POSI Journal Evaluation Architecture 1.0

The engine implements five separate evaluation layers
([POSI-EVAL-1.0-SPEC.md](https://github.com/WENSHAO521/posi-data/blob/master/POSI-EVAL-1.0-SPEC.md)).
All of their rules live in one module, `src/evaluation.mjs`:

| Layer | Output | Rule |
|---|---|---|
| PQF | score 0–100 + status | `getPQFStatus`: ≥ 70 Eligible, 50–69.99 Review Required, 40–49.99 Insufficient Evidence, < 40 Not Eligible |
| AJR | AJR Score + AJR Rating | `getAJRRating`: A+ ≥ 90, A ≥ 85, A− ≥ 80, B+ ≥ 75, B ≥ 70, B− ≥ 65, C+ ≥ 60, C ≥ 50, D |
| Citation indicators | PCI, PNCI, PCS | `pci.mjs`, `pnci.mjs`, `pcs.mjs` |
| Citation Ranking | rank, percentile, Citation Quartile | PNCI within the PSC category; `calculateMidRank`, `calculatePercentile`, `calculateCitationQuartile` (≥ 75 / 50 / 25) |
| POSI Zones | Zone 1–4 | `calculatePOSIZone` (≥ 95 / 80 / 50) on the same percentile |

Ranking status (`getCitationRankingStatus`, `getRankingOutputs`): an official
ranking needs ≥ 20 eligible items over ≥ 2 publication years and ≥ 90%
citation coverage; 10–19 items is provisional. A category needs ≥ 20 ranked
journals for quartiles; 30–49 gives provisional zones, ≥ 50 official zones.
Tied PNCI values share rank, percentile, quartile and zone.

## PNCI-1.0

```
PNCI_j = (1 / n_j) × Σ C_i / E(field_i, year_i, type_i)
```

Item-level: each eligible item's Crossref citation count divided by the mean
of all items of the same PSC field, publication year and document type,
falling back to field × year when that group has fewer than 50 items
(`src/pnci.mjs`; [PNCI-1.0-SPEC.md](https://github.com/WENSHAO521/posi-data/blob/master/PNCI-1.0-SPEC.md)).

## The yearly global cycle

`.github/workflows/global-index.yml` builds the ranking once a year: it runs
on the 1st–3rd of December, so the edition is published at the start of
December, and resumes where it stopped (state in the actions cache):

| Stage | What | Script |
|---|---|---|
| harvest | OpenAlex snapshot + Crossref journal list | `scripts/global/harvest-*.mjs` |
| corpus | merged global corpus (~158,000 journals) | `scripts/global/build-global-corpus.mjs` |
| pcs | every eligible work of every journal, 16 shards: PCS values + per-item citation cells | `scripts/run-pcs-etl.mjs` |
| rank | Citation Ranking edition (PNCI-1.0) and PCS edition | `scripts/run-citation-ranking.mjs`, `scripts/run-pcs-q.mjs` |
| release | quality gate, then a GitHub release | `scripts/global/check-edition.mjs`, `release-edition.sh` |

The release `global-index-<cycle>` carries `global-corpus.json.gz`,
`openalex-profiles.jsonl.gz`, `citation-ranking-<Y>.json/.csv`, the PCS
edition and summaries; posi-data's `import-global-index` workflow imports it.

`check-edition.mjs` refuses a release that breaks an evaluation invariant
(`src/citation-ranking-check.mjs`): an official ranking without PNCI,
category, rank, percentile or quartile; a 50+ category without official
zones; a quartile or zone that disagrees with its percentile; tied PNCI values
with different ranks.

New journals do not wait for December: `.github/workflows/journal-directory.yml`
runs on the 4th–6th of every month (`scripts/global/refresh-directory.mjs`),
harvests the journal lists again and releases `journals-<YYYY-MM>` with the
corpus and OpenAlex profiles only. The site uses the newest `journals-*` or
`global-index-*` release; posi-data imports only `global-index-*` rankings.
A month whose corpus a `global-index-*` release already carries is skipped.

A run that stops at its time budget with work left starts the next run
itself (`scripts/global/continue-run.sh`), which resumes from the cached work
directory: for PCS only after a run that raised the number of journals done,
and at most 12 runs in a row (4 for a harvest); otherwise it opens an alert.

Workflow inputs: `pnci_backfill` reopens the current cycle, refetches the
journals whose results predate PNCI-1.0 and rebuilds the rankings;
`recheck_issns` rechecks multi-ISSN journals; `force_release` releases after a
failed check has been reviewed.

## The monthly AJR rerate

`.github/workflows/ajr-rerate.yml` re-rates the Core Collection on the 7th of
every month, after the journal directory, so lifecycle stages and AJR scores
follow the calendar:

| Step | What | Script |
|---|---|---|
| evidence | site crawl and article sample of every journal; yearly output of Mature journals (OpenAlex) | `run-evidence-etl.mjs`, `run-works-etl.mjs`, `run-output-history-etl.mjs` |
| apply | a fresh file replaces the stored one in posi-data `evidence/` only if its source was reached; a run that reached nothing fails | `apply-evidence-refresh.mjs` |
| AJR-E | `early_stage_rating` for Early-Stage journals, `not_applicable` with the current stage otherwise | `rerate-core-collection-ajr-e-1.1.mjs` |
| AJR-M | `mature_rating` (posi-data `schema/rating.schema.json`) for Mature journals | `rate-mature.mjs` |
| publish | a pull request on posi-data, branch `ajr-rerate/<YYYY-MM>`, merged once its checks pass; left open if they fail or the number of rated journals falls by over a quarter | |

Nothing reaches posi-data without that pull request being merged. The
workflow needs the `POSI_DATA_TOKEN` secret (push and pull requests on
posi-data); a failed run opens an issue here. `skip_crawl` re-rates from the
stored evidence.

AJR-M takes PNCI and the ranking category from the Citation Ranking edition,
PCI / PCI-5 from the PCI audit, yearly output from `evidence/output/`, and
everything else from the same evidence as AJR-E; how AJR-E's evidence items
map onto AJR-M's is in posi-data
[AJR-M-1.0-SPEC.md](https://github.com/WENSHAO521/posi-data/blob/master/AJR-M-1.0-SPEC.md)
§ 11. The Core Collection has no Mature journal before December 2029.

## The yearly PQF review

`.github/workflows/pqf-review.yml` runs on the 1st of each month. It scores
again (`src/core-pqf.mjs`, PQF v1.0) the Core Collection journals whose PQF is a
year old, or will be within 45 days, and any with none yet. A complete score of
70 or more that has not fallen by over 10 points is published through a
posi-data pull request that merges itself; the others keep their published
score and are listed in an issue here for an editorial decision. A source that
does not answer never counts against a journal: it gets no score that month.

## Governance checks

posi-data's [GOVERNANCE-1.0.md](https://github.com/WENSHAO521/posi-data/blob/master/GOVERNANCE-1.0.md)
sets the rules; `src/governance.mjs` holds the ones a program can check.

- `scripts/validate-against-schema.mjs` checks the registers in posi-data's
  `governance/`. A version constant here must be registered there first, or
  every posi-data pull request fails, the automated ones included.
- `scripts/governance/check-evaluation-changes.mjs` refuses a posi-data pull
  request that changes a published evaluation without a routine run or a
  recorded decision.
- `scripts/governance/review-status.mjs` writes the independent-review status;
  `build-review-package.mjs` prepares the materials for a reviewer.
- `test/equal-treatment.test.mjs` fails if a scoring function reads who
  publishes a journal.

## Release candidates and the restore drill

Procedure: posi-data
[RELEASE-RUNBOOK.md](https://github.com/WENSHAO521/posi-data/blob/master/RELEASE-RUNBOOK.md).

- `scripts/release/candidate.mjs build|check <posi-data> <name>` makes or checks a
  candidate: versions and checksums in force, and the conditions each proposed version
  meets. It publishes nothing.
- `scripts/release/restore-drill.mjs --posi-data <clone> --delivery <clone>` tests that
  published snapshots can be made again and that a faulty one can be taken back. It works
  on temporary copies. `restore-drill.yml` runs it every quarter.

## PQF 2.0 (shadow)

Specification: posi-data `PQF-2.0-SPEC.md`. PQF 1.0 stays in force and its
monthly review is unchanged. `.github/workflows/pqf2-shadow.yml` runs PQF 2.0 on
the Core Collection on the 3rd of each month and keeps the totals only; results
that name journals are not published while the method is experimental.

```bash
# A reproducible sample, the shadow run (about 4 minutes for 280 journals), and PQF 1.0 beside it
node scripts/pqf2-sample.mjs --posi-data ../posi-data --addresses out/addresses.jsonl
node scripts/pqf2-sample.mjs --posi-data ../posi-data --out out/sample.jsonl --seed 2
node scripts/pqf2-shadow.mjs --journals out/sample.jsonl --directory out/addresses.jsonl --out out/results.jsonl
node scripts/pqf2-compare.mjs --journals out/sample.jsonl --results out/results.jsonl
```

`scripts/pqf2-ojs-defaults.mjs` rebuilds the fingerprints of Open Journal
Systems' stock text, which is not a journal's own statement.

## Modules

| Area | Modules |
|---|---|
| Evaluation rules | `evaluation.mjs`, `citation-ranking.mjs`, `citation-ranking-check.mjs` |
| Citation indicators | `pnci.mjs` (PNCI-1.0), `pci.mjs` (PCI / PCI-5), `pcs.mjs` + `pcs-resolver.mjs` (PCS-1.0) |
| Lifecycle ratings | `lifecycle.mjs`, `first-publication-date.mjs`, `ajr-early-stage.mjs` (AJR-E-1.2), `ajr-mature.mjs` (AJR-M-1.2), `ajr-e-rerate.mjs`, `ajr-m-rerate.mjs`, `shared-dimensions.mjs`, `evidence-coverage.mjs` |
| Admission | `pqf.mjs` (evidence pre-screen; the public status is `getPQFStatus`) |
| Admission (shadow) | `pqf2/`: PQF 2.0, one evidence record per criterion and no score. `criteria.mjs` (31 criteria), `terms.mjs` (wording in 18 languages), `crawl.mjs`, `page-text.mjs`, `assess.mjs`, `status.mjs` (reviews, appeals, expiry, outcome), `compare.mjs`. Not in force; writes nothing to posi-data |
| Subjects | `psc-classify.mjs` (PSC-CROSSWALK), `cohort.mjs` |
| Integrity and diagnostics | `citation-integrity.mjs`, `diagnostics.mjs` (MQS / IRS / CVI), `international-reach.mjs`: descriptive, never blended into a score |
| Citation anomaly signals (shadow) | `integrity/`, run by `scripts/integrity/`: self-citation, concentrated and reciprocal sources, sudden rises, from the citation graph. For review only, never read by a metric (posi-data `CITATION-INTEGRITY-1.0-SPEC.md`) |
| Data acquisition | `works-fetch.mjs`, `works-resolver.mjs`, `evidence-*.mjs`, `output-history.mjs`, `crossref-document-type.mjs`, `openalex-document-type.mjs` |
| Global index | `global-index.mjs`, `sharding.mjs`, `scripts/global/` |
| Data sources | `sources/capabilities.json` (what each source offers and what its terms allow), `sources/registry.mjs` (refuses a use the terms do not allow), `sources/client.mjs` (pacing, retries, circuit breaker, cache, provenance), `sources/adapters.mjs`, `observation.mjs` (why a value is missing; a failed request is never a zero) |
| Work identity | `identity/work-identifiers.mjs` (POSI work ids; a DOI is one identifier among several), `identity/work-match.mjs` (matching without a DOI; the title alone never merges) |
| Journal identity | `identity/journal-identity.mjs` (corpus entry to permanent id, successors of vanished keys, lineage) |
| Subjects (shadow) | `subjects/classify.mjs` (journal and publication subjects from OpenAlex topic ids, level 3, weights, reviews, settling between editions), `subjects/openalex-topics.csv` (topic to PSC), `subjects/works-sql.mjs` (the publication rules as SQL, for whole snapshots), `subjects/lcc.mjs` (DOAJ labels, for checking only). The published categories still come from `psc-classify.mjs` |
| Citation relations | `citations/edges.mjs` (one relation per pair of works, every source kept as evidence) |
| Citation graph (experimental) | `graph/openalex-sql.mjs`, `graph/opencitations-sql.mjs` (reading the bulk data), `graph/union-sql.mjs` (GRAPH-0.1), `graph/inventory.mjs` (INVENTORY-0.1), `graph/quality.mjs` (QUALITY-0.1), `scripts/graph/`; run by `citation-graph.yml` |
| Citation indicators (shadow) | `indicators/definitions.mjs` (versions, windows, limits, reliability), `indicators/indicators-sql.mjs` (PCI, PCS and PNCI over the citation graph), `indicators/observability.mjs` (for which kinds of DOI no citation means zero), `indicators/reference.mjs` (the same rules in plain code, for the tests), `scripts/indicators/`. The published values still come from `pci.mjs`, `pcs.mjs` and `pnci.mjs` |
| Work updates (experimental) | `updates/kinds.mjs` (kinds, version), `updates/parse.mjs` (Crossref, Retraction Watch, PubMed), `updates/register.mjs` (one record per work, dates, status), `updates/policy.mjs` (PJR-SPEC § 7: which citations stop counting), `updates/notices.mjs` (which publications are only a notice), `updates/graph-sql.mjs` (both applied to the citation graph), `scripts/updates/`. Read by the shadow citation indicators, AJR 2.0 and the citation signals; by nothing published |
| Global benchmark (shadow) | `benchmark/eligibility.mjs` (who is in the comparison population and every reason for leaving it), `benchmark/describe.mjs` (descriptions used to look for bias, read by no rule), `benchmark/snapshot.mjs` (totals, checks and changes between snapshots), `scripts/benchmark/`. The published ranking keeps the cohort rule of `evaluation.mjs` |
| Citation Ranking 2.0 (shadow) | `ranking2/rank.mjs` (ranks over a benchmark snapshot, categories that cannot be ranked, positions of journals without a certain subject), `ranking2/resample.mjs` (how far a rank depends on which publications are in the window), `ranking2/compare.mjs` (movement between two rankings), `scripts/ranking2/`. The published ranking still comes from `citation-ranking.mjs` |
| AJR 2.0 (shadow) | `ajr2/definitions.mjs` (versions, items, points, limits), `ajr2/stage.mjs` (which model fits a journal), `ajr2/score.mjs` (AJR-E 2.0, AJR-M 2.0, range), `ajr2/journal-sql.mjs` (history from the publication inventory), `scripts/ajr2/`. The published ratings still come from `ajr-early-stage.mjs`, `ajr-mature.mjs` and `lifecycle.mjs` |
| Identity | `migration/` (normalize, dedupe, mint, supersession), `showjcr/` (bibliographic identity cross-check only) |
| Releases | `release.mjs` (PJR manifests) |

Deprecated, kept so archived editions stay reproducible: `ranking.mjs`,
`quartile-tracks.mjs` (`rankLifecycleTrack` for E-Q / M-Q,
`rankCitationTrack` for the PCI Citation Q) and `pcs-quartile.mjs` as a
ranking (PCS-Q). No pipeline publishes their quartiles.

## Running

```bash
npm install
npm test                                   # node --test, every module

# Citation Ranking edition from a PCS ETL output directory
node scripts/run-citation-ranking.mjs --pcs-dir work/pcs --corpus work/global-corpus.json \
  --taxonomy ../posi-data/taxonomy/psc/v1.0.json --out work/citation-ranking

# AJR-M for the Mature journals of a corpus (writes mature_rating)
node scripts/run-output-history-etl.mjs --mature-only \
  --corpus ../posi-data/corpus/global-benchmark.json --out work/output
node scripts/rate-mature.mjs --corpus ../posi-data/corpus/global-benchmark.json \
  --evidence-journals ../posi-data/evidence/journals --evidence-works ../posi-data/evidence/works \
  --evidence-output work/output/journals \
  --citation-ranking ../posi-data/rankings/citation/citation-ranking-2026.json.gz \
  --pci ../posi-data/audits/pjr-seed-corpus/pjr-seed-corpus-global993-2026/pci \
  --out-corpus work/global-benchmark.rated.json --out-report work/rate-mature-report

# Publication inventory, citation graph and data quality (order and options: .github/workflows/citation-graph.yml)
node scripts/graph/build-journal-sources.mjs --corpus global-corpus.json.gz --out g                     # first: which sources are journals
node scripts/graph/extract-openalex.mjs --out oa --sources g/journal-sources.parquet --from-year 2021 --until-year 2026 --max-batches 1   # a trial: about 3 GB of the snapshot
node scripts/graph/show-relations.mjs --graph g --doi 10.x/y                                          # who cites a work, with the evidence

# Permanent ids of a corpus, and successors of keys gone since an earlier one (a report; writes no id)
node scripts/identity/resolve-corpus-identities.mjs --corpus corpus.json.gz --previous earlier.json.gz --posi-data ../posi-data --out out/ids

# Accuracy of work matching on labelled pairs from live sources
node scripts/identity/evaluate-work-match.mjs --works openalex-works.jsonl --out out/match

# Shadow subject classification, then its agreement with DOAJ's editors (journal list from https://doaj.org/csv)
node scripts/subjects/classify-journals.mjs --corpus corpus.json.gz --sources raw/openalex-sources-raw.jsonl --out out/subjects
node scripts/subjects/check-against-doaj.mjs --subjects out/subjects/journal-subjects.jsonl --corpus corpus.json.gz --doaj doaj.csv

# Shadow PCI, PCS and PNCI from a citation graph run and the subjects of its publications; then the comparison with the published values
# First which DOIs exist (doi.org, about an hour) and how well citations of each kind of DOI are found (Semantic Scholar, about 40 minutes)
node scripts/graph/check-doi-registration.mjs --graph g --out doi-registration.jsonl
node scripts/indicators/measure-recall.mjs --graph g --registration doi-registration.jsonl --out recall --items 8000
# Then the register of retractions (below) in place of OpenAlex's flag; gr, not g, is what the indicators, AJR 2.0 and the citation signals read
node scripts/updates/harvest-notice-titles.mjs --graph g --register reg/register.jsonl.gz --out notice-titles.jsonl.gz
node scripts/updates/apply-to-graph.mjs --graph g --register reg/register.jsonl.gz --notice-titles notice-titles.jsonl.gz --out gr
node scripts/indicators/compute.mjs --graph gr --subjects out/subjects --registration doi-registration.jsonl --recall recall/recall.json --out ind --year 2025
node scripts/indicators/recount.mjs --run ind --graph gr
node scripts/indicators/validate.mjs --run ind --graph gr --subjects out/subjects --registration doi-registration.jsonl --data ../posi-data --out validation.json

# Global benchmark snapshot from an indicator run, its checks, and what other rules would do
node scripts/identity/resolve-corpus-identities.mjs --corpus global-corpus.json.gz --posi-data ../posi-data --out ids
node scripts/benchmark/build.mjs --corpus global-corpus.json.gz --identities ids/journal-identities.jsonl --run ind --graph gr --subjects journal-subjects.jsonl --data ../posi-data --out benchmarks
node scripts/benchmark/verify.mjs --snapshot benchmarks/GB-2025-shadow.1
node scripts/benchmark/validate.mjs --snapshot benchmarks/GB-2025-shadow.1 --run ind --graph gr --subjects journal-subjects.jsonl --corpus global-corpus.json.gz --data ../posi-data --out validation.json

# Shadow Citation Ranking 2.0 over a benchmark snapshot, then its stability and what separates it from the published edition
node scripts/ranking2/build.mjs --snapshot benchmarks/GB-2025-shadow.1 --run ind --graph gr --subjects out/subjects --out rank
node scripts/ranking2/validate.mjs --ranking rank --snapshot benchmarks/GB-2025-shadow.1 --run ind --graph gr --subjects out/subjects --data ../posi-data --out validation.json

# What a new indicator run changed in it, also by kind of DOI and by share of retracted items
node scripts/ranking2/compare-runs.mjs --before rank-old --before-snapshot benchmarks/GB-2025-shadow.1 --after rank --after-snapshot benchmarks/GB-2025-shadow.2 --run ind --graph gr --recall recall/recall.json --out comparison.json

# Shadow AJR 2.0: the stage of every corpus journal, and ratings of the journals with a PQF 2.0 record; then the checks
node scripts/ajr2/compute.mjs --posi-data ../posi-data --graph gr --indicators ind/indicators.jsonl.gz --subjects out/subjects-works/journal-subjects.jsonl.gz --pqf2 pqf2-results.jsonl --out ajr2
node scripts/ajr2/validate.mjs --run ajr2 --graph gr --indicators ind/indicators.jsonl.gz --normalized ind/normalized.parquet --posi-data ../posi-data --out validation.json

# Subjects of publications, and of journals by what they published since 2021, from a citation graph run
node scripts/subjects/classify-works.mjs --graph graph/ --topics oa/ --out out/subjects-works --subjects out/subjects/journal-subjects.jsonl

# Register of retractions, corrections and expressions of concern (posi-data WORK-UPDATES-1.0-SPEC.md). The Crossref part
# takes about 40 minutes: one request a second is allowed without an email address. Then what it would change in the shadow
curl -sSfL -o up/retraction_watch.csv https://gitlab.com/crossref/retraction-watch-data/-/raw/main/retraction_watch.csv
for t in status corrections; do node scripts/updates/harvest-crossref.mjs --types $t --out up/crossref-$t.jsonl.gz; node scripts/updates/harvest-pubmed.mjs --types $t --out up/pubmed-$t.jsonl.gz; done
node scripts/updates/check-flagged.mjs --graph g --in up
node scripts/updates/build-register.mjs --in up --out reg --previous earlier/register.jsonl.gz
node scripts/updates/measure-policy.mjs --graph g --register reg/register.jsonl.gz --out reg/measure --year 2025
node scripts/updates/validate.mjs --graph g --register reg/register.jsonl.gz --measure reg/measure --out reg/validation.json

# What a change of data did to the shadow indicators, AJR 2.0 and the citation signals, run by run
node scripts/updates/compare-runs.mjs --subjects out/subjects-works/journal-subjects.jsonl.gz --indicators before=ind-old --indicators after=ind --ajr before=ajr2-old --ajr after=ajr2 --signals before=sig-old --signals after=sig --out comparison.json

# Validate a posi-data checkout against its schemas
node scripts/validate-against-schema.mjs ../posi-data
```

## Principles

- Scores, ranks and quartiles are computed, never set by hand; only evidence
  can be corrected.
- A missing value narrows what is reported; it is never counted as zero.
- External sources are read by ETL steps before scoring; no score reads live
  state.
- JCR impact factors and CAS partitions are never imported; the ShowJCR
  cross-check uses titles and ISSNs only.

## Related repositories

- [posi-data](https://github.com/WENSHAO521/posi-data): canonical data and specifications
- [posi-data-delivery](https://github.com/WENSHAO521/posi-data-delivery): public data layer
- [Panorama-Open-Scholarly-Index](https://github.com/WENSHAO521/Panorama-Open-Scholarly-Index): the website

## License

[MIT](./LICENSE) for the code. Data is licensed separately; see posi-data's
LICENSE-DATA.
