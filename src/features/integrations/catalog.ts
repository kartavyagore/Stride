import type { HealthIntegration } from "@/types/domain";

export const HEALTH_INTEGRATION_CATALOG: Omit<HealthIntegration, "status" | "lastSyncedAt">[] = [
  {
    provider: "fit",
    name: "Garmin FIT (Binary Full Decoder)",
    category: "file_import",
    browserDirectAccess: true,
    description:
      "Full pure-TypeScript binary .FIT decoding powered by @garmin/fitsdk. Extracts GPS coordinates, enhanced altitude, speed, heart rate, and cadence directly on upload.",
    setupRequirements: "Supported immediately — upload any .fit file up to 8 MB.",
  },
  {
    provider: "gpx",
    name: "GPX 1.1 File Import",
    category: "file_import",
    browserDirectAccess: true,
    description:
      "Import standard GPS exchange files exported from Strava, Garmin Connect, Apple Watch apps, Komoot, or Suunto. Preserves elevation, timestamps, and heart rate extensions.",
    setupRequirements: "Supported immediately — upload any .gpx file up to 8 MB.",
  },
  {
    provider: "tcx",
    name: "TCX Training Center XML",
    category: "file_import",
    browserDirectAccess: true,
    description:
      "Import Garmin/Polar/Wahoo TCX workout files including GPS trackpoints, altitude, heart rate BPM, and cadence.",
    setupRequirements: "Supported immediately — upload any .tcx file up to 8 MB.",
  },
  {
    provider: "apple_health",
    name: "Apple Health (HealthKit)",
    category: "native_bridge",
    browserDirectAccess: false,
    description:
      "Browsers cannot directly read Apple HealthKit data. STRIDE AI exposes a secure token-authorized ingestion contract ready for a native iOS/Swift companion app or Health Auto Export.",
    setupRequirements:
      "Requires an iOS companion app with HealthKit authorization or manual GPX export from iPhone.",
  },
  {
    provider: "health_connect",
    name: "Android Health Connect",
    category: "native_bridge",
    browserDirectAccess: false,
    description:
      "Protected Android Health Connect records cannot be accessed from a web browser. Connect via a future native Android/Kotlin companion using OAuth-scoped ingestion.",
    setupRequirements:
      "Requires an Android companion app with Health Connect permissions or manual GPX/TCX upload.",
  },
  {
    provider: "garmin",
    name: "Garmin Connect Cloud",
    category: "cloud_oauth",
    browserDirectAccess: false,
    description:
      "Server-to-server OAuth 1.0a/2.0 webhook sync architecture prepared for Garmin Health API developer credentials.",
    setupRequirements:
      "Configure Garmin Developer Program API keys on the server, or upload exported GPX/TCX files.",
  },
  {
    provider: "fitbit",
    name: "Fitbit Web API",
    category: "cloud_oauth",
    browserDirectAccess: false,
    description:
      "Extensible OAuth 2.0 PKCE connector architecture for importing workouts and heart rate summaries once Fitbit app credentials are registered.",
    setupRequirements:
      "Register a Fitbit OAuth app and set server credentials, or import GPX/TCX files directly.",
  },
];
