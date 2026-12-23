/**
 * 4-Digit PIN App Lock — salted PBKDF2-SHA256 verification via Web Crypto.
 *
 * Security model:
 * - Never stores plaintext PINs; stores only a random 16-byte salt + PBKDF2-SHA256 hash.
 * - Enforces a strict 5-attempt lockout before requiring full server-verified login.
 * - Unlock state lives in `sessionStorage` so closing the app/tab re-locks immediately
 *   on next open while the persistent Supabase session remains active underneath.
 * - Note: Because this runs client-side in browser storage, it is a convenience lock
 *   against casual physical access — server-side auth & RLS remain the primary boundary.
 */

export const MAX_PIN_ATTEMPTS = 5;
export const PIN_LENGTH = 4;
const PBKDF2_ITERATIONS = 100_000;
const MIN_PBKDF2_ITERATIONS = 1_000;
const MAX_PBKDF2_ITERATIONS = 500_000;
const STORAGE_PREFIX = "stride_pin_lock_v1:";
const UNLOCKED_PREFIX = "stride_pin_unlocked_v1:";
const HEX_RE = /^[0-9a-f]+$/i;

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
  if (clean.length === 0 || clean.length % 2 !== 0 || !HEX_RE.test(clean)) {
    throw new Error("Invalid hex encoding.");
  }
  const buffer = new ArrayBuffer(clean.length / 2);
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
  const safeIterations =
    Number.isInteger(iterations) &&
    iterations >= MIN_PBKDF2_ITERATIONS &&
    iterations <= MAX_PBKDF2_ITERATIONS
      ? iterations
      : PBKDF2_ITERATIONS;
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
      iterations: safeIterations,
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
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_PBKDF2_ITERATIONS ||
    iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error("Invalid PBKDF2 iteration count.");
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
): Promise<{
  ok: boolean;
  nextRecord: StoredPinLockRecord;
  attemptsRemaining: number;
  lockedOut: boolean;
}> {
  const currentFailed =
    typeof record.failedAttempts === "number" &&
    Number.isFinite(record.failedAttempts) &&
    record.failedAttempts >= 0
      ? Math.floor(record.failedAttempts)
      : MAX_PIN_ATTEMPTS;

  // Fail closed: once locked out, even the correct PIN is rejected until full re-auth
  if (currentFailed >= MAX_PIN_ATTEMPTS) {
    return {
      ok: false,
      nextRecord: { ...record, failedAttempts: MAX_PIN_ATTEMPTS },
      attemptsRemaining: 0,
      lockedOut: true,
    };
  }

  if (!validatePinFormat(pin)) {
    const remaining = Math.max(0, MAX_PIN_ATTEMPTS - currentFailed);
    return {
      ok: false,
      nextRecord: { ...record, failedAttempts: currentFailed },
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

  const nextFailed = currentFailed + 1;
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
    const parsed = JSON.parse(raw) as Partial<StoredPinLockRecord>;
    if (
      parsed?.version !== 1 ||
      typeof parsed.saltHex !== "string" ||
      parsed.saltHex.length < 16 ||
      parsed.saltHex.length % 2 !== 0 ||
      !HEX_RE.test(parsed.saltHex) ||
      typeof parsed.hashHex !== "string" ||
      parsed.hashHex.length !== 64 ||
      !HEX_RE.test(parsed.hashHex) ||
      typeof parsed.iterations !== "number" ||
      !Number.isInteger(parsed.iterations) ||
      parsed.iterations < MIN_PBKDF2_ITERATIONS ||
      parsed.iterations > MAX_PBKDF2_ITERATIONS
    ) {
      return null;
    }

    // Tampered/missing failedAttempts fails closed as locked out
    const safeFailed =
      typeof parsed.failedAttempts === "number" &&
      Number.isInteger(parsed.failedAttempts) &&
      parsed.failedAttempts >= 0
        ? parsed.failedAttempts
        : MAX_PIN_ATTEMPTS;

    return {
      version: 1,
      saltHex: parsed.saltHex,
      hashHex: parsed.hashHex,
      iterations: parsed.iterations,
      failedAttempts: safeFailed,
      updatedAt:
        typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date(0).toISOString(),
    };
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
  try {
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(record));
  } catch {
    throw new Error("Could not save PIN lock to device storage.");
  }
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
  try {
    window.localStorage.setItem(
      getStorageKey(userId),
      JSON.stringify({ ...record, failedAttempts: 0 })
    );
  } catch {
    // ignore storage errors
  }
}

export async function verifyStoredPinLock(userId: string, pin: string): Promise<PinVerifyResult> {
  const record = readPinLockRecord(userId);
  if (!record) {
    return { ok: true, attemptsRemaining: MAX_PIN_ATTEMPTS, lockedOut: false };
  }

  if (record.failedAttempts >= MAX_PIN_ATTEMPTS) {
    lockPinSession(userId);
    return {
      ok: false,
      attemptsRemaining: 0,
      lockedOut: true,
      error: "Too many incorrect attempts. Sign in with your passcode.",
    };
  }

  let res: Awaited<ReturnType<typeof verifyPinAgainstRecord>>;
  try {
    res = await verifyPinAgainstRecord(pin, record);
  } catch {
    lockPinSession(userId);
    return {
      ok: false,
      attemptsRemaining: 0,
      lockedOut: true,
      error: "Stored PIN lock is corrupted. Sign in with your passcode.",
    };
  }

  try {
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(res.nextRecord));
  } catch {
    // Fail closed if we cannot persist incremented attempt count
    lockPinSession(userId);
    return {
      ok: false,
      attemptsRemaining: 0,
      lockedOut: true,
      error: "Could not verify PIN safely on this device. Sign in with your passcode.",
    };
  }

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
      ? "Too many incorrect attempts. Sign in with your passcode."
      : `Incorrect PIN. ${res.attemptsRemaining} attempt${res.attemptsRemaining === 1 ? "" : "s"} left.`,
  };
}
