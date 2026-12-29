"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { RawGnssEpoch } from "./spoof-scanner";
import type { ImuSample } from "./zupt-eskf";

interface StrideTelemetryNativePlugin {
  getCapabilities(): Promise<{
    hasRawGnss: boolean;
    hasAccelerometer: boolean;
    hasGyroscope: boolean;
    androidApi: number;
  }>;
  startGnssMonitor(): Promise<void>;
  stopGnssMonitor(): Promise<void>;
  startImuStream(options: { rateHz?: number }): Promise<void>;
  stopImuStream(): Promise<void>;
  addListener(
    eventName: "gnssEpoch",
    cb: (epoch: RawGnssEpoch) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "imuSample",
    cb: (sample: ImuSample) => void
  ): Promise<PluginListenerHandle>;
}

const StrideTelemetry = registerPlugin<StrideTelemetryNativePlugin>("StrideTelemetry");

/**
 * Safe check: returns true only when running inside a STRIDE AI APK compiled with
 * `scripts/inject-native-telemetry.mjs` (never throws on web or older APKs).
 */
export function isNativeTelemetryAvailable(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return (
      Capacitor.isNativePlatform() &&
      typeof Capacitor.isPluginAvailable === "function" &&
      Capacitor.isPluginAvailable("StrideTelemetry")
    );
  } catch {
    return false;
  }
}

export async function getNativeTelemetryCapabilities() {
  if (!isNativeTelemetryAvailable()) {
    return {
      hasRawGnss: false,
      hasAccelerometer: false,
      hasGyroscope: false,
      androidApi: 0,
    };
  }
  try {
    return await StrideTelemetry.getCapabilities();
  } catch {
    return {
      hasRawGnss: false,
      hasAccelerometer: false,
      hasGyroscope: false,
      androidApi: 0,
    };
  }
}

export async function subscribeNativeGnss(
  onEpoch: (epoch: RawGnssEpoch) => void
): Promise<() => Promise<void>> {
  if (!isNativeTelemetryAvailable()) {
    return async () => {};
  }
  const handle = await StrideTelemetry.addListener("gnssEpoch", onEpoch);
  try {
    await StrideTelemetry.startGnssMonitor();
  } catch (err) {
    await handle.remove().catch(() => {});
    throw err;
  }
  return async () => {
    try {
      await StrideTelemetry.stopGnssMonitor();
    } catch {
      // ignore
    }
    try {
      await handle.remove();
    } catch {
      // ignore
    }
  };
}

/**
 * Starts native Android IMU streaming capped strictly at <= 50 Hz
 * to keep OnePlus 11R thermals cool and battery impact minimal.
 */
export async function subscribeNativeImu(
  onSample: (sample: ImuSample) => void,
  rateHz = 50
): Promise<() => Promise<void>> {
  if (!isNativeTelemetryAvailable()) {
    return async () => {};
  }
  const safeRate = Math.max(10, Math.min(50, Math.round(rateHz)));
  const handle = await StrideTelemetry.addListener("imuSample", onSample);
  try {
    await StrideTelemetry.startImuStream({ rateHz: safeRate });
  } catch (err) {
    await handle.remove().catch(() => {});
    throw err;
  }
  return async () => {
    try {
      await StrideTelemetry.stopImuStream();
    } catch {
      // ignore
    }
    try {
      await handle.remove();
    } catch {
      // ignore
    }
  };
}
