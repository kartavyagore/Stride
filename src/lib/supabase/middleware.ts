import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from "@/lib/env";
import {
  getSessionStartCookieOptions,
  SESSION_MAX_AGE_MS,
  SESSION_START_COOKIE,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/track",
  "/routes",
  "/heatmap",
  "/segments",
  "/activities",
  "/analytics",
  "/goals",
  "/readiness",
  "/coach",
  "/gear",
  "/safety",
  "/social",
  "/challenges",
  "/integrations",
  "/settings",
];

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  if (!isSupabaseConfigured()) {
    return supabaseResponse;
  }

  const supabase = createServerClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(
              name,
              value,
              withPersistentSessionCookie(value, options)
            )
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  // Enforce hard 7-day automatic logout since initial login
  if (user) {
    const rawStarted = request.cookies.get(SESSION_START_COOKIE)?.value;
    const startedMs = rawStarted ? Number(rawStarted) : NaN;

    if (!Number.isFinite(startedMs)) {
      // Existing session before this upgrade: stamp fresh 7-day clock
      supabaseResponse.cookies.set(
        SESSION_START_COOKIE,
        String(Date.now()),
        getSessionStartCookieOptions()
      );
    } else if (Date.now() - startedMs > SESSION_MAX_AGE_MS) {
      await supabase.auth.signOut();
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.searchParams.set("reason", "session_expired");
      if (isProtected) {
        url.searchParams.set("next", pathname);
      }
      const redirectRes = NextResponse.redirect(url);
      redirectRes.cookies.set(SESSION_START_COOKIE, "", { path: "/", maxAge: 0 });
      supabaseResponse.cookies.getAll().forEach((c) => {
        redirectRes.cookies.set(c);
      });
      return redirectRes;
    }
  }

  if (isProtected && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}
