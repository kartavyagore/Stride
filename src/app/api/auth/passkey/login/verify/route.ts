import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  AuthenticatorTransport,
} from "@simplewebauthn/server";
import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  applySessionCookies,
  consumeWebAuthnChallenge,
  getTrustedClientIp,
  getUserEmailById,
  getWebAuthnRpConfig,
  isSameOriginRequest,
  mintOwnerSessionCookies,
} from "@/lib/security/webauthn";
import { isRequestHttps } from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const CHALLENGE_COOKIE = "stride_webauthn_auth_challenge";

function clearChallengeCookie(res: NextResponse, request: NextRequest) {
  res.cookies.set(CHALLENGE_COOKIE, "", {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isRequestHttps(request),
    maxAge: 0,
    expires: new Date(0),
  });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const ip = getTrustedClientIp(request);
  const limit = await checkRateLimit(`webauthn_auth_ver:${ip}`, 10, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many passkey attempts. Please wait 15 minutes." },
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

  const expectedChallenge = request.cookies.get(CHALLENGE_COOKIE)?.value;
  if (!expectedChallenge) {
    return NextResponse.json(
      { error: "Sign-in challenge expired. Tap Fingerprint again." },
      { status: 400 }
    );
  }

  const responsePayload = (await request.json().catch(() => null)) as AuthenticationResponseJSON | null;
  if (
    !responsePayload ||
    typeof responsePayload.id !== "string" ||
    responsePayload.id.length === 0 ||
    responsePayload.id.length > 1024
  ) {
    return NextResponse.json({ error: "Invalid passkey assertion." }, { status: 400 });
  }

  const consumed = await consumeWebAuthnChallenge(admin, {
    challenge: expectedChallenge,
    purpose: "authenticate",
    userId: null,
  });

  if (!consumed) {
    const res = NextResponse.json(
      { error: "Challenge expired or already used. Tap Fingerprint again." },
      { status: 400 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  const { data: passkey, error: findError } = await admin
    .from("passkeys")
    .select("id, user_id, credential_id, public_key, counter, transports")
    .eq("credential_id", responsePayload.id)
    .maybeSingle();

  if (findError || !passkey) {
    const res = NextResponse.json(
      { error: "Recognized passkey not found. Use backup passcode." },
      { status: 401 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  const { rpID, origin } = getWebAuthnRpConfig(request);
  const oldCounter = Number(passkey.counter ?? 0);
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: responsePayload,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: String(passkey.credential_id),
        publicKey: new Uint8Array(Buffer.from(String(passkey.public_key), "base64url")),
        counter: oldCounter,
        transports: Array.isArray(passkey.transports)
          ? (passkey.transports as AuthenticatorTransport[])
          : undefined,
      },
    });
  } catch (err) {
    console.error("[passkey/login/verify] verification error:", err);
    const res = NextResponse.json(
      { error: "Passkey verification failed. Use backup passcode." },
      { status: 401 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  if (!verification.verified) {
    const res = NextResponse.json({ error: "Passkey verification failed." }, { status: 401 });
    clearChallengeCookie(res, request);
    return res;
  }

  const userId = String(passkey.user_id);
  // Strictly resolve the passkey owner's email — never fall back to STRIDE_OWNER_EMAIL
  const ownerEmail = await getUserEmailById(admin, userId);
  if (!ownerEmail) {
    const res = NextResponse.json(
      { error: "Unable to resolve account email for session." },
      { status: 401 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  // Atomic optimistic signature counter update to block concurrent replay attacks
  const { data: counterUpdated, error: counterErr } = await admin
    .from("passkeys")
    .update({
      counter: verification.authenticationInfo.newCounter,
      last_used_at: new Date().toISOString(),
    })
    .eq("id", passkey.id)
    .eq("counter", oldCounter)
    .select("id")
    .maybeSingle();

  if (counterErr || !counterUpdated) {
    console.error("[passkey/login/verify] counter update failed:", counterErr?.message ?? "conflict");
    const res = NextResponse.json(
      { error: "Passkey replay detected or update failed. Please try again." },
      { status: 401 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  const minted = await mintOwnerSessionCookies(request, admin, ownerEmail);
  if ("error" in minted) {
    const res = NextResponse.json({ error: minted.error }, { status: minted.status });
    clearChallengeCookie(res, request);
    return res;
  }

  const res = NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } }
  );
  await applySessionCookies({
    request,
    response: res,
    cookies: minted.cookies,
    admin,
    userId,
    issueNewTrustedDevice: true,
  });
  clearChallengeCookie(res, request);
  return res;
}
