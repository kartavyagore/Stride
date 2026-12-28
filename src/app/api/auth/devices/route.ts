import { NextResponse, type NextRequest } from "next/server";
import { listTrustedDevices } from "@/lib/security/trusted-device";
import { TRUSTED_DEVICE_COOKIE } from "@/lib/supabase/cookie-options";
import {
  createSupabaseAdminClient,
  getAuthenticatedUser,
} from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const { user } = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Server auth client is not configured." },
      { status: 503 }
    );
  }

  const currentToken = request.cookies.get(TRUSTED_DEVICE_COOKIE)?.value ?? null;
  const devices = await listTrustedDevices(admin, user.id, currentToken);

  return NextResponse.json(
    { devices },
    { headers: { "Cache-Control": "no-store" } }
  );
}
