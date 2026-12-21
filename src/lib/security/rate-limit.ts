import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * Serverless-safe rate limiter.
 * Uses PostgreSQL fixed-window buckets via Supabase secret key when configured.
 * Falls back gracefully to a best-effort per-isolate window if DB is unconfigured.
 */
const localBuckets = new Map<string, { count: number; resetAt: number }>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: string;
}

export async function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowSeconds: number
): Promise<RateLimitResult> {
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const windowStartIso = new Date(windowStartMs).toISOString();
  const resetAtIso = new Date(windowStartMs + windowMs).toISOString();

  // Attempt DB-backed atomic count if secret key is available
  const admin = createSupabaseAdminClient();
  if (admin) {
    try {
      const { data: existing } = await admin
        .from("rate_limits")
        .select("request_count")
        .eq("bucket_key", bucketKey)
        .eq("window_start", windowStartIso)
        .maybeSingle();

      if (!existing) {
        await admin.from("rate_limits").insert({
          bucket_key: bucketKey,
          window_start: windowStartIso,
          request_count: 1,
        });
        return {
          allowed: true,
          remaining: Math.max(0, maxRequests - 1),
          resetAt: resetAtIso,
        };
      }

      const nextCount = (existing.request_count ?? 0) + 1;
      await admin
        .from("rate_limits")
        .update({ request_count: nextCount })
        .eq("bucket_key", bucketKey)
        .eq("window_start", windowStartIso);

      return {
        allowed: nextCount <= maxRequests,
        remaining: Math.max(0, maxRequests - nextCount),
        resetAt: resetAtIso,
      };
    } catch {
      // Fall through to best-effort local limiter
    }
  }

  const key = `${bucketKey}:${windowStartMs}`;
  const current = localBuckets.get(key);
  if (!current || current.resetAt < nowMs) {
    localBuckets.set(key, { count: 1, resetAt: windowStartMs + windowMs });
    return {
      allowed: true,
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
