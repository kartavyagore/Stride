import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Profile, UnitSystem, VisibilityLevel } from "@/types/domain";

function mapProfile(row: Record<string, unknown>): Profile {
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    bio: row.bio ? String(row.bio) : null,
    city: row.city ? String(row.city) : null,
    country: row.country ? String(row.country) : null,
    preferredUnit: (row.preferred_unit as UnitSystem) || "km",
    maxHeartRate: row.max_heart_rate !== null && row.max_heart_rate !== undefined ? Number(row.max_heart_rate) : null,
    restingHeartRate: row.resting_heart_rate !== null && row.resting_heart_rate !== undefined ? Number(row.resting_heart_rate) : null,
    weightKg: row.weight_kg !== null && row.weight_kg !== undefined ? Number(row.weight_kg) : null,
    privacyDefault: (row.privacy_default as VisibilityLevel) || "followers",
    privacyZoneMeters: Number(row.privacy_zone_meters ?? 200),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function getUserProfile(userId: string): Promise<Profile | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (error || !data) return null;
  return mapProfile(data as Record<string, unknown>);
}
