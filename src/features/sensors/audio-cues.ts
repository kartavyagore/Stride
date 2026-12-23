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
  const formattedPace = formatPace(params.paceSecPerKm, params.unit);
  let pacePart = "";
  if (formattedPace && formattedPace !== "--:--") {
    const [minsStr, secsStr] = formattedPace.split(":");
    const mins = Number.parseInt(minsStr ?? "0", 10);
    const secs = Number.parseInt(secsStr ?? "0", 10);
    const minWord = mins === 1 ? "minute" : "minutes";
    const secWord = secs === 1 ? "second" : "seconds";
    const spokenPace =
      secs > 0 ? `${mins} ${minWord} ${secs} ${secWord}` : `${mins} ${minWord}`;
    pacePart = ` Pace ${spokenPace} per ${unitWord}.`;
  }
  const hrPart = params.heartRate ? ` Heart rate ${params.heartRate} beats per minute.` : "";
  speakCue(`${unitWord} ${params.splitNumber} complete.${pacePart}${hrPart}`, params.enabled);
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
