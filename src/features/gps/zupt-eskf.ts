/**
 * Tactical Zero-Velocity-Update (ZUPT) Error-State Extended Kalman Filter (ESKF).
 *
 * Designed for GPS-denied tunnels, parking decks, and urban canyons on OnePlus 11R (50 Hz IMU).
 * Uses quaternion attitude integration + GLRT-style stance-phase detection to clamp velocity
 * back to zero during each footstrike, preventing quadratic free-integration drift explosion.
 *
 * All dead-reckoned positions are tagged `isDeadReckoned: true` (Estimated provenance).
 */

export interface ImuSample {
  timestampMs: number;
  /** Accelerometer readings in device frame (m/s^2, including gravity ~9.81). */
  ax: number;
  ay: number;
  az: number;
  /** Gyroscope readings in device frame (rad/s). */
  gx: number;
  gy: number;
  gz: number;
}

export interface ZuptOutputPoint {
  lat: number;
  lng: number;
  speedMps: number;
  distanceDeltaM: number;
  isStance: boolean;
  isDeadReckoned: true;
  headingDeg: number;
}

interface Quat {
  w: number;
  x: number;
  y: number;
  z: number;
}

const GRAVITY = 9.80665;
const METERS_PER_DEG_LAT = 111_320;

function normalizeQuat(q: Quat): Quat {
  const n = Math.hypot(q.w, q.x, q.y, q.z) || 1;
  return { w: q.w / n, x: q.x / n, y: q.y / n, z: q.z / n };
}

function multiplyQuat(a: Quat, b: Quat): Quat {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

function rotateVecByQuat(q: Quat, vx: number, vy: number, vz: number): [number, number, number] {
  // v' = v + 2 * q_vec x (q_vec x v + q.w * v)
  const tx = 2 * (q.y * vz - q.z * vy);
  const ty = 2 * (q.z * vx - q.x * vz);
  const tz = 2 * (q.x * vy - q.y * vx);
  return [
    vx + q.w * tx + (q.y * tz - q.z * ty),
    vy + q.w * ty + (q.z * tx - q.x * tz),
    vz + q.w * tz + (q.x * ty - q.y * tx),
  ];
}

export class ZuptEskfTracker {
  private px = 0; // local East meters from anchor
  private py = 0; // local North meters from anchor
  private vx = 0;
  private vy = 0;
  private q: Quat = { w: 1, x: 0, y: 0, z: 0 };
  private anchorLat = 0;
  private anchorLng = 0;
  private headingRad = 0;
  private lastTsMs: number | null = null;
  private initialized = false;

  // Sliding window for stance-phase GLRT detector (~200 ms at 50 Hz = 10 samples)
  private accMagWin: number[] = [];
  private gyroNormWin: number[] = [];
  private readonly windowSize = 10;

  // Diagonal velocity error variance (simplifies scalar ZUPT Kalman gain cleanly)
  private velVar = 0.05;
  private totalDeadReckonedM = 0;
  private zuptTriggers = 0;

  /** Re-anchor filter whenever real GNSS lock is healthy (< 20 m accuracy). */
  resetToGps(lat: number, lng: number, speedMps = 0, headingDeg = 0): void {
    const safeLat = Number.isFinite(lat) ? Math.max(-90, Math.min(90, lat)) : 0;
    const safeLng = Number.isFinite(lng) ? lng : 0;
    const safeSpeed = Number.isFinite(speedMps) && speedMps >= 0 ? speedMps : 0;
    const safeHeading = Number.isFinite(headingDeg) ? headingDeg : 0;
    this.anchorLat = safeLat;
    this.anchorLng = safeLng;
    this.px = 0;
    this.py = 0;
    this.headingRad = (safeHeading * Math.PI) / 180;
    this.vx = safeSpeed * Math.sin(this.headingRad);
    this.vy = safeSpeed * Math.cos(this.headingRad);
    this.q = { w: 1, x: 0, y: 0, z: 0 };
    this.velVar = 0.04;
    this.accMagWin = [];
    this.gyroNormWin = [];
    this.lastTsMs = null;
    this.initialized = true;
  }

  getStats(): { totalDeadReckonedM: number; zuptTriggers: number; initialized: boolean } {
    return {
      totalDeadReckonedM: Number(this.totalDeadReckonedM.toFixed(1)),
      zuptTriggers: this.zuptTriggers,
      initialized: this.initialized,
    };
  }

  /**
   * Advances the ESKF by one IMU sample and triggers Zero-Velocity Update during stance phases.
   */
  processImu(sample: ImuSample): ZuptOutputPoint | null {
    if (!this.initialized) return null;
    if (
      !Number.isFinite(sample.timestampMs) ||
      !Number.isFinite(sample.ax) ||
      !Number.isFinite(sample.ay) ||
      !Number.isFinite(sample.az) ||
      !Number.isFinite(sample.gx) ||
      !Number.isFinite(sample.gy) ||
      !Number.isFinite(sample.gz)
    ) {
      return null;
    }

    if (this.lastTsMs !== null && sample.timestampMs <= this.lastTsMs) {
      return null;
    }

    const dt =
      this.lastTsMs !== null
        ? Math.max(0.002, Math.min(0.1, (sample.timestampMs - this.lastTsMs) / 1000))
        : 0.02;
    this.lastTsMs = sample.timestampMs;

    // 1. Quaternion attitude propagation via small-angle incremental rotation
    const wx = sample.gx * dt;
    const wy = sample.gy * dt;
    const wz = sample.gz * dt;
    const dq: Quat = normalizeQuat({
      w: 1,
      x: 0.5 * wx,
      y: 0.5 * wy,
      z: 0.5 * wz,
    });
    this.q = normalizeQuat(multiplyQuat(this.q, dq));

    // Track planar heading gently from yaw rate
    const twoPi = Math.PI * 2;
    this.headingRad = (((this.headingRad - wz) % twoPi) + twoPi) % twoPi;

    // 2. Rotate body acceleration to world frame and strip gravity
    const [awx, awy, awz] = rotateVecByQuat(this.q, sample.ax, sample.ay, sample.az);
    const accMag = Math.hypot(sample.ax, sample.ay, sample.az);
    const gyroNorm = Math.hypot(sample.gx, sample.gy, sample.gz);
    const linAx = awx;
    const linAy = awy;
    const linAz = awz - GRAVITY;
    void linAz;

    // 3. Sliding-window GLRT stance-phase detector
    this.accMagWin.push(Math.abs(accMag - GRAVITY));
    this.gyroNormWin.push(gyroNorm);
    if (this.accMagWin.length > this.windowSize) this.accMagWin.shift();
    if (this.gyroNormWin.length > this.windowSize) this.gyroNormWin.shift();

    const meanAccErr =
      this.accMagWin.reduce((s, v) => s + v, 0) / Math.max(1, this.accMagWin.length);
    const meanGyro =
      this.gyroNormWin.reduce((s, v) => s + v, 0) / Math.max(1, this.gyroNormWin.length);
    const isStance = this.accMagWin.length >= 4 && meanAccErr < 0.85 && meanGyro < 0.6;

    // 4. Strapdown velocity & position prediction
    const prevPx = this.px;
    const prevPy = this.py;
    // Clamp rogue accelerometer spikes to protect position stability
    const clampedAx = Math.max(-8, Math.min(8, linAx));
    const clampedAy = Math.max(-8, Math.min(8, linAy));

    this.vx += clampedAx * dt;
    this.vy += clampedAy * dt;
    this.velVar += 0.35 * dt;

    // 5. ZUPT Kalman update: pseudo-measurement v = [0, 0] collapses drift during every stance!
    if (isStance) {
      const rZupt = 0.004;
      const k = this.velVar / (this.velVar + rZupt);
      this.vx -= k * this.vx;
      this.vy -= k * this.vy;
      this.velVar = (1 - k) * this.velVar;
      this.zuptTriggers++;
    } else {
      // Soft physical pedestrian speed cap prevents runaway drift during long GPS dropouts
      const spd = Math.hypot(this.vx, this.vy);
      if (spd > 6.5) {
        const s = 6.5 / spd;
        this.vx *= s;
        this.vy *= s;
      }
    }

    this.px += this.vx * dt;
    this.py += this.vy * dt;

    const deltaM = Math.hypot(this.px - prevPx, this.py - prevPy);
    this.totalDeadReckonedM += deltaM;

    const cosLat = Math.max(0.1, Math.cos((this.anchorLat * Math.PI) / 180));
    const lat = this.anchorLat + this.py / METERS_PER_DEG_LAT;
    const lng = this.anchorLng + this.px / (METERS_PER_DEG_LAT * cosLat);

    return {
      lat,
      lng,
      speedMps: Number(Math.hypot(this.vx, this.vy).toFixed(2)),
      distanceDeltaM: deltaM,
      isStance,
      isDeadReckoned: true,
      headingDeg: ((this.headingRad * 180) / Math.PI + 360) % 360,
    };
  }
}
