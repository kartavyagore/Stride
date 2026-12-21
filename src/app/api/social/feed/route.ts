import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getSocialFeed } from "@/services/social";

export async function GET() {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const feed = await getSocialFeed(user.id, 30);
  return NextResponse.json({ activities: feed });
}
