-- STRIDE AI — Migration 0005: WebAuthn Passkeys & Revocable Trusted Devices
-- Safe & idempotent to run after 0001–0004 migrations.

-- ============================================================================
-- 1. WEBAUTHN PASSKEYS (FINGERPRINT / FACE ID / WINDOWS HELLO)
-- ============================================================================

create table if not exists public.passkeys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  credential_id text not null unique,
  public_key text not null,
  counter bigint not null default 0 check (counter >= 0),
  device_type text not null default 'singleDevice' check (device_type in ('singleDevice', 'multiDevice')),
  backed_up boolean not null default false,
  transports text[] not null default '{}',
  label text not null default 'Passkey' check (char_length(label) between 1 and 80),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

create index if not exists idx_passkeys_user on public.passkeys (user_id, created_at desc);

-- ============================================================================
-- 2. SINGLE-USE WEBAUTHN CHALLENGES (SERVERLESS-SAFE, 5-MIN TTL)
-- ============================================================================

create table if not exists public.webauthn_challenges (
  id uuid primary key default gen_random_uuid(),
  challenge text not null unique,
  purpose text not null check (purpose in ('register', 'authenticate')),
  user_id uuid references public.profiles (id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_webauthn_challenges_exp on public.webauthn_challenges (expires_at);

-- ============================================================================
-- 3. REVOCABLE TRUSTED DEVICES (SHA-256 HASHED TOKEN — NEVER PLAINTEXT)
-- ============================================================================

create table if not exists public.trusted_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token_hash text not null unique check (char_length(token_hash) = 64),
  label text not null default 'Trusted Device' check (char_length(label) between 1 and 80),
  user_agent text check (user_agent is null or char_length(user_agent) <= 240),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists idx_trusted_devices_user_active
  on public.trusted_devices (user_id, revoked_at, expires_at);

-- ============================================================================
-- 4. ROW LEVEL SECURITY (STRICT OWNER-ONLY READ; SERVICE_ROLE MUTATIONS)
-- ============================================================================

alter table public.passkeys enable row level security;
alter table public.webauthn_challenges enable row level security;
alter table public.trusted_devices enable row level security;

drop policy if exists passkeys_select_own on public.passkeys;
create policy passkeys_select_own on public.passkeys
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists passkeys_delete_own on public.passkeys;
create policy passkeys_delete_own on public.passkeys
  for delete to authenticated
  using (auth.uid() = user_id);

-- No policies for anon/authenticated on webauthn_challenges: strictly service_role only.
drop policy if exists trusted_devices_select_own on public.trusted_devices;
create policy trusted_devices_select_own on public.trusted_devices
  for select to authenticated
  using (auth.uid() = user_id);
