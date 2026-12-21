import fs from "fs";
import path from "path";

/**
 * Ensures the generated AndroidManifest.xml declares all permissions required
 * for continuous locked-screen GPS tracking via Android Foreground Location Service.
 * Executed automatically in GitHub Actions after `npx cap add android`.
 */
const manifestPath = path.resolve("android/app/src/main/AndroidManifest.xml");
if (!fs.existsSync(manifestPath)) {
  console.error("AndroidManifest.xml not found at:", manifestPath);
  process.exit(1);
}

let xml = fs.readFileSync(manifestPath, "utf8");

const requiredPermissions = [
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-feature android:name="android.hardware.location.gps" android:required="false" />',
];

const missing = requiredPermissions.filter((perm) => {
  const match = perm.match(/android:name="([^"]+)"/);
  return match && !xml.includes(`android:name="${match[1]}"`);
});

if (missing.length > 0) {
  xml = xml.replace(
    "</manifest>",
    `    <!-- STRIDE AI Background GPS Foreground Service Permissions -->\n    ${missing.join("\n    ")}\n</manifest>`
  );
  fs.writeFileSync(manifestPath, xml, "utf8");
  console.log(`Added ${missing.length} Android permission(s) to AndroidManifest.xml.`);
} else {
  console.log("All required Android permissions are already present.");
}
