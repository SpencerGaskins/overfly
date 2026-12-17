import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTiles } from '../../lambda/poi-facts/tileBuilder.mjs'
import { shippedFactIds, shippedFactsHash } from '../../lambda/poi-facts/shipped.mjs'
import { createTileStore } from '../../src/services/tileStore.js'
import { MemoryStorage } from '../../src/services/tileStorage.js'

const DAY = 86400000
const T0 = Date.parse('2026-12-16T00:00:00.000Z')
const ROUTE = [[45.5, -115.5]]
const sources = [{ source_id: 'faa_nasr', name: 'FAA NASR', attribution: 'Federal Aviation Administration', approved: true }]

function world() {
  const pois = [{ poi_id: 'fl_aaaaaaaaaa', title: 'Dixie Airport', lat: 45.52074, lon: -115.51763, kind: 'airport', region: 'Idaho County, Idaho', existence: 'extant', requires_visual_confirmation: false, register: null, priority: 5, tier: 'verified', status: 'active' }]
  const facts = [0, 1, 2, 3, 4].map(i => ({ fact_id: `f_0000000${i}`, poi_id: 'fl_aaaaaaaaaa', field_key: 'x', vclass: 'V1', value: { v: i }, statement: `Fact number ${i} about this place.`, evidence: 'q', locator: 'l', source_id: 'faa_nasr', status: 'verified', rank: i + 1, sensitive: false }))
  const xref = [
    { xref_id: 1, poi_id: 'fl_aaaaaaaaaa', scheme: 'faa', value: 'A05', active: true },
    { xref_id: 2, poi_id: 'fl_aaaaaaaaaa', scheme: 'legacy_waypoint', value: 'WP099', active: true },
  ]
  const ids = shippedFactIds('fl_aaaaaaaaaa', { pois, facts, sources })
  const narrations = [{ narration_id: 'n1', poi_id: 'fl_aaaaaaaaaa', slot: 'std', text: 'An opener.', facts_hash: shippedFactsHash(ids), gate_version: 'G1', status: 'passed' }]
  return { pois, facts, xref, sources, narrations, gateVersion: 'G1', now: new Date(T0).toISOString() }
}

/** Serves a built tile set from memory the way a browser sees it: already decoded. */
function server(recalled = []) {
  const built = buildTiles(world())
  const tile = built.tiles.find(t => t.tile_id === '7/22/45')
  const files = new Map()
  files.set('/t/index.json', Buffer.from(JSON.stringify({ ...built.index, recalled_facts: recalled })))
  for (const m of built.manifestFiles) files.set(`/t/${m.key}`, m.bytes)
  const tileUrl = `/t/v1/7/22/45.${tile.hash12}.json`
  files.set(tileUrl, tile.raw)
  const calls = []
  const fetchImpl = async url => {
    calls.push(url)
    const bytes = files.get(url)
    if (!bytes) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
  }
  return { files, calls, fetchImpl, tileUrl, tile, tileCalls: () => calls.filter(u => u === tileUrl).length }
}

const warnQuiet = () => { const w = console.warn; console.warn = () => {}; return () => { console.warn = w } }

test('prepareRoute downloads the tile; lookup and byXref (faa, legacy_waypoint) find it', async () => {
  const s = server()
  const store = createTileStore({ baseUrl: '/t', storage: new MemoryStorage(), fetchImpl: s.fetchImpl, now: () => T0 })
  const report = await store.prepareRoute(ROUTE)
  assert.equal(report.downloaded, 1)
  assert.ok(report.bytes > 0)
  assert.deepEqual(report.missing, [])
  assert.ok(report.tilesNeeded >= 1)
  const poi = store.lookup('fl_aaaaaaaaaa')
  assert.equal(poi.title, 'Dixie Airport')
  assert.equal(poi.facts.length, 5)
  assert.equal(store.byXref('faa', 'A05').id, 'fl_aaaaaaaaaa')
  assert.equal(store.byXref('legacy_waypoint', 'WP099').id, 'fl_aaaaaaaaaa')
  assert.equal(store.byXref('faa', 'ZZZ'), null)
  assert.equal(store.listFactPOIs().length, 1)
  // A second prepare with the same manifest hash downloads nothing.
  const again = await store.prepareRoute(ROUTE)
  assert.equal(again.downloaded, 0)
  assert.equal(s.tileCalls(), 1)
})

test('hash mismatch is refetched once, then dropped', async () => {
  const s = server()
  s.files.set(s.tileUrl, Buffer.from(s.tile.raw.toString('utf8').replace('Dixie', 'Dixxx')))
  const restore = warnQuiet()
  try {
    const store = createTileStore({ baseUrl: '/t', storage: new MemoryStorage(), fetchImpl: s.fetchImpl, now: () => T0 })
    const report = await store.prepareRoute(ROUTE)
    assert.equal(s.tileCalls(), 2)
    assert.deepEqual(report.missing, ['7/22/45'])
    assert.equal(store.lookup('fl_aaaaaaaaaa'), null)
  } finally { restore() }
})

test('recall drops the fact and withdraws the opener with no refetch', async () => {
  const storage = new MemoryStorage()
  const first = server()
  const a = createTileStore({ baseUrl: '/t', storage, fetchImpl: first.fetchImpl, now: () => T0 })
  await a.prepareRoute(ROUTE)
  assert.ok(a.lookup('fl_aaaaaaaaaa').openers)

  const second = server(['f_00000001'])
  const b = createTileStore({ baseUrl: '/t', storage, fetchImpl: second.fetchImpl, now: () => T0 + DAY })
  const report = await b.prepareRoute(ROUTE)
  assert.equal(second.tileCalls(), 0)
  assert.equal(report.downloaded, 0)
  const poi = b.lookup('fl_aaaaaaaaaa')
  assert.equal(poi.facts.length, 4)
  assert.equal(poi.facts.some(f => f.id === 'f_00000001'), false)
  assert.equal('openers' in poi, false)
})

test('a cached tile 181 days old, recall id pruned, is discarded on the next successful index fetch', async () => {
  const storage = new MemoryStorage()
  await storage.put('meta', { tiles: { '7/50/50': { hash: 'a'.repeat(64), bytes: 10, revalidatedAt: T0 - 181 * DAY, lastUsed: T0 - 181 * DAY } }, recalled: [], maxAgeDays: 180 })
  await storage.put('tile:7/50/50', '{"schema":1,"tile":"7/50/50","pois":[]}')
  const s = server()
  const store = createTileStore({ baseUrl: '/t', storage, fetchImpl: s.fetchImpl, now: () => T0 })
  const report = await store.prepareRoute(ROUTE)
  assert.equal(report.discarded, 1)
  assert.equal(await storage.get('tile:7/50/50'), null)
  assert.equal((await storage.get('meta')).tiles['7/50/50'], undefined)
})

test('a tile 179 days old with the recall still listed has the fact dropped', async () => {
  const storage = new MemoryStorage()
  const first = server()
  await createTileStore({ baseUrl: '/t', storage, fetchImpl: first.fetchImpl, now: () => T0 }).prepareRoute(ROUTE)
  const later = server(['f_00000002'])
  const store = createTileStore({ baseUrl: '/t', storage, fetchImpl: later.fetchImpl, now: () => T0 + 179 * DAY })
  await store.prepareRoute(ROUTE)
  const poi = store.lookup('fl_aaaaaaaaaa')
  assert.equal(poi.facts.some(f => f.id === 'f_00000002'), false)
  assert.equal('openers' in poi, false)
})

test('offline with a cache older than max_age_days gives terrain only; a fresh cache still works', async () => {
  const storage = new MemoryStorage()
  const s = server()
  await createTileStore({ baseUrl: '/t', storage, fetchImpl: s.fetchImpl, now: () => T0 }).prepareRoute(ROUTE)
  const down = async () => { throw new Error('offline') }
  const restore = warnQuiet()
  try {
    const fresh = createTileStore({ baseUrl: '/t', storage, fetchImpl: down, now: () => T0 + 10 * DAY })
    const r1 = await fresh.prepareRoute(ROUTE)
    assert.equal(r1.offline, true)
    assert.equal(fresh.lookup('fl_aaaaaaaaaa').facts.length, 5)
    const stale = createTileStore({ baseUrl: '/t', storage, fetchImpl: down, now: () => T0 + 181 * DAY })
    await stale.prepareRoute(ROUTE)
    assert.equal(stale.lookup('fl_aaaaaaaaaa'), null)
    assert.deepEqual(stale.listFactPOIs(), [])
  } finally { restore() }
})

test('storage failure falls back to memory for the session', async () => {
  const storage = new MemoryStorage()
  storage.put = async () => { throw new Error('quota exceeded') }
  const s = server()
  const restore = warnQuiet()
  try {
    const store = createTileStore({ baseUrl: '/t', storage, fetchImpl: s.fetchImpl, now: () => T0 })
    const report = await store.prepareRoute(ROUTE)
    assert.equal(report.downloaded, 1)
    assert.equal(store.lookup('fl_aaaaaaaaaa').facts.length, 5)
  } finally { restore() }
})
