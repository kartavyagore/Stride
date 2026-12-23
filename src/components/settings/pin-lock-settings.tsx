"use client";

import * as React from "react";
import { KeyRound, Loader2, Lock, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import {
  clearPinLock,
  hasPinLock,
  lockPinSession,
  saveNewPinLock,
  validatePinFormat,
  verifyStoredPinLock,
} from "@/lib/security/pin-lock";

export function PinLockSettings({ userId }: { userId: string }) {
  const [enabled, setEnabled] = React.useState(false);
  const [mode, setMode] = React.useState<"idle" | "setup" | "change" | "disable">("idle");
  const [currentPin, setCurrentPin] = React.useState("");
  const [newPin, setNewPin] = React.useState("");
  const [confirmPin, setConfirmPin] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setEnabled(hasPinLock(userId));
  }, [userId]);

  const resetForm = () => {
    setCurrentPin("");
    setNewPin("");
    setConfirmPin("");
    setMode("idle");
  };

  const triggerLockout = (message?: string) => {
    lockPinSession(userId);
    resetForm();
    toast.error(message || "Too many wrong PIN attempts. Signing out.");
    window.dispatchEvent(new CustomEvent("stride:pin-lock"));
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (mode === "change") {
        const check = await verifyStoredPinLock(userId, currentPin);
        if (!check.ok) {
          setCurrentPin("");
          if (check.lockedOut) {
            triggerLockout(check.error);
            return;
          }
          toast.error(check.error || "Current PIN is incorrect.");
          return;
        }
      }
      if (!validatePinFormat(newPin)) {
        toast.error("PIN must be exactly 4 digits (0–9).");
        return;
      }
      if (newPin !== confirmPin) {
        toast.error("PIN confirmation does not match.");
        return;
      }

      await saveNewPinLock(userId, newPin);
      setEnabled(true);
      resetForm();
      toast.success("4-digit PIN lock saved! Reopening the app will ask for your PIN.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save PIN lock.");
    } finally {
      setBusy(false);
    }
  };

  const handleDisablePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const check = await verifyStoredPinLock(userId, currentPin);
      if (!check.ok) {
        setCurrentPin("");
        if (check.lockedOut) {
          triggerLockout(check.error);
          return;
        }
        toast.error(check.error || "Current PIN is incorrect.");
        return;
      }
      clearPinLock(userId);
      setEnabled(false);
      resetForm();
      toast.info("4-digit PIN lock removed.");
    } finally {
      setBusy(false);
    }
  };

  const handleLockNow = () => {
    window.dispatchEvent(new CustomEvent("stride:pin-lock"));
  };

  return (
    <Card className="border-border-strong">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-primary" />
            <CardTitle className="font-display text-2xl uppercase">4-Digit App PIN Lock</CardTitle>
          </div>
          <Badge variant={enabled ? "accent" : "secondary"}>
            {enabled ? "Enabled" : "Not Set"}
          </Badge>
        </div>
        <CardDescription>
          Optional extra device-level quick-lock PIN shown on top of your active 7-day session.
          Only a salted PBKDF2-SHA256 hash is stored — never your plaintext PIN. 5 wrong attempts
          sign you out back to the server-verified passcode login screen.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {mode === "idle" && (
          <div className="flex flex-wrap gap-2">
            {!enabled ? (
              <Button onClick={() => setMode("setup")}>
                <Lock className="h-4 w-4" />
                Set 4-Digit PIN
              </Button>
            ) : (
              <>
                <Button onClick={() => setMode("change")}>
                  <ShieldCheck className="h-4 w-4" />
                  Change PIN
                </Button>
                <Button variant="secondary" onClick={handleLockNow}>
                  <Lock className="h-4 w-4" />
                  Lock App Now
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setMode("disable")}
                  className="text-red-400 hover:bg-destructive/10 hover:text-red-300"
                >
                  <Trash2 className="h-4 w-4" />
                  Remove PIN
                </Button>
              </>
            )}
          </div>
        )}

        {(mode === "setup" || mode === "change") && (
          <form onSubmit={handleSavePin} className="space-y-3 rounded-xl border border-border bg-card/60 p-4">
            {mode === "change" && (
              <div className="space-y-1.5">
                <Label htmlFor="pin-current">Current 4-Digit PIN</Label>
                <Input
                  id="pin-current"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="\d{4}"
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  required
                />
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pin-new">New 4-Digit PIN</Label>
                <Input
                  id="pin-new"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="\d{4}"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pin-confirm">Confirm 4-Digit PIN</Label>
                <Input
                  id="pin-confirm"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  pattern="\d{4}"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  required
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="submit" disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Save PIN
              </Button>
              <Button type="button" variant="ghost" onClick={resetForm}>
                Cancel
              </Button>
            </div>
          </form>
        )}

        {mode === "disable" && (
          <form onSubmit={handleDisablePin} className="space-y-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
            <div className="space-y-1.5">
              <Label htmlFor="pin-disable">Enter current 4-digit PIN to remove</Label>
              <Input
                id="pin-disable"
                type="password"
                inputMode="numeric"
                maxLength={4}
                pattern="\d{4}"
                value={currentPin}
                onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="••••"
                required
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="destructive" disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Remove PIN Lock
              </Button>
              <Button type="button" variant="ghost" onClick={resetForm}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
