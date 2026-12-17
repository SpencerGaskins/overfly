import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GUIDE_RULES, DEVICE_DROPPED, DEVICE_PROMPT_CHAR_LIMIT, renderDevicePrompt } from '../../src/shared/guideRules.js'

test('every rule id is unique and has a short text and a spec reference', () => {
  const ids = GUIDE_RULES.map(r => r.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const r of GUIDE_RULES) {
    assert.ok(typeof r.short === 'string' && r.short.trim().length > 0, `${r.id} short`)
    assert.ok(typeof r.spec === 'string' && r.spec.length > 0, `${r.id} spec`)
  }
})

test('every dropped id has a reason and is not also a rule', () => {
  const ids = new Set(GUIDE_RULES.map(r => r.id))
  for (const d of DEVICE_DROPPED) {
    assert.ok(d.reason && d.reason.trim().length > 0, `${d.id} reason`)
    assert.equal(ids.has(d.id), false, `${d.id} is both carried and dropped`)
  }
})

test('the rendered device prompt fits the 1,575 character proxy and has no dashes', () => {
  const prompt = renderDevicePrompt()
  assert.ok(prompt.length <= DEVICE_PROMPT_CHAR_LIMIT, `device prompt is ${prompt.length} characters`)
  assert.equal(/[\u2013\u2014]/.test(prompt), false)
})
