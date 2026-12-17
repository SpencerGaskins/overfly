/**
 * Word lists for the stored-opener content-word check (gate 3,
 * docs/poi-facts/design.md section 4). Plain ESM, no imports.
 *
 * STOPWORDS are function words and are skipped. SCENE_NEUTRAL_WORDS are content words
 * that add no claim about the place. Adding a word is a reviewed change: it changes the
 * opener gate_version, so every stored opener is regenerated and re-gated.
 * Entries are lowercase and already reduced to the stem the checker computes.
 */
export const STOPWORDS = [
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'yet', 'of', 'in', 'on', 'at', 'by',
  'for', 'to', 'from', 'with', 'without', 'as', 'than', 'that', 'this', 'these', 'those',
  'it', 'its', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'has', 'have', 'had',
  'there', 'their', 'which', 'who', 'what', 'where', 'when', 'one', 'only', 'also',
  'about', 'into', 'over', 'under', 'up', 'down', 'out', 'off', 'not', 'no',
]

export const SCENE_NEUTRAL_WORDS = [
  'sit', 'lie', 'stand', 'locate', 'situate', 'own', 'list', 'record', 'name',
  'near', 'nearby', 'mile', 'nautical', 'feet', 'foot', 'long', 'high', 'above',
  'sea', 'level', 'elevation', 'field', 'surface', 'runway', 'airport', 'airfield',
  'north', 'south', 'east', 'west', 'northeast', 'northwest', 'southeast', 'southwest',
  'county', 'state', 'identifier', 'federal', 'agency', 'operate', 'use',
]
