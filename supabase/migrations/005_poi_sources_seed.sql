-- Migration 005: Register the approved FAA source
--
-- NOT APPLIED. Run after 004, and only after review. Decision D1 (2026-12-01) approved
-- FAA, USFS, USGS GNIS and NPS as structured sources, and state historical societies for V2.
-- Only the FAA source is registered here because it is the only one the first batch uses.
-- Add the others in their own migration when a build needs them.
--
-- approval_ref points at the written approval: docs/hybrid-guide/CONTENT_ARCHITECTURE.md,
-- section "Verified Facts and Approved Sources".

insert into poi_sources (source_id, name, publisher, url_template, license, attribution, approved, approval_ref)
values (
  'faa_nasr',
  'FAA NASR Airport data',
  'Federal Aviation Administration',
  'https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/',
  'US government public data',
  'Federal Aviation Administration',
  true,
  'CONTENT_ARCHITECTURE.md, Verified Facts and Approved Sources, Approved sources (D1, 2026-12-01)'
)
on conflict (source_id) do nothing;
