/**
 * Slippy-map tile math at a fixed zoom (docs/poi-facts/design.md section 5).
 * Plain ESM, no imports.
 */
export const TILE_ZOOM = 7
const MILES_PER_DEG_LAT = 69.0
const MAX_LAT = 85.0511

export function pointToTile(lat, lon, z = TILE_ZOOM) {
  const n = 2 ** z
  const clampedLat = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))
  const rad = (clampedLat * Math.PI) / 180
  let x = Math.floor(((lon + 180) / 360) * n)
  let y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)
  x = Math.max(0, Math.min(n - 1, x))
  y = Math.max(0, Math.min(n - 1, y))
  return { z, x, y, id: `${z}/${x}/${y}` }
}

export function tileCenter(x, y, z = TILE_ZOOM) {
  const n = 2 ** z
  const lon = ((x + 0.5) / n) * 360 - 180
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI
  return { lat, lon }
}

export function isValidTileId(id) {
  return typeof id === 'string' && /^7\/\d{1,3}\/\d{1,3}$/.test(id)
}

/**
 * Tiles touched by a route buffered by radiusMiles. For each segment, the lat/lon
 * bounding box is expanded by the radius and every tile in it is enumerated. This can
 * include a few tiles a diagonal segment does not touch; it never misses one.
 * points: [[lat, lon], ...]. Returns sorted unique tile ids.
 */
export function tilesForRoute(points, radiusMiles, z = TILE_ZOOM) {
  const ids = new Set()
  if (!Array.isArray(points) || points.length === 0) return []
  const segments = points.length === 1 ? [[points[0], points[0]]] : points.slice(1).map((p, i) => [points[i], p])
  for (const [a, b] of segments) {
    const minLat = Math.min(a[0], b[0])
    const maxLat = Math.max(a[0], b[0])
    const worstLat = Math.min(89, Math.max(Math.abs(minLat), Math.abs(maxLat)) + radiusMiles / MILES_PER_DEG_LAT)
    const dLat = radiusMiles / MILES_PER_DEG_LAT
    const dLon = radiusMiles / (MILES_PER_DEG_LAT * Math.cos((worstLat * Math.PI) / 180))
    const sw = pointToTile(minLat - dLat, Math.min(a[1], b[1]) - dLon, z)
    const ne = pointToTile(maxLat + dLat, Math.max(a[1], b[1]) + dLon, z)
    // Tile y grows southward, so the northeast corner has the smaller y.
    for (let x = sw.x; x <= ne.x; x++) {
      for (let y = ne.y; y <= sw.y; y++) ids.add(`${z}/${x}/${y}`)
    }
  }
  return [...ids].sort((p, q) => {
    const [, px, py] = p.split('/').map(Number)
    const [, qx, qy] = q.split('/').map(Number)
    return px - qx || py - qy
  })
}
