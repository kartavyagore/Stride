/**
 * 4-Digit PIN App Lock — salted PBKDF2-SHA256 verification via Web Crypto.
 *
 * Security model:
 * - Never stores plaintext PINs; stores only a random 16-byte salt + PBKDF2-SHA256 hash.
 * - Enforces a strict 5-attempt lockout before requiring full email + password login.
 * - Unlock state lives in `sessionStorage` so closing the app/tab re-locks immediately
 *   on next open while the persistent Supabase session remains active underneath.
 * - Manual Sign Out or session expiry still forces full email + password authentication.
 */

export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LENGTH = 4;
const PBKDF2_ITERATIONS = 100_000;
const STORAGE_PREFIX = "stride_pin_lock_v1:";
const UNLOCKED_PREFIX = "stride_pin_unlocked_v1:";

export interface StoredPinLockRecord {
  version: 1;
  saltHex: string;
  hashHex: string;
  iterations: number;
  failedAttempts: number;
  updatedAt: string;
}

export interface PinVerifyResult {
  ok: boolean;
  attemptsRemaining: number;
  lockedOut: boolean;
  error?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const buffer = new ArrayBuffer(Math.floor(clean.length / 2));
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function validatePinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

/**
 * Derives a salted PBKDF2-SHA256 hash using Web Crypto (works in modern browsers & Node 20+).
 */
export async function derivePinHashHex(
  pin: string,
  saltHex: string,
  iterations = PBKDF2_ITERATIONS
): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derived = await globalThis.crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: hexToBytes(saltHex),
      iterations,
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

export async function createPinLockRecord(
  pin: string,
  iterations = PBKDF2_ITERATIONS
): Promise<StoredPinLockRecord> {
  if (!validatePinFormat(pin)) {
    throw new Error("PIN must be exactly 4 digits.");
  }
  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const saltHex = bytesToHex(saltBytes);
  const hashHex = await derivePinHashHex(pin, saltHex, iterations);
  return {
    version: 1,
    saltHex,
    hashHex,
    iterations,
    failedAttempts: 0,
    updatedAt: new Date().toISOString(),
  };
}

export async function verifyPinAgainstRecord(
  pin: string,
  record: StoredPinLockRecord
): Promise<{ ok: boolean; nextRecord: StoredPinLockRecord; attemptsRemaining: number; lockedOut: boolean }> {
  if (!validatePinFormat(pin)) {
    const remaining = Math.max(0, MAX_PIN_ATTEMPTS - record.failedAttempts);
    return {
      ok: false,
      nextRecord: record,
      attemptsRemaining: remaining,
      lockedOut: remaining === 0,
    };
  }

  const candidateHex = await derivePinHashHex(pin, record.saltHex, record.iterations);
  const matches = constantTimeEqualHex(candidateHex, record.hashHex);

  if (matches) {
    return {
      ok: true,
      nextRecord: { ...record, failedAttempts: 0 },
      attemptsRemaining: MAX_PIN_ATTEMPTS,
      lockedOut: false,
    };
  }

  const nextFailed = record.failedAttempts + 1;
  const remaining = Math.max(0, MAX_PIN_ATTEMPTS - nextFailed);
  return {
    ok: false,
    nextRecord: {
      ...record,
      failedAttempts: nextFailed,
    },
    attemptsRemaining: remaining,
    lockedOut: nextFailed >= MAX_PIN_ATTEMPTS,
  };
}

function getStorageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

function getUnlockedKey(userId: string): string {
  return `${UNLOCKED_PREFIX}${userId}`;
}

export function readPinLockRecord(userId: string): StoredPinLockRecord | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPinLockRecord;
    if (
      parsed?.version !== 1 ||
      typeof parsed.saltHex !== "string" ||
      typeof parsed.hashHex !== "string" ||
      typeof parsed.iterations !== "number"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hasPinLock(userId: string): boolean {
  return readPinLockRecord(userId) !== null;
}

export function isPinUnlockedThisSession(userId: string): boolean {
  if (typeof window === "undefined" || !userId) return true;
  try {
    return window.sessionStorage.getItem(getUnlockedKey(userId)) === "1";
  } catch {
    return false;
  }
}

export function markPinUnlocked(userId: string): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.sessionStorage.setItem(getUnlockedKey(userId), "1");
  } catch {
    // ignore storage quota errors
  }
}

export function lockPinSession(userId: string): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.sessionStorage.removeItem(getUnlockedKey(userId));
  } catch {
    // ignore
  }
}

export async function saveNewPinLock(userId: string, pin: string): Promise<void> {
  if (typeof window === "undefined") {
    throw new Error("PIN lock can only be configured in the browser.");
  }
  const record = await createPinLockRecord(pin);
  window.localStorage.setItem(getStorageKey(userId), JSON.stringify(record));
  markPinUnlocked(userId);
}

export function clearPinLock(userId: string): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.removeItem(getStorageKey(userId));
    window.sessionStorage.removeItem(getUnlockedKey(userId));
  } catch {
    // ignore
  }
}

export function resetPinFailedAttempts(userId: string): void {
  if (typeof window === "undefined" || !userId) return;
  const record = readPinLockRecord(userId);
  if (!record || record.failedAttempts === 0) return;
  window.localStorage.setItem(
    getStorageKey(userId),
    JSON.stringify({ ...record, failedAttempts: 0 })
  );
}

export async function verifyStoredPinLock(userId: string, pin: string): Promise<PinVerifyResult> {
  const record = readPinLockRecord(userId);
  if (!record) {
    return { ok: true, attemptsRemaining: MAX_PIN_ATTEMPTS, lockedOut: false };
  }

  const res = await verifyPinAgainstRecord(pin, record);
  window.localStorage.setItem(getStorageKey(userId), JSON.stringify(res.nextRecord));

  if (res.ok) {
    markPinUnlocked(userId);
    return {
      ok: true,
      attemptsRemaining: MAX_PIN_ATTEMPTS,
      lockedOut: false,
    };
  }

  if (res.lockedOut) {
    lockPinSession(userId);
  }

  return {
    ok: false,
    attemptsRemaining: res.attemptsRemaining,
    lockedOut: res.lockedOut,
    error: res.lockedOut
      ? "Too many incorrect attempts. Sign in with email and password."
      : `Incorrect PIN. ${res.attemptsRemaining} attempt${res.attemptsRemaining === 1 ? "" : "s"} left.`,
  };
}
