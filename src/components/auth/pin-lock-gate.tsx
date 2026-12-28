"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Delete, Loader2, Lock, LogOut, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  hasPinLock,
  isPinUnlockedThisSession,
  lockPinSession,
  MAX_PIN_ATTEMPTS,
  PIN_LENGTH,
  readPinLockRecord,
  resetPinFailedAttempts,
  verifyStoredPinLock,
} from "@/lib/security/pin-lock";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

const KEYPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"] as const;

export function PinLockGate({
  userId,
  displayName,
  children,
}: {
  userId?: string | null;
  displayName?: string | null;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [ready, setReady] = React.useState(false);
  const [locked, setLocked] = React.useState(false);
  const [pin, setPin] = React.useState("");
  const [verifying, setVerifying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = React.useState<number>(MAX_PIN_ATTEMPTS);

  // Refs avoid calling async verification inside React state updaters (StrictMode safe)
  const pinRef = React.useRef("");
  const verifyingRef = React.useRef(false);

  const forcePasswordLogin = React.useCallback(
    async (message?: string) => {
      if (userId) {
        lockPinSession(userId);
      }

      let signedOut = false;
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        try {
          const { error: signOutError } = await supabase.auth.signOut();
          signedOut = !signOutError;
        } catch {
          signedOut = false;
        }
      }

      const markRes = await fetch("/api/auth/session-mark", { method: "DELETE" }).catch(
        () => null
      );

      // Only reset PIN failed attempts AFTER remote sign-out actually succeeds so
      // offline users cannot bypass the 5-attempt lockout by triggering sign-out.
      if (userId && signedOut && markRes?.ok) {
        resetPinFailedAttempts(userId);
      }

      if (message) {
        toast.error(message);
      }
      router.push("/login");
      router.refresh();
    },
    [router, userId]
  );

  React.useEffect(() => {
    if (!userId) {
      setLocked(false);
      setReady(true);
      return;
    }

    const enabled = hasPinLock(userId);
    if (!enabled) {
      setLocked(false);
      setReady(true);
      return;
    }

    const record = readPinLockRecord(userId);
    const remaining = Math.max(0, MAX_PIN_ATTEMPTS - (record?.failedAttempts ?? 0));
    setAttemptsLeft(remaining);

    if (remaining <= 0) {
      setLocked(true);
      setReady(true);
      void forcePasswordLogin("PIN locked after 5 failed attempts. Enter your app passcode.");
      return;
    }

    setLocked(!isPinUnlockedThisSession(userId));
    setReady(true);
  }, [userId, forcePasswordLogin]);

  // Listen for manual lock events triggered from sidebar/settings
  React.useEffect(() => {
    const onLockEvent = () => {
      if (userId && hasPinLock(userId)) {
        lockPinSession(userId);
        const record = readPinLockRecord(userId);
        const remaining = Math.max(0, MAX_PIN_ATTEMPTS - (record?.failedAttempts ?? 0));
        setAttemptsLeft(remaining);
        pinRef.current = "";
        setPin("");
        setError(null);
        setLocked(true);
        if (remaining <= 0) {
          void forcePasswordLogin("PIN locked after 5 failed attempts. Enter your app passcode.");
        }
      }
    };
    window.addEventListener("stride:pin-lock", onLockEvent);
    return () => window.removeEventListener("stride:pin-lock", onLockEvent);
  }, [userId, forcePasswordLogin]);

  const submitPin = React.useCallback(
    async (candidate: string) => {
      if (!userId || verifyingRef.current) return;
      verifyingRef.current = true;
      setVerifying(true);
      setError(null);
      try {
        const res = await verifyStoredPinLock(userId, candidate);
        if (res.ok) {
          pinRef.current = "";
          setPin("");
          setAttemptsLeft(MAX_PIN_ATTEMPTS);
          setLocked(false);
          return;
        }
        pinRef.current = "";
        setPin("");
        setAttemptsLeft(res.attemptsRemaining);
        setError(res.error || "Incorrect PIN.");
        if (res.lockedOut) {
          await forcePasswordLogin(
            "Too many wrong PIN attempts. Please unlock with your app passcode."
          );
        }
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    },
    [userId, forcePasswordLogin]
  );

  const handleDigit = React.useCallback(
    (digit: string) => {
      if (verifyingRef.current || attemptsLeft <= 0) return;
      if (pinRef.current.length >= PIN_LENGTH) return;
      setError(null);
      const next = pinRef.current + digit;
      pinRef.current = next;
      setPin(next);
      if (next.length === PIN_LENGTH) {
        void submitPin(next);
      }
    },
    [attemptsLeft, submitPin]
  );

  const handleBack = React.useCallback(() => {
    if (verifyingRef.current) return;
    setError(null);
    const next = pinRef.current.slice(0, -1);
    pinRef.current = next;
    setPin(next);
  }, []);

  const handleClear = React.useCallback(() => {
    if (verifyingRef.current) return;
    setError(null);
    pinRef.current = "";
    setPin("");
  }, []);

  // Support physical keyboard entry on desktop while ignoring OS/browser shortcuts
  React.useEffect(() => {
    if (!locked) return;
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
  }, [locked, handleDigit, handleBack, handleClear]);

  // Avoid hydration mismatch and prevent flashing private data before checking optional PIN state
  if (!ready && userId) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  if (!locked) {
    return <>{children}</>;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-background px-6 py-8 text-foreground"
      role="dialog"
      aria-modal="true"
      aria-label="Enter 4-digit PIN to unlock STRIDE AI"
    >
      <div className="w-full max-w-xs space-y-8 text-center">
        <div className="space-y-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 ring-1 ring-primary/40">
            <Lock className="h-6 w-6 text-primary" />
          </div>
          <h1 className="font-display text-3xl font-bold uppercase tracking-wide text-white">
            STRIDE <span className="text-primary">AI</span>
          </h1>
          <p className="text-sm text-muted-foreground">
            {displayName ? `Welcome back, ${displayName}. ` : ""}Enter your 4-digit PIN to unlock.
          </p>
        </div>

        {/* 4 PIN Dots */}
        <div className="flex items-center justify-center gap-4" aria-live="polite">
          {Array.from({ length: PIN_LENGTH }).map((_, i) => {
            const filled = i < pin.length;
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
            {attemptsLeft < MAX_PIN_ATTEMPTS
              ? `${attemptsLeft} attempt${attemptsLeft === 1 ? "" : "s"} remaining before sign-out`
              : "Salted PBKDF2-SHA256 quick unlock"}
          </p>
        )}

        {/* Touch Keypad */}
        <div className="grid grid-cols-3 gap-3">
          {KEYPAD_KEYS.map((key) => {
            if (key === "clear") {
              return (
                <button
                  key={key}
                  type="button"
                  onClick={handleClear}
                  disabled={verifying || pin.length === 0}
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
                  disabled={verifying || pin.length === 0}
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
                disabled={verifying || attemptsLeft <= 0}
                className="flex h-16 items-center justify-center rounded-2xl border border-border-strong bg-card font-display text-3xl font-bold text-white transition-all hover:border-primary/50 hover:bg-card/80 active:scale-95 disabled:opacity-50"
              >
                {key}
              </button>
            );
          })}
        </div>

        <Button
          variant="ghost"
          size="sm"
          onClick={() => void forcePasswordLogin()}
          disabled={verifying}
          className="text-muted-foreground hover:text-white"
        >
          <LogOut className="h-4 w-4" />
          Sign out &amp; use passcode
        </Button>
      </div>
    </div>
  );
}
