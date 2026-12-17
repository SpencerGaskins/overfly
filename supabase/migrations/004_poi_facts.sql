-- Migration 004: Verified POI facts pipeline (canonical POIs, facts, openers, tile releases)
--
-- NOT APPLIED. This file is a proposal. It has not been run against any database,
-- including the hosted Supabase project. Apply it only after review, to a local or
-- throwaway project first. Design: docs/poi-facts/design.md section 1 (as corrected
-- by findings M1 to M4). Source of tables and columns: that section.
--
-- Posture matches 002: RLS is enabled on every table with no policy, so the anon and
-- authenticated roles see nothing. The pipeline uses the service role, which bypasses RLS.
-- Table names do not collide with routes, wikipedia_pois or premium_pois (supabase/schema.sql).
--
-- Additions to the design's column list, both from decisions after the design was written:
--   pois.tier     O6: third tier 'verified' next to 'premium' and 'curated'.
--   pois.aliases  the FAA name is kept as an alias when the title is overridden (A05).

-- ---------------------------------------------------------------- pois
create table if not exists pois (
  poi_id       text primary key check (poi_id ~ '^fl_[0-9a-hjkmnp-tv-z]{10}$'),
  title        text not null,
  aliases      text[] not null default '{}',
  lat          numeric(8,5) not null check (lat between -90 and 90),
  lon          numeric(9,5) not null check (lon between -180 and 180),
  kind         text not null,
  region       text,
  existence    text not null default 'unknown' check (existence in ('extant', 'ruins', 'gone', 'unknown')),
  requires_visual_confirmation boolean not null default false,
  register     text,
  priority     smallint not null default 5,
  tier         text not null default 'verified' check (tier in ('premium', 'curated', 'verified')),
  -- Slippy tile at zoom 7. Matches src/shared/tileMath.js pointToTile. Every function is
  -- immutable, so this is a stored generated column. If a Postgres version rejects the
  -- expression as not immutable, replace it with a plain column kept by a trigger.
  tile_z7      text generated always as (
    '7/' || (floor((lon::float8 + 180) / 360 * 128))::int::text
         || '/' ||
    (floor((1 - ln(tan(radians(lat::float8)) + 1 / cos(radians(lat::float8))) / pi()) / 2 * 128))::int::text
  ) stored,
  status       text not null default 'active' check (status in ('active', 'retired', 'merged')),
  merged_into  text references pois (poi_id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  rev          integer not null default 1
);
create index if not exists pois_tile_z7_idx on pois (tile_z7) where status = 'active';

-- ---------------------------------------------------------------- poi_xref (M3)
create table if not exists poi_xref (
  xref_id bigint generated always as identity primary key,
  poi_id  text not null references pois (poi_id),
  scheme  text not null check (scheme in ('wikidata', 'faa', 'gnis', 'nps', 'wikipedia_pageid', 'legacy_waypoint')),
  value   text not null,
  active  boolean not null default true
);
-- One active POI per upstream id (Requirement 1.3).
create unique index if not exists poi_xref_active_uq on poi_xref (scheme, value) where active;
create index if not exists poi_xref_poi_idx on poi_xref (poi_id);

-- ---------------------------------------------------------------- poi_sources
create table if not exists poi_sources (
  source_id    text primary key,
  name         text not null,
  publisher    text,
  url_template text,
  license      text,
  attribution  text,
  approved     boolean not null default false,
  approval_ref text
);

-- ---------------------------------------------------------------- poi_facts
create table if not exists poi_facts (
  fact_id        text primary key check (fact_id ~ '^f_[0-9a-f]{8}$'),
  poi_id         text not null references pois (poi_id),
  field_key      text not null,
  vclass         text not null check (vclass in ('V1', 'V2', 'V3')),
  value          jsonb,
  statement      text check (statement is null or char_length(statement) <= 112),
  evidence       text,
  source_id      text not null references poi_sources (source_id),
  locator        text not null check (char_length(btrim(locator)) > 0),
  snapshot_key   text,
  source_version text,
  retrieved_at   timestamptz not null,
  sensitive      boolean not null default false,
  status         text not null check (status in ('draft', 'auto_checked', 'spot_check_pending', 'in_review', 'verified', 'rejected', 'retired')),
  checks         jsonb,
  verified_by    text,
  verified_at    timestamptz,
  supersedes     text references poi_facts (fact_id),
  rank           smallint not null default 5,
  created_at     timestamptz not null default now(),
  -- V1 carries a typed value; V2 and V3 carry a statement. V2 also carries the quote.
  check ((vclass = 'V1' and value is not null) or (vclass <> 'V1' and statement is not null)),
  check (vclass <> 'V2' or evidence is not null)
);
create index if not exists poi_facts_poi_idx on poi_facts (poi_id, status);

-- Append-only: these columns never change. A corrected fact is a new row with supersedes set.
create or replace function poi_facts_immutable() returns trigger language plpgsql as $$
begin
  if new.value     is distinct from old.value
     or new.statement is distinct from old.statement
     or new.evidence  is distinct from old.evidence
     or new.source_id is distinct from old.source_id
     or new.locator   is distinct from old.locator
     or new.poi_id    is distinct from old.poi_id then
    raise exception 'poi_facts is append-only: % cannot change value, statement, evidence, source_id, locator or poi_id', old.fact_id;
  end if;
  return new;
end $$;
drop trigger if exists poi_facts_immutable_trg on poi_facts;
create trigger poi_facts_immutable_trg before update on poi_facts
  for each row execute function poi_facts_immutable();

create or replace function poi_facts_no_delete() returns trigger language plpgsql as $$
begin
  raise exception 'poi_facts rows are never deleted; set status to retired';
end $$;
drop trigger if exists poi_facts_no_delete_trg on poi_facts;
create trigger poi_facts_no_delete_trg before delete on poi_facts
  for each row execute function poi_facts_no_delete();

-- pois.rev bump on fact status change. Informational: reports use it, tile selection does not (M2).
create or replace function poi_facts_bump_rev() returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status then
    update pois set rev = rev + 1, updated_at = now() where poi_id = new.poi_id;
  end if;
  return new;
end $$;
drop trigger if exists poi_facts_bump_rev_trg on poi_facts;
create trigger poi_facts_bump_rev_trg after update on poi_facts
  for each row execute function poi_facts_bump_rev();

-- ---------------------------------------------------------------- poi_narrations (M1)
create table if not exists poi_narrations (
  narration_id     text primary key,
  poi_id           text not null references pois (poi_id),
  slot             text not null check (slot in ('std', 'anxious', 'left', 'right')),
  text             text not null,
  facts_hash       text not null,
  model            text,
  prompt_version   text,
  renderer_version text,
  gate_version     text not null,
  gate             jsonb,
  status           text not null check (status in ('pending', 'passed', 'failed', 'in_review', 'approved', 'withdrawn')),
  generated_at     timestamptz,
  attempt          smallint not null default 1
);
-- Repeated attempts for one input do not clash. The unique key that rejected them is gone.
create unique index if not exists poi_narrations_attempt_uq
  on poi_narrations (poi_id, slot, facts_hash, gate_version, attempt);
-- At most one shippable row per POI and slot. Withdraw the old row in the same transaction
-- that promotes the new one.
create unique index if not exists poi_narrations_one_live_uq
  on poi_narrations (poi_id, slot) where status in ('passed', 'approved');

-- ---------------------------------------------------------------- gate config, releases, overrides, runs
create table if not exists poi_gate_config (
  singleton            boolean primary key default true check (singleton),
  current_gate_version text not null
);
insert into poi_gate_config (singleton, current_gate_version) values (true, 'unset')
  on conflict (singleton) do nothing;

create table if not exists tile_releases (
  tile_id          text not null,
  version          integer not null,
  content_hash     text not null,
  bytes_raw        integer not null,
  bytes_gz         integer not null,
  poi_count        integer not null,
  built_at         timestamptz not null default now(),
  override_version integer,
  primary key (tile_id, version)
);

create table if not exists tile_overrides (
  tile_id      text not null,
  version      integer not null,
  cut_poi_ids  jsonb not null,
  reason       text not null,
  created_by   text not null,
  expires_at   timestamptz not null,
  primary key (tile_id, version)
);

create table if not exists poi_pipeline_runs (
  run_id      bigint generated always as identity primary key,
  kind        text not null,
  status      text not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  counts      jsonb,
  error       text
);

-- ---------------------------------------------------------------- shipped list (only definition of what ships)
-- Verified facts from approved sources, for an active POI, ordered by rank then fact_id, first 8.
create or replace function shipped_fact_ids(p_poi_id text) returns text[]
language sql stable as $$
  select coalesce(array(
    select f.fact_id
      from poi_facts f
      join poi_sources s on s.source_id = f.source_id and s.approved
      join pois p on p.poi_id = f.poi_id and p.status = 'active'
     where f.poi_id = p_poi_id and f.status = 'verified'
     order by f.rank, f.fact_id
     limit 8
  ), '{}'::text[])
$$;

-- First 12 hex of SHA-256 over the ordered ids joined by a comma. Null for an empty list.
create or replace function shipped_facts_hash(p_poi_id text) returns text
language sql stable as $$
  select case when cardinality(ids) = 0 then null
              else left(encode(sha256(convert_to(array_to_string(ids, ','), 'UTF8')), 'hex'), 12) end
    from (select shipped_fact_ids(p_poi_id) as ids) t
$$;

create or replace view v_shippable_facts with (security_invoker = true) as
  select u.ord, f.*
    from pois p
    cross join lateral unnest(shipped_fact_ids(p.poi_id)) with ordinality as u(fact_id, ord)
    join poi_facts f on f.fact_id = u.fact_id;

create or replace view v_shippable_narrations with (security_invoker = true) as
  select n.*
    from poi_narrations n
    join poi_gate_config c on true
   where n.status in ('passed', 'approved')
     and n.facts_hash = shipped_facts_hash(n.poi_id)
     and n.gate_version = c.current_gate_version;

-- ---------------------------------------------------------------- merge (M3)
-- One transaction: deactivate the loser's xrefs, then insert the same pairs on the survivor.
-- The partial unique index makes the insert legal only after the deactivation.
create or replace function merge_pois(p_loser text, p_survivor text) returns void
language plpgsql as $$
declare
  v_schemes text[];
  v_values  text[];
begin
  if p_loser = p_survivor then raise exception 'cannot merge a POI into itself'; end if;
  if not exists (select 1 from pois where poi_id = p_survivor and status = 'active') then
    raise exception 'survivor % is not an active POI', p_survivor;
  end if;
  select coalesce(array_agg(scheme), '{}'), coalesce(array_agg(value), '{}')
    into v_schemes, v_values
    from poi_xref where poi_id = p_loser and active;
  update poi_xref set active = false where poi_id = p_loser and active;
  insert into poi_xref (poi_id, scheme, value, active)
    select p_survivor, t.s, t.v, true from unnest(v_schemes, v_values) as t(s, v);
  update pois set status = 'merged', merged_into = p_survivor, updated_at = now(), rev = rev + 1
   where poi_id = p_loser;
end $$;

-- ---------------------------------------------------------------- RLS, no policies (matches 002)
alter table pois              enable row level security;
alter table poi_xref          enable row level security;
alter table poi_sources       enable row level security;
alter table poi_facts         enable row level security;
alter table poi_narrations    enable row level security;
alter table poi_gate_config   enable row level security;
alter table tile_releases     enable row level security;
alter table tile_overrides    enable row level security;
alter table poi_pipeline_runs enable row level security;

revoke all on pois, poi_xref, poi_sources, poi_facts, poi_narrations, poi_gate_config,
  tile_releases, tile_overrides, poi_pipeline_runs from anon, authenticated;
revoke all on v_shippable_facts, v_shippable_narrations from anon, authenticated;
-- Retire a POI by setting status; rows are not deleted.
revoke delete on pois from public;
