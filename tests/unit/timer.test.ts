import { describe, expect, it } from "vitest";
import { useTrackingStore } from "@/stores/tracking-store";

describe("Tracking Store Timer Pause/Resume", () => {
  it("freezes activeTimeSec immediately on pause and resumes without counting paused time", () => {
    const store = useTrackingStore.getState();
    store.reset();

    // Start at t=0
    store.startSession("sess-timer-test", "walking", 100_000);
    // Advance 45 seconds
    store.tickClock(145_000);
    expect(useTrackingStore.getState().activeTimeSec).toBe(45);
    expect(useTrackingStore.getState().elapsedTimeSec).toBe(45);
    expect(useTrackingStore.getState().pausedTimeSec).toBe(0);

    // Pause at t=45s
    store.pauseSession(145_000);
    expect(useTrackingStore.getState().status).toBe("paused");
    expect(useTrackingStore.getState().activeTimeSec).toBe(45);

    // Wait 60 seconds while paused — activeTimeSec MUST stay frozen at 45!
    store.tickClock(205_000);
    expect(useTrackingStore.getState().activeTimeSec).toBe(45);
    expect(useTrackingStore.getState().pausedTimeSec).toBe(60);
    expect(useTrackingStore.getState().elapsedTimeSec).toBe(105);

    // Resume at t=105s and walk 15 more seconds (t=120s)
    store.resumeSession(205_000);
    store.tickClock(220_000);
    expect(useTrackingStore.getState().activeTimeSec).toBe(60);
    expect(useTrackingStore.getState().pausedTimeSec).toBe(60);
    expect(useTrackingStore.getState().elapsedTimeSec).toBe(120);
  });
});
