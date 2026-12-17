# Requirements Document: Verified POI Facts Pipeline

Status: requirements, pre-implementation. Companion document: `design.md` in this folder.
Where the two disagree, requirements win and the design should be updated to match.

Evidence base: `.agents/tasks/poi-facts-investigation.md` (no facts pipeline exists),
`.agents/tasks/guide-fabrication/report.md` (the fabrication fix and its residuals),
`docs/hybrid-guide/CONTENT_ARCHITECTURE.md` (canonical; the spec wins on drift).

## Introduction

The guide receives only a POI title and coordinates. With that alone it either invents
specifics or, after the fabrication fix, writes terrain-only text that fails the design
intent. Two observed examples:

- Before the fix, Dixie Airport got an invented founder ("Bert Pitts") and an invented
  1933 origin. Twelve of twelve probe replies contained invented specifics.
- After the fix, the reply was: "Dixie Airport sits in the mountains of central Idaho.
  The terrain around it is steep and heavily forested." The user judged this "about as dry
  as evaporated water".

This feature gives every POI that has them a set of verified facts, each with a source,
ships those facts (and a pre-written opening narration built only from them) in the data
the device downloads before boarding, and makes the guide narrate specifics only from
those facts. POIs without verified facts keep the current terrain-only behavior.

### Mission traceability

`CONTENT_ARCHITECTURE.md` states the One Job: the app exists to make the flight feel
shorter, by making the passenger present in the geography below. A story attached to a
place does that. A story the guide made up is a trust failure that ends the product's
credibility. Two standards constrain this feature directly:

- The Silence Standard. Silence is preferable to content that fails the Imagineering
  standard. A POI with no verified facts gets terrain-only text or nothing, never a
  guessed story.
- Editorial Neutrality. The facts are the product. Verdicts are not. Every fact and every
  narration must pass the neutrality rules before it reaches a passenger.

### Direction already approved by the user

These are inputs, not open questions.

1. Verified facts per POI, each with a source, shipped in the prefetched data. The guide
   narrates specifics only from them. POIs without facts fall back to terrain-only mode.
2. A stable canonical POI identity owned by FlightLevel, with cross-reference ids
   (Wikidata QID, FAA location id, USGS GNIS id, NPS park code). Not keyed on Wikipedia
   pageid.
3. Geographic tiles instead of per-corridor bundles. POIs and facts are stored once. The
   device downloads the tiles along its route before boarding. Tiles and facts are
   versioned and updatable.
4. Tiered verification. Official structured data is trusted on import. Facts extracted
   from approved sources carry a per-fact citation and get automated checks plus user
   spot-checks. Hand-authored narrative history is reviewed by the user for key POIs.
5. Each POI's opening narration is generated in batch offline, passed through the
   existing neutrality quality gate, and shipped in the tile. The live model handles
   follow-ups. A small number of variants is allowed when personalization requires it.
6. Structured fields are stored where the source is structured and rendered to plain
   sentences at bundle build time.
7. Facts travel in the downloaded data and are supplied by the client to the guide,
   because the device may be offline. No server-side lookup requirement.

### Mobile and model constraints (first class)

- The target device is a phone in flight with intermittent or no connectivity.
- On-device inference is Gemma (the docs plan Gemma 4 E2B). Haiku
  (`claude-haiku-4-5-20251001`) is cloud-only and used when connected. Anthropic models
  cannot run on the device. The same facts feed both paths.
- Speed and sizing are requirements, not tuning. Section "Non-Functional Requirements"
  sets budgets. Where a number cannot be known without measurement, the requirement says
  so and names the measurement.

## Assumptions

These were inferred where the request was ambiguous. The design review should challenge
them.

- A1. "Verified" means each fact has a source on the approved source list, a citation
  locator, and a verification record. It does not mean legally certified.
- A2. The first release covers the United States only. FAA, USFS, USGS GNIS and NPS are
  the candidate official sources named by the user. Which are approved is open decision
  D1.
- A3. The web app (Vite React, `manifest.json` present, no service worker, no wrapper) is
  the only client today. The mobile packaging is undecided (open decision O1). This
  feature must work under every packaging option and not choose one.
- A4. The existing curated tier names (`premium`, `curated`) are content tiers. This
  document uses "verification class" (V1, V2, V3) for how a fact was verified, to avoid
  clashing with them.
- A5. Seat side, heading and distance from route are route-dependent and are computed on
  the device. They are not stored in tiles.
- A6. Anxiety profile names in the app are `calm`, `aware`, `anxious`, `avoidant`.
  `CONTENT_ARCHITECTURE.md` says "Profile 2 (high anxiety)" while the logging steering
  says profile 2 is "moderate". The numbering conflicts. This design uses the named
  profiles and treats `anxious` and `avoidant` as the high-anxiety group (open decision
  O5).
- A7. Facts supplied by the user for Dixie Airport (FAA identifier A05, USFS owner,
  4,500 ft turf runway 18/36, elevation 5,148 ft, about 3 nautical miles southwest of
  Dixie, Idaho County, Idaho) are test inputs that must be checked against the official
  FAA record before they are marked verified.

## Functional Requirements

### Requirement 1: Canonical POI identity

**User Story:** As the content owner, I want every POI to have an identity FlightLevel
controls, so facts and narrations stay attached when an upstream source renames,
renumbers or removes its record.

#### Acceptance Criteria

1. WHEN a POI is created THEN the system SHALL assign it a FlightLevel POI id that is
   opaque, unique, never derived from a name, coordinate or upstream id, and never reused.
2. The system SHALL store upstream identifiers as cross-references in a separate
   structure keyed by scheme and value. Supported schemes at launch: `wikidata`, `faa`,
   `gnis`, `nps`, `wikipedia_pageid`, `legacy_waypoint` (the `WP###` ids of the curated
   waypoints in `src/data/waypoints SEA DEN.json`).
3. A cross-reference value SHALL belong to at most one active POI per scheme.
4. WHEN two POI records are found to be the same place THEN the system SHALL merge them
   by marking one as merged into the other, keeping the retired id resolvable, and SHALL
   NOT delete either row.
5. WHEN a Wikipedia pageid changes or disappears THEN no fact, narration or tile
   membership SHALL be lost or re-keyed.
6. WHEN discovery finds a place that may already exist THEN the system SHALL resolve it
   by cross-reference first, then by a tight proximity tolerance, and SHALL send pairs in
   a wider review band to a human queue instead of merging them automatically (consistent
   with Requirement 4 of `docs/poi-route-ingestion/requirements.md`).

### Requirement 2: Verified fact records with provenance

**User Story:** As the content owner, I want every fact traceable to a source, so I can
prove where a statement came from and retract it if the source was wrong.

#### Acceptance Criteria

1. Every fact SHALL record: the POI id, a field key, a structured value (where the source
   is structured) or a statement (where it is not), the source id, a citation locator
   (record id, page, section or URL fragment), the retrieval date and source version, a
   verification class, a status, and who or what verified it.
2. A fact SHALL NOT enter the shippable set unless its source is on the approved source
   list and its status is `verified`.
3. Facts SHALL be append-only. A change to a fact value SHALL create a new fact and
   retire the old one. Retired facts SHALL remain in the database.
4. The system SHALL store a raw snapshot of every imported external payload in S3 before
   normalization, per the logging infrastructure steering.
5. Each fact SHALL carry a stable fact id so a single fact can be recalled.
6. Facts about a historically sensitive topic (displacement, war, labor conflict,
   environmental harm, government policy, treaties, violence) SHALL be tagged sensitive
   and SHALL always require human review, regardless of verification class.
7. Each fact text (the rendered sentence for V1, the statement for V2 and V3) SHALL be at
   most 112 characters, so that the cap of 8 facts is at most 896 characters. A longer fact
   SHALL be rejected at import.

### Requirement 3: Tiered verification

**User Story:** As the content owner, I want verification effort to match the risk of a
fact, so coverage can grow without every fact needing hand review.

#### Acceptance Criteria

1. Class V1 (official structured data). Facts imported from an approved official
   structured source SHALL be accepted after schema validation, range checks and a diff
   check against the previous import. No per-fact human review.
2. Class V2 (extracted). Facts extracted from an approved unstructured source SHALL each
   store a verbatim evidence quote from the stored snapshot, and SHALL pass automated
   checks before they can be sampled for review: quote present in snapshot, every number,
   year and proper name in the statement present in the quote, no conflict with another
   fact on the same POI, neutrality word list clean, sensitivity tag evaluated.
3. V2 facts SHALL be spot-checked by a human on a sample. The sample SHALL be 100 percent
   until at least 50 V2 facts have been reviewed, then 10 percent (minimum 5 per import
   batch), stratified by source. These rates are initial parameters to be calibrated.
4. IF a spot-check finds a factual error in a V2 import batch THEN the system SHALL
   return every unreviewed fact from that batch to `spot_check_pending` until the cause
   is understood.
5. Class V3 (hand-authored narrative). Facts SHALL carry a citation and SHALL be reviewed
   by the person named under open decision D2 before reaching status `verified`.
6. The system SHALL show, per source and per class, counts of verified, pending and
   rejected facts, and the V2 spot-check error rate.

### Requirement 4: Approved sources

**User Story:** As the content owner, I want an explicit list of sources the guide may
draw on, so Wikipedia's tone and coverage bias stay out of the guide's voice.

#### Acceptance Criteria

1. The system SHALL keep a source registry. A source SHALL be usable for facts only if it
   is marked approved and has an approval reference to the section of
   `CONTENT_ARCHITECTURE.md` that lists it.
2. WHEN a source is marked unapproved THEN all its facts SHALL leave the shippable set at
   the next tile build.
3. Wikipedia article text and extracts SHALL NOT be a fact source and SHALL NOT be
   delivered to the guide. Wikipedia remains a discovery source (title, coordinates) and a
   cross-reference scheme (pageid).
4. The registry SHALL record each source's license or terms and its attribution text, so
   a later attribution requirement can be met without re-research.

### Requirement 5: Rendering structured fields to sentences

**User Story:** As a passenger, I want facts stated as plain sentences, so the guide
does not misread a number or a unit.

#### Acceptance Criteria

1. WHERE a fact comes from a structured source THEN the system SHALL store the typed
   value and unit and SHALL render it to a plain English sentence at tile build time with
   a versioned renderer.
2. The same typed value SHALL always render the same sentence for a given renderer
   version.
3. Rendered sentences SHALL state units (feet, nautical miles) and SHALL NOT use
   abbreviations the guide could expand incorrectly.
4. Shipped facts SHALL be sentences with a source reference. Raw structured values need
   not ship.

### Requirement 6: Pre-generated opening narration

**User Story:** As a passenger, I want the opening of each POI story to appear
instantly and be good, even offline.

#### Acceptance Criteria

1. For each POI with at least 3 shippable facts, the system SHALL generate an opening
   narration of 25 to 60 words in an offline batch, using only that POI's shippable
   facts, its title, its region and its kind. The generator input SHALL be exactly the
   ordered list of facts that ships for that POI (after the 8 fact and 900 character
   caps), never a subset. The lower bound is 25 words so that an opener is not padded. A
   POI with fewer than 3 shippable facts SHALL ship its facts and no opener; the client
   then uses the live opening (cloud) or shows the first fact sentence (device).
2. A narration SHALL ship only if it passes, in order: format rules (length, no em or en
   dash, does not end in a question), a deterministic grounding check (every digit string,
   every number written in words, and every proper noun in the narration appears in the
   facts, title or region), a content-word check (every noun, verb, adjective and adverb
   stem appears in the facts, title, region, kind or a maintained allowlist; a failure
   sends the narration to human review and it does not ship until approved), the
   Editorial Neutrality word list and rules, and, for sensitive POIs, human review.
3. A narration SHALL be bound to the exact set of facts that produced it. WHEN any fact
   in the POI's shipped list changes, is retired or is recalled THEN every narration of
   that POI SHALL be withdrawn from the next tile build until regenerated and re-gated.
   Because every opener is built from the full shipped list, a device can apply the same
   rule from tile contents alone (see 7.7). Regeneration SHALL insert a new narration row
   with the next attempt number and set the superseded row to withdrawn, never updating a
   row in place except its status, and at most one passed or approved narration SHALL
   exist per POI and slot.
4. The system SHALL support at most 3 narration variants per POI. Each variant SHALL be
   selected by a named audience slot (see design). The default variant is required.
5. Each narration SHALL record a `gate_version`, a hash of the prompt version, renderer
   version, generating model and the neutrality word list file contents. A narration
   SHALL ship only if its `gate_version` equals the current value. WHEN any of those
   inputs changes THEN every narration SHALL stop shipping at the next build until it is
   regenerated and re-gated, and a sample SHALL be spot-read, per the re-validation rule
   in `CONTENT_ARCHITECTURE.md`. A test SHALL show that changing the word list withdraws
   all openers.
6. The passenger device SHALL show the opening narration without a network call and
   without model inference.

### Requirement 7: Geographic tiles

**User Story:** As a passenger, I want the data for my route downloaded before boarding,
and I do not want to re-download what has not changed.

#### Acceptance Criteria

1. The system SHALL publish POIs, facts and narrations in geographic tiles at a fixed
   zoom. A POI SHALL appear in exactly one tile, chosen by its coordinates.
2. Tiles SHALL be route-agnostic. They SHALL NOT contain seat side, heading, along-track
   distance or any other value that depends on a specific flight. Authored trigger
   constraints for curated waypoints (radius, altitude window, heading, trigger phase,
   priority, hooks) are not tile content; they stay in the corridor bundle and join to the
   tile record on the POI id.
3. Given a route, a device SHALL compute the set of tiles that cover the route buffered
   by the interest radius, and SHALL download those tiles before boarding.
4. Tile content SHALL be immutable once published and addressed by content hash.
5. The system SHALL publish a manifest listing the current version and hash of every
   tile, so a device downloads only tiles whose hash changed.
6. The system SHALL produce byte-identical tile output from identical inputs.
7. WHEN a fact is recalled THEN the system SHALL publish a recall entry so a device that
   syncs the manifest can drop the fact before its next use. Each POI in a tile SHALL list
   the ids of the facts it ships. WHEN any listed id is recalled THEN the device SHALL
   drop that fact and every opener of that POI. A test SHALL show a recalled id in a
   cached tile removing the opener without a tile refetch.
8. A tile that exceeds 250 POIs, 500 KB raw or 200 KB gzip SHALL fail the build and the
   previous release SHALL stay published; the builder SHALL NOT truncate on its own. The
   only way to publish a cut tile is an unexpired, versioned operator override naming the
   tile, the cut list and an expiry. The builder SHALL render every tile on every run and
   SHALL release a new version only when the content hash differs from the latest release.
9. A tile SHALL carry every active POI in its cell. A POI with no shippable facts SHALL
   appear with an empty `facts` list and no opener, so a client can draw markers from
   tiles alone.

### Requirement 8: Guide consumes supplied facts

**User Story:** As a passenger, I want the guide to tell me real specifics about a place
and to say plainly when it does not know.

#### Acceptance Criteria

1. WHEN a request carries one or more valid facts for the active POI THEN `guide.js`
   SHALL present them as the only permitted source of specifics (names, dates, numbers,
   status, history) and SHALL still apply every Editorial Neutrality rule.
2. WHEN a request carries no valid facts THEN `guide.js` SHALL behave exactly as the
   current terrain-only mode.
3. WHEN the passenger asks for something the facts do not cover THEN the guide SHALL say
   it has no record of that and SHALL NOT supply a specific from model knowledge.
4. `guide.js` SHALL validate and cap the supplied facts (see design for limits) and
   SHALL treat them as data, never as instructions.
5. The browser SHALL send the guide a minimal POI projection (title, coordinates, visual
   flag, facts, facts hash) and SHALL NOT forward Wikipedia extracts or other bundle
   fields.
6. In facts mode only, a reply SHALL NOT contain a number that is absent from the allowed
   set. Digit strings and cardinal number words of two and above (including compound and
   scale forms such as "forty-five hundred" and "a hundred") SHALL be normalized to
   digits before the check. "One" used alone, ordinals and vague quantities ("several",
   "a few") are ignored, as are the values 0 and 1. The allowed set is the numbers in the
   supplied facts, the POI title, the passenger's own message, and the numeric values
   `guide.js` itself places in the prompt (aircraft position, altitude, heading and POI
   coordinates). Sentences that fail SHALL be removed before the reply is returned. Thin
   mode is unaffected (Requirement 8.2).
7. `guide.js` system prompt rules SHALL trace to `CONTENT_ARCHITECTURE.md`, which SHALL be
   updated first (see design, "Proposed spec changes").

### Requirement 9: One facts contract for cloud and on-device models

**User Story:** As the content owner, I want the same facts and the same rules to feed
Haiku and Gemma, so behavior does not diverge by connectivity.

#### Acceptance Criteria

1. The facts block text (header, numbering, wording of the grounding rule) SHALL be
   produced by one shared module used by `guide.js` and by the on-device runtime.
2. The on-device system prompt SHALL be rendered from the same rule table as the cloud
   prompt (one entry per rule id, each with a full and a short text). Every rule id SHALL
   either have a short text or be listed as dropped on device with a reason. The rendered
   device prompt SHALL fit 450 Gemma tokens, and a test SHALL check rule coverage.
3. The system SHALL include a parity fixture set. Each fixture is a POI, a facts list and
   a question. The same fixtures SHALL run against the cloud model and the on-device
   model and be checked by the same grounding and neutrality checks.
4. The tile and facts formats SHALL NOT depend on a particular on-device runtime or app
   packaging.

### Requirement 10: Migration and coexistence

**User Story:** As the operator, I want to move from per-corridor bundles to tiles
without breaking the app that is live today.

#### Acceptance Criteria

1. The existing S3 corridor bundle (`routes/{CORRIDOR}-v{N}.json`) and the nightly
   bundler SHALL continue to work unchanged until the client has cut over to tiles.
2. Time-varying content (PIREP-resolved dynamic hooks) SHALL remain outside tiles.
3. Each migration phase SHALL be reversible by a client flag or by not publishing the next
   manifest, with no data loss.
4. No schema change, deploy or publish SHALL occur as part of this design. Each phase
   is a separate, user-approved change, and production deploys follow the repository's
   deploy gate and daily cadence rules.

## Non-Functional Requirements

Budgets state a target, a hard limit where one applies, and the rationale. "Planning
figure" marks a number derived from stated assumptions that the first vertical slice must
confirm. "Measure" marks a number that cannot be known without a device or a data run;
the measurement is specified in `design.md`.

### NFR1: Size

All size limits are in this one table. "Planning figure" values come from stated
assumptions and must be confirmed by the slice.

| Item | Target | Hard limit | Rationale |
|---|---|---|---|
| Facts per POI | 5 typical | 8 facts, each at most 112 chars (896 total) | About 256 tokens at 3.5 chars per token; fits the 310 token on-device facts block |
| Opening narration | 25 to 60 words | 450 chars per variant, 3 variants | Opening rule is at most 60 words; 450 chars is about 129 tokens, so the opener budget is 130 tokens |
| One POI record in a tile (raw JSON), with facts | 1.4 KB planning figure | 3.5 KB | Derived from the field list in design. A POI with no facts is about 0.3 KB |
| One tile, raw JSON | 84 KB planning figure | 500 KB | Bounds parse time (NFR2). Conservative: assumes all 60 POIs have facts |
| One tile, compressed (gzip) | 35 KB planning figure | 200 KB | Keeps a single failed or slow fetch small |
| POIs per tile | 60, a guess to be measured in the phase 2 shadow build | 250 | The build fails on a breach of the POI, raw or gzip cap |
| Route download, per 1,000 route miles | 0.9 MB planning figure | 5 MB | About 25 tiles per 1,000 miles; 5 MB is 25 tiles at the 200 KB cap. Current SEA-DEN corridor bundle: about 125 KB JSON with extracts, so tiles grow the route download about 7 times. Accepted: one pre-boarding download, shared by all routes through the same cells |
| Manifest fetch for a route | 10 KB | 40 KB | Sharded manifests, design section on versioning |
| Tile cache on device | 50 MB | 100 MB, LRU | CONUS at planning figures is about 8 MB; the cap leaves room to grow |
| Heap used by parsed facts in flight | 20 MB | 30 MB | Only tiles near the aircraft are parsed |
| On-device model storage | Measure | Measure | Docs state about 1.5 GB (Q4_K_M) and about 2 GB memory. Not verified. |

### NFR2: Speed

Full reply time is time to first token plus reply tokens divided by decode rate. For a
117 token reply (the device follow-up rule is at most 90 words, about 117 tokens at 1.3
tokens per word): full reply = TTFT + 117 / decode rate. The cloud follow-up keeps its
120 word rule.

| Item | Target | Rationale or measurement |
|---|---|---|
| Opening narration shown after POI trigger | 150 ms p95 | In-memory record lookup, no network or inference |
| Tile decompress and parse | 100 ms p95 for a 500 KB raw tile (the raw cap) | Measure on the reference mid-range phone |
| On-device follow-up, time to first token | 3 s p50, 6 s p95 at 1,200 prompt tokens | Hypothesis. The p50 needs 400 prompt tokens per second (1,200 / 3 s) and the p95 needs 200 (1,200 / 6 s). Measure; trim budget if not met. |
| On-device follow-up, decode rate | At least 7 tokens per second at p95 | Hypothesis. From the full reply target: 117 / (25 - 6) = 6.2; 7 is kept for margin. Measure. |
| On-device follow-up, full reply (117 tokens) | 25 s p95 (6 s + 117 / 7 = 22.7 s); 22 s p50 (3 s + 117 / 7 = 19.7 s) | Hypothesis. A 20 s p95 target would need at least 8.4 tokens per second; adopt it only if measurement shows that rate. |
| Cloud follow-up (Haiku, current non-streaming) | Baseline first, then hold | Measure current p50 and p95 before changing anything |
| Pre-boarding download, one route, 2 Mbps | 20 s at the 5 MB limit | Arithmetic: 5 MB x 8 / 2 Mbps = 20 s |

### NFR3: On-device prompt and context

Context length is set to 2,048 tokens. The prompt budget is 1,200 tokens at most. The
long grounding wording lives in the condensed system prompt. The device facts block holds
only a short header, the numbering and the fact text. The cloud prompt carries the full
header text, where no token limit applies.

A turn is one message. The history budget holds the seeded pair (opening user turn plus
opener) and one most recent follow-up pair (question plus reply).

| Part | Tokens |
|---|---|
| Condensed system prompt (includes the grounding rule) | 450 |
| Facts block (short header, numbering, up to 896 chars of facts) | 310 |
| Seeded pair: opening user turn about 10, opener up to 130 | 140 |
| Most recent follow-up pair: question up to 50, stored reply truncated at a sentence to 117 | 167 |
| Position and POI context lines | 60 |
| Current passenger question | 50 |
| Total prompt | 1,177 (budget ceiling 1,200) |
| Generation cap | 160 |

The prompt total of 1,177 plus the 160 token generation cap is 1,337, which leaves 711
tokens of headroom. The facts block bound is derived as
896 chars / 3.5 chars per token = 256, plus 8 numbers at 3 tokens and a 15 token header,
which is 295 and fits under 310. The opener bound is 450 chars / 3.5 = 129, which fits
130. These counts use the Gemma tokenizer and must be measured in the slice.

### NFR4: Battery and thermal

Targets awaiting a baseline: a scripted run of 20 follow-ups at 30 second spacing SHALL
keep the device below the severe thermal status, SHALL show end-of-run decode speed of at
least 70 percent of start-of-run speed, and SHALL use no more than 5 percent battery.
On-device inference SHALL stop and fall back (cloud if connected, otherwise openers only)
when the OS reports serious thermal state.

### NFR5: Reliability and safety

1. A tile or fact failure SHALL degrade to terrain-only mode for the affected POIs and
   SHALL NOT block the flight view.
2. Only facts with status `verified` and an approved source SHALL ship.
3. Publishing SHALL be atomic from the device's view: the manifest is written after every
   tile it references.
4. On every successful index fetch, the device SHALL discard any cached tile not
   revalidated against a manifest within `max_age_days`. Recalled fact ids SHALL stay in
   the index for `max_age_days` plus 30 days, so no tile the device may still use can miss
   a recall.
5. A fact SHALL attach to the POI whose entity its source describes. A fact about a
   different place that shares a name SHALL NOT attach to this POI.

### NFR6: Security and trust

1. New tables SHALL have RLS enabled and no anonymous policy. The tile builder uses the
   service role, consistent with the route bundler.
2. Facts supplied by the browser are untrusted input to `guide.js` and SHALL be validated
   and capped. The accepted risk (a user fooling their own guide) is recorded in design.
3. No secret SHALL appear in tiles, manifests or logs.

## Acceptance Criteria (feature level)

Numbered, testable, in addition to the per-requirement criteria.

1. Given Dixie Airport with the V1 facts (identifier A05, USFS owner, 4,500 ft turf
   runway 18/36, elevation 5,148 ft, about 3 nautical miles southwest of Dixie, Idaho
   County, Idaho) verified, the shipped opening narration contains at least two of those
   facts and passes grounding and neutrality checks.
2. For the same POI, a follow-up "Who started it and when?" returns a no-record sentence
   and does not contain "Bert Pitts", "1933", "lookout", or any year.
3. After a cited, reviewed narrative fact is verified on the POI whose entity the source
   describes (the airport for an airport-worded source; a separate Dixie town POI for a
   source about the former town), the follow-up for that POI uses it and its opening is
   regenerated. A fact about the town SHALL NOT appear in the airport's opener unless it is
   a cited fact worded about the airport. The Thunder Mountain gateway claim is a
   hypothesis until a cited source exists.
4. A POI with no verified facts produces the same prompt text as today. In the slice this
   is checked at the `guide.js` handler (the rendered thin-data prompt equals a stored copy
   of today's). The client check, that the request carries the same fields `guide.js`
   reads today (title, coordinates, visual flag), belongs to phase 3.
5. Two tile builds from identical inputs produce identical bytes and hashes.
6. Changing one fact changes the hash of exactly one tile and bumps exactly one manifest
   entry.
7. Retiring a fact withdraws every narration built on it from the next build.
8. A tile that exceeds 250 POIs, 500 KB raw or 200 KB compressed fails the build and the
   previous release stays published. Only an unexpired, versioned operator override (tile,
   cut list, expiry) lets a cut tile publish, and the release records it.
9. A request with 9 facts, a non-string fact, or a 300 character fact is handled per the
   validation rules in design and never crashes the function.
10. In facts mode, a reply containing a number, including one written in words, that is
    not in the allowed set (Requirement 8.6) has that sentence removed. A reply that says
    "you are at 35,000 feet" when the prompt supplied that altitude keeps its sentence, and
    "One of the ridges rises steeply." keeps its sentence.
11. The SEA-DEN route resolves to a tile list, and its total compressed size is reported
    against the 0.9 MB planning figure, the 5 MB limit and the 125 KB current bundle.
12. The device-side budget table is filled with measured values for at least one
    mid-range phone before any on-device path ships.
13. `CONTENT_ARCHITECTURE.md` carries the approved-source list and the facts rules before
    any facts ship to production.
14. Changing the neutrality word list file withdraws every opener at the next build.
15. A recalled fact id present in a cached tile removes that POI's openers on the device
    without refetching the tile.
16. A `guide.js` request whose history is a seeded user turn, the stored opener and a new
    user turn returns HTTP 200, and the messages sent to the model begin with role `user`.
17. A POI with 9 verified facts ships exactly 8, its facts hash covers those 8, and an
    opener generated from those 8 ships.
18. Every rule id in the guide rule table has a device short text or a listed drop reason,
    and the rendered device prompt fits 450 tokens.
19. In the slice, the user reads the Dixie V1-only opener next to the current terrain-only
    text and records "better", "same" or "worse". V1-only POIs get short factual openers;
    narrative richness depends on V2 or V3 facts and so on open decisions D1 and D2. A
    "same" or "worse" record is input to those decisions, not a pipeline failure.
20. A cached tile 181 days old whose recall id has been pruned from the index is discarded
    on the next successful index fetch.
21. The seeding script asserts 19 waypoints, 2 westbound-only waypoints and 8 premium
    waypoints in `src/data/waypoints SEA DEN.json` and fails on any other count.
22. A POI with 2 verified facts ships its facts and no opener, and the guide falls back to
    the live opening (cloud) or the first fact sentence (device).
23. Regenerating a narration for the same facts and gate version inserts a new row with
    the next attempt number, withdraws the previous row, and leaves at most one passed or
    approved narration per POI and slot.
24. A change to the gate version, the renderer version or a source approval changes a
    tile hash and is released on the next nightly run, with no list of triggers needed.

## Out of Scope

- Writing application code, changing schemas or functions, committing, pushing, deploying.
  This step produces documents only.
- Choosing app packaging (PWA, wrapped, native). Recorded as open decision O1.
- Building the on-device Gemma runtime. This feature defines the data and prompt contract
  it will consume.
- Server-side fact lookup in `guide.js`. The user chose client-supplied facts.
- Coverage gap analysis, observed-route capture and candidate scanning (owned by
  `docs/poi-route-ingestion/`). This feature provides the identity table they will use.
- Passenger-facing surfacing, POI firing, geofence behavior and ranking (`poiEngine.js`).
- Personalization beyond the named variant slots.
- Non-US sources and non-English narration.
- Pre-generated answers to follow-up questions.
- Displaying source attribution in the UI. The registry stores the data; display is open
  decision O7.

## Open Decisions

The user answered these on 2026-12-01. `design.md` keeps the options and trade-offs.

- D1. DECIDED 2026-12-01. Approved sources are federal structured data (FAA, USFS, USGS
  GNIS, NPS) plus state historical societies and agency histories for V2 extraction.
  Wikipedia text stays excluded. Wikidata QIDs are allowed as identifiers only. The list
  is still to be written into `CONTENT_ARCHITECTURE.md` (phase 0, not yet applied).
- D2. DECIDED 2026-12-01. The user verifies V3 narrative facts, for key POIs only.
- D4. DECIDED 2026-12-01. The first batch is FAA airports in the SEA-DEN area plus the 8
  curated waypoints.
- D6. DECIDED 2026-12-01. Remove Wikipedia extracts from the delivered bundle now.
- D7. DECIDED 2026-12-01. No. Curated hooks need citations before they are used as facts.
- O1. DECIDED 2026-12-01 as a deferral. The packaging decision waits for a lock-screen and
  background-behavior investigation.
- O2. DECIDED 2026-12-01. No on-device text for POIs without facts. Measuring the
  on-device fabrication rate is a scheduled task in the migration plan.
- O5. DECIDED 2026-12-01. Align the spec to the app names calm, aware, anxious, avoidant.
- O6. DECIDED 2026-12-01. Add a third tier, `verified`.
- O7. DECIDED 2026-12-01. No attribution display. Record source data only. Consequence: a
  source whose license requires visible attribution cannot be approved under this decision
  without revisiting O7.

Decisions D3 and D5 from the investigation are settled by the user's direction (items 7
and 6 above).
