import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canonicalCountryName } from '../scripts/directory/lib/country-codes.mjs'
import { nameToIso } from '../scripts/directory/apply-site-records.mjs'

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

test('a country name is written as its current ISO code, never a retired one', () => {
  for (const [name, code] of [['Russia', 'RU'], ['France', 'FR'], ['United Kingdom', 'GB'], ['Serbia', 'RS'], ['Burkina Faso', 'BF'], ['Congo - Kinshasa', 'CD'], ['Timor-Leste', 'TL']]) {
    assert.equal(nameToIso.get(name), code, name)
  }
})
