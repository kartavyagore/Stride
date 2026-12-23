export const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7 days
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SEC * 1000;
export const SESSION_START_COOKIE = "stride_session_login_at";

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
 * Forces persistent 7-day cookie lifetime on Supabase JWT auth cookies so
 * Android WebView (Capacitor) & mobile browsers do NOT drop logins when the app closes.
 * Preserves cookie deletions (`maxAge === 0` or empty value).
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

  return {
    ...options,
    path: options?.path ?? "/",
    sameSite: options?.sameSite ?? "lax",
    secure: resolveSecureFlag(isHttps, options?.secure),
    maxAge: SESSION_MAX_AGE_SEC,
    expires: new Date(Date.now() + SESSION_MAX_AGE_MS),
  };
}

export function getSessionStartCookieOptions(isHttps?: boolean): CookieOptionsLike {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: resolveSecureFlag(isHttps),
    maxAge: SESSION_MAX_AGE_SEC,
    expires: new Date(Date.now() + SESSION_MAX_AGE_MS),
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
