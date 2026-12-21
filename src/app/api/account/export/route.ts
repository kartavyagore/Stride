import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const [profile, activities, splits, records, integrations, conversations] =
    await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      supabase.from("activities").select("*").eq("user_id", user.id).order("started_at", { ascending: false }),
      supabase.from("activity_splits").select("*").eq("user_id", user.id),
      supabase.from("personal_records").select("*").eq("user_id", user.id),
      supabase.from("health_integrations").select("*").eq("user_id", user.id),
      supabase.from("ai_conversations").select("*").eq("user_id", user.id),
    ]);

  await supabase.from("data_exports").insert({
    user_id: user.id,
    status: "completed",
  });

  const payload = {
    exportedAt: new Date().toISOString(),
    account: { id: user.id, email: user.email },
    profile: profile.data,
    activities: activities.data ?? [],
    splits: splits.data ?? [],
    personalRecords: records.data ?? [],
    healthIntegrations: integrations.data ?? [],
    aiConversations: conversations.data ?? [],
    note: "Raw GPS points can be exported individually as GPX 1.1 from each activity page.",
  };

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="stride-ai-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
}
