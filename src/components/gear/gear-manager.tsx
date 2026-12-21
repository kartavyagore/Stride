"use client";

import * as React from "react";
import { AlertTriangle, Bike, Footprints, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import type { UnitSystem } from "@/types/domain";
import { formatDistance } from "@/utils/format";

export interface GearItemRow {
  id: string;
  name: string;
  brand: string | null;
  category: "shoes" | "bike" | "other";
  total_distance_meters: number;
  max_distance_meters: number;
  is_default: boolean;
  is_retired: boolean;
}

export function GearManager({
  initialGear,
  unit = "km",
}: {
  initialGear: GearItemRow[];
  unit?: UnitSystem;
}) {
  const [gear, setGear] = React.useState(initialGear);
  const [name, setName] = React.useState("");
  const [brand, setBrand] = React.useState("");
  const [category, setCategory] = React.useState<"shoes" | "bike" | "other">("shoes");
  const [maxKm, setMaxKm] = React.useState("600");
  const [adding, setAdding] = React.useState(false);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      const res = await fetch("/api/gear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          brand: brand || null,
          category,
          maxDistanceMeters: Number(maxKm) * 1000,
          isDefault: gear.length === 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not add gear.");
        return;
      }
      setGear((prev) => [data.gear, ...prev]);
      setName("");
      setBrand("");
      toast.success("Gear item added.");
    } finally {
      setAdding(false);
    }
  };

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/gear/${id}`, { method: "DELETE" });
    if (res.ok) {
      setGear((prev) => prev.filter((g) => g.id !== id));
      toast.info("Gear removed.");
    }
  };

  return (
    <div className="space-y-6">
      <Card className="border-primary/35">
        <CardHeader>
          <CardTitle className="font-display text-2xl uppercase">Add Shoes or Bike</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleAdd} className="grid gap-4 sm:grid-cols-4 sm:items-end">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="g-name">Model Name</Label>
              <Input
                id="g-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Pegasus 41 / Domane SL5"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-cat">Type</Label>
              <select
                id="g-cat"
                value={category}
                onChange={(e) => {
                  const val = e.target.value as "shoes" | "bike" | "other";
                  setCategory(val);
                  setMaxKm(val === "bike" ? "5000" : "600");
                }}
                className="flex h-11 w-full rounded-xl border border-border-strong bg-surface px-3 text-sm text-foreground"
              >
                <option value="shoes">Running Shoes</option>
                <option value="bike">Bike</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-max">Alert Limit (km)</Label>
              <Input
                id="g-max"
                type="number"
                min="50"
                value={maxKm}
                onChange={(e) => setMaxKm(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label htmlFor="g-brand">Brand (optional)</Label>
              <Input
                id="g-brand"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Nike, Asics, Trek..."
              />
            </div>
            <Button type="submit" disabled={adding}>
              {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Add Gear
            </Button>
          </form>
        </CardContent>
      </Card>

      {gear.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            No gear tracked yet. Add your running shoes or bike above to automatically log
            wear after every workout.
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {gear.map((item) => {
            const pct = Math.min(
              100,
              Math.round((item.total_distance_meters / Math.max(1, item.max_distance_meters)) * 100)
            );
            const nearLimit = pct >= 85;
            const Icon = item.category === "bike" ? Bike : Footprints;
            return (
              <Card key={item.id} className={nearLimit ? "border-warning/50" : "border-border-strong"}>
                <CardContent className="space-y-4 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-base font-semibold text-white">{item.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.brand || item.category}
                        </p>
                      </div>
                    </div>
                    <Button variant="ghost" size="icon" onClick={() => handleDelete(item.id)} aria-label="Delete gear">
                      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs tabular-nums">
                      <span className="font-semibold text-white">
                        {formatDistance(item.total_distance_meters, unit, 1)}
                      </span>
                      <span className="text-muted-foreground">
                        / {formatDistance(item.max_distance_meters, unit, 0)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full transition-all ${nearLimit ? "bg-warning" : "bg-primary"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {nearLimit && (
                    <Badge variant="warning" className="text-[11px]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Approaching replacement threshold
                    </Badge>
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
