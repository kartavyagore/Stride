import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { listUserActivities } from "@/services/activities";
import type { SportType } from "@/types/domain";

const VALID_SPORTS = new Set<SportType>(["running", "walking", "hiking", "cycling"]);

export async function GET(request: Request) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const sportParam = searchParams.get("sport") as SportType | null;
  const search = searchParams.get("q") || undefined;
  const fromIso = searchParams.get("from") || undefined;
  const toIso = searchParams.get("to") || undefined;
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 50)));
  const offset = Math.max(0, Number(searchParams.get("offset") || 0));

  const activities = await listUserActivities(user.id, {
    sportType: sportParam && VALID_SPORTS.has(sportParam) ? sportParam : undefined,
    search,
    fromIso,
    toIso,
    limit,
    offset,
  });

  return NextResponse.json({ activities });
}
