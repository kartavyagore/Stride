import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/security/webauthn";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`passkey_del:${user.id}`, 15, 15 * 60);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many requests. Please wait." }, { status: 429 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid passkey ID." }, { status: 400 });
  }

  const { data, error } = await supabase
    .from("passkeys")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id)
    .select("id");

  if (error) {
    console.error("[DELETE /api/auth/passkey/[id]]", error.message);
    return NextResponse.json({ error: "Could not remove passkey." }, { status: 500 });
  }
  if (!data || data.length === 0) {
    return NextResponse.json({ error: "Passkey not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
