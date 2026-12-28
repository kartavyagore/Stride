import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from "@/lib/env";
import {
  getSessionStartCookieOptions,
  getSessionStartDeleteCookieOptions,
  isRequestHttps,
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

function clearSupabaseCookiesOnResponse(
  request: NextRequest,
  response: NextResponse,
  isHttps: boolean
) {
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith("sb-") || cookie.name.includes("auth-token")) {
      response.cookies.set(
        cookie.name,
        "",
        withPersistentSessionCookie("", { path: "/" }, isHttps)
      );
    }
  }
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  if (!isSupabaseConfigured()) {
    return supabaseResponse;
  }

  const pathname = request.nextUrl.pathname;
  const isApiRoute = pathname === "/api" || pathname.startsWith("/api/");
  const isHttps = isRequestHttps(request);

  // Never intercept /api/* with page redirects even if called directly
  if (isApiRoute) {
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
              withPersistentSessionCookie(value, options, isHttps)
            )
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
  const nextTarget = `${pathname}${request.nextUrl.search}`;

  // Enforce hard 7-day automatic logout using BOTH server-authoritative
  // `user.last_sign_in_at` and the HttpOnly `SESSION_START_COOKIE` clock.
  if (user) {
    const now = Date.now();
    const rawStarted = request.cookies.get(SESSION_START_COOKIE)?.value;
    const cookieStartedMs = rawStarted ? Number(rawStarted) : NaN;
    const serverSignInMs = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : NaN;

    const cookieExpired = Number.isFinite(cookieStartedMs) && now - cookieStartedMs > SESSION_MAX_AGE_MS;
    const serverExpired = Number.isFinite(serverSignInMs) && now - serverSignInMs > SESSION_MAX_AGE_MS;

    if (cookieExpired || serverExpired) {
      await supabase.auth.signOut().catch(() => {});
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("reason", "session_expired");
      if (isProtected) {
        url.searchParams.set("next", nextTarget);
      }
      const redirectRes = NextResponse.redirect(url);
      supabaseResponse.cookies.getAll().forEach((c) => {
        redirectRes.cookies.set(c);
      });
      // Always force-clear auth cookies & session clock even if remote signOut() failed
      clearSupabaseCookiesOnResponse(request, redirectRes, isHttps);
      redirectRes.cookies.set(
        SESSION_START_COOKIE,
        "",
        getSessionStartDeleteCookieOptions(isHttps)
      );
      return redirectRes;
    }

    // Backfill the cookie from server-authoritative last_sign_in_at so deleting the
    // cookie can NEVER reset or extend the 7-day clock.
    if (!Number.isFinite(cookieStartedMs)) {
      const anchorMs = Number.isFinite(serverSignInMs) ? serverSignInMs : now;
      supabaseResponse.cookies.set(
        SESSION_START_COOKIE,
        String(anchorMs),
        getSessionStartCookieOptions(isHttps)
      );
    }
  }

  // Skip the marketing landing page: send signed-in users straight to Overview (/dashboard)
  // and signed-out visitors directly to /login.
  if (pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = user ? "/dashboard" : "/login";
    url.search = "";
    const redirectRes = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((c) => {
      redirectRes.cookies.set(c);
    });
    return redirectRes;
  }

  if (isProtected && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", nextTarget);
    const redirectRes = NextResponse.redirect(url);
    // Preserve any cookie refreshes or deletions emitted by supabase.auth.getUser()
    supabaseResponse.cookies.getAll().forEach((c) => {
      redirectRes.cookies.set(c);
    });
    return redirectRes;
  }

  return supabaseResponse;
}
