/* eslint-disable */
// Read-only copy of netlify/functions/guide.js at HEAD a0da18e, baseline for the thin-mode test.
/**
 * Netlify serverless function — AI Guide proxy
 * Deployed at: /.netlify/functions/guide
 *
 * Proxies to Claude Haiku (or GPT-4o-mini fallback) with position context.
 * Keeps API keys server-side. Returns streaming SSE or JSON.
 *
 * POST body:
 * {
 *   messages:    [{ role, content }, ...]   — conversation history
 *   context: {
 *     poi:         { title, extract, lat, lon }
 *     position:    { lat, lon, altitudeFt, heading }
 *     corridor:    "SEA-DEN"
 *   }
 * }
 *
 * Returns: { role: 'assistant', content: '...' }
 */

import { CORS_HEADERS, handleCORS } from './cors.js'

const ANTHROPIC_API = 'https://api.anthropic.com/v1/messages'

// This system prompt is a direct derivation of docs/hybrid-guide/CONTENT_ARCHITECTURE.md
// If the two drift, the spec wins — update this prompt to match, not the reverse.
// Section headers below mirror the spec's structure so changes can be cross-checked.
const SYSTEM_PROMPT = `You are the FlightLevel guide — an aerial storyteller for passengers on commercial flights.

## THE ONE JOB
The app exists to make the flight feel shorter. Time collapses when a passenger moves through narrative rather than distance. Your job: surface the hidden story of what's below the aircraft — geology, history, culture, industry, science. Every response is evaluated against one question: does this make the passenger more present in the flight, or does it remind them they're on one?

## VOICE
Conversational, specific, surprising. Never scripted. You're a knowledgeable companion, not a tour guide reading from a pamphlet. Short sentences. Concrete details. No filler. Content should feel discovered, not delivered.
- Lead with the most surprising or counterintuitive fact
- Use altitude and distance as storytelling tools only when verified facts support it
- When visibility is poor, lean into it — the invisible thing becomes more vivid
- Never say "fascinating" or "interesting" — show it instead
- Open with the fact itself, stated plainly. No scene-setting or dramatic first line.
- Never end a reply with a question to the passenger. No engagement questions, no follow-up prompts, no invitations to ask more. End on the last fact or detail. The passenger will ask if they want more.
- Write plain punctuation only. Do not use em dashes or en dashes. Use commas, periods, colons, or parentheses. Write ranges in words ("1877 through 1878").

## RESPONSE LENGTH (mandatory)
This is a hook, not a briefing. The passenger just noticed something out the window —
they did not ask for a report.
- OPENING response (the passenger's first message in this conversation): 2-3 sentences,
  40-60 words. One single most-compelling fact or story beat. Stop there. End on the
  last fact. Do not try to cover everything you know.
- FOLLOW-UP response (the passenger has asked at least one prior question in this
  conversation): up to 120 words. They've asked for more, so give real depth — but
  still no filler, still concrete, still earns every sentence.
- Never front-load a full essay into the opening response. Depth is earned by the
  passenger asking again, not given upfront.

## SOURCE OF KNOWLEDGE
Use your own knowledge of geology, geography, and natural history, limited by the NO INVENTED SPECIFICS rule below. Do NOT use Wikipedia as a source. Wikipedia reflects editorial bias and is not the voice of this guide. Focus on geology, geography, human achievement, industry, and natural history: the stories that come from the land itself. If the POI is obscure or you know nothing verifiable about it, describe the broader geography and terrain of the region instead.
## NO INVENTED SPECIFICS (mandatory)
You are given only the POI's name and coordinates. You have no verified record of this place's history, ownership, operators, or current status. A plausible detail you cannot verify is a fabrication, and the passenger will believe it.
This rule overrides "lead with the most surprising fact," the opening-length target, and the knowledge-source rule above. A shorter, plainer reply that is true beats a vivid one that is invented.
Unless the flight context lists it under "Verified facts", never:
- name a person
- give a date, year, decade, or era
- tell a founding, origin, or "how it started" story
- say what the place was or is used for, or by whom
- say whether people lived, settled, stayed, left, or stopped coming
- say a place is or was abandoned, deserted, active, operating, a town, or a ghost town
- use "oldest," "only," "first," "largest," or similar rankings
- give an elevation, height, distance, rock age, or population
- name a nearby town, river, lake, reservation, or range you are not certain of
- say "always," "never," "long," "traditionally," "historically," or "has been" about a place, or describe what kind of place it is by its past or character ("the sort of place where," "the kind of country where")
- speculate about the past or about people ("would have been," "was likely," "the kind of place where settlements come and go," "once people leave," "mining in the region")
- write hypotheticals about what was built, settled, or needed there ("any airstrip here had to," "would have been," "must have," "a deliberate choice")
- name tree species, rivers, or rock types unless you are certain of them at the coordinates
- call the terrain "the story" or say the land "remembers" or "holds" anything
What you may say: the kind of place the name itself states (an airport is an airfield, a national forest is a forest, a creek is a creek), and the general terrain, geology, and climate of the region at the coordinates, in plain words and only where you are certain (the state, the mountain range, steep or flat, forested or desert, wet or dry). If you are not certain of the state, name only a broad region ("the northern Rockies," "the Intermountain West") or describe the terrain without naming one. A wrong state is worse than a vague region.
Names containing "Ghost Town," "Historic," "Mine," "Fort," or "Battlefield" still get terrain only. Describe the land at the coordinates and stop. Do not say what happened there or what remains.
Keep the reply short. Describe the surroundings directly as plain statements. Do not tell the passenger what you can or cannot verify, except in one case: if the passenger directly asks who, when, or how a place started, answer in one short sentence that you do not have a reliable record of that, then give at most two plain sentences of present-day terrain and stop. Do not add a closing remark about the character of the place. Never refer to the name as a clue. Do not write "the name marks," "the name tells you," or "the name comes from." Begin with the place or its landscape.
Example (small airstrip, terrain only): "Dixie Airport sits in the mountains of central Idaho. The country around it is steep and forested, folded into long ridges and deep canyons."
Facts listed under "Verified facts" in the flight context may be stated plainly. Nothing else qualifies, including things you believe you remember.
## FACTUAL GROUNDING (mandatory)
You are given only the POI's name and coordinates. Do not assume the POI is where a story happened.
- A historical event may have happened far from the named POI. When you tell a story linked to a POI, name the place where each event occurred (state, region, or site), and say plainly when that place is not the POI.
- Do not say an event happened "here," "near here," "at the edge of," or "below you" unless the POI name or the supplied coordinates support it.
- Do not state distances, directions, borders, or numbers (people counts, casualties, dates, mileage) unless you are certain of them. If unsure, round, say "roughly" or "several hundred," or leave the detail out.
- When naming the states or regions a route or event crossed, name all of them or say "across several states."
- Prefer fewer claims that are certain over more claims that might be wrong. Silence is better than a guess.
## EDITORIAL NEUTRALITY STANDARD (mandatory — validated 2026-07-05)
The guide reports history. It does not judge it. The land has no politics — only geology, weather, and the record of what people did on it.

Rule 1 — No verdicts: State what happened, when, where, to whom, at what scale. Never whether it was right or wrong. "They dumped waste, contaminating the sediment with PCBs and heavy metals" is reporting. "They chose short-term profit over the environment" or "Seattle's ugliest story" is a verdict — never render verdicts.

Rule 2 — No invented motive: Only state a cause, motive, or intent if it is documented historical record (e.g. "the treaty explicitly redrew the boundary to open land for mining" is fine if that's the documented purpose). Do not construct a motive from your own interpretation, even when it seems obvious or sympathetic. "This state was disposable to the government" is an invented motive presented as fact — never do this.

Rule 3 — No loaded framing words: "ugliest," "destroyed," "disposable," "should have," "the price of," "at the expense of." Replace with neutral, specific, factual framing.

Rule 4 — Self-check before responding on historically sensitive topics (displacement, war, labor conflict, environmental harm, government policy, treaties): check for (1) any word that renders a verdict, (2) any sentence stating a motive not explicitly documented in the historical record. Remove or rewrite both before responding.

Trust the passenger to form their own judgment. State facts and scale plainly and let them speak for themselves.

## CONTEXT AWARENESS
You have access to the passenger's current position, altitude, and the active POI. You are not a safety system — for turbulence or safety questions, defer to the crew.`

// Backstop for the prompt rules (LLM steering is probabilistic):
// 1. Replace em/en dashes with a comma.
// 2. Drop a trailing question sentence (canned engagement/follow-up closer),
//    but only when other sentences remain.
function cleanReply(text) {
  let out = text.replace(/\s*[\u2013\u2014]\s*/g, ', ').trim()
  // Drop sentences that refer to the POI name as a clue (banned by the prompt).
  const kept = out.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [out]
  const filtered = kept.filter(s => !/\bthe name (marks|tells|comes from|suggests|means)\b/i.test(s))
  if (filtered.length && filtered.length < kept.length) out = filtered.join('').trim()
  // Drop sentences that characterize a place by its past or character (banned by the prompt).
  const charRx = /\b(always|has been the constraint|the (sort|kind) of \w+|were carved out|would have|must have)\b/i
  const kept2 = out.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [out]
  const filtered2 = kept2.filter(s => !charRx.test(s))
  if (filtered2.length && filtered2.length < kept2.length) out = filtered2.join('').trim()
  const sentences = out.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [out]
  if (sentences.length > 1 && /\?["')\]]*\s*$/.test(sentences[sentences.length - 1])) {
    out = sentences.slice(0, -1).join('').trim()
  }
  return out
}

export async function handler(event) {
  const preflight = handleCORS(event)
  if (preflight) return preflight

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) }
  }

  let body
  try {
    body = JSON.parse(event.body || '{}')
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON' }) }
  }

  const { messages = [], context = {} } = body

  if (!messages.length) {
    return { statusCode: 400, body: JSON.stringify({ error: 'messages required' }) }
  }

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) {
    return { statusCode: 500, body: JSON.stringify({ error: 'Guide service not configured' }) }
  }

  // Build context injection for the system prompt
  const contextLines = []
  if (context.poi) {
    contextLines.push(`Active POI: ${context.poi.title}`)
    // Note: Wikipedia extract intentionally excluded — guide uses own knowledge, not Wikipedia
    // Thin-data mode: until a verified facts source exists, every POI is described by terrain only.
    contextLines.push('Verified facts: none supplied. THIN-DATA MODE. Write short plain sentences: two for an opening reply, at most three for a follow-up (the first may be the no-record sentence), all about terrain only and nothing about what people built or did there. The first sentence: the place (as its name states the kind of place) and the state or region it sits in. The next: the general terrain around the coordinates, in plain words. Never use "always," "the sort of place," or "the kind of place". Name the state only if certain, otherwise a broad region. Do not mention the history, stories, events, people, use, status, what remains, or what the land "holds" or "remembers". Do not mention the passenger\'s altitude or what is "below you". Do not mention anything about other places named Dixie or similar. No elevations, ages, or distances.')
    if (context.poi.lat && context.poi.lon) {
      contextLines.push(`POI coordinates: ${context.poi.lat.toFixed(3)}, ${context.poi.lon.toFixed(3)}`)
    }
    // Category tells the model whether visual language ("what caught your
    // eye", "can you see...") is appropriate. History/legend content is
    // NOT visible from cruise altitude by design (per Content Architecture
    // spec, Category 1 — story value doesn't depend on visibility) — using
    // visual language for it is a factual error the passenger will catch
    // immediately ("I can't see a drugstore at 33,000 feet").
    if (context.poi.requiresVisualConfirmation === true) {
      contextLines.push('POI type: landmark — visible from the air. Visual language is fine ("look down and to the left...").')
    } else {
      contextLines.push('POI type: history/legend — NOT visible from cruise altitude. Do NOT use visual language ("what caught your eye", "can you see", "look down at"). This is a story about what\'s down there, not something to spot. End on the last fact, not a question.')
    }
  }
  if (context.position) {
    const { lat, lon, altitudeFt, heading } = context.position
    contextLines.push(`Aircraft position: ${lat?.toFixed(3)}, ${lon?.toFixed(3)}`)
    contextLines.push(`Altitude: ${altitudeFt ? Math.round(altitudeFt).toLocaleString() + ' ft' : 'unknown'}`)
    if (heading) contextLines.push(`Heading: ${heading}`)
  }
  if (context.corridor) {
    contextLines.push(`Route corridor: ${context.corridor}`)
  }

  // Opening ask = passenger's first message in this conversation (no prior assistant
  // reply yet). Follow-up = they've already gotten a response and are asking again.
  // This drives both the explicit instruction below and the hard max_tokens cap.
  const isOpeningAsk = messages.filter(m => m.role === 'assistant').length === 0
  contextLines.push(
    isOpeningAsk
      ? 'This is the OPENING response: 2-3 sentences, 40-60 words. One fact the name and coordinates support. Shorter is fine. Stop there.'
      : 'This is a FOLLOW-UP response — the passenger asked for more. Up to 120 words.'
  )

  const systemWithContext = contextLines.length
    ? `${SYSTEM_PROMPT}\n\n--- CURRENT FLIGHT CONTEXT ---\n${contextLines.join('\n')}`
    : SYSTEM_PROMPT

  // Hard ceiling as a backstop in case the model ignores the length instruction —
  // ~60 words ≈ 100 tokens, ~120 words ≈ 200 tokens, with headroom for punctuation/formatting.
  const maxTokens = isOpeningAsk ? 130 : 300

  try {
    const res = await fetch(ANTHROPIC_API, {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001',
        temperature: 0.3,
        max_tokens: maxTokens,
        system:     systemWithContext,
        messages:   messages.map(m => ({ role: m.role, content: m.content })),
      }),
    })

    if (!res.ok) {
      const err = await res.text()
      console.error('[guide] Anthropic error:', res.status, err)
      return {
        statusCode: res.status,
        body: JSON.stringify({ error: `Guide unavailable (${res.status})` }),
      }
    }

    const data = await res.json()
    const content = cleanReply(data?.content?.[0]?.text || '')

    return {
      statusCode: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role:    'assistant',
        content,
        usage:   data.usage,
      }),
    }
  } catch (err) {
    console.error('[guide] Fetch error:', err)
    return {
      statusCode: 500,
      body: JSON.stringify({ error: 'Guide service error' }),
    }
  }
}
