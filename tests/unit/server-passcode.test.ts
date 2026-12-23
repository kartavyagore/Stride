import crypto from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  getServerPasscodeConfig,
  verifyServerPasscode,
} from "@/lib/security/server-passcode";

const ORIGINAL_ENV = {
  STRIDE_OWNER_EMAIL: process.env.STRIDE_OWNER_EMAIL,
  STRIDE_PASSCODE: process.env.STRIDE_PASSCODE,
  STRIDE_PASSCODE_HASH: process.env.STRIDE_PASSCODE_HASH,
  STRIDE_PASSCODE_LENGTH: process.env.STRIDE_PASSCODE_LENGTH,
  SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY,
};

afterEach(() => {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("Server Passcode Auth", () => {
  it("fails closed when env vars are missing", () => {
    delete process.env.STRIDE_OWNER_EMAIL;
    delete process.env.STRIDE_PASSCODE;
    delete process.env.STRIDE_PASSCODE_HASH;
    delete process.env.SUPABASE_SECRET_KEY;

    const status = getServerPasscodeConfig();
    expect(status.configured).toBe(false);
    expect(status.missing).toContain("STRIDE_OWNER_EMAIL");
    expect(status.missing).toContain("STRIDE_PASSCODE");
    expect(status.missing).toContain("SUPABASE_SECRET_KEY");
    expect(verifyServerPasscode("1234")).toBe(false);
  });

  it("verifies plaintext STRIDE_PASSCODE using timing-safe SHA-256 comparison", () => {
    process.env.STRIDE_OWNER_EMAIL = "owner@example.com";
    process.env.STRIDE_PASSCODE = "482195";
    delete process.env.STRIDE_PASSCODE_HASH;
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";

    const status = getServerPasscodeConfig();
    expect(status.configured).toBe(true);
    expect(status.length).toBe(6);

    expect(verifyServerPasscode("482195")).toBe(true);
    expect(verifyServerPasscode("482194")).toBe(false);
    expect(verifyServerPasscode("4821")).toBe(false);
    expect(verifyServerPasscode("abcdef")).toBe(false);
  });

  it("supports SHA-256 STRIDE_PASSCODE_HASH without storing plaintext passcode", () => {
    process.env.STRIDE_OWNER_EMAIL = "owner@example.com";
    delete process.env.STRIDE_PASSCODE;
    process.env.STRIDE_PASSCODE_HASH = crypto
      .createHash("sha256")
      .update("7391", "utf8")
      .digest("hex");
    process.env.STRIDE_PASSCODE_LENGTH = "4";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test";

    const status = getServerPasscodeConfig();
    expect(status.configured).toBe(true);
    expect(status.length).toBe(4);
    expect(verifyServerPasscode("7391")).toBe(true);
    expect(verifyServerPasscode("0000")).toBe(false);
  });
});
