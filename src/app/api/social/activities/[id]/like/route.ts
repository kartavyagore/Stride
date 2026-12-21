import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { id } = await context.params;
  const { data: existing } = await supabase
    .from("activity_likes")
    .select("activity_id")
    .eq("activity_id", id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (existing) {
    await supabase
      .from("activity_likes")
      .delete()
      .eq("activity_id", id)
      .eq("user_id", user.id);
    return NextResponse.json({ liked: false });
  }

  const { error } = await supabase.from("activity_likes").insert({
    activity_id: id,
    user_id: user.id,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ liked: true });
}
