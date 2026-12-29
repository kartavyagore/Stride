/**
 * Client-Side Spatial Quadtree + Adaptive Ramer–Douglas–Peucker (RDP) Polyline Simplifier.
 * Pure TypeScript, zero external dependencies, stack-safe iterative RDP in cosine-latitude meter space.
 */

export interface GeoBounds {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface SpatialRouteEntry<T = unknown> {
  id: string;
  bounds: GeoBounds;
  /** Raw [lng, lat] vertices. */
  coords: Array<[number, number]>;
  data: T;
}

export interface QuadtreeStats {
  itemCount: number;
  nodeCount: number;
  maxDepthReached: number;
}

export interface AdaptiveQueryResult<T = unknown> {
  entries: Array<{
    entry: SpatialRouteEntry<T>;
    simplifiedCoords: Array<[number, number]>;
  }>;
  stats: {
    totalRoutes: number;
    visibleRoutes: number;
    rawVertices: number;
    simplifiedVertices: number;
    reductionPct: number;
    epsilonMeters: number;
    queryTimeMs: number;
    nodeCount: number;
    maxDepth: number;
  };
}

const EARTH_METERS_PER_DEG_LAT = 111_320;
const DEG_TO_RAD = Math.PI / 180;

export function boundsIntersect(a: GeoBounds, b: GeoBounds): boolean {
  return (
    a.minLng <= b.maxLng &&
    a.maxLng >= b.minLng &&
    a.minLat <= b.maxLat &&
    a.maxLat >= b.minLat
  );
}

export function boundsContains(outer: GeoBounds, inner: GeoBounds): boolean {
  return (
    inner.minLng >= outer.minLng &&
    inner.maxLng <= outer.maxLng &&
    inner.minLat >= outer.minLat &&
    inner.maxLat <= outer.maxLat
  );
}

export function computePolylineBounds(coords: Array<[number, number]>): GeoBounds {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  for (let i = 0; i < coords.length; i++) {
    const lng = coords[i][0];
    const lat = coords[i][1];
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }

  if (!Number.isFinite(minLng)) {
    return { minLng: 0, minLat: 0, maxLng: 0, maxLat: 0 };
  }
  return { minLng, minLat, maxLng, maxLat };
}

export function expandBounds(bounds: GeoBounds, padFraction = 0.08): GeoBounds {
  const w = Math.max(0.001, bounds.maxLng - bounds.minLng);
  const h = Math.max(0.001, bounds.maxLat - bounds.minLat);
  return {
    minLng: bounds.minLng - w * padFraction,
    maxLng: bounds.maxLng + w * padFraction,
    minLat: bounds.minLat - h * padFraction,
    maxLat: bounds.maxLat + h * padFraction,
  };
}

class QuadNode<T> {
  bounds: GeoBounds;
  depth: number;
  items: SpatialRouteEntry<T>[] = [];
  children: [QuadNode<T>, QuadNode<T>, QuadNode<T>, QuadNode<T>] | null = null;

  constructor(bounds: GeoBounds, depth: number) {
    this.bounds = bounds;
    this.depth = depth;
  }
}

/**
 * Spatial Quadtree storing axis-aligned route bounding boxes.
 * Items that straddle a split line remain at the parent node so queries never emit duplicates.
 */
export class SpatialQuadtree<T = unknown> {
  private root: QuadNode<T>;
  private readonly capacity: number;
  private readonly maxDepth: number;
  private itemCount = 0;
  private nodeCount = 1;
  private maxDepthReached = 0;

  constructor(bounds: GeoBounds, options: { capacity?: number; maxDepth?: number } = {}) {
    this.root = new QuadNode<T>(expandBounds(bounds, 0.02), 0);
    this.capacity = Math.max(2, options.capacity ?? 8);
    this.maxDepth = Math.max(2, options.maxDepth ?? 12);
  }

  insert(entry: SpatialRouteEntry<T>): void {
    this.insertInto(this.root, entry);
    this.itemCount++;
  }

  private subdivide(node: QuadNode<T>): void {
    const { minLng, minLat, maxLng, maxLat } = node.bounds;
    const midLng = (minLng + maxLng) * 0.5;
    const midLat = (minLat + maxLat) * 0.5;
    const d = node.depth + 1;

    node.children = [
      new QuadNode<T>({ minLng, minLat: midLat, maxLng: midLng, maxLat }, d), // NW
      new QuadNode<T>({ minLng: midLng, minLat: midLat, maxLng, maxLat }, d), // NE
      new QuadNode<T>({ minLng, minLat, maxLng: midLng, maxLat: midLat }, d), // SW
      new QuadNode<T>({ minLng: midLng, minLat, maxLng, maxLat: midLat }, d), // SE
    ];
    this.nodeCount += 4;
    if (d > this.maxDepthReached) this.maxDepthReached = d;

    // Push existing items down only if they fit completely inside a single child
    const kept: SpatialRouteEntry<T>[] = [];
    for (const item of node.items) {
      let placed = false;
      for (let i = 0; i < 4; i++) {
        if (boundsContains(node.children[i].bounds, item.bounds)) {
          this.insertInto(node.children[i], item);
          placed = true;
          break;
        }
      }
      if (!placed) kept.push(item);
    }
    node.items = kept;
  }

  private insertInto(node: QuadNode<T>, entry: SpatialRouteEntry<T>): void {
    if (!node.children) {
      node.items.push(entry);
      if (node.items.length > this.capacity && node.depth < this.maxDepth) {
        this.subdivide(node);
      }
      return;
    }

    for (let i = 0; i < 4; i++) {
      if (boundsContains(node.children[i].bounds, entry.bounds)) {
        this.insertInto(node.children[i], entry);
        return;
      }
    }
    // Straddling box stays in this node
    node.items.push(entry);
  }

  query(viewport: GeoBounds): SpatialRouteEntry<T>[] {
    const out: SpatialRouteEntry<T>[] = [];
    const stack: QuadNode<T>[] = [this.root];

    while (stack.length > 0) {
      const node = stack.pop()!;
      if (!boundsIntersect(node.bounds, viewport)) continue;

      for (let i = 0; i < node.items.length; i++) {
        const item = node.items[i];
        if (boundsIntersect(item.bounds, viewport)) {
          out.push(item);
        }
      }

      if (node.children) {
        for (let i = 0; i < 4; i++) {
          if (boundsIntersect(node.children[i].bounds, viewport)) {
            stack.push(node.children[i]);
          }
        }
      }
    }

    return out;
  }

  getStats(): QuadtreeStats {
    return {
      itemCount: this.itemCount,
      nodeCount: this.nodeCount,
      maxDepthReached: this.maxDepthReached,
    };
  }
}

/**
 * Perpendicular distance in meters from point P to segment AB using cosine-latitude scaling.
 */
function perpendicularDistanceMeters(
  pLng: number,
  pLat: number,
  aLng: number,
  aLat: number,
  bLng: number,
  bLat: number,
  cosLat: number
): number {
  const px = (pLng - aLng) * EARTH_METERS_PER_DEG_LAT * cosLat;
  const py = (pLat - aLat) * EARTH_METERS_PER_DEG_LAT;
  const bx = (bLng - aLng) * EARTH_METERS_PER_DEG_LAT * cosLat;
  const by = (bLat - aLat) * EARTH_METERS_PER_DEG_LAT;

  const segLenSq = bx * bx + by * by;
  if (segLenSq < 1e-9) {
    return Math.hypot(px, py);
  }
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / segLenSq));
  return Math.hypot(px - bx * t, py - by * t);
}

/**
 * Iterative (stack-safe) Ramer–Douglas–Peucker polyline simplifier in meter space.
 * Always keeps endpoints and returns a fresh array of simplified [lng, lat] vertices.
 */
export function simplifyPolylineRDP(
  coords: Array<[number, number]>,
  epsilonMeters: number
): Array<[number, number]> {
  const finiteCoords = coords.filter(
    (c) => Number.isFinite(c[0]) && Number.isFinite(c[1])
  );
  const n = finiteCoords.length;
  if (n <= 2 || !Number.isFinite(epsilonMeters) || epsilonMeters <= 0) {
    return finiteCoords;
  }

  // Average latitude for cosine-scaled equirectangular projection
  let latSum = 0;
  for (let i = 0; i < n; i++) latSum += finiteCoords[i][1];
  const cosLat = Math.max(0.05, Math.cos((latSum / n) * DEG_TO_RAD));

  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  // Explicit stack of [startIdx, endIdx]
  const stack: number[] = [0, n - 1];

  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    if (end - start <= 1) continue;

    const aLng = finiteCoords[start][0];
    const aLat = finiteCoords[start][1];
    const bLng = finiteCoords[end][0];
    const bLat = finiteCoords[end][1];

    let maxDist = -1;
    let maxIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistanceMeters(
        finiteCoords[i][0],
        finiteCoords[i][1],
        aLng,
        aLat,
        bLng,
        bLat,
        cosLat
      );
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }

    if (maxDist > epsilonMeters && maxIdx > start && maxIdx < end) {
      keep[maxIdx] = 1;
      stack.push(start, maxIdx);
      stack.push(maxIdx, end);
    }
  }

  const out: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(finiteCoords[i]);
  }
  return out;
}

/**
 * Computes Web Mercator zoom-adaptive RDP tolerance (meters) so visual error stays sub-pixel.
 */
export function zoomToEpsilonMeters(zoom: number, latDeg = 18.5, targetPx = 1.25): number {
  const safeZoom = Math.max(0, Math.min(22, Number.isFinite(zoom) ? zoom : 12));
  const cosLat = Math.max(0.1, Math.cos(latDeg * DEG_TO_RAD));
  // 512 px tile standard for MapLibre GL JS (or 78271.5 m/px at zoom 0)
  const metersPerPixel = (78_271.51696 * cosLat) / 2 ** safeZoom;
  return Math.max(0.4, Math.min(180, metersPerPixel * targetPx));
}

/**
 * Combines a SpatialQuadtree with a quantized zoom-level RDP LOD cache.
 * Repeated pans at the same zoom level perform zero RDP recomputation.
 */
export class AdaptiveRouteIndex<T = unknown> {
  private readonly tree: SpatialQuadtree<T>;
  private readonly totalRoutes: number;
  private readonly lodCache = new Map<string, Array<[number, number]>>();
  private readonly worldLat: number;

  constructor(entries: SpatialRouteEntry<T>[]) {
    this.totalRoutes = entries.length;
    if (entries.length === 0) {
      this.tree = new SpatialQuadtree<T>({ minLng: -180, minLat: -85, maxLng: 180, maxLat: 85 });
      this.worldLat = 0;
      return;
    }

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    for (const e of entries) {
      if (e.bounds.minLng < minLng) minLng = e.bounds.minLng;
      if (e.bounds.minLat < minLat) minLat = e.bounds.minLat;
      if (e.bounds.maxLng > maxLng) maxLng = e.bounds.maxLng;
      if (e.bounds.maxLat > maxLat) maxLat = e.bounds.maxLat;
    }
    this.worldLat = (minLat + maxLat) * 0.5;
    this.tree = new SpatialQuadtree<T>({ minLng, minLat, maxLng, maxLat });
    for (const e of entries) {
      this.tree.insert(e);
    }
  }

  queryViewport(
    viewport: GeoBounds,
    zoom: number,
    options: { simplificationEnabled?: boolean; pixelTolerance?: number } = {}
  ): AdaptiveQueryResult<T> {
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const visible = this.tree.query(viewport);
    const simplify = options.simplificationEnabled !== false;
    const safeZoom = Number.isFinite(zoom) ? zoom : 12;
    const zoomBucket = Math.floor(Math.max(0, Math.min(20, safeZoom)) * 2) / 2;
    const epsilonMeters = simplify
      ? zoomToEpsilonMeters(zoomBucket, this.worldLat, options.pixelTolerance ?? 1.25)
      : 0;

    let rawVertices = 0;
    let simplifiedVertices = 0;

    const entries = visible.map((entry) => {
      rawVertices += entry.coords.length;
      if (!simplify || entry.coords.length <= 2) {
        simplifiedVertices += entry.coords.length;
        return { entry, simplifiedCoords: entry.coords };
      }

      const key = `${entry.id}:${zoomBucket}:${options.pixelTolerance ?? 1.25}`;
      let simplified = this.lodCache.get(key);
      if (!simplified) {
        simplified = simplifyPolylineRDP(entry.coords, epsilonMeters);
        // Cap cache size to bound memory on ultra-long sessions
        if (this.lodCache.size > 4000) this.lodCache.clear();
        this.lodCache.set(key, simplified);
      }
      simplifiedVertices += simplified.length;
      return { entry, simplifiedCoords: simplified };
    });

    const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    const qStats = this.tree.getStats();
    const reductionPct =
      rawVertices > 0 ? Math.max(0, ((rawVertices - simplifiedVertices) / rawVertices) * 100) : 0;

    return {
      entries,
      stats: {
        totalRoutes: this.totalRoutes,
        visibleRoutes: visible.length,
        rawVertices,
        simplifiedVertices,
        reductionPct,
        epsilonMeters,
        queryTimeMs: elapsed,
        nodeCount: qStats.nodeCount,
        maxDepth: qStats.maxDepthReached,
      },
    };
  }
}
