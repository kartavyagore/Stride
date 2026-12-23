"use client";

import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

export interface RealShareResult {
  method: "capacitor_native" | "web_share_file" | "web_share_text" | "download" | "cancelled";
  ok: boolean;
  error?: string;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image data."));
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
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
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
  const { blob, filename, title, text } = params;

  // 1. Native Android/iOS Capacitor Share Sheet (REAL file attachment!)
  if (typeof window !== "undefined" && Capacitor.isNativePlatform()) {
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

  // 2. Web Share API Level 2 with real PNG file attachment
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const file = new File([blob], filename, { type: "image/png" });
    try {
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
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

  // 3. Honest fallback: real PNG download on desktop / browsers without file-share support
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
