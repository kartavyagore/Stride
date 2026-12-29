import {
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { MissingDataNote } from "@/types/domain";

const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType() {
    return "geography(Point, 4326)";
  },
});

const geographyLineString = customType<{ data: string; driverData: string }>({
  dataType() {
    return "geography(LineString, 4326)";
  },
});

export const sportTypeEnum = pgEnum("sport_type", [
  "running",
  "walking",
  "hiking",
  "cycling",
]);

export const activityStatusEnum = pgEnum("activity_status", [
  "recording",
  "completed",
  "interrupted",
  "discarded",
]);

export const visibilityLevelEnum = pgEnum("visibility_level", [
  "public",
  "followers",
  "private",
]);

export const activitySourceEnum = pgEnum("activity_source", [
  "web_gps",
  "gpx_import",
  "tcx_import",
  "fit_import",
  "apple_health",
  "health_connect",
  "garmin",
  "fitbit",
]);

export const unitSystemEnum = pgEnum("unit_system", ["km", "mi"]);

export const challengeTypeEnum = pgEnum("challenge_type", [
  "distance",
  "duration",
  "activities",
  "elevation",
]);

export const integrationStatusEnum = pgEnum("integration_status", [
  "not_connected",
  "manual_import",
  "connected",
  "error",
]);

export const profiles = pgTable("profiles", {
  id: uuid("id").primaryKey(),
  username: text("username").notNull().unique(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  bio: text("bio"),
  city: text("city"),
  country: text("country"),
  preferredUnit: unitSystemEnum("preferred_unit").notNull().default("km"),
  maxHeartRate: integer("max_heart_rate"),
  restingHeartRate: integer("resting_heart_rate"),
  weightKg: numeric("weight_kg", { precision: 5, scale: 2 }),
  privacyDefault: visibilityLevelEnum("privacy_default").notNull().default("followers"),
  privacyZoneMeters: integer("privacy_zone_meters").notNull().default(200),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const follows = pgTable(
  "follows",
  {
    followerId: uuid("follower_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    followingId: uuid("following_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followingId] }),
    index("idx_follows_following").on(t.followingId),
  ]
);

export const gearItems = pgTable(
  "gear_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    brand: text("brand"),
    category: text("category").notNull().default("shoes"),
    totalDistanceMeters: doublePrecision("total_distance_meters").notNull().default(0),
    maxDistanceMeters: doublePrecision("max_distance_meters").notNull().default(600000),
    isDefault: boolean("is_default").notNull().default(false),
    isRetired: boolean("is_retired").notNull().default(false),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_gear_items_user").on(t.userId, t.isRetired)]
);

export const activities = pgTable(
  "activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    clientSessionId: text("client_session_id").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    sportType: sportTypeEnum("sport_type").notNull(),
    status: activityStatusEnum("status").notNull().default("completed"),
    visibility: visibilityLevelEnum("visibility").notNull().default("followers"),
    source: activitySourceEnum("source").notNull().default("web_gps"),
    externalId: text("external_id"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    elapsedTimeSec: integer("elapsed_time_sec").notNull().default(0),
    movingTimeSec: integer("moving_time_sec").notNull().default(0),
    pausedTimeSec: integer("paused_time_sec").notNull().default(0),
    distanceMeters: doublePrecision("distance_meters").notNull().default(0),
    elevationGainM: doublePrecision("elevation_gain_m").notNull().default(0),
    elevationLossM: doublePrecision("elevation_loss_m").notNull().default(0),
    minAltitudeM: doublePrecision("min_altitude_m"),
    maxAltitudeM: doublePrecision("max_altitude_m"),
    avgSpeedMps: doublePrecision("avg_speed_mps").notNull().default(0),
    maxSpeedMps: doublePrecision("max_speed_mps").notNull().default(0),
    avgPaceSecPerKm: doublePrecision("avg_pace_sec_per_km"),
    bestPaceSecPerKm: doublePrecision("best_pace_sec_per_km"),
    avgHeartRate: integer("avg_heart_rate"),
    maxHeartRate: integer("max_heart_rate"),
    estimatedCalories: integer("estimated_calories"),
    routeGeom: geographyLineString("route_geom"),
    startPoint: geographyPoint("start_point"),
    endPoint: geographyPoint("end_point"),
    summaryPolyline: text("summary_polyline"),
    pointCount: integer("point_count").notNull().default(0),
    filteredPointCount: integer("filtered_point_count").notNull().default(0),
    gpsQualityScore: integer("gps_quality_score"),
    missingDataNotes: jsonb("missing_data_notes")
      .$type<MissingDataNote[]>()
      .notNull()
      .default([]),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    // Columns added in migration 0002
    rpe: integer("rpe"),
    gearId: uuid("gear_id").references(() => gearItems.id, { onDelete: "set null" }),
    weatherData: jsonb("weather_data").$type<Record<string, unknown> | null>(),
    aiDebrief: jsonb("ai_debrief").$type<Record<string, unknown> | null>(),
    gnssIntegrity: jsonb("gnss_integrity").$type<Record<string, unknown> | null>(),
    zkProof: jsonb("zk_proof").$type<Record<string, unknown> | null>(),
    odeSummary: jsonb("ode_summary").$type<Record<string, unknown> | null>(),
    lyapunovScore: doublePrecision("lyapunov_score"),
    gradeAdjustedPaceSecPerKm: doublePrecision("grade_adjusted_pace_sec_per_km"),
    trimpLoad: doublePrecision("trimp_load"),
    hrZoneSeconds: jsonb("hr_zone_seconds").$type<Record<string, number> | null>(),
    aerobicEfficiency: doublePrecision("aerobic_efficiency"),
    cardiacDriftPct: doublePrecision("cardiac_drift_pct"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("activities_user_client_session_uniq").on(t.userId, t.clientSessionId),
    index("idx_activities_user_started").on(t.userId, t.startedAt),
    index("idx_activities_sport_started").on(t.sportType, t.startedAt),
    index("idx_activities_visibility_started").on(t.visibility, t.startedAt),
    index("idx_activities_gear_id").on(t.gearId),
  ]
);

export const activityPoints = pgTable(
  "activity_points",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    clientPointId: text("client_point_id").notNull(),
    seq: integer("seq").notNull(),
    segmentIndex: integer("segment_index").notNull().default(0),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    geom: geographyPoint("geom"),
    altitudeM: doublePrecision("altitude_m"),
    accuracyM: doublePrecision("accuracy_m"),
    altitudeAccuracyM: doublePrecision("altitude_accuracy_m"),
    speedMps: doublePrecision("speed_mps"),
    headingDeg: doublePrecision("heading_deg"),
    heartRate: integer("heart_rate"),
    cadence: integer("cadence"),
    isFilteredOut: boolean("is_filtered_out").notNull().default(false),
    filterReason: text("filter_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("activity_points_dedup_uniq").on(t.activityId, t.clientPointId),
    index("idx_activity_points_activity_seq").on(t.activityId, t.seq),
  ]
);

export const activitySplits = pgTable(
  "activity_splits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    splitNumber: integer("split_number").notNull(),
    distanceMeters: doublePrecision("distance_meters").notNull(),
    elapsedTimeSec: doublePrecision("elapsed_time_sec").notNull(),
    movingTimeSec: doublePrecision("moving_time_sec").notNull(),
    avgPaceSecPerKm: doublePrecision("avg_pace_sec_per_km"),
    avgSpeedMps: doublePrecision("avg_speed_mps"),
    elevationDeltaM: doublePrecision("elevation_delta_m").notNull().default(0),
    avgHeartRate: integer("avg_heart_rate"),
    startSeq: integer("start_seq").notNull().default(0),
    endSeq: integer("end_seq").notNull().default(0),
  },
  (t) => [
    uniqueIndex("activity_splits_uniq").on(t.activityId, t.splitNumber),
    index("idx_activity_splits_activity").on(t.activityId, t.splitNumber),
  ]
);

export const personalRecords = pgTable(
  "personal_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    activityId: uuid("activity_id").references(() => activities.id, {
      onDelete: "set null",
    }),
    sportType: sportTypeEnum("sport_type").notNull(),
    recordType: text("record_type").notNull(),
    valueNumeric: doublePrecision("value_numeric").notNull(),
    unit: text("unit").notNull(),
    achievedAt: timestamp("achieved_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("personal_records_uniq").on(t.userId, t.sportType, t.recordType),
    index("idx_personal_records_user").on(t.userId, t.sportType),
  ]
);

export const activityLikes = pgTable(
  "activity_likes",
  {
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.activityId, t.userId] })]
);

export const activityComments = pgTable(
  "activity_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => activities.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_activity_comments_activity").on(t.activityId, t.createdAt)]
);

export const challenges = pgTable("challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  creatorId: uuid("creator_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  sportType: sportTypeEnum("sport_type"),
  challengeType: challengeTypeEnum("challenge_type").notNull(),
  targetValue: doublePrecision("target_value").notNull(),
  unit: text("unit").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  isPublic: boolean("is_public").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const challengeParticipants = pgTable(
  "challenge_participants",
  {
    challengeId: uuid("challenge_id")
      .notNull()
      .references(() => challenges.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    progressValue: doublePrecision("progress_value").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.challengeId, t.userId] })]
);

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    activityId: uuid("activity_id").references(() => activities.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull().default("New Coaching Session"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ai_conversations_user").on(t.userId, t.updatedAt)]
);

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull().default(""),
    parts: jsonb("parts").$type<unknown[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_ai_messages_conversation").on(t.conversationId, t.createdAt)]
);

export const healthIntegrations = pgTable(
  "health_integrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    status: integrationStatusEnum("status").notNull().default("not_connected"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("health_integrations_uniq").on(t.userId, t.provider)]
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    bucketKey: text("bucket_key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    requestCount: integer("request_count").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.bucketKey, t.windowStart] })]
);

export const dataExports = pgTable("data_exports", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("completed"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const readinessCheckins = pgTable(
  "readiness_checkins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    checkinDate: date("checkin_date").notNull(),
    sleepHours: numeric("sleep_hours", { precision: 4, scale: 2 }),
    restingHeartRate: integer("resting_heart_rate"),
    mood: integer("mood"),
    soreness: integer("soreness"),
    energy: integer("energy"),
    notes: text("notes"),
    source: text("source").notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("readiness_user_date_uniq").on(t.userId, t.checkinDate),
    index("idx_readiness_user_date").on(t.userId, t.checkinDate),
  ]
);

export const healthMetricsDaily = pgTable(
  "health_metrics_daily",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    metricDate: date("metric_date").notNull(),
    steps: integer("steps"),
    distanceMeters: doublePrecision("distance_meters"),
    activeCalories: integer("active_calories"),
    avgHeartRate: integer("avg_heart_rate"),
    minHeartRate: integer("min_heart_rate"),
    maxHeartRate: integer("max_heart_rate"),
    deepSleepMin: integer("deep_sleep_min"),
    lightSleepMin: integer("light_sleep_min"),
    awakeMin: integer("awake_min"),
    source: text("source").notNull().default("zepp_life"),
    rawMeta: jsonb("raw_meta").$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("health_metrics_user_date_uniq").on(t.userId, t.metricDate),
    index("idx_health_metrics_user_date").on(t.userId, t.metricDate),
  ]
);

export const liveBeacons = pgTable(
  "live_beacons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    sessionId: text("session_id").notNull(),
    sportType: sportTypeEnum("sport_type").notNull(),
    title: text("title").notNull().default("Live Activity"),
    isActive: boolean("is_active").notNull().default(true),
    lastLat: doublePrecision("last_lat"),
    lastLng: doublePrecision("last_lng"),
    lastDistanceMeters: doublePrecision("last_distance_meters").notNull().default(0),
    lastElapsedSec: integer("last_elapsed_sec").notNull().default(0),
    lastPaceSecPerKm: doublePrecision("last_pace_sec_per_km"),
    lastHeartRate: integer("last_heart_rate"),
    trailCoords: jsonb("trail_coords").$type<Array<[number, number]>>().notNull().default([]),
    lastUpdatedAt: timestamp("last_updated_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("idx_live_beacons_user_session_uniq").on(t.userId, t.sessionId),
    index("idx_live_beacons_token").on(t.token),
    index("idx_live_beacons_user").on(t.userId, t.isActive),
  ]
);

// Tables added in migration 0003
export const savedRoutes = pgTable(
  "saved_routes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    sportType: sportTypeEnum("sport_type").notNull().default("running"),
    source: text("source").notNull().default("drawn"),
    distanceMeters: doublePrecision("distance_meters").notNull().default(0),
    estimatedDurationSec: integer("estimated_duration_sec").notNull().default(0),
    waypoints: jsonb("waypoints")
      .$type<Array<{ lat: number; lng: number; label?: string }>>()
      .notNull()
      .default([]),
    geometry: jsonb("geometry").$type<Array<[number, number]>>().notNull().default([]),
    summaryPolyline: text("summary_polyline"),
    turnNotes: jsonb("turn_notes")
      .$type<Array<{ instruction: string; distanceMeters: number }>>()
      .notNull()
      .default([]),
    isPublic: boolean("is_public").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("idx_saved_routes_user").on(t.userId, t.createdAt),
    index("idx_saved_routes_public").on(t.isPublic, t.createdAt),
  ]
);

export const userGoals = pgTable(
  "user_goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    sportType: sportTypeEnum("sport_type"),
    goalType: text("goal_type").notNull(),
    period: text("period").notNull(),
    targetValue: doublePrecision("target_value").notNull(),
    unit: text("unit").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_user_goals_user").on(t.userId, t.isActive)]
);

export const emergencyContacts = pgTable(
  "emergency_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    relationship: text("relationship"),
    isPrimary: boolean("is_primary").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_emergency_contacts_user").on(t.userId)]
);

export const passkeys = pgTable(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull().unique(),
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull().default(0),
    deviceType: text("device_type").notNull().default("singleDevice"),
    backedUp: boolean("backed_up").notNull().default(false),
    transports: text("transports").array().notNull().default([]),
    label: text("label").notNull().default("Passkey"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("idx_passkeys_user").on(t.userId, t.createdAt)]
);

export const webauthnChallenges = pgTable(
  "webauthn_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    challenge: text("challenge").notNull().unique(),
    purpose: text("purpose").notNull(),
    userId: uuid("user_id").references(() => profiles.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("idx_webauthn_challenges_exp").on(t.expiresAt)]
);

export const trustedDevices = pgTable(
  "trusted_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label").notNull().default("Trusted Device"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [index("idx_trusted_devices_user_active").on(t.userId, t.revokedAt, t.expiresAt)]
);

export const aiActionAudit = pgTable(
  "ai_action_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id"),
    toolName: text("tool_name").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    summary: text("summary").notNull(),
    previousState: jsonb("previous_state").$type<Record<string, unknown> | null>(),
    nextState: jsonb("next_state").$type<Record<string, unknown> | null>(),
    confirmed: boolean("confirmed").notNull().default(true),
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_action_audit_user_created_idx").on(t.userId, t.createdAt)]
);
