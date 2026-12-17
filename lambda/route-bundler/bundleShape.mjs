/**
 * Shape of a Wikipedia POI as delivered in the route bundle (D6).
 * CONTENT_ARCHITECTURE.md "Wikipedia Policy": extracts SHALL NOT be delivered in any bundle.
 * Kept separate from index.mjs because index.mjs creates a Supabase client at import.
 * Every other field (pageid, title, lat, lon, thumbnail_url, source, corridors) is kept.
 */
export function toBundleWikiPOI(poi) {
  const { extract: _extract, ...rest } = poi
  return rest
}
