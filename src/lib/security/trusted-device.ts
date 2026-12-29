import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTrustedDeviceMaxAgeMs } from "@/lib/supabase/cookie-options";

if (typeof window !== "undefined") {
  throw new Error("trusted-device.ts must only be imported in server-side code.");
}

const LAST_SEEN_THROTTLE_MS = 60 * 60 * 1000; // Update last_seen_at at most once per hour

export interface TrustedDeviceRow {
  id: string;
  user_id: string;
  token_hash: string;
  label: string;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface TrustedDevicePublic {
  id: string;
  label: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

/** Constant-time equality for hex strings to avoid timing side-channels. */
export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** Deterministic SHA-256 hex hash so raw device tokens are never persisted in DB. */
export function hashDeviceToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/** Produces a clean human-readable device label from a User-Agent header. */
export function deriveDeviceLabel(userAgent: string | null | undefined): string {
  const ua = (userAgent ?? "").trim();
  if (!ua) return "Trusted Device";

  const isAndroid = /android/i.test(ua);
  const isIPhone = /iphone/i.test(ua);
  const isIPad = /ipad/i.test(ua);
  const isWindows = /windows/i.test(ua);
  const isMac = /macintosh|mac os x/i.test(ua);
  const isLinux = /linux/i.test(ua) && !isAndroid;

  const isWebView = /; wv\)|capacitor/i.test(ua);
  const isEdge = /edg\//i.test(ua);
  const isChrome = /chrome\//i.test(ua) && !isEdge;
  const isFirefox = /firefox\//i.test(ua);
  const isSafari = /safari\//i.test(ua) && !isChrome && !isEdge;

  if (isAndroid && isWebView) return "STRIDE AI Android App";
  if (isAndroid) return isChrome ? "Chrome · Android Phone" : "Android Phone";
  if (isIPhone) return isSafari ? "Safari · iPhone" : "iPhone";
  if (isIPad) return "iPad";

  const browser = isEdge ? "Edge" : isChrome ? "Chrome" : isFirefox ? "Firefox" : isSafari ? "Safari" : "Browser";
  if (isWindows) return `${browser} · Windows`;
  if (isMac) return `${browser} · Mac`;
  if (isLinux) return `${browser} · Linux`;
  return "Trusted Device";
}

export function isTrustedDeviceRowActive(row: Pick<TrustedDeviceRow, "revoked_at" | "expires_at">, nowMs = Date.now()): boolean {
  if (row.revoked_at !== null) return false;
  const expiresMs = Date.parse(row.expires_at);
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

/**
 * Generates a 256-bit random trusted-device token, stores ONLY its SHA-256 hash
 * in `public.trusted_devices`, and returns the plaintext token for the HttpOnly cookie.
 */
export async function issueTrustedDevice(
  admin: SupabaseClient,
  userId: string,
  request: Request,
  overrideLabel?: string
): Promise<{ rawToken: string; deviceId: string; expiresAt: Date } | null> {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashDeviceToken(rawToken);
  const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 240) || null;
  const label = (overrideLabel?.trim() || deriveDeviceLabel(userAgent)).slice(0, 80);
  const expiresAt = new Date(Date.now() + getTrustedDeviceMaxAgeMs());

  const { data, error } = await admin
    .from("trusted_devices")
    .insert({
      user_id: userId,
      token_hash: tokenHash,
      label,
      user_agent: userAgent,
      expires_at: expiresAt.toISOString(),
    })
    .select("id")
    .single();

  if (error || !data) {
    console.error("[trusted-device] failed to issue device token:", error?.message);
    return null;
  }

  return {
    rawToken,
    deviceId: String(data.id),
    expiresAt,
  };
}

export type TrustedDeviceCheckResult =
  | { status: "active"; device: TrustedDeviceRow }
  | { status: "revoked" }
  | { status: "error" };

/**
 * Verifies a cookie-supplied device token against `public.trusted_devices` while
 * distinguishing genuine revocation/expiry from transient database errors so outages
 * do NOT falsely sign users out or wipe their 90-day cookie.
 */
export async function verifyTrustedDeviceWithStatus(
  admin: SupabaseClient,
  rawToken: string | null | undefined
): Promise<TrustedDeviceCheckResult> {
  if (!rawToken || rawToken.length < 20 || rawToken.length > 200) {
    return { status: "revoked" };
  }

  const tokenHash = hashDeviceToken(rawToken);
  const { data, error } = await admin
    .from("trusted_devices")
    .select("id, user_id, token_hash, label, user_agent, created_at, last_seen_at, expires_at, revoked_at")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (error) {
    console.error("[trusted-device] verify lookup error:", error.message);
    return { status: "error" };
  }
  if (!data) {
    return { status: "revoked" };
  }

  const row = data as TrustedDeviceRow;
  if (!isTrustedDeviceRowActive(row)) {
    return { status: "revoked" };
  }

  // Throttle last_seen_at writes so daily page views stay fast (catch rejections cleanly)
  const lastSeenMs = Date.parse(row.last_seen_at);
  if (!Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs > LAST_SEEN_THROTTLE_MS) {
    void admin
      .from("trusted_devices")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", row.id)
      .then(() => {}, () => {});
  }

  return { status: "active", device: row };
}

/**
 * Verifies a cookie-supplied device token against `public.trusted_devices`.
 * Returns the active row only when unrevoked and unexpired.
 */
export async function verifyTrustedDevice(
  admin: SupabaseClient,
  rawToken: string | null | undefined
): Promise<TrustedDeviceRow | null> {
  const res = await verifyTrustedDeviceWithStatus(admin, rawToken);
  return res.status === "active" ? res.device : null;
}

export async function listTrustedDevices(
  admin: SupabaseClient,
  userId: string,
  currentRawToken?: string | null
): Promise<TrustedDevicePublic[]> {
  const currentHash = currentRawToken ? hashDeviceToken(currentRawToken) : null;
  const nowIso = new Date().toISOString();

  const { data, error } = await admin
    .from("trusted_devices")
    .select("id, token_hash, label, user_agent, created_at, last_seen_at, expires_at, revoked_at")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .gt("expires_at", nowIso)
    .order("last_seen_at", { ascending: false });

  if (error || !data) {
    return [];
  }

  return data.map((row) => ({
    id: String(row.id),
    label: String(row.label),
    userAgent: row.user_agent ? String(row.user_agent) : null,
    createdAt: String(row.created_at),
    lastSeenAt: String(row.last_seen_at),
    expiresAt: String(row.expires_at),
    isCurrent: currentHash !== null && constantTimeEqualHex(String(row.token_hash), currentHash),
  }));
}

export async function revokeTrustedDeviceByToken(
  admin: SupabaseClient,
  rawToken: string | null | undefined
): Promise<boolean> {
  if (!rawToken || rawToken.length < 20) return false;
  const tokenHash = hashDeviceToken(rawToken);
  const { error } = await admin
    .from("trusted_devices")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hash", tokenHash)
    .is("revoked_at", null);
  return !error;
}

export async function revokeTrustedDevice(
  admin: SupabaseClient,
  userId: string,
  deviceId: string
): Promise<{ revoked: boolean; notFound: boolean }> {
  const { data, error } = await admin
    .from("trusted_devices")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", deviceId)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id");

  if (error) {
    console.error("[trusted-device] revoke failed:", error.message);
    return { revoked: false, notFound: false };
  }
  if (!data || data.length === 0) {
    return { revoked: false, notFound: true };
  }
  return { revoked: true, notFound: false };
}

export async function revokeAllTrustedDevices(
  admin: SupabaseClient,
  userId: string
): Promise<{ ok: boolean; count: number }> {
  const { data, error } = await admin
    .from("trusted_devices")
    .update({ revoked_at: new Date().toISOString() })
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id");

  if (error) {
    console.error("[trusted-device] revokeAll failed:", error.message);
    return { ok: false, count: 0 };
  }
  return { ok: true, count: data?.length ?? 0 };
}
