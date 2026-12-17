/**
 * FAA NASR airport import (V1 facts). Reads APT_BASE.csv, APT_RWY.csv and APT_CON.csv.
 * Pure functions over parsed rows; file and zip handling lives in seed.mjs.
 * Field meanings: APT_CSV_DATA_STRUCTURE.csv and APT DATA LAYOUT.pdf in the NASR zip.
 */
import { checkV1, checkLatLon } from './factChecks.mjs'
import { renderFact, normalizeOwnerName, FIELD_RANK } from './renderers.mjs'

// The NASR layout PDF does not state the unit of DIST_CITY_TO_AIRPORT. The FAA Airport
// Master Record Data Dictionary (adip.faa.gov, 9 August 2024) does: nearest whole nautical mile.
export const DISTANCE_UNIT = {
  unit: 'nautical miles',
  source: 'FAA Airport Data and Information Portal, Airport Master Record Data Dictionary, 9 August 2024 (Central Business District to Facility, NM)',
  url: 'https://adip.faa.gov/agis/public/data/onlineHelp/pdf/amr/AirportMasterRecordsDataDictionary.pdf',
}

// Titles that differ from the FAA name by decision. A05 is called "Dixie Airport" in the design.
export const TITLE_OVERRIDES = { A05: 'Dixie Airport' }

const NAME_ABBR = {
  INTL: 'International', RGNL: 'Regional', MUNI: 'Municipal', ARPT: 'Airport', APT: 'Airport',
  FLD: 'Field', AFLD: 'Airfield', MEML: 'Memorial', NATL: 'National', CTY: 'City',
}
const KEEP_UPPER = new Set(['USFS', 'FAA', 'USAF', 'BLM', 'NPS', 'II', 'III', 'IV'])
const AIRPORT_WORDS = /\b(airport|airfield|field|airpark|airstrip|aerodrome|heliport|seaplane|landing|strip|base)\b/i

export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else inQuotes = false
      } else field += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (c !== '\r') field += c
  }
  if (field.length || row.length) { row.push(field); rows.push(row) }
  const header = rows.shift().map(h => h.replace(/^\uFEFF/, ''))
  return { header, rows: rows.filter(r => r.length === header.length).map(r => Object.fromEntries(header.map((h, i) => [h, r[i]]))) }
}

export function titleCase(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/(^|[\s\-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase())
    .replace(/\b([dol])'([a-z])/g, (_, a, b) => `${a.toUpperCase()}'${b.toUpperCase()}`)
}

export function normalizeAirportName(raw) {
  const words = String(raw || '').trim().replace(/\s+/g, ' ').split(' ').map(w => {
    const up = w.toUpperCase()
    if (NAME_ABBR[up]) return NAME_ABBR[up]
    if (KEEP_UPPER.has(up)) return up
    return titleCase(w)
  }).map((w, i) => (i > 0 && ['Of', 'And', 'The', 'For'].includes(w) ? w.toLowerCase() : w))
  let name = words.join(' ')
  if (!AIRPORT_WORDS.test(name)) name += ' Airport'
  return name
}

/** Distance in miles from a point to the nearest part of a route polyline [[lat, lon], ...]. */
export function distanceToRouteMiles(lat, lon, route) {
  const kx = 69.0 * Math.cos((lat * Math.PI) / 180)
  const ky = 69.0
  let best = Infinity
  for (let i = 0; i < route.length - 1; i++) {
    const ax = (route[i][1] - lon) * kx, ay = (route[i][0] - lat) * ky
    const bx = (route[i + 1][1] - lon) * kx, by = (route[i + 1][0] - lat) * ky
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

/**
 * base, rwy, con: arrays of row objects. opts: { use: 'public' | 'all', route, radiusMiles }.
 * Returns { airports, rejected, considered }.
 */
export function buildAirports({ base, rwy, con }, { use = 'public', route, radiusMiles = 125 }) {
  const rwyBySite = new Map()
  for (const r of rwy) {
    if (!rwyBySite.has(r.SITE_NO)) rwyBySite.set(r.SITE_NO, [])
    rwyBySite.get(r.SITE_NO).push(r)
  }
  const ownerBySite = new Map()
  for (const c of con) if (c.TITLE === 'OWNER') ownerBySite.set(c.SITE_NO, c)

  const airports = []
  const rejected = []
  let considered = 0
  for (const b of base) {
    if (b.SITE_TYPE_CODE !== 'A' || b.ARPT_STATUS !== 'O' || b.COUNTRY_CODE !== 'US') continue
    if (use === 'public' && b.FACILITY_USE_CODE !== 'PU') continue
    const lat = Number(b.LAT_DECIMAL)
    const lon = Number(b.LONG_DECIMAL)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { rejected.push({ lid: b.ARPT_ID, reason: 'no coordinates' }); continue }
    if (route && distanceToRouteMiles(lat, lon, route) > radiusMiles) continue
    considered++
    if (!checkLatLon(lat, lon)) { rejected.push({ lid: b.ARPT_ID, reason: 'coordinates outside release bounds' }); continue }

    const lid = b.ARPT_ID
    const normalized = normalizeAirportName(b.ARPT_NAME)
    const title = TITLE_OVERRIDES[lid] || normalized
    const state = titleCase(b.STATE_NAME)
    const countyName = titleCase(b.COUNTY_NAME)
    const adminWord = b.STATE_CODE === 'LA' ? 'Parish' : b.STATE_CODE === 'AK' ? 'Borough' : 'County'
    const cycle = String(b.EFF_DATE || '').replace(/\//g, '-')
    const site = b.SITE_NO

    const fields = [{ fieldKey: 'faa.lid', value: { lid, name: title }, locator: `NASR APT_BASE SITE_NO=${site} ARPT_ID=${lid}, cycle ${cycle}` }]

    const owner = ownerBySite.get(site)
    if (owner && b.OWNERSHIP_TYPE_CODE !== 'PR') {
      fields.push({ fieldKey: 'faa.owner', value: { name: normalizeOwnerName(owner.NAME) }, locator: `NASR APT_CON SITE_NO=${site} ARPT_ID=${lid} TITLE=OWNER, cycle ${cycle}` })
    }

    const runways = (rwyBySite.get(site) || []).filter(r => !/^H\d/i.test(r.RWY_ID) && Number(r.RWY_LEN) > 0)
    if (runways.length) {
      const longest = runways.reduce((m, r) => (Number(r.RWY_LEN) > Number(m.RWY_LEN) ? r : m))
      fields.push({ fieldKey: 'faa.runway', value: { id: longest.RWY_ID, surface: longest.SURFACE_TYPE_CODE, length_ft: Number(longest.RWY_LEN), count: runways.length }, locator: `NASR APT_RWY SITE_NO=${site} ARPT_ID=${lid} RWY_ID=${longest.RWY_ID}, cycle ${cycle}` })
    }

    if (b.ELEV !== '' && Number.isFinite(Number(b.ELEV))) {
      fields.push({ fieldKey: 'faa.elevation', value: { ft: Math.round(Number(b.ELEV)) }, locator: `NASR APT_BASE SITE_NO=${site} ARPT_ID=${lid} ELEV, cycle ${cycle}` })
    }

    const nm = Number(b.DIST_CITY_TO_AIRPORT)
    if (nm > 0 && b.DIRECTION_CODE && b.CITY) {
      fields.push({ fieldKey: 'faa.nearest', value: { nm, dir: b.DIRECTION_CODE, place: titleCase(b.CITY), county: countyName, state, state_code: b.STATE_CODE }, locator: `NASR APT_BASE SITE_NO=${site} ARPT_ID=${lid} DIST_CITY_TO_AIRPORT, DIRECTION_CODE, cycle ${cycle}` })
    }

    const facts = []
    for (const f of fields) {
      const check = checkV1(f.fieldKey, f.value)
      if (!check.ok) { rejected.push({ lid, field: f.fieldKey, reason: check.reasons.join('; ') }); continue }
      try {
        facts.push({ ...f, statement: renderFact(f.fieldKey, f.value), rank: FIELD_RANK[f.fieldKey], checks: { range: 'ok' } })
      } catch (e) {
        rejected.push({ lid, field: f.fieldKey, reason: e.message })
      }
    }

    airports.push({
      lid, site, title, rawName: b.ARPT_NAME, aliases: [...new Set([normalized, b.ARPT_NAME].filter(a => a !== title))],
      lat, lon, stateCode: b.STATE_CODE, region: `${countyName} ${adminWord}, ${state}`,
      cycle, facts,
    })
  }
  return { airports, rejected, considered }
}
