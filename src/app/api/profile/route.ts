import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { updateProfileSchema } from "@/lib/validation/schemas";
import { getUserProfile } from "@/services/profile";

export async function GET() {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const profile = await getUserProfile(user.id);
  return NextResponse.json({ profile, email: user.email });
}

export async function PATCH(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const json = await request.json().catch(() => null);
  const parsed = updateProfileSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid profile fields.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = {};
  const d = parsed.data;
  if (d.username !== undefined) updates.username = d.username;
  if (d.displayName !== undefined) updates.display_name = d.displayName;
  if (d.bio !== undefined) updates.bio = d.bio;
  if (d.city !== undefined) updates.city = d.city;
  if (d.country !== undefined) updates.country = d.country;
  if (d.preferredUnit !== undefined) updates.preferred_unit = d.preferredUnit;
  if (d.maxHeartRate !== undefined) updates.max_heart_rate = d.maxHeartRate;
  if (d.restingHeartRate !== undefined) updates.resting_heart_rate = d.restingHeartRate;
  if (d.weightKg !== undefined) updates.weight_kg = d.weightKg;
  if (d.privacyDefault !== undefined) updates.privacy_default = d.privacyDefault;
  if (d.privacyZoneMeters !== undefined) updates.privacy_zone_meters = d.privacyZoneMeters;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No fields provided to update." }, { status: 400 });
  }

  // Validate restingHeartRate < maxHeartRate against both payload and stored profile
  if (d.maxHeartRate !== undefined || d.restingHeartRate !== undefined) {
    const { data: current, error: curErr } = await supabase
      .from("profiles")
      .select("max_heart_rate, resting_heart_rate")
      .eq("id", user.id)
      .maybeSingle();
    if (curErr) {
      return NextResponse.json({ error: "Could not verify heart rate settings." }, { status: 500 });
    }
    const effectiveMax =
      d.maxHeartRate !== undefined
        ? d.maxHeartRate
        : current?.max_heart_rate !== null && current?.max_heart_rate !== undefined
          ? Number(current.max_heart_rate)
          : null;
    const effectiveRest =
      d.restingHeartRate !== undefined
        ? d.restingHeartRate
        : current?.resting_heart_rate !== null && current?.resting_heart_rate !== undefined
          ? Number(current.resting_heart_rate)
          : null;
    if (effectiveMax !== null && effectiveRest !== null && effectiveRest >= effectiveMax) {
      return NextResponse.json(
        { error: "Resting heart rate must be lower than max heart rate." },
        { status: 400 }
      );
    }
  }

  const { data, error } = await supabase
    .from("profiles")
    .update(updates)
    .eq("id", user.id)
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      return NextResponse.json({ error: "That username is already taken." }, { status: 409 });
    }
    return NextResponse.json({ error: "Could not update profile." }, { status: 400 });
  }

  return NextResponse.json({ profile: data });
}
