import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getAuthenticatedUser } from "@/lib/supabase/server";
import type { JournalPhotoPin } from "@/types/domain";

export const maxDuration = 30;

const BUCKET_NAME = "activity-media";
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (fits safely inside Vercel serverless limit)
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CAS_RETRIES = 4;

function matchesImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/png") {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

async function ensureBucketExists(admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>) {
  const { data: buckets, error: listErr } = await admin.storage.listBuckets();
  if (listErr) {
    throw new Error(`Failed to verify storage bucket: ${listErr.message}`);
  }
  const exists = (buckets ?? []).some((b) => b.name === BUCKET_NAME);
  if (!exists) {
    const { error: createErr } = await admin.storage.createBucket(BUCKET_NAME, {
      // Kept public to preserve compatibility with already-saved public URLs
      // in ai_debrief.journalPhotos; uploads enforce strict auth + ownership + magic bytes.
      public: true,
      fileSizeLimit: MAX_UPLOAD_BYTES,
      allowedMimeTypes: Array.from(ALLOWED_MIME),
    });
    if (createErr && !createErr.message.toLowerCase().includes("already exists")) {
      throw new Error(`Failed to create storage bucket: ${createErr.message}`);
    }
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
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  const { data: activity, error: actErr } = await supabase
    .from("activities")
    .select("id, user_id, avg_pace_sec_per_km, weather_data")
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

  const buffer = Buffer.from(await file.arrayBuffer());
  if (!matchesImageMagicBytes(buffer, file.type)) {
    return NextResponse.json(
      { error: "File content does not match the declared image format." },
      { status: 400 }
    );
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

  try {
    await ensureBucketExists(admin);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Storage bucket error." },
      { status: 500 }
    );
  }

  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const photoId = crypto.randomUUID();
  const storagePath = `${user.id}/${id}/${photoId}.${ext}`;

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

  // Optimistic CAS retry loop on updated_at to prevent concurrent media/journal overwrites
  for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
    const { data: current, error: readErr } = await supabase
      .from("activities")
      .select("ai_debrief, updated_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (readErr || !current) {
      await admin.storage.from(BUCKET_NAME).remove([storagePath]).catch(() => {});
      return NextResponse.json(
        { error: readErr?.message || "Activity not found." },
        { status: readErr ? 500 : 404 }
      );
    }

    const existingDebrief = (current.ai_debrief as Record<string, unknown> | null) ?? {};
    const existingPhotos = Array.isArray(existingDebrief.journalPhotos)
      ? (existingDebrief.journalPhotos as JournalPhotoPin[])
      : [];
    const nextPhotos = [...existingPhotos, newPhoto];

    const { data: saved, error: saveErr } = await supabase
      .from("activities")
      .update({
        ai_debrief: {
          ...existingDebrief,
          journalPhotos: nextPhotos,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("updated_at", current.updated_at)
      .select("id")
      .maybeSingle();

    if (saveErr) {
      await admin.storage.from(BUCKET_NAME).remove([storagePath]).catch(() => {});
      return NextResponse.json({ error: saveErr.message }, { status: 500 });
    }
    if (saved) {
      return NextResponse.json({ ok: true, photo: newPhoto, photos: nextPhotos });
    }
  }

  await admin.storage.from(BUCKET_NAME).remove([storagePath]).catch(() => {});
  return NextResponse.json(
    { error: "Concurrent update conflict. Please retry uploading the photo." },
    { status: 409 }
  );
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
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  const photoId = searchParams.get("photoId");
  if (!photoId) {
    return NextResponse.json({ error: "photoId is required." }, { status: 400 });
  }

  for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
    const { data: activity, error: readErr } = await supabase
      .from("activities")
      .select("id, ai_debrief, updated_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (readErr) {
      return NextResponse.json({ error: readErr.message }, { status: 500 });
    }
    if (!activity) {
      return NextResponse.json({ error: "Activity not found." }, { status: 404 });
    }

    const existingDebrief = (activity.ai_debrief as Record<string, unknown> | null) ?? {};
    const existingPhotos = Array.isArray(existingDebrief.journalPhotos)
      ? (existingDebrief.journalPhotos as JournalPhotoPin[])
      : [];
    const target = existingPhotos.find((p) => p.id === photoId);
    if (!target) {
      return NextResponse.json({ error: "Photo not found." }, { status: 404 });
    }
    const nextPhotos = existingPhotos.filter((p) => p.id !== photoId);

    const { data: updated, error: updateErr } = await supabase
      .from("activities")
      .update({
        ai_debrief: {
          ...existingDebrief,
          journalPhotos: nextPhotos,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("updated_at", activity.updated_at)
      .select("id")
      .maybeSingle();

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }
    if (updated) {
      if (target.storagePath) {
        const admin = createSupabaseAdminClient();
        await admin?.storage.from(BUCKET_NAME).remove([target.storagePath]).catch(() => {});
      }
      return NextResponse.json({ ok: true, photos: nextPhotos });
    }
  }

  return NextResponse.json(
    { error: "Concurrent update conflict. Please retry deleting the photo." },
    { status: 409 }
  );
}
