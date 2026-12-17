/**
 * gate_version: first 12 hex of SHA-256 over prompt_version, renderer_version, the
 * generating model id and the byte contents of the neutrality word list and the
 * content-word allowlist. docs/poi-facts/design.md section 1.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RENDERER_VERSION } from './renderers.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
export const PROMPT_VERSION = 'opener.v1'
export const GENERATION_MODEL = 'claude-sonnet-4-6'

export function computeGateVersion({ promptVersion, rendererVersion, model, wordListBytes, allowlistBytes }) {
  const h = crypto.createHash('sha256')
  for (const part of [promptVersion, rendererVersion, model]) h.update(`${part}\n`)
  h.update(wordListBytes)
  h.update(allowlistBytes)
  return h.digest('hex').slice(0, 12)
}

/** Current value for this deployment: reads the word list files from ./shared (the package copy). */
export function currentGateVersion(sharedDir = path.join(here, 'shared')) {
  return computeGateVersion({
    promptVersion: PROMPT_VERSION,
    rendererVersion: RENDERER_VERSION,
    model: GENERATION_MODEL,
    wordListBytes: fs.readFileSync(path.join(sharedDir, 'neutralityWords.js')),
    allowlistBytes: fs.readFileSync(path.join(sharedDir, 'contentWordAllowlist.js')),
  })
}
