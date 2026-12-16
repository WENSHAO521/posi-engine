import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canonicalCountryName } from '../scripts/directory/lib/country-codes.mjs'

test('canonicalCountryName recognises & and punctuation variants', () => {
  assert.equal(canonicalCountryName('Bosnia & Herzegovina'), 'Bosnia and Herzegovina')
  assert.equal(canonicalCountryName('bosnia and herzegovina'), 'Bosnia and Herzegovina')
  assert.equal(canonicalCountryName('Trinidad and Tobago'), canonicalCountryName('Trinidad & Tobago'))
  assert.equal(canonicalCountryName('Korea, Republic of'), 'South Korea')
  assert.equal(canonicalCountryName("Côte d’Ivoire"), canonicalCountryName("Côte d'Ivoire"))
  assert.equal(canonicalCountryName('Iran, Islamic Republic of'), 'Iran')
  assert.equal(canonicalCountryName('Türkiye'), 'Turkey')
  assert.equal(canonicalCountryName('Not A Country'), 'Not A Country')
})
