import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { STRIDE_AI_SYSTEM_PROMPT } from "@/features/ai-coach/prompts";
import { buildCoachTools } from "@/features/ai-coach/tools";
import { getAiLanguageModel } from "@/lib/ai/provider";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function POST(request: Request) {
  const { user, supabase } = await getAuthenticatedUser();
  if (!user || !supabase) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const limit = await checkRateLimit(`ai_coach:${user.id}`, 25, 60);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "AI Coach rate limit reached. Please wait a minute before sending another message." },
      { status: 429 }
    );
  }

  const model = getAiLanguageModel();
  if (!model) {
    return NextResponse.json(
      {
        error:
          "AI provider is not configured. Set AI_API_KEY, AI_BASE_URL, and AI_MODEL in your environment variables to enable STRIDE AI Coach.",
      },
      { status: 503 }
    );
  }

  const body = (await request.json().catch(() => null)) as {
    messages?: UIMessage[];
    activityId?: string;
    conversationId?: string;
  } | null;

  if (!body?.messages || !Array.isArray(body.messages)) {
    return NextResponse.json({ error: "Invalid chat payload." }, { status: 400 });
  }

  // Persist latest user message if a conversationId is provided
  const lastUserMsg = [...body.messages].reverse().find((m) => m.role === "user");
  const lastUserText = lastUserMsg?.parts
    ?.filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("") ?? "";

  if (body.conversationId && lastUserMsg && lastUserText) {
    await supabase.from("ai_messages").insert({
      conversation_id: body.conversationId,
      user_id: user.id,
      role: "user",
      content: lastUserText,
      parts: lastUserMsg.parts ?? [],
    });
    await supabase
      .from("ai_conversations")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", body.conversationId)
      .eq("user_id", user.id);
  }

  const extraContext = body.activityId
    ? `\n\nThe user opened this chat from activity ID: "${body.activityId}". Call getActivityDetails with that ID first before summarizing.`
    : "";

  try {
    const modelMessages = await convertToModelMessages(body.messages);

    const result = streamText({
      model,
      system: STRIDE_AI_SYSTEM_PROMPT + extraContext,
      messages: modelMessages,
      tools: buildCoachTools(user.id),
      stopWhen: stepCountIs(5),
      temperature: 0.4,
      onFinish: async ({ text }) => {
        if (body.conversationId && text) {
          await supabase.from("ai_messages").insert({
            conversation_id: body.conversationId,
            user_id: user.id,
            role: "assistant",
            content: text,
            parts: [{ type: "text", text }],
          });
        }
      },
    });

    return result.toUIMessageStreamResponse({
      onError: (err) => {
        const msg = err instanceof Error ? err.message : String(err);
        console.error("[STRIDE AI Coach stream error]", msg);
        return `AI Coach error: ${msg}`;
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unexpected AI provider error.";
    console.error("[STRIDE AI Coach request error]", msg);
    return NextResponse.json(
      { error: `AI Coach error: ${msg}` },
      { status: 502 }
    );
  }
}
