-- STRIDE AI — Migration 0004: Security, Privacy, Atomic Rate Limits & Integrity Fixes
-- Safe & idempotent to run after 0001, 0002, and 0003 migrations.
--
-- IMPORTANT ROLLOUT NOTE:
-- This migration tightens direct PostgREST SELECT policies on `profiles`, `activities`,
-- `saved_routes`, and `follows`, and introduces safe public views:
--   - `public.public_profiles`
--   - `public.public_activities`
--   - `public.public_saved_routes`
-- Non-owner reads in server routes/services should query those views (or the service-role
-- client with explicit privacy-zone trimming) rather than reading base tables directly.

-- ============================================================================
-- 1. INDEXES (L-06)
-- ============================================================================

create index if not exists idx_activities_gear_id
  on public.activities (gear_id)
  where gear_id is not null;

create index if not exists idx_saved_routes_public
  on public.saved_routes (is_public, created_at desc)
  where is_public = true;

-- ============================================================================
-- 2. CROSS-USER GEAR OWNERSHIP INTEGRITY TRIGGER (H-04)
-- ============================================================================

create or replace function public.enforce_activity_gear_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.gear_id is not null then
    if not exists (
      select 1
      from public.gear_items g
      where g.id = new.gear_id
        and g.user_id = new.user_id
    ) then
      raise exception 'gear_id % does not belong to user %', new.gear_id, new.user_id
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists activities_enforce_gear_owner on public.activities;
create trigger activities_enforce_gear_owner
  before insert or update of gear_id, user_id on public.activities
  for each row execute function public.enforce_activity_gear_owner();

-- ============================================================================
-- 3. SAFE NON-OWNER VIEWS (C-04)
--    Omits biometrics, privacy settings, raw GPS coordinates, and private diary data.
-- ============================================================================

create or replace view public.public_profiles
with (security_invoker = false) as
select
  p.id,
  p.username,
  p.display_name,
  p.avatar_url,
  p.bio,
  p.city,
  p.country,
  p.created_at
from public.profiles p;

revoke all on public.public_profiles from public, anon;
grant select on public.public_profiles to authenticated, service_role;

create or replace view public.public_activities
with (security_invoker = false) as
select
  a.id,
  a.user_id,
  a.title,
  a.description,
  a.sport_type,
  a.status,
  a.visibility,
  a.source,
  a.started_at,
  a.ended_at,
  a.elapsed_time_sec,
  a.moving_time_sec,
  a.paused_time_sec,
  a.distance_meters,
  a.elevation_gain_m,
  a.elevation_loss_m,
  a.min_altitude_m,
  a.max_altitude_m,
  a.avg_speed_mps,
  a.max_speed_mps,
  a.avg_pace_sec_per_km,
  a.best_pace_sec_per_km,
  a.avg_heart_rate,
  a.max_heart_rate,
  a.estimated_calories,
  a.point_count,
  a.filtered_point_count,
  a.gps_quality_score,
  a.missing_data_notes,
  a.rpe,
  a.weather_data,
  a.grade_adjusted_pace_sec_per_km,
  a.trimp_load,
  a.hr_zone_seconds,
  a.aerobic_efficiency,
  a.cardiac_drift_pct,
  a.created_at,
  a.updated_at
from public.activities a
where public.can_view_user_content(a.user_id, a.visibility);

revoke all on public.public_activities from public, anon;
grant select on public.public_activities to authenticated, service_role;

create or replace view public.public_saved_routes
with (security_invoker = false) as
select
  r.id,
  r.user_id,
  r.name,
  r.description,
  r.sport_type,
  r.source,
  r.distance_meters,
  r.estimated_duration_sec,
  r.turn_notes,
  r.is_public,
  r.created_at,
  r.updated_at
from public.saved_routes r
where r.user_id = auth.uid() or r.is_public = true;

revoke all on public.public_saved_routes from public, anon;
grant select on public.public_saved_routes to authenticated, service_role;

-- ============================================================================
-- 4. TIGHTEN RLS POLICIES (C-04, H-04, M-06)
-- ============================================================================

-- Profiles: direct table reads restricted to owner (non-owners use public_profiles view)
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (auth.uid() = id);

-- Follows: restrict visibility to the follower or the followed athlete
drop policy if exists follows_select on public.follows;
create policy follows_select on public.follows for select to authenticated
  using (auth.uid() = follower_id or auth.uid() = following_id);

-- Activities: direct table reads restricted to owner so raw GPS geometry,
-- summary_polyline, and ai_debrief (journalPhotos lat/lng + voiceNotes) cannot
-- bypass privacy-zone trimming via direct PostgREST queries.
drop policy if exists activities_select on public.activities;
create policy activities_select on public.activities for select to authenticated
  using (auth.uid() = user_id);

-- Saved routes: direct table reads restricted to owner so public routes cannot
-- leak raw untrimmed waypoints/geometry/polyline directly via PostgREST.
drop policy if exists saved_routes_select on public.saved_routes;
create policy saved_routes_select on public.saved_routes for select to authenticated
  using (auth.uid() = user_id);

-- Activity splits: require parent activity ownership on insert
drop policy if exists activity_splits_insert on public.activity_splits;
create policy activity_splits_insert on public.activity_splits for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.activities a
      where a.id = activity_id
        and a.user_id = auth.uid()
    )
  );

-- Challenge participants: allow joining only public or creator-owned challenges;
-- block direct client updates to prevent leaderboard spoofing of progress_value/completed_at.
drop policy if exists challenge_participants_insert on public.challenge_participants;
create policy challenge_participants_insert on public.challenge_participants for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.challenges c
      where c.id = challenge_id
        and (c.is_public = true or c.creator_id = auth.uid())
    )
  );

drop policy if exists challenge_participants_update on public.challenge_participants;
create policy challenge_participants_update on public.challenge_participants for update to authenticated
  using (false) with check (false);

-- AI messages: verify parent conversation belongs to the authenticated user
drop policy if exists ai_messages_all on public.ai_messages;
create policy ai_messages_all on public.ai_messages for all to authenticated
  using (
    auth.uid() = user_id
    and exists (
      select 1
      from public.ai_conversations c
      where c.id = conversation_id
        and c.user_id = auth.uid()
    )
  )
  with check (
    auth.uid() = user_id
    and exists (
      select 1
      from public.ai_conversations c
      where c.id = conversation_id
        and c.user_id = auth.uid()
    )
  );

-- Restrict helper execution away from anon/public
revoke all on function public.can_view_user_content(uuid, public.visibility_level) from public, anon;
grant execute on function public.can_view_user_content(uuid, public.visibility_level) to authenticated, service_role;

-- ============================================================================
-- 5. ATOMIC RATE LIMITING RPC + OPPORTUNISTIC PRUNING (C-02, L-02)
-- ============================================================================

create or replace function public.check_and_increment_rate_limit(
  p_bucket_key text,
  p_max_requests integer,
  p_window_start timestamptz
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_bucket_key is null or char_length(p_bucket_key) = 0 then
    raise exception 'bucket_key must be non-empty';
  end if;

  if p_max_requests is null or p_max_requests <= 0 then
    return 1;
  end if;

  -- Opportunistically prune stale windows older than 2 hours (~5% of calls)
  if random() < 0.05 then
    delete from public.rate_limits
    where window_start < now() - interval '2 hours';
  end if;

  insert into public.rate_limits (bucket_key, window_start, request_count)
  values (p_bucket_key, p_window_start, 1)
  on conflict (bucket_key, window_start)
  do update set request_count = public.rate_limits.request_count + 1
  returning request_count into v_count;

  return v_count;
end;
$$;

revoke all on function public.check_and_increment_rate_limit(text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.check_and_increment_rate_limit(text, integer, timestamptz) to service_role;

create or replace function public.reset_rate_limit_bucket(
  p_bucket_key text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.rate_limits
  where bucket_key = p_bucket_key;
end;
$$;

revoke all on function public.reset_rate_limit_bucket(text) from public, anon, authenticated;
grant execute on function public.reset_rate_limit_bucket(text) to service_role;

-- ============================================================================
-- 6. ATOMIC JSONB & COUNTER RPC HELPERS (for api-services integration)
-- ============================================================================

create or replace function public.append_activity_journal_photo(
  p_activity_id uuid,
  p_user_id uuid,
  p_photo jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_photos jsonb;
begin
  if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.activities
  set ai_debrief = jsonb_set(
    coalesce(ai_debrief, '{}'::jsonb),
    '{journalPhotos}',
    coalesce(
      case
        when jsonb_typeof(coalesce(ai_debrief, '{}'::jsonb)->'journalPhotos') = 'array'
          then coalesce(ai_debrief, '{}'::jsonb)->'journalPhotos'
        else '[]'::jsonb
      end,
      '[]'::jsonb
    ) || jsonb_build_array(p_photo),
    true
  )
  where id = p_activity_id
    and user_id = p_user_id
  returning ai_debrief->'journalPhotos' into v_photos;

  return v_photos;
end;
$$;

revoke all on function public.append_activity_journal_photo(uuid, uuid, jsonb) from public, anon;
grant execute on function public.append_activity_journal_photo(uuid, uuid, jsonb) to authenticated, service_role;

create or replace function public.remove_activity_journal_photo(
  p_activity_id uuid,
  p_user_id uuid,
  p_photo_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_photos jsonb;
begin
  if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.activities
  set ai_debrief = jsonb_set(
    coalesce(ai_debrief, '{}'::jsonb),
    '{journalPhotos}',
    coalesce(
      (
        select jsonb_agg(elem)
        from jsonb_array_elements(
          case
            when jsonb_typeof(coalesce(ai_debrief, '{}'::jsonb)->'journalPhotos') = 'array'
              then coalesce(ai_debrief, '{}'::jsonb)->'journalPhotos'
            else '[]'::jsonb
          end
        ) as elem
        where elem->>'id' is distinct from p_photo_id
      ),
      '[]'::jsonb
    ),
    true
  )
  where id = p_activity_id
    and user_id = p_user_id
  returning ai_debrief->'journalPhotos' into v_photos;

  return v_photos;
end;
$$;

revoke all on function public.remove_activity_journal_photo(uuid, uuid, text) from public, anon;
grant execute on function public.remove_activity_journal_photo(uuid, uuid, text) to authenticated, service_role;

create or replace function public.append_activity_voice_note(
  p_activity_id uuid,
  p_user_id uuid,
  p_note jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_notes jsonb;
begin
  if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.activities
  set ai_debrief = jsonb_set(
    coalesce(ai_debrief, '{}'::jsonb),
    '{voiceNotes}',
    jsonb_build_array(p_note) || coalesce(
      case
        when jsonb_typeof(coalesce(ai_debrief, '{}'::jsonb)->'voiceNotes') = 'array'
          then coalesce(ai_debrief, '{}'::jsonb)->'voiceNotes'
        else '[]'::jsonb
      end,
      '[]'::jsonb
    ),
    true
  )
  where id = p_activity_id
    and user_id = p_user_id
  returning ai_debrief->'voiceNotes' into v_notes;

  return v_notes;
end;
$$;

revoke all on function public.append_activity_voice_note(uuid, uuid, jsonb) from public, anon;
grant execute on function public.append_activity_voice_note(uuid, uuid, jsonb) to authenticated, service_role;

create or replace function public.remove_activity_voice_note(
  p_activity_id uuid,
  p_user_id uuid,
  p_note_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_notes jsonb;
begin
  if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.activities
  set ai_debrief = jsonb_set(
    coalesce(ai_debrief, '{}'::jsonb),
    '{voiceNotes}',
    coalesce(
      (
        select jsonb_agg(elem)
        from jsonb_array_elements(
          case
            when jsonb_typeof(coalesce(ai_debrief, '{}'::jsonb)->'voiceNotes') = 'array'
              then coalesce(ai_debrief, '{}'::jsonb)->'voiceNotes'
            else '[]'::jsonb
          end
        ) as elem
        where elem->>'id' is distinct from p_note_id
      ),
      '[]'::jsonb
    ),
    true
  )
  where id = p_activity_id
    and user_id = p_user_id
  returning ai_debrief->'voiceNotes' into v_notes;

  return v_notes;
end;
$$;

revoke all on function public.remove_activity_voice_note(uuid, uuid, text) from public, anon;
grant execute on function public.remove_activity_voice_note(uuid, uuid, text) to authenticated, service_role;

create or replace function public.adjust_gear_distance(
  p_gear_id uuid,
  p_user_id uuid,
  p_delta_meters double precision
)
returns double precision
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total double precision;
begin
  if auth.role() <> 'service_role' and auth.uid() is distinct from p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.gear_items
  set total_distance_meters = greatest(0, total_distance_meters + p_delta_meters)
  where id = p_gear_id
    and user_id = p_user_id
  returning total_distance_meters into v_total;

  return v_total;
end;
$$;

revoke all on function public.adjust_gear_distance(uuid, uuid, double precision) from public, anon;
grant execute on function public.adjust_gear_distance(uuid, uuid, double precision) to authenticated, service_role;

create or replace function public.adjust_challenge_progress(
  p_challenge_id uuid,
  p_user_id uuid,
  p_delta double precision,
  p_completed_at timestamptz default null
)
returns double precision
language plpgsql
security definer
set search_path = public
as $$
declare
  v_progress double precision;
begin
  update public.challenge_participants
  set
    progress_value = greatest(0, progress_value + p_delta),
    completed_at = case
      when completed_at is not null then completed_at
      else p_completed_at
    end
  where challenge_id = p_challenge_id
    and user_id = p_user_id
  returning progress_value into v_progress;

  return v_progress;
end;
$$;

-- Strictly service-role only so authenticated clients cannot spoof leaderboard progress
revoke all on function public.adjust_challenge_progress(uuid, uuid, double precision, timestamptz) from public, anon, authenticated;
grant execute on function public.adjust_challenge_progress(uuid, uuid, double precision, timestamptz) to service_role;
