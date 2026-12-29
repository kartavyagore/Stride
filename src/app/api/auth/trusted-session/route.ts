import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { verifyTrustedDeviceWithStatus } from "@/lib/security/trusted-device";
import {
  applySessionCookies,
  getUserEmailById,
  mintOwnerSessionCookies,
} from "@/lib/security/webauthn";
import {
  getSessionStartDeleteCookieOptions,
  getTrustedDeviceDeleteCookieOptions,
  isRequestHttps,
  SESSION_START_COOKIE,
  TRUSTED_DEVICE_COOKIE,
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

  const redirectLoginPreservingDevice = (reason: string) =>
    NextResponse.redirect(new URL(`/login?reason=${encodeURIComponent(reason)}`, origin));

  const clearAndRedirectLogin = (reason: string) => {
    const res = NextResponse.redirect(new URL(`/login?reason=${encodeURIComponent(reason)}`, origin));
    res.cookies.set(TRUSTED_DEVICE_COOKIE, "", getTrustedDeviceDeleteCookieOptions(isHttps));
    res.cookies.set(SESSION_START_COOKIE, "", getSessionStartDeleteCookieOptions(isHttps));
    return res;
  };

  const rawDeviceToken = request.cookies.get(TRUSTED_DEVICE_COOKIE)?.value;
  const admin = createSupabaseAdminClient();
  if (!rawDeviceToken || !admin) {
    return clearAndRedirectLogin("session_expired");
  }

  const check = await verifyTrustedDeviceWithStatus(admin, rawDeviceToken);
  if (check.status === "revoked") {
    return clearAndRedirectLogin("device_revoked");
  }
  if (check.status === "error") {
    // Do NOT destroy a valid 90-day cookie on a transient DB hiccup
    return redirectLoginPreservingDevice("session_expired");
  }

  const device = check.device;
  const limit = await checkRateLimit(`trusted_refresh:${device.id}`, 10, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many session refresh attempts. Please wait before retrying." },
      { status: 429, headers: { "Retry-After": "900" } }
    );
  }

  const ownerEmail = await getUserEmailById(admin, device.user_id);
  if (!ownerEmail) {
    return redirectLoginPreservingDevice("session_expired");
  }

  const minted = await mintOwnerSessionCookies(request, admin, ownerEmail);
  if ("error" in minted) {
    return redirectLoginPreservingDevice("session_expired");
  }

  const res = NextResponse.redirect(new URL(safeNext, origin));
  // Reuse the existing valid trusted device cookie (do NOT rotate infinitely)
  await applySessionCookies({
    request,
    response: res,
    cookies: minted.cookies,
    issueNewTrustedDevice: false,
  });
  return res;
}
