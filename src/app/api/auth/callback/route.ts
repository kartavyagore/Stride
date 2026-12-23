import { NextResponse } from "next/server";
import {
  getSessionStartCookieOptions,
  isRequestHttps,
  SESSION_START_COOKIE,
} from "@/lib/supabase/cookie-options";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sanitizeNextPath } from "@/lib/validation/schemas";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const safeNext = sanitizeNextPath(searchParams.get("next"), "/dashboard");
  const isHttps = isRequestHttps(request);

  if (code) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        const res = NextResponse.redirect(new URL(safeNext, origin));
        // Start fresh 7-day persistent login clock on OAuth / email confirm login
        res.cookies.set(
          SESSION_START_COOKIE,
          String(Date.now()),
          getSessionStartCookieOptions(isHttps)
        );
        return res;
      }
    }
  }

  return NextResponse.redirect(new URL("/login?error=auth_callback_failed", origin));
}
