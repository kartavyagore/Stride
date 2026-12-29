import { verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { deriveDeviceLabel } from "@/lib/security/trusted-device";
import {
  consumeWebAuthnChallenge,
  getWebAuthnRpConfig,
  isSameOriginRequest,
} from "@/lib/security/webauthn";
import { isRequestHttps } from "@/lib/supabase/cookie-options";
import {
  createSupabaseAdminClient,
  getAuthenticatedUser,
} from "@/lib/supabase/server";

const CHALLENGE_COOKIE = "stride_webauthn_reg_challenge";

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

  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`webauthn_reg_ver:${user.id}`, 15, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many passkey setup attempts. Please wait a bit." },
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
      { error: "Passkey setup session expired. Please try again." },
      { status: 400 }
    );
  }

  const body = (await request.json().catch(() => null)) as {
    response?: RegistrationResponseJSON;
    label?: unknown;
  } | null;

  if (!body?.response || typeof body.response !== "object") {
    return NextResponse.json({ error: "Invalid passkey payload." }, { status: 400 });
  }

  const consumed = await consumeWebAuthnChallenge(admin, {
    challenge: expectedChallenge,
    purpose: "register",
    userId: user.id,
  });

  if (!consumed) {
    const res = NextResponse.json(
      { error: "Passkey challenge expired or already used. Please try again." },
      { status: 400 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  const { rpID, origin } = getWebAuthnRpConfig(request);
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch (err) {
    console.error("[passkey/register/verify] verification error:", err);
    const res = NextResponse.json(
      { error: "Passkey verification failed. Please try again." },
      { status: 400 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  if (!verification.verified || !verification.registrationInfo) {
    const res = NextResponse.json({ error: "Passkey could not be verified." }, { status: 400 });
    clearChallengeCookie(res, request);
    return res;
  }

  const { credential, credentialDeviceType, credentialBackedUp } =
    verification.registrationInfo;
  const rawLabel = typeof body.label === "string" ? body.label.trim() : "";
  const label = (
    rawLabel || deriveDeviceLabel(request.headers.get("user-agent"))
  ).slice(0, 80);

  const { data: saved, error: insertError } = await admin
    .from("passkeys")
    .insert({
      user_id: user.id,
      credential_id: credential.id,
      public_key: Buffer.from(credential.publicKey).toString("base64url"),
      counter: credential.counter,
      device_type: credentialDeviceType,
      backed_up: credentialBackedUp,
      transports: credential.transports ?? [],
      label,
    })
    .select("id, label, device_type, backed_up, created_at, last_used_at")
    .single();

  if (insertError || !saved) {
    console.error("[passkey/register/verify] insert error:", insertError?.message);
    const res = NextResponse.json(
      { error: "Could not save passkey." },
      { status: 500 }
    );
    clearChallengeCookie(res, request);
    return res;
  }

  const res = NextResponse.json({
    ok: true,
    passkey: {
      id: String(saved.id),
      label: String(saved.label),
      deviceType: String(saved.device_type),
      backedUp: Boolean(saved.backed_up),
      createdAt: String(saved.created_at),
      lastUsedAt: saved.last_used_at ? String(saved.last_used_at) : null,
    },
  });
  clearChallengeCookie(res, request);
  return res;
}
