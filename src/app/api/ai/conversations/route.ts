import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const createConvSchema = z.object({
  title: z.string().trim().min(1).max(120).default("Coaching Session"),
  activityId: z.string().uuid().nullable().optional(),
});

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("ai_conversations")
    .select("id, title, activity_id, created_at, updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(30);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ conversations: data ?? [] });
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const json = await request.json().catch(() => ({}));
  const parsed = createConvSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid conversation payload." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("ai_conversations")
    .insert({
      user_id: user.id,
      title: parsed.data.title,
      activity_id: parsed.data.activityId ?? null,
    })
    .select("id, title, activity_id, created_at, updated_at")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ conversation: data }, { status: 201 });
}
