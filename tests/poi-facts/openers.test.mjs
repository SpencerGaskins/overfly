import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runGates, gate1, gate2, gate3 } from '../../lambda/poi-facts/openerGate.mjs'
import { generateForPoi, buildPrompt, MIN_FACTS_FOR_OPENER } from '../../lambda/poi-facts/generate-openers.mjs'
import { unmatchedWords } from '../../lambda/poi-facts/contentWords.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..', '..')
const dixieFacts = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'poi-facts', 'fixtures', 'dixie-a05-facts.json'), 'utf8'))
const dixieOpeners = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'poi-facts', 'fixtures', 'dixie-a05-openers.json'), 'utf8'))
const ctx = { facts: dixieFacts.facts, title: 'Dixie Airport', region: 'Idaho County, Idaho', kind: 'airport' }
const words = n => Array.from({ length: n }, () => 'runway').join(' ')

test('gate 1 boundaries: 24 and 61 words fail, 25 and 60 pass, 451 chars fail, trailing question fails', () => {
  assert.equal(gate1(words(24)).ok, false)
  assert.equal(gate1(words(25)).ok, true)
  assert.equal(gate1(words(60)).ok, true)
  assert.equal(gate1(words(61)).ok, false)
  assert.equal(gate1('a'.repeat(451) + ' ' + words(24)).ok, false)
  assert.equal(gate1(words(24) + ' runway?').ok, false)
  assert.equal(gate1(words(24) + ' runway \u2014 long.').ok, false)
})

test('gate 2: catches 1933, nineteen thirty-three and an invented name; accepts 4,500 and A05', () => {
  assert.equal(gate2('The strip opened in 1933 near Dixie.', ctx).ok, false)
  assert.equal(gate2('The strip opened in nineteen thirty-three near Dixie.', ctx).ok, false)
  assert.deepEqual(gate2('The strip was cleared by Bert Pitts near Dixie.', ctx).badNames, ['Bert', 'Pitts'])
  assert.equal(gate2('The runway is 4,500 feet long and its identifier is A05 near Dixie.', ctx).ok, true)
})

test('gate 3: "resupply remote fire lookouts" is routed to review with those words listed', () => {
  const r = runGates({ text: 'Dixie Airport is owned by the U.S. Forest Service and its turf runway, 18/36, is 4,500 feet long, used to resupply remote fire lookouts near Dixie, Idaho County, Idaho.', ...ctx })
  assert.equal(r.status, 'in_review')
  for (const w of ['resupply', 'remote', 'fire']) assert.ok(r.gate.g3.unmatched.includes(w), w)
  assert.ok(r.gate.g3.unmatched.some(w => w.startsWith('lookout')))
  assert.equal(gate3('Dixie Airport sits at 5,148 feet.', ctx).ok, true)
})

test('gate 4: verdict word fails, motive connective goes to review; gate 5: sensitive goes to review', () => {
  const base = 'Dixie Airport is owned by the U.S. Forest Service and has one turf runway, 18/36, that is 4,500 feet long. The field sits at 5,148 feet near Dixie, Idaho County, Idaho'
  assert.equal(runGates({ text: base + ' and it was exploited.', ...ctx }).status, 'failed')
  const c = runGates({ text: base + ' because it lies near Dixie.', ...ctx })
  assert.equal(c.status, 'in_review')
  assert.equal(runGates({ text: base + '.', ...ctx, sensitive: true }).status, 'in_review')
})

test('the fixture opener for Dixie passes every gate, is 25 to 60 words, and uses only the five facts', () => {
  const text = dixieOpeners.A05.std
  const r = runGates({ text, ...ctx })
  assert.equal(r.status, 'passed', JSON.stringify(r.gate))
  assert.ok(r.gate.g1.words >= 25 && r.gate.g1.words <= 60)
  assert.deepEqual(unmatchedWords(text, ctx), [])
  assert.equal(/[\u2013\u2014]/.test(text), false)
  assert.equal(/Bert|Pitts|1933|lookout|Thunder|mine/i.test(text), false)
})

const poi = { poi_id: 'fl_x', title: 'Dixie Airport', region: 'Idaho County, Idaho', kind: 'airport' }
const shipped = dixieFacts.facts.map((t, i) => ({ fact_id: `f_0000000${i}`, poi_id: 'fl_x', field_key: 'x', statement: t, rank: i, sensitive: false }))
const good = dixieOpeners.A05.std
const stub = texts => { let i = 0; return { model: 'stub', async generate() { return { text: texts[Math.min(i++, texts.length - 1)] } } } }

test('generator: gate 1 failure regenerates, second attempt passes; old live row is withdrawn', async () => {
  const old = { narration_id: 'n_old', poi_id: 'fl_x', slot: 'std', status: 'passed', facts_hash: 'oldhash', gate_version: 'g', attempt: 1 }
  const out = await generateForPoi({ poi, shipped, provider: stub(['Too short.', good]), gateVersion: 'g', existing: [old] })
  assert.deepEqual(out.rows.map(r => r.status), ['failed', 'passed'])
  assert.deepEqual(out.rows.map(r => r.attempt), [1, 2])
  assert.deepEqual(out.withdraw, ['n_old'])
})

test('generator: third failing attempt on gate 1 ends as failed', async () => {
  const out = await generateForPoi({ poi, shipped, provider: stub(['Short.']), gateVersion: 'g' })
  assert.equal(out.rows.length, 3)
  assert.equal(out.rows.at(-1).status, 'failed')
  assert.deepEqual(out.withdraw, [])
})

test('generator: gate 3 gets one regeneration then in_review', async () => {
  const lookout = good.replace('The field sits at 5,148 feet.', 'The field sits at 5,148 feet and resupplies remote fire lookouts.')
  const out = await generateForPoi({ poi, shipped, provider: stub([lookout]), gateVersion: 'g' })
  assert.equal(out.rows.length, 2)
  assert.equal(out.rows.at(-1).status, 'in_review')
})

test('generator: fewer than 3 shippable facts gets no opener and no model call (M6)', async () => {
  let called = 0
  const provider = { model: 'stub', async generate() { called++; return { text: good } } }
  const out = await generateForPoi({ poi, shipped: shipped.slice(0, MIN_FACTS_FOR_OPENER - 1), provider, gateVersion: 'g' })
  assert.equal(out.rows.length, 0)
  assert.equal(called, 0)
})

test('prompt: carries the CONTENT_ARCHITECTURE delivery rules, the facts, and no dashes', () => {
  const p = buildPrompt(poi, dixieFacts.facts, 'std')
  assert.match(p, /Open with the fact itself/)
  assert.match(p, /25 to 60 words/)
  assert.match(p, /1\. The FAA identifier for Dixie Airport is A05\./)
  assert.equal(/[\u2013\u2014]/.test(p), false)
  assert.equal(/\{\{/.test(p), false)
})
