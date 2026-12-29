import crypto from "crypto";

/**
 * Stateless HMAC-SHA256 signer for two-phase confirmation tokens required by
 * destructive Mission Control AI Agent actions (e.g. delete activity, delete goal).
 */

export type ConfirmedActionPayload =
  | {
      kind: "delete_activity";
      userId: string;
      activityId: string;
      title: string;
      exp: number;
    }
  | {
      kind: "delete_goal";
      userId: string;
      goalId: string;
      title: string;
      exp: number;
    }
  | {
      kind: "update_profile";
      userId: string;
      updates: {
        preferred_unit?: "km" | "mi";
        weight_kg?: number;
        max_heart_rate?: number;
        resting_heart_rate?: number;
        privacy_zone_meters?: number;
      };
      summary: string;
      exp: number;
    };

function getSigningSecret(): string {
  return (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.CRON_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "stride-ai-dev-ephemeral-action-key"
  );
}

function base64UrlEncode(buf: Buffer | string): string {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(str: string): string {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64").toString("utf8");
}

type UnsignedConfirmedAction =
  | Omit<Extract<ConfirmedActionPayload, { kind: "delete_activity" }>, "exp">
  | Omit<Extract<ConfirmedActionPayload, { kind: "delete_goal" }>, "exp">
  | Omit<Extract<ConfirmedActionPayload, { kind: "update_profile" }>, "exp">;

export function signConfirmedActionToken(
  payload: UnsignedConfirmedAction,
  ttlSeconds = 600
): string {
  const full = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = base64UrlEncode(JSON.stringify(full));
  const sig = base64UrlEncode(
    crypto.createHmac("sha256", getSigningSecret()).update(body).digest()
  );
  return `${body}.${sig}`;
}

export function verifyConfirmedActionToken(
  token: string,
  expectedUserId: string
): { valid: true; payload: ConfirmedActionPayload } | { valid: false; reason: string } {
  if (!token || typeof token !== "string" || !token.includes(".")) {
    return { valid: false, reason: "Malformed confirmation token." };
  }
  const [body, sig] = token.split(".");
  if (!body || !sig) {
    return { valid: false, reason: "Malformed confirmation token." };
  }

  const expectedSig = base64UrlEncode(
    crypto.createHmac("sha256", getSigningSecret()).update(body).digest()
  );
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: "Invalid confirmation token signature." };
  }

  let parsed: ConfirmedActionPayload;
  try {
    parsed = JSON.parse(base64UrlDecode(body)) as ConfirmedActionPayload;
  } catch {
    return { valid: false, reason: "Could not decode confirmation token." };
  }

  if (!parsed || typeof parsed.exp !== "number" || parsed.exp < Math.floor(Date.now() / 1000)) {
    return { valid: false, reason: "Confirmation token expired. Please re-issue the command." };
  }
  if (parsed.userId !== expectedUserId) {
    return { valid: false, reason: "Confirmation token user mismatch." };
  }

  return { valid: true, payload: parsed };
}
