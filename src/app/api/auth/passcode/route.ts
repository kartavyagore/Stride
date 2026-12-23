import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from "@/lib/env";
import { checkRateLimit, resetRateLimit } from "@/lib/security/rate-limit";
import {
  getServerPasscodeConfig,
  verifyServerPasscode,
} from "@/lib/security/server-passcode";
import {
  getSessionStartCookieOptions,
  isRequestHttps,
  SESSION_START_COOKIE,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { passcodeLoginSchema } from "@/lib/validation/schemas";

const MAX_IP_ATTEMPTS_PER_WINDOW = 5;
const MAX_GLOBAL_ATTEMPTS_PER_WINDOW = 15;
const MAX_MALFORMED_IP_PER_WINDOW = 20;
const WINDOW_SECONDS = 15 * 60; // 15 minutes

function getClientIp(request: NextRequest): string {
  // Prefer platform-set headers before generic x-forwarded-for
  const vercelIp = request.headers.get("x-vercel-forwarded-for");
  if (vercelIp) {
    return vercelIp.split(",")[0]?.trim() || "unknown";
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    // Use rightmost entry appended by the nearest trusted reverse proxy
    const parts = fwd.split(",").map((p) => p.trim()).filter(Boolean);
    return parts[parts.length - 1] || "unknown";
  }
  return "unknown";
}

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

  const ip = getClientIp(request);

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

  // Prevent generateLink(type: "magiclink") from auto-creating a stray Auth account
  // if STRIDE_OWNER_EMAIL is mistyped.
  const { data: userList, error: listError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  if (!listError && userList?.users) {
    const match = userList.users.find(
      (u) => u.email?.toLowerCase() === ownerEmail.toLowerCase()
    );
    if (!match && userList.users.length < 1000) {
      return NextResponse.json(
        { error: "Unable to sign in. Check server authentication configuration." },
        { status: 500 }
      );
    }
  }

  // Mint a genuine one-time magiclink token for the configured owner account
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: ownerEmail,
  });

  const tokenHash = linkData?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    return NextResponse.json(
      { error: "Unable to establish login session. Check server configuration." },
      { status: 500 }
    );
  }

  // Attach Supabase SSR auth cookies directly onto the outgoing response with 7-day persistence
  const isHttps = isRequestHttps(request);
  const pendingCookies: Array<{
    name: string;
    value: string;
    options?: Parameters<typeof withPersistentSessionCookie>[1];
  }> = [];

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
    return NextResponse.json(
      { error: "Unable to verify login session. Please try again." },
      { status: 500 }
    );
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
  for (const c of pendingCookies) {
    response.cookies.set(
      c.name,
      c.value,
      withPersistentSessionCookie(c.value, c.options, isHttps)
    );
  }
  response.cookies.set(
    SESSION_START_COOKIE,
    String(Date.now()),
    getSessionStartCookieOptions(isHttps)
  );

  return response;
}
