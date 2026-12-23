import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const PAGE_SIZE = 1000;
const MAX_ROWS_PER_TABLE = 100_000;

async function fetchAllRows(
  supabase: SupabaseClient,
  table: string,
  filter: { column: string; value: string } | { or: string },
  orderBy?: { column: string; ascending: boolean }
): Promise<{ data: Array<Record<string, unknown>>; error: string | null }> {
  const rows: Array<Record<string, unknown>> = [];

  for (let offset = 0; offset < MAX_ROWS_PER_TABLE; offset += PAGE_SIZE) {
    const end = Math.min(offset + PAGE_SIZE - 1, MAX_ROWS_PER_TABLE - 1);
    let query = supabase.from(table).select("*");

    if ("or" in filter) {
      query = query.or(filter.or);
    } else {
      query = query.eq(filter.column, filter.value);
    }

    if (orderBy) {
      query = query.order(orderBy.column, { ascending: orderBy.ascending });
    }

    const { data, error } = await query.range(offset, end);
    if (error) {
      return { data: [], error: `${table}: ${error.message}` };
    }
    if (!data || data.length === 0) {
      break;
    }

    rows.push(...(data as Array<Record<string, unknown>>));
    if (data.length < PAGE_SIZE) {
      break;
    }
  }

  return { data: rows, error: null };
}

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`account_export:${user.id}`, 5, 3600);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Export rate limit exceeded. Please wait before requesting another export." },
      { status: 429, headers: { "Retry-After": "3600" } }
    );
  }

  const [
    profileRes,
    activitiesRes,
    splitsRes,
    recordsRes,
    gearRes,
    readinessRes,
    healthMetricsRes,
    integrationsRes,
    conversationsRes,
    messagesRes,
    followsRes,
    likesRes,
    commentsRes,
    challengeParticipantsRes,
    beaconsRes,
    savedRoutesRes,
    userGoalsRes,
    emergencyContactsRes,
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    fetchAllRows(
      supabase,
      "activities",
      { column: "user_id", value: user.id },
      { column: "started_at", ascending: false }
    ),
    fetchAllRows(supabase, "activity_splits", { column: "user_id", value: user.id }),
    fetchAllRows(supabase, "personal_records", { column: "user_id", value: user.id }),
    fetchAllRows(supabase, "gear_items", { column: "user_id", value: user.id }),
    fetchAllRows(
      supabase,
      "readiness_checkins",
      { column: "user_id", value: user.id },
      { column: "checkin_date", ascending: false }
    ),
    fetchAllRows(
      supabase,
      "health_metrics_daily",
      { column: "user_id", value: user.id },
      { column: "metric_date", ascending: false }
    ),
    fetchAllRows(supabase, "health_integrations", { column: "user_id", value: user.id }),
    fetchAllRows(
      supabase,
      "ai_conversations",
      { column: "user_id", value: user.id },
      { column: "updated_at", ascending: false }
    ),
    fetchAllRows(
      supabase,
      "ai_messages",
      { column: "user_id", value: user.id },
      { column: "created_at", ascending: true }
    ),
    fetchAllRows(supabase, "follows", {
      or: `follower_id.eq.${user.id},following_id.eq.${user.id}`,
    }),
    fetchAllRows(supabase, "activity_likes", { column: "user_id", value: user.id }),
    fetchAllRows(supabase, "activity_comments", { column: "user_id", value: user.id }),
    fetchAllRows(supabase, "challenge_participants", { column: "user_id", value: user.id }),
    fetchAllRows(supabase, "live_beacons", { column: "user_id", value: user.id }),
    fetchAllRows(
      supabase,
      "saved_routes",
      { column: "user_id", value: user.id },
      { column: "created_at", ascending: false }
    ),
    fetchAllRows(supabase, "user_goals", { column: "user_id", value: user.id }),
    fetchAllRows(supabase, "emergency_contacts", { column: "user_id", value: user.id }),
  ]);

  const errors: string[] = [];
  if (profileRes.error) errors.push(`profiles: ${profileRes.error.message}`);
  for (const res of [
    activitiesRes,
    splitsRes,
    recordsRes,
    gearRes,
    readinessRes,
    healthMetricsRes,
    integrationsRes,
    conversationsRes,
    messagesRes,
    followsRes,
    likesRes,
    commentsRes,
    challengeParticipantsRes,
    beaconsRes,
    savedRoutesRes,
    userGoalsRes,
    emergencyContactsRes,
  ]) {
    if (res.error) errors.push(res.error);
  }

  if (errors.length > 0) {
    await supabase.from("data_exports").insert({
      user_id: user.id,
      status: "failed",
    });
    return NextResponse.json(
      { error: "Failed to generate complete account export.", details: errors },
      { status: 500, headers: { "Cache-Control": "no-store, private" } }
    );
  }

  await supabase.from("data_exports").insert({
    user_id: user.id,
    status: "completed",
  });

  const payload = {
    exportedAt: new Date().toISOString(),
    account: { id: user.id, email: user.email },
    profile: profileRes.data,
    activities: activitiesRes.data,
    splits: splitsRes.data,
    personalRecords: recordsRes.data,
    gearItems: gearRes.data,
    readinessCheckins: readinessRes.data,
    healthMetricsDaily: healthMetricsRes.data,
    healthIntegrations: integrationsRes.data,
    aiConversations: conversationsRes.data,
    aiMessages: messagesRes.data,
    follows: followsRes.data,
    activityLikes: likesRes.data,
    activityComments: commentsRes.data,
    challengeParticipants: challengeParticipantsRes.data,
    liveBeacons: beaconsRes.data,
    savedRoutes: savedRoutesRes.data,
    userGoals: userGoalsRes.data,
    emergencyContacts: emergencyContactsRes.data,
    note: "Raw GPS points can be exported individually as GPX 1.1 from each activity page.",
  };

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="stride-ai-export-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
