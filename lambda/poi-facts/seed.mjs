#!/usr/bin/env node
/**
 * Seeds the POI data set as local JSON files. Reads local files only (or downloads the
 * public FAA zip with --url). Writes only under <repo>/.local. Never connects to Supabase
 * or S3. docs/poi-facts/design.md section 1 (Seeding) and the first vertical slice.
 *
 *   node lambda/poi-facts/seed.mjs --file .local/faa/NASR-2026-11-26-APT_CSV.zip
 *   options: --use public|all  --radius-miles 125  --out .local/poi-data  --emit-sql .local/seed/seed.sql
 *            --url <faa zip url>  --waypoints <json>  --pending <json>
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { readZipEntries } from './zip.mjs'
import { parseCsv, buildAirports, DISTANCE_UNIT } from './faa.mjs'
import { newPoiId, factIdFor } from './ids.mjs'
import { pointToTile } from './shared/tileMath.js'
import { REPO_ROOT, LOCAL_ROOT, assertUnderLocal } from './storage.mjs'

// Counts the design requires of src/data/waypoints SEA DEN.json. A change fails the run loudly.
export const EXPECTED_WAYPOINTS = { waypoints: 19, westbound: 2, premium: 8, total: 21 }
const COORD_REVIEW_METERS = 150
const FAA_SOURCE_ID = 'faa_nasr'
const FAA_FILES = ['APT_BASE.csv', 'APT_RWY.csv', 'APT_CON.csv']

export function curatedFromJson(data) {
  const main = data.waypoints || []
  const west = (data.returnRoute && data.returnRoute.uniqueWestboundWaypoints) || []
  const all = [...main, ...west]
  const ids = all.map(w => w.id)
  const premium = all.filter(w => w.tier === 'premium').length
  const got = { waypoints: main.length, westbound: west.length, premium, total: new Set(ids).size }
  const problems = []
  for (const k of Object.keys(EXPECTED_WAYPOINTS)) {
    if (got[k] !== EXPECTED_WAYPOINTS[k]) problems.push(`${k}: expected ${EXPECTED_WAYPOINTS[k]}, found ${got[k]}`)
  }
  if (ids.length !== got.total) problems.push(`duplicate waypoint ids (${ids.length} entries, ${got.total} unique)`)
  if (problems.length) {
    throw new Error(`Waypoint count assertion failed. ${problems.join('; ')}. The JSON file is the source of truth; if the change is intended, update EXPECTED_WAYPOINTS and the design.`)
  }
  return { waypoints: all, counts: got }
}

function metersBetween(lat1, lon1, lat2, lon2) {
  const kx = 111320 * Math.cos((lat1 * Math.PI) / 180)
  return Math.hypot((lon2 - lon1) * kx, (lat2 - lat1) * 110540)
}

function kindFromCategory(c) {
  return c === 'history_legend' || c === 'landmark' ? c : 'place'
}

/**
 * Pure core. input: { faa: {base, rwy, con}, waypointsJson, corridorWaypoints, route, existing, pending,
 * now, use, radiusMiles }. Returns the data set and a summary.
 */
export function buildSeed(input) {
  const { faa, waypointsJson, corridorWaypoints = [], route, pending = [], now, use = 'public', radiusMiles = 125 } = input
  const existing = input.existing || {}
  const curated = curatedFromJson(waypointsJson)

  const pois = (existing.pois || []).map(p => ({ ...p }))
  const xrefs = (existing.xref || []).map(x => ({ ...x }))
  const facts = (existing.facts || []).map(f => ({ ...f }))
  const byXref = new Map(xrefs.filter(x => x.active).map(x => [`${x.scheme}|${x.value}`, x.poi_id]))
  const ids = new Set(pois.map(p => p.poi_id))
  let nextXref = xrefs.reduce((m, x) => Math.max(m, x.xref_id), 0) + 1
  const reviewQueue = []

  function upsertPoi(scheme, value, fields) {
    let id = byXref.get(`${scheme}|${value}`)
    const lat = Math.round(fields.lat * 1e5) / 1e5
    const lon = Math.round(fields.lon * 1e5) / 1e5
    const base = { ...fields, lat, lon, tile_z7: pointToTile(lat, lon).id }
    if (id) {
      const p = pois.find(q => q.poi_id === id)
      const next = { ...p, ...base }
      if (JSON.stringify(next) !== JSON.stringify(p)) Object.assign(p, next, { updated_at: now, rev: p.rev + 1 })
      return p
    }
    id = newPoiId(i => ids.has(i))
    ids.add(id)
    const p = {
      poi_id: id, existence: 'unknown', requires_visual_confirmation: false, register: null, priority: 5,
      status: 'active', merged_into: null, created_at: now, updated_at: now, rev: 1, ...base,
    }
    pois.push(p)
    xrefs.push({ xref_id: nextXref++, poi_id: id, scheme, value, active: true })
    byXref.set(`${scheme}|${value}`, id)
    return p
  }

  // Curated waypoints: the JSON wins. A coordinate gap over 150 m against the bundler copy goes to review.
  const corridorById = new Map(corridorWaypoints.map(w => [w.id, w]))
  for (const wp of curated.waypoints) {
    const other = corridorById.get(wp.id)
    if (other) {
      const d = metersBetween(wp.lat, wp.lon, other.lat, other.lon)
      if (d > COORD_REVIEW_METERS || other.name !== wp.name) {
        reviewQueue.push({ id: wp.id, json_name: wp.name, corridor_name: other.name, meters: Math.round(d), note: 'JSON file is the source of truth and was used' })
      }
    }
    upsertPoi('legacy_waypoint', wp.id, {
      title: wp.name, aliases: [], lat: wp.lat, lon: wp.lon, kind: kindFromCategory(wp.category), region: null,
      existence: 'unknown', requires_visual_confirmation: wp.category === 'landmark', register: null,
      priority: wp.priority ?? 5, tier: wp.tier === 'premium' ? 'premium' : 'curated',
    })
  }

  // FAA airports: V1 facts only, source faa_nasr.
  const { airports, rejected, considered } = buildAirports(faa, { use, route, radiusMiles })
  const factsByAirport = {}
  let rankedFacts = 0
  for (const a of airports) {
    const poi = upsertPoi('faa', a.lid, {
      title: a.title, aliases: a.aliases, lat: a.lat, lon: a.lon, kind: 'airport', region: a.region,
      existence: 'extant', requires_visual_confirmation: false, register: null, priority: 5,
      tier: 'verified',
    })
    factsByAirport[a.lid] = 0
    for (const f of a.facts) {
      const factId = factIdFor({ poiId: poi.poi_id, fieldKey: f.fieldKey, value: f.value, sourceVersion: a.cycle })
      if (facts.some(x => x.fact_id === factId)) { factsByAirport[a.lid]++; continue }
      const prior = facts.find(x => x.poi_id === poi.poi_id && x.field_key === f.fieldKey && x.status === 'verified')
      if (prior) prior.status = 'retired'
      facts.push({
        fact_id: factId, poi_id: poi.poi_id, field_key: f.fieldKey, vclass: 'V1', value: f.value,
        statement: null, evidence: null, source_id: FAA_SOURCE_ID, locator: f.locator,
        snapshot_key: `poi-source/raw/NASR-${a.cycle}-APT_CSV.zip`, source_version: a.cycle,
        retrieved_at: now, sensitive: false, status: 'verified', checks: f.checks,
        verified_by: 'auto:v1-checks', verified_at: now, supersedes: prior ? prior.fact_id : null,
        rank: f.rank, created_at: now,
      })
      factsByAirport[a.lid]++
      rankedFacts++
    }
  }

  for (const p of pending) {
    if (p.status === 'verified') throw new Error(`Pending fact ${p.pending_id} is marked verified. Pending records must never ship.`)
  }

  const summary = {
    curated: curated.counts,
    airports_in_area: airports.length,
    airports_considered: considered,
    new_facts: rankedFacts,
    facts_per_airport_histogram: Object.values(factsByAirport).reduce((h, n) => { h[n] = (h[n] || 0) + 1; return h }, {}),
    rejected_rows: rejected.length,
    review_queue: reviewQueue.length,
    pending_facts: pending.length,
    pois_total: pois.length,
  }
  return { pois, xref: xrefs, facts, pending, reviewQueue, rejected, summary }
}

// ---- SQL emission (for the user to review and apply later; never applied here) ----
const q = v => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`)
const qj = v => (v === null || v === undefined ? 'null' : `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`)

export function emitSql(data) {
  const out = ['-- Generated by lambda/poi-facts/seed.mjs. REVIEW, then apply by hand. NOT APPLIED.', 'begin;']
  for (const p of data.pois) {
    out.push(`insert into pois (poi_id, title, aliases, lat, lon, kind, region, existence, requires_visual_confirmation, register, priority, tier, status, merged_into, created_at, updated_at, rev) values (${q(p.poi_id)}, ${q(p.title)}, ${q(`{${(p.aliases || []).map(a => `"${a.replace(/"/g, '\\"')}"`).join(',')}}`)}, ${p.lat}, ${p.lon}, ${q(p.kind)}, ${q(p.region)}, ${q(p.existence)}, ${p.requires_visual_confirmation}, ${q(p.register)}, ${p.priority}, ${q(p.tier)}, ${q(p.status)}, ${q(p.merged_into)}, ${q(p.created_at)}, ${q(p.updated_at)}, ${p.rev}) on conflict (poi_id) do nothing;`)
  }
  for (const x of data.xref) {
    out.push(`insert into poi_xref (poi_id, scheme, value, active) values (${q(x.poi_id)}, ${q(x.scheme)}, ${q(x.value)}, ${x.active}) on conflict do nothing;`)
  }
  for (const f of data.facts) {
    out.push(`insert into poi_facts (fact_id, poi_id, field_key, vclass, value, statement, evidence, source_id, locator, snapshot_key, source_version, retrieved_at, sensitive, status, checks, verified_by, verified_at, supersedes, rank, created_at) values (${q(f.fact_id)}, ${q(f.poi_id)}, ${q(f.field_key)}, ${q(f.vclass)}, ${qj(f.value)}, ${q(f.statement)}, ${q(f.evidence)}, ${q(f.source_id)}, ${q(f.locator)}, ${q(f.snapshot_key)}, ${q(f.source_version)}, ${q(f.retrieved_at)}, ${f.sensitive}, ${q(f.status)}, ${qj(f.checks)}, ${q(f.verified_by)}, ${q(f.verified_at)}, ${q(f.supersedes)}, ${f.rank}, ${q(f.created_at)}) on conflict (fact_id) do nothing;`)
  }
  out.push('commit;')
  return out.join('\n') + '\n'
}

// ---- file handling ----
function loadFaaFiles(fileArg) {
  const stat = fs.statSync(fileArg)
  const texts = {}
  let zipBuf = null
  if (stat.isDirectory()) {
    for (const n of FAA_FILES) texts[n] = fs.readFileSync(path.join(fileArg, n), 'utf8')
  } else {
    zipBuf = fs.readFileSync(fileArg)
    const entries = readZipEntries(zipBuf)
    for (const n of FAA_FILES) {
      const key = [...entries.keys()].find(k => path.basename(k) === n)
      if (!key) throw new Error(`${n} not found in ${fileArg}`)
      texts[n] = entries.get(key).toString('utf8')
    }
  }
  return { texts, zipBuf }
}

function readJson(p, fallback) {
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : fallback
}

function writeJson(p, v) {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n')
}

function arg(argv, name, dflt) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : dflt
}

export async function main(argv = process.argv.slice(2)) {
  const outDir = assertUnderLocal(path.resolve(REPO_ROOT, arg(argv, '--out', '.local/poi-data')))
  const sqlOut = arg(argv, '--emit-sql', null)
  const use = arg(argv, '--use', 'public')
  const radiusMiles = Number(arg(argv, '--radius-miles', '125'))
  let fileArg = arg(argv, '--file', null)
  const url = arg(argv, '--url', null)
  if (!fileArg && url) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}. Download the zip by hand and pass --file.`)
    fileArg = path.join(LOCAL_ROOT, 'faa', 'download.zip')
    fs.mkdirSync(path.dirname(fileArg), { recursive: true })
    fs.writeFileSync(fileArg, Buffer.from(await res.arrayBuffer()))
  }
  if (!fileArg) throw new Error('Pass --file <faa zip or folder> or --url <faa zip url>')
  fileArg = path.resolve(REPO_ROOT, fileArg)

  const { texts, zipBuf } = loadFaaFiles(fileArg)
  const parsed = Object.fromEntries(FAA_FILES.map(n => [n, parseCsv(texts[n])]))
  const faa = { base: parsed['APT_BASE.csv'].rows, rwy: parsed['APT_RWY.csv'].rows, con: parsed['APT_CON.csv'].rows }
  const cycle = (faa.base[0] && faa.base[0].EFF_DATE || '').replace(/\//g, '-')

  const { ROUTE_SEA_DEN } = await import(pathToFileURL(path.join(REPO_ROOT, 'src', 'data', 'routes.js')).href)
  const waypointsJson = readJson(path.resolve(REPO_ROOT, arg(argv, '--waypoints', 'src/data/waypoints SEA DEN.json')))
  const corridor = (await import(pathToFileURL(path.join(REPO_ROOT, 'lambda', 'route-bundler', 'corridors', 'SEA-DEN.mjs')).href)).default
  const pendingFile = path.resolve(REPO_ROOT, arg(argv, '--pending', 'docs/poi-facts/pending-facts.json'))
  const pending = readJson(pendingFile, { records: [] }).records

  const existing = {
    pois: readJson(path.join(outDir, 'pois.json'), []),
    xref: readJson(path.join(outDir, 'poi_xref.json'), []),
    facts: readJson(path.join(outDir, 'poi_facts.json'), []),
  }
  const data = buildSeed({
    faa, waypointsJson, corridorWaypoints: corridor, route: ROUTE_SEA_DEN, existing, pending,
    now: new Date().toISOString(), use, radiusMiles,
  })

  writeJson(path.join(outDir, 'pois.json'), data.pois)
  writeJson(path.join(outDir, 'poi_xref.json'), data.xref)
  writeJson(path.join(outDir, 'poi_facts.json'), data.facts)
  writeJson(path.join(outDir, 'pending_facts.json'), data.pending)
  writeJson(path.join(outDir, 'review-queue.json'), data.reviewQueue)
  writeJson(path.join(outDir, 'rejected.json'), data.rejected)
  const sourcesPath = path.join(outDir, 'poi_sources.json')
  writeJson(sourcesPath, [{
    source_id: FAA_SOURCE_ID, name: 'FAA NASR Airport data', publisher: 'Federal Aviation Administration',
    url_template: 'https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/', license: 'US government public data',
    attribution: 'Federal Aviation Administration', approved: true,
    approval_ref: 'CONTENT_ARCHITECTURE.md, Verified Facts and Approved Sources, Approved sources (D1, 2026-12-01)',
  }])

  // Raw snapshot (local analog of the S3 raw snapshot) and its manifest.
  let snapshotName = null
  if (zipBuf) {
    snapshotName = `NASR-${cycle}-APT_CSV.zip`
    const dst = path.join(LOCAL_ROOT, 'faa', snapshotName)
    if (path.resolve(dst) !== fileArg) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.writeFileSync(dst, zipBuf) }
  }
  writeJson(path.join(LOCAL_ROOT, 'faa', 'snapshot-manifest.json'), {
    cycle, file: snapshotName, sha256: zipBuf ? crypto.createHash('sha256').update(zipBuf).digest('hex') : null,
    source_page: 'https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/',
    headers: Object.fromEntries(FAA_FILES.map(n => [n, parsed[n].header])),
    row_counts: Object.fromEntries(FAA_FILES.map(n => [n, parsed[n].rows.length])),
    distance_unit: DISTANCE_UNIT,
    s3_upload: 'NOT RUN. See lambda/poi-facts/README.md',
  })
  if (sqlOut) {
    const p = assertUnderLocal(path.resolve(REPO_ROOT, sqlOut))
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, emitSql(data))
  }
  writeJson(path.join(outDir, 'seed-summary.json'), data.summary)
  console.log(JSON.stringify(data.summary, null, 2))
  return data
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}
