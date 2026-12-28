import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/env";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  if (!isSupabaseConfigured()) {
    redirect("/dashboard");
  }

  const { user } = await getAuthenticatedUser();
  redirect(user ? "/dashboard" : "/login");
}
