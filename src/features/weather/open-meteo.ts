export interface WeatherSnapshot {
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
}

function wmoCodeToCondition(code: number | null): string {
  if (code === null) return "Unknown";
  if (code === 0) return "Clear sky";
  if (code <= 3) return "Partly cloudy";
  if (code <= 48) return "Foggy";
  if (code <= 57) return "Drizzle";
  if (code <= 67) return "Rain";
  if (code <= 77) return "Snow";
  if (code <= 82) return "Rain showers";
  if (code <= 86) return "Snow showers";
  if (code >= 95) return "Thunderstorm";
  return "Variable";
}

/**
 * Fetches real historical/recent weather & air quality from Open-Meteo (free, no API key).
 * Never throws — returns null if unreachable or offline.
 */
export async function fetchActivityWeather(
  lat: number,
  lng: number,
  startedAtIso: string
): Promise<WeatherSnapshot | null> {
  try {
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return null;
    }

    const dt = new Date(startedAtIso);
    if (Number.isNaN(dt.getTime())) return null;

    // Round to nearest UTC hour rather than flooring (e.g., 10:55 UTC -> 11:00 UTC)
    const roundedMs = Math.round(dt.getTime() / 3_600_000) * 3_600_000;
    const roundedDt = new Date(roundedMs);
    const dateStr = roundedDt.toISOString().slice(0, 10);
    const hourUtc = roundedDt.getUTCHours();
    const ageDays = (Date.now() - dt.getTime()) / 86_400_000;

    // Open-Meteo ERA5 archive lags ~5 days; use forecast endpoint (supports past_days)
    // for activities within the last 7 days to avoid all-null responses.
    const useArchive = ageDays > 7;
    const weatherBase = useArchive
      ? "https://archive-api.open-meteo.com/v1/archive"
      : "https://api.open-meteo.com/v1/forecast";

    const weatherUrl =
      `${weatherBase}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
      `&start_date=${dateStr}&end_date=${dateStr}` +
      `&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,precipitation,weather_code` +
      `&timezone=UTC`;

    const weatherRes = await fetch(weatherUrl, {
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });

    if (!weatherRes.ok) return null;
    const wJson = (await weatherRes.json()) as {
      hourly?: {
        temperature_2m?: Array<number | null>;
        apparent_temperature?: Array<number | null>;
        relative_humidity_2m?: Array<number | null>;
        wind_speed_10m?: Array<number | null>;
        precipitation?: Array<number | null>;
        weather_code?: Array<number | null>;
      };
    };

    const h = wJson.hourly;
    if (!h) return null;

    const temp = h.temperature_2m?.[hourUtc] ?? null;
    const apparent = h.apparent_temperature?.[hourUtc] ?? null;
    const humidity = h.relative_humidity_2m?.[hourUtc] ?? null;
    const wind = h.wind_speed_10m?.[hourUtc] ?? null;
    const precip = h.precipitation?.[hourUtc] ?? null;
    const code = h.weather_code?.[hourUtc] ?? null;

    // Best-effort US AQI (available for recent dates via Open-Meteo Air Quality API)
    let usAqi: number | null = null;
    if (ageDays <= 5) {
      try {
        const aqiUrl =
          `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
          `&start_date=${dateStr}&end_date=${dateStr}&hourly=us_aqi&timezone=UTC`;
        const aqiRes = await fetch(aqiUrl, {
          signal: AbortSignal.timeout(4000),
          cache: "no-store",
        });
        if (aqiRes.ok) {
          const aJson = (await aqiRes.json()) as {
            hourly?: { us_aqi?: Array<number | null> };
          };
          usAqi = aJson.hourly?.us_aqi?.[hourUtc] ?? null;
        }
      } catch {
        // Optional enrichment
      }
    }

    return {
      temperatureC: temp !== null ? Number(temp.toFixed(1)) : null,
      apparentTemperatureC: apparent !== null ? Number(apparent.toFixed(1)) : null,
      humidityPct: humidity !== null ? Math.round(humidity) : null,
      windSpeedKmh: wind !== null ? Number(wind.toFixed(1)) : null,
      precipitationMm: precip !== null ? Number(precip.toFixed(1)) : null,
      weatherCode: code,
      condition: wmoCodeToCondition(code),
      usAqi: usAqi !== null ? Math.round(usAqi) : null,
      source: "open-meteo",
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
