"use client";

import * as React from "react";
import { RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTrackingStore } from "@/stores/tracking-store";

/**
 * In-App Live Update Prompt.
 * Checks `/api/version` when returning to foreground (or every 5 min) and listens
 * for new Service Worker activations. Never interrupts an active GPS recording!
 */
export function LiveUpdateBanner() {
  const initialVersionRef = React.useRef<string | null>(null);
  const [updateAvailable, setUpdateAvailable] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const trackingStatus = useTrackingStore((s) => s.status);

  React.useEffect(() => {
    let active = true;

    const checkVersion = async () => {
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: string };
        const ver = data.version;
        if (!ver || ver === "local") return;

        if (!initialVersionRef.current) {
          initialVersionRef.current = ver;
        } else if (ver !== initialVersionRef.current && active) {
          setUpdateAvailable(true);
        }
      } catch {
        // Offline — skip check silently
      }
    };

    void checkVersion();
    const timer = window.setInterval(() => void checkVersion(), 5 * 60 * 1000);
    const onFocus = () => void checkVersion();
    window.addEventListener("focus", onFocus);

    // Also listen for newly installed Serwist Service Worker, ignoring the initial
    // null -> controller claim on a user's very first visit.
    let hasActivatedController = Boolean(navigator.serviceWorker?.controller);
    const onControllerChange = () => {
      if (!hasActivatedController) {
        hasActivatedController = true;
        return;
      }
      if (active) setUpdateAvailable(true);
    };
    navigator.serviceWorker?.addEventListener("controllerchange", onControllerChange);

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      navigator.serviceWorker?.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  // Never show disruptive reload prompt while actively recording a live workout
  if (!updateAvailable || dismissed || trackingStatus === "recording") {
    return null;
  }

  return (
    <div
      className="fixed bottom-20 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-primary/50 bg-surface/95 px-4 py-3 shadow-2xl backdrop-blur-md lg:bottom-6"
      role="status"
      aria-live="polite"
    >
      <div className="min-w-0">
        <p className="text-xs font-bold uppercase tracking-wider text-primary">
          Update Ready
        </p>
        <p className="truncate text-xs text-muted-foreground">
          A new version of STRIDE AI is available.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button size="sm" onClick={() => window.location.reload()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="h-8 w-8"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss update notification"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
