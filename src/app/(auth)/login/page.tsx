"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Delete, Loader2, Lock, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { sanitizeNextPath } from "@/lib/validation/schemas";
import { cn } from "@/lib/utils";

const KEYPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"] as const;

function PasscodeLoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get("next"), "/dashboard");
  const sessionReason = searchParams.get("reason");

  const [length, setLength] = React.useState(4);
  const [configured, setConfigured] = React.useState<boolean | null>(null);
  const [passcode, setPasscode] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [remaining, setRemaining] = React.useState<number | null>(null);

  // Refs avoid calling fetch inside React state updaters (prevents StrictMode double-submit)
  const passcodeRef = React.useRef("");
  const submittingRef = React.useRef(false);

  React.useEffect(() => {
    let active = true;
    fetch("/api/auth/passcode", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { configured?: boolean; length?: number }) => {
        if (!active) return;
        setConfigured(Boolean(data.configured));
        if (typeof data.length === "number" && data.length >= 4 && data.length <= 8) {
          setLength(data.length);
        }
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const submitPasscode = React.useCallback(
    async (candidate: string) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setError(null);
      try {
        const res = await fetch("/api/auth/passcode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ passcode: candidate }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          remaining?: number;
        };

        if (!res.ok || !data.ok) {
          passcodeRef.current = "";
          setPasscode("");
          if (typeof data.remaining === "number") {
            setRemaining(data.remaining);
          }
          setError(data.error || "Incorrect passcode.");
          return;
        }

        toast.success("Unlocked — stays signed in for 7 days.");
        router.push(nextPath);
        router.refresh();
      } catch {
        passcodeRef.current = "";
        setPasscode("");
        setError("Network error. Check your connection and try again.");
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [router, nextPath]
  );

  const handleDigit = React.useCallback(
    (digit: string) => {
      if (submittingRef.current || configured === false) return;
      if (passcodeRef.current.length >= length) return;
      setError(null);
      const next = passcodeRef.current + digit;
      passcodeRef.current = next;
      setPasscode(next);
      if (next.length === length) {
        void submitPasscode(next);
      }
    },
    [configured, length, submitPasscode]
  );

  const handleBack = React.useCallback(() => {
    if (submittingRef.current) return;
    setError(null);
    const next = passcodeRef.current.slice(0, -1);
    passcodeRef.current = next;
    setPasscode(next);
  }, []);

  const handleClear = React.useCallback(() => {
    if (submittingRef.current) return;
    setError(null);
    passcodeRef.current = "";
    setPasscode("");
  }, []);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^\d$/.test(e.key)) {
        handleDigit(e.key);
      } else if (e.key === "Backspace") {
        handleBack();
      } else if (e.key === "Escape") {
        handleClear();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleDigit, handleBack, handleClear]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-xs space-y-7 text-center">
        <div className="space-y-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 ring-1 ring-primary/40">
            {submitting ? (
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            ) : (
              <Lock className="h-6 w-6 text-primary" />
            )}
          </div>
          <Link href="/" className="block font-display text-4xl font-bold tracking-wide text-white">
            STRIDE <span className="text-primary">AI</span>
          </Link>
          <p className="text-sm text-muted-foreground">
            Enter your {length}-digit passcode to unlock.
          </p>
        </div>

        {sessionReason === "session_expired" && (
          <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-amber-200">
            Your 7-day session expired. Enter your passcode to unlock for the next 7 days.
          </div>
        )}

        {configured === false && (
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning/10 p-3.5 text-left text-xs text-amber-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            <div>
              <p className="font-semibold">Passcode login unavailable</p>
              <p className="mt-0.5 text-amber-200/80">
                Server authentication environment variables are missing or invalid. Update your
                deployment configuration and redeploy.
              </p>
            </div>
          </div>
        )}

        {/* Passcode Dots */}
        <div className="flex items-center justify-center gap-4" aria-live="polite">
          {Array.from({ length }).map((_, i) => {
            const filled = i < passcode.length;
            return (
              <span
                key={i}
                className={cn(
                  "h-4 w-4 rounded-full border-2 transition-all duration-150",
                  filled
                    ? "scale-110 border-primary bg-primary shadow-md shadow-primary/40"
                    : error
                      ? "border-destructive/70 bg-transparent"
                      : "border-border-strong bg-transparent"
                )}
              />
            );
          })}
        </div>

        {error ? (
          <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-red-400">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            {remaining !== null && remaining < 5
              ? `${remaining} attempt${remaining === 1 ? "" : "s"} remaining`
              : "Personal passcode login · stays signed in 7 days"}
          </p>
        )}

        {/* Numeric Touch Keypad */}
        <div className="grid grid-cols-3 gap-3">
          {KEYPAD_KEYS.map((key) => {
            if (key === "clear") {
              return (
                <button
                  key={key}
                  type="button"
                  onClick={handleClear}
                  disabled={submitting || passcode.length === 0}
                  className="flex h-16 items-center justify-center rounded-2xl border border-border bg-surface text-xs font-semibold uppercase tracking-wider text-muted-foreground transition-colors hover:bg-card hover:text-white active:scale-95 disabled:opacity-40"
                >
                  Clear
                </button>
              );
            }
            if (key === "back") {
              return (
                <button
                  key={key}
                  type="button"
                  onClick={handleBack}
                  disabled={submitting || passcode.length === 0}
                  aria-label="Backspace"
                  className="flex h-16 items-center justify-center rounded-2xl border border-border bg-surface text-muted-foreground transition-colors hover:bg-card hover:text-white active:scale-95 disabled:opacity-40"
                >
                  <Delete className="h-5 w-5" />
                </button>
              );
            }
            return (
              <button
                key={key}
                type="button"
                onClick={() => handleDigit(key)}
                disabled={submitting || configured === false}
                className="flex h-16 items-center justify-center rounded-2xl border border-border-strong bg-card font-display text-3xl font-bold text-white transition-all hover:border-primary/50 hover:bg-card/80 active:scale-95 disabled:opacity-40"
              >
                {key}
              </button>
            );
          })}
        </div>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <React.Suspense fallback={<div className="min-h-screen bg-background" />}>
      <PasscodeLoginInner />
    </React.Suspense>
  );
}
