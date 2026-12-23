# STRIDE AI — Verified Bug Report

Comprehensive read-only audit conducted by a 4-specialist swarm (`gps-tracking`, `auth-security`, `api-services`, `ui-share-pwa`) on **2026-12-23**.

> Every entry below was verified directly against the repository source code. Zero files were modified during the audit.

**Summary:** 4 Critical · 30 High · 48 Medium · 30 Low (grouped & deduplicated across all 4 domains).

> **Status: RESOLVED (2026-12-23)** — Every bug (`C-01`–`C-04`, `H-01`–`H-30`, `M-01`–`M-48`, `L-01`–`L-30`) has been fixed in code and verified with:
> - `npm.cmd run typecheck` (`tsc --noEmit`): **0 errors**
> - `npm.cmd test` (`vitest run`): **11/11 test files, 45/45 tests passed**
> - `npm.cmd run build` (`next build --webpack`): **exit 0** (32/32 pages + Serwist `/sw.js`)
>
> **Manual rollout notes:**
> - Run [`supabase/migrations/0004_security_and_integrity_fixes.sql`](supabase/migrations/0004_security_and_integrity_fixes.sql) in the Supabase SQL Editor to activate the database-side atomic rate-limit RPC (`check_and_increment_rate_limit`), hardened RLS policies/views (`public_profiles`, `public_activities`, `public_saved_routes`), gear-owner trigger, and `activities(gear_id)` index.
> - **Note on `C-04` / `M-08`:** If you ever enable multi-user social sharing after applying `0004`, update non-owner read queries in `services/activities.ts`, `services/social.ts`, and `api/routes/[id]/route.ts` to read from the new `public_*` views. The `activity-media` Storage bucket stays `public: true` to preserve already-saved public URLs while enforcing magic-byte and owner-auth checks on upload/delete.
> - Push to GitHub to deploy to Vercel (remember `STRIDE_OWNER_EMAIL` & `STRIDE_PASSCODE` in Vercel env vars). Since `package.json` already has `@capacitor/share` and `@capacitor/filesystem`, grab the latest APK artifact from GitHub Actions when built.

---

## Critical

- [x] **C-01 · Stored XSS in City Heatmap popup** (`src/components/maps/city-heatmap-client.tsx:123-129`)
  - **Root cause:** Interpolates unescaped `props.title` and `props.id` (user-controlled / imported GPX `<name>`) into `.setHTML(...)`. (`route-map.tsx` safely uses `.setText`.)
  - **Impact:** Clicking a route line with HTML/JS in its title executes arbitrary JavaScript.

- [x] **C-02 · Non-atomic TOCTOU rate-limit bypass on passcode login** (`src/lib/security/rate-limit.ts:31-62`)
  - **Root cause:** `SELECT` → `INSERT`/`UPDATE` are separate non-atomic calls; Supabase JS v2 returns `{ error }` instead of throwing, and lines 39 & 53 ignore `{ error }`. Primary-key conflicts on `rate_limits(bucket_key, window_start)` fall through returning `allowed: true`.
  - **Impact:** Concurrent POST bursts to `/api/auth/passcode` bypass the 5/15m limit, enabling brute-force attacks against a 4-digit (`10⁴`) passcode.

- [x] **C-03 · Fail-open cron authentication** (`src/app/api/cron/weekly-summary/route.ts:14-18`)
  - **Root cause:** `if (secret && authHeader !== \`Bearer ${secret}\`)` skips auth completely when `CRON_SECRET` is unset or empty.
  - **Impact:** Any unauthenticated caller can GET `/api/cron/weekly-summary` and trigger Resend emails to every active user (DoS / email quota drain).

- [x] **C-04 · Direct PostgREST RLS bypass of GPS privacy zones, diary notes & biometrics** (`supabase/migrations/0001_initial_schema.sql:446-447,464-466`; `supabase/migrations/0003_routes_goals_safety.sql:78-79`)
  - **Root cause:** `profiles_select` uses `using (true)` (exposes `weight_kg`, `max_heart_rate`, `resting_heart_rate`, `privacy_default`, `privacy_zone_meters`). `activities_select` grants full-row `SELECT` (untrimmed `summary_polyline`, `route_geom`, `start_point`, `end_point`, plus `ai_debrief` containing `journalPhotos` raw `lat`/`lng` and `voiceNotes` transcripts). `saved_routes_select` exposes raw `waypoints`/`geometry`/`summary_polyline` for `is_public = true` routes without privacy trimming.
  - **Impact:** Any authenticated user querying Supabase REST directly with the public publishable key bypasses `trimRouteForPrivacy()` and reads exact home/start/end coordinates, private diary notes, and biometrics.

---

## High

### Auth, Security & Data Integrity

- [x] **H-01 · Expired 7-day session hijacks `/api/*` with `307` redirect (breaks re-login)** (`src/proxy.ts:8-12`; `src/lib/supabase/middleware.ts:86-101`)
  - **Root cause:** `proxy.ts` matches `/api/*`. When `stride_session_login_at` is >7 days old while a Supabase session cookie remains, `updateSession` calls `signOut()` and returns a `307` redirect to `/login?reason=session_expired` on every route including `POST /api/auth/passcode`, `/api/activities/sync`, `/api/beacon/[token]`, and `/api/health`.
  - **Impact:** Expired users cannot `POST /api/auth/passcode` to log back in; background GPS sync and public beacon reads fail; redundant remote `auth.getUser()` runs on every API request.

- [x] **H-02 · Hard 7-day session expiry is bypassable / self-renewing** (`src/lib/supabase/middleware.ts:79-87`; `src/lib/supabase/cookie-options.ts:37-40`)
  - **Root cause:** `withPersistentSessionCookie` slides Supabase auth cookie `maxAge` forward to 7 days on every refresh. The hard cap relies solely on client-held `stride_session_login_at`; if missing/deleted/non-finite (or if unchecked `supabase.auth.signOut()` at line 87 fails while line 96 deletes the cookie), lines 79-85 stamp a fresh 7-day clock.
  - **Impact:** Removing or blocking one cookie extends sessions indefinitely without re-authenticating.

- [x] **H-03 · Unauthenticated global passcode lockout DoS** (`src/app/api/auth/passcode/route.ts:74-96`)
  - **Root cause:** `passcode_login:global` (5 req / 15 min across all users combined) executes **before** `passcodeLoginSchema.safeParse(json)`.
  - **Impact:** Any anonymous client sending 5 empty/malformed POSTs every 15 minutes permanently locks the owner out of login.

- [x] **H-04 · RLS ownership & integrity holes** (`supabase/migrations/0001_initial_schema.sql:500-501,565-569,583-585`; `supabase/migrations/0002_health_and_advanced_features.sql:43-46`)
  - **Root cause:** `activity_splits_insert` only checks `auth.uid() = user_id` (no parent `activity_id` ownership check). `challenge_participants_insert` allows joining private challenges (`is_public = false`); `challenge_participants_update` lets users self-edit `progress_value`/`completed_at`. `ai_messages_all` skips parent `conversation_id` ownership. `activities.gear_id` FK doesn't verify `gear_items.user_id = activities.user_id`.
  - **Impact:** Via PostgREST, users can inject forged splits onto others' activities, join private challenges, spoof leaderboard scores, insert messages into others' AI thread IDs, or attach another user's gear UUID.

- [x] **H-05 · HTML injection in weekly summary emails** (`src/lib/email/resend.ts:27`, called by `src/app/api/cron/weekly-summary/route.ts:61-68`)
  - **Root cause:** `params.displayName` is interpolated raw into `<strong>${params.displayName}</strong>` without HTML escaping.
  - **Impact:** Any user setting an HTML display name injects arbitrary markup/phishing links into email bodies.

- [x] **H-06 · Privacy zone leak for short / same-start-end routes** (`src/features/gps/engine.ts:785-809`)
  - **Root cause:** When an entire route sits inside `radiusMeters`, `startIdx` stops at `len-2` and `endIdx > startIdx + 1` exits with `endIdx = len-1`. `endIdx - startIdx === 1` bypasses `if (endIdx - startIdx < 1)` and returns the last 2 points right at home.
  - **Impact:** Non-owner views leak home/start/end GPS coordinates on short routes.

- [x] **H-07 · Incomplete account export, silent errors & 1,000-row truncation** (`src/app/api/account/export/route.ts:4-44`)
  - **Root cause:** Omits 12 tables (`gear_items`, `readiness_checkins`, `health_metrics_daily`, `ai_messages`, `follows`, `activity_likes`, `activity_comments`, `challenge_participants`, `live_beacons`, `saved_routes`, `user_goals`, `emergency_contacts`); ignores `{ error }` on all queries and `data_exports.insert`; lacks `.range()` pagination; no rate limit or `Cache-Control: no-store`.
  - **Impact:** Returns HTTP 200 logged as `completed` with missing or silently truncated data.

- [x] **H-08 · Account deletion leaves orphaned public photos & stale cookies** (`src/app/api/account/delete/route.ts:4-28`)
  - **Root cause:** Never deletes objects in Storage bucket `activity-media/${user.id}/...` (public bucket created in `media/route.ts:17`). Runs `signOut()` *after* `deleteUser()`, ignores sign-out errors, never clears `SESSION_START_COOKIE`, and lacks server-side re-auth/confirmation/rate limit (prompt is client-only in `settings-client.tsx:71-74`).
  - **Impact:** Uploaded photos stay publicly accessible after account deletion; a single stolen/CSRF session request wipes the account.

- [x] **H-09 · PIN lock lockout bypasses** (`src/components/settings/pin-lock-settings.tsx:38-44,67-80`; `src/components/auth/pin-lock-gate.tsx:41-55`; `src/lib/security/pin-lock.ts:114-167,241-269`)
  - **Root cause:**
    1. `PinLockSettings` never checks `check.lockedOut` on Change/Remove PIN (unlimited guesses on unlocked device).
    2. `verifyPinAgainstRecord`/`verifyStoredPinLock` allow a correct PIN to succeed and reset `failedAttempts` even when `failedAttempts >= 5`.
    3. `PinLockGate.forcePasswordLogin` calls `resetPinFailedAttempts()` *before* `signOut()` succeeds (offline lockout reset).
    4. `readPinLockRecord` doesn't validate `failedAttempts` (`NaN + 1 = NaN`, so `>= 5` is always `false`) or `iterations` bounds (`0` throws / `1e8` freezes UI).
  - **Impact:** Physical attacker or offline user can bypass the 5-attempt PIN lockout. (Client-side storage lock is also inherently bypassable via DevTools; SSR payload renders underneath.)

### GPS, Live Tracking, Maps & Sensors

- [x] **H-10 · `Permissions-Policy` blocks microphone & camera everywhere** (`next.config.ts:42-43`)
  - **Root cause:** `Permissions-Policy: geolocation=(self), camera=(), microphone=()` denies mic and camera across web, PWA, and Capacitor WebView.
  - **Impact:** Voice Diary (`SpeechRecognition`) and camera APIs are blocked across the entire app.

- [x] **H-11 · Silent permanent death of GPS queue on any error** (`src/components/tracking/live-tracker.tsx:490-626`)
  - **Root cause:** `gpsQueueRef.current = gpsQueueRef.current.then(async () => ...)` has NO `.catch()`.
  - **Impact:** Any single throw (IndexedDB quota/abort/`InvalidStateError` on resume) permanently rejects the queue chain, silently killing GPS recording for the rest of the workout.

- [x] **H-12 · Auto-pause deadlock when `coords.speed === null`** (`src/components/tracking/live-tracker.tsx:526-574`)
  - **Root cause:** After >25s paused, `s.lastPoint` is stale so `evaluateGpsPoint` sets `isGap: true`, making `derivedSpeedMps = null`. The auto-resume check requires `derivedSpeedMps !== null`, so line 573 drops every future fix forever until manual resume.
  - **Impact:** Devices without `coords.speed` permanently freeze during auto-pause.

- [x] **H-13 · Auto-resume distance mismatch** (`src/components/tracking/live-tracker.tsx:559-602`)
  - **Root cause:** `s.resumeSession(nowMs)` bumps `currentSegmentIndex` mid-`handleGpsPosition`, then line 601 still adds `rawDecision.distanceFromPrevMeters` (computed against the pre-pause segment) into live `distanceMeters`.
  - **Impact:** Live distance diverges from `computeActivityMetrics` and finalized server totals.

- [x] **H-14 · Poison-pill unclamped GPS readings block sync forever** (`src/components/tracking/live-tracker.tsx:579-600`; `src/features/gps/sync.ts:36-80`; `src/lib/validation/schemas.ts:22-26`)
  - **Root cause:** Raw unclamped `altitudeM`, `altitudeAccuracyM`, `accuracyM`, and `speedMps` (even on `isFilteredOut: true` points) are queued and sent to `/api/activities/sync`. No clamping or dead-lettering exists.
  - **Impact:** One cell-tower outlier (e.g. `accuracy: 15000`, altitude `<-500` or `>10000`, speed `>200`) makes the server return HTTP 400 for the entire 150-point batch forever, blocking `Save Activity`.

- [x] **H-15 · Native background GPS watcher leak on fast pause/unmount** (`src/components/tracking/live-tracker.tsx:727-765`)
  - **Root cause:** `startNativeBackgroundGps(...).then(id => nativeWatcherIdRef.current = id)`.
  - **Impact:** If Pause or unmount runs before `addWatcher()` resolves, `stopGpsWatch()` sees `null` and does nothing — leaving the Android Foreground Location Service running forever and draining battery.

- [x] **H-16 · BLE `parseHeartRateMeasurement` crashes on short packets** (`src/features/sensors/bluetooth-hr.ts:62-93,114-124`)
  - **Root cause:** Performs `getUint8(0)` / `getUint16(offset)` with zero `DataView` length checks, and `handleNotification` has no `try/catch`.
  - **Impact:** Uncaught `RangeError` on empty or truncated BLE packets.

- [x] **H-17 · City Heatmap broken `maplibre-gl` import** (`src/components/maps/city-heatmap-client.tsx:75-82,87,124,161`)
  - **Root cause:** Imports `maplibre-gl` without `.default` (unlike `route-map.tsx:67` & `flyover-3d-modal.tsx:184`). In `maplibre-gl@5` ESM, `default.Map` exists while namespace `.Map` is `undefined`.
  - **Impact:** City Heatmap fails to initialize the map.

- [x] **H-18 · 3D Flyover `photos = []` infinite rebuild + WebM recording defects** (`src/components/maps/flyover-3d-modal.tsx:143,318-330,444-453`)
  - **Root cause:**
    - Default param `photos = []` creates a new array ref every render in init `useEffect` deps `[open, frames, photos, accentColor]` (latent infinite WebGL destroy/recreate loop if omitted; unmemoized parent props abort video recording).
    - Closing modal mid-recording calls `recorderRef.current.stop()`, firing `onstop` which auto-downloads a partial `.webm` + success toast after unmount.
    - No `isTypeSupported("video/webm")` check (throws `NotSupportedError` on iOS Safari / MP4-only WebViews); no `recorder.onerror` handler (UI stuck in `recordingVideo = true`); pausing records frozen frames indefinitely.
    - `canvas.captureStream(30)` omits DOM `maplibregl.Marker` pins (runner dot + journal photos) and telemetry HUD.
    - `map.on("load")` has no error fallback (leaves `mapReady` permanently `false` offline).
  - **Impact:** Crashes, unwanted partial downloads, missing pins/HUD in saved videos, stuck recording UI.

- [x] **H-19 · OSRM snap-to-road merges pauses & GPS gaps** (`src/features/gps/enrichment.ts:94-157`)
  - **Root cause:** `snapRouteToRoads` ignores `segmentIndex` pauses and `>25s` GPS gaps, omits `timestamps`, and merges disjoint OSRM `matchings` into one continuous `LineString`.
  - **Impact:** Bridges pauses/tunnels with fake road detours and overwrites `summary_polyline` on finalize.

- [x] **H-20 · Ghost Pacer teleports / crawls** (`src/features/routes/segments.ts:222-225`)
  - **Root cause:** `computeGhostPacerState` indexes `ghostGeometry` uniformly by array index (`Math.round(ratio * (len - 1))`) instead of cumulative distance.
  - **Impact:** Ghost dot teleports across sparse straightaways and crawls on dense turns.

### Backend, Data, Sharing & UI

- [x] **H-21 · Non-idempotent double-counting of gear & challenges on `finalize`** (`src/app/api/activities/finalize/route.ts:214-228,275-307`)
  - **Root cause:** Every `POST /api/activities/finalize` unconditionally adds distance to `gear_items.total_distance_meters` and `delta` to `challenge_participants.progress_value` with no prior-completion guard, no old-gear decrement, non-atomic read-modify-write, and unchecked errors; also overwrites `completed_at`.
  - **Impact:** Retries or double-submits double gear wear and challenge progress; switching/clearing `gearId` leaves stale mileage on the previous item.

- [x] **H-22 · Re-finalize wipes `journalPhotos` & `voiceNotes`** (`src/app/api/activities/finalize/route.ts:45-50,149-165,200`)
  - **Root cause:** Lookup selects only `id` (not `ai_debrief`), then writes a brand-new `debrief` object overwriting `ai_debrief`.
  - **Impact:** Re-finalizing after adding photos or voice notes permanently destroys those metadata arrays and orphans Storage files.

- [x] **H-23 · Read-modify-write race on `ai_debrief` JSONB** (`src/app/api/activities/[id]/media/route.ts:39-43,134-149,173-194`; `src/app/api/activities/[id]/journal/route.ts:34-38,55-71,95-116`)
  - **Root cause:** Both routes read `ai_debrief`, mutate `journalPhotos`/`voiceNotes` in memory, and write back the full JSONB object without optimistic locking or atomic append/remove.
  - **Impact:** Concurrent photo uploads, concurrent voice notes, or uploading a photo while saving a note silently drops one update and orphans the image in Storage.

- [x] **H-24 · Non-atomic splits replace swallows errors** (`src/app/api/activities/finalize/route.ts:244-262`)
  - **Root cause:** Comment claims atomic replace, but runs sequential `delete()` then `insert()` ignoring both errors.
  - **Impact:** If `insert` fails after `delete` succeeds, all splits are wiped while returning `200 { ok: true }`.

- [x] **H-25 · Linear-scaled PR milestones & stale PRs on delete/edit** (`src/services/activities.ts:449-457`; `src/app/api/activities/[id]/route.ts:48-86`)
  - **Root cause:** Distance PRs (`fastest_1km`..`marathon`) compute `activity.movingTimeSec * (m.dist / activity.distanceMeters)` instead of scanning the fastest contiguous rolling segment, and are never recomputed on activity edit/delete.
  - **Impact:** 1 km PR equals whole-run avg pace; deleting outlier activities permanently leaves bogus PRs.

- [x] **H-26 · Silent 1,000-row / fixed-limit truncations** (`src/app/api/cron/weekly-summary/route.ts:29-33`; `src/services/social.ts:25-31,122-127`; `src/app/api/goals/route.ts:30`; `src/features/ai-coach/tools.ts:107,122,200,250,294`)
  - **Root cause:** Missing `.range()` pagination / date filters across global cron summaries, likes/comments/challenge memberships, goals (`limit: 300`), and AI Coach tools (`limit: 200/250/300` even for 12-month queries).
  - **Impact:** Silently undercounted goal progress, missing social counts/memberships, truncated weekly emails, and skewed AI Coach stats.

- [x] **H-27 · Zepp Life CSV parser drops rows & overwrites same-day dates** (`src/features/integrations/zepp-life.ts:36-49,61,74-135`)
  - **Root cause:** Substring detection vs exact header `===` lookup (`-1` unchecked), naive `.split(",")` (breaks on quoted commas like `"1,234"`), `recordsMap.set(date, ...)` overwrites earlier rows for the same date, and `normalizeDate` ignores `/` or epoch formats.
  - **Impact:** Valid Zepp Life CSV exports return 0 rows or silently drop naps and split sessions.

- [x] **H-28 · Open-Meteo ERA5 archive lag breaks 2–5 day old weather** (`src/features/weather/open-meteo.ts:44-49`)
  - **Root cause:** Switches to `archive-api.open-meteo.com/v1/archive` when `ageDays > 2`, but ERA5 lags ~5 days (forecast endpoint with `past_days` covers recent days).
  - **Impact:** 2–5 day old workouts fail to fetch weather, and debrief refresh overwrites saved `weather_data` with `null`.

- [x] **H-29 · CORS cache-tainting drops journal photos in Poster Studio** (`src/components/activities/photo-journal-card.tsx:188,222`; `src/components/activities/share-card-button.tsx:679`)
  - **Root cause:** `PhotoJournalCard` renders Supabase Storage photos without `crossOrigin="anonymous"`, while `ShareCardButton` loads the exact same URL *with* `crossOrigin = "anonymous"`.
  - **Impact:** Cached non-CORS responses fail canvas loading (`onerror` → `setBgImage(null)`), silently dropping the photo for a dark gradient.

- [x] **H-30 · False "Update Ready" banner on first visit & Voice Diary dictation bugs**
  - **Update banner** (`src/components/dashboard/live-update-banner.tsx:49`; `src/app/sw.ts:17`): `clientsClaim: true` fires `controllerchange` on first SW activation (`null` → controller), showing a false update prompt immediately after first load.
  - **Voice Diary** (`src/components/activities/voice-diary-card.tsx:85-95`): `rec.onerror` fails silently; stale `baseText` closure overwrites manual edits while recording; concatenates `event.results[i][0].transcript` without spaces or `isFinal` deduplication.

---

## Medium

### Security, Auth & Validation

- [x] **M-01 · Flushed/cleared cookies & query params dropped on redirect** (`src/lib/supabase/middleware.ts:104-109`) — Fresh `NextResponse.redirect(url)` drops `Set-Cookie` written to `supabaseResponse` and omits `request.nextUrl.search`.
- [x] **M-02 · Open-redirect validation bypass (`/\evil.com`)** (`src/app/(auth)/login/page.tsx:16`; `src/app/api/auth/callback/route.ts:13`) — Doesn't reject backslashes (`\`) or verify same-origin via `new URL(raw, origin).origin === origin`.
- [x] **M-03 · State-updater side effect double-submits passcode/PIN** (`src/app/(auth)/login/page.tsx:90-97`; `src/components/auth/pin-lock-gate.tsx:135-143`) — Calls `submitPasscode`/`submitPin` inside state updaters without a ref guard; React StrictMode fires twice, burning 2 of 5 brute-force attempts per entry.
- [x] **M-04 · `STRIDE_PASSCODE_HASH` config & length bugs + unsalted SHA-256** (`src/lib/security/server-passcode.ts:9-11,21-44,51-77`) — Marks malformed hash/passcode `configured: true`; defaults `length` to `4` when `STRIDE_PASSCODE_LENGTH` is omitted (auto-submitting 6/8-digit passcodes at 4); uses unsalted SHA-256 over a tiny `10⁴–10⁸` space.
- [x] **M-05 · Passcode route info leaks & stray user creation** (`src/app/api/auth/passcode/route.ts:24-43,124-138,172-175`) — `GET` exposes exact `missing` env var names and passcode `length`; `POST` returns raw `linkError.message`/`otpError.message`; `generateLink({ type: "magiclink" })` auto-creates an Auth user if `STRIDE_OWNER_EMAIL` is mistyped; `getClientIp` reads leftmost spoofable `x-forwarded-for`.
- [x] **M-06 · `follows_select` exposes entire social graph** (`supabase/migrations/0001_initial_schema.sql:456-457`) — `using (true)` lets any authenticated user enumerate all follow edges, including private accounts.
- [x] **M-07 · Zod validation gaps** (`src/lib/validation/schemas.ts:18,38,50-51,81-86,115,125-126`) — `recordedAt` `.or(z.string().min(10).max(40))` defeats `.datetime()`; `startedAt`/`endedAt`/`startsAt`/`endsAt` accept arbitrary strings; `updateBeaconSchema.trailCoords` lacks `finite()` & lat/lng bounds; `distanceMeters`/`elapsedSec` lack upper bounds; empty `{}` updates allowed on profile/activity.
- [x] **M-08 · Public `activity-media` bucket & missing magic-byte check** (`src/app/api/activities/[id]/media/route.ts:8-22,65-67,108-115`) — Bucket is `public: true` even for `private`/`followers` activities; trusts client `file.type`; ignores `listBuckets`/`createBucket` errors.
- [x] **M-09 · Missing app-level ownership filter on `GET /api/routes/[id]`** (`src/app/api/routes/[id]/route.ts:19-23`) — Queries by `id` only without `.eq("user_id", user.id)` or `is_public` check (relies 100% on RLS).
- [x] **M-10 · AI Coach prompt injection & lost tool-call context** (`src/app/api/ai/coach/route.ts:52-64,73-75`) — `activityId` not UUID-validated before template interpolation into system prompt; unchecked `conversationId` ownership/UUID and `messages` structure; `onFinish` drops tool-call parts and ignores DB errors.
- [x] **M-11 · Severe Drizzle schema drift (unused `getDb()`)** (`src/lib/database/schema.ts`; `src/lib/database/index.ts`) — Zero runtime callers; omits all 9 `0002` columns on `activities`, `data_exports`, all 3 `0003` tables, `idx_live_beacons_user_session_uniq`, and PostGIS columns; mistypes `checkinDate`/`metricDate` (`text` vs `date`) and `activityPoints.id`.

### GPS, Tracking, Maps, Parsers & Routes

- [x] **M-12 · O(N²) live metrics recompute on every 1 Hz tick** (`src/stores/tracking-store.ts:195-197`) — Calls full `computeActivityMetrics` (sort + filter + splits + polyline) per fix while reading only 3 fields.
- [x] **M-13 · `unsyncedCount` race overwritten with `0`** (`src/stores/tracking-store.ts:213`; `src/components/tracking/live-tracker.tsx:467`) — Drops newly queued point counts if a fix arrives between `getUnsyncedPoints` and `setSyncState`.
- [x] **M-14 · Live Beacon double-interval leak & orphan active beacon on Discard** (`src/components/tracking/live-tracker.tsx:403-428,962-972`) — Double-clicking before `await pushBeaconUpdate()` leaks a timer; `handleDiscard` never calls `DELETE /api/beacon`.
- [x] **M-15 · Session recover/discard doesn't reset refs** (`src/components/tracking/live-tracker.tsx:962-985`) — Leaves `lastSplitAnnouncedRef`, `kalmanRef`, `slowTicksRef`, and `autoPausedRef` stale across sessions (triggers bogus split cue after reload).
- [x] **M-16 · Pocket Mode `onDoubleClick` unreliable on touch PWAs** (`src/components/tracking/live-tracker.tsx:1273-1281`) — Risk of trapping users inside the black overlay.
- [x] **M-17 · `computeSplits` unguarded HR & `if` instead of `while`** (`src/features/gps/engine.ts:340-363`) — Sentinel HR values corrupt split averages; steps `> 2× splitLengthMeters` emit oversized splits.
- [x] **M-18 · `decodePolyline` pushes bogus point on truncated input** (`src/features/gps/engine.ts:651-672`) — Reads `charCodeAt(length)` (`NaN`) mid-coordinate instead of breaking.
- [x] **M-19 · Dexie indexes invalid boolean `synced` keys; `syncAttempts` unused** (`src/features/gps/db.ts:9,17-20,65-76,89-100`) — Booleans aren't valid IndexedDB index keys, forcing full `.filter()` scans on every batch/count.
- [x] **M-20 · OSRM cycling profile mismatch** (`src/features/gps/enrichment.ts:55` vs `src/features/routes/routing.ts:82`) — `"bike"` vs `"cycling"`.
- [x] **M-21 · DEM elevation overwrites barometric altitude using 100 pts** (`src/features/gps/enrichment.ts:180-225`; `finalize/route.ts:127-130`) — Only 1 pt/km on a 100 km ride; unconditionally overwrites device/barometric elevation.
- [x] **M-22 · FIT parser semicircle check & hardcoded `segmentIndex: 0`** (`src/features/gps/fit-parser.ts:62-64,99,108,127-130`) — `Math.abs(posLat) > 90` misclassifies semicircles near equator/prime meridian as degrees; ignores pause events/laps; uses `points[0]` even if filtered out.
- [x] **M-23 · GPX/TCX parser defects** (`src/features/gps/parsers.ts:22-26,47,86-91,138,187-195,227,267`) — `extractTag` prefix collision (`<ele>` matches `<elevation>`); no XML entity decoding (double-escapes `&amp;`); grabs first `<name>` anywhere; HR/cadence regex misses whitespace, decimals, `ns3:hr`; no `[30, 240]` HR validation; fabricates timestamps when `<time>` missing; ignores `<Track>`/`<Lap>` boundaries; uses `points[0]` even if filtered out.
- [x] **M-24 · BLE `connect()` listener/GATT leak & `disconnect()` race** (`src/features/sensors/bluetooth-hr.ts:125-208`).
- [x] **M-25 · `announceSplitCue` speaks `"Pace -- minutes -- seconds"`** (`src/features/sensors/audio-cues.ts:35-41`) — Happens when `paceSecPerKm` is null/invalid.
- [x] **M-26 · `snapWaypointsWithOsrm` duplicate endpoint & `computeRouteGuidance` vertex/loop bugs** (`src/features/routes/routing.ts:131-137,204-243`) — Duplicates final coord when `coords.length <= 180`; vertex-only distance gives false off-route alerts; global nearest-neighbor jumps to finish near start of loops.
- [x] **M-27 · `RouteMap` ignores dynamic `color` & recreates `photoPins` DOM markers every update** (`src/components/maps/route-map.tsx:111-145,296-326,336`) — Flickers, re-downloads images, and closes popups every 1s GPS tick.
- [x] **M-28 · `Flyover3DModal` ignores `segmentIndex`/`>25s` gaps & lacks `try/catch` / empty state** (`src/components/maps/flyover-3d-modal.tsx:97-102,179-185`).
- [x] **M-29 · `RouteThumbnail` stretches aspect ratio without `cos(lat)`** (`src/components/maps/route-thumbnail.tsx:31-42`).
- [x] **M-30 · `LiveBeaconViewer` 5s polling never stops after end/expiry/error** (`src/components/tracking/live-beacon-viewer.tsx:30-59`) — No abort on unmount or overlap guard.

### Backend Logic, Analytics, Poster Studio & UI

- [x] **M-31 · Debrief refresh wipes saved enrichments & ignores update errors** (`src/app/api/activities/[id]/debrief/route.ts:30-35,61-78`) — Overwrites `weather_data`, GAP, TRIMP, HR zones, aerobic efficiency, and cardiac drift with `null` on transient failures.
- [x] **M-32 · Zepp Life import runs up to 365 sequential DB upserts & swallows errors** (`src/app/api/integrations/zepp-life/route.ts:50-85`) — Returns `200 { ok: true, importedDays: 0 }` on total failure; silently truncates >365 days; ignores `health_integrations` upsert error.
- [x] **M-33 · `DELETE /api/activities/[id]` lacks cleanup & UUID check** (`src/app/api/activities/[id]/route.ts:68-86`) — Doesn't decrement gear mileage/challenge progress, remove `activity-media` files, validate UUID, or return 404 when no row matched.
- [x] **M-34 · Voice Diary Pattern Finder false positives & cross-sport bias** (`src/features/journal/patterns.ts:21-48,71-76`) — No word boundaries (`"photo"`/`"shorts"`→`heat`, `"training"`/`"brain"`→`rain`, `"school"`→`breeze`, `"breakfast"`→`energized`, `"headache"`→`sore`, `"interested"`→`sleep`, `"took"`/`"look"`→`okay`, `"not good"`→`good`, `"no pain"`→`sore`); `"great"` beats `"sore"`; mixes cycling/running/walking pace baselines.
- [x] **M-35 · Sports science math & constant divergence** (`src/features/analytics/sports-science.ts:61-67,113-140,178-235`; `src/features/analytics/effort-score.ts:75`; `src/features/ai-coach/tools.ts:219-240`) — Two different 42-day smoothing constants (`0.0465` vs `0.0235`); `computeHeartRateMetrics` doesn't sort by `seq` and splits drift halves by point index; unsmoothed Minetti GAP inflates `equivMeters`; `computeFitnessFatigueSeries` includes `discarded` rows; `generateTrainingPlan` ignores 4-week window.
- [x] **M-36 · Goals count `"recording"` sessions, ignore `unit` (`mi`), risk `NaN`/`Infinity`** (`src/app/api/goals/route.ts:13-14,43-65`; `src/app/(dashboard)/goals/page.tsx:52,64`; `src/features/ai-coach/tools.ts:302-320`).
- [x] **M-37 · GPX/TCX/FIT import swallows chunk errors & skips enrichments** (`src/services/activities.ts:547-595`) — Never checks point/split insert errors; skips weather, GAP, TRIMP, HR zones, aerobic efficiency, cardiac drift, and debrief.
- [x] **M-38 · Profile fetch failure silently lowers `privacyZoneMeters` to `200m`** (`src/services/activities.ts:199-219`) — Exposes coords closer to home if owner configured up to 2000m.
- [x] **M-39 · `NaN` propagation in `GET /api/activities` pagination** (`src/app/api/activities/route.ts:19-20`; `src/services/activities.ts:145-146`) — Non-numeric `limit`/`offset` produce `.range(NaN, NaN)` and return `200 { activities: [] }`.
- [x] **M-40 · Like/follow toggle race conditions & unchecked deletes** (`src/app/api/social/activities/[id]/like/route.ts:14-35`; `src/app/api/social/follow/route.ts:26-46`).
- [x] **M-41 · `isDefault`/`isPrimary` unset-before-insert leaves zero defaults on failure** (`src/app/api/gear/route.ts:40-46`; `src/app/api/gear/[id]/route.ts:29`; `src/app/api/safety/contacts/route.ts:44-49`).
- [x] **M-42 · Poster Studio layout, color, race & popup-blocker bugs** (`src/components/activities/share-card-button.tsx:327,414,476,490,516,557,569,674-682,763-795`) — Unused `routeColor` (Sticker draws orange instead of white); `square` sparkline overlaps title; `gallery` prints `+—` when elev null; hardcoded `"AI"` x-offset; `bgImage` load race; `window.open` after `await` triggers popup blockers; intercepts desktop `navigator.share`.
- [x] **M-43 · Activity Detail StrictMode side effect & missing `try/catch`** (`src/components/activities/activity-detail-view.tsx:124-130,179-219`) — `setReplayPlaying(false)` inside `setReplayIndex` updater; unguarded `fetch` / double-click races on like, comment, and delete.
- [x] **M-44 · Hardcoded metric units ignore `unit === "mi"`** (`src/components/activities/activity-detail-view.tsx:522,543,578,660,752,848`; `src/components/analytics/analytics-dashboard.tsx:235`; `src/components/ai/coach-tool-cards.tsx:324,358,361`).
- [x] **M-45 · Hydration mismatches, invalid-date crash & stale list** (`src/components/analytics/analytics-dashboard.tsx:57,75,77,78`; `src/components/activities/activity-list.tsx:42,86,92`) — `new Date()` during render diverges UTC vs local TZ near midnight; `format(new Date(bad))` throws `RangeError`; `useState(activities)` ignores `router.refresh()`.
- [x] **M-46 · AI Coach cross-thread stream leak, hidden threads & literal `"0"` renders** (`src/components/ai/coach-chat.tsx:53,56-90,126`; `src/components/ai/coach-tool-cards.tsx:233,239,245`; `activity-list.tsx:238`; `activity-detail-view.tsx:362`; `photo-journal-card.tsx:260`) — Switching threads lacks `id`/`stop()` (stream A leaks into thread B); `threads.slice(0, 5)` hides threads 6–30; `&&` falsy checks render stray `"0"`.
- [x] **M-47 · `compressImageForUpload` bitmap leak & black PNG transparency** (`src/features/share/native-share.ts:132-149`) — Early return leaks `bitmap` if `getContext("2d")` is null; transparent PNGs >350 KB encode onto unfilled black JPEG canvas.
- [x] **M-48 · Settings clears privacy zone to `0` & incomplete account delete cleanup** (`src/components/dashboard/settings-client.tsx:55,70-90`) — Empty input submits `Number("") === 0`; `handleDeleteAccount` lacks `try/catch`, `lockPinSession`, and client Supabase session clear.

---

## Low

- [x] **L-01** · Cookie deletion attribute mismatch & forced `secure: true` on plain-HTTP LAN (`src/lib/supabase/cookie-options.ts:37`; `src/lib/supabase/middleware.ts:96`; `src/app/api/auth/session-mark/route.ts:32`).
- [x] **L-02** · Rate-limit fixed-window 2× boundary burst & unpruned DB rows / `localBuckets` Map (`src/lib/security/rate-limit.ts:8,23,69-83`).
- [x] **L-03** · Missing `import "server-only"` guards (`src/lib/supabase/server.ts`, `src/lib/env.ts`, `src/lib/security/server-passcode.ts`, `src/lib/security/rate-limit.ts`).
- [x] **L-04** · `PinLockGate` intercepts `Ctrl/Cmd/Alt + digit` shortcuts (`src/components/auth/pin-lock-gate.tsx:160`).
- [x] **L-05** · Unguarded `localStorage.setItem` (`src/lib/security/pin-lock.ts:217,234,248`).
- [x] **L-06** · Dead `loginSchema`/`signupSchema` (`src/lib/validation/schemas.ts:135-146`) & missing `activities(gear_id)` index (`supabase/migrations/0002:43`).
- [x] **L-07** · Missing UUID validation & `200`-on-miss `DELETE` handlers across `activities/[id]`, `media`, `journal`, `ai/conversations/[id]`, `gear/[id]`, `safety/contacts`, `routes/[id]`, `social/activities/[id]/{like,comments}`, `social/challenges/[id]/join`; `PATCH /api/profile` allows `{}` and doesn't validate `restingHeartRate < maxHeartRate`.
- [x] **L-08** · `finalize` ordering: weather uses client `startedAt`, `gear_id` written before verifying ownership, `live_beacons` deactivated before checking `updateError` (`src/app/api/activities/finalize/route.ts:119,198,230-242`).
- [x] **L-09** · `sync` accepts late points for already-completed/discarded activities (`src/app/api/activities/sync/route.ts:33-43`).
- [x] **L-10** · `getSocialFeed` missing `undefined` check on nullable numbers & omits newer fields (`src/services/social.ts:82-108`).
- [x] **L-11** · `createChallenge` `Date.parse` `NaN` bypass & unchecked creator participant insert (`src/app/api/social/challenges/route.ts:31,57-61`).
- [x] **L-12** · `POST /api/routes` missing lat/lng bounds (`src/app/api/routes/route.ts:13-14`).
- [x] **L-13** · `buildDeterministicDebrief` thermal-load in cold weather, suppresses AQI warning, appends drift to `"too short"` note (`src/features/ai-coach/debrief.ts:66-70,88-90`).
- [x] **L-14** · `fetchActivityWeather` missing `Number.isFinite` & floor-hour lookup (`src/features/weather/open-meteo.ts:32-42,79`).
- [x] **L-15** · `listUserActivities` unescaped LIKE wildcards & silent `[]` on error; `getActivityDetail` fallback omits `userWeightKg` (`src/services/activities.ts:154-160,248,256-259`).
- [x] **L-16** · `computeRelativeEffort` unused `distanceMeters`, `trimpLoad === 0` fallthrough, server-local TZ bucketing (`src/features/analytics/effort-score.ts:15,26,68,122`).
- [x] **L-17** · `generateRouteWaypoints` short loop perimeter (~20-25% short) & duplicate endpoint (`src/features/routes/routing.ts:134,176`).
- [x] **L-18** · `Math.min(...values)`/`Math.max(...values)` stack overflow risk on huge HR arrays (`src/features/integrations/zepp-life.ts:133-134`).
- [x] **L-19** · `haversineDistanceMeters` unclamped `a` returns `NaN` on antipodal points (`src/features/gps/engine.ts:77`).
- [x] **L-20** · `GpsKalmanFilter` non-Joseph covariance update, no ±180° antimeridian wrap, `NaN` `accuracyMeters` (`src/features/gps/kalman.ts:61-70,96,198-214`).
- [x] **L-21** · `fit-parser.ts:74-83` `NaN` `enhancedAltitude`/`enhancedSpeed` shadows fallback; `parsers.ts:43` case-sensitive `<gpx`/`<trkpt`.
- [x] **L-22** · `sync.ts:25,71,89` caps `remainingCount` at 5000; `pagination.ts:4` silent 50k row cap; `live-tracker.tsx:173-180` ghost loader skips `summaryPolyline` fallback; `bluetooth-hr.ts:118-124` UI BPM never expires; `live-beacon-viewer.tsx:113-133` hardcoded `"km"`; `segments.ts:122` unguarded `Date.parse` sort.
- [x] **L-23** · Literal markdown `**Ghost Pacer**` in JSX (`src/app/(dashboard)/segments/page.tsx:47`).
- [x] **L-24** · Outdated copy says `8` AI Tools instead of `11` (`src/app/page.tsx:208`).
- [x] **L-25** · `formatDistance(0, "km", 0)` ignores `decimals`; `formatPace` outputs `"60:00"` (`src/utils/format.ts:8,38`).
- [x] **L-26** · `icons.apple` points to SVG (iOS Safari ignores SVG for `apple-touch-icon`) (`src/app/layout.tsx:35-38`).
- [x] **L-27** · Calendar cell only links `itemsForDay[0].id` (2nd+ workouts/day unreachable) (`src/components/activities/activity-list.tsx:305`).
- [x] **L-28** · `Total Logged` includes `discarded` activities while `fitnessScore`/`heatmap` exclude them (`src/components/analytics/analytics-dashboard.tsx:145`).
- [x] **L-29** · Missing `try/catch` around save/delete `fetch` (`photo-journal-card.tsx:92`, `voice-diary-card.tsx:113,141`) & uncleaned `setTimeout` (`share-card-button.tsx:805,818`).
- [x] **L-30** · Node version drift (`24` in `.github/workflows/build-android.yml:33` vs `22` in `.github/workflows/ci.yml:16`) & missing Escape/focus-trap/scroll-lock on modals (`app-shell.tsx:224`, `share-card-button.tsx:843`, `photo-journal-card.tsx:209`, `flyover-3d-modal.tsx`).

---

## Verified Clean

- All `<Link href>` targets in audited UI files match existing App Router pages (no 404s).
- `/offline` fallback page exists.
- `@capacitor/share` v9 `SharePlugin.java` uses `FileProvider` properly.
- `@ai-sdk/react` v4 `useChat` reads `transport` via `latestRef.current`, so dynamic `conversationId` updates reach the API.
