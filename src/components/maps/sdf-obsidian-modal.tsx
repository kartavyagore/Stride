"use client";

import * as React from "react";
import { Download, Loader2, Pause, Play, RotateCcw, Share2, Sparkles, Video, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  buildSmoothReplayTrack,
  damp,
  sampleReplayAtDistance,
  type ReplaySample,
} from "@/features/gps/replay";
import { saveMediaFile } from "@/features/share/native-share";
import type { GpsPoint, UnitSystem } from "@/types/domain";
import { formatDistance, formatDuration, formatPace } from "@/utils/format";

const VERT_SRC = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

// Real procedural WebGL2 Ray-Marched Signed Distance Field (SDF) Obsidian Canyon.
// Route polyline & elevation are uploaded in a compact 1D RGBA32F/RGBA8 DataTexture — 0 KB map tiles!
const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform vec2 uRes;
uniform float uTime;
uniform float uProgress;
uniform float uAspect;
uniform vec3 uCamPos;
uniform vec3 uCamTarget;
uniform vec3 uAccent;
uniform vec3 uRunnerPos;
uniform sampler2D uRouteTex;
uniform int uRouteCount;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * noise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return v;
}

// Minimum distance from 2D point p to the route segments packed in uRouteTex
// Returns vec3(minDist, closestElev, closestFrac)
vec3 routeField(vec2 p) {
  float minD = 1e6;
  float bestH = 0.0;
  float bestT = 0.0;
  vec2 prev = vec2(0.0);
  float prevH = 0.0;
  int steps = min(uRouteCount, 96);
  for (int i = 0; i < 96; i++) {
    if (i >= steps) break;
    float u = (float(i) + 0.5) / float(steps);
    vec4 s = texture(uRouteTex, vec2(u, 0.5));
    vec2 curr = s.xy;
    float currH = s.z;
    if (i > 0) {
      vec2 pa = p - prev;
      vec2 ba = curr - prev;
      float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
      float d = length(pa - ba * h);
      if (d < minD) {
        minD = d;
        bestH = mix(prevH, currH, h);
        bestT = (float(i - 1) + h) / max(1.0, float(steps - 1));
      }
    }
    prev = curr;
    prevH = currH;
  }
  return vec3(minD, bestH, bestT);
}

float mapScene(vec3 p, out vec3 outInfo) {
  vec3 rf = routeField(p.xz);
  outInfo = rf;
  float dRoute = rf.x;
  float elev = rf.y;

  // Obsidian canyon floor sculpted smoothly around route corridor
  float canyonWalls = smoothstep(0.55, 4.2, dRoute) * (1.8 + 2.6 * fbm(p.xz * 0.42));
  float ridgeDetail = 0.32 * sin(p.x * 1.15) * cos(p.z * 1.15) * smoothstep(0.3, 2.2, dRoute);
  float gridEtch = -0.025 * smoothstep(0.92, 0.99, abs(sin(p.x * 3.14159)))
                  -0.025 * smoothstep(0.92, 0.99, abs(sin(p.z * 3.14159)));
  float terrainH = elev + canyonWalls + ridgeDetail + gridEtch;
  float dTerrain = p.y - terrainH;

  // Glowing runner beacon sphere hovering cleanly along path
  float dBeacon = length(p - (uRunnerPos + vec3(0.0, 0.38 + 0.08 * sin(uTime * 4.0), 0.0))) - 0.24;
  return min(dTerrain, dBeacon);
}

vec3 calcNormal(vec3 p) {
  vec2 e = vec2(0.04, 0.0);
  vec3 dummy;
  return normalize(vec3(
    mapScene(p + e.xyy, dummy) - mapScene(p - e.xyy, dummy),
    mapScene(p + e.yxy, dummy) - mapScene(p - e.yxy, dummy),
    mapScene(p + e.yyx, dummy) - mapScene(p - e.yyx, dummy)
  ));
}

void main() {
  vec2 uv = vUv;
  uv.x *= uAspect;

  vec3 ro = uCamPos;
  vec3 fwd = normalize(uCamTarget - ro);
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, fwd);
  vec3 rd = normalize(fwd * 1.55 + right * uv.x + up * uv.y);

  // Obsidian night horizon sky gradient
  vec3 skyCol = mix(vec3(0.05, 0.07, 0.14), vec3(0.01, 0.015, 0.03), clamp(rd.y * 1.6, 0.0, 1.0));
  skyCol += uAccent * 0.22 * exp(-abs(rd.y) * 9.0);

  float t = 0.2;
  float maxT = 46.0;
  vec3 hitInfo = vec3(99.0, 0.0, 0.0);
  bool hit = false;

  for (int i = 0; i < 64; i++) {
    vec3 p = ro + rd * t;
    float d = mapScene(p, hitInfo);
    if (d < 0.025) {
      hit = true;
      break;
    }
    t += max(0.04, d * 0.72);
    if (t > maxT) break;
  }

  vec3 col = skyCol;
  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p);
    vec3 lDir = normalize(vec3(0.55, 0.78, -0.35));
    float diff = max(dot(n, lDir), 0.0);
    vec3 hVec = normalize(lDir - rd);
    float spec = pow(max(dot(n, hVec), 0.0), 48.0);
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 4.0);

    // Liquid obsidian basalt base
    vec3 baseCol = vec3(0.022, 0.028, 0.045) + diff * vec3(0.05, 0.07, 0.11);
    baseCol += spec * vec3(0.65, 0.78, 1.0) * 0.7;
    baseCol += fres * mix(vec3(0.08, 0.22, 0.45), uAccent, 0.45) * 0.55;

    // Luminous elevation contour lines carving across canyon walls
    float contour = smoothstep(0.92, 0.99, abs(fract(p.y * 1.45) - 0.5) * 2.0);
    baseCol += contour * vec3(0.08, 0.35, 0.52) * 0.32 * smoothstep(0.4, 2.0, hitInfo.x);

    // Glowing travelled route corridor + future ghost corridor
    float dRoute = hitInfo.x;
    float fracT = hitInfo.z;
    float travelled = 1.0 - smoothstep(uProgress - 0.008, uProgress + 0.008, fracT);
    float coreGlow = exp(-dRoute * 6.5) * (0.28 + 1.65 * travelled);
    float auraGlow = exp(-dRoute * 1.9) * (0.08 + 0.48 * travelled);
    // Pulse traveling wave along the completed trail
    float pulse = 0.78 + 0.22 * sin(fracT * 42.0 - uTime * 5.0);
    baseCol += (coreGlow * vec3(1.0, 0.92, 0.8) + auraGlow * uAccent) * pulse;

    // Distance beacon glow
    float dBeac = length(p - (uRunnerPos + vec3(0.0, 0.38, 0.0)));
    baseCol += uAccent * 1.8 * exp(-dBeac * 2.2);

    // Exponential volumetric obsidian fog
    float fog = 1.0 - exp(-t * 0.055);
    col = mix(baseCol, skyCol, clamp(fog, 0.0, 1.0));
  }

  // Subtle ACES-inspired tone map & vignette
  col = col / (col + vec3(0.85));
  col = pow(max(col, 0.0), vec3(0.86));
  float vig = 1.0 - 0.35 * dot(vUv, vUv);
  col *= clamp(vig, 0.45, 1.0);
  fragColor = vec4(col, 1.0);
}
`;

function hexToVec3(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [0.97, 0.45, 0.09];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function compileProgram(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const msg = gl.getShaderInfoLog(s) || "SDF shader error";
      gl.deleteShader(s);
      throw new Error(msg);
    }
    return s;
  };
  const v = make(gl.VERTEX_SHADER, vs);
  const f = make(gl.FRAGMENT_SHADER, fs);
  const p = gl.createProgram()!;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) || "SDF program link error");
  }
  return p;
}

export function SdfObsidianModal({
  title,
  points,
  fallbackCoords,
  unit = "km",
  accentColor = "#F97316",
  open,
  onClose,
}: {
  title: string;
  points: GpsPoint[];
  fallbackCoords: Array<[number, number]>;
  unit?: UnitSystem;
  accentColor?: string;
  open: boolean;
  onClose: () => void;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const rafRef = React.useRef<number | null>(null);
  const recorderRef = React.useRef<MediaRecorder | null>(null);
  const captureStreamRef = React.useRef<MediaStream | null>(null);
  const cancelRecordRef = React.useRef(false);
  const progressRef = React.useRef(0);
  const playingRef = React.useRef(true);
  const speedRef = React.useRef<1 | 2 | 4>(1);
  const camRef = React.useRef<[number, number, number]>([0, 4, 8]);
  const targetRef = React.useRef<[number, number, number]>([0, 0.5, 0]);
  const dprScaleRef = React.useRef(0.75); // Cool 75% default DPR for OnePlus 11R Adreno 730

  const [playing, setPlaying] = React.useState(true);
  const [speedMult, setSpeedMult] = React.useState<1 | 2 | 4>(1);
  const [progressPermille, setProgressPermille] = React.useState(0);
  const [hudSample, setHudSample] = React.useState<ReplaySample | null>(null);
  const [shaderError, setShaderError] = React.useState<string | null>(null);
  const [recording, setRecording] = React.useState(false);
  const [savingVideo, setSavingVideo] = React.useState(false);
  const [readyBlob, setReadyBlob] = React.useState<{ blob: Blob; filename: string; mimeType: string } | null>(null);

  const stopRecordingCleanly = React.useCallback((cancel: boolean) => {
    cancelRecordRef.current = cancel;
    const rec = recorderRef.current;
    if (rec && rec.state !== "inactive") {
      try {
        if (rec.state === "recording" && typeof rec.requestData === "function") {
          rec.requestData();
        }
      } catch {
        // ignore requestData errors on older WebViews
      }
      try {
        rec.stop();
      } catch {
        captureStreamRef.current?.getTracks().forEach((t) => t.stop());
        captureStreamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
      }
    } else if (cancel) {
      captureStreamRef.current?.getTracks().forEach((t) => t.stop());
      captureStreamRef.current = null;
      recorderRef.current = null;
      setRecording(false);
    }
  }, []);

  React.useEffect(() => {
    playingRef.current = playing;
    const rec = recorderRef.current;
    if (!rec) return;
    try {
      if (!playing && rec.state === "recording") rec.pause();
      else if (playing && rec.state === "paused") rec.resume();
    } catch {
      // ignore if browser lacks pause/resume support
    }
  }, [playing]);

  // Escape key & body scroll lock while modal is open
  React.useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        stopRecordingCleanly(true);
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, stopRecordingCleanly]);
  React.useEffect(() => {
    speedRef.current = speedMult;
  }, [speedMult]);

  const track = React.useMemo(
    () => buildSmoothReplayTrack(points, fallbackCoords, { smoothingIterations: 2 }),
    [points, fallbackCoords]
  );

  // Project route into normalized 3D obsidian world coordinates centered around (0, 0, 0)
  const worldRoute = React.useMemo(() => {
    const verts = track.vertices;
    if (verts.length < 2) return [] as Array<[number, number, number]>;
    const count = Math.min(96, verts.length);
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    let minAlt = Infinity, maxAlt = -Infinity;
    for (const v of verts) {
      if (v.lng < minLng) minLng = v.lng;
      if (v.lng > maxLng) maxLng = v.lng;
      if (v.lat < minLat) minLat = v.lat;
      if (v.lat > maxLat) maxLat = v.lat;
      if (v.altitudeM !== null) {
        if (v.altitudeM < minAlt) minAlt = v.altitudeM;
        if (v.altitudeM > maxAlt) maxAlt = v.altitudeM;
      }
    }
    const cLng = (minLng + maxLng) * 0.5;
    const cLat = (minLat + maxLat) * 0.5;
    const cosLat = Math.max(0.2, Math.cos((cLat * Math.PI) / 180));
    const span = Math.max(0.0005, (maxLng - minLng) * cosLat, maxLat - minLat);
    const scale = 16 / span;
    const hasAlt = Number.isFinite(minAlt) && maxAlt > minAlt + 1;
    const altBase = hasAlt ? minAlt : 0;
    const altSpan = hasAlt ? Math.max(10, maxAlt - minAlt) : 1;

    const out: Array<[number, number, number]> = [];
    for (let i = 0; i < count; i++) {
      const idx = Math.min(verts.length - 1, Math.round((i / (count - 1)) * (verts.length - 1)));
      const v = verts[idx];
      const x = (v.lng - cLng) * cosLat * scale;
      const z = -(v.lat - cLat) * scale;
      const y = hasAlt && v.altitudeM !== null ? ((v.altitudeM - altBase) / altSpan) * 2.2 : 0;
      out.push([x, z, y]);
    }
    return out;
  }, [track.vertices]);

  React.useEffect(() => {
    if (!open || worldRoute.length < 2) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let disposed = false;
    let gl: WebGL2RenderingContext | null = null;
    let prog: WebGLProgram | null = null;
    let tex: WebGLTexture | null = null;
    let vao: WebGLVertexArrayObject | null = null;

    try {
      gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
      if (!gl) {
        setShaderError("WebGL2 is unavailable on this device.");
        return;
      }
      const extFloat = gl.getExtension("OES_texture_float_linear");
      void extFloat;
      prog = compileProgram(gl, VERT_SRC, FRAG_SRC);
      vao = gl.createVertexArray();

      // Upload normalized route [x, z, elev, 1] into RGBA32F (fallback RGBA8? WebGL2 core supports RGBA32F non-filtered)
      const count = worldRoute.length;
      const data = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        data[i * 4] = worldRoute[i][0];
        data[i * 4 + 1] = worldRoute[i][1];
        data[i * 4 + 2] = worldRoute[i][2];
        data[i * 4 + 3] = 1;
      }
      tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, count, 1, 0, gl.RGBA, gl.FLOAT, data);

      const accent = hexToVec3(accentColor);
      progressRef.current = 0;
      cancelRecordRef.current = false;
      setShaderError(null);
      setReadyBlob(null);
      setRecording(false);
      setSavingVideo(false);
      setProgressPermille(0);
      setPlaying(true);

      const uRes = gl.getUniformLocation(prog, "uRes");
      const uTime = gl.getUniformLocation(prog, "uTime");
      const uProgress = gl.getUniformLocation(prog, "uProgress");
      const uAspect = gl.getUniformLocation(prog, "uAspect");
      const uCamPos = gl.getUniformLocation(prog, "uCamPos");
      const uCamTarget = gl.getUniformLocation(prog, "uCamTarget");
      const uAccent = gl.getUniformLocation(prog, "uAccent");
      const uRunnerPos = gl.getUniformLocation(prog, "uRunnerPos");
      const uRouteTex = gl.getUniformLocation(prog, "uRouteTex");
      const uRouteCount = gl.getUniformLocation(prog, "uRouteCount");

      const sampleWorld = (p01: number): [number, number, number] => {
        const f = Math.max(0, Math.min(1, p01)) * (count - 1);
        const i0 = Math.floor(f);
        const i1 = Math.min(count - 1, i0 + 1);
        const t = f - i0;
        return [
          worldRoute[i0][0] + (worldRoute[i1][0] - worldRoute[i0][0]) * t,
          worldRoute[i0][2] + (worldRoute[i1][2] - worldRoute[i0][2]) * t,
          worldRoute[i0][1] + (worldRoute[i1][1] - worldRoute[i0][1]) * t,
        ];
      };

      const pStart = sampleWorld(0);
      camRef.current = [pStart[0] + 5.5, pStart[1] + 4.8, pStart[2] + 5.5];
      targetRef.current = [pStart[0], pStart[1] + 0.3, pStart[2]];

      let lastTs = performance.now();
      let lastHudTs = 0;
      const startTs = lastTs;
      const durationSec = Math.min(24, Math.max(12, track.totalDistanceM / 150));

      const frame = (now: number) => {
        if (disposed || !gl || !prog || !tex || !vao) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
        lastTs = now;

        // Adaptive DPR guardrail keeps OnePlus 11R cool at locked 60 FPS
        if (dt > 0.028 && dprScaleRef.current > 0.5) {
          dprScaleRef.current = Math.max(0.5, dprScaleRef.current - 0.03);
        }

        if (playingRef.current) {
          const next = progressRef.current + (dt * speedRef.current) / durationSec;
          if (next >= 1) {
            progressRef.current = 1;
            setPlaying(false);
            if (recorderRef.current && recorderRef.current.state !== "inactive") {
              stopRecordingCleanly(false);
            }
          } else {
            progressRef.current = next;
          }
        }

        const p = progressRef.current;
        const runner = sampleWorld(p);
        const ahead = sampleWorld(Math.min(1, p + 0.06));
        const behind = sampleWorld(Math.max(0, p - 0.04));
        const dx = ahead[0] - behind[0];
        const dz = ahead[2] - behind[2];
        const len = Math.hypot(dx, dz) || 1;
        const tx = dx / len;
        const tz = dz / len;

        // Smooth cinema orbit-follow camera behind runner
        const desiredCam: [number, number, number] = [
          runner[0] - tx * 4.4 + tz * 2.2,
          runner[1] + 3.25 + 0.3 * Math.sin(now * 0.0007),
          runner[2] - tz * 4.4 - tx * 2.2,
        ];
        const desiredTarget: [number, number, number] = [
          ahead[0],
          ahead[1] + 0.25,
          ahead[2],
        ];
        camRef.current = [
          damp(camRef.current[0], desiredCam[0], 3.2, dt),
          damp(camRef.current[1], desiredCam[1], 3.2, dt),
          damp(camRef.current[2], desiredCam[2], 3.2, dt),
        ];
        targetRef.current = [
          damp(targetRef.current[0], desiredTarget[0], 4.5, dt),
          damp(targetRef.current[1], desiredTarget[1], 4.5, dt),
          damp(targetRef.current[2], desiredTarget[2], 4.5, dt),
        ];

        const w = Math.max(160, Math.round(canvas.clientWidth * dprScaleRef.current));
        const h = Math.max(120, Math.round(canvas.clientHeight * dprScaleRef.current));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }

        gl.viewport(0, 0, w, h);
        gl.useProgram(prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.uniform1i(uRouteTex, 0);
        gl.uniform1i(uRouteCount, count);
        gl.uniform2f(uRes, w, h);
        gl.uniform1f(uTime, (now - startTs) / 1000);
        gl.uniform1f(uProgress, p);
        gl.uniform1f(uAspect, w / h);
        gl.uniform3f(uCamPos, camRef.current[0], camRef.current[1], camRef.current[2]);
        gl.uniform3f(uCamTarget, targetRef.current[0], targetRef.current[1], targetRef.current[2]);
        gl.uniform3f(uAccent, accent[0], accent[1], accent[2]);
        gl.uniform3f(uRunnerPos, runner[0], runner[1], runner[2]);

        gl.bindVertexArray(vao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null);

        if (now - lastHudTs > 80) {
          lastHudTs = now;
          setProgressPermille(Math.round(p * 1000));
          setHudSample(sampleReplayAtDistance(track, p * track.totalDistanceM));
        }

        rafRef.current = requestAnimationFrame(frame);
      };

      rafRef.current = requestAnimationFrame(frame);
    } catch (err) {
      setShaderError(err instanceof Error ? err.message : "Could not initialize SDF shader.");
    }

    return () => {
      disposed = true;
      cancelRecordRef.current = true;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      recorderRef.current = null;
      captureStreamRef.current?.getTracks().forEach((t) => t.stop());
      captureStreamRef.current = null;
      if (gl) {
        if (prog) gl.deleteProgram(prog);
        if (tex) gl.deleteTexture(tex);
        if (vao) gl.deleteVertexArray(vao);
      }
    };
  }, [open, worldRoute, track, accentColor, stopRecordingCleanly]);

  const handleRecord = () => {
    const canvas = canvasRef.current;
    if (!canvas || typeof canvas.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      toast.error("Video capture isn't supported in this browser.");
      return;
    }
    if (recording && recorderRef.current && recorderRef.current.state !== "inactive") {
      stopRecordingCleanly(false);
      return;
    }

    let stream: MediaStream;
    try {
      stream = canvas.captureStream(30);
    } catch {
      toast.error("Could not capture WebGL canvas on this device.");
      return;
    }
    if (stream.getVideoTracks().length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      toast.error("No video track available from the SDF canvas.");
      return;
    }

    try {
      const supportedMime = [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
        "video/mp4;codecs=avc1",
        "video/mp4",
      ].find(
        (m) => typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(m)
      );
      const rec = new MediaRecorder(stream, supportedMime ? { mimeType: supportedMime } : undefined);
      const resolvedMime = (rec.mimeType || supportedMime || "video/webm").split(";")[0];
      const ext = resolvedMime.includes("mp4") ? "mp4" : "webm";
      const chunks: BlobPart[] = [];
      cancelRecordRef.current = false;
      captureStreamRef.current = stream;
      recorderRef.current = rec;

      rec.ondataavailable = (e) => {
        if (e.data?.size > 0) chunks.push(e.data);
      };
      rec.onerror = () => {
        captureStreamRef.current?.getTracks().forEach((t) => t.stop());
        captureStreamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        toast.error("SDF video recording failed.");
      };
      rec.onstop = () => {
        captureStreamRef.current?.getTracks().forEach((t) => t.stop());
        captureStreamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        if (cancelRecordRef.current) return;
        const blob = new Blob(chunks, { type: resolvedMime });
        if (blob.size > 0) {
          const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "obsidian";
          setReadyBlob({ blob, filename: `stride-${slug}-sdf.${ext}`, mimeType: resolvedMime });
          toast.success("Obsidian SDF video ready to download!");
        } else {
          toast.error("Recording produced an empty video on this device.");
        }
      };

      setReadyBlob(null);
      progressRef.current = 0;
      setSpeedMult(1);
      setPlaying(true);
      setRecording(true);
      rec.start(250);
      toast.info("Recording procedural SDF Obsidian replay (0 KB map tiles)…");
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      captureStreamRef.current = null;
      recorderRef.current = null;
      setRecording(false);
      toast.error("Could not start video recording on this device.");
    }
  };

  const handleSaveBlob = async () => {
    if (!readyBlob) return;
    setSavingVideo(true);
    try {
      const res = await saveMediaFile({
        blob: readyBlob.blob,
        filename: readyBlob.filename,
        mimeType: readyBlob.mimeType,
        title: `${title} · SDF Obsidian`,
        text: `Procedural ray-marched Obsidian replay for ${title}`,
      });
      if (res.method === "cancelled") {
        toast.info("Save cancelled.");
      } else if (!res.ok) {
        toast.error(res.error || "Could not save SDF video.");
      } else {
        toast.success("Obsidian SDF video saved!");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save SDF video.");
    } finally {
      setSavingVideo(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Ray-Marched SDF Obsidian Replay"
    >
      <div className="pt-safe absolute inset-x-0 top-0 z-20 flex items-center justify-between bg-gradient-to-b from-black/85 to-transparent px-4 pb-6 pt-4">
        <div>
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-primary">
            <Sparkles className="h-3 w-3" />
            Ray-Marched SDF · 0 KB Tiles
          </p>
          <h2 className="font-display text-2xl font-bold uppercase tracking-wide">{title}</h2>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant={recording ? "destructive" : "secondary"} onClick={handleRecord}>
            {recording ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Video className="h-3.5 w-3.5" />}
            {recording ? "Stop" : "Record"}
          </Button>
          <Button
            size="icon"
            variant="secondary"
            onClick={() => {
              stopRecordingCleanly(true);
              onClose();
            }}
            aria-label="Close SDF Obsidian Replay"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>
      </div>

      {shaderError || worldRoute.length < 2 ? (
        <div className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-slate-300">
          <div>
            <p className="font-semibold text-white">Obsidian Shader Unavailable</p>
            <p className="mt-1 text-xs">{shaderError || "Need at least 2 valid GPS coordinates."}</p>
          </div>
        </div>
      ) : (
        <canvas ref={canvasRef} className="h-full w-full" />
      )}

      <div className="pb-safe absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-4 pb-5 pt-10">
        {readyBlob && (
          <div className="mx-auto mb-3 flex max-w-xl items-center justify-between rounded-xl border border-accent/40 bg-accent/15 px-3 py-2 text-xs">
            <span className="font-semibold text-emerald-100">SDF Video Ready</span>
            <Button
              size="sm"
              variant="accent"
              disabled={savingVideo}
              onClick={() => void handleSaveBlob()}
            >
              {savingVideo ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  <Share2 className="h-3.5 w-3.5" />
                </>
              )}
              {savingVideo ? "Saving…" : "Save / Share"}
            </Button>
          </div>
        )}

        {hudSample && (
          <div className="mx-auto mb-3 grid max-w-xl grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-white/10 bg-black/55 p-2 backdrop-blur-md">
              <p className="text-[9px] uppercase text-slate-400">Dist</p>
              <p className="metric-value text-base font-bold">{formatDistance(hudSample.cumDistM, unit)}</p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/55 p-2 backdrop-blur-md">
              <p className="text-[9px] uppercase text-slate-400">Pace</p>
              <p className="metric-value text-base font-bold text-accent">
                {formatPace(hudSample.paceSecPerKm, unit)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-black/55 p-2 backdrop-blur-md">
              <p className="text-[9px] uppercase text-slate-400">Elapsed</p>
              <p className="metric-value text-base font-bold">{formatDuration(hudSample.elapsedSec)}</p>
            </div>
          </div>
        )}

        <div className="mx-auto flex max-w-xl items-center gap-3">
          <Button
            size="icon"
            onClick={() => {
              if (progressRef.current >= 0.999) {
                progressRef.current = 0;
                setPlaying(true);
              } else {
                setPlaying((v) => !v);
              }
            }}
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button
            size="icon"
            variant="secondary"
            onClick={() => {
              progressRef.current = 0;
              setPlaying(true);
            }}
          >
            <RotateCcw className="h-4 w-4" />
          </Button>
          <input
            type="range"
            min={0}
            max={1000}
            value={progressPermille}
            onChange={(e) => {
              setPlaying(false);
              progressRef.current = Number(e.target.value) / 1000;
              setProgressPermille(Number(e.target.value));
            }}
            aria-label="Obsidian replay progress"
            className="h-1.5 flex-1 cursor-pointer accent-primary"
          />
          <div className="flex rounded-xl border border-white/15 bg-black/60 p-0.5 text-[11px] font-bold">
            {([1, 2, 4] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpeedMult(s)}
                className={`rounded-lg px-2 py-1 ${speedMult === s ? "bg-primary text-white" : "text-slate-300"}`}
              >
                {s}x
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
