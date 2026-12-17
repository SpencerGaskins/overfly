import { extractNumbers } from './numberWords.js'

const SENTENCE_RX = /[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g

export const NO_RECORD_REPLY = "I don't have a record of that."

// Backstop for the prompt rules (LLM steering is probabilistic):
// 1. Replace em/en dashes with a comma.
// 2. Drop a trailing question sentence (canned engagement/follow-up closer),
//    but only when other sentences remain.
// Traces to CONTENT_ARCHITECTURE.md "Delivery Rules" 2 and 3.
export function cleanReply(text) {
  let out = text.replace(/\s*[\u2013\u2014]\s*/g, ', ').trim()
  // Drop sentences that refer to the POI name as a clue (banned by the prompt).
  const kept = out.match(SENTENCE_RX) || [out]
  const filtered = kept.filter(s => !/\bthe name (marks|tells|comes from|suggests|means)\b/i.test(s))
  if (filtered.length && filtered.length < kept.length) out = filtered.join('').trim()
  // Drop sentences that characterize a place by its past or character (banned by the prompt).
  const charRx = /\b(always|has been the constraint|the (sort|kind) of \w+|were carved out|would have|must have)\b/i
  const kept2 = out.match(SENTENCE_RX) || [out]
  const filtered2 = kept2.filter(s => !charRx.test(s))
  if (filtered2.length && filtered2.length < kept2.length) out = filtered2.join('').trim()
  const sentences = out.match(SENTENCE_RX) || [out]
  if (sentences.length > 1 && /\?["')\]]*\s*$/.test(sentences[sentences.length - 1])) {
    out = sentences.slice(0, -1).join('').trim()
  }
  return out
}

/**
 * Facts mode only. Removes every sentence holding a number outside the allowed set.
 * Returns the no-record sentence when nothing is left.
 * @param {string} reply
 * @param {Iterable<number>} allowedNumbers
 */
export function dropUngroundedNumberSentences(reply, allowedNumbers) {
  const allowed = new Set(allowedNumbers)
  const sentences = reply.match(SENTENCE_RX) || [reply]
  const kept = sentences.filter(s => extractNumbers(s).every(n => allowed.has(n)))
  if (kept.length === sentences.length) return reply
  const out = kept.join('').trim()
  return out || NO_RECORD_REPLY
}
