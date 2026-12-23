import { createSupabaseAdminClient } from "@/lib/supabase/server";

if (typeof window !== "undefined") {
  throw new Error("src/lib/security/rate-limit.ts can only be imported on the server.");
}

/**
 * Serverless-safe rate limiter.
 * Uses atomic PostgreSQL RPC `check_and_increment_rate_limit` via Supabase secret key
 * (migration 0004). Fails closed on unexpected DB errors so brute-force attacks cannot
 * bypass limits during outages. Falls back to bounded in-memory buckets only when the
 * admin client is unconfigured or migration 0004's RPC has not been applied yet.
 */
const MAX_LOCAL_BUCKETS = 5_000;
const localBuckets = new Map<string, { count: number; resetAt: number }>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: string;
}

function pruneLocalBuckets(nowMs: number) {
  if (localBuckets.size < MAX_LOCAL_BUCKETS / 2) return;
  for (const [key, entry] of localBuckets) {
    if (entry.resetAt <= nowMs) {
      localBuckets.delete(key);
    }
  }
  // Hard cap to avoid unbounded memory growth under IP-spray attacks
  if (localBuckets.size >= MAX_LOCAL_BUCKETS) {
    const oldestKey = localBuckets.keys().next().value;
    if (oldestKey !== undefined) {
      localBuckets.delete(oldestKey);
    }
  }
}

function checkLocalRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowStartMs: number,
  windowMs: number,
  nowMs: number,
  resetAtIso: string
): RateLimitResult {
  pruneLocalBuckets(nowMs);
  const key = `${bucketKey}:${windowStartMs}`;
  const current = localBuckets.get(key);
  if (!current || current.resetAt <= nowMs) {
    localBuckets.set(key, { count: 1, resetAt: windowStartMs + windowMs });
    return {
      allowed: maxRequests >= 1,
      remaining: Math.max(0, maxRequests - 1),
      resetAt: resetAtIso,
    };
  }

  current.count += 1;
  return {
    allowed: current.count <= maxRequests,
    remaining: Math.max(0, maxRequests - current.count),
    resetAt: resetAtIso,
  };
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const message = error.message ?? "";
  return (
    code === "PGRST202" ||
    code === "42883" ||
    message.includes("check_and_increment_rate_limit")
  );
}

export async function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const nowMs = Date.now();
  const windowMs = Math.max(1, windowSeconds) * 1000;
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const windowStartIso = new Date(windowStartMs).toISOString();
  const resetAtIso = new Date(windowStartMs + windowMs).toISOString();

  const admin = createSupabaseAdminClient();
  if (admin) {
    try {
      const { data, error } = await admin.rpc("check_and_increment_rate_limit", {
        p_bucket_key: bucketKey,
        p_max_requests: maxRequests,
        p_window_start: windowStartIso,
      });

      if (error) {
        if (isMissingRpcError(error)) {
          // Graceful fallback only if migration 0004 hasn't been executed yet
          return checkLocalRateLimit(
            bucketKey,
            maxRequests,
            windowStartMs,
            windowMs,
            nowMs,
            resetAtIso
          );
        }
        // Fail closed on unexpected database errors — never return allowed: true
        return {
          allowed: false,
          remaining: 0,
          resetAt: resetAtIso,
        };
      }

      const count = typeof data === "number" ? data : Number(data);
      if (!Number.isFinite(count) || count < 1) {
        return {
          allowed: false,
          remaining: 0,
          resetAt: resetAtIso,
        };
      }

      return {
        allowed: count <= maxRequests,
        remaining: Math.max(0, maxRequests - count),
        resetAt: resetAtIso,
      };
    } catch {
      // Fail closed on unexpected network/runtime errors
      return {
        allowed: false,
        remaining: 0,
        resetAt: resetAtIso,
      };
    }
  }

  return checkLocalRateLimit(
    bucketKey,
    maxRequests,
    windowStartMs,
    windowMs,
    nowMs,
    resetAtIso
  );
}

/**
 * Clears a rate-limit bucket (e.g. after a successful passcode login) so prior typos
 * do not leave the owner close to lockout.
 */
export async function resetRateLimit(bucketKey: string): Promise<void> {
  const prefix = `${bucketKey}:`;
  for (const key of localBuckets.keys()) {
    if (key.startsWith(prefix)) {
      localBuckets.delete(key);
    }
  }

  const admin = createSupabaseAdminClient();
  if (!admin) return;

  try {
    await admin.rpc("reset_rate_limit_bucket", { p_bucket_key: bucketKey });
  } catch {
    // Non-fatal cleanup
  }
}
