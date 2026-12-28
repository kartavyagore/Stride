import { NextResponse, type NextRequest } from "next/server";
import { revokeTrustedDeviceByToken } from "@/lib/security/trusted-device";
import {
  getSessionStartCookieOptions,
  getSessionStartDeleteCookieOptions,
  getTrustedDeviceDeleteCookieOptions,
  getTrustedDeviceMaxAgeMs,
  isRequestHttps,
  SESSION_START_COOKIE,
  TRUSTED_DEVICE_COOKIE,
} from "@/lib/supabase/cookie-options";
import {
  createSupabaseAdminClient,
  getAuthenticatedUser,
} from "@/lib/supabase/server";

/**
 * Stamps the start of a fresh persistent login window (default 90 days) right after sign-in.
 */
export async function POST(request: NextRequest) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const isHttps = isRequestHttps(request);
  const res = NextResponse.json({
    ok: true,
    expiresAt: new Date(Date.now() + getTrustedDeviceMaxAgeMs()).toISOString(),
  });
  res.cookies.set(
    SESSION_START_COOKIE,
    String(Date.now()),
    getSessionStartCookieOptions(isHttps)
  );
  return res;
}

export async function DELETE(request: NextRequest) {
  const isHttps = isRequestHttps(request);
  const revokeDevice = new URL(request.url).searchParams.get("revokeDevice") === "1";

  if (revokeDevice) {
    const rawToken = request.cookies.get(TRUSTED_DEVICE_COOKIE)?.value;
    const admin = createSupabaseAdminClient();
    if (admin && rawToken) {
      await revokeTrustedDeviceByToken(admin, rawToken).catch(() => {});
    }
  }

  const res = NextResponse.json({ ok: true });
  res.cookies.set(
    SESSION_START_COOKIE,
    "",
    getSessionStartDeleteCookieOptions(isHttps)
  );
  if (revokeDevice) {
    res.cookies.set(
      TRUSTED_DEVICE_COOKIE,
      "",
      getTrustedDeviceDeleteCookieOptions(isHttps)
    );
  }
  return res;
}
