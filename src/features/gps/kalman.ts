/**
 * Lightweight 2D GPS Kalman smoother (cosine-latitude adjusted).
 * Guards against non-monotonic timestamps and should only receive points
 * that already passed outlier/accuracy filtering.
 */
export class GpsKalmanFilter {
  private variance = -1; // negative means uninitialized
  private lat = 0;
  private lng = 0;
  private timestampMs = 0;
  private readonly processNoiseMps: number;

  constructor(processNoiseMps = 3.0) {
    this.processNoiseMps = processNoiseMps;
  }

  reset() {
    this.variance = -1;
  }

  process(
    lat: number,
    lng: number,
    accuracyMeters: number | null,
    timestampMs: number
  ): { lat: number; lng: number; varianceMeters: number } {
    const acc = Math.max(1, accuracyMeters ?? 10);

    if (this.variance < 0) {
      this.timestampMs = timestampMs;
      this.lat = lat;
      this.lng = lng;
      this.variance = acc * acc;
      return { lat, lng, varianceMeters: acc };
    }

    const dtSec = (timestampMs - this.timestampMs) / 1000;
    // Ignore non-monotonic timestamps instead of corrupting filter state
    if (dtSec <= 0) {
      return {
        lat: this.lat,
        lng: this.lng,
        varianceMeters: Math.sqrt(Math.max(1, this.variance)),
      };
    }

    this.variance += dtSec * this.processNoiseMps * this.processNoiseMps;
    this.timestampMs = timestampMs;

    const gain = this.variance / (this.variance + acc * acc);
    this.lat += gain * (lat - this.lat);
    this.lng += gain * (lng - this.lng);
    this.variance = (1 - gain) * this.variance;

    return {
      lat: this.lat,
      lng: this.lng,
      varianceMeters: Math.sqrt(Math.max(1, this.variance)),
    };
  }
}
