/**
 * Joins a tile record onto an app POI: copies facts (as sentences), factsHash and openers
 * only. Returns the original object when there is no record or the record has no facts,
 * so a POI without facts stays terrain-only (design O2).
 */
export function mergeTileRecord(poi, record) {
  if (!poi || !record || !Array.isArray(record.facts) || record.facts.length === 0) return poi
  if (!record.facts.every(f => f && typeof f.t === 'string')) return poi
  const out = { ...poi, facts: record.facts.map(f => f.t) }
  if (typeof record.facts_hash === 'string') out.factsHash = record.facts_hash
  else delete out.factsHash
  if (Array.isArray(record.openers) && record.openers.length > 0) out.openers = record.openers
  else delete out.openers
  return out
}


/**
 * The only POI fields that may reach a guide request. Anything else on the engine or
 * bundle object (Wikipedia extract, curated hook, divergentPaths) is dropped here.
 * CONTENT_ARCHITECTURE.md "Wikipedia Policy": extracts never reach guide-facing context.
 */
export function projectPOI(poi) {
  if (!poi || typeof poi !== 'object') return poi
  const out = {
    title: poi.title || poi.name,
    lat: poi.lat,
    lon: poi.lon,
    requiresVisualConfirmation: poi.requiresVisualConfirmation,
  }
  if (Array.isArray(poi.facts) && poi.facts.every(f => typeof f === 'string')) {
    out.facts = poi.facts
    if (typeof poi.factsHash === 'string') out.factsHash = poi.factsHash
  }
  return out
}
