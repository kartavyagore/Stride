"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  browserSupportsWebAuthn,
  startAuthentication,
} from "@simplewebauthn/browser";
import {
  AlertCircle,
  Delete,
  Fingerprint,
  Loader2,
  Lock,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { sanitizeNextPath } from "@/lib/validation/schemas";
import { cn } from "@/lib/utils";

const KEYPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "clear", "0", "back"] as const;

function PasscodeLoginInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get("next"), "/dashboard");
  const sessionReason = searchParams.get("reason");

  const [length, setLength] = React.useState(4);
  const [trustedDays, setTrustedDays] = React.useState(90);
  const [configured, setConfigured] = React.useState<boolean | null>(null);
  const [passkeyAvailable, setPasskeyAvailable] = React.useState(false);
  const [webAuthnSupported, setWebAuthnSupported] = React.useState(false);
  const [passkeyLoading, setPasskeyLoading] = React.useState(false);

  const [passcode, setPasscode] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [remaining, setRemaining] = React.useState<number | null>(null);

  const passkeyLoadingRef = React.useRef(false);
  // Refs avoid calling fetch inside React state updaters (prevents StrictMode double-submit)
  const passcodeRef = React.useRef("");
  const submittingRef = React.useRef(false);

  React.useEffect(() => {
    setWebAuthnSupported(browserSupportsWebAuthn());
    let active = true;

    Promise.all([
      fetch("/api/auth/passcode", { cache: "no-store" }).then((r) => r.json()).catch(() => null),
      fetch("/api/auth/passkey/status", { cache: "no-store" }).then((r) => r.json()).catch(() => null),
    ]).then(([pc, pk]) => {
      if (!active) return;
      if (pc) {
        setConfigured(Boolean(pc.configured));
        if (typeof pc.length === "number" && pc.length >= 4 && pc.length <= 8) {
          setLength(pc.length);
        }
        if (typeof pc.trustedDeviceDays === "number" && pc.trustedDeviceDays >= 7) {
          setTrustedDays(pc.trustedDeviceDays);
        }
      } else {
        setConfigured(false);
      }
      if (pk) {
        setPasskeyAvailable(Boolean(pk.available));
        if (typeof pk.trustedDeviceDays === "number" && pk.trustedDeviceDays >= 7) {
          setTrustedDays(pk.trustedDeviceDays);
        }
      }
    });

    return () => {
      active = false;
    };
  }, []);

  const handlePasskeyLogin = React.useCallback(async () => {
    if (passkeyLoadingRef.current || submittingRef.current) return;
    passkeyLoadingRef.current = true;
    setPasskeyLoading(true);
    setError(null);
    try {
      const optRes = await fetch("/api/auth/passkey/login/options", {
        method: "POST",
      });
      const options = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        setError(options.error || "Could not start fingerprint sign-in.");
        return;
      }

      const assertion = await startAuthentication({ optionsJSON: options });

      const verifyRes = await fetch("/api/auth/passkey/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(assertion),
      });
      const data = (await verifyRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };

      if (!verifyRes.ok || !data.ok) {
        setError(data.error || "Fingerprint verification failed. Use backup passcode.");
        return;
      }

      toast.success(`Unlocked — trusted device stays signed in for ${trustedDays} days.`);
      router.push(nextPath);
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/cancel|abort|notallowed/i.test(msg)) {
        setError("Fingerprint sign-in failed. Enter your backup passcode below.");
      }
    } finally {
      passkeyLoadingRef.current = false;
      setPasskeyLoading(false);
    }
  }, [router, nextPath, trustedDays]);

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

        toast.success(`Unlocked — trusted device stays signed in for ${trustedDays} days.`);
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
    [router, nextPath, trustedDays]
  );

  const handleDigit = React.useCallback(
    (digit: string) => {
      if (submittingRef.current || passkeyLoadingRef.current || configured === false) return;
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

  const showPasskeyButton = passkeyAvailable && webAuthnSupported;

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <div className="w-full max-w-xs space-y-6 text-center">
        <div className="space-y-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/15 ring-1 ring-primary/40">
            {submitting || passkeyLoading ? (
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            ) : (
              <Lock className="h-6 w-6 text-primary" />
            )}
          </div>
          <Link href="/" className="block font-display text-4xl font-bold tracking-wide text-white">
            STRIDE <span className="text-primary">AI</span>
          </Link>
          <p className="text-sm text-muted-foreground">
            {showPasskeyButton
              ? "Unlock with your fingerprint or backup passcode."
              : `Enter your ${length}-digit passcode to unlock.`}
          </p>
        </div>

        {sessionReason === "session_expired" && (
          <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs text-amber-200">
            Your trusted device session expired. Unlock again to stay signed in for {trustedDays}{" "}
            days.
          </div>
        )}

        {sessionReason === "device_revoked" && (
          <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-xs text-red-200">
            This device was revoked from Settings. Unlock again to authorize it.
          </div>
        )}

        {showPasskeyButton && (
          <div className="space-y-3">
            <Button
              size="lg"
              className="w-full h-14 text-base font-bold"
              onClick={() => void handlePasskeyLogin()}
              disabled={passkeyLoading || submitting}
            >
              {passkeyLoading ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Fingerprint className="h-5 w-5" />
              )}
              Unlock with Fingerprint
            </Button>

            <div className="relative flex items-center py-0.5">
              <div className="flex-grow border-t border-border" />
              <span className="mx-3 text-[10px] uppercase tracking-widest text-muted-foreground">
                or backup passcode
              </span>
              <div className="flex-grow border-t border-border" />
            </div>
          </div>
        )}

        {configured === false && !showPasskeyButton && (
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
              : `Trusted device stays signed in for ${trustedDays} days`}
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
                  disabled={submitting || passkeyLoading || passcode.length === 0}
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
                  disabled={submitting || passkeyLoading || passcode.length === 0}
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
                disabled={submitting || passkeyLoading || configured === false}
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
