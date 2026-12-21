import { LiveTracker } from "@/components/tracking/live-tracker";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Live GPS Tracker",
};

export default async function TrackPage({
  searchParams,
}: {
  searchParams: Promise<{ routeId?: string; ghostActivityId?: string }>;
}) {
  const { routeId, ghostActivityId } = await searchParams;
  const configured = isSupabaseConfigured();
  let unit: "km" | "mi" = "km";
  let defaultVisibility: "public" | "followers" | "private" = "followers";
  let maxHeartRate = 190;

  if (configured) {
    const { user } = await getAuthenticatedUser();
    if (user) {
      const profile = await getUserProfile(user.id);
      if (profile) {
        unit = profile.preferredUnit;
        defaultVisibility = profile.privacyDefault;
        if (profile.maxHeartRate) maxHeartRate = profile.maxHeartRate;
      }
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-white">
          Live GPS Tracker
        </h1>
        <p className="text-sm text-muted-foreground">
          Native locked-screen GPS in the Android APK · Offline route guidance · BLE HR · Safety beacon.
        </p>
      </div>

      <LiveTracker
        unit={unit}
        defaultVisibility={defaultVisibility}
        canSyncCloud={configured}
        maxHeartRate={maxHeartRate}
        guideRouteId={routeId}
        ghostActivityId={ghostActivityId}
      />
    </div>
  );
}
