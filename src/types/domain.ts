export type SportType = "running" | "walking" | "hiking" | "cycling";
export type ActivityStatus = "recording" | "completed" | "interrupted" | "discarded";
export type VisibilityLevel = "public" | "followers" | "private";
export type ActivitySource =
  | "web_gps"
  | "gpx_import"
  | "tcx_import"
  | "fit_import"
  | "apple_health"
  | "health_connect"
  | "garmin"
  | "fitbit";
export type UnitSystem = "km" | "mi";
export type ChallengeType = "distance" | "duration" | "activities" | "elevation";
export type MetricProvenance = "measured" | "calculated" | "estimated";

export interface Profile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  city: string | null;
  country: string | null;
  preferredUnit: UnitSystem;
  maxHeartRate: number | null;
  restingHeartRate: number | null;
  weightKg: number | null;
  privacyDefault: VisibilityLevel;
  privacyZoneMeters: number;
  createdAt: string;
  updatedAt: string;
}

export interface GpsPoint {
  clientPointId: string;
  sessionId: string;
  seq: number;
  segmentIndex: number;
  recordedAt: string; // ISO 8601
  timestampMs: number;
  lat: number;
  lng: number;
  rawLat?: number | null;
  rawLng?: number | null;
  altitudeM: number | null;
  accuracyM: number | null;
  altitudeAccuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  heartRate: number | null;
  cadence: number | null;
  isFilteredOut: boolean;
  filterReason: string | null;
  synced?: boolean;
}

export interface ActivitySplit {
  splitNumber: number;
  distanceMeters: number;
  elapsedTimeSec: number;
  movingTimeSec: number;
  avgPaceSecPerKm: number | null;
  avgSpeedMps: number | null;
  elevationDeltaM: number;
  avgHeartRate: number | null;
  startSeq: number;
  endSeq: number;
}

export interface MissingDataNote {
  code:
    | "no_altitude"
    | "partial_altitude"
    | "no_heart_rate"
    | "no_speed_sensor"
    | "gps_gaps"
    | "high_filter_ratio"
    | "interrupted_session"
    | "poor_accuracy"
    | "short_activity"
    | "estimated_calories";
  severity: "info" | "warning";
  message: string;
}

export interface JournalPhotoPin {
  id: string;
  url: string;
  storagePath: string | null;
  caption: string | null;
  lat: number | null;
  lng: number | null;
  takenAt: string;
  paceSecPerKm: number | null;
  elevationM: number | null;
  weatherLabel: string | null;
}

export interface VoiceDiaryNote {
  id: string;
  transcript: string;
  mood: "great" | "good" | "okay" | "tired" | "sore" | null;
  tags: string[];
  durationSec: number;
  createdAt: string;
}

export interface ActivitySummary {
  id: string;
  userId: string;
  clientSessionId: string;
  title: string;
  description: string | null;
  sportType: SportType;
  status: ActivityStatus;
  visibility: VisibilityLevel;
  source: ActivitySource;
  startedAt: string;
  endedAt: string | null;
  elapsedTimeSec: number;
  movingTimeSec: number;
  pausedTimeSec: number;
  distanceMeters: number;
  elevationGainM: number;
  elevationLossM: number;
  minAltitudeM: number | null;
  maxAltitudeM: number | null;
  avgSpeedMps: number;
  maxSpeedMps: number;
  avgPaceSecPerKm: number | null;
  bestPaceSecPerKm: number | null;
  avgHeartRate: number | null;
  maxHeartRate: number | null;
  estimatedCalories: number | null;
  summaryPolyline: string | null;
  pointCount: number;
  filteredPointCount: number;
  gpsQualityScore: number | null;
  missingDataNotes: MissingDataNote[];
  createdAt: string;
  updatedAt: string;
  // Social metadata when loaded for feeds
  author?: Pick<Profile, "id" | "username" | "displayName" | "avatarUrl">;
  likeCount?: number;
  commentCount?: number;
  likedByMe?: boolean;
  privacyTrimmed?: boolean;
  // Extended sports science & health enrichment
  rpe?: number | null;
  gearId?: string | null;
  weatherData?: {
    temperatureC: number | null;
    apparentTemperatureC: number | null;
    humidityPct: number | null;
    windSpeedKmh: number | null;
    precipitationMm: number | null;
    weatherCode: number | null;
    condition: string;
    usAqi: number | null;
    source: "open-meteo";
    fetchedAt: string;
  } | null;
  aiDebrief?: {
    headline: string;
    pacingAssessment: string;
    splitStyle: "negative" | "even" | "positive" | "single";
    environmentNote: string | null;
    recoveryAdvice: string;
    caveats: string[];
    generatedAt: string;
    provenance: "calculated_and_estimated";
    gpsEnrichment?: {
      rawDistanceMeters: number;
      mapMatchedDistanceMeters: number | null;
      mapMatchedProvider: "osrm" | null;
      mapMatchedConfidence: number | null;
      rawElevationGainM: number;
      rawElevationLossM: number;
      demElevationGainM: number | null;
      demElevationLossM: number | null;
      demMinAltitudeM: number | null;
      demMaxAltitudeM: number | null;
      demProvider: "open-meteo" | null;
      gapBreakCount: number;
    } | null;
    journalPhotos?: JournalPhotoPin[];
    voiceNotes?: VoiceDiaryNote[];
  } | null;
  gradeAdjustedPaceSecPerKm?: number | null;
  trimpLoad?: number | null;
  hrZoneSeconds?: { z1: number; z2: number; z3: number; z4: number; z5: number } | null;
  aerobicEfficiency?: number | null;
  cardiacDriftPct?: number | null;
}

export interface ActivityDetail extends ActivitySummary {
  points: GpsPoint[];
  splits: ActivitySplit[];
  comments?: ActivityComment[];
}

export interface ActivityComment {
  id: string;
  activityId: string;
  userId: string;
  content: string;
  createdAt: string;
  author: Pick<Profile, "id" | "username" | "displayName" | "avatarUrl">;
}

export interface PersonalRecord {
  id: string;
  userId: string;
  activityId: string | null;
  sportType: SportType;
  recordType:
    | "fastest_1km"
    | "fastest_5km"
    | "fastest_10km"
    | "fastest_half_marathon"
    | "fastest_marathon"
    | "longest_distance"
    | "longest_duration"
    | "highest_elevation_gain"
    | "fastest_avg_pace";
  valueNumeric: number;
  unit: string;
  achievedAt: string;
}

export interface Challenge {
  id: string;
  creatorId: string;
  title: string;
  description: string;
  sportType: SportType | null;
  challengeType: ChallengeType;
  targetValue: number;
  unit: string;
  startsAt: string;
  endsAt: string;
  isPublic: boolean;
  participantCount: number;
  myProgress: number | null;
  joined: boolean;
}

export interface HealthIntegration {
  provider:
    | "apple_health"
    | "health_connect"
    | "garmin"
    | "fitbit"
    | "gpx"
    | "tcx"
    | "fit";
  name: string;
  category: "file_import" | "native_bridge" | "cloud_oauth";
  status: "not_connected" | "manual_import" | "connected" | "error";
  lastSyncedAt: string | null;
  browserDirectAccess: boolean;
  description: string;
  setupRequirements: string;
}

export interface AnalyticsPeriodSummary {
  period: string;
  label: string;
  totalDistanceMeters: number;
  totalDurationSec: number;
  totalMovingTimeSec: number;
  totalElevationGainM: number;
  activityCount: number;
  avgPaceSecPerKm: number | null;
  bySport: Record<
    SportType,
    {
      count: number;
      distanceMeters: number;
      durationSec: number;
      avgPaceSecPerKm: number | null;
    }
  >;
}

export interface TrackingSessionSnapshot {
  sessionId: string;
  sportType: SportType;
  status: "recording" | "paused" | "interrupted" | "finishing";
  startedAtMs: number;
  lastActiveAtMs: number;
  accumulatedPausedMs: number;
  pauseStartedAtMs: number | null;
  currentSegmentIndex: number;
  nextSeq: number;
  pointCount: number;
  acceptedPointCount: number;
  filteredPointCount: number;
  unsyncedPointCount: number;
  distanceMeters: number;
  movingTimeSec: number;
  elapsedTimeSec: number;
  elevationGainM: number;
  interruptionEvents: Array<{
    atMs: number;
    reason: "visibility_hidden" | "gps_timeout" | "gps_unavailable" | "page_reload";
    gapDurationSec?: number;
  }>;
  lastAccuracyM: number | null;
  lastLat: number | null;
  lastLng: number | null;
  title?: string;
}
