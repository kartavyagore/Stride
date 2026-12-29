import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { sendWeeklySummaryEmail } from "@/lib/email/resend";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { formatDuration } from "@/utils/format";

export const maxDuration = 60;

function timingSafeBearerEqual(authHeader: string | null, secret: string): boolean {
  if (!authHeader) return false;
  const expectedHash = crypto
    .createHash("sha256")
    .update(`Bearer ${secret}`, "utf8")
    .digest();
  const actualHash = crypto
    .createHash("sha256")
    .update(authHeader, "utf8")
    .digest();
  return crypto.timingSafeEqual(expectedHash, actualHash);
}

/**
 * Vercel Cron endpoint — runs weekly (Mondays 08:00 UTC) configured in vercel.json.
 * Sends real summarized activity reports via Resend to users who logged activities.
 */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET?.trim();

  // Fail-closed + timing-safe compare
  if (!secret || !timingSafeBearerEqual(authHeader, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, skipped: "Supabase secret key not configured" });
  }

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const weekLabel = `${weekAgo.toISOString().slice(0, 10)} – ${now.toISOString().slice(0, 10)}`;

  // Paginate across ALL completed activities in the last 7 days (avoid 1,000-row PostgREST cap)
  const PAGE_SIZE = 1000;
  const byUser = new Map<string, { count: number; distance: number; moving: number }>();

  for (let offset = 0; offset < 100_000; offset += PAGE_SIZE) {
    const { data: activities, error } = await admin
      .from("activities")
      .select("user_id, distance_meters, moving_time_sec")
      .eq("status", "completed")
      .gte("started_at", weekAgo.toISOString())
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
    if (!activities || activities.length === 0) break;

    for (const a of activities) {
      const uid = String(a.user_id);
      const cur = byUser.get(uid) ?? { count: 0, distance: 0, moving: 0 };
      cur.count += 1;
      cur.distance += Number(a.distance_meters ?? 0);
      cur.moving += Number(a.moving_time_sec ?? 0);
      byUser.set(uid, cur);
    }

    if (activities.length < PAGE_SIZE) break;
  }

  let sentCount = 0;
  let failedCount = 0;
  for (const [uid, stats] of byUser.entries()) {
    try {
      const { data: authUser, error: authErr } = await admin.auth.admin.getUserById(uid);
      if (authErr) {
        console.error("[cron/weekly-summary] getUserById failed:", uid, authErr.message);
        failedCount += 1;
        continue;
      }
      const email = authUser?.user?.email;
      if (!email) continue;

      const { data: profile, error: profErr } = await admin
        .from("profiles")
        .select("display_name")
        .eq("id", uid)
        .maybeSingle();
      if (profErr) {
        console.error("[cron/weekly-summary] profile lookup failed:", uid, profErr.message);
      }

      const result = await sendWeeklySummaryEmail({
        to: email,
        displayName: String(profile?.display_name ?? "Athlete"),
        weekLabel,
        activityCount: stats.count,
        distanceKm: stats.distance / 1000,
        durationFormatted: formatDuration(stats.moving),
      });
      if (result.sent) sentCount += 1;
      else failedCount += 1;
    } catch (err) {
      console.error("[cron/weekly-summary] send error for user:", uid, err);
      failedCount += 1;
    }
  }

  return NextResponse.json({
    ok: true,
    activeAthletes: byUser.size,
    emailsSent: sentCount,
    emailsFailed: failedCount,
    weekLabel,
  });
}
