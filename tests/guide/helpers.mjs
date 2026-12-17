import { pathToFileURL } from 'node:url'
import path from 'node:path'

export const ROOT = path.resolve(import.meta.dirname, '..', '..')

export function loadHandlerModule(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href)
}

/**
 * Invoke a Netlify handler with a stubbed Anthropic fetch.
 * fetchStub(url, init) may return the reply text (string) or a full Response-like object.
 */
export async function invoke(handlerModule, body, { replyText = 'Stub reply.', status = 200 } = {}) {
  process.env.ANTHROPIC_API_KEY = 'test'
  const realFetch = globalThis.fetch
  let anthropicRequest = null
  globalThis.fetch = async (url, init) => {
    anthropicRequest = { url, body: JSON.parse(init.body) }
    return {
      ok: status === 200,
      status,
      text: async () => 'stub error',
      json: async () => ({ content: [{ text: replyText }], usage: { input_tokens: 1, output_tokens: 1 } }),
    }
  }
  const silence = ['info', 'warn', 'error'].map(k => [k, console[k]])
  for (const [k] of silence) console[k] = () => {}
  try {
    const res = await handlerModule.handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) })
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null, anthropicRequest }
  } finally {
    globalThis.fetch = realFetch
    for (const [k, fn] of silence) console[k] = fn
  }
}

export const DIXIE_FACTS = [
  'The airport identifier is A05.',
  'The airport is owned by the U.S. Forest Service.',
  'It has one runway, 4,500 feet long, with a turf surface.',
  'The field elevation is 5,148 feet.',
  'It lies about 3 nautical miles southwest of Dixie, in Idaho County, Idaho.',
]
