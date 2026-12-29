import { generateAuthenticationOptions } from "@simplewebauthn/server";
import type { AuthenticatorTransport } from "@simplewebauthn/server";
import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  getTrustedClientIp,
  getWebAuthnRpConfig,
  isSameOriginRequest,
  storeWebAuthnChallenge,
} from "@/lib/security/webauthn";
import { isRequestHttps } from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const CHALLENGE_COOKIE = "stride_webauthn_auth_challenge";

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const ip = getTrustedClientIp(request);
  const limit = await checkRateLimit(`webauthn_auth_opt:${ip}`, 20, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in requests. Please wait a few minutes." },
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

  const { rpID } = getWebAuthnRpConfig(request);
  const { data: passkeyRows, error } = await admin
    .from("passkeys")
    .select("credential_id, transports");

  if (error || !passkeyRows || passkeyRows.length === 0) {
    return NextResponse.json(
      { error: "No passkeys registered yet." },
      { status: 404 }
    );
  }

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    allowCredentials: passkeyRows.map((row) => ({
      id: String(row.credential_id),
      transports: Array.isArray(row.transports)
        ? (row.transports as AuthenticatorTransport[])
        : undefined,
    })),
  });

  const stored = await storeWebAuthnChallenge(admin, {
    challenge: options.challenge,
    purpose: "authenticate",
    userId: null,
  });

  if (!stored) {
    return NextResponse.json(
      { error: "Could not start passkey sign-in." },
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
