#!/usr/bin/env node
/**
 * review-status.mjs — writes governance/review-status.json in a posi-data checkout from its methodologies.json and
 * reviews.jsonl. Run it after adding a review or changing a method version; the validator refuses a stale file.
 *
 * Usage: node scripts/governance/review-status.mjs <posi-data>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { reviewStatus } from '../../src/governance.mjs'

const dir = process.argv[2]
if (!dir) { console.error('Usage: node scripts/governance/review-status.mjs <posi-data>'); process.exit(1) }
const read = f => readFileSync(join(dir, 'governance', f), 'utf-8')
const status = reviewStatus({
  methods: JSON.parse(read('methodologies.json')).methods,
  reviews: read('reviews.jsonl').split('\n').filter(l => l.trim()).map(l => JSON.parse(l)),
})
writeFileSync(join(dir, 'governance/review-status.json'), JSON.stringify(status, null, 2) + '\n')
for (const r of [...status.methods, ...status.related_party_results]) console.log(`${r.id} ${r.versions.join(', ')}: ${r.status}${r.review_id ? ` (${r.review_id}, until ${r.valid_until})` : ''}`)
