import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// TEXT CHECKS ONLY. These read the SQL files; they do not execute them. Execution was checked
// separately against an in-memory local Postgres (see the G3 section of the run log).
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..', '..')
const sql004 = fs.readFileSync(path.join(root, 'supabase', 'migrations', '004_poi_facts.sql'), 'utf8')
const sql005 = fs.readFileSync(path.join(root, 'supabase', 'migrations', '005_poi_sources_seed.sql'), 'utf8')
const strip = s => s.replace(/--.*$/gm, '')

test('every created table has RLS enabled and no policy', () => {
  const tables = [...strip(sql004).matchAll(/create table if not exists (\w+)/g)].map(m => m[1])
  assert.deepEqual(tables.sort(), ['poi_facts', 'poi_gate_config', 'poi_narrations', 'poi_pipeline_runs', 'poi_sources', 'poi_xref', 'pois', 'tile_overrides', 'tile_releases'])
  for (const t of tables) assert.match(sql004, new RegExp(`alter table ${t}\\s+enable row level security`), t)
  assert.equal(/create policy/i.test(sql004), false)
})

test('M1, M3, M4 shapes: narration indexes, xref partial unique index, no old unique key', () => {
  assert.match(sql004, /poi_narrations_attempt_uq\s+on poi_narrations \(poi_id, slot, facts_hash, gate_version, attempt\)/)
  assert.match(sql004, /poi_narrations_one_live_uq\s+on poi_narrations \(poi_id, slot\) where status in \('passed', 'approved'\)/)
  assert.equal(/unique\s*\(\s*poi_id\s*,\s*slot\s*,\s*facts_hash\s*\)/i.test(strip(sql004)), false)
  assert.match(sql004, /poi_xref_active_uq on poi_xref \(scheme, value\) where active/)
  assert.match(sql004, /xref_id bigint generated always as identity primary key/)
  assert.match(sql004, /create table if not exists tile_overrides/)
  assert.match(sql004, /override_version integer/)
})

test('O6 tier, shipped functions, immutability trigger, and the slice override is absent', () => {
  assert.match(sql004, /tier\s+text not null default 'verified' check \(tier in \('premium', 'curated', 'verified'\)\)/)
  assert.match(sql004, /function shipped_fact_ids/)
  assert.match(sql004, /function shipped_facts_hash/)
  assert.match(sql004, /limit 8/)
  assert.match(sql004, /new\.locator\s+is distinct from old\.locator/)
  assert.equal(/slice_override|v_slice_facts/.test(sql004 + sql005), false)
  assert.match(sql005, /'faa_nasr'[\s\S]*true,\s*\n\s*'CONTENT_ARCHITECTURE\.md/)
})

test('migrations are labeled NOT APPLIED and contain no dash characters in comments', () => {
  assert.match(sql004, /NOT APPLIED/)
  assert.match(sql005, /NOT APPLIED/)
  assert.equal(/[\u2013\u2014]/.test(sql004 + sql005), false)
})
