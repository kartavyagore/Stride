"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";

export interface NativeBgLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  altitudeAccuracy: number | null;
  bearing: number | null;
  speed: number | null;
  simulated: boolean;
  time: number | null;
}

export interface NativeBgError {
  code?: string;
  message?: string;
}

interface BackgroundGeolocationPlugin {
  addWatcher(
    options: {
      backgroundMessage?: string;
      backgroundTitle?: string;
      requestPermissions?: boolean;
      stale?: boolean;
      distanceFilter?: number;
    },
    callback: (location?: NativeBgLocation, error?: NativeBgError) => void
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
  openSettings(): Promise<void>;
}

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>(
  "BackgroundGeolocation"
);

/**
 * Returns true when running inside the STRIDE AI Capacitor Android/iOS native shell,
 * where a real OS Foreground Location Service keeps GPS alive while screen is locked.
 */
export function isNativeBackgroundGpsAvailable(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function startNativeBackgroundGps(params: {
  title: string;
  message: string;
  distanceFilterMeters?: number;
  dropSimulated?: boolean;
  onLocation: (location: NativeBgLocation) => void;
  onError: (error: NativeBgError) => void;
}): Promise<string> {
  const dropSimulated = params.dropSimulated ?? true;
  return BackgroundGeolocation.addWatcher(
    {
      backgroundTitle: params.title,
      backgroundMessage: params.message,
      requestPermissions: true,
      stale: false,
      distanceFilter: params.distanceFilterMeters ?? 2,
    },
    (location, error) => {
      if (error) {
        params.onError(error);
        return;
      }
      if (location) {
        if (dropSimulated && location.simulated) {
          return;
        }
        params.onLocation(location);
      }
    }
  );
}

export async function stopNativeBackgroundGps(watcherId: string): Promise<void> {
  try {
    await BackgroundGeolocation.removeWatcher({ id: watcherId });
  } catch {
    // ignore cleanup errors if watcher already stopped
  }
}

export async function openNativeLocationSettings(): Promise<void> {
  try {
    await BackgroundGeolocation.openSettings();
  } catch {
    // ignore on web
  }
}
