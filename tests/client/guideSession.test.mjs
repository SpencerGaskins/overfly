import { test } from 'node:test'
import assert from 'node:assert/strict'

globalThis.window = { location: { port: '' } }
const { GuideSession } = await import('../../src/services/guideService.js')

function stubFetch() {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push(JSON.parse(init.body))
    return { ok: true, json: async () => ({ content: 'reply' }) }
  }
  return calls
}

test('request context never carries extract or hook', async () => {
  const calls = stubFetch()
  const poi = { title: 'Dixie', lat: 1, lon: 2, extract: 'Bert Pitts 1933', hook: 'secret hook', divergentPaths: [1] }
  const s = new GuideSession({ poi, position: { lat: 1, lon: 2 }, corridor: 'SEA-DEN' })
  await s.ask('Tell me about Dixie.')
  s.updateContext({ poi: { ...poi, extract: 'again' } })
  await s.ask('More?')
  for (const body of calls) {
    const text = JSON.stringify(body)
    assert.doesNotMatch(text, /extract|hook|divergentPaths|Bert Pitts|secret/)
    assert.equal(body.context.poi.title, 'Dixie')
  }
  assert.equal(poi.extract, 'Bert Pitts 1933')
})

test('seed sets the opener pair, and the next ask sends three messages starting with user', async () => {
  const calls = stubFetch()
  const s = new GuideSession({ poi: { title: 'Dixie Airport', lat: 1, lon: 2 } })
  s.seed('Tell me about Dixie Airport.', 'The airport identifier is A05.')
  assert.deepEqual(s.getHistory(), [
    { role: 'user', content: 'Tell me about Dixie Airport.' },
    { role: 'assistant', content: 'The airport identifier is A05.' },
  ])
  assert.equal(s.isActive, true)
  await s.ask('Who owns it?')
  assert.equal(calls[0].messages.length, 3)
  assert.equal(calls[0].messages[0].role, 'user')
})
