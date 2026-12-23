import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Bot,
  Compass,
  ShieldCheck,
  Smartphone,
  TrendingUp,
  WifiOff,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

const FEATURES = [
  {
    icon: Compass,
    title: "Real-Time GPS Engine",
    description:
      "Browser Geolocation API tracking for running, walking, hiking, and cycling with adaptive jitter filtering, teleport rejection, and hysteresis elevation.",
  },
  {
    icon: WifiOff,
    title: "Offline Recovery Queue",
    description:
      "Every coordinate persists locally in IndexedDB first. Unsynced batches auto-flush with duplicate prevention, interruption detection, and session recovery.",
  },
  {
    icon: Bot,
    title: "Grounded AI Fitness Coach",
    description:
      "Vercel AI SDK agent calling live database tools before every recommendation—clearly labeling measured, calculated, and estimated values.",
  },
  {
    icon: TrendingUp,
    title: "Deep Training Analytics",
    description:
      "Weekly, monthly, quarterly, and yearly volume trends, pace progression, personal records, training consistency, and walking vs running splits.",
  },
  {
    icon: ShieldCheck,
    title: "Privacy-First Security",
    description:
      "Supabase Row Level Security isolates raw GPS tracks to owners. Non-owner views automatically trim start/end zones using your privacy radius.",
  },
  {
    icon: Smartphone,
    title: "Installable Mobile PWA",
    description:
      "Built for one-handed outdoor control with oversized Pause/Resume/Finish targets, dark OLED power efficiency, and honest background-GPS warnings.",
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/15 ring-1 ring-primary/40">
              <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden="true">
                <path
                  d="M4 22 L11 12 L16 18 L22 8 L28 22"
                  fill="none"
                  stroke="#EA580C"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="22" cy="8" r="2.2" fill="#10B981" />
              </svg>
            </div>
            <span className="font-display text-2xl font-bold tracking-wide text-white">
              STRIDE <span className="text-primary">AI</span>
            </span>
          </Link>

          <div className="flex items-center gap-2 sm:gap-3">
            <Button asChild variant="ghost" size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/signup">
                Get started
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden border-b border-border">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-40 right-1/4 h-[480px] w-[480px] rounded-full bg-primary/15 blur-[120px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-1/4 h-[360px] w-[360px] rounded-full bg-accent/10 blur-[110px]"
        />

        <div className="relative mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 lg:grid-cols-12 lg:items-center lg:py-24">
          <div className="space-y-6 lg:col-span-7">
            <Badge variant="default" className="px-3 py-1 text-xs uppercase tracking-widest">
              <Zap className="h-3.5 w-3.5" />
              Next.js 16 · PostGIS · Vercel AI SDK
            </Badge>

            <h1 className="font-display text-5xl font-bold uppercase leading-[0.95] tracking-tight text-white sm:text-7xl">
              Track every mile.
              <br />
              <span className="text-primary">Coach with truth.</span>
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              STRIDE AI is a production-grade GPS fitness platform built for runners,
              walkers, hikers, and cyclists. Record real-world routes on your phone,
              recover sessions offline, analyze splits, and talk to an AI coach backed
              exclusively by your verified training history.
            </p>

            <div className="flex flex-col gap-3 pt-2 sm:flex-row">
              <Button asChild size="xl">
                <Link href="/signup">
                  Create free account
                  <ArrowRight className="h-5 w-5" />
                </Link>
              </Button>
              <Button asChild variant="secondary" size="xl">
                <Link href="/login">Open tracker</Link>
              </Button>
            </div>

            <div className="flex flex-wrap gap-x-6 gap-y-2 pt-2 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-accent" />
                No fake sensor readings
              </span>
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                Row-Level Security &amp; GPS privacy zones
              </span>
              <span className="flex items-center gap-1.5">
                <WifiOff className="h-3.5 w-3.5 text-accent" />
                IndexedDB offline recovery
              </span>
            </div>
          </div>

          {/* Live HUD Concept Preview Card */}
          <div className="lg:col-span-5">
            <Card className="overflow-hidden border-border-strong bg-surface/90 shadow-2xl shadow-black/50">
              <div className="border-b border-border bg-card/80 px-5 py-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-accent" />
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Architecture Blueprint
                  </span>
                </div>
                <span className="text-[11px] font-mono text-muted-foreground">
                  PWA · Vercel
                </span>
              </div>
              <CardContent className="space-y-5 p-6">
                <svg viewBox="0 0 360 150" className="h-36 w-full rounded-xl bg-background/80 border border-border" aria-label="Sample vector route illustration">
                  <defs>
                    <linearGradient id="heroRoute" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#10B981" />
                      <stop offset="100%" stopColor="#EA580C" />
                    </linearGradient>
                  </defs>
                  <path d="M0 30 H360 M0 60 H360 M0 90 H360 M0 120 H360 M60 0 V150 M120 0 V150 M180 0 V150 M240 0 V150 M300 0 V150" stroke="rgba(255,255,255,0.04)" strokeWidth="1" />
                  <path
                    d="M36 118 C62 108, 76 72, 108 64 C138 56, 152 94, 184 82 C214 70, 232 34, 266 42 C292 48, 304 80, 326 62"
                    fill="none"
                    stroke="url(#heroRoute)"
                    strokeWidth="9"
                    strokeLinecap="round"
                    opacity="0.18"
                  />
                  <path
                    d="M36 118 C62 108, 76 72, 108 64 C138 56, 152 94, 184 82 C214 70, 232 34, 266 42 C292 48, 304 80, 326 62"
                    fill="none"
                    stroke="url(#heroRoute)"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                  />
                  <circle cx="36" cy="118" r="5" fill="#10B981" stroke="#0B1120" strokeWidth="2" />
                  <circle cx="326" cy="62" r="5" fill="#EA580C" stroke="#FFFFFF" strokeWidth="2" />
                </svg>

                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl border border-border bg-card p-3">
                    <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      Sports
                    </p>
                    <p className="metric-value mt-1 text-2xl font-bold text-white">4</p>
                    <p className="text-[10px] text-muted-foreground">Run·Walk·Hike·Ride</p>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      AI Tools
                    </p>
                    <p className="metric-value mt-1 text-2xl font-bold text-primary">11</p>
                    <p className="text-[10px] text-muted-foreground">DB-Grounded</p>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-3">
                    <p className="text-[10px] uppercase tracking-widest text-muted-foreground">
                      Formats
                    </p>
                    <p className="metric-value mt-1 text-2xl font-bold text-accent">GPX/TCX</p>
                    <p className="text-[10px] text-muted-foreground">+ FIT Check</p>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-muted-foreground">
                  Preview illustration only — zero fabricated user workouts. Sign in to
                  capture your real GPS coordinates and generate personalized AI reports.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* Feature Grid */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
        <div className="mb-12 max-w-2xl space-y-3">
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">
            Built like serious telemetry software
          </p>
          <h2 className="font-display text-4xl font-bold uppercase tracking-tight text-white sm:text-5xl">
            Every layer engineered for real outdoor training
          </h2>
        </div>

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <Card key={f.title} className="border-border bg-card/80 transition-colors hover:border-primary/40">
                <CardContent className="space-y-3 p-6">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-primary/30">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="text-lg font-semibold text-white">{f.title}</h3>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {f.description}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border bg-surface/60">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:px-6">
          <p className="font-medium text-foreground">STRIDE AI</p>
          <p>Next.js 16 · Supabase PostGIS · Drizzle ORM · MapLibre GL · Serwist PWA · Vercel AI SDK</p>
        </div>
      </footer>
    </div>
  );
}
