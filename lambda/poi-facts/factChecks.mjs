/**
 * V1 checks: per-field range checks and the batch diff check.
 * docs/poi-facts/design.md section 3. Pure.
 */
export const RANGES = {
  elevation_ft: [-300, 20500],
  runway_length_ft: [100, 20000],
  // Release 1 bounds: the US including Alaska, Hawaii and territories.
  lat: [17, 72],
  lon: [-180, -60],
  distance_nm: [1, 99],
}

const within = (n, [lo, hi]) => Number.isFinite(n) && n >= lo && n <= hi

/** Returns { ok, reasons[] } for one V1 field value. */
export function checkV1(fieldKey, value) {
  const reasons = []
  switch (fieldKey) {
    case 'faa.lid':
      if (!/^[A-Z0-9]{2,4}$/.test(value.lid || '')) reasons.push(`bad identifier ${value.lid}`)
      break
    case 'faa.owner':
      if (!value.name || value.name.length < 2) reasons.push('empty owner')
      break
    case 'faa.runway':
      if (!within(value.length_ft, RANGES.runway_length_ft)) reasons.push(`runway length ${value.length_ft} out of range`)
      if (!value.id) reasons.push('runway id missing')
      break
    case 'faa.elevation':
      if (!within(value.ft, RANGES.elevation_ft)) reasons.push(`elevation ${value.ft} out of range`)
      break
    case 'faa.nearest':
      if (!within(value.nm, RANGES.distance_nm)) reasons.push(`distance ${value.nm} out of range`)
      if (!value.place || !value.dir) reasons.push('place or direction missing')
      break
    default:
      reasons.push(`unknown field ${fieldKey}`)
  }
  return { ok: reasons.length === 0, reasons }
}

export function checkLatLon(lat, lon) {
  return within(lat, RANGES.lat) && within(lon, RANGES.lon)
}

/**
 * Diff check against the previous import. prev and next map `${poiKey}|${fieldKey}` to a
 * canonical value string. A field in which more than 5 percent of the shared rows changed
 * aborts the batch for review (usually a source format change).
 */
export function diffBatch(prev, next, threshold = 0.05) {
  const perField = new Map()
  for (const [key, val] of next) {
    if (!prev.has(key)) continue
    const field = key.split('|')[1]
    const e = perField.get(field) || { shared: 0, changed: 0 }
    e.shared += 1
    if (prev.get(key) !== val) e.changed += 1
    perField.set(field, e)
  }
  const flagged = []
  for (const [field, e] of perField) {
    if (e.shared > 0 && e.changed / e.shared > threshold) flagged.push({ field, ...e })
  }
  return { abort: flagged.length > 0, flagged }
}
