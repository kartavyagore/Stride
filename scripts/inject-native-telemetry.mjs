import fs from "fs";
import path from "path";

/**
 * Injects the STRIDE AI native Android telemetry plugin (`StrideTelemetryPlugin.java`)
 * exposing real dual-frequency GNSS (L1 + L5 `GnssMeasurementsEvent`) and 50 Hz IMU
 * (`SensorManager` accel + gyro) strictly while actively started during a workout.
 *
 * Executed automatically in GitHub Actions after `npx cap add android`.
 */

const javaRoot = path.resolve("android/app/src/main/java");
if (!fs.existsSync(javaRoot)) {
  console.error("Android java source root not found:", javaRoot);
  process.exit(1);
}

// Recursively locate MainActivity.java inside the generated Capacitor package
function findFile(dir, targetName) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(full, targetName);
      if (hit) return hit;
    } else if (entry.name === targetName) {
      return full;
    }
  }
  return null;
}

const mainActivityPath = findFile(javaRoot, "MainActivity.java");
if (!mainActivityPath) {
  console.error("Could not locate MainActivity.java under", javaRoot);
  process.exit(1);
}

const mainActivitySrc = fs.readFileSync(mainActivityPath, "utf8");
const pkgMatch = mainActivitySrc.match(/package\s+([\w.]+)\s*;/);
const pkgName = pkgMatch ? pkgMatch[1] : "app.strideai.fitness";
const pluginDir = path.dirname(mainActivityPath);
const pluginPath = path.join(pluginDir, "StrideTelemetryPlugin.java");

const pluginJava = `package ${pkgName};

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.GnssClock;
import android.location.GnssMeasurement;
import android.location.GnssMeasurementsEvent;
import android.location.GnssStatus;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "StrideTelemetry")
public class StrideTelemetryPlugin extends Plugin implements SensorEventListener {
    private LocationManager locationManager;
    private SensorManager sensorManager;
    private GnssMeasurementsEvent.Callback gnssCallback;
    private Sensor accelSensor;
    private Sensor gyroSensor;

    private final float[] lastAcc = new float[3];
    private final float[] lastGyro = new float[3];
    private boolean hasAcc = false;
    private boolean hasGyro = false;
    private long lastGnssEmitMs = 0L;
    private long lastImuEmitMs = 0L;
    private long minImuIntervalMs = 20L; // 50 Hz max

    @Override
    public void load() {
        Context ctx = getContext();
        locationManager = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        sensorManager = (SensorManager) ctx.getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager != null) {
            accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
            gyroSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
        }
    }

    @PluginMethod
    public void getCapabilities(PluginCall call) {
        JSObject ret = new JSObject();
        boolean hasGpsFeature = getContext().getPackageManager()
                .hasSystemFeature(PackageManager.FEATURE_LOCATION_GPS);
        ret.put("hasRawGnss", Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && locationManager != null && hasGpsFeature);
        ret.put("hasAccelerometer", accelSensor != null);
        ret.put("hasGyroscope", gyroSensor != null);
        ret.put("androidApi", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    private String constellationName(int type) {
        if (type == GnssStatus.CONSTELLATION_GPS) return "GPS";
        if (type == GnssStatus.CONSTELLATION_GLONASS) return "GLONASS";
        if (type == GnssStatus.CONSTELLATION_GALILEO) return "GALILEO";
        if (type == GnssStatus.CONSTELLATION_BEIDOU) return "BEIDOU";
        if (type == GnssStatus.CONSTELLATION_QZSS) return "QZSS";
        return "OTHER";
    }

    @PluginMethod
    public void startGnssMonitor(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N || locationManager == null) {
            call.resolve();
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("ACCESS_FINE_LOCATION permission not granted.");
            return;
        }
        stopGnssInternal();

        gnssCallback = new GnssMeasurementsEvent.Callback() {
            @Override
            public void onGnssMeasurementsReceived(GnssMeasurementsEvent event) {
                if (event == null || event.getMeasurements() == null) return;
                long now = System.currentTimeMillis();
                // Throttle to 1 Hz to keep WebView & battery ultra-light
                if (now - lastGnssEmitMs < 950L) return;
                lastGnssEmitMs = now;

                JSObject payload = new JSObject();
                payload.put("timestampMs", now);
                GnssClock clock = event.getClock();
                if (clock != null && clock.hasBiasNanos() && Double.isFinite(clock.getBiasNanos())) {
                    payload.put("clockBiasNanos", clock.getBiasNanos());
                }

                JSArray list = new JSArray();
                for (GnssMeasurement m : event.getMeasurements()) {
                    if (m == null || !Double.isFinite(m.getCn0DbHz())) continue;
                    JSObject sv = new JSObject();
                    sv.put("svid", m.getSvid());
                    sv.put("constellation", constellationName(m.getConstellationType()));
                    sv.put("cn0DbHz", m.getCn0DbHz());
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && m.hasCarrierFrequencyHz() && Float.isFinite(m.getCarrierFrequencyHz())) {
                        sv.put("carrierFreqHz", m.getCarrierFrequencyHz());
                    }
                    if (Double.isFinite(m.getTimeOffsetNanos())) {
                        sv.put("timeOffsetNanos", m.getTimeOffsetNanos());
                    }
                    sv.put("receivedSvTimeNanos", m.getReceivedSvTimeNanos());
                    sv.put("multipathIndicator", m.getMultipathIndicator());
                    list.put(sv);
                }
                payload.put("measurements", list);
                notifyListeners("gnssEpoch", payload);
            }
        };

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                locationManager.registerGnssMeasurementsCallback(
                        ContextCompat.getMainExecutor(getContext()),
                        gnssCallback
                );
            } else {
                locationManager.registerGnssMeasurementsCallback(
                        gnssCallback,
                        new Handler(Looper.getMainLooper())
                );
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to start GNSS measurement callback: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopGnssMonitor(PluginCall call) {
        stopGnssInternal();
        call.resolve();
    }

    private void stopGnssInternal() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && locationManager != null && gnssCallback != null) {
            try {
                locationManager.unregisterGnssMeasurementsCallback(gnssCallback);
            } catch (Exception ignored) {}
            gnssCallback = null;
        }
    }

    @PluginMethod
    public void startImuStream(PluginCall call) {
        if (sensorManager == null) {
            call.resolve();
            return;
        }
        int rateHz = call.getInt("rateHz", 50);
        if (rateHz < 10) rateHz = 10;
        if (rateHz > 50) rateHz = 50; // Hard thermal & battery cap for OnePlus 11R
        minImuIntervalMs = Math.max(20L, 1000L / rateHz);
        int periodUs = rateHz > 0 ? (1000000 / rateHz) : 20000;

        stopImuInternal();
        if (accelSensor != null) {
            sensorManager.registerListener(this, accelSensor, periodUs);
        }
        if (gyroSensor != null) {
            sensorManager.registerListener(this, gyroSensor, periodUs);
        }
        call.resolve();
    }

    @PluginMethod
    public void stopImuStream(PluginCall call) {
        stopImuInternal();
        call.resolve();
    }

    private void stopImuInternal() {
        if (sensorManager != null) {
            try {
                sensorManager.unregisterListener(this);
            } catch (Exception ignored) {}
        }
        hasAcc = false;
        hasGyro = false;
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.sensor == null || event.values == null || event.values.length < 3) return;
        if (!Float.isFinite(event.values[0]) || !Float.isFinite(event.values[1]) || !Float.isFinite(event.values[2])) {
            return;
        }
        if (event.sensor.getType() == Sensor.TYPE_ACCELEROMETER) {
            lastAcc[0] = event.values[0];
            lastAcc[1] = event.values[1];
            lastAcc[2] = event.values[2];
            hasAcc = true;
        } else if (event.sensor.getType() == Sensor.TYPE_GYROSCOPE) {
            lastGyro[0] = event.values[0];
            lastGyro[1] = event.values[1];
            lastGyro[2] = event.values[2];
            hasGyro = true;
        }

        if (!hasAcc) return;
        long now = System.currentTimeMillis();
        if (now - lastImuEmitMs < minImuIntervalMs) return;
        lastImuEmitMs = now;

        JSObject sample = new JSObject();
        sample.put("timestampMs", now);
        sample.put("ax", lastAcc[0]);
        sample.put("ay", lastAcc[1]);
        sample.put("az", lastAcc[2]);
        sample.put("gx", hasGyro ? lastGyro[0] : 0.0f);
        sample.put("gy", hasGyro ? lastGyro[1] : 0.0f);
        sample.put("gz", hasGyro ? lastGyro[2] : 0.0f);
        notifyListeners("imuSample", sample);
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    protected void handleOnDestroy() {
        stopGnssInternal();
        stopImuInternal();
        super.handleOnDestroy();
    }
}
`;

fs.writeFileSync(pluginPath, pluginJava, "utf8");
console.log("Wrote StrideTelemetryPlugin.java to:", pluginPath);

// Register StrideTelemetryPlugin in MainActivity.java if not already registered
if (!mainActivitySrc.includes("StrideTelemetryPlugin.class")) {
  let updated = mainActivitySrc;
  if (!updated.includes("import android.os.Bundle;")) {
    updated = updated.replace(
      /(package\s+[\w.]+;\s*)/,
      "$1\nimport android.os.Bundle;\n"
    );
  }
  if (updated.includes("super.onCreate(")) {
    updated = updated.replace(
      /(super\.onCreate\([^)]*\);)/,
      "registerPlugin(StrideTelemetryPlugin.class);\n        $1"
    );
  } else {
    updated = updated.replace(
      /public class MainActivity extends BridgeActivity\s*\{/,
      `public class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        registerPlugin(StrideTelemetryPlugin.class);\n        super.onCreate(savedInstanceState);\n    }\n`
    );
  }
  if (!updated.includes("StrideTelemetryPlugin.class")) {
    console.error("Failed to register StrideTelemetryPlugin inside MainActivity.java — check class signature.");
    process.exit(1);
  }
  fs.writeFileSync(mainActivityPath, updated, "utf8");
  console.log("Registered StrideTelemetryPlugin inside MainActivity.java.");
} else {
  console.log("StrideTelemetryPlugin already registered in MainActivity.java.");
}
