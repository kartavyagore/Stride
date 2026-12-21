import { NextResponse } from "next/server";
import {
  getSessionStartCookieOptions,
  SESSION_START_COOKIE,
} from "@/lib/supabase/cookie-options";
import { getAuthenticatedUser } from "@/lib/supabase/server";

/**
 * Stamps the start of a fresh 7-day persistent login window right after
 * email/password login or signup.
 */
export async function POST() {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const res = NextResponse.json({
    ok: true,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
  });
  res.cookies.set(
    SESSION_START_COOKIE,
    String(Date.now()),
    getSessionStartCookieOptions()
  );
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_START_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
