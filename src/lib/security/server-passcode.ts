import crypto from "node:crypto";

if (typeof window !== "undefined") {
  throw new Error("src/lib/security/server-passcode.ts can only be imported on the server.");
}

export interface ServerPasscodeConfigStatus {
  configured: boolean;
  length: number;
  lengthConfigured: boolean;
  missing: string[];
}

const SCRYPT_PREFIX = "scrypt:";
const SCRYPT_KEYLEN = 32;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const NUMERIC_PASSCODE_RE = /^\d{4,8}$/;
const HEX_RE = /^[0-9a-f]+$/;

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function clampPasscodeLength(raw: number): number {
  if (!Number.isFinite(raw)) return 4;
  return Math.max(4, Math.min(8, Math.round(raw)));
}

function parseScryptHash(raw: string): { saltHex: string; hashHex: string } | null {
  if (!raw.startsWith(SCRYPT_PREFIX)) return null;
  const parts = raw.slice(SCRYPT_PREFIX.length).split(":");
  if (parts.length !== 2) return null;
  const [saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return null;
  if (saltHex.length < 16 || saltHex.length % 2 !== 0 || !HEX_RE.test(saltHex)) {
    return null;
  }
  if (hashHex.length !== SCRYPT_KEYLEN * 2 || !HEX_RE.test(hashHex)) {
    return null;
  }
  return { saltHex, hashHex };
}

/**
 * Generates a salted scrypt digest (`scrypt:<saltHex>:<hashHex>`) suitable for
 * `STRIDE_PASSCODE_HASH`. Preferred over unsalted SHA-256 for short numeric passcodes.
 */
export function hashPasscodeScrypt(passcode: string): string {
  if (!NUMERIC_PASSCODE_RE.test(passcode)) {
    throw new Error("Passcode must be 4 to 8 digits.");
  }
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(passcode, salt, SCRYPT_KEYLEN);
  return `${SCRYPT_PREFIX}${salt.toString("hex")}:${derived.toString("hex")}`;
}

/**
 * Inspects server-only passcode login configuration without exposing any secret values.
 * Validates format of `STRIDE_PASSCODE` (4–8 digits) and `STRIDE_PASSCODE_HASH`
 * (either preferred `scrypt:<saltHex>:<hashHex>` or legacy 64-char SHA-256 hex).
 */
export function getServerPasscodeConfig(): ServerPasscodeConfigStatus {
  const missing: string[] = [];
  const ownerEmail = process.env.STRIDE_OWNER_EMAIL?.trim();
  const plainPasscode = process.env.STRIDE_PASSCODE?.trim();
  const hashPasscodeRaw = process.env.STRIDE_PASSCODE_HASH?.trim().toLowerCase();
  const hasSecretKey = Boolean(process.env.SUPABASE_SECRET_KEY?.trim());

  const hasValidPlain = Boolean(plainPasscode && NUMERIC_PASSCODE_RE.test(plainPasscode));
  const hasValidSha256Hash = Boolean(hashPasscodeRaw && SHA256_HEX_RE.test(hashPasscodeRaw));
  const hasValidScryptHash = Boolean(hashPasscodeRaw && parseScryptHash(hashPasscodeRaw));
  const hasValidPasscode = hasValidPlain || hasValidSha256Hash || hasValidScryptHash;

  if (!ownerEmail) missing.push("STRIDE_OWNER_EMAIL");
  if (!hasValidPasscode) {
    if (hashPasscodeRaw && !hasValidSha256Hash && !hasValidScryptHash) {
      missing.push("STRIDE_PASSCODE_HASH (invalid format)");
    } else if (plainPasscode && !hasValidPlain) {
      missing.push("STRIDE_PASSCODE (must be 4-8 digits)");
    } else {
      missing.push("STRIDE_PASSCODE");
    }
  }
  if (!hasSecretKey) missing.push("SUPABASE_SECRET_KEY");

  const rawLengthEnv = process.env.STRIDE_PASSCODE_LENGTH?.trim();
  const parsedLengthEnv = rawLengthEnv ? Number(rawLengthEnv) : NaN;
  const lengthConfigured =
    hasValidPlain || (Number.isFinite(parsedLengthEnv) && parsedLengthEnv >= 4 && parsedLengthEnv <= 8);

  let length = 4;
  if (hasValidPlain && plainPasscode) {
    length = plainPasscode.length;
  } else if (Number.isFinite(parsedLengthEnv)) {
    length = clampPasscodeLength(parsedLengthEnv);
  }

  return {
    configured: missing.length === 0,
    length,
    lengthConfigured,
    missing,
  };
}

/**
 * Timing-safe verification of a submitted numeric passcode against either:
 * - `STRIDE_PASSCODE_HASH` formatted as `scrypt:<saltHex>:<hashHex>` (preferred)
 * - `STRIDE_PASSCODE_HASH` formatted as 64-char SHA-256 hex digest (legacy)
 * - `STRIDE_PASSCODE` numeric string (4–8 digits)
 * Never uses a hardcoded default passcode.
 */
export function verifyServerPasscode(submitted: string): boolean {
  if (!NUMERIC_PASSCODE_RE.test(submitted)) {
    return false;
  }

  const hashEnv = process.env.STRIDE_PASSCODE_HASH?.trim().toLowerCase();
  const plainEnv = process.env.STRIDE_PASSCODE?.trim();

  if (hashEnv) {
    const scryptParsed = parseScryptHash(hashEnv);
    if (scryptParsed) {
      const saltBuf = Buffer.from(scryptParsed.saltHex, "hex");
      const expectedBuf = Buffer.from(scryptParsed.hashHex, "hex");
      const actualBuf = crypto.scryptSync(submitted, saltBuf, SCRYPT_KEYLEN);
      if (expectedBuf.length !== actualBuf.length) {
        return false;
      }
      return crypto.timingSafeEqual(expectedBuf, actualBuf);
    }

    if (SHA256_HEX_RE.test(hashEnv)) {
      const actualHex = sha256Hex(submitted);
      const expectedBuf = Buffer.from(hashEnv, "hex");
      const actualBuf = Buffer.from(actualHex, "hex");
      if (expectedBuf.length !== actualBuf.length) {
        return false;
      }
      return crypto.timingSafeEqual(expectedBuf, actualBuf);
    }
  }

  if (plainEnv && NUMERIC_PASSCODE_RE.test(plainEnv)) {
    const expectedHex = sha256Hex(plainEnv);
    const actualHex = sha256Hex(submitted);
    const expectedBuf = Buffer.from(expectedHex, "hex");
    const actualBuf = Buffer.from(actualHex, "hex");
    if (expectedBuf.length !== actualBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  }

  return false;
}
