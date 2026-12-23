import { redirect } from "next/navigation";
import { AppShell } from "@/components/dashboard/app-shell";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { getUserProfile } from "@/services/profile";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isSupabaseConfigured()) {
    return (
      <AppShell displayName="Setup Mode" username="configure_env">
        {children}
      </AppShell>
    );
  }

  const { user } = await getAuthenticatedUser();
  if (!user) {
    redirect("/login");
  }

  const profile = await getUserProfile(user.id);

  return (
    <AppShell
      userId={user.id}
      displayName={profile?.displayName || user.email?.split("@")[0] || "Athlete"}
      username={profile?.username || "athlete"}
    >
      {children}
    </AppShell>
  );
}
