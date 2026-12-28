import { NextResponse, type NextRequest } from "next/server";
import {
  hashDeviceToken,
  revokeTrustedDevice,
} from "@/lib/security/trusted-device";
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
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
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
    if (row && String(row.token_hash) === hashDeviceToken(currentToken)) {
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
