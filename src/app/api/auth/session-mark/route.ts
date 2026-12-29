import { NextResponse } from "next/server";
import {
  getSessionStartCookieOptions,
  getSessionStartDeleteCookieOptions,
  getTrustedDeviceMaxAgeMs,
  isRequestHttps,
  SESSION_START_COOKIE,
} from "@/lib/supabase/cookie-options";
import { getAuthenticatedUser } from "@/lib/supabase/server";

/**
 * Stamps the HttpOnly session clock anchored to server-authoritative
 * `user.last_sign_in_at` so authenticated callers cannot indefinitely extend
 * their session clock by calling POST repeatedly.
 */
export async function POST(request: Request) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const serverSignInMs = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : NaN;
  const anchorMs = Number.isFinite(serverSignInMs) ? serverSignInMs : Date.now();
  const isHttps = isRequestHttps(request);
  const res = NextResponse.json({
    ok: true,
    expiresAt: new Date(anchorMs + getTrustedDeviceMaxAgeMs()).toISOString(),
  });
  res.cookies.set(
    SESSION_START_COOKIE,
    String(anchorMs),
    getSessionStartCookieOptions(isHttps)
  );
  return res;
}

export async function DELETE(request: Request) {
  const isHttps = isRequestHttps(request);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(
    SESSION_START_COOKIE,
    "",
    getSessionStartDeleteCookieOptions(isHttps)
  );
  return res;
}
