import { generateRegistrationOptions } from "@simplewebauthn/server";
import type { AuthenticatorTransport } from "@simplewebauthn/server";
import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  getWebAuthnRpConfig,
  isSameOriginRequest,
  storeWebAuthnChallenge,
} from "@/lib/security/webauthn";
import { isRequestHttps } from "@/lib/supabase/cookie-options";
import {
  createSupabaseAdminClient,
  getAuthenticatedUser,
} from "@/lib/supabase/server";

const CHALLENGE_COOKIE = "stride_webauthn_reg_challenge";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`webauthn_reg_opt:${user.id}`, 10, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many passkey setup requests. Please wait a bit." },
      { status: 429 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Server auth client is not configured." },
      { status: 503 }
    );
  }

  const { rpID, rpName } = getWebAuthnRpConfig(request);
  const { data: existing } = await admin
    .from("passkeys")
    .select("credential_id, transports")
    .eq("user_id", user.id);

  const excludeCredentials = (existing ?? []).map((row) => ({
    id: String(row.credential_id),
    transports: Array.isArray(row.transports)
      ? (row.transports as AuthenticatorTransport[])
      : undefined,
  }));

  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: user.email || user.id,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials,
    authenticatorSelection: {
      residentKey: "preferred",
      userVerification: "required",
    },
  });

  const stored = await storeWebAuthnChallenge(admin, {
    challenge: options.challenge,
    purpose: "register",
    userId: user.id,
  });

  if (!stored) {
    return NextResponse.json(
      { error: "Could not initialize passkey setup. Make sure migration 0005 is applied." },
      { status: 500 }
    );
  }

  const res = NextResponse.json(options, {
    headers: { "Cache-Control": "no-store" },
  });
  res.cookies.set(CHALLENGE_COOKIE, options.challenge, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isRequestHttps(request),
    maxAge: 300,
  });
  return res;
}
