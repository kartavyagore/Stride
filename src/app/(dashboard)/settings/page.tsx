import { SettingsClient } from "@/components/dashboard/settings-client";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getUserProfile } from "@/services/profile";

export const metadata = {
  title: "Settings & Privacy",
};

export default async function SettingsPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to manage profile, privacy zones, data
          exports, and account deletion.
        </p>
      </div>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) return null;

  const profile = await getUserProfile(user.id);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Settings &amp; Privacy
        </h1>
        <p className="text-sm text-muted-foreground">
          Control your athlete profile, GPS privacy radius, data exports, and account lifecycle.
        </p>
      </div>
      <SettingsClient profile={profile} email={user.email || ""} userId={user.id} />
    </div>
  );
}
