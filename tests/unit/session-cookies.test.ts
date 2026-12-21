import { describe, expect, it } from "vitest";
import {
  SESSION_MAX_AGE_SEC,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";

describe("7-Day Persistent Session Cookies", () => {
  it("applies exact 7-day maxAge and expires on auth cookies", () => {
    const before = Date.now();
    const opts = withPersistentSessionCookie("jwt-value", { path: "/" });
    expect(opts.maxAge).toBe(SESSION_MAX_AGE_SEC);
    expect(opts.maxAge).toBe(604_800);
    expect(opts.expires).toBeInstanceOf(Date);
    expect(opts.expires!.getTime()).toBeGreaterThanOrEqual(before + 604_800 * 1000 - 1000);
  });

  it("preserves cookie deletion when value is empty or maxAge is 0", () => {
    expect(withPersistentSessionCookie("", { path: "/" }).maxAge).toBe(0);
    expect(withPersistentSessionCookie("token", { maxAge: 0 }).maxAge).toBe(0);
  });
});
