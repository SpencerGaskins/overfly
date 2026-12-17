import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toBundleWikiPOI } from '../../lambda/route-bundler/bundleShape.mjs'

test('toBundleWikiPOI drops extract and keeps every other field', () => {
  const poi = { pageid: 1, title: 'T', lat: 1, lon: 2, thumbnail_url: 'u', source: 'wikipedia', corridors: ['SEA-DEN'], extract: 'long text' }
  const out = toBundleWikiPOI(poi)
  assert.equal('extract' in out, false)
  const { extract: _e, ...rest } = poi
  assert.deepEqual(out, rest)
  assert.equal(poi.extract, 'long text')
})

test('mapping keeps the count (meta.wiki_count is unchanged)', () => {
  const list = [{ pageid: 1, extract: 'a' }, { pageid: 2, extract: null }, { pageid: 3 }]
  assert.equal(list.map(toBundleWikiPOI).length, list.length)
})
