-- STRIDE AI — Migration 0002: Advanced Health, Sensors, Weather, Gear, Live Beacon & Readiness
-- Safe to run after 0001_initial_schema.sql

-- ============================================================================
-- EXTEND ACTIVITIES WITH WEATHER, GAP, TRIMP, HR ZONES, RPE, GEAR & DEBRIEF
-- ============================================================================

alter table public.activities
  add column if not exists rpe integer check (rpe is null or rpe between 1 and 10),
  add column if not exists gear_id uuid,
  add column if not exists weather_data jsonb,
  add column if not exists ai_debrief jsonb,
  add column if not exists grade_adjusted_pace_sec_per_km double precision,
  add column if not exists trimp_load double precision,
  add column if not exists hr_zone_seconds jsonb,
  add column if not exists aerobic_efficiency double precision,
  add column if not exists cardiac_drift_pct double precision;

-- ============================================================================
-- GEAR ITEMS (SHOES / BIKES)
-- ============================================================================

create table if not exists public.gear_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  brand text check (brand is null or char_length(brand) <= 80),
  category text not null check (category in ('shoes', 'bike', 'other')) default 'shoes',
  total_distance_meters double precision not null default 0 check (total_distance_meters >= 0),
  max_distance_meters double precision not null default 600000 check (max_distance_meters > 0),
  is_default boolean not null default false,
  is_retired boolean not null default false,
  notes text check (notes is null or char_length(notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_gear_items_user on public.gear_items (user_id, is_retired);

do $$ begin
  alter table public.activities
    add constraint activities_gear_fk
    foreign key (gear_id) references public.gear_items (id) on delete set null;
exception when duplicate_object then null; end $$;

drop trigger if exists gear_items_updated_at on public.gear_items;
create trigger gear_items_updated_at
  before update on public.gear_items
  for each row execute function public.handle_updated_at();

-- ============================================================================
-- READINESS CHECK-INS (DAILY SUBJECTIVE + RESTING HR + SLEEP)
-- ============================================================================

create table if not exists public.readiness_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  checkin_date date not null,
  sleep_hours numeric(4,2) check (sleep_hours is null or sleep_hours between 0 and 24),
  resting_heart_rate integer check (resting_heart_rate is null or resting_heart_rate between 30 and 140),
  mood integer check (mood is null or mood between 1 and 5),
  soreness integer check (soreness is null or soreness between 1 and 5),
  energy integer check (energy is null or energy between 1 and 5),
  notes text check (notes is null or char_length(notes) <= 600),
  source text not null default 'manual' check (source in ('manual', 'zepp_life')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint readiness_user_date_uniq unique (user_id, checkin_date)
);

create index if not exists idx_readiness_user_date on public.readiness_checkins (user_id, checkin_date desc);

-- ============================================================================
-- DAILY HEALTH METRICS (ZEPP LIFE / MI BAND 3 IMPORTS & WEARABLE SUMMARIES)
-- ============================================================================

create table if not exists public.health_metrics_daily (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  metric_date date not null,
  steps integer check (steps is null or steps >= 0),
  distance_meters double precision check (distance_meters is null or distance_meters >= 0),
  active_calories integer check (active_calories is null or active_calories >= 0),
  avg_heart_rate integer check (avg_heart_rate is null or avg_heart_rate between 30 and 240),
  min_heart_rate integer check (min_heart_rate is null or min_heart_rate between 25 and 220),
  max_heart_rate integer check (max_heart_rate is null or max_heart_rate between 30 and 250),
  deep_sleep_min integer check (deep_sleep_min is null or deep_sleep_min >= 0),
  light_sleep_min integer check (light_sleep_min is null or light_sleep_min >= 0),
  awake_min integer check (awake_min is null or awake_min >= 0),
  source text not null default 'zepp_life' check (source in ('zepp_life', 'manual', 'mi_band_ble')),
  raw_meta jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint health_metrics_user_date_uniq unique (user_id, metric_date)
);

create index if not exists idx_health_metrics_user_date on public.health_metrics_daily (user_id, metric_date desc);

-- ============================================================================
-- LIVE SAFETY BEACONS (TIME-LIMITED, TOKEN-SCOPED SHARING)
-- ============================================================================

create table if not exists public.live_beacons (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token text not null unique check (char_length(token) >= 16),
  session_id text not null,
  sport_type public.sport_type not null,
  title text not null default 'Live Activity',
  is_active boolean not null default true,
  last_lat double precision,
  last_lng double precision,
  last_distance_meters double precision not null default 0,
  last_elapsed_sec integer not null default 0,
  last_pace_sec_per_km double precision,
  last_heart_rate integer,
  trail_coords jsonb not null default '[]'::jsonb,
  last_updated_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_live_beacons_token on public.live_beacons (token);
create index if not exists idx_live_beacons_user on public.live_beacons (user_id, is_active);

-- ============================================================================
-- UPDATE HEALTH INTEGRATIONS PROVIDER CHECK FOR ZEPP LIFE / MI BAND 3
-- ============================================================================

alter table public.health_integrations drop constraint if exists health_integrations_provider_check;
alter table public.health_integrations add constraint health_integrations_provider_check
  check (provider in ('apple_health', 'health_connect', 'garmin', 'fitbit', 'gpx', 'tcx', 'fit', 'zepp_life', 'mi_band_ble'));

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.gear_items enable row level security;
alter table public.readiness_checkins enable row level security;
alter table public.health_metrics_daily enable row level security;
alter table public.live_beacons enable row level security;

drop policy if exists gear_items_all on public.gear_items;
create policy gear_items_all on public.gear_items for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists readiness_checkins_all on public.readiness_checkins;
create policy readiness_checkins_all on public.readiness_checkins for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists health_metrics_daily_all on public.health_metrics_daily;
create policy health_metrics_daily_all on public.health_metrics_daily for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Owners manage their own live beacons; unauthenticated/viewer reads go through
-- the server-side token-checked API route using the service role client.
drop policy if exists live_beacons_owner_all on public.live_beacons;
create policy live_beacons_owner_all on public.live_beacons for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
