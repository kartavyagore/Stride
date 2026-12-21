import { SafetyHub, type EmergencyContactRow } from "@/components/safety/safety-hub";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export const metadata = {
  title: "Safety & SOS",
};

export default async function SafetyPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-4xl font-bold uppercase text-white">Safety Hub</h1>
        <p className="text-sm text-muted-foreground">
          Configure Supabase environment variables to store private emergency contacts.
        </p>
      </div>
    );
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) return null;

  const { data } = await supabase
    .from("emergency_contacts")
    .select("*")
    .eq("user_id", user.id)
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: false });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">
          Peace of Mind Outdoors
        </p>
        <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-white">
          Safety &amp; SOS Hub
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage trusted emergency contacts for 1-tap GPS SOS SMS/Call alerts, plus live
          Beacon sharing that automatically strips coordinates once your workout ends.
        </p>
      </div>
      <SafetyHub initialContacts={(data ?? []) as EmergencyContactRow[]} />
    </div>
  );
}
