import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { buildTiles, writeBuild, CAPS } from '../../lambda/poi-facts/tileBuilder.mjs'
import { LocalDirStorage, LOCAL_ROOT } from '../../lambda/poi-facts/storage.mjs'
import { shippedFactIds, shippedFactsHash } from '../../lambda/poi-facts/shipped.mjs'
import { pointToTile } from '../../src/shared/tileMath.js'

const NOW = '2026-12-16T00:00:00.000Z'
const sources = [{ source_id: 'faa_nasr', name: 'FAA NASR', attribution: 'Federal Aviation Administration', approved: true }]

function world({ nFacts = 5, lat = 45.52074, lon = -115.51763, extraPois = 0 } = {}) {
  const pois = [{ poi_id: 'fl_aaaaaaaaaa', title: 'Dixie Airport', lat, lon, kind: 'airport', region: 'Idaho County, Idaho', existence: 'extant', requires_visual_confirmation: false, register: null, priority: 5, tier: 'verified', status: 'active' }]
  for (let i = 0; i < extraPois; i++) pois.push({ ...pois[0], poi_id: `fl_b${String(i).padStart(9, '0')}`, title: `Strip ${i}`, priority: 5 + (i % 3) })
  const facts = []
  for (const p of pois) {
    const n = p.poi_id === 'fl_aaaaaaaaaa' ? nFacts : 0
    for (let i = 0; i < n; i++) facts.push({ fact_id: `f_${String(i).padStart(8, '0')}`, poi_id: p.poi_id, field_key: 'x', vclass: 'V1', value: { v: i }, statement: `Fact number ${i} about this place.`, evidence: 'secret quote', locator: 'SECRET LOCATOR', source_id: 'faa_nasr', status: 'verified', rank: i + 1, sensitive: false })
  }
  const xref = pois.map((p, i) => ({ xref_id: i + 1, poi_id: p.poi_id, scheme: 'faa', value: p.poi_id === 'fl_aaaaaaaaaa' ? 'A05' : `S${i}`, active: true }))
  const ids = shippedFactIds('fl_aaaaaaaaaa', { pois, facts, sources })
  const narrations = nFacts >= 3 ? [{ narration_id: 'n1', poi_id: 'fl_aaaaaaaaaa', slot: 'std', text: 'An opener.', facts_hash: shippedFactsHash(ids), gate_version: 'G1', status: 'passed' }] : []
  return { pois, facts, xref, sources, narrations, gateVersion: 'G1', now: NOW }
}
const dixie = r => r.tiles.find(t => t.tile_id === pointToTile(45.52074, -115.51763).id)
const body = t => JSON.parse(zlib.gunzipSync(t.gz).toString('utf8'))

test('determinism: two builds give identical decompressed bytes, hashes and gzip bytes', () => {
  const a = buildTiles(world()), b = buildTiles(world())
  assert.equal(dixie(a).hash, dixie(b).hash)
  assert.ok(dixie(a).raw.equals(dixie(b).raw))
  assert.ok(dixie(a).gz.equals(dixie(b).gz), `gzip bytes differ on Node ${process.version}`)
  console.log(`gzip determinism checked on Node ${process.version}`)
  assert.equal(dixie(a).tile_id, '7/22/45')
})

test('tile body: sorted, no evidence, value or locator, includes tier and source table', () => {
  const t = dixie(buildTiles(world()))
  const text = t.raw.toString('utf8')
  for (const secret of ['secret quote', 'SECRET LOCATOR', '"locator"', '"evidence"', '"value"']) assert.equal(text.includes(secret), false, secret)
  const poi = body(t).pois[0]
  assert.equal(poi.tier, 'verified')
  assert.deepEqual(poi.xref, { faa: 'A05' })
  assert.equal(poi.facts.length, 5)
  assert.deepEqual(poi.openers, [{ slot: 'std', t: 'An opener.' }])
  assert.deepEqual(body(t).sources, [{ id: 'faa_nasr', name: 'FAA NASR', attr: 'Federal Aviation Administration' }])
})

test('9 verified facts ship 8 and the opener generated from those 8 ships', () => {
  const t = dixie(buildTiles(world({ nFacts: 9 })))
  const poi = body(t).pois[0]
  assert.equal(poi.facts.length, 8)
  assert.equal(poi.facts.some(f => f.id === 'f_00000008'), false)
  assert.ok(poi.openers)
})

test('M6 and O2: a POI with 2 facts ships facts and no opener; a POI with none ships facts: []', () => {
  const w = world({ nFacts: 2 })
  w.narrations = [{ narration_id: 'n1', poi_id: 'fl_aaaaaaaaaa', slot: 'std', text: 'Stored.', facts_hash: shippedFactsHash(shippedFactIds('fl_aaaaaaaaaa', w)), gate_version: 'G1', status: 'passed' }]
  const poi = body(dixie(buildTiles(w))).pois[0]
  assert.equal(poi.facts.length, 2)
  assert.equal('openers' in poi, false)
  const none = body(dixie(buildTiles(world({ nFacts: 0 })))).pois[0]
  assert.deepEqual(none.facts, [])
  assert.equal('openers' in none, false)
})

test('a changed gate_version withdraws every opener; a retired fact withdraws its openers', () => {
  const w = world()
  w.gateVersion = 'G2'
  assert.equal('openers' in body(dixie(buildTiles(w))).pois[0], false)
  const w2 = world()
  w2.facts[0].status = 'retired'
  const poi = body(dixie(buildTiles(w2))).pois[0]
  assert.equal(poi.facts.length, 4)
  assert.equal('openers' in poi, false)
})

test('unapproved source facts do not ship', () => {
  const w = world()
  w.sources = [{ ...sources[0], approved: false }]
  assert.deepEqual(body(dixie(buildTiles(w))).pois[0].facts, [])
})

test('releases: unchanged build adds no release; one changed fact changes exactly one tile', () => {
  const w = world({ extraPois: 0 })
  w.pois.push({ ...w.pois[0], poi_id: 'fl_cccccccccc', title: 'Elsewhere', lat: 47.45, lon: -122.31 })
  w.xref.push({ xref_id: 9, poi_id: 'fl_cccccccccc', scheme: 'faa', value: 'KSEA', active: true })
  const first = buildTiles(w)
  assert.equal(first.tiles.length, 2)
  assert.equal(first.newReleases.length, 2)
  const again = buildTiles({ ...w, releases: first.releases })
  assert.equal(again.newReleases.length, 0)
  const w3 = structuredClone(w)
  w3.facts[4].statement = 'Fact number 4 is different now.'
  const third = buildTiles({ ...w3, releases: first.releases })
  assert.equal(third.newReleases.length, 1)
  assert.equal(third.newReleases[0].version, 2)
  assert.equal(third.manifestFiles.flatMap(m => JSON.parse(m.bytes).tiles).filter(e => e.version === 2).length, 1)
})

test('a tile with 251 POIs fails the build, writes nothing, and reports the would-be-cut list', () => {
  const w = world({ extraPois: 250 })
  const r = buildTiles(w)
  assert.equal(r.ok, false)
  assert.match(r.errors[0].error, /over cap/)
  assert.ok(r.errors[0].would_be_cut.length >= 1)
  const dir = fs.mkdtempSync(path.join(LOCAL_ROOT, 'test-'))
  try {
    assert.throws(() => writeBuild(new LocalDirStorage(dir), r), /nothing written/)
    assert.deepEqual(fs.readdirSync(dir), [])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  assert.equal(CAPS.pois, 250)
})

test('an override that brings the tile under the cap is honored and recorded', () => {
  const w = world({ extraPois: 250 })
  const cut = [w.pois[1].poi_id]
  const tile = pointToTile(45.52074, -115.51763).id
  const ov = { tile_id: tile, version: 3, cut_poi_ids: cut, reason: 'test', created_by: 'test', expires_at: '2027-01-01T00:00:00Z' }
  const ok = buildTiles({ ...w, overrides: [ov] })
  assert.equal(ok.ok, true)
  assert.equal(dixie(ok).poi_count, 250)
  assert.equal(dixie(ok).override_version, 3)
  assert.equal(ok.newReleases[0].override_version, 3)
  const expired = buildTiles({ ...w, overrides: [{ ...ov, expires_at: '2026-01-01T00:00:00Z' }] })
  assert.equal(expired.ok, false)
})

test('write order: tiles, manifests, releases, index last; output stays under .local', () => {
  const dir = fs.mkdtempSync(path.join(LOCAL_ROOT, 'test-'))
  try {
    const calls = []
    const real = new LocalDirStorage(dir)
    const spy = { put: (k, b) => { calls.push(k); real.put(k, b) }, exists: k => real.exists(k) }
    writeBuild(spy, buildTiles(world()))
    assert.match(calls[0], /^v1\/7\/22\/45\.[0-9a-f]{12}\.json$/)
    assert.match(calls[1], /^manifest\/4\/2\/5\.json$/)
    assert.equal(calls.at(-1), 'index.json')
    const idx = JSON.parse(real.get('index.json'))
    assert.deepEqual([idx.schema, idx.min_client_schema, idx.max_age_days, idx.recalled_facts], [1, 1, 180, []])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  assert.throws(() => new LocalDirStorage(path.join(os.tmpdir(), 'elsewhere')), /Refusing path outside/)
  assert.ok(path.resolve(dir).startsWith(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.local')))
})
