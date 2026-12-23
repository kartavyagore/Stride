import { NextResponse } from "next/server";
import { parseFitBuffer } from "@/features/gps/fit-parser";
import { parseGpx, parseTcx } from "@/features/gps/parsers";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { saveImportedActivity } from "@/services/activities";
import type { VisibilityLevel } from "@/types/domain";

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB safe serverless limit

export const maxDuration = 30;

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`import:${user.id}`, 10, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Import rate limit reached. Try again in a minute." }, { status: 429 });
  }

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  const visibilityRaw = String(formData?.get("visibility") || "followers");
  const visibility: VisibilityLevel =
    visibilityRaw === "public" || visibilityRaw === "private" ? visibilityRaw : "followers";

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Please attach a .gpx, .tcx, or .fit file." }, { status: 400 });
  }

  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: "File must be non-empty and under 8 MB." },
      { status: 400 }
    );
  }

  const filename = file.name.toLowerCase();
  const sessionId = `import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let parsedRoute;
  let fitProvider: "gpx" | "tcx" | "fit" = "gpx";

  if (filename.endsWith(".fit")) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      parsedRoute = parseFitBuffer(bytes, sessionId);
      fitProvider = "fit";
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Failed to decode binary FIT file." },
        { status: 400 }
      );
    }
  } else {
    const xml = await file.text();
    try {
      if (filename.endsWith(".tcx") || xml.includes("TrainingCenterDatabase")) {
        parsedRoute = parseTcx(xml, sessionId);
        fitProvider = "tcx";
      } else if (filename.endsWith(".gpx") || xml.includes("<gpx")) {
        parsedRoute = parseGpx(xml, sessionId);
        fitProvider = "gpx";
      } else {
        return NextResponse.json(
          { error: "Unsupported file format. Upload a .gpx, .tcx, or .fit file." },
          { status: 400 }
        );
      }
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Failed to parse route file." },
        { status: 400 }
      );
    }
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("weight_kg, max_heart_rate, resting_heart_rate")
    .eq("id", user.id)
    .maybeSingle();

  try {
    const saved = await saveImportedActivity({
      userId: user.id,
      title: parsedRoute.title,
      sportType: parsedRoute.sportType,
      source: parsedRoute.source,
      visibility,
      startedAt: parsedRoute.startedAt,
      points: parsedRoute.points,
      sessionId,
      userWeightKg: profile?.weight_kg ? Number(profile.weight_kg) : null,
      maxHeartRate: profile?.max_heart_rate ? Number(profile.max_heart_rate) : null,
      restingHeartRate: profile?.resting_heart_rate ? Number(profile.resting_heart_rate) : null,
    });

    const { error: intErr } = await supabase.from("health_integrations").upsert(
      {
        user_id: user.id,
        provider: fitProvider,
        status: "manual_import",
        last_synced_at: new Date().toISOString(),
      },
      { onConflict: "user_id,provider" }
    );
    if (intErr) {
      console.error("[import] health_integrations upsert failed:", intErr.message);
    }

    return NextResponse.json({ ok: true, activity: saved }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save imported activity." },
      { status: 500 }
    );
  }
}
