import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// Executes the migrations against an in-memory Postgres. Runs only when the optional dev
// dependency @electric-sql/pglite is installed (npm i --no-save @electric-sql/pglite), and
// skips otherwise. No network, no credentials, no Supabase.
let PGlite = null
try { ({ PGlite } = await import('@electric-sql/pglite')) } catch { /* not installed */ }
const skip = PGlite ? false : 'optional dependency @electric-sql/pglite is not installed'
const here = path.dirname(fileURLToPath(import.meta.url))
const mig = name => fs.readFileSync(path.join(here, '..', '..', 'supabase', 'migrations', name), 'utf8')

async function freshDb() {
  const db = new PGlite()
  await db.exec('create role anon; create role authenticated;')
  await db.exec(mig('004_poi_facts.sql'))
  await db.exec(mig('005_poi_sources_seed.sql'))
  return db
}
const poi = (db, id, title) => db.query(
  `insert into pois (poi_id, title, lat, lon, kind) values ($1, $2, 45, -110, 'airport')`, [id, title])
const fact = (db, id, poiId, source) => db.query(
  `insert into poi_facts (fact_id, poi_id, field_key, vclass, value, source_id, locator, retrieved_at, status)
   values ($1, $2, 'k', 'V1', '"v"'::jsonb, $3, 'loc', now(), 'verified')`, [id, poiId, source])

test('an unapproved source is excluded from the shippable view', { skip }, async () => {
  const db = await freshDb()
  await db.query(`insert into poi_sources (source_id, name, approved) values ('unapproved_src', 'x', false)`)
  await poi(db, 'fl_aaaaaaaaaa', 'A')
  await fact(db, 'f_00000001', 'fl_aaaaaaaaaa', 'faa_nasr')
  await fact(db, 'f_00000002', 'fl_aaaaaaaaaa', 'unapproved_src')
  const { rows } = await db.query(`select fact_id from v_shippable_facts where poi_id = 'fl_aaaaaaaaaa'`)
  assert.deepEqual(rows.map(r => r.fact_id), ['f_00000001'])
  await db.close()
})

test('UPDATE of an immutable fact column and DELETE are rejected; status change bumps rev', { skip }, async () => {
  const db = await freshDb()
  await poi(db, 'fl_aaaaaaaaaa', 'A')
  await fact(db, 'f_00000001', 'fl_aaaaaaaaaa', 'faa_nasr')
  await assert.rejects(db.query(`update poi_facts set statement = 'changed' where fact_id = 'f_00000001'`), /append-only/)
  await assert.rejects(db.query(`update poi_facts set value = '"other"'::jsonb where fact_id = 'f_00000001'`), /append-only/)
  await assert.rejects(db.query(`delete from poi_facts where fact_id = 'f_00000001'`), /never deleted/)
  await db.query(`update poi_facts set status = 'retired' where fact_id = 'f_00000001'`)
  const { rows } = await db.query(`select rev from pois where poi_id = 'fl_aaaaaaaaaa'`)
  assert.equal(rows[0].rev, 2)
  await db.close()
})

test('a merged POI resolves: xrefs move to the survivor and the loser is marked merged', { skip }, async () => {
  const db = await freshDb()
  await poi(db, 'fl_aaaaaaaaaa', 'Loser')
  await poi(db, 'fl_bbbbbbbbbb', 'Survivor')
  await db.query(`insert into poi_xref (poi_id, scheme, value) values ('fl_aaaaaaaaaa', 'faa', 'A05')`)
  await db.query(`select merge_pois('fl_aaaaaaaaaa', 'fl_bbbbbbbbbb')`)
  const loser = (await db.query(`select status, merged_into from pois where poi_id = 'fl_aaaaaaaaaa'`)).rows[0]
  assert.deepEqual(loser, { status: 'merged', merged_into: 'fl_bbbbbbbbbb' })
  const active = (await db.query(`select poi_id from poi_xref where scheme = 'faa' and value = 'A05' and active`)).rows
  assert.deepEqual(active.map(r => r.poi_id), ['fl_bbbbbbbbbb'])
  await db.close()
})
