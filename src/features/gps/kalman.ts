/**
 * 2D Constant-Velocity GPS Kalman Filter in local tangent-plane meters
 * (cosine-latitude adjusted).
 *
 * State vector: x = [px, py, vx, vy]^T
 *   - px, py: East/North position offsets in meters from the initial reference fix
 *   - vx, vy: East/North velocity components in meters/second
 *
 * Should ONLY receive fixes that have already passed outlier/accuracy filtering.
 * Resets automatically across large GPS gaps or segment breaks so velocity state
 * never extrapolates straight lines across tunnels or screen locks.
 */

const METERS_PER_DEG_LAT = 111_194.9266;
const MAX_GAP_RESET_SEC = 25;

export interface KalmanResult {
  lat: number;
  lng: number;
  varianceMeters: number;
  speedMps: number;
}

export class GpsKalmanFilter {
  private initialized = false;
  private refLat = 0;
  private refLng = 0;
  private cosRefLat = 1;
  private timestampMs = 0;

  // State vector [px, py, vx, vy]
  private px = 0;
  private py = 0;
  private vx = 0;
  private vy = 0;

  // 4x4 symmetric covariance matrix P stored row-major
  private P: number[] = [
    0, 0, 0, 0,
    0, 0, 0, 0,
    0, 0, 0, 0,
    0, 0, 0, 0,
  ];

  // Process acceleration noise std-dev (m/s^2)
  private readonly accelNoiseMps2: number;

  constructor(accelNoiseMps2 = 1.5) {
    this.accelNoiseMps2 = accelNoiseMps2;
  }

  reset() {
    this.initialized = false;
    this.px = 0;
    this.py = 0;
    this.vx = 0;
    this.vy = 0;
    this.timestampMs = 0;
  }

  private toMeters(lat: number, lng: number): [number, number] {
    // Wrap delta longitude to [-180, 180] for antimeridian safety
    const rawDLng = lng - this.refLng;
    const dLng = ((((rawDLng + 180) % 360) + 360) % 360) - 180;
    const x = dLng * METERS_PER_DEG_LAT * this.cosRefLat;
    const y = (lat - this.refLat) * METERS_PER_DEG_LAT;
    return [x, y];
  }

  private toLatLng(x: number, y: number): { lat: number; lng: number } {
    const lat = Math.max(-90, Math.min(90, this.refLat + y / METERS_PER_DEG_LAT));
    const rawLng = this.refLng + x / (METERS_PER_DEG_LAT * Math.max(0.01, this.cosRefLat));
    const lng = ((((rawLng + 180) % 360) + 360) % 360) - 180;
    return { lat, lng };
  }

  private initialize(lat: number, lng: number, accMeters: number, timestampMs: number) {
    this.initialized = true;
    this.refLat = lat;
    this.refLng = lng;
    this.cosRefLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
    this.timestampMs = timestampMs;
    this.px = 0;
    this.py = 0;
    this.vx = 0;
    this.vy = 0;
    const posVar = accMeters * accMeters;
    const velVar = 25; // (5 m/s)^2 initial velocity uncertainty
    this.P = [
      posVar, 0, 0, 0,
      0, posVar, 0, 0,
      0, 0, velVar, 0,
      0, 0, 0, velVar,
    ];
  }

  process(
    lat: number,
    lng: number,
    accuracyMeters: number | null,
    timestampMs: number
  ): KalmanResult {
    const acc =
      accuracyMeters !== null && Number.isFinite(accuracyMeters) && accuracyMeters > 0
        ? Math.max(1, accuracyMeters)
        : 10;

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(timestampMs)) {
      if (this.initialized) {
        const coords = this.toLatLng(this.px, this.py);
        const avgPosVar = (this.P[0] + this.P[5]) * 0.5;
        return {
          lat: coords.lat,
          lng: coords.lng,
          varianceMeters: Math.sqrt(Math.max(1, avgPosVar)),
          speedMps: Math.hypot(this.vx, this.vy),
        };
      }
      return { lat: 0, lng: 0, varianceMeters: acc, speedMps: 0 };
    }

    if (!this.initialized) {
      this.initialize(lat, lng, acc, timestampMs);
      return { lat, lng, varianceMeters: acc, speedMps: 0 };
    }

    const dt = (timestampMs - this.timestampMs) / 1000;

    // Guard against non-monotonic timestamps without corrupting filter state
    if (dt <= 0) {
      const coords = this.toLatLng(this.px, this.py);
      const avgPosVar = (this.P[0] + this.P[5]) * 0.5;
      return {
        lat: coords.lat,
        lng: coords.lng,
        varianceMeters: Math.sqrt(Math.max(1, avgPosVar)),
        speedMps: Math.hypot(this.vx, this.vy),
      };
    }

    // Re-initialize after long GPS gaps so velocity never projects blindly across tunnels/locks
    if (dt > MAX_GAP_RESET_SEC) {
      this.initialize(lat, lng, acc, timestampMs);
      return { lat, lng, varianceMeters: acc, speedMps: 0 };
    }

    this.timestampMs = timestampMs;

    // --- PREDICT STEP (constant velocity model) ---
    this.px += this.vx * dt;
    this.py += this.vy * dt;

    const dt2 = dt * dt;
    const dt3 = dt2 * dt;
    const dt4 = dt3 * dt;
    const q = this.accelNoiseMps2 * this.accelNoiseMps2;

    // F * P * F^T + Q (expanded analytically for speed and stability)
    const p = this.P;
    const p00 = p[0], p02 = p[2];
    const p11 = p[5], p13 = p[7];
    const p20 = p[8], p22 = p[10];
    const p31 = p[13], p33 = p[15];
    const p01 = p[1], p03 = p[3];
    const p10 = p[4], p12 = p[6];
    const p21 = p[9], p23 = p[11];
    const p30 = p[12], p32 = p[14];

    const np00 = p00 + dt * (p20 + p02) + dt2 * p22 + 0.25 * dt4 * q;
    const np02 = p02 + dt * p22 + 0.5 * dt3 * q;
    const np20 = p20 + dt * p22 + 0.5 * dt3 * q;
    const np22 = p22 + dt2 * q;

    const np11 = p11 + dt * (p31 + p13) + dt2 * p33 + 0.25 * dt4 * q;
    const np13 = p13 + dt * p33 + 0.5 * dt3 * q;
    const np31 = p31 + dt * p33 + 0.5 * dt3 * q;
    const np33 = p33 + dt2 * q;

    const np01 = p01 + dt * (p21 + p03) + dt2 * p23;
    const np10 = p10 + dt * (p30 + p12) + dt2 * p32;
    const np03 = p03 + dt * p23;
    const np30 = p30 + dt * p32;
    const np12 = p12 + dt * p32;
    const np21 = p21 + dt * p23;
    const np23 = p23;
    const np32 = p32;

    this.P = [
      np00, np01, np02, np03,
      np10, np11, np12, np13,
      np20, np21, np22, np23,
      np30, np31, np32, np33,
    ];

    // --- UPDATE STEP (measure [zx, zy]) ---
    const [zx, zy] = this.toMeters(lat, lng);
    const ix = zx - this.px;
    const iy = zy - this.py;

    const r = acc * acc;
    // Innovation covariance S = H * P * H^T + R (2x2)
    const s00 = this.P[0] + r;
    const s01 = this.P[1];
    const s10 = this.P[4];
    const s11 = this.P[5] + r;
    const det = s00 * s11 - s01 * s10;
    if (Math.abs(det) < 1e-12) {
      const coords = this.toLatLng(this.px, this.py);
      return {
        lat: coords.lat,
        lng: coords.lng,
        varianceMeters: acc,
        speedMps: Math.hypot(this.vx, this.vy),
      };
    }
    const invS00 = s11 / det;
    const invS01 = -s01 / det;
    const invS10 = -s10 / det;
    const invS11 = s00 / det;

    // Kalman gain K = P * H^T * S^-1 (4x2)
    const K: Array<[number, number]> = [0, 1, 2, 3].map((row) => {
      const pr0 = this.P[row * 4 + 0];
      const pr1 = this.P[row * 4 + 1];
      return [
        pr0 * invS00 + pr1 * invS10,
        pr0 * invS01 + pr1 * invS11,
      ];
    });

    this.px += K[0][0] * ix + K[0][1] * iy;
    this.py += K[1][0] * ix + K[1][1] * iy;
    this.vx += K[2][0] * ix + K[2][1] * iy;
    this.vy += K[3][0] * ix + K[3][1] * iy;

    // Joseph-form covariance update: P = (I - K*H) * P * (I - K*H)^T + K * R * K^T
    // Preserves symmetry and positive semi-definiteness over very long sessions.
    const P = this.P;
    // I - K*H (4x4), where H = [[1,0,0,0],[0,1,0,0]]
    const A = [
      1 - K[0][0], -K[0][1], 0, 0,
      -K[1][0], 1 - K[1][1], 0, 0,
      -K[2][0], -K[2][1], 1, 0,
      -K[3][0], -K[3][1], 0, 1,
    ];
    // AP = A * P
    const AP = new Array<number>(16).fill(0);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          sum += A[i * 4 + k] * P[k * 4 + j];
        }
        AP[i * 4 + j] = sum;
      }
    }
    // nextP = AP * A^T + K * R * K^T (with R = r * I_2)
    const nextP = new Array<number>(16).fill(0);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          sum += AP[i * 4 + k] * A[j * 4 + k];
        }
        sum += r * (K[i][0] * K[j][0] + K[i][1] * K[j][1]);
        nextP[i * 4 + j] = sum;
      }
    }
    // Symmetrize & guard non-negative diagonals
    for (let i = 0; i < 4; i++) {
      nextP[i * 4 + i] = Math.max(0, nextP[i * 4 + i]);
      for (let j = i + 1; j < 4; j++) {
        const avg = 0.5 * (nextP[i * 4 + j] + nextP[j * 4 + i]);
        nextP[i * 4 + j] = avg;
        nextP[j * 4 + i] = avg;
      }
    }
    this.P = nextP;

    const coords = this.toLatLng(this.px, this.py);
    const avgPosVar = (this.P[0] + this.P[5]) * 0.5;
    return {
      lat: coords.lat,
      lng: coords.lng,
      varianceMeters: Math.sqrt(Math.max(1, avgPosVar)),
      speedMps: Math.hypot(this.vx, this.vy),
    };
  }
}
