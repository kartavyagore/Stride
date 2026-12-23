import type { ActivitySummary, VoiceDiaryNote } from "@/types/domain";

export type DiaryMood = NonNullable<VoiceDiaryNote["mood"]>;

const TAG_KEYWORDS: Array<{ tag: string; patterns: string[] }> = [
  { tag: "breeze", patterns: ["breeze", "windy", "wind", "cool", "fresh air"] },
  { tag: "heat", patterns: ["hot", "humid", "humidity", "sweat", "sweaty", "warm", "sun"] },
  { tag: "rain", patterns: ["rain", "rainy", "drizzle", "wet", "puddle"] },
  { tag: "tired", patterns: ["tired", "fatigue", "fatigued", "exhausted", "heavy legs", "sleepy"] },
  { tag: "energized", patterns: ["strong", "fast", "energized", "effortless", "fresh", "great", "amazing", "easy"] },
  { tag: "knee", patterns: ["knee", "knees"] },
  { tag: "sore", patterns: ["sore", "pain", "stiff", "tight", "ache", "calf", "ankle"] },
  { tag: "sleep", patterns: ["sleep", "slept", "rested", "late night"] },
  { tag: "music", patterns: ["music", "song", "playlist", "podcast", "headphones"] },
  { tag: "hills", patterns: ["hill", "hills", "climb", "slope", "uphill"] },
  { tag: "traffic", patterns: ["traffic", "crowded", "crowd", "dogs", "honking"] },
  { tag: "hydration", patterns: ["water", "thirsty", "hydrated", "dehydrated", "coffee"] },
];

export function extractDiaryTags(transcript: string): string[] {
  const lower = transcript.toLowerCase();
  const found: string[] = [];
  for (const entry of TAG_KEYWORDS) {
    if (entry.patterns.some((kw) => lower.includes(kw))) {
      found.push(entry.tag);
    }
  }
  return Array.from(new Set(found)).slice(0, 6);
}

export function inferDiaryMood(transcript: string): DiaryMood | null {
  const lower = transcript.toLowerCase();
  if (/(amazing|awesome|effortless|best|incredible|super strong|felt great)/.test(lower)) {
    return "great";
  }
  if (/(sore|pain|hurt|stiff|tight|injury|ache)/.test(lower)) {
    return "sore";
  }
  if (/(tired|exhausted|heavy|sluggish|drained|sleepy|rough)/.test(lower)) {
    return "tired";
  }
  if (/(good|nice|pleasant|smooth|solid|happy|calm|fresh)/.test(lower)) {
    return "good";
  }
  if (/(okay|ok|average|normal|fine)/.test(lower)) {
    return "okay";
  }
  return null;
}

export interface DiaryPatternInsight {
  id: string;
  label: string;
  tag: string;
  sampleCount: number;
  avgPaceSecPerKm: number | null;
  paceDeltaSecPerKm: number | null; // negative = faster than baseline!
  avgDistanceMeters: number;
  summary: string;
  tone: "positive" | "warning" | "neutral";
}

/**
 * Finds real, honest correlations across saved voice-diary notes and activity telemetry.
 * Never fabricates insights when sample sizes are insufficient.
 */
export function computeDiaryPatterns(activities: ActivitySummary[]): DiaryPatternInsight[] {
  const withNotes = activities.filter(
    (a) => Array.isArray(a.aiDebrief?.voiceNotes) && a.aiDebrief!.voiceNotes!.length > 0
  );
  if (withNotes.length === 0) return [];

  const baselinePaces = activities
    .map((a) => a.avgPaceSecPerKm)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  const overallAvgPace =
    baselinePaces.length > 0
      ? baselinePaces.reduce((s, v) => s + v, 0) / baselinePaces.length
      : null;

  const byTag = new Map<string, ActivitySummary[]>();
  const byMood = new Map<DiaryMood, ActivitySummary[]>();

  for (const act of withNotes) {
    const notes = act.aiDebrief?.voiceNotes ?? [];
    const uniqueTags = new Set<string>();
    const uniqueMoods = new Set<DiaryMood>();
    for (const note of notes) {
      for (const t of note.tags ?? []) uniqueTags.add(t);
      if (note.mood) uniqueMoods.add(note.mood);
    }
    for (const t of uniqueTags) {
      const list = byTag.get(t) ?? [];
      list.push(act);
      byTag.set(t, list);
    }
    for (const m of uniqueMoods) {
      const list = byMood.get(m) ?? [];
      list.push(act);
      byMood.set(m, list);
    }
  }

  const insights: DiaryPatternInsight[] = [];

  for (const [tag, list] of byTag.entries()) {
    const paces = list
      .map((a) => a.avgPaceSecPerKm)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
    const avgPace = paces.length > 0 ? paces.reduce((s, v) => s + v, 0) / paces.length : null;
    const delta = avgPace !== null && overallAvgPace !== null ? Math.round(avgPace - overallAvgPace) : null;
    const avgDist = list.reduce((s, a) => s + a.distanceMeters, 0) / list.length;

    let summary = `Mentioned in ${list.length} workout${list.length === 1 ? "" : "s"}`;
    let tone: DiaryPatternInsight["tone"] = "neutral";
    if (delta !== null && Math.abs(delta) >= 5 && list.length >= 2) {
      if (delta < 0) {
        summary += ` · ${Math.abs(delta)}s/km faster than your average`;
        tone = "positive";
      } else {
        summary += ` · ${delta}s/km slower than your average`;
        tone = "warning";
      }
    } else if (tag === "knee" || tag === "sore" || tag === "tired") {
      tone = "warning";
    } else if (tag === "energized" || tag === "breeze") {
      tone = "positive";
    }

    insights.push({
      id: `tag:${tag}`,
      label: `#${tag}`,
      tag,
      sampleCount: list.length,
      avgPaceSecPerKm: avgPace ? Number(avgPace.toFixed(1)) : null,
      paceDeltaSecPerKm: delta,
      avgDistanceMeters: Number(avgDist.toFixed(1)),
      summary,
      tone,
    });
  }

  for (const [mood, list] of byMood.entries()) {
    if (list.length < 1) continue;
    const paces = list
      .map((a) => a.avgPaceSecPerKm)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
    const avgPace = paces.length > 0 ? paces.reduce((s, v) => s + v, 0) / paces.length : null;
    const delta = avgPace !== null && overallAvgPace !== null ? Math.round(avgPace - overallAvgPace) : null;
    const avgDist = list.reduce((s, a) => s + a.distanceMeters, 0) / list.length;

    insights.push({
      id: `mood:${mood}`,
      label: `Feeling ${mood}`,
      tag: mood,
      sampleCount: list.length,
      avgPaceSecPerKm: avgPace ? Number(avgPace.toFixed(1)) : null,
      paceDeltaSecPerKm: delta,
      avgDistanceMeters: Number(avgDist.toFixed(1)),
      summary: `${list.length} workout${list.length === 1 ? "" : "s"} logged as "${mood}"`,
      tone: mood === "great" || mood === "good" ? "positive" : mood === "sore" || mood === "tired" ? "warning" : "neutral",
    });
  }

  return insights.sort((a, b) => b.sampleCount - a.sampleCount).slice(0, 8);
}
