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

/**
 * Forces persistent 7-day cookie lifetime on Supabase JWT auth cookies so
 * Android WebView (Capacitor) & mobile browsers do NOT drop logins when the app closes.
 * Preserves cookie deletions (`maxAge === 0` or empty value).
 */
export function withPersistentSessionCookie<T extends CookieOptionsLike | undefined>(
  value: string,
  options: T
): CookieOptionsLike {
  const isDeleting = value === "" || options?.maxAge === 0;
  if (isDeleting) {
    return {
      ...options,
      path: options?.path ?? "/",
      maxAge: 0,
    };
  }

  return {
    ...options,
    path: options?.path ?? "/",
    sameSite: options?.sameSite ?? "lax",
    secure: process.env.NODE_ENV === "production" ? true : (options?.secure ?? false),
    maxAge: SESSION_MAX_AGE_SEC,
    expires: new Date(Date.now() + SESSION_MAX_AGE_MS),
  };
}

export function getSessionStartCookieOptions(): CookieOptionsLike {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_MAX_AGE_SEC,
    expires: new Date(Date.now() + SESSION_MAX_AGE_MS),
  };
}
