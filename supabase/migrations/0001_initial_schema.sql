-- STRIDE AI — Initial PostgreSQL + PostGIS Schema & Row Level Security
-- Compatible with Supabase PostgreSQL 15+

-- Enable required extensions
create extension if not exists "pgcrypto";
create extension if not exists "postgis";

-- ============================================================================
-- ENUMS
-- ============================================================================

do $$ begin
  create type public.sport_type as enum ('running', 'walking', 'hiking', 'cycling');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.activity_status as enum ('recording', 'completed', 'interrupted', 'discarded');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.visibility_level as enum ('public', 'followers', 'private');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.activity_source as enum (
    'web_gps',
    'gpx_import',
    'tcx_import',
    'fit_import',
    'apple_health',
    'health_connect',
    'garmin',
    'fitbit'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.unit_system as enum ('km', 'mi');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.challenge_type as enum ('distance', 'duration', 'activities', 'elevation');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.integration_status as enum ('not_connected', 'manual_import', 'connected', 'error');
exception when duplicate_object then null; end $$;

-- ============================================================================
-- HELPER FUNCTIONS
-- ============================================================================

create or replace function public.handle_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================================
-- PROFILES
-- ============================================================================

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text unique not null check (char_length(username) between 3 and 32 and username ~ '^[a-z0-9_]+$'),
  display_name text not null check (char_length(display_name) between 1 and 80),
  avatar_url text,
  bio text check (bio is null or char_length(bio) <= 400),
  city text,
  country text,
  preferred_unit public.unit_system not null default 'km',
  max_heart_rate integer check (max_heart_rate is null or max_heart_rate between 100 and 240),
  resting_heart_rate integer check (resting_heart_rate is null or resting_heart_rate between 30 and 120),
  weight_kg numeric(5,2) check (weight_kg is null or weight_kg between 25 and 300),
  privacy_default public.visibility_level not null default 'followers',
  privacy_zone_meters integer not null default 200 check (privacy_zone_meters between 0 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at
  before update on public.profiles
  for each row execute function public.handle_updated_at();

-- Automatically provision a profile on auth.users signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_username text;
  final_username text;
  display text;
begin
  display := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    split_part(coalesce(new.email, 'athlete'), '@', 1)
  );
  base_username := lower(regexp_replace(display, '[^a-zA-Z0-9_]+', '_', 'g'));
  base_username := left(trim(both '_' from base_username), 20);
  if char_length(base_username) < 3 then
    base_username := 'athlete';
  end if;
  final_username := base_username || '_' || substr(replace(new.id::text, '-', ''), 1, 6);

  insert into public.profiles (id, username, display_name, avatar_url)
  values (
    new.id,
    final_username,
    left(display, 80),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- FOLLOWS
-- ============================================================================

create table if not exists public.follows (
  follower_id uuid not null references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_no_self check (follower_id <> following_id)
);

create index if not exists idx_follows_following on public.follows (following_id);

-- Helper used in RLS policies
create or replace function public.can_view_user_content(target_user_id uuid, item_visibility public.visibility_level)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    target_user_id = auth.uid()
    or item_visibility = 'public'
    or (
      item_visibility = 'followers'
      and exists (
        select 1
        from public.follows f
        where f.follower_id = auth.uid()
          and f.following_id = target_user_id
      )
    );
$$;

-- ============================================================================
-- ACTIVITIES
-- ============================================================================

create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  client_session_id text not null,
  title text not null check (char_length(title) between 1 and 140),
  description text check (description is null or char_length(description) <= 2000),
  sport_type public.sport_type not null,
  status public.activity_status not null default 'completed',
  visibility public.visibility_level not null default 'followers',
  source public.activity_source not null default 'web_gps',
  external_id text,

  started_at timestamptz not null,
  ended_at timestamptz,
  elapsed_time_sec integer not null default 0 check (elapsed_time_sec >= 0),
  moving_time_sec integer not null default 0 check (moving_time_sec >= 0),
  paused_time_sec integer not null default 0 check (paused_time_sec >= 0),

  distance_meters double precision not null default 0 check (distance_meters >= 0),
  elevation_gain_m double precision not null default 0 check (elevation_gain_m >= 0),
  elevation_loss_m double precision not null default 0 check (elevation_loss_m >= 0),
  min_altitude_m double precision,
  max_altitude_m double precision,

  avg_speed_mps double precision not null default 0 check (avg_speed_mps >= 0),
  max_speed_mps double precision not null default 0 check (max_speed_mps >= 0),
  avg_pace_sec_per_km double precision,
  best_pace_sec_per_km double precision,

  avg_heart_rate integer check (avg_heart_rate is null or avg_heart_rate between 30 and 240),
  max_heart_rate integer check (max_heart_rate is null or max_heart_rate between 30 and 240),
  estimated_calories integer check (estimated_calories is null or estimated_calories >= 0),

  route_geom geography(LineString, 4326),
  start_point geography(Point, 4326),
  end_point geography(Point, 4326),
  summary_polyline text,

  point_count integer not null default 0 check (point_count >= 0),
  filtered_point_count integer not null default 0 check (filtered_point_count >= 0),
  gps_quality_score integer check (gps_quality_score is null or gps_quality_score between 0 and 100),
  missing_data_notes jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint activities_user_client_session_uniq unique (user_id, client_session_id)
);

create index if not exists idx_activities_user_started on public.activities (user_id, started_at desc);
create index if not exists idx_activities_sport_started on public.activities (sport_type, started_at desc);
create index if not exists idx_activities_visibility_started on public.activities (visibility, started_at desc);
create index if not exists idx_activities_route_gist on public.activities using gist (route_geom);
create index if not exists idx_activities_start_gist on public.activities using gist (start_point);

drop trigger if exists activities_updated_at on public.activities;
create trigger activities_updated_at
  before update on public.activities
  for each row execute function public.handle_updated_at();

-- ============================================================================
-- ACTIVITY GPS POINTS
-- ============================================================================

create table if not exists public.activity_points (
  id bigserial primary key,
  activity_id uuid not null references public.activities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  client_point_id text not null,
  seq integer not null check (seq >= 0),
  segment_index integer not null default 0 check (segment_index >= 0),
  recorded_at timestamptz not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  geom geography(Point, 4326) generated always as (ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography) stored,
  altitude_m double precision,
  accuracy_m double precision,
  altitude_accuracy_m double precision,
  speed_mps double precision,
  heading_deg double precision,
  heart_rate integer,
  cadence integer,
  is_filtered_out boolean not null default false,
  filter_reason text,
  created_at timestamptz not null default now(),

  constraint activity_points_dedup_uniq unique (activity_id, client_point_id)
);

create index if not exists idx_activity_points_activity_seq on public.activity_points (activity_id, seq);
create index if not exists idx_activity_points_geom_gist on public.activity_points using gist (geom);

-- ============================================================================
-- ACTIVITY SPLITS
-- ============================================================================

create table if not exists public.activity_splits (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.activities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  split_number integer not null check (split_number > 0),
  distance_meters double precision not null check (distance_meters >= 0),
  elapsed_time_sec double precision not null check (elapsed_time_sec >= 0),
  moving_time_sec double precision not null check (moving_time_sec >= 0),
  avg_pace_sec_per_km double precision,
  avg_speed_mps double precision,
  elevation_delta_m double precision not null default 0,
  avg_heart_rate integer,
  start_seq integer not null default 0,
  end_seq integer not null default 0,
  constraint activity_splits_uniq unique (activity_id, split_number)
);

create index if not exists idx_activity_splits_activity on public.activity_splits (activity_id, split_number);

-- ============================================================================
-- PERSONAL RECORDS
-- ============================================================================

create table if not exists public.personal_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  activity_id uuid references public.activities (id) on delete set null,
  sport_type public.sport_type not null,
  record_type text not null,
  value_numeric double precision not null,
  unit text not null,
  achieved_at timestamptz not null,
  updated_at timestamptz not null default now(),
  constraint personal_records_uniq unique (user_id, sport_type, record_type)
);

create index if not exists idx_personal_records_user on public.personal_records (user_id, sport_type);

-- ============================================================================
-- SOCIAL: LIKES, COMMENTS, CHALLENGES
-- ============================================================================

create table if not exists public.activity_likes (
  activity_id uuid not null references public.activities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (activity_id, user_id)
);

create table if not exists public.activity_comments (
  id uuid primary key default gen_random_uuid(),
  activity_id uuid not null references public.activities (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_activity_comments_activity on public.activity_comments (activity_id, created_at asc);

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 3 and 120),
  description text not null default '',
  sport_type public.sport_type,
  challenge_type public.challenge_type not null,
  target_value double precision not null check (target_value > 0),
  unit text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  constraint challenges_dates_valid check (ends_at > starts_at)
);

create table if not exists public.challenge_participants (
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  progress_value double precision not null default 0,
  completed_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (challenge_id, user_id)
);

-- ============================================================================
-- AI COACH CONVERSATIONS
-- ============================================================================

create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  activity_id uuid references public.activities (id) on delete set null,
  title text not null default 'New Coaching Session',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_conversations_user on public.ai_conversations (user_id, updated_at desc);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system', 'tool')),
  content text not null default '',
  parts jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_messages_conversation on public.ai_messages (conversation_id, created_at asc);

-- ============================================================================
-- HEALTH INTEGRATIONS
-- ============================================================================

create table if not exists public.health_integrations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null check (provider in ('apple_health', 'health_connect', 'garmin', 'fitbit', 'gpx', 'tcx', 'fit')),
  status public.integration_status not null default 'not_connected',
  last_synced_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint health_integrations_uniq unique (user_id, provider)
);

-- ============================================================================
-- SERVERLESS RATE LIMITING & DATA EXPORTS
-- ============================================================================

create table if not exists public.rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  request_count integer not null default 1,
  primary key (bucket_key, window_start)
);

create table if not exists public.data_exports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'completed' check (status in ('pending', 'completed', 'failed')),
  created_at timestamptz not null default now()
);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================

alter table public.profiles enable row level security;
alter table public.follows enable row level security;
alter table public.activities enable row level security;
alter table public.activity_points enable row level security;
alter table public.activity_splits enable row level security;
alter table public.personal_records enable row level security;
alter table public.activity_likes enable row level security;
alter table public.activity_comments enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_participants enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.health_integrations enable row level security;
alter table public.rate_limits enable row level security;
alter table public.data_exports enable row level security;

-- Profiles: authenticated users can discover athlete profiles; only owners mutate
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (true);
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated with check (auth.uid() = id);
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles for delete to authenticated using (auth.uid() = id);

-- Follows
drop policy if exists follows_select on public.follows;
create policy follows_select on public.follows for select to authenticated using (true);
drop policy if exists follows_insert on public.follows;
create policy follows_insert on public.follows for insert to authenticated with check (auth.uid() = follower_id);
drop policy if exists follows_delete on public.follows;
create policy follows_delete on public.follows for delete to authenticated using (auth.uid() = follower_id);

-- Activities
drop policy if exists activities_select on public.activities;
create policy activities_select on public.activities for select to authenticated
  using (public.can_view_user_content(user_id, visibility));
drop policy if exists activities_insert on public.activities;
create policy activities_insert on public.activities for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists activities_update on public.activities;
create policy activities_update on public.activities for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists activities_delete on public.activities;
create policy activities_delete on public.activities for delete to authenticated
  using (auth.uid() = user_id);

-- Activity GPS points: STRICTLY owner-only direct access to raw GPS coordinates!
-- Other athletes see privacy-trimmed route geometry via server-side route handlers.
drop policy if exists activity_points_select on public.activity_points;
create policy activity_points_select on public.activity_points for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists activity_points_insert on public.activity_points;
create policy activity_points_insert on public.activity_points for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists activity_points_update on public.activity_points;
create policy activity_points_update on public.activity_points for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists activity_points_delete on public.activity_points;
create policy activity_points_delete on public.activity_points for delete to authenticated
  using (auth.uid() = user_id);

-- Splits
drop policy if exists activity_splits_select on public.activity_splits;
create policy activity_splits_select on public.activity_splits for select to authenticated
  using (
    exists (
      select 1 from public.activities a
      where a.id = activity_id
        and public.can_view_user_content(a.user_id, a.visibility)
    )
  );
drop policy if exists activity_splits_insert on public.activity_splits;
create policy activity_splits_insert on public.activity_splits for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists activity_splits_delete on public.activity_splits;
create policy activity_splits_delete on public.activity_splits for delete to authenticated
  using (auth.uid() = user_id);

-- Personal records
drop policy if exists personal_records_select on public.personal_records;
create policy personal_records_select on public.personal_records for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists personal_records_write on public.personal_records;
create policy personal_records_write on public.personal_records for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Likes
drop policy if exists activity_likes_select on public.activity_likes;
create policy activity_likes_select on public.activity_likes for select to authenticated
  using (
    exists (
      select 1 from public.activities a
      where a.id = activity_id and public.can_view_user_content(a.user_id, a.visibility)
    )
  );
drop policy if exists activity_likes_insert on public.activity_likes;
create policy activity_likes_insert on public.activity_likes for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.activities a
      where a.id = activity_id and public.can_view_user_content(a.user_id, a.visibility)
    )
  );
drop policy if exists activity_likes_delete on public.activity_likes;
create policy activity_likes_delete on public.activity_likes for delete to authenticated
  using (auth.uid() = user_id);

-- Comments
drop policy if exists activity_comments_select on public.activity_comments;
create policy activity_comments_select on public.activity_comments for select to authenticated
  using (
    exists (
      select 1 from public.activities a
      where a.id = activity_id and public.can_view_user_content(a.user_id, a.visibility)
    )
  );
drop policy if exists activity_comments_insert on public.activity_comments;
create policy activity_comments_insert on public.activity_comments for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.activities a
      where a.id = activity_id and public.can_view_user_content(a.user_id, a.visibility)
    )
  );
drop policy if exists activity_comments_delete on public.activity_comments;
create policy activity_comments_delete on public.activity_comments for delete to authenticated
  using (auth.uid() = user_id);

-- Challenges
drop policy if exists challenges_select on public.challenges;
create policy challenges_select on public.challenges for select to authenticated
  using (is_public or creator_id = auth.uid());
drop policy if exists challenges_insert on public.challenges;
create policy challenges_insert on public.challenges for insert to authenticated
  with check (auth.uid() = creator_id);
drop policy if exists challenges_update on public.challenges;
create policy challenges_update on public.challenges for update to authenticated
  using (auth.uid() = creator_id) with check (auth.uid() = creator_id);
drop policy if exists challenges_delete on public.challenges;
create policy challenges_delete on public.challenges for delete to authenticated
  using (auth.uid() = creator_id);

-- Challenge participants
drop policy if exists challenge_participants_select on public.challenge_participants;
create policy challenge_participants_select on public.challenge_participants for select to authenticated
  using (
    exists (
      select 1 from public.challenges c
      where c.id = challenge_id and (c.is_public or c.creator_id = auth.uid())
    )
  );
drop policy if exists challenge_participants_insert on public.challenge_participants;
create policy challenge_participants_insert on public.challenge_participants for insert to authenticated
  with check (auth.uid() = user_id);
drop policy if exists challenge_participants_update on public.challenge_participants;
create policy challenge_participants_update on public.challenge_participants for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists challenge_participants_delete on public.challenge_participants;
create policy challenge_participants_delete on public.challenge_participants for delete to authenticated
  using (auth.uid() = user_id);

-- AI Conversations & Messages (strictly private to owner)
drop policy if exists ai_conversations_all on public.ai_conversations;
create policy ai_conversations_all on public.ai_conversations for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists ai_messages_all on public.ai_messages;
create policy ai_messages_all on public.ai_messages for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Health Integrations (strictly private to owner)
drop policy if exists health_integrations_all on public.health_integrations;
create policy health_integrations_all on public.health_integrations for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Data Exports (strictly private to owner)
drop policy if exists data_exports_all on public.data_exports;
create policy data_exports_all on public.data_exports for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Rate limits: no direct client access (service role only)
drop policy if exists rate_limits_deny_all on public.rate_limits;
create policy rate_limits_deny_all on public.rate_limits for all to authenticated using (false);
