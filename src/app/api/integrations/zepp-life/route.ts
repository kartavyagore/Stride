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

  // Batch upsert ALL parsed rows in chunks (no silent 365-day drop, no swallowed errors)
  const CHUNK_SIZE = 100;
  let importedCount = 0;
  const failedChunks: string[] = [];
  const nowIso = new Date().toISOString();

  // Group records by exact column signature so batch upsert never overwrites omitted columns with NULL
  const groups = new Map<string, Array<Record<string, unknown>>>();
  for (const r of parsed.records) {
    const patch: Record<string, unknown> = {
      user_id: user.id,
      metric_date: r.metricDate,
      source: "zepp_life",
      updated_at: nowIso,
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

    const sig = Object.keys(patch).sort().join("|");
    const list = groups.get(sig) ?? [];
    list.push(patch);
    groups.set(sig, list);
  }

  for (const rows of groups.values()) {
    for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
      const chunk = rows.slice(i, i + CHUNK_SIZE);
      const { error } = await supabase
        .from("health_metrics_daily")
        .upsert(chunk, { onConflict: "user_id,metric_date" });
      if (error) {
        failedChunks.push(error.message);
      } else {
        importedCount += chunk.length;
      }
    }
  }

  if (importedCount === 0 && failedChunks.length > 0) {
    return NextResponse.json(
      { error: `Failed to import Zepp Life records: ${failedChunks[0]}` },
      { status: 500 }
    );
  }

  const { error: intErr } = await supabase.from("health_integrations").upsert(
    {
      user_id: user.id,
      provider: "zepp_life",
      status: "manual_import",
      last_synced_at: nowIso,
      metadata: {
        lastType: parsed.type,
        lastRows: importedCount,
        totalParsedRows: parsed.records.length,
        failedChunks: failedChunks.length,
      },
    },
    { onConflict: "user_id,provider" }
  );
  if (intErr) {
    console.error("[zepp-life] health_integrations upsert failed:", intErr.message);
  }

  return NextResponse.json({
    ok: true,
    type: parsed.type,
    importedDays: importedCount,
    totalParsedDays: parsed.records.length,
    failedCount: parsed.records.length - importedCount,
    latestDate: parsed.records[0].metricDate,
  });
}
