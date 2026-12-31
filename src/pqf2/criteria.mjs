/**
 * criteria.mjs — the criterion registry of PQF 2.0 (shadow, not in force).
 *
 * PQF 2.0 asks what a journal states publicly about its governance, one
 * criterion at a time. It has no points and no weights: PQF 1.0's weights had
 * no documented basis, and one page mention could score in three factors.
 *
 * Classes
 *   mandatory      a "must" of the Principles of Transparency and Best Practice
 *                  in Scholarly Publishing (COPE, DOAJ, OASPA, WAME; version 5,
 *                  29 October 2026). Except for the ethics policy, the same item
 *                  is also basic information a journal website must give under
 *                  DOAJ's guide, read here for any access model.
 *   recommended    other items of the Principles. `principles` keeps their own
 *                  must / should, so a stricter mandatory set can be tested
 *                  (scripts/pqf2-compare.mjs).
 *   informational  technical observations. Never part of the outcome.
 *   critical       integrity concerns. Never raised by the automated check;
 *                  only a reviewer's record with evidence can confirm one.
 *
 * Neutrality: no criterion asks for a DOI, a registration agency, a database
 * listing, open access, a language or a publisher size. `persistent_identifier`
 * is informational and accepts any scheme.
 */

export const PQF2_VERSION = 'PQF-2.0-shadow.1'

export const PRINCIPLES_URL = 'https://doaj.org/bestpractice'
export const DOAJ_GUIDE_URL = 'https://doaj.org/apply/guide'

const c = (id, dimension, cls, principles, definition, evidence) =>
  Object.freeze({ id, dimension, class: cls, principles, definition, evidence })

export const CRITERIA = Object.freeze([
  c('PQF2-EG-1', 'editorial_governance', 'mandatory', 'must', 'The aims and scope of the journal are stated.', 'A public page of the journal that states its aims, scope or focus.'),
  c('PQF2-EG-2', 'editorial_governance', 'mandatory', 'must', 'The editors or the editorial board are listed.', 'A public page that lists the editors or the editorial or advisory board.'),
  c('PQF2-EI-1', 'editorial_independence', 'recommended', 'should', 'How editorial decisions are kept independent of the owner, of fees and of the editors’ own submissions is stated.', 'A public statement on editorial independence or on submissions by editors.'),
  c('PQF2-PR-1', 'peer_review_transparency', 'mandatory', 'must', 'The peer review or editorial review process is described.', 'A public description of how manuscripts are reviewed.'),
  c('PQF2-PR-2', 'peer_review_transparency', 'recommended', 'should', 'Instructions for reviewers are public.', 'A public page or section addressed to reviewers.'),
  c('PQF2-PE-1', 'publication_ethics', 'mandatory', 'must', 'A publication ethics or misconduct policy is stated.', 'A public policy on publication ethics or research misconduct.'),
  c('PQF2-RI-1', 'research_integrity', 'recommended', 'must', 'A plagiarism policy is stated.', 'A public policy on plagiarism or similarity checking.'),
  c('PQF2-RI-2', 'research_integrity', 'recommended', 'must, where relevant', 'Requirements for research on humans or animals are stated, where the field needs them.', 'A public statement on ethics approval or informed consent.'),
  c('PQF2-AT-1', 'author_transparency', 'recommended', 'must', 'Authorship requirements are stated.', 'A public statement on who qualifies as an author or on author contributions.'),
  c('PQF2-AT-2', 'author_transparency', 'recommended', 'not stated', 'Instructions for authors are public.', 'A public page of submission or author guidelines.'),
  c('PQF2-FT-1', 'financial_transparency', 'mandatory', 'must', 'Author fees are stated, or it is stated that there are none.', 'A public statement on author fees.'),
  c('PQF2-FT-2', 'financial_transparency', 'recommended', 'should', 'The conditions of fee waivers are stated, where fees are charged.', 'A public statement on waivers or discounts.'),
  c('PQF2-FT-3', 'financial_transparency', 'recommended', 'should', 'Advertising or other revenue is stated.', 'A public statement on advertising, sponsorship or funding of the journal.'),
  c('PQF2-CL-1', 'copyright_and_licensing', 'mandatory', 'must', 'The copyright or licence terms of articles are stated.', 'A public copyright or licence statement, under any licence.'),
  c('PQF2-CL-2', 'copyright_and_licensing', 'recommended', 'must, where access is restricted', 'How readers get access is stated.', 'A public statement on open access, subscription or another access model.'),
  c('PQF2-DP-1', 'digital_preservation', 'recommended', 'should', 'Long-term preservation of the content is stated.', 'A public statement naming an archive or a preservation arrangement.'),
  c('PQF2-RG-1', 'publication_regularity', 'recommended', 'should', 'The publication frequency is stated.', 'A public statement of the publishing schedule, including continuous publication.'),
  c('PQF2-CR-1', 'correction_and_retraction', 'recommended', 'should', 'A correction or retraction policy is stated.', 'A public policy on corrections, retractions or expressions of concern.'),
  c('PQF2-CA-1', 'complaints_and_appeals', 'recommended', 'must', 'A process for complaints or appeals is stated.', 'A public description of how complaints or appeals are handled.'),
  c('PQF2-CI-1', 'conflict_of_interest', 'recommended', 'must', 'A conflict of interest policy is stated.', 'A public policy on conflicts of interest or competing interests.'),
  c('PQF2-DM-1', 'data_and_materials', 'recommended', 'should', 'A data sharing or availability policy is stated.', 'A public policy on research data.'),
  c('PQF2-AI-1', 'ai_disclosure', 'recommended', 'must', 'A policy on the use of artificial intelligence is stated.', 'A public policy on AI tools in writing or review.'),
  c('PQF2-PA-1', 'publisher_accountability', 'mandatory', 'must', 'The owner or publisher is named.', 'The publisher or owning institution named on the journal’s site.'),
  c('PQF2-PA-2', 'publisher_accountability', 'mandatory', 'must', 'Contact details are given.', 'An e-mail address, telephone number or contact page on the journal’s site.'),

  c('PQF2-MD-1', 'metadata_quality', 'informational', 'not stated', 'Article pages carry machine-readable metadata.', 'Citation, Dublin Core or schema.org metadata in the source of one article page.'),
  c('PQF2-MD-2', 'metadata_quality', 'informational', 'not stated', 'A persistent identifier scheme is visible.', 'A DOI of any registration agency, Handle, ARK or URN on the pages read.'),
  c('PQF2-AC-1', 'accessibility', 'informational', 'should', 'The home page declares its language and adapts to small screens.', 'The lang attribute and viewport declaration of the home page. Not an accessibility audit.'),

  c('PQF2-X-1', 'critical_integrity', 'critical', 'must', 'The journal claims a database listing, metric or membership it does not hold.', 'The claim on the journal’s site and the record of the organisation named.'),
  c('PQF2-X-2', 'critical_integrity', 'critical', 'must', 'The journal imitates another journal’s identity.', 'Both sites and the ISSN record.'),
  c('PQF2-X-3', 'critical_integrity', 'critical', 'must', 'Editors are listed who did not agree to serve.', 'A statement from the person concerned.'),
  c('PQF2-X-4', 'critical_integrity', 'critical', 'must', 'The stated peer review was not carried out.', 'Documents that show publication without the stated review.'),
])

export const CRITERION_BY_ID = Object.freeze(Object.fromEntries(CRITERIA.map(x => [x.id, x])))

/**
 * verified                 public evidence found (source and excerpt recorded)
 * no_public_evidence       the site was read and nothing was found; not a finding of non-compliance
 * confirmed_noncompliant   a reviewer established it, with evidence
 * not_applicable           a reviewer established the criterion does not apply
 * pending_verification     could not be settled automatically; `reason` says why
 */
export const ASSESSMENT_STATUSES = Object.freeze(['verified', 'no_public_evidence', 'confirmed_noncompliant', 'not_applicable', 'pending_verification'])
