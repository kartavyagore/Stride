import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export async function GET() {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("passkeys")
    .select("id, label, device_type, backed_up, created_at, last_used_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[GET /api/auth/passkey]", error.message);
    return NextResponse.json({ error: "Could not load passkeys." }, { status: 500 });
  }

  return NextResponse.json(
    {
      passkeys: (data ?? []).map((row) => ({
        id: String(row.id),
        label: String(row.label),
        deviceType: String(row.device_type),
        backedUp: Boolean(row.backed_up),
        createdAt: String(row.created_at),
        lastUsedAt: row.last_used_at ? String(row.last_used_at) : null,
      })),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
