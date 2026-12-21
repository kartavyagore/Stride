import { describe, expect, it } from "vitest";
import { buildDeterministicDebrief } from "@/features/ai-coach/debrief";
import {
  computeFitnessFatigueSeries,
  computeGradeAdjustedPace,
  computeHeartRateMetrics,
  getHeartRateZone,
  minettiEnergyCostFactor,
} from "@/features/analytics/sports-science";
import { GpsKalmanFilter } from "@/features/gps/kalman";
import { parseZeppLifeCsv } from "@/features/integrations/zepp-life";
import { parseHeartRateMeasurement } from "@/features/sensors/bluetooth-hr";
import type { GpsPoint } from "@/types/domain";

function pt(seq: number, lat: number, lng: number, ts: number, alt: number | null, hr: number | null): GpsPoint {
  return {
    clientPointId: `p-${seq}`,
    sessionId: "s",
    seq,
    segmentIndex: 0,
    recordedAt: new Date(ts).toISOString(),
    timestampMs: ts,
    lat,
    lng,
    altitudeM: alt,
    accuracyM: 5,
    altitudeAccuracyM: null,
    speedMps: null,
    headingDeg: null,
    heartRate: hr,
    cadence: null,
    isFilteredOut: false,
    filterReason: null,
  };
}

describe("Advanced Health, Sensors & Sports Science Engines", () => {
  it("parses BLE GATT 0x2A37 8-bit heart rate + RR intervals (Mi Band 3 format)", () => {
    // flags=0x16 (sensor contact supported + detected, RR present, uint8 HR), bpm=142, RR=512 (500ms)
    const buf = new Uint8Array([0x16, 142, 0x00, 0x02]).buffer;
    const reading = parseHeartRateMeasurement(new DataView(buf), 1000);
    expect(reading.bpm).toBe(142);
    expect(reading.sensorContact).toBe(true);
    expect(reading.rrIntervalsMs).toEqual([500]);
  });

  it("parses BLE GATT 0x2A37 16-bit heart rate packets", () => {
    const buf = new Uint8Array([0x01, 185, 0x00]).buffer;
    const reading = parseHeartRateMeasurement(new DataView(buf), 2000);
    expect(reading.bpm).toBe(185);
  });

  it("smooths noisy GPS coordinates using 2D Kalman filter", () => {
    const kf = new GpsKalmanFilter(2.5);
    const a = kf.process(37.7749, -122.4194, 5, 0);
    expect(a.lat).toBe(37.7749);
    const noisy = kf.process(37.7765, -122.4194, 30, 1000);
    // Because accuracy is weak (30m), smoothed point stays close to anchor
    expect(noisy.lat).toBeLessThan(37.7755);
  });

  it("computes Minetti metabolic cost factor & Grade-Adjusted Pace", () => {
    expect(minettiEnergyCostFactor(0)).toBeCloseTo(1.0, 2);
    expect(minettiEnergyCostFactor(0.1)).toBeGreaterThan(1.4);

    const pts = [
      pt(0, 37.7749, -122.4194, 0, 10, null),
      pt(1, 37.7758, -122.4194, 35_000, 20, null), // ~100m uphill +10m
      pt(2, 37.7767, -122.4194, 70_000, 30, null),
      pt(3, 37.7776, -122.4194, 105_000, 40, null),
    ];
    const gap = computeGradeAdjustedPace(pts);
    expect(gap).not.toBeNull();
    // Flat-equivalent GAP should be faster (lower sec/km) than raw 350 sec/km uphill pace
    expect(gap!).toBeLessThan(300);
  });

  it("computes HR zones, TRIMP, and CTL/ATL/TSB training load", () => {
    expect(getHeartRateZone(110, 190)).toBe(1);
    expect(getHeartRateZone(145, 190)).toBe(3);
    expect(getHeartRateZone(178, 190)).toBe(5);

    const pts = [
      pt(0, 37.7749, -122.4194, 0, 10, 145),
      pt(1, 37.7758, -122.4194, 40_000, 10, 150),
      pt(2, 37.7767, -122.4194, 80_000, 10, 155),
      pt(3, 37.7776, -122.4194, 120_000, 10, 160),
      pt(4, 37.7785, -122.4194, 160_000, 10, 162),
    ];
    const hr = computeHeartRateMetrics(pts, { maxHr: 190, restingHr: 60 });
    expect(hr).not.toBeNull();
    expect(hr!.trimpLoad).toBeGreaterThan(0);
    expect(hr!.zones.z3 + hr!.zones.z4).toBeGreaterThan(0);

    const load = computeFitnessFatigueSeries([
      {
        startedAt: "2026-06-16T07:00:00Z",
        movingTimeSec: 2400,
        distanceMeters: 7000,
        sportType: "running",
        trimpLoad: 65,
      },
    ], 14, new Date("2026-06-17T12:00:00Z"));
    expect(load.series.length).toBe(14);
    expect(load.currentAtl).toBeGreaterThan(load.currentCtl);
  });

  it("parses Zepp Life (Mi Band 3) ACTIVITY, SLEEP, and HEARTRATE_AUTO CSV exports", () => {
    const activityCsv = `\uFEFFdate,steps,distance,runDistance,calories\n2026-06-16,9420,6800,3200,410\n2026-06-15,6100,4300,0,260`;
    const act = parseZeppLifeCsv(activityCsv);
    expect(act.type).toBe("activity");
    expect(act.records[0].steps).toBe(9420);

    const sleepCsv = `date,deepSleepTime,shallowSleepTime,wakeTime\n2026-06-16,115,310,18`;
    const slp = parseZeppLifeCsv(sleepCsv);
    expect(slp.type).toBe("sleep");
    expect(slp.records[0].deepSleepMin).toBe(115);

    const hrCsv = `date,time,heartRate\n2026-06-16,07:00,62\n2026-06-16,07:30,148\n2026-06-16,08:00,82`;
    const hr = parseZeppLifeCsv(hrCsv);
    expect(hr.type).toBe("heartrate");
    expect(hr.records[0].minHeartRate).toBe(62);
    expect(hr.records[0].maxHeartRate).toBe(148);
  });

  it("generates honest negative-split post-activity debrief", () => {
    const debrief = buildDeterministicDebrief({
      sportType: "running",
      distanceMeters: 4000,
      movingTimeSec: 1200,
      avgPaceSecPerKm: 300,
      splits: [
        { splitNumber: 1, distanceMeters: 1000, elapsedTimeSec: 320, movingTimeSec: 320, avgPaceSecPerKm: 320, avgSpeedMps: 3.12, elevationDeltaM: 0, avgHeartRate: null, startSeq: 0, endSeq: 10 },
        { splitNumber: 2, distanceMeters: 1000, elapsedTimeSec: 310, movingTimeSec: 310, avgPaceSecPerKm: 310, avgSpeedMps: 3.22, elevationDeltaM: 0, avgHeartRate: null, startSeq: 10, endSeq: 20 },
        { splitNumber: 3, distanceMeters: 1000, elapsedTimeSec: 290, movingTimeSec: 290, avgPaceSecPerKm: 290, avgSpeedMps: 3.45, elevationDeltaM: 0, avgHeartRate: null, startSeq: 20, endSeq: 30 },
        { splitNumber: 4, distanceMeters: 1000, elapsedTimeSec: 280, movingTimeSec: 280, avgPaceSecPerKm: 280, avgSpeedMps: 3.57, elevationDeltaM: 0, avgHeartRate: null, startSeq: 30, endSeq: 40 },
      ],
      elevationGainM: 12,
      avgHeartRate: null,
      cardiacDriftPct: null,
      rpe: 7,
      weather: {
        temperatureC: 22,
        apparentTemperatureC: 22,
        humidityPct: 55,
        windSpeedKmh: 8,
        precipitationMm: 0,
        weatherCode: 0,
        condition: "Clear sky",
        usAqi: 38,
        source: "open-meteo",
        fetchedAt: "2026-06-16T07:30:00Z",
      },
      missingDataNotes: [],
    });
    expect(debrief.splitStyle).toBe("negative");
    expect(debrief.environmentNote).toContain("22°C");
  });
});
