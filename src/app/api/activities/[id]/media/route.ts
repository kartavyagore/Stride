import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getAuthenticatedUser } from "@/lib/supabase/server";
import type { JournalPhotoPin } from "@/types/domain";

export const maxDuration = 30;

const BUCKET_NAME = "activity-media";
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (fits safely inside Vercel serverless limit)
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

async function ensureBucketExists(admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>) {
  const { data: buckets } = await admin.storage.listBuckets();
  const exists = (buckets ?? []).some((b) => b.name === BUCKET_NAME);
  if (!exists) {
    await admin.storage.createBucket(BUCKET_NAME, {
      public: true,
      fileSizeLimit: MAX_UPLOAD_BYTES,
      allowedMimeTypes: Array.from(ALLOWED_MIME),
    });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  const { data: activity, error: actErr } = await supabase
    .from("activities")
    .select("id, user_id, ai_debrief, avg_pace_sec_per_km, weather_data")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (actErr || !activity) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Supabase Storage admin client is not configured (missing SUPABASE_SECRET_KEY)." },
      { status: 503 }
    );
  }

  const formData = await request.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: "Invalid multipart form data." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Photo file is required." }, { status: 400 });
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json({ error: "Only JPEG, PNG, or WebP images are supported." }, { status: 400 });
  }
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "Photo must be under 4 MB." }, { status: 400 });
  }

  const captionRaw = String(formData.get("caption") ?? "").trim().slice(0, 200);
  const latRaw = formData.get("lat");
  const lngRaw = formData.get("lng");
  const elevRaw = formData.get("elevationM");
  const paceRaw = formData.get("paceSecPerKm");
  const takenAtRaw = String(formData.get("takenAt") ?? "").trim();

  const lat = latRaw !== null && latRaw !== "" && Number.isFinite(Number(latRaw)) ? Number(latRaw) : null;
  const lng = lngRaw !== null && lngRaw !== "" && Number.isFinite(Number(lngRaw)) ? Number(lngRaw) : null;
  const elevationM =
    elevRaw !== null && elevRaw !== "" && Number.isFinite(Number(elevRaw)) ? Number(elevRaw) : null;
  const paceSecPerKm =
    paceRaw !== null && paceRaw !== "" && Number.isFinite(Number(paceRaw))
      ? Number(paceRaw)
      : activity.avg_pace_sec_per_km
        ? Number(activity.avg_pace_sec_per_km)
        : null;

  const weatherObj = activity.weather_data as { temperatureC?: number | null; condition?: string } | null;
  const weatherLabel =
    weatherObj?.temperatureC !== null && weatherObj?.temperatureC !== undefined
      ? `${weatherObj.temperatureC}°C ${weatherObj.condition ?? ""}`.trim()
      : null;

  await ensureBucketExists(admin);

  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const photoId = crypto.randomUUID();
  const storagePath = `${user.id}/${id}/${photoId}.${ext}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  const { error: uploadErr } = await admin.storage
    .from(BUCKET_NAME)
    .upload(storagePath, buffer, {
      contentType: file.type,
      upsert: false,
      cacheControl: "31536000",
    });

  if (uploadErr) {
    return NextResponse.json({ error: `Upload failed: ${uploadErr.message}` }, { status: 500 });
  }

  const { data: pub } = admin.storage.from(BUCKET_NAME).getPublicUrl(storagePath);

  const newPhoto: JournalPhotoPin = {
    id: photoId,
    url: pub.publicUrl,
    storagePath,
    caption: captionRaw || null,
    lat,
    lng,
    takenAt: takenAtRaw || new Date().toISOString(),
    paceSecPerKm,
    elevationM,
    weatherLabel,
  };

  const existingDebrief = (activity.ai_debrief as Record<string, unknown> | null) ?? {};
  const existingPhotos = Array.isArray(existingDebrief.journalPhotos)
    ? (existingDebrief.journalPhotos as JournalPhotoPin[])
    : [];
  const nextPhotos = [...existingPhotos, newPhoto];

  const { error: saveErr } = await supabase
    .from("activities")
    .update({
      ai_debrief: {
        ...existingDebrief,
        journalPhotos: nextPhotos,
      },
    })
    .eq("id", id)
    .eq("user_id", user.id);

  if (saveErr) {
    await admin.storage.from(BUCKET_NAME).remove([storagePath]).catch(() => {});
    return NextResponse.json({ error: saveErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, photo: newPhoto, photos: nextPhotos });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  const { searchParams } = new URL(request.url);
  const photoId = searchParams.get("photoId");
  if (!photoId) {
    return NextResponse.json({ error: "photoId is required." }, { status: 400 });
  }

  const { data: activity } = await supabase
    .from("activities")
    .select("id, ai_debrief")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (!activity) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  const existingDebrief = (activity.ai_debrief as Record<string, unknown> | null) ?? {};
  const existingPhotos = Array.isArray(existingDebrief.journalPhotos)
    ? (existingDebrief.journalPhotos as JournalPhotoPin[])
    : [];
  const target = existingPhotos.find((p) => p.id === photoId);
  const nextPhotos = existingPhotos.filter((p) => p.id !== photoId);

  await supabase
    .from("activities")
    .update({
      ai_debrief: {
        ...existingDebrief,
        journalPhotos: nextPhotos,
      },
    })
    .eq("id", id)
    .eq("user_id", user.id);

  if (target?.storagePath) {
    const admin = createSupabaseAdminClient();
    await admin?.storage.from(BUCKET_NAME).remove([target.storagePath]).catch(() => {});
  }

  return NextResponse.json({ ok: true, photos: nextPhotos });
}
