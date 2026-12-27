"use client";

import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export interface RealShareResult {
  method: "capacitor_native" | "web_share_file" | "web_share_text" | "download" | "cancelled";
  ok: boolean;
  error?: string;
}

const OBJECT_URL_REVOKE_DELAY_MS = 10_000;
const CHUNK_BASE64_THRESHOLD_BYTES = 2 * 1024 * 1024;
const MAX_DOCUMENTS_SAVE_BYTES = 12 * 1024 * 1024;

function arrayBufferToBase64Chunked(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000; // 32 KiB chunks keep call stack & peak memory bounded
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let binary = "";
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    parts.push(binary);
  }
  return btoa(parts.join(""));
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (blob.size > CHUNK_BASE64_THRESHOLD_BYTES) {
    const buffer = await blob.arrayBuffer();
    return arrayBufferToBase64Chunked(buffer);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read file data."));
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Keep object URL alive longer so slow mobile Chrome downloads don't abort mid-read
  window.setTimeout(() => URL.revokeObjectURL(url), OBJECT_URL_REVOKE_DELAY_MS);
}

/**
 * Sanitizes a filename so native Filesystem writes never break on path separators
 * or unexpected characters across Android/iOS.
 */
function sanitizeFilename(filename: string): string {
  const cleaned = filename
    .trim()
    .replace(/[/\\:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-");
  return cleaned || "stride-ai-file";
}

function safeCanShareFiles(file: File): boolean {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") {
    return false;
  }
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

function isUnimplementedPluginError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code ?? "")
      : "";
  return /not implemented|unimplemented/i.test(msg) || /unimplemented/i.test(code);
}

function hasNativeFilePlugins(): { hasFilesystem: boolean; hasShare: boolean } {
  if (typeof window === "undefined") {
    return { hasFilesystem: false, hasShare: false };
  }
  try {
    if (!Capacitor.isNativePlatform()) {
      return { hasFilesystem: false, hasShare: false };
    }
    return {
      hasFilesystem: Capacitor.isPluginAvailable("Filesystem"),
      hasShare: Capacitor.isPluginAvailable("Share"),
    };
  } catch {
    return { hasFilesystem: false, hasShare: false };
  }
}

async function tryWebShareOrDownloadFallback(params: {
  blob: Blob;
  filename: string;
  mimeType: string;
  title: string;
  text?: string;
  apkOutdatedNotice?: boolean;
}): Promise<RealShareResult> {
  const { blob, filename, mimeType, title, text, apkOutdatedNotice = false } = params;
  const typedBlob = blob.type ? blob : new Blob([blob], { type: mimeType });

  // 1. Try Web Share API Level 2 (works in modern Chrome/WebViews even without Capacitor plugins)
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const file = new File([typedBlob], filename, { type: mimeType });
    try {
      if (safeCanShareFiles(file)) {
        await navigator.share({
          title,
          ...(text ? { text } : {}),
          files: [file],
        });
        return { method: "web_share_file", ok: true };
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { method: "cancelled", ok: false };
      }
    }
  }

  // 2. If running inside an outdated Android APK without Filesystem/Share plugins,
  //    tell the user honestly because old Android WebView also ignores <a download> on blob URLs.
  if (apkOutdatedNotice) {
    try {
      triggerBrowserDownload(typedBlob, filename);
    } catch {
      // ignore
    }
    return {
      method: "capacitor_native",
      ok: false,
      error:
        "Your installed Android APK is outdated (missing Filesystem/Share plugins). Download & install the latest APK from GitHub Actions, or open get-fit-asap.vercel.app in Chrome to download immediately.",
    };
  }

  // 3. Standard web/PWA anchor download
  try {
    triggerBrowserDownload(typedBlob, filename);
    return { method: "download", ok: true };
  } catch (err) {
    return {
      method: "download",
      ok: false,
      error: err instanceof Error ? err.message : "Could not save file.",
    };
  }
}

/**
 * Universal real file saver/exporter across Capacitor Android/iOS APK and browsers.
 *
 * - On **Capacitor native**: Android WebView silently ignores `<a download>` on `blob:`/`data:`
 *   URLs. So we encode the blob to base64 (chunked for large videos), optionally attempt
 *   saving small/medium images to `Directory.Documents/STRIDE-AI/` when `preferDocuments` is
 *   requested, and fall back seamlessly to `Directory.Cache` + native `Share.share()` sheet
 *   (where the user can save to Files/Photos or send to WhatsApp/Instagram/Drive/etc.).
 * - On **Web**: triggers a real `<a download>` with a 10s object-URL lifetime so slow mobile
 *   browsers never abort prematurely.
 */
export async function saveMediaFile(params: {
  blob: Blob;
  filename: string;
  mimeType: string;
  title: string;
  text?: string;
  preferDocuments?: boolean;
}): Promise<RealShareResult> {
  const { blob, mimeType, title, text, preferDocuments = false } = params;
  const filename = sanitizeFilename(params.filename);

  if (!blob || blob.size === 0) {
    return {
      method: "download",
      ok: false,
      error: "File is empty (0 bytes) — nothing to save.",
    };
  }

  // 1. Native Android/iOS Capacitor APK
  const { hasFilesystem, hasShare } = hasNativeFilePlugins();
  if (typeof window !== "undefined" && Capacitor.isNativePlatform()) {
    if (!hasFilesystem) {
      return tryWebShareOrDownloadFallback({
        blob,
        filename,
        mimeType,
        title,
        text,
        apkOutdatedNotice: true,
      });
    }

    let base64Data: string;
    try {
      base64Data = await blobToBase64(blob);
    } catch (err) {
      return {
        method: "capacitor_native",
        ok: false,
        error: err instanceof Error ? err.message : "Failed to prepare file data.",
      };
    }

    // Optional direct save to Documents for small/medium images (falls back cleanly if scoped storage rejects)
    if (
      preferDocuments &&
      mimeType.startsWith("image/") &&
      blob.size <= MAX_DOCUMENTS_SAVE_BYTES
    ) {
      try {
        await Filesystem.writeFile({
          path: `STRIDE-AI/${filename}`,
          data: base64Data,
          directory: Directory.Documents,
          recursive: true,
        });
        return { method: "capacitor_native", ok: true };
      } catch (err) {
        if (isUnimplementedPluginError(err)) {
          return tryWebShareOrDownloadFallback({
            blob,
            filename,
            mimeType,
            title,
            text,
            apkOutdatedNotice: true,
          });
        }
        // Scoped storage or permission rejection — fall through to Cache + Share Sheet
      }
    }

    if (!hasShare) {
      return tryWebShareOrDownloadFallback({
        blob,
        filename,
        mimeType,
        title,
        text,
        apkOutdatedNotice: true,
      });
    }

    try {
      const written = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true,
      });

      await Share.share({
        title,
        ...(text ? { text } : {}),
        files: [written.uri],
        dialogTitle: `Save or share ${title}`,
      });

      return { method: "capacitor_native", ok: true };
    } catch (err) {
      if (isUnimplementedPluginError(err)) {
        return tryWebShareOrDownloadFallback({
          blob,
          filename,
          mimeType,
          title,
          text,
          apkOutdatedNotice: true,
        });
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel|dismiss|abort/i.test(msg)) {
        return { method: "cancelled", ok: false };
      }
      return {
        method: "capacitor_native",
        ok: false,
        error:
          msg ||
          "Native Android file save/share failed. Ensure the APK includes @capacitor/filesystem and @capacitor/share.",
      };
    }
  }

  // 2. Web / PWA browsers: real anchor download with safe 10s object-URL lifetime
  try {
    const typedBlob = blob.type ? blob : new Blob([blob], { type: mimeType });
    triggerBrowserDownload(typedBlob, filename);
    return { method: "download", ok: true };
  } catch (err) {
    return {
      method: "download",
      ok: false,
      error: err instanceof Error ? err.message : "Could not save file.",
    };
  }
}

/**
 * 100% REAL image sharing across Android APK (Capacitor) and browsers.
 *
 * - Inside Capacitor Android APK: writes the actual PNG poster into the native
 *   Cache directory and invokes Android's real system Share Sheet with the file
 *   attached so WhatsApp, Instagram Stories, X, Telegram, etc. receive the real image.
 * - Inside mobile/desktop browsers: uses Web Share API Level 2 (`files: [file]`)
 *   when supported, otherwise performs a real PNG file download (never simulates sharing).
 */
export async function sharePosterImage(params: {
  blob: Blob;
  filename: string;
  title: string;
  text: string;
}): Promise<RealShareResult> {
  const { blob, title, text } = params;
  const filename = sanitizeFilename(params.filename);

  if (!blob || blob.size === 0) {
    return {
      method: "download",
      ok: false,
      error: "Poster image is empty (0 bytes). Please wait a moment and try again.",
    };
  }

  const mimeType = blob.type || "image/png";

  // 1. Native Android/iOS Capacitor Share Sheet (REAL file attachment!)
  const { hasFilesystem, hasShare } = hasNativeFilePlugins();
  if (typeof window !== "undefined" && Capacitor.isNativePlatform()) {
    if (!hasFilesystem || !hasShare) {
      return tryWebShareOrDownloadFallback({
        blob,
        filename,
        mimeType,
        title,
        text,
        apkOutdatedNotice: true,
      });
    }

    try {
      const base64Data = await blobToBase64(blob);
      const written = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
        recursive: true,
      });

      await Share.share({
        title,
        text,
        files: [written.uri],
        dialogTitle: "Share STRIDE AI Poster",
      });

      return { method: "capacitor_native", ok: true };
    } catch (err) {
      if (isUnimplementedPluginError(err)) {
        return tryWebShareOrDownloadFallback({
          blob,
          filename,
          mimeType,
          title,
          text,
          apkOutdatedNotice: true,
        });
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel|dismiss|abort/i.test(msg)) {
        return { method: "cancelled", ok: false };
      }
      return {
        method: "capacitor_native",
        ok: false,
        error: msg || "Native Android share failed. Try rebuilding the APK with @capacitor/share.",
      };
    }
  }

  // 2. Web Share API Level 2 with real file attachment
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const file = new File([blob], filename, { type: mimeType });
    try {
      if (safeCanShareFiles(file)) {
        await navigator.share({ title, text, files: [file] });
        return { method: "web_share_file", ok: true };
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return { method: "cancelled", ok: false };
      }
      // Fall through to download so the user always gets the real PNG
    }
  }

  // 3. Honest fallback: real download on desktop / browsers without file-share support
  try {
    triggerBrowserDownload(blob, filename);
    return { method: "download", ok: true };
  } catch (err) {
    return {
      method: "download",
      ok: false,
      error: err instanceof Error ? err.message : "Could not save poster image.",
    };
  }
}

export function isNativeSharePlatform(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Compresses a user-selected camera/gallery photo to <= 1280px JPEG before upload
 * so mobile 4G uploads stay fast and respect Vercel's serverless payload limit.
 */
export async function compressImageForUpload(file: File, maxDim = 1280, quality = 0.82): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= 350_000) {
    return file;
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    const preserveAlpha = file.type === "image/png" || file.type === "image/webp";
    const outputMime = preserveAlpha ? "image/webp" : "image/jpeg";
    const outputExt = preserveAlpha ? "webp" : "jpg";
    if (!preserveAlpha) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.drawImage(bitmap, 0, 0, w, h);

    const compressedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), outputMime, quality)
    );
    if (!compressedBlob || compressedBlob.size >= file.size) return file;
    const safeName = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([compressedBlob], `${safeName}.${outputExt}`, { type: outputMime });
  } finally {
    bitmap.close?.();
  }
}
