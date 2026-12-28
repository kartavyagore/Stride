"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, Loader2, Save, Shield, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { PinLockSettings } from "@/components/settings/pin-lock-settings";
import { SecurityDevicesSettings } from "@/components/settings/security-devices-settings";
import { lockPinSession } from "@/lib/security/pin-lock";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import type { Profile, UnitSystem, VisibilityLevel } from "@/types/domain";

export function SettingsClient({
  profile,
  email,
  userId,
}: {
  profile: Profile | null;
  email: string;
  userId: string;
}) {
  const router = useRouter();
  const [displayName, setDisplayName] = React.useState(profile?.displayName ?? "");
  const [username, setUsername] = React.useState(profile?.username ?? "");
  const [bio, setBio] = React.useState(profile?.bio ?? "");
  const [preferredUnit, setPreferredUnit] = React.useState<UnitSystem>(
    profile?.preferredUnit ?? "km"
  );
  const [weightKg, setWeightKg] = React.useState(
    profile?.weightKg ? String(profile.weightKg) : ""
  );
  const [privacyDefault, setPrivacyDefault] = React.useState<VisibilityLevel>(
    profile?.privacyDefault ?? "followers"
  );
  const [privacyZoneMeters, setPrivacyZoneMeters] = React.useState(
    String(profile?.privacyZoneMeters ?? 200)
  );
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedZone = privacyZoneMeters.trim();
    const parsedZone = trimmedZone === "" ? NaN : Number(trimmedZone);
    if (!Number.isFinite(parsedZone) || parsedZone < 0 || parsedZone > 2000) {
      toast.error("Enter a privacy zone between 0 and 2000 meters.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName,
          username,
          bio: bio || null,
          preferredUnit,
          weightKg: weightKg ? Number(weightKg) : null,
          privacyDefault,
          privacyZoneMeters: parsedZone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not update settings.");
        return;
      }
      toast.success("Profile and privacy settings saved.");
      router.refresh();
    } catch {
      toast.error("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    const confirmed = window.prompt(
      'Type DELETE to permanently delete your account and all GPS data:'
    );
    if (confirmed !== "DELETE") return;

    setDeleting(true);
    try {
      const res = await fetch("/api/account/delete", { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not delete account.");
        return;
      }
      lockPinSession(userId);
      const supabase = createSupabaseBrowserClient();
      if (supabase) {
        await supabase.auth.signOut().catch(() => {});
      }
      toast.success("Account permanently deleted.");
      router.push("/");
      router.refresh();
    } catch {
      toast.error("Network error while deleting account. Please try again.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-border-strong">
        <CardHeader>
          <CardTitle className="font-display text-2xl uppercase">Athlete Profile</CardTitle>
          <CardDescription>Signed in as {email}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="s-name">Display Name</Label>
                <Input
                  id="s-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-user">Username</Label>
                <Input
                  id="s-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase())}
                  pattern="^[a-z0-9_]+$"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="s-bio">Bio</Label>
              <Textarea
                id="s-bio"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Training for a fall half marathon..."
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="s-unit">Preferred Units</Label>
                <select
                  id="s-unit"
                  value={preferredUnit}
                  onChange={(e) => setPreferredUnit(e.target.value as UnitSystem)}
                  className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
                >
                  <option value="km">Metric (km, m, km/h)</option>
                  <option value="mi">Imperial (mi, ft, mph)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="s-weight">Body Weight (kg — for MET calorie estimate)</Label>
                <Input
                  id="s-weight"
                  type="number"
                  min="25"
                  max="300"
                  step="0.5"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  placeholder="70"
                />
              </div>
            </div>

            <div className="border-t border-border pt-4 space-y-4">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-accent" />
                <h3 className="text-sm font-semibold uppercase tracking-wider text-white">
                  GPS Privacy Controls
                </h3>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="s-vis">Default Activity Visibility</Label>
                  <select
                    id="s-vis"
                    value={privacyDefault}
                    onChange={(e) => setPrivacyDefault(e.target.value as VisibilityLevel)}
                    className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
                  >
                    <option value="private">Only Me (Private)</option>
                    <option value="followers">Followers Only</option>
                    <option value="public">Public</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="s-zone">Start/End Privacy Zone (meters)</Label>
                  <Input
                    id="s-zone"
                    type="number"
                    min="0"
                    max="2000"
                    step="50"
                    value={privacyZoneMeters}
                    onChange={(e) => setPrivacyZoneMeters(e.target.value)}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Hides coordinates within this radius from non-owners.
                  </p>
                </div>
              </div>
            </div>

            <Button type="submit" disabled={saving}>
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save Changes
            </Button>
          </form>
        </CardContent>
      </Card>

      <SecurityDevicesSettings userId={userId} />

      <PinLockSettings userId={userId} />

      <Card>
        <CardHeader>
          <CardTitle className="font-display text-2xl uppercase">Data Portability</CardTitle>
          <CardDescription>
            Download a JSON archive of your profile, activities, splits, personal records,
            and AI coaching conversations.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="secondary">
            <a href="/api/account/export">
              <Download className="h-4 w-4" />
              Export My Account Data (JSON)
            </a>
          </Button>
        </CardContent>
      </Card>

      <Card className="border-destructive/40 bg-destructive/5">
        <CardHeader>
          <CardTitle className="font-display text-2xl uppercase text-red-400">
            Danger Zone
          </CardTitle>
          <CardDescription>
            Permanently delete your account, raw GPS coordinates, splits, records, and
            social history. This action cannot be undone.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            variant="destructive"
            onClick={handleDeleteAccount}
            disabled={deleting}
          >
            {deleting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            Delete Account Permanently
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
