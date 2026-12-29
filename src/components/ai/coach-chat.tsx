"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { AlertCircle, Bot, Loader2, MessageSquarePlus, Send, Sparkles, User } from "lucide-react";
import { toast } from "sonner";
import {
  CoachMarkdown,
  CoachToolCard,
  isSafeInternalPath,
} from "@/components/ai/coach-tool-cards";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { UnitSystem } from "@/types/domain";

const SUGGESTIONS = [
  "Audit my latest activity for GPS integrity and Bonk time.",
  "Create a weekly 25 km walking goal.",
  "Run the Genetic Algorithm pacing solver on my latest workout.",
  "Open Pit-Wall telemetry for my latest activity.",
];

export function CoachChat({
  aiConfigured,
  initialActivityId,
  unit = "km",
}: {
  aiConfigured: boolean;
  initialActivityId?: string;
  unit?: UnitSystem;
}) {
  const router = useRouter();
  const executedActionIdsRef = React.useRef<Set<string>>(new Set());
  const threadLoadSeqRef = React.useRef(0);
  const mountedRef = React.useRef(true);
  const [input, setInput] = React.useState("");
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [threads, setThreads] = React.useState<Array<{ id: string; title: string; updated_at: string }>>([]);
  const endRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    mountedRef.current = true;
    fetch("/api/ai/conversations")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (mountedRef.current && data?.conversations) setThreads(data.conversations);
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const transport = React.useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/ai/coach",
        body: {
          ...(initialActivityId ? { activityId: initialActivityId } : {}),
          ...(conversationId ? { conversationId } : {}),
        },
      }),
    [initialActivityId, conversationId]
  );

  const { messages, setMessages, sendMessage, status, error, stop, clearError } = useChat({
    id: conversationId ?? (initialActivityId ? `activity-${initialActivityId}` : "default"),
    transport,
  });
  const isBusy = status === "submitted" || status === "streaming";

  // Auto-execute fresh `dispatchUiAction` directives emitted by the Mission Control Agent
  React.useEffect(() => {
    for (const msg of messages) {
      if (msg.role !== "assistant") continue;
      for (const part of msg.parts) {
        if (part.type !== "tool-dispatchUiAction") continue;
        const tp = part as { toolCallId?: string; state?: string; output?: unknown };
        if (tp.state !== "output-available") continue;
        const key = tp.toolCallId ?? JSON.stringify(tp.output);
        if (executedActionIdsRef.current.has(key)) continue;
        const clientAction = (tp.output as { clientAction?: { targetPath?: string } } | undefined)
          ?.clientAction;
        if (isSafeInternalPath(clientAction?.targetPath)) {
          executedActionIdsRef.current.add(key);
          router.push(clientAction.targetPath);
        }
      }
    }
  }, [messages, router]);

  const handleNewThread = async () => {
    try {
      stop();
      clearError?.();
      const res = await fetch("/api/ai/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: initialActivityId ? "Activity Analysis" : `Coaching ${new Date().toLocaleDateString()}`,
          activityId: initialActivityId ?? null,
        }),
      });
      if (!res.ok) {
        toast.error("Could not create a new thread.");
        return;
      }
      const data = await res.json();
      setThreads((prev) => [data.conversation, ...prev]);
      setConversationId(data.conversation.id);
      setMessages([]);
    } catch {
      toast.error("Network error while creating thread.");
    }
  };

  const handleSelectThread = async (id: string) => {
    const seq = ++threadLoadSeqRef.current;
    try {
      stop();
      clearError?.();
      const res = await fetch(`/api/ai/conversations/${id}`);
      if (!res.ok) {
        toast.error("Could not load conversation thread.");
        return;
      }
      const data = await res.json();
      if (!mountedRef.current || seq !== threadLoadSeqRef.current) return;
      setConversationId(id);
      if (Array.isArray(data.messages)) {
        const mapped = data.messages.map(
          (m: { id: string; role: "user" | "assistant"; content: string; parts?: unknown[] }) => ({
            id: m.id,
            role: m.role,
            parts:
              Array.isArray(m.parts) && m.parts.length > 0
                ? m.parts
                : [{ type: "text", text: m.content }],
          })
        );
        // Mark historical `dispatchUiAction` tool calls as already executed so opening
        // a saved thread never auto-navigates away from chat history.
        for (const msg of mapped) {
          if (msg.role !== "assistant") continue;
          for (const part of msg.parts) {
            if (part?.type !== "tool-dispatchUiAction") continue;
            const tp = part as { toolCallId?: string; output?: unknown };
            const key = tp.toolCallId ?? JSON.stringify(tp.output);
            if (key) executedActionIdsRef.current.add(key);
          }
        }
        setMessages(mapped);
      }
    } catch {
      if (mountedRef.current && seq === threadLoadSeqRef.current) {
        toast.error("Network error while loading conversation thread.");
      }
    }
  };

  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, status]);

  const submitPrompt = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isBusy || !aiConfigured) return;
    setInput("");
    clearError?.();
    try {
      await sendMessage({ text: trimmed });
    } catch {
      toast.error("Failed to send message to AI Coach.");
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {!aiConfigured && (
        <div className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-xs text-amber-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <div>
            <p className="font-semibold">AI Provider Not Configured</p>
            <p className="mt-0.5 text-amber-200/80">
              Add <code>AI_API_KEY</code>, <code>AI_BASE_URL</code>, and{" "}
              <code>AI_MODEL</code> (OpenAI, Groq, OpenRouter, or compatible endpoint) in{" "}
              <code>.env.local</code> or Vercel Environment Variables to activate live
              streaming AI coaching.
            </p>
          </div>
        </div>
      )}

      {/* Saved Threads Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <Button size="sm" variant="secondary" onClick={handleNewThread} disabled={!aiConfigured} className="shrink-0">
          <MessageSquarePlus className="h-3.5 w-3.5" />
          New Saved Thread
        </Button>
        {threads.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => void handleSelectThread(t.id)}
            className={`shrink-0 rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
              conversationId === t.id
                ? "border-primary bg-primary/15 text-white"
                : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.title}
          </button>
        ))}
      </div>

      {/* Provenance Legend */}
      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span className="font-medium text-foreground">Data labels:</span>
        <Badge variant="accent">Measured (Sensor)</Badge>
        <Badge variant="info">Calculated (GPS)</Badge>
        <Badge variant="warning">Estimated (Model)</Badge>
      </div>

      {/* Chat Transcript */}
      <Card className="flex min-h-[420px] flex-col border-border-strong bg-surface/90">
        <CardContent className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {messages.length === 0 ? (
            <div className="space-y-5 py-6 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 text-primary ring-1 ring-primary/35">
                <Sparkles className="h-7 w-7" />
              </div>
              <div className="space-y-1">
                <h2 className="font-display text-2xl font-bold uppercase text-white">
                  Ask your grounded AI coach
                </h2>
                <p className="mx-auto max-w-md text-xs text-muted-foreground">
                  Every response queries your real Supabase activity history, splits,
                  records, and GPS quality warnings before producing advice.
                </p>
              </div>
              <div className="mx-auto grid max-w-xl gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={!aiConfigured}
                    onClick={() => void submitPrompt(prompt)}
                    className="rounded-xl border border-border bg-card p-3 text-left text-xs text-foreground/90 transition-colors hover:border-primary/50 hover:bg-card-elevated disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
              {initialActivityId && (
                <Button
                  size="sm"
                  disabled={!aiConfigured}
                  onClick={() =>
                    void submitPrompt(
                      `Analyze activity ${initialActivityId} in detail, including splits, GPS quality notes, and pacing improvements.`
                    )
                  }
                >
                  <Sparkles className="h-4 w-4" />
                  Analyze Selected Activity
                </Button>
              )}
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-3 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                {msg.role !== "user" && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-primary">
                    <Bot className="h-4 w-4" />
                  </div>
                )}

                <div
                  className={`max-w-[85%] space-y-2 rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-primary text-white"
                      : "border border-border bg-card text-foreground"
                  }`}
                >
                  {msg.parts.map((part, idx) => {
                    if (part.type === "text") {
                      return msg.role === "user" ? (
                        <div key={idx} className="whitespace-pre-wrap">
                          {part.text}
                        </div>
                      ) : (
                        <CoachMarkdown key={idx} text={part.text} />
                      );
                    }
                    if (part.type.startsWith("tool-")) {
                      const toolPart = part as {
                        type: string;
                        state?: string;
                        output?: unknown;
                      };
                      const toolName = toolPart.type.replace("tool-", "");
                      return (
                        <CoachToolCard
                          key={idx}
                          toolName={toolName}
                          state={toolPart.state}
                          output={toolPart.output}
                          unit={unit}
                        />
                      );
                    }
                    return null;
                  })}
                </div>

                {msg.role === "user" && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
                    <User className="h-4 w-4" />
                  </div>
                )}
              </div>
            ))
          )}

          {isBusy && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              Retrieving activity metrics &amp; generating coaching response...
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-200">
              {error.message || "Failed to reach AI Coach."}
            </div>
          )}
          <div ref={endRef} />
        </CardContent>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPrompt(input);
          }}
          className="flex gap-2 border-t border-border bg-card/80 p-3 sm:p-4"
        >
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              aiConfigured
                ? "Ask about pacing, splits, weekly load, or a training plan..."
                : "Configure AI_API_KEY to chat with STRIDE AI Coach"
            }
            disabled={!aiConfigured || isBusy}
          />
          <Button type="submit" disabled={!aiConfigured || isBusy || !input.trim()}>
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </Card>
    </div>
  );
}
