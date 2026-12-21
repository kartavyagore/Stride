import { NextResponse } from "next/server";
import { parseZeppLifeCsv } from "@/features/integrations/zepp-life";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const MAX_CSV_BYTES = 10 * 1024 * 1024;

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`zepp_import:${user.id}`, 10, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Import rate limit reached." }, { status: 429 });
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Please upload a Zepp Life CSV export file (ACTIVITY, SLEEP, or HEARTRATE_AUTO)." },
      { status: 400 }
    );
  }

  if (file.size === 0 || file.size > MAX_CSV_BYTES) {
    return NextResponse.json({ error: "File must be non-empty and under 10 MB." }, { status: 400 });
  }

  const csvText = await file.text();
  let parsed;
  try {
    parsed = parseZeppLifeCsv(csvText);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not parse Zepp Life CSV." },
      { status: 400 }
    );
  }

  if (parsed.records.length === 0) {
    return NextResponse.json(
      { error: "No valid dated rows found in the uploaded CSV." },
      { status: 400 }
    );
  }

  // Merge non-null fields cleanly into health_metrics_daily (limit latest 365 days per import)
  const slice = parsed.records.slice(0, 365);
  let importedCount = 0;

  for (const r of slice) {
    const patch: Record<string, unknown> = {
      user_id: user.id,
      metric_date: r.metricDate,
      source: "zepp_life",
      updated_at: new Date().toISOString(),
    };
    if (r.steps !== undefined) patch.steps = r.steps;
    if (r.distanceMeters !== undefined) patch.distance_meters = r.distanceMeters;
    if (r.activeCalories !== undefined) patch.active_calories = r.activeCalories;
    if (r.avgHeartRate !== undefined) patch.avg_heart_rate = r.avgHeartRate;
    if (r.minHeartRate !== undefined) patch.min_heart_rate = r.minHeartRate;
    if (r.maxHeartRate !== undefined) patch.max_heart_rate = r.maxHeartRate;
    if (r.deepSleepMin !== undefined) patch.deep_sleep_min = r.deepSleepMin;
    if (r.lightSleepMin !== undefined) patch.light_sleep_min = r.lightSleepMin;
    if (r.awakeMin !== undefined) patch.awake_min = r.awakeMin;

    const { error } = await supabase
      .from("health_metrics_daily")
      .upsert(patch, { onConflict: "user_id,metric_date" });

    if (!error) importedCount += 1;
  }

  await supabase.from("health_integrations").upsert(
    {
      user_id: user.id,
      provider: "zepp_life",
      status: "manual_import",
      last_synced_at: new Date().toISOString(),
      metadata: { lastType: parsed.type, lastRows: importedCount },
    },
    { onConflict: "user_id,provider" }
  );

  return NextResponse.json({
    ok: true,
    type: parsed.type,
    importedDays: importedCount,
    latestDate: slice[0].metricDate,
  });
}
