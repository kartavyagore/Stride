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

  const limitRaw = searchParams.get("limit");
  const offsetRaw = searchParams.get("offset");
  const parsedLimit = limitRaw === null || limitRaw === "" ? 50 : Number(limitRaw);
  const parsedOffset = offsetRaw === null || offsetRaw === "" ? 0 : Number(offsetRaw);
  if (!Number.isFinite(parsedLimit) || !Number.isInteger(parsedLimit) || parsedLimit < 1) {
    return NextResponse.json({ error: "Invalid limit parameter." }, { status: 400 });
  }
  if (!Number.isFinite(parsedOffset) || !Number.isInteger(parsedOffset) || parsedOffset < 0) {
    return NextResponse.json({ error: "Invalid offset parameter." }, { status: 400 });
  }
  const limit = Math.min(100, parsedLimit);
  const offset = parsedOffset;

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
