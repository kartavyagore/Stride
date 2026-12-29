import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { revokeAllTrustedDevices } from "@/lib/security/trusted-device";
import { isSameOriginRequest } from "@/lib/security/webauthn";
import {
  getSessionStartDeleteCookieOptions,
  getTrustedDeviceDeleteCookieOptions,
  isRequestHttps,
  SESSION_START_COOKIE,
  TRUSTED_DEVICE_COOKIE,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";
import {
  createSupabaseAdminClient,
  getAuthenticatedUser,
} from "@/lib/supabase/server";

/**
 * Instantly revokes ALL trusted device sessions for the authenticated user
 * (e.g., if a phone is lost or stolen) and performs a global sign-out.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`devices_revoke_all:${user.id}`, 5, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many requests. Please wait." }, { status: 429 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Server auth client is not configured." },
      { status: 503 }
    );
  }

  const result = await revokeAllTrustedDevices(admin, user.id);
  if (!result.ok) {
    return NextResponse.json(
      { error: "Could not revoke trusted devices." },
      { status: 500 }
    );
  }

  // Global sign-out invalidates Supabase refresh tokens across every device
  await supabase.auth.signOut({ scope: "global" }).catch(() => {});

  const isHttps = isRequestHttps(request);
  const res = NextResponse.json(
    { ok: true, revokedCount: result.count },
    { headers: { "Cache-Control": "no-store" } }
  );

  for (const c of request.cookies.getAll()) {
    if (c.name.startsWith("sb-") || c.name.includes("auth-token")) {
      res.cookies.set(c.name, "", withPersistentSessionCookie("", { path: "/" }, isHttps));
    }
  }
  res.cookies.set(SESSION_START_COOKIE, "", getSessionStartDeleteCookieOptions(isHttps));
  res.cookies.set(TRUSTED_DEVICE_COOKIE, "", getTrustedDeviceDeleteCookieOptions(isHttps));

  return res;
}
