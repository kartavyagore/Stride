"use client";

/**
 * Cross-platform athletic haptic feedback using the Vibration API.
 * Gracefully no-ops on desktop / iOS Safari where navigator.vibrate is unavailable.
 */
export type HapticEvent =
  | "start"
  | "pause"
  | "resume"
  | "split"
  | "finish"
  | "off_route"
  | "ghost_pass";

const PATTERNS: Record<HapticEvent, number | number[]> = {
  start: 60,
  pause: [40, 60, 40],
  resume: [35, 45, 70],
  split: [50, 50, 50, 50, 90],
  finish: [80, 50, 140],
  off_route: [120, 80, 120],
  ghost_pass: [30, 40, 30],
};

export function triggerHaptic(event: HapticEvent, enabled = true): void {
  if (!enabled || typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return;
  }
  try {
    navigator.vibrate(PATTERNS[event]);
  } catch {
    // Non-fatal on restricted WebViews
  }
}
