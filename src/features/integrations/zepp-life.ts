/**
 * Parser for Xiaomi **Zepp Life** (formerly Mi Fit) exported CSV files from **Mi Band 3**.
 * Users can export from Zepp Life: Profile -> Settings -> About -> Exercising user rights -> Export data.
 *
 * Supported CSV files:
 * - HEARTRATE_AUTO / HEARTRATE: columns `date,time,heartRate` (or `timestamp,heartRate`)
 * - ACTIVITY: columns `date,steps,distance,runDistance,calories`
 * - SLEEP: columns `date,deepSleepTime,shallowSleepTime,wakeTime,start,stop`
 */

export interface ZeppDailyHealthRecord {
  metricDate: string; // YYYY-MM-DD
  steps?: number;
  distanceMeters?: number;
  activeCalories?: number;
  avgHeartRate?: number;
  minHeartRate?: number;
  maxHeartRate?: number;
  deepSleepMin?: number;
  lightSleepMin?: number;
  awakeMin?: number;
  hrSampleCount?: number;
}

function splitCsvLines(raw: string): string[] {
  return raw
    .replace(/^\uFEFF/, "") // Strip UTF-8 BOM from Zepp Life exports
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function normalizeDate(value: string): string | null {
  const match = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  return null;
}

export function detectZeppCsvType(
  headers: string[]
): "heartrate" | "activity" | "sleep" | "unknown" {
  const h = headers.map((s) => s.toLowerCase().trim());
  if (h.some((c) => c.includes("heartrate") || c.includes("heart_rate") || c === "hr")) {
    return "heartrate";
  }
  if (h.some((c) => c.includes("deepsleeptime") || c.includes("shallowsleeptime"))) {
    return "sleep";
  }
  if (h.some((c) => c === "steps") && h.some((c) => c.includes("distance") || c.includes("calories"))) {
    return "activity";
  }
  return "unknown";
}

export function parseZeppLifeCsv(csvText: string): {
  type: "heartrate" | "activity" | "sleep";
  records: ZeppDailyHealthRecord[];
} {
  const lines = splitCsvLines(csvText);
  if (lines.length < 2) {
    throw new Error("CSV file is empty or missing data rows.");
  }

  const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  const type = detectZeppCsvType(headers);
  if (type === "unknown") {
    throw new Error(
      "Unrecognized Zepp Life CSV format. Upload HEARTRATE_AUTO.csv, ACTIVITY.csv, or SLEEP.csv exported from Zepp Life."
    );
  }

  const colIndex = (candidates: string[]) =>
    headers.findIndex((h) => candidates.some((c) => h.toLowerCase() === c.toLowerCase()));

  const recordsMap = new Map<string, ZeppDailyHealthRecord>();

  if (type === "activity") {
    const dateIdx = colIndex(["date", "day", "timestamp"]);
    const stepsIdx = colIndex(["steps", "step"]);
    const distIdx = colIndex(["distance", "totaldistance"]);
    const calIdx = colIndex(["calories", "calorie"]);

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const date = normalizeDate(cols[dateIdx] ?? "");
      if (!date) continue;

      const steps = Number.parseInt(cols[stepsIdx] ?? "", 10);
      const dist = Number.parseFloat(cols[distIdx] ?? "");
      const cal = Number.parseInt(cols[calIdx] ?? "", 10);

      recordsMap.set(date, {
        metricDate: date,
        steps: Number.isFinite(steps) && steps >= 0 ? steps : undefined,
        distanceMeters: Number.isFinite(dist) && dist >= 0 ? dist : undefined,
        activeCalories: Number.isFinite(cal) && cal >= 0 ? cal : undefined,
      });
    }
  } else if (type === "sleep") {
    const dateIdx = colIndex(["date", "day", "stop"]);
    const deepIdx = colIndex(["deepSleepTime", "deep_sleep_time", "deep"]);
    const lightIdx = colIndex(["shallowSleepTime", "shallow_sleep_time", "light"]);
    const wakeIdx = colIndex(["wakeTime", "wake_time", "awake"]);

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const date = normalizeDate(cols[dateIdx] ?? "");
      if (!date) continue;

      const deep = Number.parseInt(cols[deepIdx] ?? "", 10);
      const light = Number.parseInt(cols[lightIdx] ?? "", 10);
      const wake = Number.parseInt(cols[wakeIdx] ?? "", 10);

      recordsMap.set(date, {
        metricDate: date,
        deepSleepMin: Number.isFinite(deep) && deep >= 0 ? deep : undefined,
        lightSleepMin: Number.isFinite(light) && light >= 0 ? light : undefined,
        awakeMin: Number.isFinite(wake) && wake >= 0 ? wake : undefined,
      });
    }
  } else if (type === "heartrate") {
    const dateIdx = colIndex(["date", "timestamp", "time"]);
    const hrIdx = colIndex(["heartRate", "heart_rate", "hr", "bpm"]);
    const accum = new Map<string, number[]>();

    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const date = normalizeDate(cols[dateIdx] ?? "");
      const bpm = Number.parseInt(cols[hrIdx] ?? "", 10);
      if (!date || !Number.isFinite(bpm) || bpm < 30 || bpm > 240) continue;

      const arr = accum.get(date) ?? [];
      arr.push(bpm);
      accum.set(date, arr);
    }

    for (const [date, values] of accum.entries()) {
      const avg = Math.round(values.reduce((s, v) => s + v, 0) / values.length);
      recordsMap.set(date, {
        metricDate: date,
        avgHeartRate: avg,
        minHeartRate: Math.min(...values),
        maxHeartRate: Math.max(...values),
        hrSampleCount: values.length,
      });
    }
  }

  return {
    type,
    records: Array.from(recordsMap.values()).sort((a, b) =>
      b.metricDate.localeCompare(a.metricDate)
    ),
  };
}
