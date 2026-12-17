#!/usr/bin/env node
/**
 * Local tile build. Reads .local/poi-data/*.json and writes tiles to a local folder only
 * (default .local/tiles). Never touches Supabase or S3. Upload is documented in README.md
 * and not run.
 *
 *   node lambda/poi-facts/build-tiles.mjs --out .local/tiles
 *
 * Exit 1 with nothing written when any tile is over a cap (no unexpired override).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildTiles, writeBuild } from './tileBuilder.mjs'
import { LocalDirStorage, REPO_ROOT, assertUnderLocal } from './storage.mjs'
import { currentGateVersion } from './gateVersion.mjs'
import { tilesForRoute } from './shared/tileMath.js'

function arg(argv, name, dflt) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : dflt
}

export async function main(argv = process.argv.slice(2)) {
  const outDir = assertUnderLocal(path.resolve(REPO_ROOT, arg(argv, '--out', '.local/tiles')))
  const dataDir = assertUnderLocal(path.resolve(REPO_ROOT, arg(argv, '--data', '.local/poi-data')))
  const read = (n, d) => (fs.existsSync(path.join(dataDir, n)) ? JSON.parse(fs.readFileSync(path.join(dataDir, n), 'utf8')) : d)
  const storage = new LocalDirStorage(outDir)
  const prior = storage.get('releases.json')
  const result = buildTiles({
    pois: read('pois.json', []), xref: read('poi_xref.json', []), facts: read('poi_facts.json', []),
    sources: read('poi_sources.json', []), narrations: read('poi_narrations.json', []),
    overrides: read('tile_overrides.json', []), gateVersion: currentGateVersion(),
    releases: prior ? JSON.parse(prior.toString('utf8')) : [], recalledFacts: read('recalled_facts.json', []),
  })
  for (const n of result.notes) console.log('note', JSON.stringify(n))
  if (!result.ok) {
    console.error('BUILD FAILED. Nothing written; the previous release stays.')
    for (const e of result.errors) console.error(JSON.stringify(e))
    process.exit(1)
  }
  writeBuild(storage, result)

  const { ROUTE_SEA_DEN } = await import(pathToFileURL(path.join(REPO_ROOT, 'src', 'data', 'routes.js')).href)
  const routeTiles = tilesForRoute(ROUTE_SEA_DEN, 125)
  const built = new Map(result.tiles.map(t => [t.tile_id, t]))
  const inRoute = routeTiles.filter(t => built.has(t))
  const gz = inRoute.reduce((s, t) => s + built.get(t).bytes_gz, 0)
  const lines = result.tiles.map(t => `${t.tile_id}  v${t.version}${t.changed ? ' (new)' : ''}  pois ${t.poi_count}  raw ${t.bytes_raw}  gzip ${t.bytes_gz}  ratio ${(t.bytes_raw / t.bytes_gz).toFixed(2)}  ~${t.per_poi_bytes} B/poi`)
  console.log(lines.join('\n'))
  console.log(JSON.stringify({
    tiles_built: result.tiles.length, new_releases: result.newReleases.length,
    route_tiles_computed: routeTiles.length, route_tiles_with_data: inRoute.length,
    route_gzip_bytes: gz, planning_figure_bytes: 900 * 1024, limit_bytes: 5 * 1024 * 1024, bundle_baseline_bytes: 125 * 1024,
    out: outDir,
  }, null, 2))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}
