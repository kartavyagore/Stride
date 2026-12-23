import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from "@/lib/env";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  getServerPasscodeConfig,
  verifyServerPasscode,
} from "@/lib/security/server-passcode";
import {
  getSessionStartCookieOptions,
  SESSION_START_COOKIE,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { passcodeLoginSchema } from "@/lib/validation/schemas";

const MAX_ATTEMPTS_PER_WINDOW = 5;
const WINDOW_SECONDS = 15 * 60; // 15 minutes

function getClientIp(request: NextRequest): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0].trim() || "unknown";
  }
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}

/**
 * Returns non-secret passcode configuration metadata so the login keypad
 * renders the exact number of dots (4–8). Never exposes the passcode or email.
 */
export async function GET() {
  const status = getServerPasscodeConfig();
  return NextResponse.json({
    configured: status.configured && isSupabaseConfigured(),
    length: status.length,
    missing: status.missing,
  });
}

/**
 * Server-verified passcode-only login for personal single-user access.
 *
 * Security model:
 * - Verifies passcode server-side using SHA-256 + timingSafeEqual (never in client JS).
 * - Enforces global + per-IP rate limiting (5 attempts / 15 min) backed by Postgres.
 * - Mints a genuine Supabase Auth JWT session via Admin generateLink + verifyOtp so
 *   all Row Level Security (RLS) policies remain 100% enforced.
 */
export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase environment variables are not configured." },
      { status: 503 }
    );
  }

  const config = getServerPasscodeConfig();
  if (!config.configured) {
    return NextResponse.json(
      {
        error: `Passcode login is not configured yet. Add ${config.missing.join(", ")} to your environment variables.`,
      },
      { status: 503 }
    );
  }

  // Enforce strict brute-force lockout globally AND per IP
  const ip = getClientIp(request);
  const [globalLimit, ipLimit] = await Promise.all([
    checkRateLimit("passcode_login:global", MAX_ATTEMPTS_PER_WINDOW, WINDOW_SECONDS),
    checkRateLimit(`passcode_login:ip:${ip}`, MAX_ATTEMPTS_PER_WINDOW, WINDOW_SECONDS),
  ]);

  if (!globalLimit.allowed || !ipLimit.allowed) {
    return NextResponse.json(
      {
        error: "Too many passcode attempts. Please wait 15 minutes before trying again.",
        lockedOut: true,
        remaining: 0,
      },
      { status: 429, headers: { "Retry-After": "900" } }
    );
  }

  const json = await request.json().catch(() => null);
  const parsed = passcodeLoginSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid numeric passcode (4–8 digits)." },
      { status: 400 }
    );
  }

  const valid = verifyServerPasscode(parsed.data.passcode);
  if (!valid) {
    const remaining = Math.min(globalLimit.remaining, ipLimit.remaining);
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

  // Mint a genuine one-time magiclink token for the configured owner account (no password needed)
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: ownerEmail,
  });

  const tokenHash = linkData?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    return NextResponse.json(
      {
        error:
          linkError?.message ||
          "Could not create login session for STRIDE_OWNER_EMAIL. Verify the email matches your Supabase Auth user.",
      },
      { status: 500 }
    );
  }

  // Attach Supabase SSR auth cookies directly onto the outgoing response with 7-day persistence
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
      { error: `Failed to verify session token: ${otpError.message}` },
      { status: 500 }
    );
  }

  const response = NextResponse.json({ ok: true });
  for (const c of pendingCookies) {
    response.cookies.set(
      c.name,
      c.value,
      withPersistentSessionCookie(c.value, c.options)
    );
  }
  response.cookies.set(
    SESSION_START_COOKIE,
    String(Date.now()),
    getSessionStartCookieOptions()
  );

  return response;
}
