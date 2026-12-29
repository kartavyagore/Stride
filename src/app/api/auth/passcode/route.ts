import { NextResponse, type NextRequest } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { checkRateLimit, resetRateLimit } from "@/lib/security/rate-limit";
import {
  getServerPasscodeConfig,
  verifyServerPasscode,
} from "@/lib/security/server-passcode";
import {
  applySessionCookies,
  getTrustedClientIp,
  isSameOriginRequest,
  mintOwnerSessionCookies,
} from "@/lib/security/webauthn";
import { getTrustedDeviceDays } from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { passcodeLoginSchema } from "@/lib/validation/schemas";

const MAX_IP_ATTEMPTS_PER_WINDOW = 5;
const MAX_GLOBAL_ATTEMPTS_PER_WINDOW = 15;
const MAX_MALFORMED_IP_PER_WINDOW = 20;
const WINDOW_SECONDS = 15 * 60; // 15 minutes

/**
 * Returns minimal non-secret passcode configuration metadata so the login keypad
 * renders cleanly without exposing missing env var names or secrets.
 */
export async function GET() {
  const status = getServerPasscodeConfig();
  const configured = status.configured && isSupabaseConfigured();
  return NextResponse.json(
    {
      configured,
      length: configured ? status.length : 4,
      trustedDeviceDays: getTrustedDeviceDays(),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

/**
 * Server-verified passcode-only login for personal single-user access.
 *
 * Security model:
 * - Validates request payload BEFORE consuming global rate-limit budget (prevents DoS).
 * - Enforces atomic Postgres-backed per-IP (5/15m) + global (15/15m) limits.
 * - Verifies passcode server-side with scrypt (preferred) or SHA-256 + timingSafeEqual.
 * - Verifies STRIDE_OWNER_EMAIL exists before minting a magiclink session (no stray users).
 * - Mints a genuine Supabase Auth JWT session so all RLS policies remain enforced.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Authentication service is not configured." },
      { status: 503 }
    );
  }

  const config = getServerPasscodeConfig();
  if (!config.configured) {
    return NextResponse.json(
      { error: "Passcode login is not configured on the server." },
      { status: 503 }
    );
  }

  const ip = getTrustedClientIp(request);

  // Validate JSON + schema BEFORE touching the global lockout bucket so malformed
  // anonymous requests cannot permanently lock out the owner.
  const json = await request.json().catch(() => null);
  const parsed = passcodeLoginSchema.safeParse(json);
  if (!parsed.success) {
    const malformedLimit = await checkRateLimit(
      `passcode_malformed:ip:${ip}`,
      MAX_MALFORMED_IP_PER_WINDOW,
      WINDOW_SECONDS
    );
    if (!malformedLimit.allowed) {
      return NextResponse.json(
        { error: "Too many invalid requests. Please wait before trying again." },
        { status: 429, headers: { "Retry-After": "900" } }
      );
    }
    return NextResponse.json(
      { error: "Enter a valid numeric passcode (4–8 digits)." },
      { status: 400 }
    );
  }

  // Enforce atomic brute-force limits per IP AND globally
  const [ipLimit, globalLimit] = await Promise.all([
    checkRateLimit(`passcode_login:ip:${ip}`, MAX_IP_ATTEMPTS_PER_WINDOW, WINDOW_SECONDS),
    checkRateLimit("passcode_login:global", MAX_GLOBAL_ATTEMPTS_PER_WINDOW, WINDOW_SECONDS),
  ]);

  if (!ipLimit.allowed || !globalLimit.allowed) {
    return NextResponse.json(
      {
        error: "Too many passcode attempts. Please wait 15 minutes before trying again.",
        lockedOut: true,
        remaining: 0,
      },
      { status: 429, headers: { "Retry-After": "900" } }
    );
  }

  const valid = verifyServerPasscode(parsed.data.passcode);
  if (!valid) {
    const remaining = Math.min(ipLimit.remaining, globalLimit.remaining);
    return NextResponse.json(
      {
        error:
          remaining > 0
            ? `Incorrect passcode. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`
            : "Too many incorrect attempts. Locked for 15 minutes.",
        remaining,
        lockedOut: remaining <= 0,
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  const ownerEmail = process.env.STRIDE_OWNER_EMAIL?.trim();
  if (!admin || !ownerEmail) {
    return NextResponse.json(
      { error: "Server auth client is not configured." },
      { status: 503 }
    );
  }

  // Mint a genuine Supabase Auth JWT session via shared audited helper
  const minted = await mintOwnerSessionCookies(request, admin, ownerEmail);
  if ("error" in minted) {
    return NextResponse.json({ error: minted.error }, { status: minted.status });
  }

  // Clear failure counters after successful authentication
  await Promise.all([
    resetRateLimit(`passcode_login:ip:${ip}`),
    resetRateLimit("passcode_login:global"),
  ]);

  const response = NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } }
  );
  await applySessionCookies({
    request,
    response,
    cookies: minted.cookies,
    admin,
    userId: minted.userId,
    issueNewTrustedDevice: Boolean(minted.userId),
  });

  return response;
}
