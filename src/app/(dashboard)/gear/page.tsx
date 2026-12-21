import { GearManager, type GearItemRow } from "@/components/gear/gear-manager";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Gear Tracker",
};

export default async function GearPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Gear</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to track shoe and bike mileage.
        </p>
      </div>
    );
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) return null;

  const [profile, { data: gear }] = await Promise.all([
    getUserProfile(user.id),
    supabase
      .from("gear_items")
      .select("id, name, brand, category, total_distance_meters, max_distance_meters, is_default, is_retired")
      .eq("user_id", user.id)
      .order("is_retired", { ascending: true })
      .order("created_at", { ascending: false }),
  ]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Equipment Lifecycle
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Gear Mileage
        </h1>
        <p className="text-sm text-muted-foreground">
          Automatically accumulate mileage on your running shoes or bike after each workout.
        </p>
      </div>
      <GearManager
        initialGear={(gear ?? []) as GearItemRow[]}
        unit={profile?.preferredUnit ?? "km"}
      />
    </div>
  );
}
