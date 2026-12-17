/**
 * Picks the stored opener to show (docs/poi-facts/design.md section 4, Variants).
 * First match wins: profile anxious or avoidant and an `anxious` text exists; else the
 * seat side has a `left` or `right` text; else `std`. Returns null when none applies, so
 * the caller uses the live opening.
 * seatSide uses the app values: 'A' is the left side, anything else named is the right.
 */
export function selectOpener(openers, { profile, seatSide } = {}) {
  if (!Array.isArray(openers)) return null
  const textFor = slot => {
    const o = openers.find(x => x && x.slot === slot && typeof x.t === 'string' && x.t.trim() !== '')
    return o ? o.t : null
  }
  if (profile === 'anxious' || profile === 'avoidant') {
    const t = textFor('anxious')
    if (t) return t
  }
  const side = seatSide === 'A' || seatSide === 'left' ? 'left' : seatSide === 'B' || seatSide === 'right' ? 'right' : null
  if (side) {
    const t = textFor(side)
    if (t) return t
  }
  return textFor('std')
}
