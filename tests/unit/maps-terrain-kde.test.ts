import { describe, expect, it } from "vitest";
import {
  KDE_FLOATS_PER_POINT,
  buildKdePointCloud,
  latToMercY,
  lngToMercX,
} from "@/features/maps/kde-gpu-engine";
import {
  buildSunLightingConfig,
  computeSolarPosition,
  formatDecimalHour,
  solarMinutesToUtcDate,
} from "@/features/maps/solar-terrain";
import {
  AdaptiveRouteIndex,
  SpatialQuadtree,
  computePolylineBounds,
  simplifyPolylineRDP,
  zoomToEpsilonMeters,
} from "@/features/maps/spatial-index";

describe("solar-terrain (NOAA solar math & MapLibre lighting)", () => {
  it("computes high elevation near solar noon on spring equinox at the equator", () => {
    const pos = computeSolarPosition("2026-03-20T12:07:00Z", 0, 0);
    expect(pos.elevationDeg).toBeGreaterThan(85);
    expect(pos.phase).toBe("day");
    expect(pos.daylightFactor).toBe(1);
    expect(pos.sunriseHourUtc).not.toBeNull();
    expect(pos.sunsetHourUtc).not.toBeNull();
  });

  it("computes negative elevation at midnight in Pune (18.52N, 73.85E)", () => {
    // 19:00 UTC ≈ 00:30 IST
    const pos = computeSolarPosition("2026-12-21T19:00:00Z", 18.52, 73.85);
    expect(pos.elevationDeg).toBeLessThan(-20);
    expect(pos.phase).toBe("night");
    expect(pos.daylightFactor).toBe(0);
  });

  it("identifies golden hour lighting shortly before sunset in Pune", () => {
    // ~12:20 UTC ≈ 17:50 IST on Dec 21
    const pos = computeSolarPosition("2026-12-21T12:20:00Z", 18.52, 73.85);
    expect(pos.elevationDeg).toBeGreaterThan(-6);
    expect(pos.elevationDeg).toBeLessThan(15);
    expect(pos.azimuthDeg).toBeGreaterThan(200);
    const cfg = buildSunLightingConfig(pos, 1.6);
    expect(cfg.light.anchor).toBe("map");
    expect(cfg.light.position).toHaveLength(3);
    expect(cfg.sky["sky-color"]).toMatch(/^#[0-9a-f]{6}$/i);
    expect(cfg.hillshade["hillshade-illumination-direction"]).toBeGreaterThanOrEqual(0);
    expect(cfg.hillshade["hillshade-illumination-direction"]).toBeLessThan(360);
  });

  it("round-trips solar time slider minutes into UTC Date and formats decimal hours", () => {
    const baseMs = Date.parse("2026-06-21T06:00:00Z");
    const utcNoon = solarMinutesToUtcDate(baseMs, 12 * 60, 73.8567);
    const pos = computeSolarPosition(utcNoon, 18.5204, 73.8567);
    expect(pos.localSolarHour).toBeCloseTo(12, 0);
    expect(formatDecimalHour(6.5)).toBe("06:30");
    expect(formatDecimalHour(null)).toBe("--:--");
  });
});

describe("spatial-index (Quadtree & iterative RDP simplifier)", () => {
  it("queries viewport-intersecting routes without duplicates even on straddling boxes", () => {
    const tree = new SpatialQuadtree<number>({ minLng: 0, minLat: 0, maxLng: 10, maxLat: 10 }, { capacity: 4 });
    // Add 100 small routes across grid + 5 wide straddling routes
    for (let i = 0; i < 100; i++) {
      const x = (i % 10) + 0.1;
      const y = Math.floor(i / 10) + 0.1;
      const coords: Array<[number, number]> = [
        [x, y],
        [x + 0.2, y + 0.2],
      ];
      tree.insert({ id: `r-${i}`, bounds: computePolylineBounds(coords), coords, data: i });
    }
    for (let s = 0; s < 5; s++) {
      const coords: Array<[number, number]> = [
        [0.5, 4.8 + s * 0.1],
        [9.5, 4.8 + s * 0.1],
      ];
      tree.insert({ id: `s-${s}`, bounds: computePolylineBounds(coords), coords, data: 100 + s });
    }

    const hits = tree.query({ minLng: 0, minLat: 0, maxLng: 2.5, maxLat: 2.5 });
    const ids = hits.map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length); // zero duplicates
    expect(hits.length).toBe(9); // 3x3 grid cells [0..2] x [0..2]
    expect(tree.getStats().nodeCount).toBeGreaterThan(1);
  });

  it("collapses collinear points and preserves sharp corners in meter-space RDP", () => {
    // Straight line east-west with 50 interior vertices
    const straight: Array<[number, number]> = [];
    for (let i = 0; i <= 50; i++) {
      straight.push([73.8 + i * 0.0005, 18.52]);
    }
    const simplifiedStraight = simplifyPolylineRDP(straight, 1);
    expect(simplifiedStraight).toHaveLength(2);
    expect(simplifiedStraight[0]).toEqual(straight[0]);
    expect(simplifiedStraight[1]).toEqual(straight[straight.length - 1]);

    // L-shape with a sharp 90° corner (~110m bend) must keep the corner vertex
    const lShape: Array<[number, number]> = [
      [73.8, 18.52],
      [73.8, 18.5205],
      [73.8, 18.521],
      [73.8005, 18.521],
      [73.801, 18.521],
    ];
    const simplifiedL = simplifyPolylineRDP(lShape, 5);
    expect(simplifiedL).toHaveLength(3);
    expect(simplifiedL[1]).toEqual([73.8, 18.521]);
  });

  it("scales zoom tolerance monotonically and handles large tracks iteratively", () => {
    expect(zoomToEpsilonMeters(10)).toBeGreaterThan(zoomToEpsilonMeters(14));
    expect(zoomToEpsilonMeters(14)).toBeGreaterThan(zoomToEpsilonMeters(18));

    const huge: Array<[number, number]> = [];
    for (let i = 0; i < 6000; i++) {
      huge.push([73.8 + i * 0.00001, 18.52 + Math.sin(i * 0.05) * 0.000005]);
    }
    const out = simplifyPolylineRDP(huge, 2);
    expect(out.length).toBeGreaterThanOrEqual(2);
    expect(out.length).toBeLessThan(huge.length);

    const index = new AdaptiveRouteIndex([
      {
        id: "huge-1",
        bounds: computePolylineBounds(huge),
        coords: huge,
        data: "Huge Route",
      },
    ]);
    const res = index.queryViewport(computePolylineBounds(huge), 13);
    expect(res.stats.visibleRoutes).toBe(1);
    expect(res.stats.reductionPct).toBeGreaterThan(50);
  });
});

describe("kde-gpu-engine (Web Mercator projection & packed Float32 cloud)", () => {
  it("projects equator/prime meridian to (0.5, 0.5) inside [0, 1]", () => {
    expect(lngToMercX(0)).toBeCloseTo(0.5, 6);
    expect(latToMercY(0)).toBeCloseTo(0.5, 6);
    expect(latToMercY(85)).toBeGreaterThan(0);
    expect(latToMercY(-85)).toBeLessThan(1);
  });

  it("packs 6 float32 attributes per point, densifies segments, and respects maxPoints", () => {
    const cloud = buildKdePointCloud(
      [
        {
          coords: [
            [73.85, 18.52],
            [73.852, 18.52], // ~210m -> densified into multiple points
            [73.85, 18.52002], // sharp U-turn reversal -> elevated dwell score
          ],
          avgSpeedMps: 3.6,
          sportType: "running",
        },
        {
          coords: [
            [73.86, 18.53],
            [73.8601, 18.53001],
          ],
          avgSpeedMps: 0.9,
          sportType: "walking",
        },
      ],
      { maxPoints: 500, sampleStepMeters: 20 }
    );

    expect(cloud.count).toBe(cloud.data.length / KDE_FLOATS_PER_POINT);
    expect(cloud.count).toBeGreaterThan(10);
    expect(cloud.count).toBeLessThanOrEqual(500);
    // First running point is fast (pace band 1)
    expect(cloud.data[5]).toBe(1);
    // Ensure all normalized Mercator coordinates are finite and in [0, 1]
    for (let i = 0; i < cloud.count; i++) {
      const b = i * KDE_FLOATS_PER_POINT;
      expect(cloud.data[b]).toBeGreaterThanOrEqual(0);
      expect(cloud.data[b]).toBeLessThanOrEqual(1);
      expect(cloud.data[b + 1]).toBeGreaterThanOrEqual(0);
      expect(cloud.data[b + 1]).toBeLessThanOrEqual(1);
    }

    const capped = buildKdePointCloud(
      [
        {
          coords: [
            [73.85, 18.52],
            [73.86, 18.52],
          ],
          avgSpeedMps: 2,
          sportType: "walking",
        },
      ],
      { maxPoints: 8, sampleStepMeters: 5 }
    );
    expect(capped.count).toBe(8);
  });
});
