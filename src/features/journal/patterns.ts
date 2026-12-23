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

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesPhrase(lowerText: string, phrase: string): boolean {
  const re = new RegExp(`\\b${escapeRegex(phrase)}\\b`, "i");
  return re.test(lowerText);
}

function matchesUnnegated(lowerText: string, pattern: RegExp): boolean {
  const globalRe = new RegExp(`\\b(?:${pattern.source})\\b`, "gi");
  let match: RegExpExecArray | null;
  while ((match = globalRe.exec(lowerText)) !== null) {
    const prefix = lowerText.slice(Math.max(0, match.index - 22), match.index);
    if (/\b(?:not|no|never|without|zero|hardly|didn'?t(?:\s+feel)?|wasn'?t|isn'?t)\s+$/.test(prefix)) {
      continue;
    }
    return true;
  }
  return false;
}

export function extractDiaryTags(transcript: string): string[] {
  // Exclude "warm-up" / "warmup" from triggering heat tag
  const cleaned = transcript.toLowerCase().replace(/\bwarm[\s-]?ups?\b/g, "");
  const found: string[] = [];
  for (const entry of TAG_KEYWORDS) {
    if (entry.patterns.some((kw) => matchesPhrase(cleaned, kw))) {
      found.push(entry.tag);
    }
  }
  return Array.from(new Set(found)).slice(0, 6);
}

export function inferDiaryMood(transcript: string): DiaryMood | null {
  const lower = transcript.toLowerCase();
  // Prioritize negative/injury cues before positive ones so
  // "great start, then knee pain" maps to "sore".
  if (matchesUnnegated(lower, /sore|pain|hurt|stiff|tight|injury|injured|ache|aching/)) {
    return "sore";
  }
  if (matchesUnnegated(lower, /tired|exhausted|heavy legs|sluggish|drained|sleepy|fatigued|rough/)) {
    return "tired";
  }
  if (matchesUnnegated(lower, /amazing|awesome|effortless|best|incredible|super strong|felt great|great/)) {
    return "great";
  }
  if (matchesUnnegated(lower, /good|nice|pleasant|smooth|solid|happy|calm|fresh/)) {
    return "good";
  }
  if (matchesUnnegated(lower, /okay|ok|average|normal|fine/)) {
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

function computeDistanceWeightedPace(items: ActivitySummary[]): number | null {
  let totalDist = 0;
  let totalTime = 0;
  for (const a of items) {
    if (
      typeof a.distanceMeters === "number" &&
      Number.isFinite(a.distanceMeters) &&
      a.distanceMeters >= 50 &&
      typeof a.movingTimeSec === "number" &&
      Number.isFinite(a.movingTimeSec) &&
      a.movingTimeSec > 0
    ) {
      totalDist += a.distanceMeters;
      totalTime += a.movingTimeSec;
    }
  }
  if (totalDist < 50 || totalTime <= 0) return null;
  return totalTime / (totalDist / 1000);
}

/**
 * Finds real, honest correlations across saved voice-diary notes and activity telemetry.
 * Compares each activity strictly against its own sport's weighted baseline pace.
 */
export function computeDiaryPatterns(activities: ActivitySummary[]): DiaryPatternInsight[] {
  const validActivities = activities.filter((a) => a.status !== "discarded");
  const withNotes = validActivities.filter(
    (a) => Array.isArray(a.aiDebrief?.voiceNotes) && a.aiDebrief!.voiceNotes!.length > 0
  );
  if (withNotes.length === 0) return [];

  // Per-sport distance-weighted baseline pace so cycling/running/walking never mix
  const sportBaselines = new Map<string, number>();
  for (const sport of ["running", "walking", "hiking", "cycling"]) {
    const base = computeDistanceWeightedPace(
      validActivities.filter((a) => a.sportType === sport)
    );
    if (base !== null) sportBaselines.set(sport, base);
  }

  const computeRelativeDelta = (list: ActivitySummary[]): number | null => {
    const diffs: Array<{ diff: number; weight: number }> = [];
    for (const a of list) {
      const base = sportBaselines.get(a.sportType);
      if (
        base !== undefined &&
        typeof a.avgPaceSecPerKm === "number" &&
        Number.isFinite(a.avgPaceSecPerKm) &&
        a.avgPaceSecPerKm > 0 &&
        a.distanceMeters >= 50
      ) {
        diffs.push({ diff: a.avgPaceSecPerKm - base, weight: a.distanceMeters });
      }
    }
    if (diffs.length === 0) return null;
    const totalW = diffs.reduce((s, x) => s + x.weight, 0);
    return Math.round(diffs.reduce((s, x) => s + x.diff * x.weight, 0) / totalW);
  };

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
    const avgPace = computeDistanceWeightedPace(list);
    const delta = list.length >= 2 ? computeRelativeDelta(list) : null;
    const avgDist = list.reduce((s, a) => s + a.distanceMeters, 0) / list.length;

    let summary = `Mentioned in ${list.length} workout${list.length === 1 ? "" : "s"}`;
    let tone: DiaryPatternInsight["tone"] = "neutral";
    if (delta !== null && Math.abs(delta) >= 5 && list.length >= 2) {
      if (delta < 0) {
        summary += ` · ${Math.abs(delta)}s/km faster than your sport avg`;
        tone = "positive";
      } else {
        summary += ` · ${delta}s/km slower than your sport avg`;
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
      avgPaceSecPerKm: avgPace !== null ? Number(avgPace.toFixed(1)) : null,
      paceDeltaSecPerKm: delta,
      avgDistanceMeters: Number(avgDist.toFixed(1)),
      summary,
      tone,
    });
  }

  for (const [mood, list] of byMood.entries()) {
    if (list.length < 1) continue;
    const avgPace = computeDistanceWeightedPace(list);
    const delta = list.length >= 2 ? computeRelativeDelta(list) : null;
    const avgDist = list.reduce((s, a) => s + a.distanceMeters, 0) / list.length;

    let summary = `${list.length} workout${list.length === 1 ? "" : "s"} logged as "${mood}"`;
    if (delta !== null && Math.abs(delta) >= 5 && list.length >= 2) {
      summary +=
        delta < 0
          ? ` · ${Math.abs(delta)}s/km faster than sport avg`
          : ` · ${delta}s/km slower than sport avg`;
    }

    insights.push({
      id: `mood:${mood}`,
      label: `Feeling ${mood}`,
      tag: mood,
      sampleCount: list.length,
      avgPaceSecPerKm: avgPace !== null ? Number(avgPace.toFixed(1)) : null,
      paceDeltaSecPerKm: delta,
      avgDistanceMeters: Number(avgDist.toFixed(1)),
      summary,
      tone: mood === "great" || mood === "good" ? "positive" : mood === "sore" || mood === "tired" ? "warning" : "neutral",
    });
  }

  return insights.sort((a, b) => b.sampleCount - a.sampleCount).slice(0, 8);
}
