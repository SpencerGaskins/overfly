# Dev Test Plan

Living checklist for verifying fixes before they're considered dev-complete and ready
to batch into the next production deploy (see the once-daily deploy cadence rule in
`.kiro/steering/flightlevel-dev-workflow.md`).

**Note (2026-07-13):** as this grows, plan to split into separate files by test
category (APIs/remote, UX/UI, Logic, etc.) rather than one growing master file. Not
needed yet — single master file is sufficient at current scale.

## How to use this file

Every fix gets an entry with two checklists:
- **Agent-verifiable** — things checkable via code read, `get_diagnostics`, a build,
  or a single targeted script against real data (per the efficiency gate — one script,
  get the answer, delete it). No browser interaction required.
- **User-verifiable** — things that require an actual human clicking through the real
  UI: visual judgment, "does this feel right," timing/pacing, anything where the
  correct answer depends on taste or context the agent can't observe headlessly.

A fix isn't considered dev-complete until BOTH lists are checked off, not just the
agent's half. Mark items `[x]` as they're confirmed. Add a one-line note on how it
was confirmed (not just checked blindly).

---

## Fix: Foskett drugstore visual-language

**Change:** Added `requiresVisualConfirmation` to `guide.js` context injection, with
explicit instruction to avoid visual language ("what caught your eye") for
history/legend POIs.

**Agent-verifiable:**
- [ ] Build passes clean (`npm run build`)
- [ ] Read the actual system prompt output for a `requiresVisualConfirmation: false`
  POI and confirm the instruction text is present and unambiguous

**User-verifiable:**
- [ ] Click a history/legend premium POI (e.g. Foskett Drugstore, Tom Horn, Rock
  Springs) and confirm the response does NOT use visual language ("look down," "can
  you see," "what caught your eye")
- [ ] Click a landmark premium POI (e.g. Hells Canyon, Bear Lake) and confirm visual
  language IS still used appropriately (this fix shouldn't over-correct and suppress
  visual language where it's actually warranted)

---

## Fix: Dead-zone POI gap detection

**Change:** Not yet designed/built.

**Agent-verifiable:**
- [ ] Once built: script the route-segmentation logic against `ROUTE_SEA_DEN` +
  current waypoint data, confirm it correctly flags the known Palouse-area gap from
  earlier testing

**User-verifiable:**
- [ ] Fly the corridor in dev and confirm no segment feels like "dead air" for an
  extended stretch (subjective, but the whole point of the fix)

---

## Fix: Geofence fall-out + premium radius widening

**Change:** Not yet built.

**Agent-verifiable:**
- [ ] Unit-test-style check (once Vitest is set up — see Test Infrastructure section
  below): queue a POI while `conversing = true`, move position outside its radius,
  end conversation, assert it was pruned and never surfaced
- [ ] Confirm premium POIs in `waypoints SEA DEN.json` actually have wider
  `radiusMiles` values than curated/regular tier after the widening change

**User-verifiable:**
- [ ] Deliberately have a long conversation about one POI while a second POI's
  geofence window passes entirely; confirm the second POI does NOT appear stale/out of
  place when the conversation ends
- [ ] Confirm premium POIs feel like they fire earlier and stay "askable" longer than
  before, without feeling like they never turn off

---

## Fix: Closing statement standard (curiosity-modeling, not quiz/meta-survey)

**Change:** Not yet built — needs new VOICE-section language in `guide.js`.

**Agent-verifiable:**
- [ ] Read the new prompt language and confirm it explicitly rules out BOTH bad
  patterns: (1) trivia the passenger can't answer, (2) forced-choice/meta-analytical
  survey questions

**User-verifiable:**
- [ ] Run several real conversations across different POIs (history/legend AND
  landmark) and manually read every closing line — per the existing "don't trust one
  passing test" rule, this needs multiple real samples, not one clean response
  declared as proof
- [ ] Confirm closers read as the guide's own genuine curiosity, not a survey or a quiz

---

## Fix: Beckman Farmstead cross-response contradiction

**Change:** Not yet investigated — root cause unknown (prompt context issue vs. seed
data issue).

**Agent-verifiable:**
- [ ] Check `waypoints SEA DEN.json` for this waypoint's hook/seed content — confirm
  whether the "still stands" vs. "deteriorated" contradiction originates in the seed
  data itself or is a model-generated inconsistency
- [ ] If model-generated: check whether the opening response is actually included as
  conversation history context when the follow-up is generated (read `guide.js`'s
  message-passing logic)

**User-verifiable:**
- [ ] Re-run the same "tell me about X" → "tell me more" sequence for this POI and
  confirm no contradiction after the fix
- [ ] Spot-check 2-3 other premium POIs with multi-turn conversations for the same
  contradiction pattern (this may not be isolated to one POI)

---

## Fix: Position-aware tense for premium POI clicks

**Change:** Not yet built — needs a position-relative-to-POI field added to context
injection.

**Agent-verifiable:**
- [ ] Read the new context field logic and confirm it correctly computes
  ahead/at/behind from aircraft position vs. POI position (can verify with a targeted
  script using known lat/lon pairs — one script, not several)

**User-verifiable:**
- [ ] Click a premium POI well before reaching it — confirm forward-looking language
  ("coming up...")
- [ ] Click a premium POI while actually near it — confirm present-tense language
  ("you're crossing over...")
- [ ] Click a premium POI well after passing it — confirm past-tense language ("you
  passed over..."), the original bug report (Craters of the Moon)

---

## Fix: Heading hardcode (DL3676 westbound direction bug) — 2026-07-13

**Change:** Fixed hardcoded `'eastbound'`/`'SEA-DEN'`/`ROUTE_SEA_DEN` assumptions across
`FlightView.jsx` (7 locations), `FlightBriefing.jsx` (7 locations), and `poiEngine.js`
(2 locations, including a stale-index bug in `checkTurbulenceAhead` affecting DR/live
tracking regardless of direction). Full audit documented in ROADMAP.md.

**Agent-verifiable:**
- [x] Build passes clean
- [x] Waypoint merge confirmed via direct data check (westbound waypoints reachable)

**User-verifiable (DL3676 DEN→SEA) — Briefing screen fully confirmed 2026-07-13:**
- [x] Header shows "DL3676" / "DEN → SEA" — confirmed
- [x] Seat-side text reflects westbound (Rockies climbout / Wyoming basin) — confirmed
- [x] Turbulence outlook in Denver→Seattle order, not duplicated counts — confirmed
- [x] "What to Look For" shows Bonneville Dam + Mt. St. Helens Crater — confirmed
- [x] User confirmation: "The only flagged 'bug' is the previously mentioned 'denver
  approach'" naming issue (already tracked separately, not a heading-fix regression)

**User-verifiable (FlightView / map screen) — still to test:**
- [ ] Aircraft icon points west/left during simulation
- [ ] Route polyline traces DEN→SEA correctly
- [ ] Premium POIs actually fire in range during Auto/Step simulation
- [ ] Turbulence alert distance reflects actual current position (not stale index) —
  specifically test under Auto simulation and dead reckoning, not just manual Step
- [ ] Long conversation → close → no stale POI card appears
- [ ] DL3675 (original eastbound direction) still works correctly — regression check,
  most important remaining item since it confirms nothing broke in the process of
  fixing the westbound direction

**Known remaining issues (logged separately, not part of this fix):**
- "Denver approach" zone naming — direction-wrong label, tracked in ROADMAP.md
- "Shadow Array" Wikipedia POI fabrication — guide invented false history for a real
  art installation

## Fix: Basemap switched from CARTO to keyless Esri dark gray
**Change:** CARTO `dark_all` tiles now return watermarked "API KEY REQUIRED" images
without a key. `FlightView.jsx` TileLayer now uses Esri World Dark Gray Base
(`.../Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`, no key, no `{s}` or
`{r}`, `maxNativeZoom={16}`) with Esri attribution. CSS comment and ROADMAP item
updated.
**Agent-verifiable:**
- [x] Sample tile request (z5/y12/x9) returned HTTP 200, image/jpeg, 256x256; image
  viewed: dark gray US east coast map, no watermark
- [x] No other CARTO tile URLs in `overfly` outside docs (grep excluding node_modules)
- [x] Build passes clean (`npm run build`, one run, only existing chunk-size warnings)
**User-verifiable:**
- [ ] At http://localhost:5173 the map shows a dark gray basemap with no "API KEY
  REQUIRED" watermark
- [ ] Zoom in and out and pan along a route; tiles load without blank squares
- [ ] Small Esri attribution is visible in the bottom right corner and readable
- [ ] Route line, flown path and aircraft marker are still clearly visible against the
  new basemap colors
## Fix: Guide verbiage (closing questions, dashes, location grounding) - 2026-07-14
**Change:** `guide.js` prompt: removed "end on something that invites a follow-up" and the
history/legend context line "Close with a question"; added VOICE rules (no dramatic
opener, no closing question, no em/en dashes) and a FACTUAL GROUNDING section (name where
events happened, no unsupported location relationships, distances or counts). Added
`cleanReply()` backstop: replaces em/en dashes with commas and drops a trailing question
sentence. Cause of the Nez Perce error: the model got only the POI name and coordinates
and nothing told it not to assert where events happened.
**Agent-verifiable:**
- [x] Build passes clean (`npm run build`, one run, only existing chunk-size warning)
- [x] Live call, "Tell me about Nez Perce National Forest." via localhost:8888: no
  em/en dash, no closing question, no claim that surrender occurred near the forest
  (reply says the chase ended 40 miles from the Canadian border). See
  `.agents/tasks/guide-verbiage/report.md`.
**User-verifiable:**
- [ ] Open several POIs (history/legend and landmark) and read every reply ending: no
  question, no invitation to ask more
- [ ] Confirm replies open with the fact, not a dramatic scene-setting line
- [ ] Spot-check facts and numbers in 3 or more replies about historical POIs
- [ ] Re-run the editorial neutrality spot-read (prompt was edited, spec requires it)

## Fix: Guide fabricated names, dates and origin stories (Dixie Airport) - 2026-07-14
**Change:** `guide.js` prompt: added a NO INVENTED SPECIFICS section (no people, dates,
founding stories, status claims, speculation, "always" or "the sort of place" character
claims, or uncertain figures and names unless supplied as verified facts), a "Verified
facts: none supplied" THIN-DATA MODE context line (terrain-only replies, broad region
when the state is uncertain), temperature 0.3, and a cleanReply filter for sentences that
treat the name as a clue or characterize a place by its past. Cause: the model received
only title and coordinates and was told to share "one compelling fact", so it invented a
story to fill the gap.
**Agent-verifiable:**
- [x] Build passes clean (`npm run build`, one run, only existing chunk-size warning)
- [x] Live calls via localhost:8888 (opening plus a "who started it and when" follow-up)
  for Dixie Airport, Johnson Creek Airport, Sawtooth National Forest, Bodie State
  Historic Park, Bannock Ghost Town, Cavanaugh Bay Airport: no invented person, year,
  founding story or status claim, no closing question, no em/en dash. Dixie follow-up
  no longer says "always" or "the sort of place". Before the fix about 12 of 12 replies
  had invented specifics. See `.agents/tasks/guide-fabrication/report.md`.
**User-verifiable:**
- [ ] Open Dixie Airport and several other small facilities: replies describe terrain,
  with no names, years or origin stories
- [ ] Spot-check regional claims (state, range, river) in 3 or more replies; the model
  can still misplace a POI (tracked residual: Bannock was once placed in Idaho instead
  of Montana)
- [ ] Confirm the shorter, plainer replies still feel right for the guide tone
- [ ] Re-run the editorial neutrality spot-read on historically sensitive POIs (prompt
  edited, spec requires it; not yet done, open decision c)
---
## Fix: verified POI facts, first vertical slice (Dixie Airport, local only)
**Change:** Facts pipeline built locally. FAA NASR data seeded for the SEA-DEN area,
tiles built under `.local/tiles`, client tile store behind `VITE_FACTS_TILES=1`, guide
facts mode (D6: no `extract` sent), and a stored opener for Dixie Airport built from
its five V1 facts. Nothing applied to Supabase, uploaded to S3 or deployed. See
`.agents/tasks/poi-facts-build/report.md`.
**Agent-verifiable:**
- [x] `npm test`: 99 tests, 96 pass, 0 fail, 3 skipped (migration DB tests need pglite)
- [x] Build passes clean (`npm run build`, one run, only the existing chunk-size warning)
- [x] Dixie tile `7/22/45` holds Dixie Airport with 5 V1 facts and a stored opener of
  39 words (gate: 25 to 60 words); numbers match FAA data (4,500 ft runway, 5,148 ft
  elevation)
- [x] Live guide calls on localhost:8888 for Dixie with the tile facts and the seeded
  opener: runway follow-up answers from the facts only; "who built it" follow-up says
  there is no record; no invented person or date, no closing question, no em/en dash
- [x] A POI with no facts still gets a terrain-only reply
**User-verifiable:**
- [ ] Set `VITE_FACTS_TILES=1` in `.env.local` and restart Vite, then open Dixie Airport
  at http://localhost:5173. Read the V1-only opener and rate it better, same or worse
  than the old terrain-only text. Record the rating here: ______
- [ ] Ask a follow-up about the runway and one about who built it; the first uses the
  facts, the second says there is no record
- [ ] Open a POI without facts (for example a canyon) and confirm it still gets the
  terrain-only text
---
## Confirmed working — no further action needed

- [x] Live ADS-B tracking (OpenSky) — user independently verified DAL2543's live
  position against an external source (2026-07-13)

---

## Test Infrastructure (separate, larger effort — see ROADMAP.md)

Once Vitest is set up, several of the "Agent-verifiable" checks above should become
real automated tests instead of one-off manual reads/scripts, specifically:
- POI tier precedence + queue fall-out logic (`poiEngine.js`)
- Turbulence briefing coverage (every `ROUTE_SEA_DEN` point resolves to a real name,
  never falls through to a fallback)
- Any future geofence radius/fall-out logic

This file remains the source of truth for what's USER-verifiable regardless of test
infrastructure maturity — automated tests can never replace the "does this feel
right" checks, only reduce how much of the "does this work correctly" burden falls on
manual verification.
