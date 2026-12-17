import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeTileRecord, projectPOI } from '../../src/shared/poiProjection.js'

const record = {
  id: 'fl_x', title: 'Dixie Airport', facts_hash: 'a4599cb03b43',
  facts: [{ id: 'f1', t: 'First fact.', s: 0 }, { id: 'f2', t: 'Second fact.', s: 0 }],
  openers: [{ slot: 'std', t: 'Stored opener.' }],
}

test('mergeTileRecord copies facts, hash and openers only', () => {
  const poi = { pageid: 7, title: 'Dixie', lat: 1, lon: 2, extract: 'Bert Pitts 1933' }
  const out = mergeTileRecord(poi, record)
  assert.deepEqual(out.facts, ['First fact.', 'Second fact.'])
  assert.equal(out.factsHash, 'a4599cb03b43')
  assert.deepEqual(out.openers, record.openers)
  assert.equal(out.title, 'Dixie')
  assert.equal(out.pageid, 7)
  assert.equal(out.id, undefined)
  assert.equal(poi.facts, undefined)
})

test('mergeTileRecord returns the original object for a null record or a record with no facts', () => {
  const poi = { title: 'X' }
  assert.equal(mergeTileRecord(poi, null), poi)
  assert.equal(mergeTileRecord(poi, { facts: [], openers: [{ slot: 'std', t: 'never' }] }), poi)
})

test('merged POI reaches the request as facts and factsHash only, never extract or openers', () => {
  const out = projectPOI(mergeTileRecord({ title: 'Dixie', lat: 1, lon: 2, extract: 'Bert Pitts 1933' }, record))
  assert.deepEqual(Object.keys(out).sort(), ['facts', 'factsHash', 'lat', 'lon', 'requiresVisualConfirmation', 'title'])
  assert.doesNotMatch(JSON.stringify(out), /Bert Pitts|Stored opener/)
})
