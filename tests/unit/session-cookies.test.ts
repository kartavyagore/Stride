import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_TRUSTED_DEVICE_DAYS,
  getTrustedDeviceDays,
  getTrustedDeviceMaxAgeSec,
  SESSION_MAX_AGE_SEC,
  withPersistentSessionCookie,
} from "@/lib/supabase/cookie-options";

const ORIG_DAYS = process.env.STRIDE_TRUSTED_DEVICE_DAYS;

afterEach(() => {
  if (ORIG_DAYS === undefined) delete process.env.STRIDE_TRUSTED_DEVICE_DAYS;
  else process.env.STRIDE_TRUSTED_DEVICE_DAYS = ORIG_DAYS;
});

describe("Trusted Device Persistent Session Cookies", () => {
  it("applies default 90-day maxAge and expires on auth cookies", () => {
    delete process.env.STRIDE_TRUSTED_DEVICE_DAYS;
    const expectedSec = 60 * 60 * 24 * DEFAULT_TRUSTED_DEVICE_DAYS; // 7,776,000s (90d)
    const before = Date.now();
    const opts = withPersistentSessionCookie("jwt-value", { path: "/" });
    expect(SESSION_MAX_AGE_SEC).toBe(expectedSec);
    expect(opts.maxAge).toBe(expectedSec);
    expect(opts.expires).toBeInstanceOf(Date);
    expect(opts.expires!.getTime()).toBeGreaterThanOrEqual(before + expectedSec * 1000 - 1000);
  });

  it("clamps STRIDE_TRUSTED_DEVICE_DAYS safely between 7 and 180", () => {
    process.env.STRIDE_TRUSTED_DEVICE_DAYS = "2";
    expect(getTrustedDeviceDays()).toBe(7);

    process.env.STRIDE_TRUSTED_DEVICE_DAYS = "180";
    expect(getTrustedDeviceDays()).toBe(180);
    expect(getTrustedDeviceMaxAgeSec()).toBe(180 * 86_400);

    process.env.STRIDE_TRUSTED_DEVICE_DAYS = "999";
    expect(getTrustedDeviceDays()).toBe(180);

    process.env.STRIDE_TRUSTED_DEVICE_DAYS = "invalid";
    expect(getTrustedDeviceDays()).toBe(90);
  });

  it("preserves cookie deletion when value is empty or maxAge is 0", () => {
    expect(withPersistentSessionCookie("", { path: "/" }).maxAge).toBe(0);
    expect(withPersistentSessionCookie("token", { maxAge: 0 }).maxAge).toBe(0);
  });
});
