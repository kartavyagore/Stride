import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const followBodySchema = z.object({
  targetUserId: z.string().uuid(),
});

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`social_follow:${user.id}`, 30, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });
  }

  const json = await request.json().catch(() => null);
  const parsed = followBodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid targetUserId required." }, { status: 400 });
  }

  const targetId = parsed.data.targetUserId;
  if (targetId === user.id) {
    return NextResponse.json({ error: "You cannot follow yourself." }, { status: 400 });
  }

  // Atomic delete-first toggle: if a row was deleted we unfollowed; otherwise insert
  const { data: deleted, error: delErr } = await supabase
    .from("follows")
    .delete()
    .eq("follower_id", user.id)
    .eq("following_id", targetId)
    .select("following_id")
    .maybeSingle();

  if (delErr) {
    return NextResponse.json({ error: delErr.message }, { status: 500 });
  }
  if (deleted) {
    return NextResponse.json({ following: false });
  }

  const { error: insErr } = await supabase.from("follows").insert({
    follower_id: user.id,
    following_id: targetId,
  });

  if (insErr) {
    if (insErr.code === "23505") {
      return NextResponse.json({ following: true });
    }
    return NextResponse.json({ error: insErr.message }, { status: 400 });
  }

  return NextResponse.json({ following: true });
}
