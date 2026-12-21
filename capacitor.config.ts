import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.strideai.fitness",
  appName: "STRIDE AI",
  webDir: "capacitor-web",
  server: {
    // Loads your live Vercel deployment directly so UI/analytics/AI updates
    // reach your phone instantly without rebuilding the APK.
    // The native Android Foreground Location Service plugin is injected automatically.
    url: process.env.CAPACITOR_SERVER_URL || "https://get-fit-asap.vercel.app",
    cleartext: false,
    androidScheme: "https",
    allowNavigation: [
      "get-fit-asap.vercel.app",
      "*.supabase.co",
      "accounts.google.com",
      "basemaps.cartocdn.com",
    ],
  },
  android: {
    backgroundColor: "#0B1120",
    allowMixedContent: false,
  },
};

export default config;
