"use client";

import * as React from "react";
import { Loader2, PhoneCall, Plus, ShieldCheck, Siren, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export interface EmergencyContactRow {
  id: string;
  name: string;
  phone: string;
  relationship: string | null;
  is_primary: boolean;
}

export function SafetyHub({
  initialContacts,
}: {
  initialContacts: EmergencyContactRow[];
}) {
  const [contacts, setContacts] = React.useState(initialContacts);
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [relationship, setRelationship] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [sosLoading, setSosLoading] = React.useState(false);

  const primaryContact = contacts.find((c) => c.is_primary) ?? contacts[0] ?? null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      const res = await fetch("/api/safety/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim(),
          relationship: relationship.trim() || null,
          isPrimary: contacts.length === 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not save contact.");
        return;
      }
      setContacts((prev) => [data.contact, ...prev]);
      setName("");
      setPhone("");
      setRelationship("");
      toast.success("Emergency contact added.");
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/safety/contacts?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setContacts((prev) => prev.filter((c) => c.id !== id));
      toast.info("Contact removed.");
    }
  };

  const handleSendSos = () => {
    if (!primaryContact) {
      toast.error("Add an emergency contact first.");
      return;
    }
    setSosLoading(true);
    const openSms = (lat?: number, lng?: number) => {
      const mapLink =
        lat !== undefined && lng !== undefined
          ? `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`
          : "Location unavailable";
      const body = encodeURIComponent(
        `SOS from STRIDE AI: I need help during my workout. My latest GPS location: ${mapLink}`
      );
      window.location.href = `sms:${primaryContact.phone}?body=${body}`;
      setSosLoading(false);
    };

    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => openSms(pos.coords.latitude, pos.coords.longitude),
        () => openSms(),
        { enableHighAccuracy: true, timeout: 6000 }
      );
    } else {
      openSms();
    }
  };

  return (
    <div className="space-y-6">
      {/* 1-Tap SOS Card */}
      <Card className="border-destructive/40 bg-destructive/10">
        <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase text-white">
              <Siren className="h-6 w-6 text-red-400" />
              Emergency SOS Alert
            </h2>
            <p className="text-xs text-red-100/80">
              {primaryContact
                ? `Opens SMS with your exact live GPS pin to ${primaryContact.name} (${primaryContact.phone}).`
                : "Add a trusted emergency contact below to enable 1-tap SOS."}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="destructive"
              size="lg"
              disabled={!primaryContact || sosLoading}
              onClick={handleSendSos}
            >
              {sosLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Siren className="h-4 w-4" />}
              Send SOS SMS
            </Button>
            {primaryContact && (
              <Button asChild variant="secondary" size="lg">
                <a href={`tel:${primaryContact.phone}`}>
                  <PhoneCall className="h-4 w-4" />
                  Call
                </a>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Emergency Contacts Form */}
      <Card className="border-border-strong">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
            <ShieldCheck className="h-5 w-5 text-accent" />
            Emergency Contacts
          </CardTitle>
          <CardDescription>
            Strictly private to your account (protected by Supabase RLS).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <form onSubmit={handleAdd} className="grid gap-3 sm:grid-cols-4 sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="ec-name">Name</Label>
              <Input
                id="ec-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Mom / Friend"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ec-phone">Phone Number</Label>
              <Input
                id="ec-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91..."
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ec-rel">Relationship</Label>
              <Input
                id="ec-rel"
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                placeholder="Family / Partner"
              />
            </div>
            <Button type="submit" disabled={adding}>
              {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Add Contact
            </Button>
          </form>

          {contacts.length === 0 ? (
            <p className="text-xs text-muted-foreground">No emergency contacts saved yet.</p>
          ) : (
            <div className="space-y-2">
              {contacts.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-xl border border-border bg-surface px-4 py-3 text-sm"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-white">{c.name}</span>
                      {c.is_primary && <Badge variant="accent" className="text-[10px]">Primary</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {c.phone}
                      {c.relationship ? ` · ${c.relationship}` : ""}
                    </p>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => void handleDelete(c.id)}
                    aria-label={`Remove ${c.name}`}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
