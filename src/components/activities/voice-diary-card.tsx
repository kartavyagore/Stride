"use client";

import * as React from "react";
import { Loader2, Mic, MicOff, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import type { VoiceDiaryNote } from "@/types/domain";
import { formatDateTime } from "@/utils/format";

const MOODS: Array<{ id: NonNullable<VoiceDiaryNote["mood"]>; label: string }> = [
  { id: "great", label: "Great" },
  { id: "good", label: "Good" },
  { id: "okay", label: "Okay" },
  { id: "tired", label: "Tired" },
  { id: "sore", label: "Sore" },
];

type SpeechRecognitionErrorEventLike = { error?: string; message?: string };

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: {
    resultIndex?: number;
    results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>;
  }) => void) | null;
  onerror: ((e?: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function VoiceDiaryCard({
  activityId,
  notes,
  isOwner,
  onNotesChange,
}: {
  activityId: string;
  notes: VoiceDiaryNote[];
  isOwner: boolean;
  onNotesChange: (next: VoiceDiaryNote[]) => void;
}) {
  const recRef = React.useRef<SpeechRecognitionLike | null>(null);
  const startTimeRef = React.useRef<number>(0);
  const baseTextRef = React.useRef<string>("");
  const finalizedTextRef = React.useRef<string>("");
  const [speechSupported, setSpeechSupported] = React.useState(false);
  const [listening, setListening] = React.useState(false);
  const [transcript, setTranscript] = React.useState("");
  const [mood, setMood] = React.useState<VoiceDiaryNote["mood"]>(null);
  const [durationSec, setDurationSec] = React.useState(0);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as unknown as Record<string, unknown>;
    setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  const toggleRecording = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      setDurationSec(Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000)));
      return;
    }

    const w = window as unknown as Record<string, new () => SpeechRecognitionLike>;
    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      toast.info("Voice dictation isn't available here — just type your quick note below.");
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = "en-US";
      baseTextRef.current = transcript.trim();
      finalizedTextRef.current = "";

      rec.onresult = (event) => {
        const startIdx = typeof event.resultIndex === "number" ? event.resultIndex : 0;
        let interim = "";
        for (let i = startIdx; i < event.results.length; i++) {
          const result = event.results[i];
          const chunk = result[0]?.transcript?.trim() ?? "";
          if (!chunk) continue;
          if (result.isFinal) {
            // Avoid duplicating identical consecutive chunks on Android Chrome
            if (!finalizedTextRef.current.endsWith(chunk)) {
              finalizedTextRef.current = [finalizedTextRef.current, chunk]
                .filter(Boolean)
                .join(" ");
            }
          } else {
            interim = [interim, chunk].filter(Boolean).join(" ");
          }
        }
        const combined = [baseTextRef.current, finalizedTextRef.current, interim]
          .filter(Boolean)
          .join(" ");
        setTranscript(combined);
      };
      rec.onerror = (event) => {
        setListening(false);
        const code = event?.error;
        if (code === "not-allowed" || code === "service-not-allowed") {
          toast.error("Microphone permission was denied. Enable mic access in browser/app settings.");
        } else if (code === "audio-capture") {
          toast.error("No microphone was detected on this device.");
        } else if (code === "network") {
          toast.error("Speech recognition failed due to a network error.");
        } else if (code && code !== "aborted" && code !== "no-speech") {
          toast.error(`Microphone error: ${code}. You can type your note below.`);
        }
      };
      rec.onend = () => {
        setListening(false);
        if (startTimeRef.current > 0) {
          setDurationSec(Math.max(1, Math.round((Date.now() - startTimeRef.current) / 1000)));
        }
      };

      recRef.current = rec;
      startTimeRef.current = Date.now();
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      toast.error("Could not start microphone transcription.");
    }
  };

  const handleSave = async () => {
    if (!transcript.trim()) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/activities/${activityId}/journal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transcript: transcript.trim(),
          mood,
          durationSec,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not save diary note.");
        return;
      }
      onNotesChange(data.notes);
      setTranscript("");
      baseTextRef.current = "";
      finalizedTextRef.current = "";
      setMood(null);
      setDurationSec(0);
      toast.success("Voice note saved & tagged for Pattern Finder!");
    } catch {
      toast.error("Network error while saving diary note.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (noteId: string) => {
    try {
      const res = await fetch(
        `/api/activities/${activityId}/journal?noteId=${encodeURIComponent(noteId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        toast.error("Could not delete note.");
        return;
      }
      const data = await res.json();
      onNotesChange(data.notes);
    } catch {
      toast.error("Network error while deleting note.");
    }
  };

  return (
    <Card className="border-border-strong">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase">
          <Mic className="h-5 w-5 text-accent" />
          Voice-Note Micro-Diary
        </CardTitle>
        <Badge variant="info">
          <Sparkles className="h-3 w-3" />
          Auto-Tagged for Patterns
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {isOwner && (
          <div className="space-y-3 rounded-xl border border-border bg-surface p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={listening ? "destructive" : "default"}
                onClick={toggleRecording}
                className={listening ? "animate-pulse" : ""}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                {listening
                  ? "Stop Listening"
                  : speechSupported
                    ? "Speak 10s Note"
                    : "Dictate (Type Below)"}
              </Button>
              <div className="flex flex-wrap gap-1.5">
                {MOODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMood((prev) => (prev === m.id ? null : m.id))}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      mood === m.id
                        ? "border-primary bg-primary text-white"
                        : "border-border bg-card text-muted-foreground hover:text-white"
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <Textarea
              rows={2}
              value={transcript}
              onChange={(e) => {
                const nextVal = e.target.value;
                setTranscript(nextVal);
                if (listening) {
                  baseTextRef.current = nextVal.trim();
                  finalizedTextRef.current = "";
                }
              }}
              placeholder='e.g. "Felt tired at km 2, knee felt fine, breeze was awesome."'
              maxLength={1000}
            />

            <div className="flex justify-end">
              <Button
                size="sm"
                onClick={() => void handleSave()}
                disabled={saving || !transcript.trim()}
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Diary Note
              </Button>
            </div>
          </div>
        )}

        {notes.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Record how your legs, energy, and mood felt right after a workout. STRIDE AI spots
            patterns across your notes over time.
          </p>
        ) : (
          <div className="space-y-2.5">
            {notes.map((note) => (
              <div
                key={note.id}
                className="rounded-xl border border-border bg-card/70 p-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="leading-relaxed text-foreground">&ldquo;{note.transcript}&rdquo;</p>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(note.id)}
                      className="text-muted-foreground hover:text-red-400"
                      aria-label="Delete diary note"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {note.mood && (
                    <Badge variant="accent" className="capitalize text-[10px]">
                      {note.mood}
                    </Badge>
                  )}
                  {note.tags.map((tag) => (
                    <Badge key={tag} variant="secondary" className="text-[10px]">
                      #{tag}
                    </Badge>
                  ))}
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {formatDateTime(note.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
