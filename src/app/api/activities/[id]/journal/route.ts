import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { extractDiaryTags, inferDiaryMood } from "@/features/journal/patterns";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import type { VoiceDiaryNote } from "@/types/domain";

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
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  const json = await request.json().catch(() => null);
  const parsed = addNoteSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid voice note payload." }, { status: 400 });
  }

  const { data: activity, error: actErr } = await supabase
    .from("activities")
    .select("id, ai_debrief")
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (actErr || !activity) {
    return NextResponse.json({ error: "Activity not found." }, { status: 404 });
  }

  const note: VoiceDiaryNote = {
    id: crypto.randomUUID(),
    transcript: parsed.data.transcript,
    mood: parsed.data.mood ?? inferDiaryMood(parsed.data.transcript),
    tags: extractDiaryTags(parsed.data.transcript),
    durationSec: Math.round(parsed.data.durationSec),
    createdAt: new Date().toISOString(),
  };

  const existingDebrief = (activity.ai_debrief as Record<string, unknown> | null) ?? {};
  const existingNotes = Array.isArray(existingDebrief.voiceNotes)
    ? (existingDebrief.voiceNotes as VoiceDiaryNote[])
    : [];
  const nextNotes = [note, ...existingNotes];

  const { error: saveErr } = await supabase
    .from("activities")
    .update({
      ai_debrief: {
        ...existingDebrief,
        voiceNotes: nextNotes,
      },
    })
    .eq("id", id)
    .eq("user_id", user.id);

  if (saveErr) {
    return NextResponse.json({ error: saveErr.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, note, notes: nextNotes });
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
  const noteId = searchParams.get("noteId");
  if (!noteId) {
    return NextResponse.json({ error: "noteId is required." }, { status: 400 });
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
  const existingNotes = Array.isArray(existingDebrief.voiceNotes)
    ? (existingDebrief.voiceNotes as VoiceDiaryNote[])
    : [];
  const nextNotes = existingNotes.filter((n) => n.id !== noteId);

  await supabase
    .from("activities")
    .update({
      ai_debrief: {
        ...existingDebrief,
        voiceNotes: nextNotes,
      },
    })
    .eq("id", id)
    .eq("user_id", user.id);

  return NextResponse.json({ ok: true, notes: nextNotes });
}
