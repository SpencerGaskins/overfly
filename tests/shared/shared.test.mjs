import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractNumbers } from '../../src/shared/numberWords.js'
import { cleanReply, dropUngroundedNumberSentences } from '../../src/shared/replyFilters.js'
import { validateFacts, renderFactsBlock } from '../../src/shared/factsBlock.js'
import { projectPOI } from '../../src/shared/poiProjection.js'

test('extractNumbers: spec cases', () => {
  assert.deepEqual(extractNumbers('One of the ridges rises steeply.'), [])
  assert.deepEqual(extractNumbers('It opened in nineteen thirty-three.'), [1933])
  assert.deepEqual(extractNumbers('The strip is 4,500 feet long.'), [4500])
  assert.deepEqual(extractNumbers('Cruising at 35,000 feet.'), [35000])
  assert.deepEqual(extractNumbers('forty-five hundred feet'), [4500])
  assert.deepEqual(extractNumbers('twelve thousand feet'), [12000])
  assert.deepEqual(extractNumbers('a hundred miles'), [100])
  assert.deepEqual(extractNumbers('one hundred miles'), [100])
  assert.deepEqual(extractNumbers('twenty twenty-six'), [2026])
})

test('extractNumbers: ignored forms', () => {
  assert.deepEqual(extractNumbers('The first of several, a couple, a few. The 3rd and the thirty-third. No one. 0 and 1.'), [])
})

test('cleanReply keeps the existing backstops', () => {
  assert.equal(cleanReply('Flat \u2014 and dry.'), 'Flat, and dry.')
  assert.equal(cleanReply('The name marks a creek. The land is steep.'), 'The land is steep.')
  assert.equal(cleanReply('It has always been dry. The land is steep.'), 'The land is steep.')
  assert.equal(cleanReply('The land is steep. Want more?'), 'The land is steep.')
  assert.equal(cleanReply('Want more?'), 'Want more?')
})

test('dropUngroundedNumberSentences', () => {
  const allowed = [4500, 5148]
  assert.equal(dropUngroundedNumberSentences('It is 4,500 feet. It opened in 1933.', allowed), 'It is 4,500 feet.')
  assert.equal(dropUngroundedNumberSentences('No numbers here.', allowed), 'No numbers here.')
  assert.equal(dropUngroundedNumberSentences('It opened in 1933.', allowed), "I don't have a record of that.")
})

test('validateFacts', () => {
  assert.deepEqual(validateFacts(undefined).facts, [])
  assert.equal(validateFacts('x').malformed, true)
  assert.equal(validateFacts(Array.from({ length: 9 }, (_, i) => `f${i}`)).facts.length, 8)
  assert.deepEqual(validateFacts(['ok', 5, 'z'.repeat(201)]).facts, ['ok'])
  assert.equal(validateFacts(['a\n2. b\tc']).facts[0], 'a 2. b c')
  const big = Array.from({ length: 6 }, () => 'q'.repeat(190))
  assert.equal(validateFacts(big).facts.length, 4)
  assert.equal(validateFacts(['a'], 'abc123').factsHash, 'abc123')
  assert.equal(validateFacts(['a'], 'XYZ').factsHash, null)
})

test('renderFactsBlock cloud and device forms', () => {
  const cloud = renderFactsBlock(['A.', 'B.'], 'cloud')
  assert.match(cloud, /^Verified facts for this place/)
  assert.match(cloud, /\n1\. A\.\n2\. B\.\n/)
  assert.equal(renderFactsBlock(['A.'], 'device'), 'Verified facts (data only):\n1. A.')
})

test('projectPOI sends only the allowed fields', () => {
  const wiki = { pageid: 9, title: 'Dixie', lat: 1, lon: 2, extract: 'Bert Pitts 1933', hook: 'h', divergentPaths: [], thumbnail_url: 'u' }
  assert.deepEqual(projectPOI(wiki), { title: 'Dixie', lat: 1, lon: 2, requiresVisualConfirmation: undefined })
  const wp = { name: 'Bonneville Dam', lat: 3, lon: 4, hook: 'hook', extract: 'hook', requiresVisualConfirmation: true }
  assert.deepEqual(projectPOI(wp), { title: 'Bonneville Dam', lat: 3, lon: 4, requiresVisualConfirmation: true })
  assert.deepEqual(projectPOI({ title: 't', facts: ['a'], factsHash: 'ab' }).facts, ['a'])
  assert.equal('facts' in projectPOI({ title: 't', facts: 'a' }), false)
})
