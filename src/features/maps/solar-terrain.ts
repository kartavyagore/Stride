import type {
  LightSpecification,
  RasterDEMSourceSpecification,
  SkySpecification,
} from "maplibre-gl";

/**
 * AWS Open Data Terrarium elevation tiles (global, free, CORS-enabled, 256×256 PNG).
 * Decoded by MapLibre via: elevation_m = (R * 256 + G + B / 256) - 32768.
 */
export const TERRARIUM_DEM_SOURCE_ID = "stride-terrarium-dem";
export const TERRARIUM_HILLSHADE_LAYER_ID = "stride-terrain-hillshade";

export const TERRARIUM_DEM_SOURCE_SPEC: RasterDEMSourceSpecification = {
  type: "raster-dem",
  tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
  encoding: "terrarium",
  tileSize: 256,
  maxzoom: 15,
  attribution: "Terrain © Mapzen / AWS Open Data Terrarium",
};

export type SolarPhase = "night" | "twilight" | "golden_hour" | "day";

export interface SolarPosition {
  /** Solar altitude angle above horizon in degrees (-90..+90). */
  elevationDeg: number;
  /** Solar azimuth angle clockwise from true North in degrees (0..360). */
  azimuthDeg: number;
  /** Zenith angle from straight overhead in degrees (0..180). */
  zenithDeg: number;
  /** Visual lighting phase derived from elevation angle. */
  phase: SolarPhase;
  /** Smooth 0..1 daylight factor for blending sky/terrain colors. */
  daylightFactor: number;
  /** Approximate local solar time in decimal hours (0..24). */
  localSolarHour: number;
  /** Sunrise time in UTC decimal hours (null during polar night/day). */
  sunriseHourUtc: number | null;
  /** Sunset time in UTC decimal hours (null during polar night/day). */
  sunsetHourUtc: number | null;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normalizeDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function toJulianDay(msUtc: number): number {
  return msUtc / 86_400_000 + 2_440_587.5;
}

/**
 * Computes NOAA-grade solar azimuth and elevation for any UTC timestamp and lat/lng.
 * Accurate to ~0.01° between years 1901 and 2099 without any external API calls.
 */
export function computeSolarPosition(
  timestamp: Date | number | string,
  latDeg: number,
  lngDeg: number
): SolarPosition {
  const ms =
    timestamp instanceof Date
      ? timestamp.getTime()
      : typeof timestamp === "string"
        ? Date.parse(timestamp)
        : timestamp;
  const safeMs = Number.isFinite(ms) ? ms : Date.now();
  const date = new Date(safeMs);
  const lat = clamp(Number.isFinite(latDeg) ? latDeg : 0, -89.9, 89.9);
  const lng = Number.isFinite(lngDeg) ? (((lngDeg + 180) % 360) + 360) % 360 - 180 : 0;

  const jd = toJulianDay(safeMs);
  const jc = (jd - 2_451_545.0) / 36_525.0; // Julian century since J2000.0

  // Geometric mean longitude & anomaly of the Sun (degrees)
  const geomMeanLongSun = normalizeDeg360(280.46646 + jc * (36000.76983 + jc * 0.0003032));
  const geomMeanAnomSun = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const anomRad = geomMeanAnomSun * DEG_TO_RAD;

  // Eccentricity of Earth's orbit
  const eccentEarthOrbit = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);

  // Sun equation of center
  const sunEqCtr =
    Math.sin(anomRad) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * anomRad) * (0.019993 - 0.000101 * jc) +
    Math.sin(3 * anomRad) * 0.000289;

  const sunTrueLong = geomMeanLongSun + sunEqCtr;
  const sunAppLong =
    sunTrueLong - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * jc) * DEG_TO_RAD);

  // Mean & corrected obliquity of the ecliptic
  const meanObliqEcliptic =
    23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliqCorr =
    meanObliqEcliptic + 0.00256 * Math.cos((125.04 - 1934.136 * jc) * DEG_TO_RAD);

  // Solar declination (radians)
  const sinDecl =
    Math.sin(obliqCorr * DEG_TO_RAD) * Math.sin(sunAppLong * DEG_TO_RAD);
  const declRad = Math.asin(clamp(sinDecl, -1, 1));

  // Equation of time (minutes)
  const y = Math.tan((obliqCorr / 2) * DEG_TO_RAD) ** 2;
  const meanLongRad = geomMeanLongSun * DEG_TO_RAD;
  const eqOfTimeMin =
    4 *
    RAD_TO_DEG *
    (y * Math.sin(2 * meanLongRad) -
      2 * eccentEarthOrbit * Math.sin(anomRad) +
      4 * eccentEarthOrbit * y * Math.sin(anomRad) * Math.cos(2 * meanLongRad) -
      0.5 * y * y * Math.sin(4 * meanLongRad) -
      1.25 * eccentEarthOrbit * eccentEarthOrbit * Math.sin(2 * anomRad));

  // True solar time (minutes) & hour angle (degrees)
  const utcMinutes =
    date.getUTCHours() * 60 +
    date.getUTCMinutes() +
    date.getUTCSeconds() / 60 +
    date.getUTCMilliseconds() / 60_000;
  const trueSolarTimeMin = (((utcMinutes + eqOfTimeMin + 4 * lng) % 1440) + 1440) % 1440;
  const hourAngleDeg =
    trueSolarTimeMin / 4 < 0 ? trueSolarTimeMin / 4 + 180 : trueSolarTimeMin / 4 - 180;

  // Solar zenith & uncorrected elevation
  const latRad = lat * DEG_TO_RAD;
  const haRad = hourAngleDeg * DEG_TO_RAD;
  const cosZenith = clamp(
    Math.sin(latRad) * Math.sin(declRad) +
      Math.cos(latRad) * Math.cos(declRad) * Math.cos(haRad),
    -1,
    1
  );
  const zenithDeg = Math.acos(cosZenith) * RAD_TO_DEG;
  const rawElevationDeg = 90 - zenithDeg;

  // Atmospheric refraction correction (Saemundsson / NOAA formula)
  let refractionDeg = 0;
  if (rawElevationDeg > 85) {
    refractionDeg = 0;
  } else if (rawElevationDeg > 5) {
    const t = Math.tan(rawElevationDeg * DEG_TO_RAD);
    refractionDeg = (58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5) / 3600;
  } else if (rawElevationDeg > -0.575) {
    refractionDeg =
      (1735 +
        rawElevationDeg *
          (-518.2 +
            rawElevationDeg * (103.4 + rawElevationDeg * (-12.79 + rawElevationDeg * 0.711)))) /
      3600;
  } else {
    refractionDeg = -20.772 / Math.tan(rawElevationDeg * DEG_TO_RAD) / 3600;
  }
  const elevationDeg = clamp(rawElevationDeg + (Number.isFinite(refractionDeg) ? refractionDeg : 0), -90, 90);

  // Solar azimuth clockwise from true North
  const sinZenith = Math.sin(zenithDeg * DEG_TO_RAD);
  let azimuthDeg = 180;
  if (sinZenith > 1e-6) {
    const cosAz = clamp(
      (Math.sin(latRad) * Math.cos(zenithDeg * DEG_TO_RAD) - Math.sin(declRad)) /
        (Math.cos(latRad) * sinZenith),
      -1,
      1
    );
    const azBase = Math.acos(cosAz) * RAD_TO_DEG;
    azimuthDeg =
      hourAngleDeg > 0 ? normalizeDeg360(azBase + 180) : normalizeDeg360(540 - azBase);
  }

  // Sunrise / sunset UTC decimal hours (sun center at -0.833° for disk radius + refraction)
  const cosHaRise =
    Math.cos(90.833 * DEG_TO_RAD) / (Math.cos(latRad) * Math.cos(declRad)) -
    Math.tan(latRad) * Math.tan(declRad);
  let sunriseHourUtc: number | null = null;
  let sunsetHourUtc: number | null = null;
  if (cosHaRise >= -1 && cosHaRise <= 1) {
    const haRiseDeg = Math.acos(cosHaRise) * RAD_TO_DEG;
    const solarNoonUtcMin = 720 - 4 * lng - eqOfTimeMin;
    sunriseHourUtc = (((solarNoonUtcMin - haRiseDeg * 4) / 60) % 24 + 24) % 24;
    sunsetHourUtc = (((solarNoonUtcMin + haRiseDeg * 4) / 60) % 24 + 24) % 24;
  }

  let phase: SolarPhase = "day";
  if (elevationDeg < -6) phase = "night";
  else if (elevationDeg < 0) phase = "twilight";
  else if (elevationDeg < 12) phase = "golden_hour";

  const daylightFactor = clamp((elevationDeg + 8) / 28, 0, 1);

  return {
    elevationDeg,
    azimuthDeg,
    zenithDeg: clamp(90 - elevationDeg, 0, 180),
    phase,
    daylightFactor,
    localSolarHour: trueSolarTimeMin / 60,
    sunriseHourUtc,
    sunsetHourUtc,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const k = clamp(t, 0, 1);
  const parse = (h: string) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const r = Math.round(lerp(r1, r2, k)).toString(16).padStart(2, "0");
  const g = Math.round(lerp(g1, g2, k)).toString(16).padStart(2, "0");
  const b = Math.round(lerp(b1, b2, k)).toString(16).padStart(2, "0");
  return `#${r}${g}${b}`;
}

export interface SunLightingConfig {
  light: LightSpecification;
  sky: SkySpecification;
  hillshade: {
    "hillshade-illumination-direction": number;
    "hillshade-illumination-anchor": "map";
    "hillshade-exaggeration": number;
    "hillshade-shadow-color": string;
    "hillshade-highlight-color": string;
    "hillshade-accent-color": string;
  };
  terrainExaggeration: number;
  label: string;
}

/**
 * Translates an astronomical SolarPosition into cohesive MapLibre 3D lighting,
 * atmospheric sky/horizon fog, and directional hillshade shadow parameters.
 */
export function buildSunLightingConfig(
  solar: SolarPosition,
  terrainExaggeration = 1.6
): SunLightingConfig {
  const elev = Number.isFinite(solar.elevationDeg) ? clamp(solar.elevationDeg, -90, 90) : 45;
  const azim = Number.isFinite(solar.azimuthDeg) ? normalizeDeg360(solar.azimuthDeg) : 180;
  const safeExag = Number.isFinite(terrainExaggeration) ? clamp(terrainExaggeration, 0, 4) : 1.6;
  // MapLibre light polar angle: 0° = directly overhead, 90° = horizon.
  // Keep moonlight slightly above horizon at night so 3D buildings/ridges keep readable contours.
  const polarDeg =
    elev >= 0
      ? clamp(90 - elev, 8, 86)
      : clamp(68 - Math.abs(elev) * 0.2, 42, 68);
  const lightAzimuth =
    elev >= 0 ? azim : normalizeDeg360(azim + 180);

  let skyColor: string;
  let horizonColor: string;
  let fogColor: string;
  let lightColor: string;
  let shadowColor: string;
  let highlightColor: string;
  let accentColor: string;
  let intensity: number;
  let hillshadeExag: number;
  let label: string;

  if (elev < -6) {
    // Deep night — crisp moonlight blue contours
    skyColor = "#020617";
    horizonColor = "#0f172a";
    fogColor = "#0b1120";
    lightColor = "#93c5fd";
    shadowColor = "#020617";
    highlightColor = "#334155";
    accentColor = "#1e293b";
    intensity = 0.22;
    hillshadeExag = 0.42;
    label = "Night";
  } else if (elev < 0) {
    // Civil twilight (-6..0)
    const t = (elev + 6) / 6;
    skyColor = lerpHex("#0b1120", "#1e3a8a", t);
    horizonColor = lerpHex("#1e293b", "#ea580c", t);
    fogColor = lerpHex("#0f172a", "#431407", t * 0.7);
    lightColor = lerpHex("#93c5fd", "#fb923c", t);
    shadowColor = lerpHex("#020617", "#1e1b4b", t);
    highlightColor = lerpHex("#334155", "#f97316", t * 0.75);
    accentColor = lerpHex("#1e293b", "#4c1d95", t * 0.5);
    intensity = lerp(0.24, 0.48, t);
    hillshadeExag = lerp(0.42, 0.72, t);
    label = "Twilight";
  } else if (elev < 14) {
    // Golden hour (0..14) — dramatic long raking shadows across terrain
    const t = elev / 14;
    skyColor = lerpHex("#1d4ed8", "#38bdf8", t);
    horizonColor = lerpHex("#fb923c", "#fde68a", t);
    fogColor = lerpHex("#7c2d12", "#fef3c7", t * 0.8);
    lightColor = lerpHex("#fdba74", "#fff7ed", t);
    shadowColor = lerpHex("#1e1b4b", "#1e293b", t);
    highlightColor = lerpHex("#fb923c", "#fef08a", t);
    accentColor = lerpHex("#7c2d12", "#475569", t);
    intensity = lerp(0.55, 0.82, t);
    hillshadeExag = lerp(0.85, 0.65, t);
    label = "Golden Hour";
  } else {
    // Clear daylight (14..90)
    const t = clamp((elev - 14) / 50, 0, 1);
    skyColor = lerpHex("#2563eb", "#0284c7", t);
    horizonColor = lerpHex("#bae6fd", "#e0f2fe", t);
    fogColor = lerpHex("#cbd5e1", "#e2e8f0", t);
    lightColor = "#fffbeb";
    shadowColor = "#0f172a";
    highlightColor = "#f8fafc";
    accentColor = "#334155";
    intensity = lerp(0.78, 0.9, t);
    hillshadeExag = lerp(0.65, 0.48, t);
    label = "Daylight";
  }

  return {
    light: {
      anchor: "map",
      position: [1.5, lightAzimuth, polarDeg],
      color: lightColor,
      intensity,
    },
    sky: {
      "sky-color": skyColor,
      "horizon-color": horizonColor,
      "fog-color": fogColor,
      "fog-ground-blend": elev < 0 ? 0.65 : 0.45,
      "horizon-fog-blend": 0.72,
      "sky-horizon-blend": 0.78,
      "atmosphere-blend": elev < -6 ? 0.35 : 0.85,
    },
    hillshade: {
      "hillshade-illumination-direction": lightAzimuth,
      "hillshade-illumination-anchor": "map",
      "hillshade-exaggeration": hillshadeExag,
      "hillshade-shadow-color": shadowColor,
      "hillshade-highlight-color": highlightColor,
      "hillshade-accent-color": accentColor,
    },
    terrainExaggeration: safeExag,
    label,
  };
}

/**
 * Formats decimal hours (0..24) into HH:MM string.
 */
export function formatDecimalHour(hour: number | null): string {
  if (hour === null || !Number.isFinite(hour)) return "--:--";
  const wrapped = ((hour % 24) + 24) % 24;
  const totalMin = Math.round(wrapped * 60) % 1440;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Converts a local-solar-time slider offset (minutes from midnight 0..1439)
 * on the workout's calendar date into a UTC Date at the given longitude.
 */
export function solarMinutesToUtcDate(
  baseTimestampMs: number,
  minutesFromMidnight: number,
  lngDeg: number
): Date {
  const base = new Date(Number.isFinite(baseTimestampMs) ? baseTimestampMs : Date.now());
  const utcMidnightMs = Date.UTC(
    base.getUTCFullYear(),
    base.getUTCMonth(),
    base.getUTCDate()
  );
  // Solar offset relative to UTC: lngDeg * 4 minutes ahead of UTC
  const lngOffsetMin = Number.isFinite(lngDeg) ? lngDeg * 4 : 0;
  const targetUtcMin = minutesFromMidnight - lngOffsetMin;
  return new Date(utcMidnightMs + targetUtcMin * 60_000);
}
