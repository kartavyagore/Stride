import { NextResponse } from "next/server";
import {
  getSessionStartCookieOptions,
  SESSION_START_COOKIE,
} from "@/lib/supabase/cookie-options";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  if (code) {
    const supabase = await createSupabaseServerClient();
    if (supabase) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        const res = NextResponse.redirect(`${origin}${safeNext}`);
        // Start fresh 7-day persistent login clock on OAuth / email confirm login
        res.cookies.set(
          SESSION_START_COOKIE,
          String(Date.now()),
          getSessionStartCookieOptions()
        );
        return res;
      }
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
