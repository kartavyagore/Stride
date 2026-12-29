import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  constantTimeEqualHex,
  hashDeviceToken,
  revokeTrustedDevice,
} from "@/lib/security/trusted-device";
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`device_revoke:${user.id}`, 15, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many requests. Please wait." }, { status: 429 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid device ID." }, { status: 400 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Server auth client is not configured." },
      { status: 503 }
    );
  }

  const currentToken = request.cookies.get(TRUSTED_DEVICE_COOKIE)?.value ?? null;
  let isCurrent = false;
  if (currentToken) {
    const { data: row } = await admin
      .from("trusted_devices")
      .select("token_hash")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (row && constantTimeEqualHex(String(row.token_hash), hashDeviceToken(currentToken))) {
      isCurrent = true;
    }
  }

  const result = await revokeTrustedDevice(admin, user.id, id);
  if (result.notFound) {
    return NextResponse.json({ error: "Device not found." }, { status: 404 });
  }
  if (!result.revoked) {
    return NextResponse.json({ error: "Could not revoke device." }, { status: 500 });
  }

  const res = NextResponse.json({ ok: true, signedOutCurrent: isCurrent });
  if (isCurrent) {
    const isHttps = isRequestHttps(request);
    await supabase.auth.signOut().catch(() => {});
    for (const c of request.cookies.getAll()) {
      if (c.name.startsWith("sb-") || c.name.includes("auth-token")) {
        res.cookies.set(c.name, "", withPersistentSessionCookie("", { path: "/" }, isHttps));
      }
    }
    res.cookies.set(SESSION_START_COOKIE, "", getSessionStartDeleteCookieOptions(isHttps));
    res.cookies.set(TRUSTED_DEVICE_COOKIE, "", getTrustedDeviceDeleteCookieOptions(isHttps));
  }
  return res;
}
