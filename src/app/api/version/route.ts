import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      version:
        process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) ||
        process.env.NEXT_PUBLIC_APP_VERSION ||
        "local",
      timestamp: new Date().toISOString(),
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
