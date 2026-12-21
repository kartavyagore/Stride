"use client";

import * as React from "react";
import {
  BatteryCharging,
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  CheckCircle2,
  FileSpreadsheet,
  HeartPulse,
  Info,
  Loader2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  BluetoothHeartRateMonitor,
  isWebBluetoothSupported,
  type BleSensorState,
} from "@/features/sensors/bluetooth-hr";

export function MiBandConnector() {
  const monitorRef = React.useRef<BluetoothHeartRateMonitor | null>(null);
  const [supported, setSupported] = React.useState(false);
  const [sensor, setSensor] = React.useState<BleSensorState>({
    connected: false,
    deviceName: null,
    batteryPct: null,
    bpm: null,
    lastUpdatedMs: null,
    error: null,
  });
  const [connecting, setConnecting] = React.useState(false);
  const [csvFile, setCsvFile] = React.useState<File | null>(null);
  const [importingCsv, setImportingCsv] = React.useState(false);

  React.useEffect(() => {
    setSupported(isWebBluetoothSupported());
    monitorRef.current = new BluetoothHeartRateMonitor();
    return () => {
      monitorRef.current?.disconnect();
    };
  }, []);

  const handleConnectBle = async () => {
    if (!monitorRef.current) return;
    setConnecting(true);
    try {
      const state = await monitorRef.current.connect(
        () => {},
        (next) => setSensor(next)
      );
      if (state.connected) {
        toast.success(`Connected to ${state.deviceName || "Mi Band 3"}! Streaming live BPM.`);
      } else if (state.error) {
        toast.error(state.error);
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = () => {
    monitorRef.current?.disconnect();
    toast.info("Mi Band / HR sensor disconnected.");
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvFile) return;
    setImportingCsv(true);
    try {
      const formData = new FormData();
      formData.append("file", csvFile);
      const res = await fetch("/api/integrations/zepp-life", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Zepp Life import failed.");
        return;
      }
      toast.success(
        `Imported ${data.importedDays} day(s) of ${data.type.toUpperCase()} data from Zepp Life (latest: ${data.latestDate}).`
      );
      setCsvFile(null);
    } finally {
      setImportingCsv(false);
    }
  };

  return (
    <Card className="border-primary/40 bg-gradient-to-br from-primary/10 via-card to-card">
      <CardHeader className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 font-display text-2xl uppercase text-white">
            <HeartPulse className="h-6 w-6 text-primary" />
            Mi Band 3 &amp; Zepp Life Integration
          </CardTitle>
          <Badge variant="accent">Live BLE + CSV Sync</Badge>
        </div>
        <CardDescription>
          Connect your Xiaomi Mi Band 3 live via Web Bluetooth during workouts, or import
          historical daily steps, sleep stages, and heart rate exported from Zepp Life.
        </CardDescription>
      </CardHeader>

      <CardContent className="grid gap-5 lg:grid-cols-2">
        {/* Path 1: Live Web Bluetooth */}
        <div className="space-y-4 rounded-2xl border border-border-strong bg-surface/90 p-5">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Bluetooth className="h-4 w-4 text-info" />
              1. Live Heart Rate Stream (BLE 0x180D)
            </h3>
            {sensor.connected ? (
              <Badge variant="accent">
                <BluetoothConnected className="h-3 w-3" />
                Live
              </Badge>
            ) : (
              <Badge variant="secondary">
                <BluetoothOff className="h-3 w-3" />
                Standby
              </Badge>
            )}
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3">
            <div>
              <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                Live Heart Rate
              </p>
              <p className="metric-value text-4xl font-bold text-white">
                {sensor.bpm ? `${sensor.bpm}` : "--"}{" "}
                <span className="text-base font-normal text-muted-foreground">BPM</span>
              </p>
            </div>
            {sensor.batteryPct !== null && (
              <Badge variant="secondary" className="gap-1">
                <BatteryCharging className="h-3.5 w-3.5 text-accent" />
                {sensor.batteryPct}%
              </Badge>
            )}
          </div>

          {sensor.error && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-amber-200">
              {sensor.error}
            </p>
          )}

          {!supported && (
            <p className="rounded-lg border border-info/30 bg-info/10 p-2.5 text-xs text-sky-200">
              This browser does not expose Web Bluetooth. Use Chrome/Edge on Android or
              desktop for live Mi Band 3 streaming (iOS Safari blocks Web Bluetooth).
            </p>
          )}

          {sensor.connected ? (
            <Button variant="secondary" className="w-full" onClick={handleDisconnect}>
              Disconnect {sensor.deviceName || "Sensor"}
            </Button>
          ) : (
            <Button
              className="w-full"
              onClick={handleConnectBle}
              disabled={!supported || connecting}
            >
              {connecting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Bluetooth className="h-4 w-4" />
              )}
              Pair Mi Band 3 / HR Strap
            </Button>
          )}

          <div className="space-y-1.5 rounded-xl bg-card/60 p-3 text-[11px] leading-relaxed text-muted-foreground">
            <p className="flex items-center gap-1.5 font-semibold text-foreground">
              <Info className="h-3.5 w-3.5 text-info" />
              Zepp Life Setup (Mi Band 3):
            </p>
            <ol className="list-decimal space-y-1 pl-4">
              <li>Open <strong>Zepp Life</strong> → <em>Profile</em> → <em>My Devices</em> → <em>Mi Smart Band 3</em>.</li>
              <li>Enable <strong>Discoverable</strong> (and <strong>Activity Heart Rate Sharing</strong> if shown).</li>
              <li>In Chrome on Android or desktop, tap <strong>Pair Mi Band 3</strong> above (or directly inside the <strong>Live Tracker</strong> screen to record BPM with every GPS point!).</li>
            </ol>
          </div>
        </div>

        {/* Path 2: Zepp Life CSV Export Import */}
        <form
          onSubmit={handleImportCsv}
          className="flex flex-col justify-between space-y-4 rounded-2xl border border-border-strong bg-surface/90 p-5"
        >
          <div className="space-y-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileSpreadsheet className="h-4 w-4 text-accent" />
              2. Import Zepp Life Historical CSV
            </h3>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Zepp Life does not offer a public cloud API for web apps. Export your data
              directly from the app (<em>Profile → Settings → About → Exercising user
              rights → Export data</em>), unzip it, and upload:
            </p>
            <ul className="space-y-1 text-xs text-foreground/85">
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                <code>ACTIVITY.csv</code> — daily steps, distance &amp; calories
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                <code>SLEEP.csv</code> — deep, light &amp; awake minutes
              </li>
              <li className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-accent" />
                <code>HEARTRATE_AUTO.csv</code> — daily avg/min/max BPM
              </li>
            </ul>

            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setCsvFile(e.target.files?.[0] ?? null)}
              className="block w-full rounded-xl border border-dashed border-border-strong bg-card p-3 text-xs text-muted-foreground file:mr-3 file:rounded-lg file:border-0 file:bg-accent file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-accent-foreground"
            />
          </div>

          <Button type="submit" variant="accent" className="w-full" disabled={!csvFile || importingCsv}>
            {importingCsv ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            Import Zepp Life CSV to Health Dashboard
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
