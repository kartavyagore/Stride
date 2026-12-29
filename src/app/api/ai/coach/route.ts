import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { STRIDE_AI_SYSTEM_PROMPT } from "@/features/ai-coach/prompts";
import { buildCoachTools } from "@/features/ai-coach/tools";
import { getAiLanguageModel } from "@/lib/ai/provider";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getAuthenticatedUser } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MESSAGES = 60;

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

  if (!body?.messages || !Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json({ error: "Invalid chat payload." }, { status: 400 });
  }
  if (body.messages.length > MAX_MESSAGES) {
    return NextResponse.json(
      { error: `Conversation exceeds max ${MAX_MESSAGES} messages. Start a new thread.` },
      { status: 400 }
    );
  }
  for (const m of body.messages) {
    if (!m || typeof m !== "object" || (m.role !== "user" && m.role !== "assistant" && m.role !== "system")) {
      return NextResponse.json({ error: "Invalid message format." }, { status: 400 });
    }
  }

  // Strictly validate activityId UUID before interpolating into system prompt
  let validActivityId: string | undefined;
  if (body.activityId !== undefined && body.activityId !== null && body.activityId !== "") {
    if (typeof body.activityId !== "string" || !UUID_RE.test(body.activityId)) {
      return NextResponse.json({ error: "Invalid activityId." }, { status: 400 });
    }
    validActivityId = body.activityId;
  }

  // Strictly validate conversationId UUID & ownership before persisting messages
  let validConversationId: string | undefined;
  if (body.conversationId !== undefined && body.conversationId !== null && body.conversationId !== "") {
    if (typeof body.conversationId !== "string" || !UUID_RE.test(body.conversationId)) {
      return NextResponse.json({ error: "Invalid conversationId." }, { status: 400 });
    }
    const { data: conv, error: convErr } = await supabase
      .from("ai_conversations")
      .select("id")
      .eq("id", body.conversationId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (convErr) {
      return NextResponse.json({ error: convErr.message }, { status: 500 });
    }
    if (!conv) {
      return NextResponse.json({ error: "Conversation not found." }, { status: 404 });
    }
    validConversationId = body.conversationId;
  }

  // Persist latest user message if a valid conversationId is provided
  const lastUserMsg = [...body.messages].reverse().find((m) => m.role === "user");
  const lastUserText =
    lastUserMsg?.parts
      ?.filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join("") ?? "";

  if (validConversationId && lastUserMsg && lastUserText) {
    const { error: msgErr } = await supabase.from("ai_messages").insert({
      conversation_id: validConversationId,
      user_id: user.id,
      role: "user",
      content: lastUserText,
      parts: lastUserMsg.parts ?? [],
    });
    if (msgErr) {
      console.error("[STRIDE AI Coach] failed to persist user message:", msgErr.message);
    }
    const { error: updErr } = await supabase
      .from("ai_conversations")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", validConversationId)
      .eq("user_id", user.id);
    if (updErr) {
      console.error("[STRIDE AI Coach] failed to update conversation timestamp:", updErr.message);
    }
  }

  const extraContext = validActivityId
    ? `\n\nThe user opened this chat from activity ID: "${validActivityId}". Call getActivityDetails with that ID first before summarizing.`
    : "";

  try {
    const modelMessages = await convertToModelMessages(body.messages);

    const result = streamText({
      model,
      system: STRIDE_AI_SYSTEM_PROMPT + extraContext,
      messages: modelMessages,
      tools: buildCoachTools(user.id),
      stopWhen: stepCountIs(8),
      temperature: 0.35,
      onFinish: async ({ text, steps }) => {
        if (!validConversationId) return;
        const toolParts = (steps ?? []).flatMap((step) =>
          (step.toolResults ?? []).map((tr) => ({
            type: `tool-${tr.toolName}`,
            toolCallId: tr.toolCallId,
            toolName: tr.toolName,
            state: "output-available",
            input: tr.input,
            output: tr.output,
          }))
        );
        const parts = [...toolParts, ...(text ? [{ type: "text", text }] : [])];
        if (parts.length === 0) return;

        const { error: asstErr } = await supabase.from("ai_messages").insert({
          conversation_id: validConversationId,
          user_id: user.id,
          role: "assistant",
          content: text || "",
          parts,
        });
        if (asstErr) {
          console.error("[STRIDE AI Coach] failed to persist assistant message:", asstErr.message);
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
