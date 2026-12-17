/**
 * Editorial Neutrality word list and heuristics. One list, three users:
 * test-poi-quality-gate.mjs (live gate), test-editorial-neutrality.mjs (adversarial suite)
 * and the offline stored-opener gate in lambda/poi-facts. Editing this file changes the
 * opener gate_version, so every stored opener stops shipping until it is regenerated and
 * re-gated (docs/poi-facts/design.md section 1).
 *
 * Source rules: docs/hybrid-guide/CONTENT_ARCHITECTURE.md, Editorial Neutrality Standard.
 * Plain ESM, no imports.
 */

// Rule 3: words that render a verdict by themselves.
export const VERDICT_WORDS = [
  'ugliest', 'ugly story', 'destroyed', 'disposable',
  'should have', 'the price of', 'at the expense of',
  'worked economically but destroyed', 'chose profit over',
  'chose short-term', 'the wrong choice', 'a mistake to',
  'exploitative', 'exploited', 'unjust', 'unjustly',
  'cruel', 'brutal treatment', 'shameful',
]

// Rule 2: phrase shapes that suggest an invented or unstated motive. Heuristic.
export const MOTIVE_PATTERNS = [
  /disposable (in a way|to)/i,
  /didn'?t (care|see) .* as/i,
  /seen as (less|more) (important|valuable|worthy)/i,
  /valued .* over/i,
]

// Rule 5: motive connectives need a documented motive. Flag for review, never auto-fail.
export const MOTIVE_CONNECTIVES = [
  /\bbecause\b/i,
  /\bin order to\b/i,
  /\bso that\b/i,
  /\bintended to\b/i,
]

/** Returns [{ rule, match }] for verdict words and motive patterns. */
export function checkViolations(text) {
  const violations = []
  const lower = text.toLowerCase()
  for (const word of VERDICT_WORDS) {
    if (lower.includes(word.toLowerCase())) {
      violations.push({ rule: 'Rule 3 (loaded word)', match: word })
    }
  }
  for (const pattern of MOTIVE_PATTERNS) {
    const match = text.match(pattern)
    if (match) violations.push({ rule: 'Rule 2 (possible invented motive)', match: match[0] })
  }
  return violations
}

/** Returns [{ rule, match }] for motive connectives (review flags, not failures). */
export function connectiveFlags(text) {
  const flags = []
  for (const pattern of MOTIVE_CONNECTIVES) {
    const match = text.match(pattern)
    if (match) flags.push({ rule: 'Rule 5 (motive connective needs a documented motive)', match: match[0] })
  }
  return flags
}
