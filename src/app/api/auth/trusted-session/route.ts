import { NextResponse, type NextRequest } from "next/server";
import { verifyTrustedDevice } from "@/lib/security/trusted-device";
import {
  applySessionCookies,
  getUserEmailById,
  mintOwnerSessionCookies,
} from "@/lib/security/webauthn";
import {
  getSessionStartDeleteCookieOptions,
  getTrustedDeviceDeleteCookieOptions,
  isRequestHttps,
  TRUSTED_DEVICE_COOKIE,
  SESSION_START_COOKIE,
} from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { sanitizeNextPath } from "@/lib/validation/schemas";

/**
 * Silently mints fresh Supabase JWT session cookies when a valid, unrevoked,
 * unexpired 90-day Trusted Device cookie is present (e.g. after WebView dropped
 * session cookies or the underlying Supabase cookie expired).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const safeNext = sanitizeNextPath(searchParams.get("next"), "/dashboard");
  const isHttps = isRequestHttps(request);
  const origin = new URL(request.url).origin;

  const clearAndRedirectLogin = (reason: string) => {
    const res = NextResponse.redirect(`${origin}/login?reason=${encodeURIComponent(reason)}`);
    res.cookies.set(TRUSTED_DEVICE_COOKIE, "", getTrustedDeviceDeleteCookieOptions(isHttps));
    res.cookies.set(SESSION_START_COOKIE, "", getSessionStartDeleteCookieOptions(isHttps));
    return res;
  };

  const rawDeviceToken = request.cookies.get(TRUSTED_DEVICE_COOKIE)?.value;
  const admin = createSupabaseAdminClient();
  if (!rawDeviceToken || !admin) {
    return clearAndRedirectLogin("session_expired");
  }

  const device = await verifyTrustedDevice(admin, rawDeviceToken);
  if (!device) {
    return clearAndRedirectLogin("device_revoked");
  }

  const ownerEmail = await getUserEmailById(admin, device.user_id);
  if (!ownerEmail) {
    return clearAndRedirectLogin("session_expired");
  }

  const minted = await mintOwnerSessionCookies(request, admin, ownerEmail);
  if ("error" in minted) {
    return clearAndRedirectLogin("session_expired");
  }

  const res = NextResponse.redirect(`${origin}${safeNext}`);
  // Reuse the existing valid trusted device cookie (do NOT rotate infinitely)
  await applySessionCookies({
    request,
    response: res,
    cookies: minted.cookies,
    issueNewTrustedDevice: false,
  });
  return res;
}
