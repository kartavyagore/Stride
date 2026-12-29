import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { createChallengeSchema } from "@/lib/validation/schemas";
import { listChallengesForUser } from "@/services/social";

export async function GET() {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const challenges = await listChallengesForUser(user.id);
  return NextResponse.json({ challenges });
}

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`social_challenge:${user.id}`, 10, 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded." }, { status: 429 });
  }

  const json = await request.json().catch(() => null);
  const parsed = createChallengeSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid challenge details.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const startMs = Date.parse(parsed.data.startsAt);
  const endMs = Date.parse(parsed.data.endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return NextResponse.json(
      { error: "Invalid start or end date." },
      { status: 400 }
    );
  }
  if (endMs <= startMs) {
    return NextResponse.json(
      { error: "End date must be after start date." },
      { status: 400 }
    );
  }

  const { data, error } = await supabase
    .from("challenges")
    .insert({
      creator_id: user.id,
      title: parsed.data.title,
      description: parsed.data.description,
      sport_type: parsed.data.sportType ?? null,
      challenge_type: parsed.data.challengeType,
      target_value: parsed.data.targetValue,
      unit: parsed.data.unit,
      starts_at: parsed.data.startsAt,
      ends_at: parsed.data.endsAt,
      is_public: parsed.data.isPublic,
    })
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Could not create challenge." }, { status: 400 });
  }

  const { error: partErr } = await supabase.from("challenge_participants").insert({
    challenge_id: data.id,
    user_id: user.id,
    progress_value: 0,
  });
  if (partErr) {
    console.error("[POST /api/social/challenges] creator join failed:", partErr.message);
  }

  return NextResponse.json({ challenge: data }, { status: 201 });
}
