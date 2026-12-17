import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseCsv } from '../../lambda/poi-facts/faa.mjs'
import { buildSeed, curatedFromJson, emitSql, EXPECTED_WAYPOINTS } from '../../lambda/poi-facts/seed.mjs'
import { assertUnderLocal, LocalDirStorage } from '../../lambda/poi-facts/storage.mjs'
import { renderFact } from '../../lambda/poi-facts/renderers.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..', '..')
const fx = n => parseCsv(fs.readFileSync(path.join(here, 'fixtures', 'faa', n), 'utf8')).rows
const faa = { base: fx('APT_BASE.csv'), rwy: fx('APT_RWY.csv'), con: fx('APT_CON.csv') }
const waypointsJson = JSON.parse(fs.readFileSync(path.join(root, 'src', 'data', 'waypoints SEA DEN.json'), 'utf8'))
const dixieFixture = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'poi-facts', 'fixtures', 'dixie-a05-facts.json'), 'utf8'))
const route = [[45.5, -115.6], [45.7, -115.3]]
const seed = (extra = {}) => buildSeed({ faa, waypointsJson, route, radiusMiles: 125, now: '2026-12-16T00:00:00.000Z', ...extra })

test('waypoint counts: 19 + 2 westbound = 21 ids, 8 premium', () => {
  const { counts } = curatedFromJson(waypointsJson)
  assert.deepEqual(counts, { waypoints: 19, westbound: 2, premium: 8, total: 21 })
  assert.deepEqual(EXPECTED_WAYPOINTS, counts)
})

test('count assertion fails when a waypoint is added (21 becomes 22)', () => {
  const extra = structuredClone(waypointsJson)
  extra.waypoints.push({ ...extra.waypoints[0], id: 'WP999' })
  assert.throws(() => curatedFromJson(extra), /Waypoint count assertion failed.*waypoints: expected 19, found 20.*total: expected 21, found 22/)
})

test('count assertion fails on a duplicate id', () => {
  const dup = structuredClone(waypointsJson)
  dup.returnRoute.uniqueWestboundWaypoints[0].id = dup.waypoints[0].id
  assert.throws(() => curatedFromJson(dup), /Waypoint count assertion failed/)
})

test('seed makes 21 curated POIs with legacy_waypoint xrefs and no facts (D7)', () => {
  const d = seed()
  const curated = d.xref.filter(x => x.scheme === 'legacy_waypoint')
  assert.equal(curated.length, 21)
  const curatedIds = new Set(curated.map(x => x.poi_id))
  assert.equal(d.facts.filter(f => curatedIds.has(f.poi_id)).length, 0)
  assert.equal(d.pois.filter(p => p.tier === 'premium').length, 8)
  assert.equal(d.pois.filter(p => p.tier === 'curated').length, 13)
})

test('Dixie A05 yields exactly the five fixture sentences, source and citation on each', () => {
  const d = seed()
  const poi = d.pois.find(p => p.title === 'Dixie Airport')
  assert.ok(poi)
  assert.equal(poi.tier, 'verified')
  assert.equal(poi.tile_z7, '7/22/45')
  assert.ok(poi.aliases.includes('Dixie USFS Airport'))
  const facts = d.facts.filter(f => f.poi_id === poi.poi_id).sort((a, b) => a.rank - b.rank)
  assert.deepEqual(facts.map(f => renderFact(f.field_key, f.value)), dixieFixture.facts)
  for (const f of facts) {
    assert.equal(f.source_id, 'faa_nasr')
    assert.ok(f.locator.includes('A05'))
    assert.equal(f.vclass, 'V1')
    assert.equal(f.status, 'verified')
  }
})

test('Dixie raw numbers are the FAA record values (runway 4500 ft, elevation 5148 ft)', () => {
  const d = seed()
  const poi = d.pois.find(p => p.title === 'Dixie Airport')
  const val = k => d.facts.find(f => f.poi_id === poi.poi_id && f.field_key === k).value
  assert.equal(val('faa.runway').length_ft, 4500)
  assert.equal(val('faa.elevation').ft, 5148)
  assert.equal(val('faa.nearest').nm, 3)
  assert.equal(val('faa.nearest').dir, 'SW')
})

test('private owner name is not published; far airport is outside the route area', () => {
  const d = seed()
  const priv = d.pois.find(p => p.title === 'Private Field')
  assert.ok(priv)
  assert.equal(d.facts.some(f => f.poi_id === priv.poi_id && f.field_key === 'faa.owner'), false)
  assert.equal(d.pois.some(p => p.title.startsWith('Far Away')), false)
})

test('multi-runway airport uses its longest runway and skips helipad rows', () => {
  const d = seed()
  const s = d.pois.find(p => p.title === 'Sample Regional Airport')
  const rw = d.facts.find(f => f.poi_id === s.poi_id && f.field_key === 'faa.runway')
  assert.equal(renderFact(rw.field_key, rw.value), 'Its longest runway, 13/31, is asphalt and 7,100 feet long.')
})

test('a second run keeps ids and adds no facts', () => {
  const first = seed()
  const second = seed({ existing: { pois: first.pois, xref: first.xref, facts: first.facts } })
  assert.deepEqual(second.pois.map(p => p.poi_id), first.pois.map(p => p.poi_id))
  assert.equal(second.facts.length, first.facts.length)
  assert.equal(second.xref.length, first.xref.length)
  assert.equal(second.summary.new_facts, 0)
})

test('a changed value retires the old fact and supersedes it', () => {
  const first = seed()
  const changed = structuredClone(faa)
  changed.base.find(r => r.ARPT_ID === 'A05').ELEV = '5200'
  const second = buildSeed({ faa: changed, waypointsJson, route, now: 'later', existing: { pois: first.pois, xref: first.xref, facts: first.facts } })
  const id = first.pois.find(p => p.title === 'Dixie Airport').poi_id
  const elev = second.facts.filter(f => f.poi_id === id && f.field_key === 'faa.elevation')
  assert.equal(elev.length, 2)
  assert.equal(elev.find(f => f.value.ft === 5148).status, 'retired')
  assert.equal(elev.find(f => f.value.ft === 5200).supersedes, elev.find(f => f.value.ft === 5148).fact_id)
})

test('pending Thunder Mountain record is never a fact and never verified', () => {
  const pendingFile = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'poi-facts', 'pending-facts.json'), 'utf8'))
  const rec = pendingFile.records[0]
  assert.equal(rec.never_ship, true)
  assert.equal(rec.source_id, null)
  assert.equal(rec.statement, null)
  assert.notEqual(rec.status, 'verified')
  const d = seed({ pending: pendingFile.records })
  assert.equal(d.facts.some(f => JSON.stringify(f).includes('Thunder Mountain')), false)
  assert.throws(() => seed({ pending: [{ ...rec, status: 'verified' }] }), /must never ship/)
})

test('emitted SQL is reviewable text with no commit outside its transaction', () => {
  const sql = emitSql(seed())
  assert.match(sql, /^-- Generated by lambda\/poi-facts\/seed\.mjs\. REVIEW, then apply by hand\. NOT APPLIED\./)
  assert.match(sql, /\nbegin;\n/)
  assert.match(sql, /\ncommit;\n$/)
})

test('output outside the repo .local folder is refused', () => {
  assert.throws(() => assertUnderLocal(path.join(root, '..', 'elsewhere')), /Refusing path outside/)
  assert.throws(() => assertUnderLocal(path.join(root, 'src')), /Refusing path outside/)
  assert.doesNotThrow(() => assertUnderLocal(path.join(root, '.local', 'tiles')))
  assert.throws(() => new LocalDirStorage(path.join(root, 'public')), /Refusing path outside/)
})

test('no em or en dash in fixtures and pipeline docs', () => {
  const files = ['docs/poi-facts/pending-facts.json', 'docs/poi-facts/fixtures/dixie-a05-facts.json', 'docs/poi-facts/fixtures/dixie-a05-openers.json', 'lambda/poi-facts/prompts/opener.v1.txt']
  for (const f of files) assert.equal(/[\u2013\u2014]/.test(fs.readFileSync(path.join(root, f), 'utf8')), false, f)
})
