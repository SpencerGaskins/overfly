# poi-facts pipeline (local)

Verified POI facts: seed, opener generation and tile build. Design:
`docs/poi-facts/design.md`. Everything here reads and writes local files under the
repository `.local` folder (gitignored). Nothing in this folder connects to Supabase or S3.

## Run locally

```
node lambda/poi-facts/build.mjs                  # copy src/shared modules into ./shared (rerun after editing them)
node lambda/poi-facts/seed.mjs --file .local/faa/NASR-2026-11-26-APT_CSV.zip --emit-sql .local/seed/seed.sql
node lambda/poi-facts/generate-openers.mjs --poi A05 --provider fixture
node lambda/poi-facts/build-tiles.mjs --out .local/tiles
node --test "tests/poi-facts/*.test.mjs"
```

The FAA zip is the public NASR 28 day airport CSV file. The slice used the cycle effective
2026-11-26: `https://nfdc.faa.gov/webContent/28DaySub/extra/26_Nov_2026_APT_CSV.zip`.
Check the current cycle on the FAA NASR subscription page before a new run.

Outputs: `.local/poi-data/*.json` (pois, poi_xref, poi_facts, poi_sources, pending_facts,
poi_narrations, review-queue, rejected, seed-summary), `.local/faa/` (raw snapshot and
`snapshot-manifest.json`), `.local/tiles/` (tiles, manifests, `index.json`, `releases.json`).

## Rules the code enforces

- Facts come from approved sources only (D1). Only `faa_nasr` is registered.
- Each fact has a source id and a locator. A pending record (`docs/poi-facts/pending-facts.json`) is never a fact and never ships.
- A POI with fewer than 3 shippable facts ships facts and no opener. A POI with no facts ships `facts: []` and no text (O2).
- Tier `verified` (O6) marks POIs whose content is official structured data without a hand written seed.
- Distance from the city is in nautical miles. The NASR layout PDF does not say so; the FAA Airport Master Record Data Dictionary does (see `faa.mjs`).
- Owner names are published for publicly owned airports only. A privately owned airport gets no owner fact.

## NOT RUN: steps that need production access

None of these was executed by the build. Run them yourself, in this order, after review.
The dev workflow rule applies: dev first, one deploy per day, ask before any production step.

1. Apply the migrations to a local or throwaway Supabase project first, then to the hosted
   project in the Supabase SQL editor (UNRUN):
   `supabase/migrations/004_poi_facts.sql`, then `supabase/migrations/005_poi_sources_seed.sql`.
2. Load the seed rows (UNRUN). Review `.local/seed/seed.sql`, then paste it into the SQL editor.
   It inserts only into `pois`, `poi_xref` and `poi_facts` and is wrapped in one transaction.
3. Upload the raw FAA snapshot (UNRUN). The key follows the logging steering format:
   ```
   aws s3 cp .local/faa/NASR-2026-11-26-APT_CSV.zip s3://flightlevel-routes/poi-source/raw/2026/12/01/NASR-2026-11-26-APT_CSV.zip --cache-control "private, no-store"
   ```
   Use the real upload date in the key. This bucket path is private.
4. Publish tiles (UNRUN), in this order: tiles, manifests, `index.json` last.
   ```
   aws s3 cp .local/tiles/v1 s3://flightlevel-routes/tiles/v1 --recursive --content-encoding gzip --content-type application/json --cache-control "public, max-age=31536000, immutable"
   aws s3 cp .local/tiles/manifest s3://flightlevel-routes/tiles/manifest --recursive --content-type application/json --cache-control "public, max-age=300"
   aws s3 cp .local/tiles/index.json s3://flightlevel-routes/tiles/index.json --content-type application/json --cache-control "public, max-age=300"
   ```
5. Bucket policy and CORS for `tiles/*` (UNRUN, new artifact; no bucket policy exists in the repo today).
   Public `s3:GetObject` on `tiles/*` only; `poi-source/*` stays private; CORS allows GET from the app origins.
   Review the existing bucket policy first, because `put-bucket-policy` replaces it:
   ```
   aws s3api get-bucket-policy --bucket flightlevel-routes
   aws s3api put-bucket-policy --bucket flightlevel-routes --policy file://tiles-public-read-policy.json
   aws s3api put-bucket-cors --bucket flightlevel-routes --cors-configuration file://tiles-cors.json
   ```
   `tiles-public-read-policy.json` would allow `s3:GetObject` on `arn:aws:s3:::flightlevel-routes/tiles/*` for principal `*`.
   `tiles-cors.json` would allow GET and HEAD from the app origins. Neither file exists yet; write them with the existing CORS pattern.
6. Lambda IAM and function (UNRUN). `lambda/infra.yaml` grants the route bundler `s3:PutObject` and `s3:GetObject` on `routes/*` only. A tile builder role would need both actions on `tiles/*` and `poi-source/*`. `infra.yaml` was not edited.
7. Opener generation with a model (UNRUN). Check the model id against the API first with the model check from the dev workflow rule, then:
   ```
   ANTHROPIC_API_KEY=... node lambda/poi-facts/generate-openers.mjs --provider anthropic
   ```
   Only Dixie has a fixture opener; the Anthropic provider is written but has never run.
