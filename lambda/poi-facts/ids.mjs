/**
 * Id generation. docs/poi-facts/design.md section 1.
 * POI ids: fl_ + 10 Crockford base32 characters (lowercase) from a cryptographic source.
 * Fact ids: f_ + 8 hex. Derived from the fact content so a rerun of the seed keeps ids
 * (tile determinism depends on stable ids) and a changed value gets a new id.
 */
import crypto from 'node:crypto'

const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz'
export const POI_ID_RE = /^fl_[0-9a-hjkmnp-tv-z]{10}$/
export const FACT_ID_RE = /^f_[0-9a-f]{8}$/

export function newPoiId(exists = () => false) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = crypto.randomBytes(10)
    let id = 'fl_'
    for (const b of bytes) id += CROCKFORD[b & 31]
    if (!exists(id)) return id
  }
  throw new Error('Could not mint a unique POI id after 20 attempts')
}

/** Stable key order so equal values hash equally. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export function factIdFor({ poiId, fieldKey, value, sourceVersion }) {
  const h = crypto.createHash('sha256')
    .update([poiId, fieldKey, canonicalJson(value), sourceVersion || ''].join('|'))
    .digest('hex')
  return `f_${h.slice(0, 8)}`
}
