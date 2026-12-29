import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { createCommentSchema } from "@/lib/validation/schemas";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`social_comment:${user.id}`, 20, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Comment rate limit exceeded." }, { status: 429 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }
  const json = await request.json().catch(() => null);
  const parsed = createCommentSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Comment cannot be empty (max 1000 chars)." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("activity_comments")
    .insert({
      activity_id: id,
      user_id: user.id,
      content: parsed.data.content,
    })
    .select("id, activity_id, user_id, content, created_at, profiles(id, username, display_name, avatar_url)")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Could not post comment." }, { status: 400 });
  }

  const p = data.profiles as unknown as Record<string, unknown> | null;
  return NextResponse.json(
    {
      comment: {
        id: String(data.id),
        activityId: String(data.activity_id),
        userId: String(data.user_id),
        content: String(data.content),
        createdAt: String(data.created_at),
        author: {
          id: String(p?.id ?? user.id),
          username: String(p?.username ?? "athlete"),
          displayName: String(p?.display_name ?? "Athlete"),
          avatarUrl: p?.avatar_url ? String(p.avatar_url) : null,
        },
      },
    },
    { status: 201 }
  );
}
