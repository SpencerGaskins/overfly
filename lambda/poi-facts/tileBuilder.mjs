/**
 * Tile builder, pure part. docs/poi-facts/design.md sections 5 and 6.
 * buildTiles(input) renders every tile and returns the files, manifests, index and
 * release rows without writing anything. writeBuild(storage, result) writes them in the
 * required order (tiles, manifests, index last).
 *
 * input: { pois, xref, facts, sources, narrations, gateVersion, releases, overrides,
 *          recalledFacts, now }
 */
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { pointToTile } from './shared/tileMath.js'
import { shippedFacts, shippedFactsHash, shippableNarrations } from './shipped.mjs'
import { factText } from './renderers.mjs'

export const CAPS = { pois: 250, rawBytes: 500 * 1024, gzBytes: 200 * 1024, poiBytes: 3500, maxExcludedShare: 0.02 }
export const SCHEMA = 1
export const MAX_AGE_DAYS = 180
const SLOT_ORDER = ['std', 'anxious', 'left', 'right']

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex')

function tileRecord(poi, ctx) {
  const shipped = shippedFacts(poi.poi_id, ctx)
  const ids = shipped.map(f => f.fact_id)
  const hash = shippedFactsHash(ids)
  const sourceIds = [...new Set(shipped.map(f => f.source_id))].sort()
  const facts = shipped.map(f => ({ id: f.fact_id, t: factText(f), s: sourceIds.indexOf(f.source_id) }))
  // The tile's id list must equal the shipped list. The builder never re-derives it differently.
  if (JSON.stringify(facts.map(f => f.id)) !== JSON.stringify(ids)) throw new Error(`Fact list mismatch for ${poi.poi_id}`)

  const xrefByScheme = {}
  for (const x of ctx.xref.filter(r => r.poi_id === poi.poi_id && r.active).sort((a, b) => a.xref_id - b.xref_id)) {
    if (!(x.scheme in xrefByScheme)) xrefByScheme[x.scheme] = x.value
  }
  const xref = Object.fromEntries(Object.keys(xrefByScheme).sort().map(k => [k, xrefByScheme[k]]))

  const record = {
    id: poi.poi_id, title: poi.title, lat: poi.lat, lon: poi.lon, kind: poi.kind, region: poi.region,
    existence: poi.existence, visual: poi.requires_visual_confirmation, register: poi.register,
    priority: poi.priority, tier: poi.tier, xref, facts, facts_hash: hash,
  }
  // M6 and O2: no opener below 3 shippable facts, and never any on-device text for a POI without facts.
  if (shipped.length >= 3) {
    const live = shippableNarrations(ctx.narrations, poi.poi_id, hash, ctx.gateVersion)
    const openers = SLOT_ORDER.map(slot => live.find(n => n.slot === slot)).filter(Boolean).map(n => ({ slot: n.slot, t: n.text }))
    if (openers.length) record.openers = openers
  }
  return { record, sourceIds, factCount: facts.length }
}

function wouldBeCut(records, overBy) {
  return [...records]
    .sort((a, b) => (b.priority - a.priority) || (a.facts.length - b.facts.length) || (a.id < b.id ? -1 : 1))
    .slice(0, Math.max(1, overBy)).map(r => ({ id: r.id, title: r.title, priority: r.priority, facts: r.facts.length }))
}

export function buildTiles(input) {
  const { pois, xref, facts, sources, narrations = [], gateVersion, releases = [], overrides = [], recalledFacts = [], now = new Date().toISOString() } = input
  const ctx = { pois, xref, facts, sources, narrations, gateVersion }
  const errors = []
  const notes = []
  const byTile = new Map()
  for (const poi of pois.filter(p => p.status === 'active')) {
    const t = pointToTile(poi.lat, poi.lon).id
    if (!byTile.has(t)) byTile.set(t, [])
    byTile.get(t).push(poi)
  }
  const sourceMeta = new Map(sources.map(s => [s.source_id, s]))
  const tiles = []

  for (const tileId of [...byTile.keys()].sort()) {
    let entries = byTile.get(tileId).map(p => tileRecord(p, ctx))
    // A POI over its byte cap is excluded and logged. Too many exclusions fail the tile.
    const oversize = entries.filter(e => Buffer.byteLength(JSON.stringify(e.record)) > CAPS.poiBytes)
    if (oversize.length) {
      notes.push({ tile: tileId, excluded_oversize: oversize.map(e => e.record.id) })
      entries = entries.filter(e => !oversize.includes(e))
      if (oversize.length / (oversize.length + entries.length) > CAPS.maxExcludedShare) {
        errors.push({ tile: tileId, error: `more than ${CAPS.maxExcludedShare * 100}% of POIs excluded for size` })
        continue
      }
    }

    const render = list => {
      const sourceIds = [...new Set(list.flatMap(e => e.sourceIds))].sort()
      const records = list.map(e => ({ ...e.record, facts: e.record.facts.map(f => ({ ...f, s: sourceIds.indexOf(e.sourceIds[f.s]) })) }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      const body = {
        schema: SCHEMA, tile: tileId,
        sources: sourceIds.map(id => ({ id, name: (sourceMeta.get(id) || {}).name || id, attr: (sourceMeta.get(id) || {}).attribution || '' })),
        pois: records,
      }
      const raw = Buffer.from(JSON.stringify(body), 'utf8')
      return { body, raw, gz: zlib.gzipSync(raw, { level: 9 }), records }
    }

    let out = render(entries)
    let overrideVersion = null
    const over = () => entries.length > CAPS.pois || out.raw.length > CAPS.rawBytes || out.gz.length > CAPS.gzBytes
    if (over()) {
      const cutReport = wouldBeCut(entries.map(e => e.record), Math.max(entries.length - CAPS.pois, Math.ceil(entries.length * 0.1)))
      const ov = overrides.filter(o => o.tile_id === tileId).sort((a, b) => b.version - a.version)[0]
      if (ov && new Date(ov.expires_at) > new Date(now)) {
        const cut = new Set(ov.cut_poi_ids)
        entries = entries.filter(e => !cut.has(e.record.id))
        out = render(entries)
        overrideVersion = ov.version
      }
      if (over()) {
        errors.push({
          tile: tileId, error: `over cap (pois ${entries.length}/${CAPS.pois}, raw ${out.raw.length}/${CAPS.rawBytes}, gzip ${out.gz.length}/${CAPS.gzBytes})`,
          would_be_cut: cutReport,
        })
        continue
      }
    }

    const hash = sha256(out.raw)
    const latest = releases.filter(r => r.tile_id === tileId).sort((a, b) => b.version - a.version)[0]
    const changed = !latest || latest.content_hash !== hash
    const version = !latest ? 1 : changed ? latest.version + 1 : latest.version
    tiles.push({
      tile_id: tileId, version, changed, hash, hash12: hash.slice(0, 12), raw: out.raw, gz: out.gz,
      poi_count: entries.length, bytes_raw: out.raw.length, bytes_gz: out.gz.length, override_version: overrideVersion,
      per_poi_bytes: Math.round(out.raw.length / Math.max(1, entries.length)),
    })
  }

  const manifests = new Map()
  for (const t of tiles) {
    const [, x, y] = t.tile_id.split('/').map(Number)
    const key = `manifest/4/${x >> 3}/${y >> 3}.json`
    if (!manifests.has(key)) manifests.set(key, [])
    manifests.get(key).push({ tile: t.tile_id, version: t.version, hash: t.hash, bytes_gz: t.bytes_gz })
  }
  const manifestFiles = [...manifests.entries()].sort().map(([key, entries]) => ({
    key, bytes: Buffer.from(JSON.stringify({ schema: SCHEMA, tiles: entries.sort((a, b) => (a.tile < b.tile ? -1 : 1)) }) + '\n'),
  }))
  const index = { schema: SCHEMA, generated_at: now, min_client_schema: SCHEMA, recalled_facts: [...recalledFacts].sort(), max_age_days: MAX_AGE_DAYS }
  const newReleases = tiles.filter(t => t.changed).map(t => ({
    tile_id: t.tile_id, version: t.version, content_hash: t.hash, bytes_raw: t.bytes_raw, bytes_gz: t.bytes_gz,
    poi_count: t.poi_count, built_at: now, override_version: t.override_version,
  }))
  return { ok: errors.length === 0, errors, notes, tiles, manifestFiles, index, newReleases, releases: releases.concat(newReleases) }
}

/** Writes tiles, then manifests, then the index last. Does nothing when the build has errors. */
export function writeBuild(storage, result) {
  if (!result.ok) throw new Error('Build has errors; nothing written. The previous release stays published.')
  for (const t of result.tiles) {
    const [, x, y] = t.tile_id.split('/')
    const key = `v1/7/${x}/${y}.${t.hash12}.json`
    if (t.changed || !storage.exists(key)) storage.put(key, t.gz)
  }
  for (const m of result.manifestFiles) storage.put(m.key, m.bytes)
  storage.put('releases.json', Buffer.from(JSON.stringify(result.releases, null, 2) + '\n'))
  storage.put('index.json', Buffer.from(JSON.stringify(result.index) + '\n'))
}
