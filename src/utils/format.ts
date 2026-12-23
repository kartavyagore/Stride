import type { SportType, UnitSystem } from "@/types/domain";

const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;

export function formatDistance(meters: number, unit: UnitSystem = "km", decimals = 2): string {
  if (!Number.isFinite(meters) || meters <= 0) {
    return `${(0).toFixed(decimals)} ${unit}`;
  }
  const value = unit === "mi" ? meters / 1000 / KM_PER_MI : meters / 1000;
  return `${value.toFixed(decimals)} ${unit}`;
}

export function formatDistanceValue(meters: number, unit: UnitSystem = "km", decimals = 2): string {
  if (!Number.isFinite(meters) || meters <= 0) return (0).toFixed(decimals);
  const value = unit === "mi" ? meters / 1000 / KM_PER_MI : meters / 1000;
  return value.toFixed(decimals);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatPace(secPerKm: number | null | undefined, unit: UnitSystem = "km"): string {
  if (secPerKm === null || secPerKm === undefined || !Number.isFinite(secPerKm) || secPerKm <= 0) {
    return "--:--";
  }
  const scaled = unit === "mi" ? secPerKm * KM_PER_MI : secPerKm;
  if (scaled >= 3600) return "--:--";
  const mins = Math.floor(scaled / 60);
  const secs = Math.round(scaled % 60);
  if (secs === 60) {
    if (mins + 1 >= 60) return "--:--";
    return `${mins + 1}:00`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatSpeed(mps: number | null | undefined, unit: UnitSystem = "km"): string {
  if (mps === null || mps === undefined || !Number.isFinite(mps) || mps <= 0) {
    return unit === "mi" ? "0.0 mph" : "0.0 km/h";
  }
  const value = unit === "mi" ? mps * 2.23693629 : mps * 3.6;
  return `${value.toFixed(1)} ${unit === "mi" ? "mph" : "km/h"}`;
}

export function formatElevation(meters: number | null | undefined, unit: UnitSystem = "km"): string {
  if (meters === null || meters === undefined || !Number.isFinite(meters)) {
    return "—";
  }
  if (unit === "mi") {
    return `${Math.round(meters / M_PER_FT)} ft`;
  }
  return `${Math.round(meters)} m`;
}

export function sportLabel(sport: SportType): string {
  switch (sport) {
    case "running":
      return "Run";
    case "walking":
      return "Walk";
    case "hiking":
      return "Hike";
    case "cycling":
      return "Ride";
  }
}

export function sportFullLabel(sport: SportType): string {
  switch (sport) {
    case "running":
      return "Running";
    case "walking":
      return "Walking";
    case "hiking":
      return "Hiking";
    case "cycling":
      return "Cycling";
  }
}

export function sportColor(sport: SportType): string {
  switch (sport) {
    case "running":
      return "#EA580C";
    case "walking":
      return "#10B981";
    case "hiking":
      return "#F59E0B";
    case "cycling":
      return "#38BDF8";
  }
}

export function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d);
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}
