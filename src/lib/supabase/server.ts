import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { cache } from "react";
import {
  getSupabasePublishableKey,
  getSupabaseSecretKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from "@/lib/env";
import { withPersistentSessionCookie } from "@/lib/supabase/cookie-options";

if (typeof window !== "undefined") {
  throw new Error("src/lib/supabase/server.ts can only be imported on the server.");
}

async function createSupabaseServerClientImpl() {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const cookieStore = await cookies();

  return createServerClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, withPersistentSessionCookie(value, options))
            );
          } catch {
            // Ignored when called from a Server Component where cookies are read-only
          }
        },
      },
    }
  );
}

/**
 * Per-request memoized Supabase SSR client via React `cache()`.
 * Within a single Server Component render tree (layout + page + services),
 * only ONE cookie read & client instance is created; across requests nothing is shared.
 */
export const createSupabaseServerClient = cache(createSupabaseServerClientImpl);

/**
 * Secret-key Supabase admin client — strictly for trusted server-side operations
 * (e.g., account deletion via auth.admin, live beacon reads, rate limits, cron jobs).
 * Never expose SUPABASE_SECRET_KEY to clients.
 */
export function createSupabaseAdminClient() {
  const url = getSupabaseUrl();
  const key = getSupabaseSecretKey();
  if (!url || !key) {
    return null;
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

async function getAuthenticatedUserImpl() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { user: null, supabase: null };

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { user: null, supabase };
  }

  return { user, supabase };
}

/**
 * Per-request memoized auth lookup via React `cache()`.
 * Eliminates duplicate remote `auth.getUser()` network round-trips when
 * layout.tsx, page.tsx, and nested Server Components all check the session.
 */
export const getAuthenticatedUser = cache(getAuthenticatedUserImpl);
