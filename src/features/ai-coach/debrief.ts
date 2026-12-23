import type { ActivitySplit, MissingDataNote, SportType } from "@/types/domain";
import type { WeatherSnapshot } from "@/features/weather/open-meteo";
import { formatPace } from "@/utils/format";

export interface ActivityDebrief {
  headline: string;
  pacingAssessment: string;
  splitStyle: "negative" | "even" | "positive" | "single";
  environmentNote: string | null;
  recoveryAdvice: string;
  caveats: string[];
  generatedAt: string;
  provenance: "calculated_and_estimated";
}

/**
 * Generates an honest, deterministic post-activity coaching debrief directly from
 * verified GPS splits, weather enrichment, HR load, RPE, and GPS quality notes.
 */
export function buildDeterministicDebrief(params: {
  sportType: SportType;
  distanceMeters: number;
  movingTimeSec: number;
  avgPaceSecPerKm: number | null;
  splits: ActivitySplit[];
  elevationGainM: number;
  avgHeartRate: number | null;
  cardiacDriftPct: number | null;
  rpe: number | null;
  weather: WeatherSnapshot | null;
  missingDataNotes: MissingDataNote[];
}): ActivityDebrief {
  const fullSplits = params.splits.filter((s) => s.distanceMeters >= 800 && s.avgPaceSecPerKm);
  let splitStyle: ActivityDebrief["splitStyle"] = "single";
  let pacingAssessment =
    "Distance was too short for multi-split pacing comparison. Log at least 2 km to unlock split fade analysis.";

  if (fullSplits.length >= 2) {
    const mid = Math.floor(fullSplits.length / 2);
    const firstHalf = fullSplits.slice(0, mid);
    const secondHalf = fullSplits.slice(mid);
    const avgFirst =
      firstHalf.reduce((s, x) => s + (x.avgPaceSecPerKm ?? 0), 0) / firstHalf.length;
    const avgSecond =
      secondHalf.reduce((s, x) => s + (x.avgPaceSecPerKm ?? 0), 0) / secondHalf.length;
    const diffPct = ((avgSecond - avgFirst) / avgFirst) * 100;

    if (diffPct <= -2.0) {
      splitStyle = "negative";
      pacingAssessment = `Strong negative split: your second half averaged ${formatPace(avgSecond, "km")}/km, ${Math.abs(diffPct).toFixed(1)}% faster than your opening half (${formatPace(avgFirst, "km")}/km).`;
    } else if (diffPct >= 4.0) {
      splitStyle = "positive";
      pacingAssessment = `Positive split fade of ${diffPct.toFixed(1)}%: opened at ${formatPace(avgFirst, "km")}/km and slowed to ${formatPace(avgSecond, "km")}/km. Consider easing out 5–10 sec/km slower on the first kilometer.`;
    } else {
      splitStyle = "even";
      pacingAssessment = `Well-controlled even pacing across ${fullSplits.length} full splits (${formatPace(avgFirst, "km")}/km vs ${formatPace(avgSecond, "km")}/km).`;
    }
  }

  let environmentNote: string | null = null;
  if (params.weather?.temperatureC !== null && params.weather?.temperatureC !== undefined) {
    const parts = [`${params.weather.temperatureC}°C (${params.weather.condition})`];
    if (params.weather.humidityPct !== null) parts.push(`${params.weather.humidityPct}% humidity`);
    if (params.weather.windSpeedKmh !== null) parts.push(`${params.weather.windSpeedKmh} km/h wind`);
    if (params.weather.usAqi !== null) parts.push(`US AQI ${params.weather.usAqi}`);

    const stressParts: string[] = [];
    const temp = params.weather.temperatureC;
    const humidity = params.weather.humidityPct ?? 0;
    if (temp >= 28 || (temp >= 22 && humidity >= 75)) {
      stressParts.push("elevated thermal load likely raised heart rate and effort");
    }
    if (params.weather.usAqi !== null && params.weather.usAqi >= 101) {
      stressParts.push("moderate/poor air quality detected; factor this into recovery");
    }
    const stress = stressParts.length > 0 ? ` — ${stressParts.join("; ")}.` : "";
    environmentNote = `Weather at start: ${parts.join(", ")}${stress}`;
  }

  const hardEffort =
    (params.rpe !== null && params.rpe >= 8) ||
    params.distanceMeters >= 15_000 ||
    params.movingTimeSec >= 5400;
  const recoveryAdvice = hardEffort
    ? "ESTIMATED: High strain session — prioritize 36–48h easy/recovery volume, hydration, and 7.5–9h sleep."
    : params.rpe !== null && params.rpe <= 4
      ? "ESTIMATED: Low aerobic strain — ready for normal training tomorrow."
      : "ESTIMATED: Moderate session — easy movement, walking, or light mobility fits well tomorrow.";

  if (splitStyle !== "single" && params.cardiacDriftPct !== null && params.cardiacDriftPct > 5) {
    pacingAssessment += ` Measured cardiac drift was +${params.cardiacDriftPct}%, suggesting aerobic fatigue or heat stress late in the session.`;
  }

  const km = (params.distanceMeters / 1000).toFixed(2);
  const headline =
    splitStyle === "negative"
      ? `${km} km ${params.sportType} — Negative Split Finish`
      : splitStyle === "even"
        ? `${km} km ${params.sportType} — Steady Pacing Execution`
        : splitStyle === "positive"
          ? `${km} km ${params.sportType} — Late-Session Pace Fade`
          : `${km} km ${params.sportType} Complete`;

  const caveats = params.missingDataNotes
    .filter((n) => n.severity === "warning")
    .map((n) => n.message);

  return {
    headline,
    pacingAssessment,
    splitStyle,
    environmentNote,
    recoveryAdvice,
    caveats,
    generatedAt: new Date().toISOString(),
    provenance: "calculated_and_estimated",
  };
}
