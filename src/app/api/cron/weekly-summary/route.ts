import { NextResponse } from "next/server";
import { sendWeeklySummaryEmail } from "@/lib/email/resend";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { formatDuration } from "@/utils/format";

export const maxDuration = 60;

/**
 * Vercel Cron endpoint — runs weekly (Mondays 08:00 UTC) configured in vercel.json.
 * Sends real summarized activity reports via Resend to users who logged activities.
 */
export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  const secret = process.env.CRON_SECRET;

  if (secret && authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ ok: false, skipped: "Supabase secret key not configured" });
  }

  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const weekLabel = `${weekAgo.toISOString().slice(0, 10)} – ${now.toISOString().slice(0, 10)}`;

  const { data: activities, error } = await admin
    .from("activities")
    .select("user_id, distance_meters, moving_time_sec")
    .eq("status", "completed")
    .gte("started_at", weekAgo.toISOString());

  if (error || !activities) {
    return NextResponse.json({ ok: false, error: error?.message }, { status: 500 });
  }

  const byUser = new Map<string, { count: number; distance: number; moving: number }>();
  for (const a of activities) {
    const uid = String(a.user_id);
    const cur = byUser.get(uid) ?? { count: 0, distance: 0, moving: 0 };
    cur.count += 1;
    cur.distance += Number(a.distance_meters ?? 0);
    cur.moving += Number(a.moving_time_sec ?? 0);
    byUser.set(uid, cur);
  }

  let sentCount = 0;
  for (const [uid, stats] of byUser.entries()) {
    const { data: authUser } = await admin.auth.admin.getUserById(uid);
    const email = authUser?.user?.email;
    if (!email) continue;

    const { data: profile } = await admin
      .from("profiles")
      .select("display_name")
      .eq("id", uid)
      .maybeSingle();

    const result = await sendWeeklySummaryEmail({
      to: email,
      displayName: String(profile?.display_name ?? "Athlete"),
      weekLabel,
      activityCount: stats.count,
      distanceKm: stats.distance / 1000,
      durationFormatted: formatDuration(stats.moving),
    });
    if (result.sent) sentCount += 1;
  }

  return NextResponse.json({
    ok: true,
    activeAthletes: byUser.size,
    emailsSent: sentCount,
    weekLabel,
  });
}
