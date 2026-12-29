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
  getTrustedDeviceDeleteCookieOptions,
  getTrustedDeviceMaxAgeMs,
  isRequestHttps,
  SESSION_START_COOKIE,
  TRUSTED_DEVICE_COOKIE,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";
import { verifyTrustedDeviceWithStatus } from "@/lib/security/trusted-device";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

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
  const rawDeviceToken = request.cookies.get(TRUSTED_DEVICE_COOKIE)?.value;
  const maxAgeMs = getTrustedDeviceMaxAgeMs();

  // Check revocable Trusted Device token (if present) on page navigations.
  // Only terminate & clear cookie when confirmed revoked/expired (never on transient DB errors).
  let activeTrustedDevice: { id: string; user_id: string } | null = null;
  if (rawDeviceToken) {
    const admin = createSupabaseAdminClient();
    if (admin) {
      const check = await verifyTrustedDeviceWithStatus(admin, rawDeviceToken);
      if (check.status === "active") {
        activeTrustedDevice = check.device;
      } else if (check.status === "revoked") {
        if (user) {
          await supabase.auth.signOut().catch(() => {});
        }
        if (isProtected || pathname === "/") {
          const url = request.nextUrl.clone();
          url.pathname = "/login";
          url.search = "";
          url.searchParams.set("reason", "device_revoked");
          if (isProtected) url.searchParams.set("next", nextTarget);
          const redirectRes = NextResponse.redirect(url);
          clearSupabaseCookiesOnResponse(request, redirectRes, isHttps);
          redirectRes.cookies.set(
            SESSION_START_COOKIE,
            "",
            getSessionStartDeleteCookieOptions(isHttps)
          );
          redirectRes.cookies.set(
            TRUSTED_DEVICE_COOKIE,
            "",
            getTrustedDeviceDeleteCookieOptions(isHttps)
          );
          return redirectRes;
        }
      }
    }
  }

  // Enforce hard configurable trusted-device lifetime (default 90 days) using BOTH
  // server-authoritative `user.last_sign_in_at` and the HttpOnly `SESSION_START_COOKIE` clock.
  if (user) {
    const now = Date.now();
    const rawStarted = request.cookies.get(SESSION_START_COOKIE)?.value;
    const cookieStartedMs = rawStarted ? Number(rawStarted) : NaN;
    const serverSignInMs = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : NaN;

    const cookieExpired = Number.isFinite(cookieStartedMs) && now - cookieStartedMs > maxAgeMs;
    const serverExpired = Number.isFinite(serverSignInMs) && now - serverSignInMs > maxAgeMs;

    if (cookieExpired || serverExpired) {
      // If a valid unrevoked 90-day Trusted Device cookie exists, silently refresh
      // the Supabase JWT session with zero login prompt!
      if (activeTrustedDevice && (isProtected || pathname === "/")) {
        const refreshUrl = request.nextUrl.clone();
        refreshUrl.pathname = "/api/auth/trusted-session";
        refreshUrl.search = "";
        refreshUrl.searchParams.set("next", pathname === "/" ? "/dashboard" : nextTarget);
        return NextResponse.redirect(refreshUrl);
      }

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
    // cookie can NEVER reset or extend the session clock.
    if (!Number.isFinite(cookieStartedMs)) {
      const anchorMs = Number.isFinite(serverSignInMs) ? serverSignInMs : now;
      supabaseResponse.cookies.set(
        SESSION_START_COOKIE,
        String(anchorMs),
        getSessionStartCookieOptions(isHttps)
      );
    }
  }

  // Silent Trusted Device renewal when Supabase session cookie dropped (e.g. Android WebView kill)
  // but the user's revocable 90-day Trusted Device cookie is still valid and unrevoked!
  if (!user && activeTrustedDevice && (isProtected || pathname === "/")) {
    const refreshUrl = request.nextUrl.clone();
    refreshUrl.pathname = "/api/auth/trusted-session";
    refreshUrl.search = "";
    refreshUrl.searchParams.set("next", pathname === "/" ? "/dashboard" : nextTarget);
    return NextResponse.redirect(refreshUrl);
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
