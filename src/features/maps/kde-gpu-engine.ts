/**
 * GPU Kernel Density Estimation (KDE) Heatmap Engine.
 * - Primary backend: WebGPU Compute Shader (WGSL parallel atomic accumulation + tone-mapping render pass).
 * - Fallback backend: WebGL2 Additive Point-Sprite Gaussian Shader (GLSL ES 3.00).
 * - Safety fallback: Canvas 2D additive radial density buffer.
 *
 * Syncs with live MapLibre Web Mercator projection at 60 FPS so users can dynamically scrub
 * Gaussian bandwidth, exposure, pace bands, and stop-light dwell blobs over 200k+ GPS fixes.
 */

import { haversineDistanceMeters } from "@/features/gps/engine";

export type KdeBackend = "webgpu" | "webgl2" | "canvas2d";
export type KdeColorRamp = "ember" | "plasma" | "cyan" | "thermal";
export type KdePaceBand = "all" | "fast" | "steady" | "easy";
export type KdeMode = "density" | "dwell";

export interface KdeViewport {
  widthPx: number;
  heightPx: number;
  centerLng: number;
  centerLat: number;
  zoom: number;
}

export interface KdeParams {
  bandwidthPx: number; // Gaussian sigma in CSS pixels (3..42)
  exposure: number; // Tone-map exposure multiplier (0.2..4.0)
  opacity: number; // Overall overlay opacity (0..1)
  ramp: KdeColorRamp;
  paceBand: KdePaceBand;
  mode: KdeMode;
}

export interface KdeRenderStats {
  backend: KdeBackend;
  pointCount: number;
  dispatchMs: number;
  gridWidth: number;
  gridHeight: number;
}

/**
 * Packed GPU point layout (6 float32s = 24 bytes per point):
 * [0] mercX (0..1 Web Mercator world X)
 * [1] mercY (0..1 Web Mercator world Y)
 * [2] speedMps (estimated/calculated m/s)
 * [3] dwellScore (0..1 likelihood of stop-light / dwell cluster)
 * [4] weight (base intensity weight)
 * [5] paceBandCode (1=fast, 2=steady, 3=easy)
 */
export interface KdePointCloud {
  data: Float32Array;
  count: number;
}

export const KDE_FLOATS_PER_POINT = 6;

export function lngToMercX(lng: number): number {
  return (lng + 180) / 360;
}

export function latToMercY(lat: number): number {
  const clamped = Math.max(-85.051129, Math.min(85.051129, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) * 0.5;
}

function rampToId(ramp: KdeColorRamp): number {
  if (ramp === "plasma") return 1;
  if (ramp === "cyan") return 2;
  if (ramp === "thermal") return 3;
  return 0; // ember
}

function paceBandToId(band: KdePaceBand): number {
  if (band === "fast") return 1;
  if (band === "steady") return 2;
  if (band === "easy") return 3;
  return 0; // all
}

/**
 * Builds a compact Float32Array point cloud directly from decoded route polylines.
 * Densifies long straight segments (so lines read as smooth Gaussian corridors even on sparse polylines)
 * and calculates stop-light/dwell likelihood from local vertex spacing + activity speed.
 */
export function buildKdePointCloud(
  routes: Array<{
    coords: Array<[number, number]>; // [lng, lat]
    avgSpeedMps: number;
    sportType: "running" | "walking" | "hiking" | "cycling";
  }>,
  options: { maxPoints?: number; sampleStepMeters?: number } = {}
): KdePointCloud {
  const maxPoints = options.maxPoints ?? 220_000;
  const stepM = options.sampleStepMeters ?? 14;
  const packed: number[] = [];

  for (let r = 0; r < routes.length; r++) {
    const route = routes[r];
    const coords = route.coords;
    if (coords.length < 2) continue;

    const avgSpd = Number.isFinite(route.avgSpeedMps) && route.avgSpeedMps > 0 ? route.avgSpeedMps : 1.5;
    // Sport-aware pace band classification (1=fast, 2=steady, 3=easy)
    let paceCode = 2;
    if (route.sportType === "cycling") {
      paceCode = avgSpd >= 6.8 ? 1 : avgSpd >= 4.5 ? 2 : 3;
    } else if (route.sportType === "running") {
      paceCode = avgSpd >= 3.3 ? 1 : avgSpd >= 2.5 ? 2 : 3;
    } else {
      paceCode = avgSpd >= 1.55 ? 1 : avgSpd >= 1.15 ? 2 : 3;
    }

    for (let i = 0; i < coords.length - 1; i++) {
      if (packed.length / KDE_FLOATS_PER_POINT >= maxPoints) break;
      const [lngA, latA] = coords[i];
      const [lngB, latB] = coords[i + 1];
      if (!Number.isFinite(lngA) || !Number.isFinite(latA) || !Number.isFinite(lngB) || !Number.isFinite(latB)) {
        continue;
      }

      const distM = haversineDistanceMeters(latA, lngA, latB, lngB);
      // Calculate local dwell proxy: tight vertex clustering or sharp corner reversal
      let turnFactor = 0;
      if (i > 0) {
        const [lngP, latP] = coords[i - 1];
        const v1x = lngA - lngP;
        const v1y = latA - latP;
        const v2x = lngB - lngA;
        const v2y = latB - latA;
        const l1 = Math.hypot(v1x, v1y);
        const l2 = Math.hypot(v2x, v2y);
        if (l1 > 1e-7 && l2 > 1e-7) {
          const cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)));
          // Sharp intersection / U-turn yields higher dwell indicator
          turnFactor = Math.max(0, (0.5 - cosA) * 0.65);
        }
      }
      const spacingDwell = distM < 8 ? 0.95 : distM < 18 ? 0.55 : distM < 32 ? 0.2 : 0.05;
      const speedDwell = avgSpd < 1.0 ? 0.35 : 0;
      const dwellScore = Math.min(1, spacingDwell + turnFactor + speedDwell);

      const mxA = lngToMercX(lngA);
      const myA = latToMercY(latA);
      const mxB = lngToMercX(lngB);
      const myB = latToMercY(latB);

      const subSteps = Math.max(1, Math.min(24, Math.ceil(distM / stepM)));
      const weight = 1 / Math.max(1, subSteps * 0.35);

      for (let s = 0; s < subSteps; s++) {
        if (packed.length / KDE_FLOATS_PER_POINT >= maxPoints) break;
        const t = subSteps === 1 ? 0 : s / subSteps;
        packed.push(
          mxA + (mxB - mxA) * t,
          myA + (myB - myA) * t,
          avgSpd,
          s === 0 ? dwellScore : Math.max(0.05, dwellScore * 0.35),
          weight,
          paceCode
        );
      }
    }

    // Final vertex of route (guard against NaN/Inf)
    if (packed.length / KDE_FLOATS_PER_POINT < maxPoints) {
      const [lngLast, latLast] = coords[coords.length - 1];
      if (Number.isFinite(lngLast) && Number.isFinite(latLast)) {
        packed.push(lngToMercX(lngLast), latToMercY(latLast), avgSpd, 0.85, 1, paceCode);
      }
    }
  }

  return {
    data: new Float32Array(packed),
    count: Math.floor(packed.length / KDE_FLOATS_PER_POINT),
  };
}

// ============================================================================
// WGSL Shaders (WebGPU Compute KDE + Tone-Mapping Render Pass)
// ============================================================================

const WGSL_CLEAR = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> density: array<atomic<u32>>;
struct ClearParams { totalCells: u32, _pad0: u32, _pad1: u32, _pad2: u32 };
@group(0) @binding(1) var<uniform> params: ClearParams;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x < params.totalCells) {
    atomicStore(&density[gid.x], 0u);
  }
}
`;

const WGSL_SPLAT = /* wgsl */ `
struct Uniforms {
  gridW: u32,
  gridH: u32,
  pointCount: u32,
  mode: u32,           // 0 = density, 1 = dwell blobs
  worldSize: f32,      // 512 * 2^zoom
  centerMercX: f32,
  centerMercY: f32,
  gridScale: f32,      // grid / css px
  sigmaGrid: f32,      // Gaussian sigma in grid cells
  radiusGrid: i32,     // Truncation radius (~2.5 sigma)
  paceBand: u32,       // 0 = all, 1 = fast, 2 = steady, 3 = easy
  _pad: u32,
};

@group(0) @binding(0) var<storage, read> points: array<f32>;
@group(0) @binding(1) var<storage, read_write> density: array<atomic<u32>>;
@group(0) @binding(2) var<uniform> u: Uniforms;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let idx = gid.x;
  if (idx >= u.pointCount) { return; }

  let base = idx * 6u;
  let mx = points[base];
  let my = points[base + 1u];
  let dwell = points[base + 3u];
  let weight = points[base + 4u];
  let band = u32(points[base + 5u] + 0.5);

  if (u.paceBand != 0u && band != u.paceBand) { return; }

  var effectiveWeight = weight;
  if (u.mode == 1u) {
    // Emphasize stop-light / slow-turn dwell clusters
    if (dwell < 0.35) { return; }
    effectiveWeight = weight * dwell * dwell * 2.6;
  }

  let halfW = f32(u.gridW) * 0.5;
  let halfH = f32(u.gridH) * 0.5;
  let gx = (mx - u.centerMercX) * u.worldSize * u.gridScale + halfW;
  let gy = (my - u.centerMercY) * u.worldSize * u.gridScale + halfH;

  let radF = f32(u.radiusGrid);
  if (gx < -radF || gx > f32(u.gridW) + radF || gy < -radF || gy > f32(u.gridH) + radF) {
    return;
  }

  let invTwoSigma2 = 1.0 / max(0.5, 2.0 * u.sigmaGrid * u.sigmaGrid);
  let minX = max(0, i32(floor(gx)) - u.radiusGrid);
  let maxX = min(i32(u.gridW) - 1, i32(ceil(gx)) + u.radiusGrid);
  let minY = max(0, i32(floor(gy)) - u.radiusGrid);
  let maxY = min(i32(u.gridH) - 1, i32(ceil(gy)) + u.radiusGrid);

  for (var y = minY; y <= maxY; y = y + 1) {
    let dy = f32(y) - gy;
    let dy2 = dy * dy;
    let rowOffset = u32(y) * u.gridW;
    for (var x = minX; x <= maxX; x = x + 1) {
      let dx = f32(x) - gx;
      let r2 = dx * dx + dy2;
      if (r2 > radF * radF) { continue; }
      let gVal = exp(-r2 * invTwoSigma2) * effectiveWeight;
      // Fixed-point quantization (× 1024) enables lock-free atomic float accumulation
      // Capped at 16384 to allow >260k overlapping samples per cell before u32 wrap
      let inc = u32(clamp(gVal * 1024.0, 0.0, 16384.0));
      if (inc > 0u) {
        atomicAdd(&density[rowOffset + u32(x)], inc);
      }
    }
  }
}
`;

const WGSL_RENDER = /* wgsl */ `
struct RenderUniforms {
  gridW: u32,
  gridH: u32,
  rampId: u32,
  _pad: u32,
  exposure: f32,
  opacity: f32,
  _pad2: f32,
  _pad3: f32,
};

@group(0) @binding(0) var<storage, read> density: array<u32>;
@group(0) @binding(1) var<uniform> r: RenderUniforms;

struct VsOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs(@builtin(vertex_index) vid: u32) -> VsOut {
  var positions = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>(3.0, -1.0),
    vec2<f32>(-1.0, 3.0)
  );
  var out: VsOut;
  let p = positions[vid];
  out.pos = vec4<f32>(p, 0.0, 1.0);
  out.uv = vec2<f32>(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

fn palette(t: f32, rampId: u32) -> vec3<f32> {
  if (rampId == 1u) {
    // Plasma
    let c0 = vec3<f32>(0.05, 0.03, 0.53);
    let c1 = vec3<f32>(0.55, 0.04, 0.65);
    let c2 = vec3<f32>(0.93, 0.38, 0.32);
    let c3 = vec3<f32>(0.98, 0.92, 0.25);
    if (t < 0.33) { return mix(c0, c1, t / 0.33); }
    if (t < 0.66) { return mix(c1, c2, (t - 0.33) / 0.33); }
    return mix(c2, c3, (t - 0.66) / 0.34);
  }
  if (rampId == 2u) {
    // Neon Cyan
    let c0 = vec3<f32>(0.02, 0.14, 0.32);
    let c1 = vec3<f32>(0.04, 0.55, 0.78);
    let c2 = vec3<f32>(0.18, 0.92, 0.75);
    let c3 = vec3<f32>(0.92, 1.0, 0.98);
    if (t < 0.33) { return mix(c0, c1, t / 0.33); }
    if (t < 0.66) { return mix(c1, c2, (t - 0.33) / 0.33); }
    return mix(c2, c3, (t - 0.66) / 0.34);
  }
  if (rampId == 3u) {
    // Thermal
    let c0 = vec3<f32>(0.06, 0.02, 0.18);
    let c1 = vec3<f32>(0.12, 0.62, 0.96);
    let c2 = vec3<f32>(0.98, 0.78, 0.14);
    let c3 = vec3<f32>(1.0, 0.18, 0.18);
    if (t < 0.33) { return mix(c0, c1, t / 0.33); }
    if (t < 0.66) { return mix(c1, c2, (t - 0.33) / 0.33); }
    return mix(c2, c3, (t - 0.66) / 0.34);
  }
  // Default: STRIDE Ember
  let c0 = vec3<f32>(0.24, 0.04, 0.02);
  let c1 = vec3<f32>(0.92, 0.28, 0.04);
  let c2 = vec3<f32>(1.0, 0.62, 0.12);
  let c3 = vec3<f32>(1.0, 0.97, 0.85);
  if (t < 0.33) { return mix(c0, c1, t / 0.33); }
  if (t < 0.66) { return mix(c1, c2, (t - 0.33) / 0.33); }
  return mix(c2, c3, (t - 0.66) / 0.34);
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4<f32> {
  let fx = clamp(in.uv.x * f32(r.gridW) - 0.5, 0.0, f32(r.gridW - 1u));
  let fy = clamp(in.uv.y * f32(r.gridH) - 0.5, 0.0, f32(r.gridH - 1u));

  // Bilinear sample from atomic fixed-point density buffer
  let x0 = u32(floor(fx));
  let y0 = u32(floor(fy));
  let x1 = min(r.gridW - 1u, x0 + 1u);
  let y1 = min(r.gridH - 1u, y0 + 1u);
  let tx = fx - floor(fx);
  let ty = fy - floor(fy);

  let d00 = f32(density[y0 * r.gridW + x0]) / 1024.0;
  let d10 = f32(density[y0 * r.gridW + x1]) / 1024.0;
  let d01 = f32(density[y1 * r.gridW + x0]) / 1024.0;
  let d11 = f32(density[y1 * r.gridW + x1]) / 1024.0;

  let raw = mix(mix(d00, d10, tx), mix(d01, d11, tx), ty);
  // Exponential tone-map keeps busy corridors glowing without hard clipping
  let tone = 1.0 - exp(-raw * r.exposure * 0.28);
  let alpha = smoothstep(0.02, 0.85, tone) * r.opacity;
  if (alpha < 0.005) { discard; }
  let col = palette(clamp(pow(tone, 0.85), 0.0, 1.0), r.rampId);
  return vec4<f32>(col * alpha, alpha);
}
`;

// Minimal structural interfaces for WebGPU (avoids adding @webgpu/types)
interface GpuLikeBuffer {
  destroy(): void;
}
interface GpuLikeBindGroup {}
interface GpuLikeDevice {
  createShaderModule(desc: { code: string }): unknown;
  createComputePipeline(desc: { layout: "auto"; compute: { module: unknown; entryPoint: string } }): {
    getBindGroupLayout(index: number): unknown;
  };
  createRenderPipeline(desc: unknown): {
    getBindGroupLayout(index: number): unknown;
  };
  createBuffer(desc: { size: number; usage: number }): GpuLikeBuffer;
  createBindGroup(desc: { layout: unknown; entries: Array<{ binding: number; resource: { buffer: GpuLikeBuffer } }> }): GpuLikeBindGroup;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(p: unknown): void;
      setBindGroup(i: number, bg: GpuLikeBindGroup): void;
      dispatchWorkgroups(x: number): void;
      end(): void;
    };
    beginRenderPass(desc: unknown): {
      setPipeline(p: unknown): void;
      setBindGroup(i: number, bg: GpuLikeBindGroup): void;
      draw(vertexCount: number): void;
      end(): void;
    };
    finish(): unknown;
  };
  queue: {
    writeBuffer(buf: GpuLikeBuffer, offset: number, data: ArrayBufferView | ArrayBuffer): void;
    submit(cmds: unknown[]): void;
  };
  destroy?(): void;
}

const GPU_BUFFER_USAGE = {
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
  COPY_DST: 0x0008,
};

// ============================================================================
// WebGL2 GLSL ES 3.00 Shaders (Additive Gaussian Point-Sprite Fallback)
// ============================================================================

const GL_SPLAT_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aMerc;
layout(location = 1) in vec4 aMeta; // speed, dwell, weight, band

uniform float uWorldSize;
uniform vec2 uCenterMerc;
uniform vec2 uViewport;
uniform float uSigmaPx;
uniform int uPaceBand;
uniform int uMode;

out float vWeight;

void main() {
  int band = int(aMeta.w + 0.5);
  if (uPaceBand != 0 && band != uPaceBand) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vWeight = 0.0;
    return;
  }

  float w = aMeta.z;
  if (uMode == 1) {
    if (aMeta.y < 0.35) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vWeight = 0.0;
      return;
    }
    w = w * aMeta.y * aMeta.y * 2.6;
  }

  vec2 px = (aMerc - uCenterMerc) * uWorldSize;
  vec2 ndc = (px / (uViewport * 0.5));
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
  gl_PointSize = max(2.0, uSigmaPx * 5.0);
  vWeight = w;
}
`;

const GL_SPLAT_FS = `#version 300 es
precision highp float;
in float vWeight;
uniform float uScale;
out vec4 fragColor;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 5.0; // normalized in units of sigma
  float r2 = dot(p, p);
  if (r2 > 6.25) discard;
  float g = exp(-0.5 * r2) * vWeight * uScale;
  fragColor = vec4(g, g, g, 1.0);
}
`;

const GL_TONE_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const GL_TONE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uDensity;
uniform float uExposure;
uniform float uOpacity;
uniform float uInvScale;
uniform int uRampId;
out vec4 fragColor;

vec3 palette(float t, int rampId) {
  if (rampId == 1) {
    vec3 c0 = vec3(0.05, 0.03, 0.53);
    vec3 c1 = vec3(0.55, 0.04, 0.65);
    vec3 c2 = vec3(0.93, 0.38, 0.32);
    vec3 c3 = vec3(0.98, 0.92, 0.25);
    if (t < 0.33) return mix(c0, c1, t / 0.33);
    if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
    return mix(c2, c3, (t - 0.66) / 0.34);
  }
  if (rampId == 2) {
    vec3 c0 = vec3(0.02, 0.14, 0.32);
    vec3 c1 = vec3(0.04, 0.55, 0.78);
    vec3 c2 = vec3(0.18, 0.92, 0.75);
    vec3 c3 = vec3(0.92, 1.0, 0.98);
    if (t < 0.33) return mix(c0, c1, t / 0.33);
    if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
    return mix(c2, c3, (t - 0.66) / 0.34);
  }
  if (rampId == 3) {
    vec3 c0 = vec3(0.06, 0.02, 0.18);
    vec3 c1 = vec3(0.12, 0.62, 0.96);
    vec3 c2 = vec3(0.98, 0.78, 0.14);
    vec3 c3 = vec3(1.0, 0.18, 0.18);
    if (t < 0.33) return mix(c0, c1, t / 0.33);
    if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
    return mix(c2, c3, (t - 0.66) / 0.34);
  }
  vec3 c0 = vec3(0.24, 0.04, 0.02);
  vec3 c1 = vec3(0.92, 0.28, 0.04);
  vec3 c2 = vec3(1.0, 0.62, 0.12);
  vec3 c3 = vec3(1.0, 0.97, 0.85);
  if (t < 0.33) return mix(c0, c1, t / 0.33);
  if (t < 0.66) return mix(c1, c2, (t - 0.33) / 0.33);
  return mix(c2, c3, (t - 0.66) / 0.34);
}

void main() {
  float raw = texture(uDensity, vUv).r * uInvScale;
  float tone = 1.0 - exp(-raw * uExposure * 0.28);
  float alpha = smoothstep(0.02, 0.85, tone) * uOpacity;
  if (alpha < 0.005) discard;
  vec3 col = palette(clamp(pow(tone, 0.85), 0.0, 1.0), uRampId);
  fragColor = vec4(col * alpha, alpha);
}
`;

// ============================================================================
// Unified Controller Class
// ============================================================================

export class GpuKdeHeatmapEngine {
  readonly backend: KdeBackend;
  private readonly canvas: HTMLCanvasElement;
  private pointCount = 0;
  private cloudData: Float32Array<ArrayBufferLike> = new Float32Array(0);

  // WebGPU state
  private gpuDevice: GpuLikeDevice | null = null;
  private gpuContext: {
    configure(cfg: unknown): void;
    unconfigure?(): void;
    getCurrentTexture(): { createView(): unknown };
  } | null = null;
  private gpuClearPipe: { getBindGroupLayout(i: number): unknown } | null = null;
  private gpuSplatPipe: { getBindGroupLayout(i: number): unknown } | null = null;
  private gpuRenderPipe: { getBindGroupLayout(i: number): unknown } | null = null;
  private gpuPointBuf: GpuLikeBuffer | null = null;
  private gpuDensityBuf: GpuLikeBuffer | null = null;
  private gpuClearUni: GpuLikeBuffer | null = null;
  private gpuSplatUni: GpuLikeBuffer | null = null;
  private gpuRenderUni: GpuLikeBuffer | null = null;
  private gpuGridW = 0;
  private gpuGridH = 0;
  private gpuFormat = "bgra8unorm";

  // WebGL2 state
  private gl: WebGL2RenderingContext | null = null;
  private glSplatProg: WebGLProgram | null = null;
  private glToneProg: WebGLProgram | null = null;
  private glVao: WebGLVertexArrayObject | null = null;
  private glEmptyVao: WebGLVertexArrayObject | null = null;
  private glPointBuf: WebGLBuffer | null = null;
  private glFbo: WebGLFramebuffer | null = null;
  private glFboTex: WebGLTexture | null = null;
  private glFboW = 0;
  private glFboH = 0;
  private glUseFloatFbo = false;

  // Canvas 2D fallback
  private ctx2d: CanvasRenderingContext2D | null = null;

  private constructor(canvas: HTMLCanvasElement, backend: KdeBackend) {
    this.canvas = canvas;
    this.backend = backend;
  }

  static async create(canvas: HTMLCanvasElement): Promise<GpuKdeHeatmapEngine> {
    // 1. Try WebGPU Compute Shader pipeline first
    const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ requestDevice(): Promise<GpuLikeDevice> } | null>; getPreferredCanvasFormat?(): string } }) : undefined;
    if (nav?.gpu) {
      try {
        const adapter = await nav.gpu.requestAdapter();
        if (adapter) {
          const device = await adapter.requestDevice();
          const ctx = canvas.getContext("webgpu") as { configure(cfg: unknown): void; getCurrentTexture(): { createView(): unknown } } | null;
          if (ctx) {
            const engine = new GpuKdeHeatmapEngine(canvas, "webgpu");
            engine.initWebGpu(device, ctx, nav.gpu.getPreferredCanvasFormat?.() || "bgra8unorm");
            return engine;
          }
        }
      } catch {
        // Fall through cleanly to WebGL2
      }
    }

    // 2. Fallback to WebGL2 additive Gaussian fragment shader
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        preserveDrawingBuffer: false,
      });
      if (gl) {
        const engine = new GpuKdeHeatmapEngine(canvas, "webgl2");
        try {
          engine.initWebGl2(gl);
          return engine;
        } catch {
          engine.dispose();
        }
      }
    } catch {
      // Fall through cleanly to Canvas 2D
    }

    // 3. Final safety fallback (Canvas 2D)
    const engine = new GpuKdeHeatmapEngine(canvas, "canvas2d");
    engine.ctx2d = canvas.getContext("2d");
    return engine;
  }

  private initWebGpu(
    device: GpuLikeDevice,
    ctx: { configure(cfg: unknown): void; getCurrentTexture(): { createView(): unknown } },
    format: string
  ) {
    this.gpuDevice = device;
    this.gpuContext = ctx;
    this.gpuFormat = format;

    ctx.configure({
      device,
      format,
      alphaMode: "premultiplied",
    });

    const clearMod = device.createShaderModule({ code: WGSL_CLEAR });
    const splatMod = device.createShaderModule({ code: WGSL_SPLAT });
    const renderMod = device.createShaderModule({ code: WGSL_RENDER });

    this.gpuClearPipe = device.createComputePipeline({
      layout: "auto",
      compute: { module: clearMod, entryPoint: "main" },
    });
    this.gpuSplatPipe = device.createComputePipeline({
      layout: "auto",
      compute: { module: splatMod, entryPoint: "main" },
    });
    this.gpuRenderPipe = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: renderMod, entryPoint: "vs" },
      fragment: {
        module: renderMod,
        entryPoint: "fs",
        targets: [{ format }],
      },
      primitive: { topology: "triangle-list" },
    });

    this.gpuClearUni = device.createBuffer({
      size: 16,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.gpuSplatUni = device.createBuffer({
      size: 48,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    this.gpuRenderUni = device.createBuffer({
      size: 32,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    // Ensure a valid 1-point dummy buffer exists before first upload
    this.gpuPointBuf = device.createBuffer({
      size: 24,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    });
  }

  private compileGlProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const msg = gl.getShaderInfoLog(sh) || "Shader compile error";
        gl.deleteShader(sh);
        throw new Error(msg);
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const msg = gl.getProgramInfoLog(prog) || "Program link error";
      gl.deleteProgram(prog);
      throw new Error(msg);
    }
    return prog;
  }

  private initWebGl2(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.glUseFloatFbo = Boolean(gl.getExtension("EXT_color_buffer_float"));
    this.glSplatProg = this.compileGlProgram(gl, GL_SPLAT_VS, GL_SPLAT_FS);
    this.glToneProg = this.compileGlProgram(gl, GL_TONE_VS, GL_TONE_FS);

    this.glVao = gl.createVertexArray();
    this.glPointBuf = gl.createBuffer();
    gl.bindVertexArray(this.glVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glPointBuf);
    const stride = KDE_FLOATS_PER_POINT * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 8);
    gl.bindVertexArray(null);

    this.glEmptyVao = gl.createVertexArray();
  }

  setPoints(cloud: KdePointCloud): void {
    this.pointCount = cloud.count;
    this.cloudData = cloud.data;

    if (this.backend === "webgpu" && this.gpuDevice) {
      this.gpuPointBuf?.destroy();
      const byteLen = Math.max(24, cloud.data.byteLength);
      this.gpuPointBuf = this.gpuDevice.createBuffer({
        size: byteLen,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
      });
      if (cloud.count > 0) {
        this.gpuDevice.queue.writeBuffer(this.gpuPointBuf, 0, cloud.data);
      }
    } else if (this.backend === "webgl2" && this.gl && this.glPointBuf) {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.glPointBuf);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, cloud.data, this.gl.STATIC_DRAW);
    }
  }

  render(viewport: KdeViewport, params: KdeParams): KdeRenderStats {
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    const w = Math.max(1, Math.round(viewport.widthPx));
    const h = Math.max(1, Math.round(viewport.heightPx));

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    // Half-resolution density grid gives silky bilinear KDE + blazing 60 FPS even on mobile GPUs
    const gridScale = 0.5;
    const gridW = Math.max(16, Math.round(w * gridScale));
    const gridH = Math.max(16, Math.round(h * gridScale));

    if (this.backend === "webgpu") {
      this.renderWebGpu(viewport, params, gridW, gridH, gridScale);
    } else if (this.backend === "webgl2") {
      this.renderWebGl2(viewport, params, gridW, gridH);
    } else {
      this.renderCanvas2d(viewport, params, w, h);
    }

    const dt = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    return {
      backend: this.backend,
      pointCount: this.pointCount,
      dispatchMs: dt,
      gridWidth: gridW,
      gridHeight: gridH,
    };
  }

  private renderWebGpu(
    viewport: KdeViewport,
    params: KdeParams,
    gridW: number,
    gridH: number,
    gridScale: number
  ) {
    const device = this.gpuDevice;
    const ctx = this.gpuContext;
    if (
      !device ||
      !ctx ||
      !this.gpuClearPipe ||
      !this.gpuSplatPipe ||
      !this.gpuRenderPipe ||
      !this.gpuPointBuf ||
      !this.gpuClearUni ||
      !this.gpuSplatUni ||
      !this.gpuRenderUni
    ) {
      return;
    }

    const totalCells = gridW * gridH;
    if (this.gpuGridW !== gridW || this.gpuGridH !== gridH || !this.gpuDensityBuf) {
      this.gpuDensityBuf?.destroy();
      this.gpuDensityBuf = device.createBuffer({
        size: totalCells * 4,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
      });
      this.gpuGridW = gridW;
      this.gpuGridH = gridH;
    }

    const clearUniData = new Uint32Array([totalCells, 0, 0, 0]);
    device.queue.writeBuffer(this.gpuClearUni, 0, clearUniData);

    const worldSize = 512 * 2 ** viewport.zoom;
    const sigmaGrid = Math.max(1.2, params.bandwidthPx * gridScale);
    const radiusGrid = Math.min(28, Math.max(2, Math.ceil(sigmaGrid * 2.5)));

    const splatBuf = new ArrayBuffer(48);
    const splatU32 = new Uint32Array(splatBuf);
    const splatF32 = new Float32Array(splatBuf);
    splatU32[0] = gridW;
    splatU32[1] = gridH;
    splatU32[2] = this.pointCount;
    splatU32[3] = params.mode === "dwell" ? 1 : 0;
    splatF32[4] = worldSize;
    splatF32[5] = lngToMercX(viewport.centerLng);
    splatF32[6] = latToMercY(viewport.centerLat);
    splatF32[7] = gridScale;
    splatF32[8] = sigmaGrid;
    new Int32Array(splatBuf)[9] = radiusGrid;
    splatU32[10] = paceBandToId(params.paceBand);
    splatU32[11] = 0;
    device.queue.writeBuffer(this.gpuSplatUni, 0, splatBuf);

    const renderBuf = new ArrayBuffer(32);
    const renderU32 = new Uint32Array(renderBuf);
    const renderF32 = new Float32Array(renderBuf);
    renderU32[0] = gridW;
    renderU32[1] = gridH;
    renderU32[2] = rampToId(params.ramp);
    renderU32[3] = 0;
    renderF32[4] = params.exposure;
    renderF32[5] = params.opacity;
    device.queue.writeBuffer(this.gpuRenderUni, 0, renderBuf);

    const clearBg = device.createBindGroup({
      layout: this.gpuClearPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.gpuDensityBuf } },
        { binding: 1, resource: { buffer: this.gpuClearUni } },
      ],
    });
    const splatBg = device.createBindGroup({
      layout: this.gpuSplatPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.gpuPointBuf } },
        { binding: 1, resource: { buffer: this.gpuDensityBuf } },
        { binding: 2, resource: { buffer: this.gpuSplatUni } },
      ],
    });
    const renderBg = device.createBindGroup({
      layout: this.gpuRenderPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.gpuDensityBuf } },
        { binding: 1, resource: { buffer: this.gpuRenderUni } },
      ],
    });

    const enc = device.createCommandEncoder();

    const clearPass = enc.beginComputePass();
    clearPass.setPipeline(this.gpuClearPipe);
    clearPass.setBindGroup(0, clearBg);
    clearPass.dispatchWorkgroups(Math.ceil(totalCells / 256));
    clearPass.end();

    if (this.pointCount > 0) {
      const splatPass = enc.beginComputePass();
      splatPass.setPipeline(this.gpuSplatPipe);
      splatPass.setBindGroup(0, splatBg);
      splatPass.dispatchWorkgroups(Math.ceil(this.pointCount / 64));
      splatPass.end();
    }

    const rPass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: ctx.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    rPass.setPipeline(this.gpuRenderPipe);
    rPass.setBindGroup(0, renderBg);
    rPass.draw(3);
    rPass.end();

    device.queue.submit([enc.finish()]);
  }

  private ensureGlFbo(gl: WebGL2RenderingContext, gridW: number, gridH: number) {
    if (this.glFbo && this.glFboW === gridW && this.glFboH === gridH) return;
    if (this.glFbo) gl.deleteFramebuffer(this.glFbo);
    if (this.glFboTex) gl.deleteTexture(this.glFboTex);

    this.glFboTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.glFboTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (this.glUseFloatFbo) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, gridW, gridH, 0, gl.RGBA, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gridW, gridH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }

    this.glFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.glFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.glFboTex, 0);

    // Some mobile Adreno/Mali drivers expose EXT_color_buffer_float yet fail RGBA16F completeness
    if (
      this.glUseFloatFbo &&
      gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
    ) {
      this.glUseFloatFbo = false;
      gl.bindTexture(gl.TEXTURE_2D, this.glFboTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gridW, gridH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.glFboTex, 0);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.glFboW = gridW;
    this.glFboH = gridH;
  }

  private renderWebGl2(viewport: KdeViewport, params: KdeParams, gridW: number, gridH: number) {
    const gl = this.gl;
    if (!gl || !this.glSplatProg || !this.glToneProg || !this.glVao || !this.glEmptyVao) return;

    this.ensureGlFbo(gl, gridW, gridH);
    const splatScale = this.glUseFloatFbo ? 1.0 : 0.04;
    const worldSize = 512 * 2 ** viewport.zoom;

    // Pass 1: Additive Gaussian point-sprite splat into offscreen FBO
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.glFbo);
    gl.viewport(0, 0, gridW, gridH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.pointCount > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.glSplatProg);
      gl.uniform1f(gl.getUniformLocation(this.glSplatProg, "uWorldSize"), worldSize);
      gl.uniform2f(
        gl.getUniformLocation(this.glSplatProg, "uCenterMerc"),
        lngToMercX(viewport.centerLng),
        latToMercY(viewport.centerLat)
      );
      gl.uniform2f(gl.getUniformLocation(this.glSplatProg, "uViewport"), viewport.widthPx, viewport.heightPx);
      gl.uniform1f(
        gl.getUniformLocation(this.glSplatProg, "uSigmaPx"),
        Math.max(1.5, params.bandwidthPx * 0.5)
      );
      gl.uniform1i(gl.getUniformLocation(this.glSplatProg, "uPaceBand"), paceBandToId(params.paceBand));
      gl.uniform1i(gl.getUniformLocation(this.glSplatProg, "uMode"), params.mode === "dwell" ? 1 : 0);
      gl.uniform1f(gl.getUniformLocation(this.glSplatProg, "uScale"), splatScale);

      gl.bindVertexArray(this.glVao);
      gl.drawArrays(gl.POINTS, 0, this.pointCount);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }

    // Pass 2: Fullscreen tone-map & color ramp composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.glToneProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.glFboTex);
    gl.uniform1i(gl.getUniformLocation(this.glToneProg, "uDensity"), 0);
    gl.uniform1f(gl.getUniformLocation(this.glToneProg, "uExposure"), params.exposure);
    gl.uniform1f(gl.getUniformLocation(this.glToneProg, "uOpacity"), params.opacity);
    gl.uniform1f(gl.getUniformLocation(this.glToneProg, "uInvScale"), 1 / splatScale);
    gl.uniform1i(gl.getUniformLocation(this.glToneProg, "uRampId"), rampToId(params.ramp));

    gl.bindVertexArray(this.glEmptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  private renderCanvas2d(viewport: KdeViewport, params: KdeParams, w: number, h: number) {
    const ctx = this.ctx2d;
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    if (this.pointCount === 0) return;

    const worldSize = 512 * 2 ** viewport.zoom;
    const cmx = lngToMercX(viewport.centerLng);
    const cmy = latToMercY(viewport.centerLat);
    const targetBand = paceBandToId(params.paceBand);
    const r = Math.max(4, params.bandwidthPx * 2.2);

    const colorRgb =
      params.ramp === "plasma"
        ? "217,70,239"
        : params.ramp === "cyan"
          ? "34,211,238"
          : params.ramp === "thermal"
            ? "250,204,21"
            : "249,115,22";

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const step = Math.max(1, Math.ceil(this.pointCount / 2500));
    for (let i = 0; i < this.pointCount; i += step) {
      const base = i * KDE_FLOATS_PER_POINT;
      const band = Math.round(this.cloudData[base + 5]);
      if (targetBand !== 0 && band !== targetBand) continue;
      const dwell = this.cloudData[base + 3];
      if (params.mode === "dwell" && dwell < 0.35) continue;

      const x = (this.cloudData[base] - cmx) * worldSize + w * 0.5;
      const y = (this.cloudData[base + 1] - cmy) * worldSize + h * 0.5;
      if (x < -r || x > w + r || y < -r || y > h + r) continue;

      const alpha = Math.min(
        0.5,
        0.045 * params.exposure * params.opacity * (params.mode === "dwell" ? dwell * 2.5 : 1)
      );
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(${colorRgb},${alpha})`);
      grad.addColorStop(1, `rgba(${colorRgb},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  dispose(): void {
    if (this.backend === "webgpu") {
      this.gpuPointBuf?.destroy();
      this.gpuDensityBuf?.destroy();
      this.gpuClearUni?.destroy();
      this.gpuSplatUni?.destroy();
      this.gpuRenderUni?.destroy();
      try {
        this.gpuContext?.unconfigure?.();
      } catch {
        // ignore unconfigure errors on teardown
      }
      this.gpuDevice?.destroy?.();
      this.gpuDevice = null;
      this.gpuContext = null;
    } else if (this.backend === "webgl2" && this.gl) {
      if (this.glSplatProg) this.gl.deleteProgram(this.glSplatProg);
      if (this.glToneProg) this.gl.deleteProgram(this.glToneProg);
      if (this.glVao) this.gl.deleteVertexArray(this.glVao);
      if (this.glEmptyVao) this.gl.deleteVertexArray(this.glEmptyVao);
      if (this.glPointBuf) this.gl.deleteBuffer(this.glPointBuf);
      if (this.glFbo) this.gl.deleteFramebuffer(this.glFbo);
      if (this.glFboTex) this.gl.deleteTexture(this.glFboTex);
      this.gl = null;
    }
  }
}
