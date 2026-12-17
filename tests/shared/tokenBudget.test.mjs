import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trimToBudget } from '../../src/shared/tokenBudget.js'

// Injected counter: one token per 3.5 characters, as in the design's estimate.
const counter = text => Math.ceil(text.length / 3.5)
const chars = n => 'x'.repeat(n)

function parts(over = {}) {
  return {
    system: chars(1575), groundingRule: chars(70),
    facts: [chars(600), chars(600), chars(600)],
    seeded: [{ role: 'user', content: chars(35) }, { role: 'assistant', content: chars(450) }],
    followUps: [
      [{ role: 'user', content: chars(175) }, { role: 'assistant', content: chars(410) }],
      [{ role: 'user', content: chars(175) }, { role: 'assistant', content: chars(410) }],
    ],
    position: [chars(105), chars(105)],
    question: chars(175),
    ...over,
  }
}

test('under budget: nothing is trimmed', () => {
  const r = trimToBudget(parts(), 5000, counter)
  assert.equal(r.fits, true)
  assert.deepEqual(r.dropped, { followUpPairs: 0, positionLines: 0, facts: 0 })
})

test('trim order at 1,200: older follow-up pair first, then position, then lowest rank facts', () => {
  const full = trimToBudget(parts(), 99999, counter).tokens
  const b1 = full - 1
  const r1 = trimToBudget(parts(), b1, counter)
  assert.deepEqual(r1.dropped, { followUpPairs: 1, positionLines: 0, facts: 0 })

  const noOlder = trimToBudget(parts({ followUps: [parts().followUps[1]] }), 99999, counter).tokens
  const r2 = trimToBudget(parts(), noOlder - 1, counter)
  assert.equal(r2.dropped.followUpPairs, 1)
  assert.equal(r2.dropped.positionLines, 1)
  assert.equal(r2.dropped.facts, 0)

  const r3 = trimToBudget(parts({ position: [] }), 1200, counter)
  assert.equal(r3.dropped.positionLines, 0)
  assert.equal(r3.fits, true)
  assert.ok(r3.tokens <= 1200)
  assert.equal(r3.dropped.followUpPairs, 1)
  assert.equal(r3.dropped.facts, 1)
  // The lowest rank fact (the last one) goes first, as a whole sentence.
  assert.deepEqual(r3.parts.facts, parts().facts.slice(0, r3.parts.facts.length))
})

test('system prompt, grounding rule, seeded pair, newest follow-up pair and question are never trimmed', () => {
  const r = trimToBudget(parts(), 10, counter)
  assert.equal(r.fits, false)
  assert.equal(r.parts.system.length, 1575)
  assert.equal(r.parts.groundingRule.length, 70)
  assert.equal(r.parts.seeded.length, 2)
  assert.equal(r.parts.followUps.length, 1)
  assert.equal(r.parts.question.length, 175)
  assert.equal(r.parts.facts.length, 0)
  assert.equal(r.parts.position.length, 0)
})
