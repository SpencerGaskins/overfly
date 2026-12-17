/**
 * JS reference of the SQL functions shipped_fact_ids and shipped_facts_hash, and the
 * v_shippable_narrations rule. The tile builder reads facts only through this module.
 * docs/poi-facts/design.md section 1. Pure.
 */
import crypto from 'node:crypto'

export const MAX_SHIPPED_FACTS = 8

/** Same rule as shipped_fact_ids(): verified, source approved, POI active, rank then fact_id, first 8. */
export function shippedFacts(poiId, { pois, facts, sources }) {
  const poi = pois.find(p => p.poi_id === poiId)
  if (!poi || poi.status !== 'active') return []
  const approved = new Set(sources.filter(s => s.approved).map(s => s.source_id))
  return facts
    .filter(f => f.poi_id === poiId && f.status === 'verified' && approved.has(f.source_id))
    .sort((a, b) => (a.rank - b.rank) || (a.fact_id < b.fact_id ? -1 : a.fact_id > b.fact_id ? 1 : 0))
    .slice(0, MAX_SHIPPED_FACTS)
}

export function shippedFactIds(poiId, ctx) {
  return shippedFacts(poiId, ctx).map(f => f.fact_id)
}

/** First 12 hex of SHA-256 over the ordered ids joined by a comma. Null for an empty list. */
export function shippedFactsHash(ids) {
  if (!ids.length) return null
  return crypto.createHash('sha256').update(ids.join(',')).digest('hex').slice(0, 12)
}

/** Narrations that may ship for one POI: passed or approved, current hash, current gate version. */
export function shippableNarrations(narrations, poiId, hash, gateVersion) {
  if (!hash) return []
  return narrations.filter(n =>
    n.poi_id === poiId &&
    (n.status === 'passed' || n.status === 'approved') &&
    n.facts_hash === hash &&
    n.gate_version === gateVersion)
}
