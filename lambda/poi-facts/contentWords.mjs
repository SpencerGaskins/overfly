/**
 * Content-word check (gate 3, docs/poi-facts/design.md section 4). Deterministic, no NLP
 * library. Every word in an opener, after a small suffix stripper, must match a stem from
 * the facts, title, region, kind, the allowlist, or the stopword list. Unmatched words are
 * returned; the narration then goes to review. Deliberately over-sensitive.
 */
import { STOPWORDS, SCENE_NEUTRAL_WORDS } from './shared/contentWordAllowlist.js'

export function stem(word) {
  let w = word.toLowerCase()
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y'
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3)
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2)
  if (w.length > 4 && w.endsWith('ly')) return w.slice(0, -2)
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2)
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1)
  return w
}

export function words(text) {
  return (String(text).match(/[A-Za-z]+/g) || [])
}

/** Returns the distinct opener words whose stems match nothing allowed. */
export function unmatchedWords(openerText, { facts = [], title = '', region = '', kind = '' }) {
  const allowed = new Set()
  const add = list => { for (const w of list) { allowed.add(stem(w)); allowed.add(w.toLowerCase()) } }
  add(words([...facts, title, region, kind].join(' ')))
  add(STOPWORDS)
  add(SCENE_NEUTRAL_WORDS)
  const out = []
  for (const w of words(openerText)) {
    if (!allowed.has(stem(w)) && !allowed.has(w.toLowerCase()) && !out.includes(w.toLowerCase())) out.push(w.toLowerCase())
  }
  return out
}
