import { z } from "zod";

export const sportTypeSchema = z.enum(["running", "walking", "hiking", "cycling"]);
export const visibilitySchema = z.enum(["public", "followers", "private"]);
export const activityStatusSchema = z.enum([
  "recording",
  "completed",
  "interrupted",
  "discarded",
]);
export const unitSystemSchema = z.enum(["km", "mi"]);

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?$/;

export const isoTimestampSchema = z
  .string()
  .min(10)
  .max(40)
  .refine(
    (v) => ISO_TIMESTAMP_RE.test(v) && Number.isFinite(Date.parse(v)),
    "Invalid ISO timestamp."
  );

/**
 * Strictly validates relative redirect targets so payloads like `//evil.com`,
 * `/\evil.com`, or control-char variants can never escape the current origin.
 */
export function sanitizeNextPath(
  raw: string | null | undefined,
  fallback = "/dashboard"
): string {
  if (!raw || typeof raw !== "string") return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    return fallback;
  }
  // Reject ASCII control characters / whitespace tricks
  if (/[\u0000-\u001f\u007f]/.test(raw)) {
    return fallback;
  }
  try {
    const base = "https://stride.invalid";
    const parsed = new URL(raw, base);
    if (parsed.origin !== base) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export const gpsPointInputSchema = z.object({
  clientPointId: z.string().min(1).max(120),
  sessionId: z.string().min(1).max(120),
  seq: z.number().int().min(0).max(500_000),
  segmentIndex: z.number().int().min(0).max(10_000).default(0),
  recordedAt: isoTimestampSchema,
  timestampMs: z.number().finite().positive(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  altitudeM: z.number().finite().min(-500).max(10_000).nullable().optional(),
  accuracyM: z.number().finite().min(0).max(10_000).nullable().optional(),
  altitudeAccuracyM: z.number().finite().min(0).max(10_000).nullable().optional(),
  speedMps: z.number().finite().min(0).max(200).nullable().optional(),
  headingDeg: z.number().finite().min(0).max(360).nullable().optional(),
  heartRate: z.number().int().min(30).max(240).nullable().optional(),
  cadence: z.number().int().min(0).max(300).nullable().optional(),
  isFilteredOut: z.boolean().default(false),
  filterReason: z.string().max(120).nullable().optional(),
});

// Enforced max 250 GPS points per request to respect Vercel serverless payload limits
export const syncPointsBatchSchema = z.object({
  sessionId: z.string().min(1).max(120),
  sportType: sportTypeSchema,
  title: z.string().min(1).max(140).optional(),
  startedAt: isoTimestampSchema,
  points: z.array(gpsPointInputSchema).min(1).max(250),
});

export const finalizeActivitySchema = z.object({
  sessionId: z.string().min(1).max(120),
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(2000).nullable().optional(),
  sportType: sportTypeSchema,
  visibility: visibilitySchema.default("followers"),
  pausedTimeSec: z.number().finite().min(0).max(604_800).default(0),
  wasInterrupted: z.boolean().default(false),
  startedAt: isoTimestampSchema,
  endedAt: isoTimestampSchema.optional(),
  rpe: z.number().int().min(1).max(10).nullable().optional(),
  gearId: z.string().uuid().nullable().optional(),
});

export const readinessCheckinSchema = z.object({
  checkinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sleepHours: z.number().finite().min(0).max(24).nullable().optional(),
  restingHeartRate: z.number().int().min(30).max(140).nullable().optional(),
  mood: z.number().int().min(1).max(5).nullable().optional(),
  soreness: z.number().int().min(1).max(5).nullable().optional(),
  energy: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().trim().max(600).nullable().optional(),
});

export const createGearSchema = z.object({
  name: z.string().trim().min(1).max(120),
  brand: z.string().trim().max(80).nullable().optional(),
  category: z.enum(["shoes", "bike", "other"]).default("shoes"),
  maxDistanceMeters: z.number().finite().positive().max(200_000_000).default(600_000),
  isDefault: z.boolean().default(false),
  notes: z.string().trim().max(500).nullable().optional(),
});

export const updateBeaconSchema = z.object({
  sessionId: z.string().min(1).max(120),
  sportType: sportTypeSchema,
  title: z.string().trim().min(1).max(140).default("Live Activity"),
  lat: z.number().finite().min(-90).max(90).nullable().optional(),
  lng: z.number().finite().min(-180).max(180).nullable().optional(),
  distanceMeters: z.number().finite().min(0).max(5_000_000).default(0),
  elapsedSec: z.number().int().min(0).max(604_800).default(0),
  paceSecPerKm: z.number().finite().positive().max(36_000).nullable().optional(),
  heartRate: z.number().int().min(30).max(240).nullable().optional(),
  trailCoords: z
    .array(
      z.tuple([
        z.number().finite().min(-180).max(180), // lng (GeoJSON order)
        z.number().finite().min(-90).max(90),   // lat (GeoJSON order)
      ])
    )
    .max(500)
    .optional(),
});

export const updateActivitySchema = z
  .object({
    title: z.string().trim().min(1).max(140).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    sportType: sportTypeSchema.optional(),
    visibility: visibilitySchema.optional(),
  })
  .refine(
    (obj) => Object.values(obj).some((v) => v !== undefined),
    "Provide at least one field to update."
  );

export const updateProfileSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(32)
      .regex(/^[a-z0-9_]+$/, "Only lowercase letters, numbers, and underscores are allowed.")
      .optional(),
    displayName: z.string().trim().min(1).max(80).optional(),
    bio: z.string().trim().max(400).nullable().optional(),
    city: z.string().trim().max(80).nullable().optional(),
    country: z.string().trim().max(80).nullable().optional(),
    preferredUnit: unitSystemSchema.optional(),
    maxHeartRate: z.number().int().min(100).max(240).nullable().optional(),
    restingHeartRate: z.number().int().min(30).max(120).nullable().optional(),
    weightKg: z.number().finite().min(25).max(300).nullable().optional(),
    privacyDefault: visibilitySchema.optional(),
    privacyZoneMeters: z.number().int().min(0).max(2000).optional(),
  })
  .refine(
    (obj) => Object.values(obj).some((v) => v !== undefined),
    "Provide at least one field to update."
  )
  .refine(
    (obj) =>
      obj.restingHeartRate == null ||
      obj.maxHeartRate == null ||
      obj.restingHeartRate < obj.maxHeartRate,
    "Resting heart rate must be lower than max heart rate."
  );

export const createCommentSchema = z.object({
  content: z.string().trim().min(1).max(1000),
});

export const createChallengeSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(1000).default(""),
  sportType: sportTypeSchema.nullable().optional(),
  challengeType: z.enum(["distance", "duration", "activities", "elevation"]),
  targetValue: z.number().finite().positive().max(100_000),
  unit: z.string().min(1).max(16),
  startsAt: isoTimestampSchema,
  endsAt: isoTimestampSchema,
  isPublic: z.boolean().default(true),
});

export const passcodeLoginSchema = z.object({
  passcode: z.string().regex(/^\d{4,8}$/, "Passcode must be 4 to 8 digits."),
});
