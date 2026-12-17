import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { newPoiId, POI_ID_RE, factIdFor, FACT_ID_RE } from '../../lambda/poi-facts/ids.mjs'
import { renderFact, assertFactText, normalizeOwnerName, FIELD_RANK } from '../../lambda/poi-facts/renderers.mjs'
import { checkV1, diffBatch } from '../../lambda/poi-facts/factChecks.mjs'
import { shippedFactIds, shippedFactsHash, shippableNarrations } from '../../lambda/poi-facts/shipped.mjs'
import { computeGateVersion, currentGateVersion } from '../../lambda/poi-facts/gateVersion.mjs'
import { copyShared, SHARED_FILES, HEADER } from '../../lambda/poi-facts/build.mjs'
import { pointToTile, tilesForRoute, isValidTileId, tileCenter } from '../../src/shared/tileMath.js'
import { VERDICT_WORDS, checkViolations, connectiveFlags } from '../../src/shared/neutralityWords.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..', '..')

test('poi ids: format and collision retry', () => {
  assert.match(newPoiId(), POI_ID_RE)
  let calls = 0
  const id = newPoiId(() => ++calls < 3)
  assert.match(id, POI_ID_RE)
  assert.equal(calls, 3)
})

test('fact ids are stable for equal input and change with the value', () => {
  const a = factIdFor({ poiId: 'fl_aaaaaaaaaa', fieldKey: 'faa.elevation', value: { ft: 5148 }, sourceVersion: '2026-11-26' })
  assert.match(a, FACT_ID_RE)
  assert.equal(a, factIdFor({ poiId: 'fl_aaaaaaaaaa', fieldKey: 'faa.elevation', value: { ft: 5148 }, sourceVersion: '2026-11-26' }))
  assert.notEqual(a, factIdFor({ poiId: 'fl_aaaaaaaaaa', fieldKey: 'faa.elevation', value: { ft: 5149 }, sourceVersion: '2026-11-26' }))
})

test('renderers: Dixie values render the five design sentences', () => {
  assert.equal(renderFact('faa.lid', { lid: 'A05', name: 'Dixie Airport' }), 'The FAA identifier for Dixie Airport is A05.')
  assert.equal(renderFact('faa.owner', { name: 'U.S. Forest Service' }), 'The airport is owned by the U.S. Forest Service.')
  assert.equal(renderFact('faa.runway', { id: '18/36', surface: 'TURF', length_ft: 4500, count: 1 }), 'It has one turf runway, 18/36, that is 4,500 feet long.')
  assert.equal(renderFact('faa.elevation', { ft: 5148 }), 'The field elevation is 5,148 feet.')
  assert.equal(renderFact('faa.nearest', { nm: 3, dir: 'SW', place: 'Dixie', county: 'Idaho', state: 'Idaho', state_code: 'ID' }), 'It lies about 3 nautical miles southwest of Dixie, in Idaho County, Idaho.')
  assert.deepEqual(Object.values(FIELD_RANK), [1, 2, 3, 4, 5])
})

test('renderers: singular mile, parish, and the 112 character limit', () => {
  assert.match(renderFact('faa.nearest', { nm: 1, dir: 'N', place: 'Kenner', county: 'Jefferson', state: 'Louisiana', state_code: 'LA' }), /1 nautical mile north of Kenner, in Jefferson Parish, Louisiana\./)
  assert.throws(() => renderFact('faa.owner', { name: 'X'.repeat(120) }), /limit 112/)
  assert.throws(() => assertFactText('It ran from 1900 \u2014 1950.'), /dash/)
  assert.throws(() => assertFactText('It is always open.'), /banned phrase/)
})

test('owner name normalizer', () => {
  assert.equal(normalizeOwnerName('U S FOREST SERVICE'), 'U.S. Forest Service')
  assert.equal(normalizeOwnerName('CITY OF BOISE'), 'City of Boise')
})

test('V1 range checks and the 5 percent diff check', () => {
  assert.equal(checkV1('faa.elevation', { ft: 25000 }).ok, false)
  assert.equal(checkV1('faa.runway', { id: '18/36', length_ft: 50 }).ok, false)
  assert.equal(checkV1('faa.elevation', { ft: 5148 }).ok, true)
  const prev = new Map(), next = new Map()
  for (let i = 0; i < 100; i++) { prev.set(`p${i}|faa.elevation`, '1'); next.set(`p${i}|faa.elevation`, i < 10 ? '2' : '1') }
  assert.equal(diffBatch(prev, next).abort, true)
  for (let i = 0; i < 100; i++) next.set(`p${i}|faa.elevation`, i < 4 ? '2' : '1')
  assert.equal(diffBatch(prev, next).abort, false)
})

const mkFacts = (poiId, n, over = {}) => Array.from({ length: n }, (_, i) => ({
  fact_id: `f_${String(i).padStart(8, '0')}`, poi_id: poiId, status: 'verified', source_id: 'faa_nasr', rank: i + 1, ...over,
}))
const ctx = (facts, approved = true, poiStatus = 'active') => ({
  pois: [{ poi_id: 'fl_x', status: poiStatus }], facts, sources: [{ source_id: 'faa_nasr', approved }],
})

test('shipped: 9 verified facts ship 8 and the hash covers those 8', () => {
  const ids = shippedFactIds('fl_x', ctx(mkFacts('fl_x', 9)))
  assert.equal(ids.length, 8)
  assert.equal(ids.includes('f_00000008'), false)
  const expected = crypto.createHash('sha256').update(ids.join(',')).digest('hex').slice(0, 12)
  assert.equal(shippedFactsHash(ids), expected)
  const hash = shippedFactsHash(ids)
  const n = [{ poi_id: 'fl_x', status: 'passed', facts_hash: hash, gate_version: 'g1', slot: 'std' }]
  assert.equal(shippableNarrations(n, 'fl_x', hash, 'g1').length, 1)
})

test('shipped: unapproved source, retired fact, inactive POI and stale gate version exclude', () => {
  assert.deepEqual(shippedFactIds('fl_x', ctx(mkFacts('fl_x', 3), false)), [])
  const facts = mkFacts('fl_x', 3); facts[0].status = 'retired'
  assert.equal(shippedFactIds('fl_x', ctx(facts)).length, 2)
  assert.deepEqual(shippedFactIds('fl_x', ctx(mkFacts('fl_x', 3), true, 'merged')), [])
  const hash = shippedFactsHash(['a'])
  assert.equal(shippableNarrations([{ poi_id: 'fl_x', status: 'passed', facts_hash: hash, gate_version: 'old' }], 'fl_x', hash, 'new').length, 0)
  assert.equal(shippedFactsHash([]), null)
})

test('gate version changes with one byte of the word list and withdraws every opener', () => {
  const base = { promptVersion: 'p', rendererVersion: 'r', model: 'm', wordListBytes: Buffer.from('words'), allowlistBytes: Buffer.from('allow') }
  const g1 = computeGateVersion(base)
  const g2 = computeGateVersion({ ...base, wordListBytes: Buffer.from('wordz') })
  assert.notEqual(g1, g2)
  assert.match(g1, /^[0-9a-f]{12}$/)
  const hash = 'abc'
  const n = [{ poi_id: 'fl_x', status: 'passed', facts_hash: hash, gate_version: g1 }]
  assert.equal(shippableNarrations(n, 'fl_x', hash, g2).length, 0)
})

test('shared copies match their src/shared sources and the gate version is read from the copies', () => {
  copyShared()
  for (const f of SHARED_FILES) {
    const src = fs.readFileSync(path.join(root, 'src', 'shared', f), 'utf8')
    const copy = fs.readFileSync(path.join(root, 'lambda', 'poi-facts', 'shared', f), 'utf8')
    assert.ok(copy.startsWith(HEADER), f)
    const sha = s => crypto.createHash('sha256').update(s).digest('hex')
    assert.equal(sha(copy.slice(HEADER.length)), sha(src), `${f} copy differs from source`)
  }
  assert.match(currentGateVersion(), /^[0-9a-f]{12}$/)
})

test('tile math: A05 is 7/22/45, round trip, route buffer covers every point', () => {
  assert.equal(pointToTile(45.5207406, -115.5176267).id, '7/22/45')
  const c = tileCenter(22, 45)
  assert.equal(pointToTile(c.lat, c.lon).id, '7/22/45')
  assert.equal(isValidTileId('7/22/45'), true)
  assert.equal(isValidTileId('8/22/45'), false)
  assert.equal(isValidTileId('7/../45'), false)
  const route = [[47.45, -122.31], [45.5, -116.0], [39.86, -104.67]]
  const tiles = new Set(tilesForRoute(route, 125))
  for (const [lat, lon] of route) assert.ok(tiles.has(pointToTile(lat, lon).id))
})

test('shared neutrality list: one list drives both live gate scripts and the opener gate', () => {
  assert.ok(VERDICT_WORDS.includes('exploitative'))
  assert.equal(checkViolations('They were exploited for decades.').length, 1)
  assert.equal(connectiveFlags('It closed because of the war.').length, 1)
  for (const f of ['test-poi-quality-gate.mjs', 'test-editorial-neutrality.mjs']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8')
    assert.match(src, /from '\.\/src\/shared\/neutralityWords\.js'/, f)
    assert.equal(/const VERDICT_WORDS\s*=/.test(src), false, `${f} still has an inline word list`)
  }
})
