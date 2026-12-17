/**
 * Offline gate for stored openers. docs/poi-facts/design.md section 4, gates 1 to 5.
 * runGates returns { status, gate, failedGates, reviewReasons }:
 *   status 'failed'     gate 1, 2 or a gate 4 violation failed (regenerate)
 *   status 'in_review'  gate 3 unmatched words, gate 4 motive connective, or gate 5 sensitive
 *   status 'passed'     every gate clean
 */
import { extractNumbers } from './shared/numberWords.js'
import { checkViolations, connectiveFlags } from './shared/neutralityWords.js'
import { unmatchedWords } from './contentWords.mjs'

export const MIN_WORDS = 25
export const MAX_WORDS = 60
export const MAX_CHARS = 450

const STOP_CAPS = new Set([
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'I',
])

export function wordCount(text) {
  return text.trim().split(/\s+/).filter(Boolean).length
}

export function gate1(text) {
  const wc = wordCount(text)
  const problems = []
  if (wc < MIN_WORDS) problems.push(`${wc} words, minimum ${MIN_WORDS}`)
  if (wc > MAX_WORDS) problems.push(`${wc} words, maximum ${MAX_WORDS}`)
  if (text.length > MAX_CHARS) problems.push(`${text.length} characters, maximum ${MAX_CHARS}`)
  if (/[\u2013\u2014]/.test(text)) problems.push('contains an em or en dash')
  if (/\?\s*$/.test(text)) problems.push('ends with a question mark')
  return { ok: problems.length === 0, words: wc, chars: text.length, problems }
}

export function gate2(text, { facts, title, region }) {
  const corpus = [...facts, title, region].join(' ')
  const lowerCorpus = corpus.toLowerCase()
  const allowedNumbers = new Set(extractNumbers(corpus))
  const badNumbers = [...new Set(extractNumbers(text).filter(n => !allowedNumbers.has(n)))]
  const badNames = []
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const tokens = sentence.trim().split(/\s+/).slice(1)
    for (const raw of tokens) {
      const t = raw.replace(/^[("']+|[.,;:!?)"']+$/g, '')
      if (!t) continue
      const hasDigit = /\d/.test(t)
      const capitalized = /^[A-Z]/.test(t)
      if (!capitalized && !hasDigit) continue
      if (STOP_CAPS.has(t)) continue
      if (/^[\d,./%-]+$/.test(t)) continue // pure numbers are checked above
      if (!lowerCorpus.includes(t.toLowerCase())) badNames.push(t)
    }
  }
  return { ok: badNumbers.length === 0 && badNames.length === 0, badNumbers, badNames: [...new Set(badNames)] }
}

export function gate3(text, ctx) {
  const unmatched = unmatchedWords(text, ctx)
  return { ok: unmatched.length === 0, unmatched }
}

export function gate4(text) {
  const violations = checkViolations(text)
  const flags = connectiveFlags(text)
  return { ok: violations.length === 0, violations, flags }
}

export function runGates({ text, facts, title, region, kind, sensitive = false }) {
  const ctx = { facts, title, region, kind }
  const g1 = gate1(text)
  const g2 = gate2(text, ctx)
  const g3 = gate3(text, ctx)
  const g4 = gate4(text)
  const g5 = { sensitive: !!sensitive }
  const failedGates = []
  if (!g1.ok) failedGates.push(1)
  if (!g2.ok) failedGates.push(2)
  if (!g4.ok) failedGates.push(4)
  const reviewReasons = []
  if (!g3.ok) reviewReasons.push({ gate: 3, unmatched: g3.unmatched })
  if (g4.flags.length) reviewReasons.push({ gate: 4, flags: g4.flags })
  if (g5.sensitive) reviewReasons.push({ gate: 5, reason: 'sensitive facts always need a human read' })
  const status = failedGates.length ? 'failed' : reviewReasons.length ? 'in_review' : 'passed'
  return { status, gate: { g1, g2, g3, g4, g5 }, failedGates, reviewReasons }
}
