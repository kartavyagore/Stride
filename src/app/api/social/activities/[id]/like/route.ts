import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`social_like:${user.id}`, 60, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid activity ID." }, { status: 400 });
  }

  // Atomic delete-first toggle: if a row was deleted we unliked; otherwise insert
  const { data: deleted, error: delErr } = await supabase
    .from("activity_likes")
    .delete()
    .eq("activity_id", id)
    .eq("user_id", user.id)
    .select("activity_id")
    .maybeSingle();

  if (delErr) {
    return NextResponse.json({ error: delErr.message }, { status: 500 });
  }
  if (deleted) {
    return NextResponse.json({ liked: false });
  }

  const { error: insErr } = await supabase.from("activity_likes").insert({
    activity_id: id,
    user_id: user.id,
  });

  if (insErr) {
    // Concurrent double-click won the insert race — treat as liked
    if (insErr.code === "23505") {
      return NextResponse.json({ liked: true });
    }
    return NextResponse.json({ error: insErr.message }, { status: 400 });
  }

  return NextResponse.json({ liked: true });
}
