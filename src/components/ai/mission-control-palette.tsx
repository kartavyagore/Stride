"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { Command, Loader2, Rocket, Send, X } from "lucide-react";
import { toast } from "sonner";
import {
  CoachMarkdown,
  CoachToolCard,
  isSafeInternalPath,
} from "@/components/ai/coach-tool-cards";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const QUICK_COMMANDS = [
  "Create a weekly 25 km walking goal",
  "Audit my latest activity for GPS spoofing and Bonk time",
  "Open Pit-Wall telemetry for my latest workout",
  "Start a live walking tracker",
];

/**
 * Global Mission Control AI Command Palette (`Cmd+K` / `Ctrl+K` or floating orb).
 * Executes real agent read, write, compute, and UI-navigation actions from any screen.
 */
export function MissionControlPalette() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [input, setInput] = React.useState("");
  const executedActionIdsRef = React.useRef<Set<string>>(new Set());

  const transport = React.useMemo(
    () => new DefaultChatTransport({ api: "/api/ai/coach" }),
    []
  );

  const { messages, sendMessage, status, error, stop, clearError } = useChat({
    id: "mission-control-palette",
    transport,
  });
  const isBusy = status === "submitted" || status === "streaming";

  const closePalette = React.useCallback(() => {
    stop();
    setOpen(false);
  }, [stop]);

  // Global Cmd+K / Ctrl+K shortcut & header trigger event (no floating mobile obstruction!)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => {
          if (v) stop();
          return !v;
        });
      } else if (e.key === "Escape" && open) {
        closePalette();
      }
    };
    const onCustomOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("stride:open-mission-ai", onCustomOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("stride:open-mission-ai", onCustomOpen);
    };
  }, [open, stop, closePalette]);

  // Lock body scroll while palette is open
  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Execute fresh `dispatchUiAction` directives automatically only while open
  React.useEffect(() => {
    if (!open) return;
    for (const msg of messages) {
      if (msg.role !== "assistant") continue;
      for (const part of msg.parts) {
        if (part.type !== "tool-dispatchUiAction") continue;
        const tp = part as { toolCallId?: string; state?: string; output?: unknown };
        if (tp.state !== "output-available") continue;
        const id = tp.toolCallId ?? JSON.stringify(tp.output);
        if (executedActionIdsRef.current.has(id)) continue;
        const clientAction = (tp.output as { clientAction?: { targetPath?: string } } | undefined)
          ?.clientAction;
        if (isSafeInternalPath(clientAction?.targetPath)) {
          executedActionIdsRef.current.add(id);
          closePalette();
          router.push(clientAction.targetPath);
        }
      }
    }
  }, [open, messages, router, closePalette]);

  const submit = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || isBusy) return;
    setInput("");
    clearError?.();
    try {
      await sendMessage({ text: trimmed });
    } catch {
      toast.error("Mission Control AI request failed.");
    }
  };

  return (
    <>
      {/* Triggered via AppShell top bar (mobile + laptop) or Cmd+K / Ctrl+K so zero floating orb overlaps cards */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 p-4 pt-14 backdrop-blur-sm sm:pt-24"
          role="dialog"
          aria-modal="true"
          aria-label="Mission Control AI Command Palette"
          onClick={(e) => {
            if (e.target === e.currentTarget) closePalette();
          }}
        >
          <div className="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-primary/35 bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <Rocket className="h-4 w-4 text-primary" />
                <span className="font-display text-lg font-bold uppercase tracking-wide text-white">
                  Mission Control AI
                </span>
                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                  AGENT
                </span>
              </div>
              <Button
                size="icon"
                variant="ghost"
                onClick={closePalette}
                aria-label="Close Mission Control palette"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {messages.length === 0 ? (
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    Issue real commands across STRIDE AI — create goals, audit GPS integrity, run GA pacing &amp; Bonk ODE, generate ZK proofs, or launch Pit-Wall / SDF Obsidian.
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {QUICK_COMMANDS.map((cmd) => (
                      <button
                        key={cmd}
                        type="button"
                        onClick={() => void submit(cmd)}
                        className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-left text-xs text-foreground transition-colors hover:border-primary/50"
                      >
                        <Command className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span>{cmd}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl px-3.5 py-2.5 text-sm ${
                      msg.role === "user"
                        ? "ml-8 bg-primary text-white"
                        : "mr-4 border border-border bg-card"
                    }`}
                  >
                    {msg.parts.map((part, idx) => {
                      if (part.type === "text") {
                        return msg.role === "user" ? (
                          <div key={idx}>{part.text}</div>
                        ) : (
                          <CoachMarkdown key={idx} text={part.text} />
                        );
                      }
                      if (part.type.startsWith("tool-")) {
                        const tp = part as { type: string; state?: string; output?: unknown };
                        return (
                          <CoachToolCard
                            key={idx}
                            toolName={tp.type.replace("tool-", "")}
                            state={tp.state}
                            output={tp.output}
                          />
                        );
                      }
                      return null;
                    })}
                  </div>
                ))
              )}

              {isBusy && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                  Executing agent workflow…
                </div>
              )}

              {error && (
                <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-red-200">
                  {error.message || "Mission Control AI error."}
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submit(input);
              }}
              className="flex gap-2 border-t border-border bg-card/80 p-3"
            >
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Command STRIDE AI… (e.g. 'create a 5k weekly goal' or 'open Pit-Wall')"
                disabled={isBusy}
                autoFocus
              />
              <Button type="submit" disabled={isBusy || !input.trim()}>
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
