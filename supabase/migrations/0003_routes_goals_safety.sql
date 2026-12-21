-- STRIDE AI — Migration 0003: Routes, Offline Sync Meta, Custom Goals, Safety Contacts
-- Safe to run after 0001_initial_schema.sql and 0002_health_and_advanced_features.sql

-- ============================================================================
-- SAVED ROUTES (DRAWN, AI-GENERATED, OR CONVERTED FROM ACTIVITIES)
-- ============================================================================

create table if not exists public.saved_routes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 140),
  description text check (description is null or char_length(description) <= 1000),
  sport_type public.sport_type not null default 'running',
  source text not null default 'drawn' check (source in ('drawn', 'ai_generated', 'activity_converted')),
  distance_meters double precision not null default 0 check (distance_meters >= 0),
  estimated_duration_sec integer not null default 0 check (estimated_duration_sec >= 0),
  waypoints jsonb not null default '[]'::jsonb,
  geometry jsonb not null default '[]'::jsonb,
  summary_polyline text,
  turn_notes jsonb not null default '[]'::jsonb,
  is_public boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_saved_routes_user on public.saved_routes (user_id, created_at desc);

drop trigger if exists saved_routes_updated_at on public.saved_routes;
create trigger saved_routes_updated_at
  before update on public.saved_routes
  for each row execute function public.handle_updated_at();

-- ============================================================================
-- CUSTOM PERSONAL GOALS (WEEKLY / MONTHLY / YEARLY)
-- ============================================================================

create table if not exists public.user_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  sport_type public.sport_type,
  goal_type text not null check (goal_type in ('distance', 'duration', 'activities', 'elevation')),
  period text not null check (period in ('weekly', 'monthly', 'yearly')),
  target_value double precision not null check (target_value > 0),
  unit text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_goals_user on public.user_goals (user_id, is_active);

-- ============================================================================
-- SAFETY EMERGENCY CONTACTS
-- ============================================================================

create table if not exists public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  phone text not null check (char_length(phone) between 5 and 30),
  relationship text check (relationship is null or char_length(relationship) <= 40),
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_emergency_contacts_user on public.emergency_contacts (user_id);

-- Prevent duplicate live beacon rows per session (concurrent POST hardening)
create unique index if not exists idx_live_beacons_user_session_uniq
  on public.live_beacons (user_id, session_id);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.saved_routes enable row level security;
alter table public.user_goals enable row level security;
alter table public.emergency_contacts enable row level security;

drop policy if exists saved_routes_select on public.saved_routes;
create policy saved_routes_select on public.saved_routes for select to authenticated
  using (auth.uid() = user_id or is_public = true);
drop policy if exists saved_routes_insert on public.saved_routes;
create policy saved_routes_insert on public.saved_routes for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists saved_routes_update on public.saved_routes;
create policy saved_routes_update on public.saved_routes for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists saved_routes_delete on public.saved_routes;
create policy saved_routes_delete on public.saved_routes for delete to authenticated
  using (auth.uid() = user_id);

drop policy if exists user_goals_all on public.user_goals;
create policy user_goals_all on public.user_goals for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists emergency_contacts_all on public.emergency_contacts;
create policy emergency_contacts_all on public.emergency_contacts for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
