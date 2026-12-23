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

export const gpsPointInputSchema = z.object({
  clientPointId: z.string().min(1).max(120),
  sessionId: z.string().min(1).max(120),
  seq: z.number().int().min(0).max(500_000),
  segmentIndex: z.number().int().min(0).max(10_000).default(0),
  recordedAt: z.string().datetime({ offset: true }).or(z.string().min(10).max(40)),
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
  startedAt: z.string().min(10).max(40),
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
  startedAt: z.string().min(10).max(40),
  endedAt: z.string().min(10).max(40).optional(),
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
  distanceMeters: z.number().finite().min(0).default(0),
  elapsedSec: z.number().int().min(0).default(0),
  paceSecPerKm: z.number().finite().positive().nullable().optional(),
  heartRate: z.number().int().min(30).max(240).nullable().optional(),
  trailCoords: z.array(z.tuple([z.number(), z.number()])).max(500).optional(),
});

export const updateActivitySchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  sportType: sportTypeSchema.optional(),
  visibility: visibilitySchema.optional(),
});

export const updateProfileSchema = z.object({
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
});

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
  startsAt: z.string().min(10),
  endsAt: z.string().min(10),
  isPublic: z.boolean().default(true),
});

export const passcodeLoginSchema = z.object({
  passcode: z.string().regex(/^\d{4,8}$/, "Passcode must be 4 to 8 digits."),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(6, "Password must be at least 6 characters."),
});

export const signupSchema = z.object({
  displayName: z.string().trim().min(2, "Enter your name.").max(80),
  email: z.string().trim().email("Enter a valid email address."),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128),
});
