"use client";

import * as React from "react";
import { Plus, Trophy, Users, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Textarea } from "@/components/ui/input";
import type { Challenge } from "@/types/domain";
import { formatDateShort, sportLabel } from "@/utils/format";

export function ChallengesClient({ initialChallenges }: { initialChallenges: Challenge[] }) {
  const [challenges, setChallenges] = React.useState(initialChallenges);
  const [showCreate, setShowCreate] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [targetValue, setTargetValue] = React.useState("50");

  const handleJoin = async (challengeId: string) => {
    const res = await fetch(`/api/social/challenges/${challengeId}/join`, { method: "POST" });
    if (!res.ok) {
      toast.error("Could not join challenge.");
      return;
    }
    setChallenges((prev) =>
      prev.map((c) =>
        c.id === challengeId
          ? { ...c, joined: true, myProgress: c.myProgress ?? 0, participantCount: c.participantCount + 1 }
          : c
      )
    );
    toast.success("Joined challenge! Future activities will update your progress.");
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const startsAt = new Date().toISOString();
      const endsAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
      const res = await fetch("/api/social/challenges", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description,
          challengeType: "distance",
          targetValue: Number(targetValue),
          unit: "km",
          startsAt,
          endsAt,
          isPublic: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to create challenge.");
        return;
      }
      toast.success("Challenge created!");
      setShowCreate(false);
      setTitle("");
      setDescription("");
      setChallenges((prev) => [
        {
          id: data.challenge.id,
          creatorId: data.challenge.creator_id,
          title: data.challenge.title,
          description: data.challenge.description,
          sportType: data.challenge.sport_type,
          challengeType: data.challenge.challenge_type,
          targetValue: Number(data.challenge.target_value),
          unit: data.challenge.unit,
          startsAt: data.challenge.starts_at,
          endsAt: data.challenge.ends_at,
          isPublic: true,
          participantCount: 1,
          myProgress: 0,
          joined: true,
        },
        ...prev,
      ]);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button onClick={() => setShowCreate((s) => !s)} size="sm">
          <Plus className="h-4 w-4" />
          New Distance Challenge
        </Button>
      </div>

      {showCreate && (
        <Card className="border-primary/40">
          <CardHeader>
            <CardTitle className="font-display text-xl uppercase">Create 30-Day Challenge</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ch-title">Title</Label>
                  <Input
                    id="ch-title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Monthly 100 km Run"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ch-target">Target Distance (km)</Label>
                  <Input
                    id="ch-target"
                    type="number"
                    min="1"
                    step="1"
                    value={targetValue}
                    onChange={(e) => setTargetValue(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ch-desc">Description</Label>
                <Textarea
                  id="ch-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Stay consistent across 30 days."
                />
              </div>
              <Button type="submit" disabled={creating}>
                {creating && <Loader2 className="h-4 w-4 animate-spin" />}
                Launch Challenge
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {challenges.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center">
            <Trophy className="mx-auto h-8 w-8 text-warning" />
            <p className="mt-3 text-sm font-semibold text-white">No active challenges yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Launch a 30-day distance challenge to track progress automatically with every
              saved activity.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {challenges.map((ch) => {
            const pct = Math.min(100, Math.round(((ch.myProgress ?? 0) / ch.targetValue) * 100));
            return (
              <Card key={ch.id} className="border-border-strong">
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Badge variant="default" className="text-[10px] uppercase">
                        {ch.sportType ? sportLabel(ch.sportType) : "All Sports"}
                      </Badge>
                      <h3 className="mt-1.5 text-lg font-semibold text-white">{ch.title}</h3>
                      {ch.description && (
                        <p className="mt-0.5 text-xs text-muted-foreground">{ch.description}</p>
                      )}
                    </div>
                    <Trophy className="h-5 w-5 shrink-0 text-warning" />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs tabular-nums">
                      <span className="text-muted-foreground">
                        Target: {ch.targetValue} {ch.unit}
                      </span>
                      <span className="font-semibold text-white">
                        {ch.joined ? `${(ch.myProgress ?? 0).toFixed(1)} ${ch.unit} (${pct}%)` : "Not joined"}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${ch.joined ? pct : 0}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      {ch.participantCount} athlete{ch.participantCount === 1 ? "" : "s"}
                    </span>
                    <span>Ends {formatDateShort(ch.endsAt)}</span>
                  </div>

                  {!ch.joined && (
                    <Button size="sm" className="w-full" onClick={() => handleJoin(ch.id)}>
                      Join Challenge
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
