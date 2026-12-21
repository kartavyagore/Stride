"use client";

import * as React from "react";
import { CheckCircle2, Loader2, Plus, Target, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import type { SportType } from "@/types/domain";
import { sportLabel } from "@/utils/format";

export interface GoalRow {
  id: string;
  title: string;
  sport_type: SportType | null;
  goal_type: "distance" | "duration" | "activities" | "elevation";
  period: "weekly" | "monthly" | "yearly";
  target_value: number;
  unit: string;
  currentValue: number;
  progressPct: number;
  completed: boolean;
}

export function GoalsClient({ initialGoals }: { initialGoals: GoalRow[] }) {
  const [goals, setGoals] = React.useState(initialGoals);
  const [title, setTitle] = React.useState("");
  const [goalType, setGoalType] = React.useState<GoalRow["goal_type"]>("distance");
  const [period, setPeriod] = React.useState<GoalRow["period"]>("weekly");
  const [sportType, setSportType] = React.useState<"" | SportType>("");
  const [targetValue, setTargetValue] = React.useState("15");
  const [creating, setCreating] = React.useState(false);

  const unitForType = (t: GoalRow["goal_type"]) =>
    t === "distance" ? "km" : t === "duration" ? "min" : t === "elevation" ? "m" : "sessions";

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const unit = unitForType(goalType);
      const res = await fetch("/api/goals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim() || `${period} ${goalType} goal`,
          sportType: sportType || null,
          goalType,
          period,
          targetValue: Number(targetValue),
          unit,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not create goal.");
        return;
      }

      // Reload enriched progress from server
      const listRes = await fetch("/api/goals");
      if (listRes.ok) {
        const listData = await listRes.json();
        setGoals(listData.goals ?? []);
      }
      setTitle("");
      toast.success("Custom goal created!");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/goals/${id}`, { method: "DELETE" });
    if (res.ok) {
      setGoals((prev) => prev.filter((g) => g.id !== id));
      toast.info("Goal removed.");
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-primary/35">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
            <Target className="h-5 w-5 text-primary" />
            Create Custom Goal
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="goal-title">Goal Name</Label>
              <Input
                id="goal-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Walk 20 km every week"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="goal-type">Metric</Label>
              <select
                id="goal-type"
                value={goalType}
                onChange={(e) => {
                  const next = e.target.value as GoalRow["goal_type"];
                  setGoalType(next);
                  setTargetValue(
                    next === "distance" ? "20" : next === "duration" ? "180" : next === "elevation" ? "300" : "4"
                  );
                }}
                className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
              >
                <option value="distance">Distance (km)</option>
                <option value="duration">Duration (min)</option>
                <option value="activities">Sessions</option>
                <option value="elevation">Elevation (m)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="goal-period">Period</Label>
              <select
                id="goal-period"
                value={period}
                onChange={(e) => setPeriod(e.target.value as GoalRow["period"])}
                className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
              >
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="goal-target">Target ({unitForType(goalType)})</Label>
              <Input
                id="goal-target"
                type="number"
                min="1"
                step="0.5"
                value={targetValue}
                onChange={(e) => setTargetValue(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="goal-sport">Sport Filter</Label>
              <select
                id="goal-sport"
                value={sportType}
                onChange={(e) => setSportType(e.target.value as "" | SportType)}
                className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
              >
                <option value="">All Sports</option>
                <option value="walking">Walking</option>
                <option value="running">Running</option>
                <option value="hiking">Hiking</option>
                <option value="cycling">Cycling</option>
              </select>
            </div>
            <Button type="submit" disabled={creating} className="sm:col-span-1">
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Add Goal
            </Button>
          </form>
        </CardContent>
      </Card>

      {goals.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center text-sm text-muted-foreground">
            No custom goals yet. Set a weekly walking, running, duration, or elevation target
            and STRIDE AI will track your live progress automatically!
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {goals.map((g) => (
            <Card
              key={g.id}
              className={g.completed ? "border-accent/50 bg-accent/5" : "border-border-strong"}
            >
              <CardContent className="space-y-4 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="default" className="text-[10px] uppercase">
                        {g.period}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px] uppercase">
                        {g.sport_type ? sportLabel(g.sport_type) : "All Sports"}
                      </Badge>
                      {g.completed && (
                        <Badge variant="accent" className="text-[10px]">
                          <CheckCircle2 className="h-3 w-3" />
                          Achieved!
                        </Badge>
                      )}
                    </div>
                    <h3 className="mt-2 text-lg font-semibold text-white">{g.title}</h3>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => void handleDelete(g.id)}
                    aria-label={`Delete ${g.title}`}
                  >
                    <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                  </Button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs tabular-nums">
                    <span className="font-semibold text-white">
                      {g.currentValue} {g.unit}
                    </span>
                    <span className="text-muted-foreground">
                      of {g.target_value} {g.unit} ({g.progressPct}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={`h-full rounded-full transition-all ${g.completed ? "bg-accent" : "bg-primary"}`}
                      style={{ width: `${g.progressPct}%` }}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
