import crypto from "node:crypto";

export interface ServerPasscodeConfigStatus {
  configured: boolean;
  length: number;
  missing: string[];
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function clampPasscodeLength(raw: number): number {
  if (!Number.isFinite(raw)) return 4;
  return Math.max(4, Math.min(8, Math.round(raw)));
}

/**
 * Inspects server-only passcode login configuration without exposing any secret values.
 */
export function getServerPasscodeConfig(): ServerPasscodeConfigStatus {
  const missing: string[] = [];
  const ownerEmail = process.env.STRIDE_OWNER_EMAIL?.trim();
  const plainPasscode = process.env.STRIDE_PASSCODE?.trim();
  const hashPasscode = process.env.STRIDE_PASSCODE_HASH?.trim();
  const hasSecretKey = Boolean(process.env.SUPABASE_SECRET_KEY?.trim());

  if (!ownerEmail) missing.push("STRIDE_OWNER_EMAIL");
  if (!plainPasscode && !hashPasscode) missing.push("STRIDE_PASSCODE");
  if (!hasSecretKey) missing.push("SUPABASE_SECRET_KEY");

  let length = 4;
  if (plainPasscode && /^\d{4,8}$/.test(plainPasscode)) {
    length = plainPasscode.length;
  } else if (process.env.STRIDE_PASSCODE_LENGTH) {
    length = clampPasscodeLength(Number(process.env.STRIDE_PASSCODE_LENGTH));
  }

  return {
    configured: missing.length === 0,
    length,
    missing,
  };
}

/**
 * Timing-safe verification of a submitted numeric passcode against
 * either `STRIDE_PASSCODE_HASH` (SHA-256 hex digest) or `STRIDE_PASSCODE`.
 * Never uses a hardcoded default passcode.
 */
export function verifyServerPasscode(submitted: string): boolean {
  if (!/^\d{4,8}$/.test(submitted)) {
    return false;
  }

  const hashEnv = process.env.STRIDE_PASSCODE_HASH?.trim().toLowerCase();
  const plainEnv = process.env.STRIDE_PASSCODE?.trim();

  let expectedHex: string | null = null;
  if (hashEnv && /^[0-9a-f]{64}$/.test(hashEnv)) {
    expectedHex = hashEnv;
  } else if (plainEnv && /^\d{4,8}$/.test(plainEnv)) {
    expectedHex = sha256Hex(plainEnv);
  }

  if (!expectedHex) {
    return false;
  }

  const actualHex = sha256Hex(submitted);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(actualHex, "hex");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
