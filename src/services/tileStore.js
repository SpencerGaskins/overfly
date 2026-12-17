/**
 * Client tile store (docs/poi-facts/design.md sections 6 and 7).
 *
 * prepareRoute(routePoints) syncs the tiles a route needs, verifies them, applies recalls
 * and the stale cache rule, and returns a report. lookup, byXref and listFactPOIs read the
 * tiles loaded by the last prepareRoute. Failures only console.warn and never throw, so
 * every failure degrades to terrain-only for the affected POIs.
 *
 * Storage interface (tileStorage.js): async get(key), put(key, value), delete(key).
 * Keys: 'meta' and 'tile:<z/x/y>'.
 */
import { tilesForRoute, isValidTileId } from '../shared/tileMath.js'
import { MemoryStorage } from './tileStorage.js'

export const SUPPORTED_SCHEMA = 1
export const ROUTE_RADIUS_MILES = 125
export const DEFAULT_MAX_AGE_DAYS = 180
export const FETCH_TIMEOUT_MS = 10000
export const FETCH_RETRIES = 2
export const CAP_BYTES = 100 * 1024 * 1024
export const TARGET_BYTES = 50 * 1024 * 1024

const DAY_MS = 86400000
const HASH_RE = /^[0-9a-f]{64}$/

function warn(...args) {
  console.warn('[tileStore]', ...args)
}

async function sha256Hex(bytes) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle
  if (!subtle) throw new Error('crypto.subtle unavailable (needs https or localhost)')
  const digest = await subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** Browsers decode Content-Encoding themselves. Raw gzip bytes (no header handling) are decoded here. */
async function maybeGunzip(bytes) {
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  }
  return bytes
}

function parseTile(text, tileId) {
  const body = JSON.parse(text)
  if (!body || typeof body !== 'object' || !Number.isInteger(body.schema)) throw new Error('bad tile shape')
  if (body.schema > SUPPORTED_SCHEMA) throw new Error(`unsupported tile schema ${body.schema}`)
  if (body.tile !== tileId || !Array.isArray(body.pois)) throw new Error('tile id or pois mismatch')
  return body
}

function validIndex(index) {
  return !!index && typeof index === 'object' && Number.isInteger(index.schema)
    && index.schema <= SUPPORTED_SCHEMA
    && (index.min_client_schema === undefined || index.min_client_schema <= SUPPORTED_SCHEMA)
    && Array.isArray(index.recalled_facts)
}

/** Drops recalled facts. A POI that lost a fact loses every opener (built from the whole list). */
function applyRecalls(pois, recalled) {
  if (recalled.size === 0) return pois
  return pois.map(p => {
    if (!Array.isArray(p.facts) || !p.facts.some(f => recalled.has(f.id))) return p
    const rest = { ...p }
    delete rest.openers
    return { ...rest, facts: p.facts.filter(f => !recalled.has(f.id)), facts_hash: null }
  })
}

export function createTileStore({
  baseUrl = '/__local_tiles',
  storage = new MemoryStorage(),
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
  radiusMiles = ROUTE_RADIUS_MILES,
} = {}) {
  const base = baseUrl.replace(/\/+$/, '')
  let persistent = true
  let meta = null // { tiles: { id: { hash, bytes, revalidatedAt, lastUsed } }, recalled: [], maxAgeDays }
  let pois = new Map() // poi id -> record
  let xrefIndex = new Map()

  async function loadMeta() {
    if (meta) return
    let stored = null
    try {
      stored = await storage.get('meta')
    } catch (e) {
      persistent = false
      warn('storage unavailable, holding tiles in memory only', e.message)
    }
    meta = stored && stored.tiles ? stored : { tiles: {}, recalled: [], maxAgeDays: DEFAULT_MAX_AGE_DAYS }
  }

  async function saveMeta() {
    if (!persistent) return
    try {
      await storage.put('meta', meta)
    } catch (e) {
      persistent = false
      warn('storage write failed, holding tiles in memory only', e.message)
    }
  }

  async function dropTile(tileId) {
    delete meta.tiles[tileId]
    tileMemory.delete(tileId)
    if (!persistent) return
    try { await storage.delete(`tile:${tileId}`) } catch (e) { warn('delete failed', tileId, e.message) }
  }

  /** Evicts least recently used tiles (never one in `keep`) until total bytes are at or under `target`. */
  async function evictLru(target, keep) {
    const total = () => Object.values(meta.tiles).reduce((n, t) => n + (t.bytes || 0), 0)
    const order = Object.entries(meta.tiles).filter(([id]) => !keep.has(id)).sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    for (const [id] of order) {
      if (total() <= target) break
      await dropTile(id)
    }
  }

  async function storeTile(tileId, text, hash, keep) {
    const bytes = text.length
    const entry = { hash, bytes, revalidatedAt: now(), lastUsed: now() }
    if (persistent) {
      try {
        await storage.put(`tile:${tileId}`, text)
      } catch (e) {
        warn('tile write failed, evicting least recently used once', e.message)
        await evictLru(Math.max(0, TARGET_BYTES - bytes), keep)
        try {
          await storage.put(`tile:${tileId}`, text)
        } catch (e2) {
          persistent = false
          warn('tile write failed again, holding tiles in memory only', e2.message)
        }
      }
    }
    meta.tiles[tileId] = entry
    tileMemory.set(tileId, text)
    if (persistent) {
      const total = Object.values(meta.tiles).reduce((n, t) => n + (t.bytes || 0), 0)
      if (total > CAP_BYTES) await evictLru(TARGET_BYTES, keep)
    }
  }

  async function fetchBytes(url) {
    for (let attempt = 0; attempt <= FETCH_RETRIES; attempt++) {
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null
      const timer = ctrl ? setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS) : null
      try {
        const res = await fetchImpl(url, ctrl ? { signal: ctrl.signal } : undefined)
        if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'none'}`)
        return new Uint8Array(await res.arrayBuffer())
      } catch (e) {
        if (attempt === FETCH_RETRIES) warn('fetch failed', url, e.message)
      } finally {
        if (timer) clearTimeout(timer)
      }
    }
    return null
  }

  async function fetchJson(path) {
    const bytes = await fetchBytes(`${base}/${path}`)
    if (!bytes) return null
    try {
      return JSON.parse(new TextDecoder().decode(await maybeGunzip(bytes)))
    } catch (e) {
      warn('bad json', path, e.message)
      return null
    }
  }

  /** Downloads one tile and verifies the SHA-256 of the decoded body. One refetch on mismatch. */
  async function downloadTile(tileId, entry) {
    const [, x, y] = tileId.split('/')
    const url = `${base}/v1/7/${x}/${y}.${entry.hash.slice(0, 12)}.json`
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await fetchBytes(url)
      if (!raw) return null
      try {
        const bytes = await maybeGunzip(raw)
        if ((await sha256Hex(bytes)) !== entry.hash) {
          warn('hash mismatch', tileId, attempt === 0 ? '(refetching once)' : '(dropped)')
          continue
        }
        const text = new TextDecoder().decode(bytes)
        parseTile(text, tileId)
        return { text, rawBytes: raw.length }
      } catch (e) {
        warn('tile rejected', tileId, e.message)
        if (/schema/.test(e.message)) return null
      }
    }
    return null
  }

  async function sync(needed, report) {
    const index = await fetchJson('index.json')
    if (!validIndex(index)) {
      report.offline = true
      if (index) warn('index rejected')
      return
    }
    meta.recalled = index.recalled_facts.filter(id => typeof id === 'string')
    meta.maxAgeDays = Number.isFinite(index.max_age_days) && index.max_age_days > 0 ? index.max_age_days : DEFAULT_MAX_AGE_DAYS

    const entries = new Map()
    const failedParents = new Set()
    const parents = new Set(needed.map(id => {
      const [, x, y] = id.split('/').map(Number)
      return `manifest/4/${x >> 3}/${y >> 3}.json`
    }))
    for (const path of parents) {
      const m = await fetchJson(path)
      if (!m || !Number.isInteger(m.schema) || m.schema > SUPPORTED_SCHEMA || !Array.isArray(m.tiles)) {
        failedParents.add(path)
        continue
      }
      for (const e of m.tiles) {
        if (e && isValidTileId(e.tile) && typeof e.hash === 'string' && HASH_RE.test(e.hash)) entries.set(e.tile, e)
      }
    }

    const keep = new Set(needed)
    for (const tileId of needed) {
      const [, x, y] = tileId.split('/').map(Number)
      if (failedParents.has(`manifest/4/${x >> 3}/${y >> 3}.json`)) continue
      const entry = entries.get(tileId)
      if (!entry) continue // no tile published for this cell
      const cached = meta.tiles[tileId]
      if (cached && cached.hash === entry.hash) {
        cached.revalidatedAt = now()
        continue
      }
      const got = await downloadTile(tileId, entry)
      if (!got) {
        report.missing.push(tileId)
        continue
      }
      await storeTile(tileId, got.text, entry.hash, keep)
      report.downloaded += 1
      report.bytes += got.rawBytes
    }

    // Stale cache rule: discard tiles not revalidated within max_age_days.
    for (const [id, t] of Object.entries(meta.tiles)) {
      if (now() - t.revalidatedAt > meta.maxAgeDays * DAY_MS) {
        await dropTile(id)
        report.discarded += 1
      }
    }
  }

  async function loadNeeded(needed) {
    const recalled = new Set(meta.recalled || [])
    const maxAge = (meta.maxAgeDays || DEFAULT_MAX_AGE_DAYS) * DAY_MS
    const nextPois = new Map()
    const nextXref = new Map()
    for (const tileId of needed) {
      const m = meta.tiles[tileId]
      if (!m) continue
      // Offline with a cache older than max_age_days: facts are unavailable (terrain only).
      if (now() - m.revalidatedAt > maxAge) continue
      let text = null
      try {
        text = await storage.get(`tile:${tileId}`)
      } catch (e) {
        warn('tile read failed', tileId, e.message)
      }
      if (typeof text !== 'string') {
        const held = tileMemory.get(tileId)
        if (!held) {
          await dropTile(tileId) // body lost, refetch on the next sync
          continue
        }
        text = held
      }
      let body
      try {
        body = parseTile(text, tileId)
      } catch (e) {
        warn('tile discarded', tileId, e.message)
        await dropTile(tileId)
        continue
      }
      tileMemory.set(tileId, text)
      m.lastUsed = now()
      for (const poi of applyRecalls(body.pois, recalled)) {
        nextPois.set(poi.id, poi)
        for (const [scheme, value] of Object.entries(poi.xref || {})) nextXref.set(`${scheme}\u0000${String(value)}`, poi)
      }
    }
    pois = nextPois
    xrefIndex = nextXref
  }

  // Tiles of this session, used when storage cannot hold them.
  const tileMemory = new Map()

  async function prepareRoute(routePoints) {
    const report = { tilesNeeded: 0, downloaded: 0, bytes: 0, missing: [], offline: false, discarded: 0 }
    try {
      await loadMeta()
      const needed = tilesForRoute(routePoints, radiusMiles).filter(isValidTileId)
      report.tilesNeeded = needed.length
      await sync(needed, report)
      await loadNeeded(needed)
      await saveMeta()
    } catch (e) {
      warn('prepareRoute failed, terrain only', e.message)
    }
    return report
  }

  return {
    prepareRoute,
    lookup: poiId => pois.get(poiId) || null,
    byXref: (scheme, value) => xrefIndex.get(`${scheme}\u0000${String(value)}`) || null,
    listFactPOIs: () => [...pois.values()].filter(p => Array.isArray(p.facts) && p.facts.length > 0),
  }
}
