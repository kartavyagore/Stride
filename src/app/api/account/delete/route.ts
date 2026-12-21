import { NextResponse } from "next/server";
import { createSupabaseAdminClient, getAuthenticatedUser } from "@/lib/supabase/server";

export async function DELETE() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error:
          "Server secret key (SUPABASE_SECRET_KEY) is not configured for full auth deletion. Contact support or configure the environment variable.",
      },
      { status: 503 }
    );
  }

  // Cascade delete removes profile, activities, points, splits, PRs, social records, and AI chats
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }

  await supabase.auth.signOut();
  return NextResponse.json({ ok: true, deleted: true });
}
