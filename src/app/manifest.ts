import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "STRIDE AI — GPS Fitness & AI Coaching",
    short_name: "STRIDE AI",
    description:
      "AI-powered GPS fitness tracking platform for running, walking, hiking, and cycling with offline recovery and personalized coaching.",
    start_url: "/dashboard",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#0B1120",
    theme_color: "#EA580C",
    categories: ["fitness", "health", "sports"],
    icons: [
      {
        src: "/icons/icon-192.svg",
        sizes: "192x192",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.svg",
        sizes: "512x512",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.svg",
        sizes: "512x512",
        type: "image/svg+xml",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Start Tracking",
        short_name: "Track",
        description: "Open live GPS activity tracker",
        url: "/track",
      },
      {
        name: "AI Coach",
        short_name: "Coach",
        description: "Chat with STRIDE AI Coach",
        url: "/coach",
      },
    ],
  };
}
