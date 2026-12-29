/// <reference lib="webworker" />
import {
  solveGeneticOptimalPacing,
  type PacingSegmentInput,
  type PacingSolverOptions,
} from "./genetic-pacing";

export interface GaWorkerRequest {
  segments: PacingSegmentInput[];
  options: Omit<PacingSolverOptions, "onGeneration">;
}

self.onmessage = (event: MessageEvent<GaWorkerRequest>) => {
  if (!event.data || !Array.isArray(event.data.segments) || !event.data.options) {
    self.postMessage({
      type: "error",
      error: "Invalid genetic pacing worker request payload.",
    });
    return;
  }
  const { segments, options } = event.data;
  try {
    const result = solveGeneticOptimalPacing(segments, {
      ...options,
      onGeneration: (point) => {
        // Throttle progress ticks to every 5th generation to keep messaging lightweight
        if (point.generation === 1 || point.generation % 5 === 0 || point.generation === (options.generations ?? 65)) {
          self.postMessage({ type: "progress", point });
        }
      },
    });
    self.postMessage({ type: "done", result });
  } catch (err) {
    self.postMessage({
      type: "error",
      error: err instanceof Error ? err.message : "Genetic pacing solver failed.",
    });
  }
};
