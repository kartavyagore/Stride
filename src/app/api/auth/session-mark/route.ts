import { NextResponse } from "next/server";
import {
  getSessionStartCookieOptions,
  getSessionStartDeleteCookieOptions,
  isRequestHttps,
  SESSION_MAX_AGE_MS,
  SESSION_START_COOKIE,
} from "@/lib/supabase/cookie-options";
import { getAuthenticatedUser } from "@/lib/supabase/server";

/**
 * Stamps the start of a fresh 7-day persistent login window right after
 * email/password login or signup.
 */
export async function POST(request: Request) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const isHttps = isRequestHttps(request);
  const res = NextResponse.json({
    ok: true,
    expiresAt: new Date(Date.now() + SESSION_MAX_AGE_MS).toISOString(),
  });
  res.cookies.set(
    SESSION_START_COOKIE,
    String(Date.now()),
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
