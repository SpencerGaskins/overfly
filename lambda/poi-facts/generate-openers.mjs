#!/usr/bin/env node
/**
 * Opener generator and offline gate runner. docs/poi-facts/design.md section 4.
 * Reads .local/poi-data/*.json, writes .local/poi-data/poi_narrations.json. No database.
 *
 *   node lambda/poi-facts/generate-openers.mjs --poi A05 --provider fixture --fixture docs/poi-facts/fixtures/dixie-a05-openers.json
 *
 * Providers:
 *   fixture    reads opener text from a JSON file keyed by FAA id. No network.
 *   anthropic  UNRUN by the build agent. Needs ANTHROPIC_API_KEY in the environment and the
 *              model id checked against the API first. See README.md.
 *
 * Failure paths: gate 1, 2 or 4 failure gets up to 2 regenerations with the reason appended.
 * Gate 3 gets one regeneration with the unmatched words listed as words to avoid, then
 * in_review. Gate 5 and connective flags go straight to in_review. Slot std only in the slice.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { runGates } from './openerGate.mjs'
import { shippedFacts, shippedFactsHash } from './shipped.mjs'
import { factText, RENDERER_VERSION } from './renderers.mjs'
import { currentGateVersion, PROMPT_VERSION, GENERATION_MODEL } from './gateVersion.mjs'
import { REPO_ROOT, assertUnderLocal } from './storage.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const MIN_FACTS_FOR_OPENER = 3
const MAX_REGEN_GATE_1_2_4 = 2
const MAX_REGEN_GATE_3 = 1

export function buildPrompt(poi, factTexts, slot, extra = '') {
  const template = fs.readFileSync(path.join(here, 'prompts', `${PROMPT_VERSION}.txt`), 'utf8')
  return template
    .replace('{{title}}', poi.title).replace('{{region}}', poi.region || '').replace('{{kind}}', poi.kind)
    .replace('{{slot}}', slot).replace('{{facts}}', factTexts.map((t, i) => `${i + 1}. ${t}`).join('\n'))
    .replace('{{extra}}', extra ? `\n${extra}\n` : '')
}

export function fixtureProvider(fixture, lid) {
  return { name: 'fixture', model: 'fixture', async generate({ slot }) {
    const text = fixture[lid] && fixture[lid][slot]
    if (!text) throw new Error(`No fixture text for ${lid} slot ${slot}`)
    return { text, usage: null }
  } }
}

/** UNRUN here. Key comes from the environment only. */
export function anthropicProvider(apiKey = process.env.ANTHROPIC_API_KEY) {
  return { name: 'anthropic', model: GENERATION_MODEL, async generate({ prompt }) {
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set')
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: GENERATION_MODEL, max_tokens: 300, messages: [{ role: 'user', content: prompt }] }),
    })
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`)
    const body = await res.json()
    return { text: (body.content || []).map(c => c.text || '').join('').trim(), usage: body.usage || null }
  } }
}

/**
 * Generates one opener for one POI. Returns the narration rows to add (every attempt is its
 * own row, M1), and the rows to withdraw. ctx: { poi, shipped (fact rows), provider, gateVersion,
 * existing (narration rows), slot, now }.
 */
export async function generateForPoi({ poi, shipped, provider, gateVersion, existing = [], slot = 'std', now = new Date().toISOString() }) {
  const ids = shipped.map(f => f.fact_id)
  const hash = shippedFactsHash(ids)
  const texts = shipped.map(factText)
  if (shipped.length < MIN_FACTS_FOR_OPENER) {
    return { rows: [], withdraw: [], skipped: `fewer than ${MIN_FACTS_FOR_OPENER} shippable facts` }
  }
  const sensitive = shipped.some(f => f.sensitive)
  const priorAttempts = existing.filter(n => n.poi_id === poi.poi_id && n.slot === slot && n.facts_hash === hash && n.gate_version === gateVersion)
  let attempt = priorAttempts.reduce((m, n) => Math.max(m, n.attempt), 0)
  const rows = []
  let extra = ''
  let regen12 = 0
  let regen3 = 0
  let last = null
  for (;;) {
    attempt += 1
    const prompt = buildPrompt(poi, texts, slot, extra)
    const { text, usage } = await provider.generate({ prompt, poi, slot, facts: texts })
    const result = runGates({ text: text.trim(), facts: texts, title: poi.title, region: poi.region || '', kind: poi.kind, sensitive })
    const row = {
      narration_id: `n_${crypto.createHash('sha256').update(`${poi.poi_id}|${slot}|${hash}|${gateVersion}|${attempt}`).digest('hex').slice(0, 10)}`,
      poi_id: poi.poi_id, slot, text: text.trim(), facts_hash: hash, model: provider.model,
      prompt_version: PROMPT_VERSION, renderer_version: RENDERER_VERSION, gate_version: gateVersion,
      gate: result.gate, status: result.status, generated_at: now, attempt, usage: usage || null,
    }
    rows.push(row)
    last = result
    if (result.status === 'passed') break
    if (result.failedGates.length) {
      if (regen12 >= MAX_REGEN_GATE_1_2_4) break
      regen12++
      extra = `A previous attempt failed: ${JSON.stringify({ gates: result.failedGates, g1: result.gate.g1.problems, g2: { numbers: result.gate.g2.badNumbers, names: result.gate.g2.badNames }, g4: result.gate.g4.violations.map(v => v.match) })}`
      row.status = 'failed'
      continue
    }
    const g3Only = result.reviewReasons.length === 1 && result.reviewReasons[0].gate === 3
    if (g3Only && regen3 < MAX_REGEN_GATE_3) {
      regen3++
      extra = `Words to avoid because the facts do not support them: ${result.gate.g3.unmatched.join(', ')}`
      row.status = 'withdrawn'
      continue
    }
    break
  }
  // A superseded live row for this POI and slot is withdrawn when a new one will be live.
  const finalRow = rows[rows.length - 1]
  const withdraw = finalRow.status === 'passed'
    ? existing.filter(n => n.poi_id === poi.poi_id && n.slot === slot && (n.status === 'passed' || n.status === 'approved')).map(n => n.narration_id)
    : []
  return { rows, withdraw, last }
}

function arg(argv, name, dflt) {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : dflt
}

export async function main(argv = process.argv.slice(2)) {
  const dataDir = assertUnderLocal(path.resolve(REPO_ROOT, arg(argv, '--data', '.local/poi-data')))
  const read = n => JSON.parse(fs.readFileSync(path.join(dataDir, n), 'utf8'))
  const pois = read('pois.json'), facts = read('poi_facts.json'), xref = read('poi_xref.json'), sources = read('poi_sources.json')
  const narrationsPath = path.join(dataDir, 'poi_narrations.json')
  let narrations = fs.existsSync(narrationsPath) ? JSON.parse(fs.readFileSync(narrationsPath, 'utf8')) : []
  const lid = arg(argv, '--poi', null)
  const providerName = arg(argv, '--provider', 'fixture')
  let provider
  let fixture = null
  if (providerName === 'fixture') {
    fixture = JSON.parse(fs.readFileSync(path.resolve(REPO_ROOT, arg(argv, '--fixture', 'docs/poi-facts/fixtures/dixie-a05-openers.json')), 'utf8'))
  } else if (providerName === 'anthropic') provider = anthropicProvider()
  else throw new Error(`Unknown provider ${providerName}`)

  const gateVersion = currentGateVersion()
  const targets = lid
    ? pois.filter(p => xref.some(x => x.active && x.scheme === 'faa' && x.value === lid && x.poi_id === p.poi_id))
    : pois.filter(p => p.status === 'active')
  if (lid && !targets.length) throw new Error(`No POI with faa xref ${lid}`)
  const report = []
  for (const poi of targets) {
    const shipped = shippedFacts(poi.poi_id, { pois, facts, sources })
    if (shipped.length < MIN_FACTS_FOR_OPENER) continue
    const poiLid = (xref.find(x => x.poi_id === poi.poi_id && x.scheme === 'faa' && x.active) || {}).value
    const prov = provider || (fixture && poiLid && fixture[poiLid] ? fixtureProvider(fixture, poiLid) : null)
    if (!prov) { report.push({ poi: poi.title, skipped: 'no fixture text' }); continue }
    const out = await generateForPoi({ poi, shipped, provider: prov, gateVersion, existing: narrations })
    narrations = narrations.map(n => (out.withdraw.includes(n.narration_id) ? { ...n, status: 'withdrawn' } : n)).concat(out.rows)
    report.push({ poi: poi.title, attempts: out.rows.length, status: out.rows.at(-1).status, words: out.rows.at(-1).gate.g1.words })
  }
  fs.writeFileSync(narrationsPath, JSON.stringify(narrations, null, 2) + '\n')
  console.log(JSON.stringify({ gateVersion, report }, null, 2))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}
