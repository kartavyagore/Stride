import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { extractDiaryTags, inferDiaryMood } from "@/features/journal/patterns";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import type { VoiceDiaryNote } from "@/types/domain";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CAS_RETRIES = 4;

const addNoteSchema = z.object({
  transcript: z.string().trim().min(1, "Say or type a short note.").max(1000),
  mood: z.enum(["great", "good", "okay", "tired", "sore"]).nullable().optional(),
  durationSec: z.number().finite().min(0).max(300).default(0),
});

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

  const json = await request.json().catch(() => null);
  const parsed = addNoteSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid voice note payload." }, { status: 400 });
  }

  const note: VoiceDiaryNote = {
    id: crypto.randomUUID(),
    transcript: parsed.data.transcript,
    mood: parsed.data.mood ?? inferDiaryMood(parsed.data.transcript),
    tags: extractDiaryTags(parsed.data.transcript),
    durationSec: Math.round(parsed.data.durationSec),
    createdAt: new Date().toISOString(),
  };

  // Optimistic CAS retry loop on updated_at to prevent concurrent media/journal overwrites
  for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt++) {
    const { data: activity, error: actErr } = await supabase
      .from("activities")
      .select("id, ai_debrief, updated_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();

    if (actErr) {
      return NextResponse.json({ error: actErr.message }, { status: 500 });
    }
    if (!activity) {
      return NextResponse.json({ error: "Activity not found." }, { status: 404 });
    }

    const existingDebrief = (activity.ai_debrief as Record<string, unknown> | null) ?? {};
    const existingNotes = Array.isArray(existingDebrief.voiceNotes)
      ? (existingDebrief.voiceNotes as VoiceDiaryNote[])
      : [];
    const nextNotes = [note, ...existingNotes];

    const { data: saved, error: saveErr } = await supabase
      .from("activities")
      .update({
        ai_debrief: {
          ...existingDebrief,
          voiceNotes: nextNotes,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("updated_at", activity.updated_at)
      .select("id")
      .maybeSingle();

    if (saveErr) {
      return NextResponse.json({ error: saveErr.message }, { status: 500 });
    }
    if (saved) {
      return NextResponse.json({ ok: true, note, notes: nextNotes });
    }
  }

  return NextResponse.json(
    { error: "Concurrent update conflict. Please retry saving the voice note." },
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
  const noteId = searchParams.get("noteId");
  if (!noteId) {
    return NextResponse.json({ error: "noteId is required." }, { status: 400 });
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
    const existingNotes = Array.isArray(existingDebrief.voiceNotes)
      ? (existingDebrief.voiceNotes as VoiceDiaryNote[])
      : [];
    const exists = existingNotes.some((n) => n.id === noteId);
    if (!exists) {
      return NextResponse.json({ error: "Voice note not found." }, { status: 404 });
    }
    const nextNotes = existingNotes.filter((n) => n.id !== noteId);

    const { data: saved, error: saveErr } = await supabase
      .from("activities")
      .update({
        ai_debrief: {
          ...existingDebrief,
          voiceNotes: nextNotes,
        },
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("updated_at", activity.updated_at)
      .select("id")
      .maybeSingle();

    if (saveErr) {
      return NextResponse.json({ error: saveErr.message }, { status: 500 });
    }
    if (saved) {
      return NextResponse.json({ ok: true, notes: nextNotes });
    }
  }

  return NextResponse.json(
    { error: "Concurrent update conflict. Please retry deleting the voice note." },
    { status: 409 }
  );
}
