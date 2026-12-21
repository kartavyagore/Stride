# STRIDE AI

Production-oriented, AI-powered GPS fitness tracking platform built entirely with a **Next.js 16 TypeScript** architecture — directly deployable to **Vercel**.

## Architecture Highlights

- **Frontend:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Radix UI / shadcn-style primitives, Lucide React, Recharts, MapLibre GL JS
- **State & Forms:** Zustand, TanStack Query, React Hook Form, Zod
- **Database & Auth:** Supabase PostgreSQL + PostGIS, Drizzle ORM schema, Row Level Security (RLS), Google OAuth + Email/Password
- **GPS & Offline Recovery:** Browser Geolocation API (`watchPosition`), adaptive jitter/teleport filtering, hysteresis elevation, Dexie.js IndexedDB queue, batched serverless sync (`/api/activities/sync` capped at 250 pts/request), duplicate prevention (`client_point_id`), visibility/screen-lock interruption detection
- **PWA:** Serwist service worker (`src/app/sw.ts`), Web App Manifest (`src/app/manifest.ts`), offline fallback route (`/offline`), best-effort Background Sync tag
- **AI Fitness Coach:** Vercel AI SDK with configurable OpenAI-compatible providers, streaming responses, and 8 live database-backed tools (`getActivityHistory`, `getActivityDetails`, `getWeeklyStatistics`, `getMonthlyStatistics`, `compareActivities`, `getPersonalRecords`, `getFitnessTrends`, `generateTrainingPlan`)
- **Health Imports:** Direct GPX 1.1 & TCX parsing + export, binary FIT header signature validation, and honest extensible bridges for Apple HealthKit, Android Health Connect, Garmin Connect, and Fitbit
- **Security:** Supabase RLS (raw `activity_points` strictly owner-only), server-side GPS privacy-zone trimming on non-owner views, Zod request validation, DB-backed serverless rate limiting, account JSON export, and full account deletion
- **Vercel Compatibility:** Zero persistent workers, zero local filesystem writes, Vercel Cron weekly email reports via Resend (`/api/cron/weekly-summary`), and Vercel Analytics

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env.local` and fill in your credentials:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_SECRET_KEY` (required for account deletion, live safety beacons, rate limiting & cron reports)
   - `DATABASE_URL` (optional for Drizzle Kit CLI migrations)
   - `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` (any OpenAI-compatible endpoint)

3. **Apply the PostgreSQL + PostGIS schema:**
   Run `supabase/migrations/0001_initial_schema.sql` in your Supabase SQL Editor.

4. **Run development server:**
   ```bash
   npm run dev
   ```

## Scripts

- `npm run dev` — start Next.js development server
- `npm run build` — production build with webpack (generates Serwist `public/sw.js`)
- `npm run typecheck` — strict TypeScript check (`tsc --noEmit`)
- `npm test` — Vitest unit & engine tests
- `npm run test:e2e` — Playwright desktop & mobile smoke tests

## Deploying to Vercel

1. Push this repository to GitHub/GitLab/Bitbucket.
2. Import the project into Vercel (framework preset: **Next.js**).
3. Add all variables from `.env.example` to Vercel Project Settings → Environment Variables.
4. Deploy. `vercel.json` configures security headers, service worker cache headers, and the Monday 08:00 UTC weekly email cron job.
