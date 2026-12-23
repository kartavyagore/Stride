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

/**
 * RFC-4180 compliant single CSV line parser handling quoted fields and escaped quotes.
 */
function parseCsvRow(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
}

function splitCsvLines(raw: string): string[] {
  return raw
    .replace(/^\uFEFF/, "") // Strip UTF-8 BOM from Zepp Life exports
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

function isValidCalendarDate(y: number, m: number, d: number): boolean {
  if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizeDate(value: string): string | null {
  const trimmed = value.trim();
  const ymd = trimmed.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (!isValidCalendarDate(y, m, d)) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  // Support Unix epoch seconds or milliseconds
  if (/^\d{10}(\d{3})?$/.test(trimmed)) {
    const num = Number(trimmed);
    const ms = trimmed.length === 10 ? num * 1000 : num;
    const dt = new Date(ms);
    if (!Number.isNaN(dt.getTime()) && dt.getUTCFullYear() >= 2000 && dt.getUTCFullYear() <= 2100) {
      return dt.toISOString().slice(0, 10);
    }
  }
  return null;
}

function parseNumericCell(value: string | undefined, isFloat = false): number | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/,/g, "").trim();
  const n = isFloat ? Number.parseFloat(cleaned) : Number.parseInt(cleaned, 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function detectZeppCsvType(
  headers: string[]
): "heartrate" | "activity" | "sleep" | "unknown" {
  const h = headers.map((s) => s.toLowerCase().trim());
  if (h.some((c) => c.includes("heartrate") || c.includes("heart_rate") || c === "hr" || c === "bpm")) {
    return "heartrate";
  }
  if (h.some((c) => c.includes("deepsleeptime") || c.includes("deep_sleep") || c.includes("shallowsleeptime") || c.includes("shallow_sleep"))) {
    return "sleep";
  }
  if (h.some((c) => c === "steps" || c === "step") && h.some((c) => c.includes("distance") || c.includes("calories") || c.includes("calorie"))) {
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

  const headers = parseCsvRow(lines[0]);
  const type = detectZeppCsvType(headers);
  if (type === "unknown") {
    throw new Error(
      "Unrecognized Zepp Life CSV format. Upload HEARTRATE_AUTO.csv, ACTIVITY.csv, or SLEEP.csv exported from Zepp Life."
    );
  }

  const normalizedHeaders = headers.map((h) => h.toLowerCase().trim());
  const colIndex = (candidates: string[], fallbackSubstrings: string[] = []) => {
    for (const c of candidates) {
      const idx = normalizedHeaders.indexOf(c.toLowerCase());
      if (idx !== -1) return idx;
    }
    for (const sub of fallbackSubstrings) {
      const idx = normalizedHeaders.findIndex((h) => h.includes(sub.toLowerCase()));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const recordsMap = new Map<string, ZeppDailyHealthRecord>();

  if (type === "activity") {
    const dateIdx = colIndex(["date", "day", "timestamp", "time"], ["date"]);
    const stepsIdx = colIndex(["steps", "step"], ["step"]);
    const distIdx = colIndex(["distance", "totaldistance", "total_distance", "rundistance"], ["distance"]);
    const calIdx = colIndex(["calories", "calorie", "activecalories", "active_calories"], ["calor"]);

    if (dateIdx === -1) {
      throw new Error("ACTIVITY CSV is missing a date column.");
    }

    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvRow(lines[i]);
      const date = normalizeDate(cols[dateIdx] ?? "");
      if (!date) continue;

      const steps = stepsIdx !== -1 ? parseNumericCell(cols[stepsIdx]) : undefined;
      const dist = distIdx !== -1 ? parseNumericCell(cols[distIdx], true) : undefined;
      const cal = calIdx !== -1 ? parseNumericCell(cols[calIdx]) : undefined;

      const existing = recordsMap.get(date);
      recordsMap.set(date, {
        metricDate: date,
        steps:
          steps !== undefined
            ? (existing?.steps ?? 0) + steps
            : existing?.steps,
        distanceMeters:
          dist !== undefined
            ? (existing?.distanceMeters ?? 0) + dist
            : existing?.distanceMeters,
        activeCalories:
          cal !== undefined
            ? (existing?.activeCalories ?? 0) + cal
            : existing?.activeCalories,
      });
    }
  } else if (type === "sleep") {
    const dateIdx = colIndex(["date", "day", "stop", "timestamp"], ["date"]);
    const deepIdx = colIndex(
      ["deepsleeptime", "deep_sleep_time", "deep_sleep_min", "deep"],
      ["deepsleep", "deep_sleep"]
    );
    const lightIdx = colIndex(
      ["shallowsleeptime", "shallow_sleep_time", "light_sleep_min", "light"],
      ["shallowsleep", "shallow_sleep", "lightsleep", "light_sleep"]
    );
    const wakeIdx = colIndex(
      ["waketime", "wake_time", "awake_min", "awake"],
      ["waketime", "wake_time", "awake"]
    );

    if (dateIdx === -1) {
      throw new Error("SLEEP CSV is missing a date column.");
    }

    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvRow(lines[i]);
      const date = normalizeDate(cols[dateIdx] ?? "");
      if (!date) continue;

      const deep = deepIdx !== -1 ? parseNumericCell(cols[deepIdx]) : undefined;
      const light = lightIdx !== -1 ? parseNumericCell(cols[lightIdx]) : undefined;
      const wake = wakeIdx !== -1 ? parseNumericCell(cols[wakeIdx]) : undefined;

      const existing = recordsMap.get(date);
      recordsMap.set(date, {
        metricDate: date,
        deepSleepMin:
          deep !== undefined
            ? (existing?.deepSleepMin ?? 0) + deep
            : existing?.deepSleepMin,
        lightSleepMin:
          light !== undefined
            ? (existing?.lightSleepMin ?? 0) + light
            : existing?.lightSleepMin,
        awakeMin:
          wake !== undefined
            ? (existing?.awakeMin ?? 0) + wake
            : existing?.awakeMin,
      });
    }
  } else if (type === "heartrate") {
    const dateIdx = colIndex(["date", "timestamp", "time"], ["date", "time"]);
    const hrIdx = colIndex(
      ["heartrate", "heart_rate", "hr", "bpm", "avg_heart_rate", "heartratebpm"],
      ["heartrate", "heart_rate", "bpm"]
    );

    if (dateIdx === -1 || hrIdx === -1) {
      throw new Error("HEARTRATE CSV is missing required date or heartRate columns.");
    }

    const accum = new Map<string, { sum: number; count: number; min: number; max: number }>();

    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvRow(lines[i]);
      const date = normalizeDate(cols[dateIdx] ?? "");
      const bpm = parseNumericCell(cols[hrIdx]);
      if (!date || bpm === undefined || bpm < 30 || bpm > 240) continue;

      const cur = accum.get(date);
      if (!cur) {
        accum.set(date, { sum: bpm, count: 1, min: bpm, max: bpm });
      } else {
        cur.sum += bpm;
        cur.count += 1;
        if (bpm < cur.min) cur.min = bpm;
        if (bpm > cur.max) cur.max = bpm;
      }
    }

    for (const [date, stats] of accum.entries()) {
      recordsMap.set(date, {
        metricDate: date,
        avgHeartRate: Math.round(stats.sum / stats.count),
        minHeartRate: stats.min,
        maxHeartRate: stats.max,
        hrSampleCount: stats.count,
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
