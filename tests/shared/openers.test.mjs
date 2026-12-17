import { test } from 'node:test'
import assert from 'node:assert/strict'
import { selectOpener } from '../../src/shared/openers.js'

const all = [
  { slot: 'std', t: 'STD' }, { slot: 'anxious', t: 'ANX' }, { slot: 'left', t: 'LEFT' }, { slot: 'right', t: 'RIGHT' },
]

test('variant precedence: anxious profile, then seat side, then std', () => {
  assert.equal(selectOpener(all, { profile: 'anxious', seatSide: 'A' }), 'ANX')
  assert.equal(selectOpener(all, { profile: 'avoidant', seatSide: 'B' }), 'ANX')
  assert.equal(selectOpener(all, { profile: 'calm', seatSide: 'A' }), 'LEFT')
  assert.equal(selectOpener(all, { profile: 'aware', seatSide: 'B' }), 'RIGHT')
  assert.equal(selectOpener(all, { profile: 'calm' }), 'STD')
})

test('missing slots fall through to std; no openers gives null', () => {
  const onlyStd = [{ slot: 'std', t: 'STD' }]
  assert.equal(selectOpener(onlyStd, { profile: 'anxious', seatSide: 'A' }), 'STD')
  assert.equal(selectOpener([], { profile: 'anxious' }), null)
  assert.equal(selectOpener(undefined, {}), null)
  assert.equal(selectOpener([{ slot: 'left', t: 'LEFT' }], { profile: 'calm' }), null)
})
