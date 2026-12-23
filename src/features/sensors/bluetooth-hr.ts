"use client";

/**
 * Web Bluetooth Heart Rate Sensor Client (Standard GATT 0x180D / 0x2A37)
 * Compatible with:
 * - Xiaomi Mi Band 3 (when "Discoverable" / "Heart rate sharing" is enabled in Zepp Life)
 * - Polar H9 / H10 / Verity Sense
 * - Garmin HRM-Dual / HRM-Pro
 * - Wahoo TICKR
 *
 * NOTE: Web Bluetooth is supported in Chromium browsers (Chrome, Edge, Brave, Opera)
 * on Android, Windows, macOS, and Linux. iOS Safari does NOT support Web Bluetooth.
 */

const HEART_RATE_SERVICE = 0x180d;
const HEART_RATE_MEASUREMENT = 0x2a37;
const BATTERY_SERVICE = 0x180f;
const BATTERY_LEVEL_CHAR = 0x2a19;

export interface BleHeartRateReading {
  bpm: number;
  rrIntervalsMs: number[];
  sensorContact: boolean | null;
  timestampMs: number;
}

export interface BleSensorState {
  connected: boolean;
  deviceName: string | null;
  batteryPct: number | null;
  bpm: number | null;
  lastUpdatedMs: number | null;
  error: string | null;
}

interface BluetoothCharacteristicLike extends EventTarget {
  value?: DataView | null;
  startNotifications: () => Promise<BluetoothCharacteristicLike>;
  readValue: () => Promise<DataView>;
}

interface BluetoothRemoteGattServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothRemoteGattServerLike>;
  disconnect: () => void;
  getPrimaryService: (service: number) => Promise<{
    getCharacteristic: (char: number) => Promise<BluetoothCharacteristicLike>;
  }>;
}

interface BluetoothDeviceLike extends EventTarget {
  name?: string;
  gatt?: BluetoothRemoteGattServerLike;
}

export function isWebBluetoothSupported(): boolean {
  if (typeof navigator === "undefined") return false;
  return "bluetooth" in navigator;
}

/**
 * Parses a standard Bluetooth GATT Heart Rate Measurement packet (0x2A37).
 */
export function parseHeartRateMeasurement(data: DataView, nowMs = Date.now()): BleHeartRateReading {
  if (!data || data.byteLength < 2) {
    throw new RangeError(`Heart Rate packet too short (${data?.byteLength ?? 0} bytes).`);
  }

  const flags = data.getUint8(0);
  const isUint16 = (flags & 0x01) !== 0;
  const sensorContactSupported = (flags & 0x04) !== 0;
  const sensorContactDetected = (flags & 0x02) !== 0;
  const energyExpendedPresent = (flags & 0x08) !== 0;
  const rrPresent = (flags & 0x10) !== 0;

  let offset = 1;
  const hrByteLength = isUint16 ? 2 : 1;
  if (offset + hrByteLength > data.byteLength) {
    throw new RangeError(
      `Heart Rate packet truncated: expected ${hrByteLength} HR byte(s) at offset ${offset}, got ${data.byteLength} total.`
    );
  }
  const bpm = isUint16 ? data.getUint16(offset, true) : data.getUint8(offset);
  offset += hrByteLength;

  if (energyExpendedPresent) {
    if (offset + 2 > data.byteLength) {
      return {
        bpm,
        rrIntervalsMs: [],
        sensorContact: sensorContactSupported ? sensorContactDetected : null,
        timestampMs: nowMs,
      };
    }
    offset += 2;
  }

  const rrIntervalsMs: number[] = [];
  if (rrPresent) {
    while (offset + 1 < data.byteLength) {
      // Bluetooth spec encodes RR intervals in 1/1024 second units
      const rrRaw = data.getUint16(offset, true);
      rrIntervalsMs.push(Math.round((rrRaw / 1024) * 1000));
      offset += 2;
    }
  }

  return {
    bpm,
    rrIntervalsMs,
    sensorContact: sensorContactSupported ? sensorContactDetected : null,
    timestampMs: nowMs,
  };
}

const HR_STALE_MS = 15_000;

export class BluetoothHeartRateMonitor {
  private device: BluetoothDeviceLike | null = null;
  private characteristic: BluetoothCharacteristicLike | null = null;
  private onReadingCb: ((reading: BleHeartRateReading) => void) | null = null;
  private onStateCb: ((state: BleSensorState) => void) | null = null;
  private connectSeq = 0;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private state: BleSensorState = {
    connected: false,
    deviceName: null,
    batteryPct: null,
    bpm: null,
    lastUpdatedMs: null,
    error: null,
  };

  private clearStaleTimer() {
    if (this.staleTimer !== null) {
      clearTimeout(this.staleTimer);
      this.staleTimer = null;
    }
  }

  private scheduleStaleExpiry() {
    this.clearStaleTimer();
    this.staleTimer = setTimeout(() => {
      if (this.state.connected && this.state.bpm !== null) {
        this.emitState({ bpm: null });
      }
    }, HR_STALE_MS);
  }

  private detachHandles(
    device: BluetoothDeviceLike | null,
    characteristic: BluetoothCharacteristicLike | null
  ) {
    try {
      characteristic?.removeEventListener(
        "characteristicvaluechanged",
        this.handleNotification
      );
      device?.removeEventListener("gattserverdisconnected", this.handleDisconnect);
      if (device?.gatt?.connected) {
        device.gatt.disconnect();
      }
    } catch {
      // ignore cleanup errors
    }
  }

  private emitState(patch: Partial<BleSensorState>) {
    this.state = { ...this.state, ...patch };
    this.onStateCb?.(this.state);
  }

  private handleNotification = (event: Event) => {
    const target = event.target as BluetoothCharacteristicLike | null;
    if (!target?.value) return;
    try {
      const reading = parseHeartRateMeasurement(target.value);
      if (reading.bpm >= 30 && reading.bpm <= 240) {
        this.emitState({
          bpm: reading.bpm,
          lastUpdatedMs: reading.timestampMs,
          error: null,
        });
        this.scheduleStaleExpiry();
        this.onReadingCb?.(reading);
      }
    } catch {
      // Ignore malformed/truncated BLE notification packets
    }
  };

  private handleDisconnect = () => {
    this.clearStaleTimer();
    this.emitState({
      connected: false,
      bpm: null,
      error: "Sensor disconnected. Tap Reconnect to resume live HR streaming.",
    });
  };

  async connect(
    onReading: (reading: BleHeartRateReading) => void,
    onState: (state: BleSensorState) => void
  ): Promise<BleSensorState> {
    const seq = ++this.connectSeq;
    // Tear down any previous connection/listeners before reconnecting
    this.clearStaleTimer();
    this.detachHandles(this.device, this.characteristic);
    this.device = null;
    this.characteristic = null;

    this.onReadingCb = onReading;
    this.onStateCb = onState;

    if (!isWebBluetoothSupported()) {
      const msg =
        "Web Bluetooth is not supported in this browser. Use Chrome/Edge on Android or desktop. (iOS Safari does not support Web Bluetooth — use Zepp Life CSV export instead.)";
      this.emitState({ connected: false, error: msg });
      return this.state;
    }

    let localDevice: BluetoothDeviceLike | null = null;
    let localChar: BluetoothCharacteristicLike | null = null;

    try {
      const bt = (
        navigator as Navigator & {
          bluetooth: {
            requestDevice: (opts: {
              filters?: Array<{ services?: number[]; namePrefix?: string }>;
              optionalServices?: number[];
            }) => Promise<BluetoothDeviceLike>;
          };
        }
      ).bluetooth;

      // Filter explicitly for standard Heart Rate Service (Mi Band 3, Polar, Garmin, Wahoo)
      // plus Mi Band name prefixes in case a firmware build omits 0x180D from ad packets.
      const device = await bt.requestDevice({
        filters: [
          { services: [HEART_RATE_SERVICE] },
          { namePrefix: "Mi Band" },
          { namePrefix: "MI Band" },
          { namePrefix: "Mi Smart Band" },
          { namePrefix: "Amazfit" },
        ],
        optionalServices: [HEART_RATE_SERVICE, BATTERY_SERVICE],
      });

      // Abort cleanly if disconnect() or a newer connect() started while awaiting pairing
      if (seq !== this.connectSeq) {
        this.detachHandles(device, null);
        return this.state;
      }

      localDevice = device;
      this.device = device;
      device.addEventListener("gattserverdisconnected", this.handleDisconnect);

      if (!device.gatt) {
        throw new Error("Selected Bluetooth device does not expose a GATT server.");
      }

      const server = await device.gatt.connect();
      if (seq !== this.connectSeq) {
        this.detachHandles(localDevice, null);
        return this.state;
      }

      const hrService = await server.getPrimaryService(HEART_RATE_SERVICE);
      const hrChar = await hrService.getCharacteristic(HEART_RATE_MEASUREMENT);
      if (seq !== this.connectSeq) {
        this.detachHandles(localDevice, null);
        return this.state;
      }

      localChar = hrChar;
      this.characteristic = hrChar;
      hrChar.addEventListener("characteristicvaluechanged", this.handleNotification);
      await hrChar.startNotifications();

      if (seq !== this.connectSeq) {
        this.detachHandles(localDevice, localChar);
        return this.state;
      }

      // Best-effort battery read (Mi Band 3 exposes 0x180F/0x2A19 on most firmware)
      let batteryPct: number | null = null;
      try {
        const batService = await server.getPrimaryService(BATTERY_SERVICE);
        const batChar = await batService.getCharacteristic(BATTERY_LEVEL_CHAR);
        const batVal = await batChar.readValue();
        if (batVal.byteLength >= 1) {
          batteryPct = batVal.getUint8(0);
        }
      } catch {
        // Optional battery service not exposed by all straps
      }

      if (seq !== this.connectSeq) {
        this.detachHandles(localDevice, localChar);
        return this.state;
      }

      this.emitState({
        connected: true,
        deviceName: device.name || "Heart Rate Sensor",
        batteryPct,
        error: null,
      });

      return this.state;
    } catch (err) {
      this.detachHandles(localDevice, localChar);
      if (seq === this.connectSeq) {
        this.device = null;
        this.characteristic = null;
        const message =
          err instanceof Error
            ? err.name === "NotFoundError"
              ? "Pairing cancelled or no Heart Rate sensor found. On Mi Band 3, enable Discoverable / Activity Heart Rate Sharing inside Zepp Life."
              : err.message
            : "Bluetooth pairing failed.";
        this.emitState({ connected: false, error: message });
      }
      return this.state;
    }
  }

  disconnect() {
    this.connectSeq += 1;
    this.clearStaleTimer();
    this.detachHandles(this.device, this.characteristic);
    this.device = null;
    this.characteristic = null;
    this.emitState({
      connected: false,
      deviceName: null,
      batteryPct: null,
      bpm: null,
      lastUpdatedMs: null,
      error: null,
    });
  }
}
