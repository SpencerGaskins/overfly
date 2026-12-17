/**
 * Number extraction for the numeric grounding filter (facts mode only).
 *
 * extractNumbers(text) returns the integers a passenger would read in the text:
 * digit strings (commas removed) and cardinal number words two and above, including
 * compound and scale forms ("forty-five hundred" 4500, "nineteen thirty-three" 1933,
 * "twelve thousand" 12000, "a hundred" 100).
 *
 * Ignored: standalone "one", ordinals ("first", "3rd", "thirty-third"), vague
 * quantities ("a couple", "a few", "several"), and the values 0 and 1.
 * See docs/poi-facts/design.md section 8.
 */

const UNITS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
}
const TENS = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const SCALES = { hundred: 100, thousand: 1000, million: 1000000 }
const ORDINAL = 'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth'
const TENS_ORDINAL_RX = new RegExp(`\\b(?:${Object.keys(TENS).join('|')})[-\\s](?:${ORDINAL})\\b`, 'gi')

function wordValue(token) {
  if (token in UNITS) return UNITS[token]
  if (token in TENS) return TENS[token]
  return null
}

// Parse one run of consecutive number words into a single value.
function parseRun(tokens) {
  let total = 0
  let current = 0
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t === 'a') { current = 1; continue }
    if (t in SCALES) {
      const scale = SCALES[t]
      if (scale === 100) {
        current = (current || 1) * 100
      } else {
        total += (current || 1) * scale
        current = 0
      }
      continue
    }
    const v = wordValue(t)
    if (current === 0) { current = v; continue }
    const addable = v < 10
      ? (current % 10 === 0 && current !== 10)
      : (current >= 100 && current % 100 === 0)
    // "twenty one", "one hundred five", "one hundred twenty" add; "nineteen thirty three"
    // is a spoken year: 19 then 33 reads as 1933.
    current = addable ? current + v : current * 100 + v
  }
  return total + current
}

export function extractNumbers(text) {
  if (typeof text !== 'string' || !text) return []
  const found = []

  const stripped = text.replace(/\b\d+(?:st|nd|rd|th)\b/gi, ' ').replace(TENS_ORDINAL_RX, ' ')

  const digits = stripped.replace(/(?<=\d),(?=\d{3})/g, '')
  for (const m of digits.match(/\d+/g) || []) found.push(parseInt(m, 10))

  const words = stripped.toLowerCase().replace(/-/g, ' ').match(/[a-z]+/g) || []
  let run = []
  const flush = () => {
    if (run.length) {
      const hasNumber = run.some(t => wordValue(t) !== null || t in SCALES)
      if (hasNumber) found.push(parseRun(run.filter((t, i) => t !== 'a' || (run[i + 1] in SCALES))))
    }
    run = []
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const isNum = wordValue(w) !== null || w in SCALES
    const isA = w === 'a' && words[i + 1] in SCALES
    if (isNum || isA) run.push(w)
    else flush()
  }
  flush()

  return found.filter(n => Number.isFinite(n) && n > 1)
}
