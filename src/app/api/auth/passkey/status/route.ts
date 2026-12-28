import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { getTrustedDeviceDays } from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

/**
 * Returns non-secret passkey & trusted-device metadata for /login.
 * Never exposes emails, user IDs, or credential IDs.
 */
export async function GET() {
  const days = getTrustedDeviceDays();
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { available: false, count: 0, trustedDeviceDays: days },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { available: false, count: 0, trustedDeviceDays: days },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const { count, error } = await admin
    .from("passkeys")
    .select("id", { count: "exact", head: true });

  if (error) {
    return NextResponse.json(
      { available: false, count: 0, trustedDeviceDays: days },
      { headers: { "Cache-Control": "no-store" } }
    );
  }

  const total = count ?? 0;
  return NextResponse.json(
    { available: total > 0, count: total, trustedDeviceDays: days },
    { headers: { "Cache-Control": "no-store" } }
  );
}
