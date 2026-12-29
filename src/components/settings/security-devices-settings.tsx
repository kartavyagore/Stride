"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  browserSupportsWebAuthn,
  startRegistration,
} from "@simplewebauthn/browser";
import {
  Fingerprint,
  Loader2,
  LogOut,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { lockPinSession } from "@/lib/security/pin-lock";
import { formatDateShort } from "@/utils/format";

interface PasskeySummary {
  id: string;
  label: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

interface TrustedDeviceSummary {
  id: string;
  label: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export function SecurityDevicesSettings({ userId }: { userId: string }) {
  const router = useRouter();
  const [webAuthnSupported, setWebAuthnSupported] = React.useState(false);
  const [passkeys, setPasskeys] = React.useState<PasskeySummary[]>([]);
  const [devices, setDevices] = React.useState<TrustedDeviceSummary[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [newLabel, setNewLabel] = React.useState("");
  const [addingPasskey, setAddingPasskey] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [revokingAll, setRevokingAll] = React.useState(false);

  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadData = React.useCallback(async () => {
    setLoading(true);
    try {
      const [pkRes, devRes] = await Promise.all([
        fetch("/api/auth/passkey", { cache: "no-store" }),
        fetch("/api/auth/devices", { cache: "no-store" }),
      ]);
      if (!mountedRef.current) return;
      if (pkRes.ok) {
        const data = (await pkRes.json().catch(() => ({}))) as { passkeys?: PasskeySummary[] };
        if (mountedRef.current) setPasskeys(data.passkeys ?? []);
      }
      if (devRes.ok) {
        const data = (await devRes.json().catch(() => ({}))) as { devices?: TrustedDeviceSummary[] };
        if (mountedRef.current) setDevices(data.devices ?? []);
      }
    } catch {
      // keep existing state cleanly
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    setWebAuthnSupported(browserSupportsWebAuthn());
    void loadData();
  }, [loadData]);

  const handleAddPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webAuthnSupported) {
      toast.error(
        "Passkeys aren't supported in this browser/WebView. Open STRIDE AI in Chrome or Safari to register one."
      );
      return;
    }

    setAddingPasskey(true);
    try {
      const optRes = await fetch("/api/auth/passkey/register/options", {
        method: "POST",
      });
      const options = await optRes.json().catch(() => ({}));
      if (!optRes.ok) {
        toast.error(options.error || "Could not start passkey setup.");
        return;
      }

      const attestation = await startRegistration({ optionsJSON: options });

      const verifyRes = await fetch("/api/auth/passkey/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          response: attestation,
          label: newLabel.trim() || undefined,
        }),
      });
      const verified = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok || !verified.ok) {
        toast.error(verified.error || "Could not verify passkey.");
        return;
      }

      setNewLabel("");
      setPasskeys((prev) => [verified.passkey, ...prev]);
      toast.success("Fingerprint / Passkey added! Use it anytime on /login.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/cancel|abort|notallowed/i.test(msg)) {
        toast.error(msg || "Passkey registration failed.");
      }
    } finally {
      setAddingPasskey(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    if (!window.confirm("Remove this passkey from your account?")) return;
    setBusyId(id);
    try {
      const res = await fetch(`/api/auth/passkey/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not remove passkey.");
        return;
      }
      setPasskeys((prev) => prev.filter((p) => p.id !== id));
      toast.info("Passkey removed.");
    } catch {
      toast.error("Network error while removing passkey.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeDevice = async (id: string, isCurrent: boolean) => {
    const promptMsg = isCurrent
      ? "Revoke this device? You will be signed out immediately."
      : "Revoke this trusted device? It will need to sign in again.";
    if (!window.confirm(promptMsg)) return;

    setBusyId(id);
    try {
      const res = await fetch(`/api/auth/devices/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not revoke device.");
        return;
      }
      if (data.signedOutCurrent) {
        lockPinSession(userId);
        toast.success("This device was revoked and signed out.");
        router.push("/login");
        router.refresh();
        return;
      }
      setDevices((prev) => prev.filter((d) => d.id !== id));
      toast.success("Device revoked.");
    } catch {
      toast.error("Network error while revoking device.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeAll = async () => {
    if (
      !window.confirm(
        "Revoke ALL trusted devices and sign out everywhere (including this phone)? Use this if a device is lost or stolen."
      )
    ) {
      return;
    }

    setRevokingAll(true);
    try {
      const res = await fetch("/api/auth/devices/revoke-all", {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not revoke devices.");
        return;
      }
      lockPinSession(userId);
      toast.success(`Signed out everywhere (${data.revokedCount ?? 0} device(s) revoked).`);
      router.push("/login");
      router.refresh();
    } catch {
      toast.error("Network error while revoking devices.");
    } finally {
      setRevokingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Passkeys / Fingerprint Card */}
      <Card className="border-border-strong">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Fingerprint className="h-5 w-5 text-primary" />
              <CardTitle className="font-display text-2xl uppercase">
                Fingerprint &amp; Passkeys
              </CardTitle>
            </div>
            <Badge variant={passkeys.length > 0 ? "accent" : "secondary"}>
              {passkeys.length} registered
            </Badge>
          </div>
          <CardDescription>
            Sign in with one fingerprint / Face ID / Windows Hello tap — cryptographically bound
            to your device and un-phishable. Your server passcode stays as backup.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!webAuthnSupported && (
            <p className="rounded-xl border border-warning/35 bg-warning/10 p-3 text-xs text-amber-200">
              This browser/WebView doesn&apos;t support WebAuthn passkeys. Open{" "}
              <strong>get-fit-asap.vercel.app</strong> in Chrome or Safari to register a
              fingerprint passkey.
            </p>
          )}

          <form onSubmit={handleAddPasskey} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="pk-label">Device Name (optional)</Label>
              <Input
                id="pk-label"
                placeholder="e.g., My Android Phone"
                maxLength={80}
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
              />
            </div>
            <Button
              type="submit"
              disabled={addingPasskey || !webAuthnSupported}
              className="shrink-0"
            >
              {addingPasskey ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Fingerprint className="h-4 w-4" />
              )}
              Add Fingerprint / Passkey
            </Button>
          </form>

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading passkeys...
            </div>
          ) : passkeys.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No passkeys added yet. Register one above for instant 1-tap biometric login.
            </p>
          ) : (
            <div className="space-y-2">
              {passkeys.map((pk) => (
                <div
                  key={pk.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white">{pk.label}</span>
                      <Badge variant="secondary" className="text-[10px]">
                        {pk.backedUp ? "Synced" : "This device"}
                      </Badge>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Added {formatDateShort(pk.createdAt)}
                      {pk.lastUsedAt ? ` · Last used ${formatDateShort(pk.lastUsedAt)}` : ""}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId === pk.id}
                    onClick={() => void handleDeletePasskey(pk.id)}
                    className="text-red-400 hover:bg-destructive/10 hover:text-red-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Trusted Devices Card */}
      <Card className="border-border-strong">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-accent" />
              <CardTitle className="font-display text-2xl uppercase">
                Trusted Devices
              </CardTitle>
            </div>
            <Badge variant="info">{devices.length} active</Badge>
          </div>
          <CardDescription>
            Signed-in devices stay logged in for up to 90 days using a revocable{" "}
            <code>HttpOnly</code> token (stored SHA-256 hashed in Supabase). Opening the app
            drops straight into Overview.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading devices...
            </div>
          ) : devices.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No active trusted device records yet. Sign in once with Passkey or Passcode after
              applying migration <code>0005</code> to register this device.
            </p>
          ) : (
            <div className="space-y-2">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3 text-xs"
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-card text-accent">
                      <Smartphone className="h-4 w-4" />
                    </div>
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-white">{dev.label}</span>
                        {dev.isCurrent && (
                          <Badge variant="accent" className="text-[10px]">
                            Current
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Last active {formatDateShort(dev.lastSeenAt)} · Expires{" "}
                        {formatDateShort(dev.expiresAt)}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyId === dev.id}
                    onClick={() => void handleRevokeDevice(dev.id, dev.isCurrent)}
                    className="text-red-400 hover:bg-destructive/10 hover:text-red-300"
                  >
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="border-t border-border pt-3">
            <Button
              variant="destructive"
              size="sm"
              disabled={revokingAll}
              onClick={() => void handleRevokeAll()}
            >
              {revokingAll ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <LogOut className="h-4 w-4" />
              )}
              Revoke All Devices
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
