import { NextResponse, type NextRequest } from "next/server";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  getSessionStartDeleteCookieOptions,
  getTrustedDeviceDeleteCookieOptions,
  isRequestHttps,
  SESSION_START_COOKIE,
  TRUSTED_DEVICE_COOKIE,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";
import { createSupabaseAdminClient, getAuthenticatedUser } from "@/lib/supabase/server";

const MEDIA_BUCKET = "activity-media";

function isSameOriginRequest(request: NextRequest): boolean {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const requestOrigin = new URL(request.url).origin;
      if (origin !== requestOrigin) return false;
    } catch {
      return false;
    }
  }

  return true;
}

async function deleteUserStorageFolder(
  admin: NonNullable<ReturnType<typeof createSupabaseAdminClient>>,
  prefix: string
): Promise<string | null> {
  const pathsToDelete: string[] = [];
  const queue: string[] = [prefix];

  while (queue.length > 0) {
    const folder = queue.shift()!;
    let offset = 0;

    while (true) {
      const { data: items, error } = await admin.storage
        .from(MEDIA_BUCKET)
        .list(folder, { limit: 100, offset });

      if (error) {
        // Ignore missing bucket cleanly; report unexpected storage errors
        if (error.message?.toLowerCase().includes("not found")) {
          return null;
        }
        return error.message;
      }
      if (!items || items.length === 0) break;

      for (const item of items) {
        const fullPath = `${folder}/${item.name}`;
        // Supabase Storage folders have id === null
        if (item.id === null) {
          queue.push(fullPath);
        } else {
          pathsToDelete.push(fullPath);
        }
      }

      if (items.length < 100) break;
      offset += 100;
    }
  }

  for (let i = 0; i < pathsToDelete.length; i += 100) {
    const batch = pathsToDelete.slice(i, i + 100);
    const { error } = await admin.storage.from(MEDIA_BUCKET).remove(batch);
    if (error) {
      return error.message;
    }
  }

  return null;
}

export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin deletion request blocked." }, { status: 403 });
  }

  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`account_delete:${user.id}`, 3, 3600);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many account deletion attempts. Please wait before retrying." },
      { status: 429, headers: { "Retry-After": "3600" } }
    );
  }

  // If a JSON body is provided, enforce explicit confirm token
  const rawBody = await request.text().catch(() => "");
  if (rawBody.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawBody) as { confirm?: unknown };
      if (parsed?.confirm !== "DELETE") {
        return NextResponse.json(
          { error: 'Confirmation required: send { "confirm": "DELETE" }.' },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      {
        error:
          "Server secret key (SUPABASE_SECRET_KEY) is not configured for full auth deletion.",
      },
      { status: 503 }
    );
  }

  // Remove uploaded activity photos before deleting the auth user so no public orphans remain
  const storageErr = await deleteUserStorageFolder(admin, user.id);
  if (storageErr) {
    return NextResponse.json(
      { error: `Could not delete stored media files: ${storageErr}` },
      { status: 500 }
    );
  }

  // Cascade delete removes profile, activities, points, splits, PRs, social records, and AI chats
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
  if (deleteError) {
    return NextResponse.json(
      { error: "Could not delete account. Please try again." },
      { status: 500 }
    );
  }

  await supabase.auth.signOut().catch(() => {});

  const isHttps = isRequestHttps(request);
  const response = NextResponse.json(
    { ok: true, deleted: true },
    { headers: { "Cache-Control": "no-store, private" } }
  );

  // Force-clear Supabase auth cookies and session clock on the response
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith("sb-") || cookie.name.includes("auth-token")) {
      response.cookies.set(
        cookie.name,
        "",
        withPersistentSessionCookie("", { path: "/" }, isHttps)
      );
    }
  }
  response.cookies.set(
    SESSION_START_COOKIE,
    "",
    getSessionStartDeleteCookieOptions(isHttps)
  );
  response.cookies.set(
    TRUSTED_DEVICE_COOKIE,
    "",
    getTrustedDeviceDeleteCookieOptions(isHttps)
  );

  return response;
}
