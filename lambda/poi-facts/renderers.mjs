/**
 * Fact renderers: typed V1 value -> one sentence. Pure and versioned.
 * docs/poi-facts/design.md section 2. Bump RENDERER_VERSION on any template change; it
 * is part of gate_version, so every stored opener is regenerated.
 */
export const RENDERER_VERSION = 'r1'
export const MAX_FACT_CHARS = 112

// Phrases the guide's cleanReply filter would strip. A fact must not contain them.
const BANNED_PHRASES = [/\balways\b/i, /\bwould have\b/i, /\bmust have\b/i, /\bthe kind of\b/i, /\bthe sort of\b/i]

export function assertFactText(text) {
  if (typeof text !== 'string' || text.length < 1) throw new Error('Fact text is empty')
  if (text.length > MAX_FACT_CHARS) throw new Error(`Fact text is ${text.length} chars, limit ${MAX_FACT_CHARS}: ${text}`)
  if (/[\u2013\u2014]/.test(text)) throw new Error(`Fact text contains an em or en dash: ${text}`)
  if (/[^\x20-\x7e]/.test(text)) throw new Error(`Fact text has a non-ASCII character: ${text}`)
  for (const rx of BANNED_PHRASES) if (rx.test(text)) throw new Error(`Fact text has a banned phrase ${rx}: ${text}`)
  return text
}

const fmt = n => Number(n).toLocaleString('en-US')
const plural = (n, one, many) => (n === 1 ? one : many)

const SURFACE_WORD = {
  ASPH: 'asphalt', CONC: 'concrete', TURF: 'turf', GRVL: 'gravel', DIRT: 'dirt', SAND: 'sand',
  WATER: 'water', GRASS: 'grass', SOD: 'sod', SNOW: 'snow', ICE: 'ice',
}
const DIRECTION_WORD = {
  N: 'north', NE: 'northeast', E: 'east', SE: 'southeast', S: 'south', SW: 'southwest', W: 'west', NW: 'northwest',
}
const ADMIN_UNIT = { LA: 'Parish', AK: 'Borough' }

export function surfaceWord(code) {
  if (!code) return null
  return SURFACE_WORD[String(code).split('-')[0].toUpperCase()] || null
}
export function directionWord(code) {
  return DIRECTION_WORD[String(code || '').toUpperCase()] || null
}
export function adminUnit(stateCode) {
  return ADMIN_UNIT[stateCode] || 'County'
}

/**
 * value shapes (all V1, source faa_nasr):
 *   faa.lid       { lid, name }
 *   faa.owner     { name }
 *   faa.runway    { id, surface, length_ft, count }   longest runway; count of runways
 *   faa.elevation { ft }
 *   faa.nearest   { nm, dir, place, county, state, state_code }
 */
export function renderFact(fieldKey, value) {
  let text
  switch (fieldKey) {
    case 'faa.lid':
      text = `The FAA identifier for ${value.name} is ${value.lid}.`
      break
    case 'faa.owner':
      text = `The airport is owned by the ${value.name}.`
      break
    case 'faa.runway': {
      const surface = surfaceWord(value.surface)
      if (value.count === 1) {
        text = `It has one ${surface ? surface + ' ' : ''}runway, ${value.id}, that is ${fmt(value.length_ft)} feet long.`
      } else if (surface) {
        text = `Its longest runway, ${value.id}, is ${surface} and ${fmt(value.length_ft)} feet long.`
      } else {
        text = `Its longest runway, ${value.id}, is ${fmt(value.length_ft)} feet long.`
      }
      break
    }
    case 'faa.elevation':
      text = `The field elevation is ${fmt(value.ft)} feet.`
      break
    case 'faa.nearest': {
      const dir = directionWord(value.dir)
      text = `It lies about ${value.nm} nautical ${plural(value.nm, 'mile', 'miles')} ${dir} of ${value.place}, in ${value.county} ${adminUnit(value.state_code)}, ${value.state}.`
      break
    }
    default:
      throw new Error(`No renderer for field_key ${fieldKey}`)
  }
  return assertFactText(text)
}

/** Order in which a POI's facts rank (lower ships first). */
export const FIELD_RANK = { 'faa.lid': 1, 'faa.owner': 2, 'faa.runway': 3, 'faa.elevation': 4, 'faa.nearest': 5 }

/** FAA owner names are upper case with spaced initials ("U S FOREST SERVICE"). */
export function normalizeOwnerName(raw) {
  const small = new Set(['of', 'and', 'the', 'for', 'to', 'in'])
  const keepUpper = new Set(['FAA', 'USFS', 'BLM', 'NPS', 'LLC', 'INC', 'US', 'USA', 'II', 'III'])
  let s = String(raw || '').trim().replace(/\s+/g, ' ')
  s = s.replace(/\bU S\b/g, 'US')
  const words = s.split(' ').map((w, i) => {
    if (w === 'US') return 'U.S.'
    if (keepUpper.has(w)) return w
    const lower = w.toLowerCase()
    if (i > 0 && small.has(lower)) return lower
    return lower.replace(/(^|[-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase())
  })
  return words.join(' ')
}

/** The sentence that ships for a fact: stored statement (V2, V3) or the rendered V1 value. */
export function factText(fact) {
  return fact.statement != null ? assertFactText(fact.statement) : renderFact(fact.field_key, fact.value)
}
