import type { Metadata, Viewport } from "next";
import { Barlow, Barlow_Condensed } from "next/font/google";
import { Analytics } from "@vercel/analytics/react";
import { Providers } from "@/components/providers";
import "./globals.css";

const barlow = Barlow({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-barlow",
  display: "swap",
});

const barlowCondensed = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-barlow-condensed",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "STRIDE AI — GPS Fitness Tracking & AI Coaching",
    template: "%s | STRIDE AI",
  },
  description:
    "Production-grade AI-powered GPS fitness tracking platform for running, walking, hiking, and cycling with offline recovery, analytics, and personalized AI coaching.",
  applicationName: "STRIDE AI",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "STRIDE AI",
  },
  icons: {
    icon: "/icons/icon-192.svg",
    apple: { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
  },
};

export const viewport: Viewport = {
  themeColor: "#0B1120",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${barlow.variable} ${barlowCondensed.variable} dark`}>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased selection:bg-primary/30 selection:text-white">
        <Providers>{children}</Providers>
        <Analytics />
      </body>
    </html>
  );
}
