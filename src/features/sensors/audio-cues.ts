"use client";

import type { UnitSystem } from "@/types/domain";
import { formatPace } from "@/utils/format";

/**
 * Hands-free audio coaching cues using the browser Web Speech API.
 * Gracefully degrades when unsupported or muted.
 */
export function isSpeechSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function speakCue(message: string, enabled = true): void {
  if (!enabled || !isSpeechSupported()) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.rate = 1.02;
    utterance.pitch = 1.0;
    utterance.volume = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Non-fatal on restricted mobile WebViews
  }
}

export function announceSplitCue(params: {
  splitNumber: number;
  unit: UnitSystem;
  paceSecPerKm: number | null;
  heartRate?: number | null;
  enabled: boolean;
}) {
  const unitWord = params.unit === "mi" ? "mile" : "kilometer";
  const paceStr = formatPace(params.paceSecPerKm, params.unit).replace(":", " minutes ");
  const hrPart = params.heartRate ? `. Heart rate ${params.heartRate} beats per minute.` : ".";
  speakCue(
    `${unitWord} ${params.splitNumber} complete. Pace ${paceStr} seconds per ${unitWord}${hrPart}`,
    params.enabled
  );
}

export function announceIntervalCue(params: {
  phase: string;
  durationSec: number;
  enabled: boolean;
}) {
  const mins = Math.floor(params.durationSec / 60);
  const secs = params.durationSec % 60;
  const dur =
    mins > 0
      ? `${mins} minute${mins === 1 ? "" : "s"}${secs > 0 ? ` ${secs} seconds` : ""}`
      : `${secs} seconds`;
  speakCue(`${params.phase}. ${dur}.`, params.enabled);
}
