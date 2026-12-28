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
  getUserEmailById,
  getWebAuthnRpConfig,
  mintOwnerSessionCookies,
} from "@/lib/security/webauthn";
import { isRequestHttps } from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

const CHALLENGE_COOKIE = "stride_webauthn_auth_challenge";

function getClientIp(request: NextRequest): string {
  const vercelIp = request.headers.get("x-vercel-forwarded-for");
  if (vercelIp) return vercelIp.split(",")[0]?.trim() || "unknown";
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    return parts[parts.length - 1] || "unknown";
  }
  return "unknown";
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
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
  if (!responsePayload || typeof responsePayload.id !== "string") {
    return NextResponse.json({ error: "Invalid passkey assertion." }, { status: 400 });
  }

  const consumed = await consumeWebAuthnChallenge(admin, {
    challenge: expectedChallenge,
    purpose: "authenticate",
    userId: null,
  });

  if (!consumed) {
    return NextResponse.json(
      { error: "Challenge expired or already used. Tap Fingerprint again." },
      { status: 400 }
    );
  }

  const { data: passkey, error: findError } = await admin
    .from("passkeys")
    .select("id, user_id, credential_id, public_key, counter, transports")
    .eq("credential_id", responsePayload.id)
    .maybeSingle();

  if (findError || !passkey) {
    return NextResponse.json(
      { error: "Recognized passkey not found. Use backup passcode." },
      { status: 401 }
    );
  }

  const { rpID, origin } = getWebAuthnRpConfig(request);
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
        counter: Number(passkey.counter ?? 0),
        transports: Array.isArray(passkey.transports)
          ? (passkey.transports as AuthenticatorTransport[])
          : undefined,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Passkey verification failed." },
      { status: 401 }
    );
  }

  if (!verification.verified) {
    return NextResponse.json({ error: "Passkey verification failed." }, { status: 401 });
  }

  const userId = String(passkey.user_id);
  const ownerEmail =
    (await getUserEmailById(admin, userId)) || process.env.STRIDE_OWNER_EMAIL?.trim();
  if (!ownerEmail) {
    return NextResponse.json(
      { error: "Unable to resolve account email for session." },
      { status: 500 }
    );
  }

  // Update signature counter & last_used_at to prevent cloned-authenticator replays
  await admin
    .from("passkeys")
    .update({
      counter: verification.authenticationInfo.newCounter,
      last_used_at: new Date().toISOString(),
    })
    .eq("id", passkey.id);

  const minted = await mintOwnerSessionCookies(request, admin, ownerEmail);
  if ("error" in minted) {
    return NextResponse.json({ error: minted.error }, { status: minted.status });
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
  res.cookies.set(CHALLENGE_COOKIE, "", {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isRequestHttps(request),
    maxAge: 0,
    expires: new Date(0),
  });
  return res;
}
