import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Exclude /api/ so API handlers return proper JSON 401/errors instead of 307 HTML redirects
  // and avoid a duplicate remote supabase.auth.getUser() call on every API request.
  matcher: [
    "/((?!api/|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|images/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
