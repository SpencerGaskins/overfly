/**
 * On-device prompt budget trimming (docs/poi-facts/design.md, On-device prompt and context).
 * Trim order when over budget: older follow-up pairs, then position lines, then the lowest
 * rank facts as whole sentences. The system prompt, the grounding rule, the seeded pair,
 * the most recent follow-up pair and the current question are never trimmed.
 *
 * parts: {
 *   system: string, groundingRule: string,
 *   facts: string[]            highest rank first,
 *   seeded: {role, content}[]  the opening user turn and the opener,
 *   followUps: {role, content}[][]  pairs, oldest first,
 *   position: string[]         position and POI lines,
 *   question: string,
 * }
 * counter(text) returns a token count. Returns { fits, tokens, parts, dropped }.
 */
export function trimToBudget(parts, budget, counter) {
  const facts = [...(parts.facts || [])]
  const followUps = [...(parts.followUps || [])]
  const position = [...(parts.position || [])]
  const seeded = parts.seeded || []
  const dropped = { followUpPairs: 0, positionLines: 0, facts: 0 }

  const total = () => {
    const msgs = [...seeded, ...followUps.flat()]
    return counter(parts.system || '') + counter(parts.groundingRule || '')
      + (facts.length ? counter(facts.join('\n')) : 0)
      + msgs.reduce((n, m) => n + counter(m.content), 0)
      + (position.length ? counter(position.join('\n')) : 0)
      + counter(parts.question || '')
  }

  while (total() > budget && followUps.length > 1) {
    followUps.shift()
    dropped.followUpPairs += 1
  }
  while (total() > budget && position.length > 0) {
    position.pop()
    dropped.positionLines += 1
  }
  while (total() > budget && facts.length > 0) {
    facts.pop()
    dropped.facts += 1
  }
  const tokens = total()
  return {
    fits: tokens <= budget,
    tokens,
    parts: { ...parts, facts, followUps, position },
    dropped,
  }
}
