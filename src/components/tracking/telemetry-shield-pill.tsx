"use client";

import * as React from "react";
import { Radio, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  isNativeTelemetryAvailable,
  subscribeNativeGnss,
  subscribeNativeImu,
} from "@/features/gps/native-telemetry";
import { scanRawGnssEpoch, type GnssIntegrityReport } from "@/features/gps/spoof-scanner";
import { ZuptEskfTracker } from "@/features/gps/zupt-eskf";

/**
 * Compact, opt-in live Telemetry Shield for OnePlus 11R native APK (and graceful web notice).
 * Strictly unsubscribes L1+L5 GNSS and 50 Hz IMU listeners when disabled or workout ends
 * so idle battery impact stays zero.
 */
export function TelemetryShieldPill({ active }: { active: boolean }) {
  const [nativeAvailable, setNativeAvailable] = React.useState(false);
  const [enabled, setEnabled] = React.useState(false);
  const [report, setReport] = React.useState<GnssIntegrityReport | null>(null);
  const [zuptM, setZuptM] = React.useState(0);
  const prevClockBiasRef = React.useRef<number | null>(null);
  const zuptRef = React.useRef(new ZuptEskfTracker());

  React.useEffect(() => {
    setNativeAvailable(isNativeTelemetryAvailable());
  }, []);

  React.useEffect(() => {
    if (!active || !enabled || !nativeAvailable) {
      setReport(null);
      setZuptM(0);
      prevClockBiasRef.current = null;
      return;
    }
    let stopGnss: (() => Promise<void>) | null = null;
    let stopImu: (() => Promise<void>) | null = null;
    let cancelled = false;
    let imuTicks = 0;

    zuptRef.current.resetToGps(0, 0, 0, 0);

    async function start() {
      try {
        const gnssStop = await subscribeNativeGnss((epoch) => {
          if (cancelled) return;
          const r = scanRawGnssEpoch(epoch, prevClockBiasRef.current);
          prevClockBiasRef.current = epoch.clockBiasNanos ?? prevClockBiasRef.current;
          setReport(r);
        });
        if (cancelled) {
          await gnssStop();
          return;
        }
        stopGnss = gnssStop;

        const imuStop = await subscribeNativeImu((sample) => {
          if (cancelled) return;
          zuptRef.current.processImu(sample);
          imuTicks++;
          if (imuTicks % 25 === 0) {
            setZuptM(zuptRef.current.getStats().totalDeadReckonedM);
          }
        }, 50);
        if (cancelled) {
          await imuStop();
          return;
        }
        stopImu = imuStop;
      } catch {
        if (!cancelled) {
          setEnabled(false);
        }
      }
    }

    void start();
    return () => {
      cancelled = true;
      void stopGnss?.();
      void stopImu?.();
    };
  }, [active, enabled, nativeAvailable]);

  if (!nativeAvailable) {
    return (
      <Badge
        variant="secondary"
        className="px-2.5 py-1 text-[10px]"
        title="Install the updated OnePlus 11R APK to enable live L1+L5 GNSS Spoof Scanner & 50 Hz ZUPT Dead-Reckoning."
      >
        <Radio className="h-3 w-3 text-muted-foreground" />
        L1/L5 APK Ready
      </Badge>
    );
  }

  const nominal = !report || report.status === "NOMINAL";
  return (
    <button
      type="button"
      onClick={() => setEnabled((v) => !v)}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
        !enabled
          ? "border-border bg-card text-muted-foreground hover:text-white"
          : nominal
            ? "border-accent/40 bg-accent/15 text-emerald-300"
            : "border-warning/50 bg-warning/15 text-amber-300"
      }`}
    >
      {!enabled ? (
        <>
          <Radio className="h-3 w-3" />
          GNSS Shield Off
        </>
      ) : (
        <>
          {nominal ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}
          <span>
            {report
              ? `${report.status} · L1:${report.constellationSummary.l1Count} L5:${report.constellationSummary.l5Count}`
              : "GNSS Locking…"}
          </span>
          {zuptM > 1 && <span className="text-[10px] opacity-80">· ZUPT {zuptM.toFixed(0)}m</span>}
        </>
      )}
    </button>
  );
}
