export const DEFAULT_TRUSTED_DEVICE_DAYS = 90;
export const MIN_TRUSTED_DEVICE_DAYS = 7;
export const MAX_TRUSTED_DEVICE_DAYS = 180;

/**
 * Resolves the trusted-device / persistent session lifetime in days from
 * `STRIDE_TRUSTED_DEVICE_DAYS` (clamped safely between 7 and 180 days, default 90).
 */
export function getTrustedDeviceDays(): number {
  const raw =
    typeof process !== "undefined" ? process.env.STRIDE_TRUSTED_DEVICE_DAYS : undefined;
  if (!raw) return DEFAULT_TRUSTED_DEVICE_DAYS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_TRUSTED_DEVICE_DAYS;
  return Math.max(MIN_TRUSTED_DEVICE_DAYS, Math.min(MAX_TRUSTED_DEVICE_DAYS, Math.round(parsed)));
}

export function getTrustedDeviceMaxAgeSec(): number {
  return 60 * 60 * 24 * getTrustedDeviceDays();
}

export function getTrustedDeviceMaxAgeMs(): number {
  return getTrustedDeviceMaxAgeSec() * 1000;
}

// Keep static exports aligned with the default 90-day trusted-device window
export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * DEFAULT_TRUSTED_DEVICE_DAYS; // 90 days (7,776,000s)
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SEC * 1000;
export const SESSION_START_COOKIE = "stride_session_login_at";
export const TRUSTED_DEVICE_COOKIE = "stride_device_token";

export interface CookieOptionsLike {
  maxAge?: number;
  expires?: Date;
  path?: string;
  sameSite?: "lax" | "strict" | "none" | boolean;
  secure?: boolean;
  httpOnly?: boolean;
  domain?: string;
}

function resolveSecureFlag(isHttps?: boolean, fallback?: boolean): boolean {
  if (typeof isHttps === "boolean") {
    return isHttps;
  }
  return process.env.NODE_ENV === "production" ? true : (fallback ?? false);
}

/**
 * Forces persistent cookie lifetime (default 90 days, configurable 7–180 days)
 * on Supabase JWT auth cookies so Android WebView (Capacitor) & mobile browsers
 * do NOT drop logins when the app closes. Preserves cookie deletions (`maxAge === 0` or empty value).
 */
export function withPersistentSessionCookie<T extends CookieOptionsLike | undefined>(
  value: string,
  options: T,
  isHttps?: boolean
): CookieOptionsLike {
  const isDeleting = value === "" || options?.maxAge === 0;
  if (isDeleting) {
    return {
      ...options,
      path: options?.path ?? "/",
      sameSite: options?.sameSite ?? "lax",
      secure: resolveSecureFlag(isHttps, options?.secure),
      maxAge: 0,
      expires: new Date(0),
    };
  }

  const maxAgeSec = getTrustedDeviceMaxAgeSec();
  return {
    ...options,
    path: options?.path ?? "/",
    sameSite: options?.sameSite ?? "lax",
    secure: resolveSecureFlag(isHttps, options?.secure),
    maxAge: maxAgeSec,
    expires: new Date(Date.now() + maxAgeSec * 1000),
  };
}

export function getSessionStartCookieOptions(isHttps?: boolean): CookieOptionsLike {
  const maxAgeSec = getTrustedDeviceMaxAgeSec();
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: resolveSecureFlag(isHttps),
    maxAge: maxAgeSec,
    expires: new Date(Date.now() + maxAgeSec * 1000),
  };
}

export function getSessionStartDeleteCookieOptions(isHttps?: boolean): CookieOptionsLike {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: resolveSecureFlag(isHttps),
    maxAge: 0,
    expires: new Date(0),
  };
}

export function getTrustedDeviceCookieOptions(
  isHttps?: boolean,
  expiresAt?: Date
): CookieOptionsLike {
  const maxAgeSec = getTrustedDeviceMaxAgeSec();
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: resolveSecureFlag(isHttps),
    maxAge: maxAgeSec,
    expires: expiresAt ?? new Date(Date.now() + maxAgeSec * 1000),
  };
}

export function getTrustedDeviceDeleteCookieOptions(isHttps?: boolean): CookieOptionsLike {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: resolveSecureFlag(isHttps),
    maxAge: 0,
    expires: new Date(0),
  };
}

export function isRequestHttps(request: Request): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    const first = forwardedProto.split(",")[0]?.trim().toLowerCase();
    if (first === "https") return true;
    if (first === "http") return false;
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return process.env.NODE_ENV === "production";
  }
}
