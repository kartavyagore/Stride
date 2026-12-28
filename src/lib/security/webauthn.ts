import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest, NextResponse } from "next/server";
import {
  getAppUrl,
  getSupabasePublishableKey,
  getSupabaseUrl,
} from "@/lib/env";
import {
  getSessionStartCookieOptions,
  getTrustedDeviceCookieOptions,
  isRequestHttps,
  SESSION_START_COOKIE,
  TRUSTED_DEVICE_COOKIE,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";
import { issueTrustedDevice } from "@/lib/security/trusted-device";

if (typeof window !== "undefined") {
  throw new Error("webauthn.ts must only be imported in server-side code.");
}

export const RP_NAME = "STRIDE AI";
const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export interface WebAuthnRpConfig {
  rpID: string;
  rpName: string;
  origin: string;
}

/**
 * Resolves WebAuthn RP ID and expected origin against an explicit allowlist
 * (canonical `NEXT_PUBLIC_APP_URL`, Vercel URL, and local dev hosts) so crafted
 * Host headers can never spoof attestation or assertion origins.
 */
export function getWebAuthnRpConfig(request: Request): WebAuthnRpConfig {
  const allowedOrigins = new Set<string>();
  const addAllowed = (raw: string | undefined) => {
    if (!raw) return;
    try {
      const parsed = new URL(raw);
      allowedOrigins.add(parsed.origin);
    } catch {
      // ignore invalid env value
    }
  };

  addAllowed(getAppUrl());
  addAllowed(process.env.NEXT_PUBLIC_APP_URL);
  if (process.env.VERCEL_URL) {
    addAllowed(`https://${process.env.VERCEL_URL}`);
  }
  allowedOrigins.add("https://get-fit-asap.vercel.app");

  const reqUrl = new URL(request.url);
  const reqProto = isRequestHttps(request) ? "https" : "http";
  const reqHost = (request.headers.get("host") || reqUrl.host).trim().toLowerCase();
  const reqOrigin = `${reqProto}://${reqHost}`;
  const reqHostname = reqHost.split(":")[0];

  const isLocalHost = reqHostname === "localhost" || reqHostname === "127.0.0.1";
  const chosenOrigin =
    isLocalHost || allowedOrigins.has(reqOrigin) ? reqOrigin : getAppUrl();

  const chosenUrl = new URL(chosenOrigin);
  return {
    rpID: chosenUrl.hostname,
    rpName: RP_NAME,
    origin: chosenUrl.origin,
  };
}

export async function storeWebAuthnChallenge(
  admin: SupabaseClient,
  params: { challenge: string; purpose: "register" | "authenticate"; userId?: string | null }
): Promise<boolean> {
  // Opportunistically prune expired challenges (~5% of writes)
  if (Math.random() < 0.05) {
    void admin
      .from("webauthn_challenges")
      .delete()
      .lt("expires_at", new Date().toISOString());
  }

  const { error } = await admin.from("webauthn_challenges").insert({
    challenge: params.challenge,
    purpose: params.purpose,
    user_id: params.userId ?? null,
    expires_at: new Date(Date.now() + CHALLENGE_TTL_MS).toISOString(),
  });

  if (error) {
    console.error("[webauthn] store challenge failed:", error.message);
    return false;
  }
  return true;
}

/**
 * Atomically consumes a single-use challenge row (prevents replay attacks).
 */
export async function consumeWebAuthnChallenge(
  admin: SupabaseClient,
  params: { challenge: string; purpose: "register" | "authenticate"; userId?: string | null }
): Promise<boolean> {
  let query = admin
    .from("webauthn_challenges")
    .delete()
    .eq("challenge", params.challenge)
    .eq("purpose", params.purpose)
    .gt("expires_at", new Date().toISOString());

  if (params.userId) {
    query = query.eq("user_id", params.userId);
  }

  const { data, error } = await query.select("id");
  if (error || !data || data.length === 0) {
    return false;
  }
  return true;
}

export interface PendingCookie {
  name: string;
  value: string;
  options?: Parameters<typeof withPersistentSessionCookie>[1];
}

/**
 * Shared audited helper that mints a genuine Supabase Auth JWT session for an
 * existing verified Auth user via one-time magiclink + verifyOtp.
 * Reused by Passkey login, backup Passcode login, and Trusted Device renewal.
 */
export async function mintOwnerSessionCookies(
  request: NextRequest,
  admin: SupabaseClient,
  ownerEmail: string
): Promise<{ cookies: PendingCookie[] } | { error: string; status: number }> {
  // Verify user already exists so generateLink(type: "magiclink") never auto-creates stray users
  const { data: userList, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (!listError && userList?.users) {
    const match = userList.users.find(
      (u) => u.email?.toLowerCase() === ownerEmail.toLowerCase()
    );
    if (!match && userList.users.length < 1000) {
      return {
        error: "Unable to sign in. Check server authentication configuration.",
        status: 500,
      };
    }
  }

  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: ownerEmail,
  });

  const tokenHash = linkData?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    return {
      error: "Unable to establish login session. Check server configuration.",
      status: 500,
    };
  }

  const pendingCookies: PendingCookie[] = [];
  const supabase = createServerClient(
    getSupabaseUrl(),
    getSupabasePublishableKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => {
            pendingCookies.push({ name, value, options });
          });
        },
      },
    }
  );

  const { error: otpError } = await supabase.auth.verifyOtp({
    type: "magiclink",
    token_hash: tokenHash,
  });

  if (otpError) {
    return {
      error: "Unable to verify login session. Please try again.",
      status: 500,
    };
  }

  return { cookies: pendingCookies };
}

/**
 * Applies minted Supabase auth cookies, persistent 90-day session clock, and
 * (optionally) a fresh revocable Trusted Device cookie onto a NextResponse.
 */
export async function applySessionCookies(params: {
  request: NextRequest;
  response: NextResponse;
  cookies: PendingCookie[];
  admin?: SupabaseClient;
  userId?: string;
  issueNewTrustedDevice?: boolean;
}) {
  const isHttps = isRequestHttps(params.request);
  for (const c of params.cookies) {
    params.response.cookies.set(
      c.name,
      c.value,
      withPersistentSessionCookie(c.value, c.options, isHttps)
    );
  }
  params.response.cookies.set(
    SESSION_START_COOKIE,
    String(Date.now()),
    getSessionStartCookieOptions(isHttps)
  );

  if (params.issueNewTrustedDevice && params.admin && params.userId) {
    const issued = await issueTrustedDevice(params.admin, params.userId, params.request);
    if (issued) {
      params.response.cookies.set(
        TRUSTED_DEVICE_COOKIE,
        issued.rawToken,
        getTrustedDeviceCookieOptions(isHttps, issued.expiresAt)
      );
    }
  }
}

/** Looks up user email by ID using Supabase Admin API. */
export async function getUserEmailById(
  admin: SupabaseClient,
  userId: string
): Promise<string | null> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data?.user?.email) {
    return null;
  }
  return data.user.email;
}
