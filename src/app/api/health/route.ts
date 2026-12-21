import { NextResponse } from "next/server";
import { isAiConfigured, isDatabaseConfigured, isSupabaseConfigured } from "@/lib/env";

export async function GET() {
  return NextResponse.json({
    status: "ok",
    app: "STRIDE AI",
    timestamp: new Date().toISOString(),
    integrations: {
      supabaseAuth: isSupabaseConfigured(),
      drizzleDatabase: isDatabaseConfigured(),
      aiCoach: isAiConfigured(),
      resendEmail: Boolean(process.env.RESEND_API_KEY),
    },
  });
}
