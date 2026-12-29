/// <reference lib="webworker" />
import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { NetworkOnly, Serwist } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Never cache live auth, sync, or AI streaming API calls
    {
      matcher: ({ url }) =>
        url.pathname.startsWith("/api/ai/") ||
        url.pathname.startsWith("/api/auth/") ||
        url.pathname.startsWith("/api/account/") ||
        url.pathname.startsWith("/api/beacon/") ||
        url.pathname.startsWith("/api/activities/sync") ||
        url.pathname.startsWith("/api/activities/finalize"),
      handler: new NetworkOnly(),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: "/offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

// Best-effort Background Sync wakeup for queued GPS batches
self.addEventListener("sync", (event) => {
  if (event.tag === "stride-gps-sync") {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: "STRIDE_FLUSH_GPS_QUEUE" });
        }
      })
    );
  }
});

serwist.addEventListeners();
