import { describe, expect, it } from "vitest";
import {
  deriveDeviceLabel,
  hashDeviceToken,
  isTrustedDeviceRowActive,
} from "@/lib/security/trusted-device";
import { getWebAuthnRpConfig } from "@/lib/security/webauthn";

describe("Trusted Devices Security Helpers", () => {
  it("hashes device tokens deterministically with SHA-256 (64 hex chars)", () => {
    const a = hashDeviceToken("sample-device-token-123");
    const b = hashDeviceToken("sample-device-token-123");
    const c = hashDeviceToken("different-token-456");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("derives readable labels from mobile & desktop user agents", () => {
    expect(
      deriveDeviceLabel("Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/120.0")
    ).toBe("STRIDE AI Android App");
    expect(
      deriveDeviceLabel("Mozilla/5.0 (Linux; Android 14; SM-S918B) Chrome/120.0 Mobile Safari/537.36")
    ).toBe("Chrome · Android Phone");
    expect(
      deriveDeviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) Version/17.2 Mobile/15E148 Safari/604.1")
    ).toBe("Safari · iPhone");
    expect(
      deriveDeviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36")
    ).toBe("Chrome · Windows");
    expect(deriveDeviceLabel("")).toBe("Trusted Device");
  });

  it("rejects revoked and expired trusted-device rows", () => {
    const now = Date.parse("2026-12-28T00:00:00Z");
    expect(
      isTrustedDeviceRowActive(
        { revoked_at: null, expires_at: "2027-03-01T00:00:00Z" },
        now
      )
    ).toBe(true);
    expect(
      isTrustedDeviceRowActive(
        { revoked_at: "2026-12-27T12:00:00Z", expires_at: "2027-03-01T00:00:00Z" },
        now
      )
    ).toBe(false);
    expect(
      isTrustedDeviceRowActive(
        { revoked_at: null, expires_at: "2026-12-27T23:59:59Z" },
        now
      )
    ).toBe(false);
  });
});

describe("WebAuthn RP Config Allowlist", () => {
  it("accepts canonical production origin and localhost, rejects spoofed hosts", () => {
    const prodReq = new Request("https://get-fit-asap.vercel.app/api/auth/passkey/login/options", {
      headers: { host: "get-fit-asap.vercel.app", "x-forwarded-proto": "https" },
    });
    const prodCfg = getWebAuthnRpConfig(prodReq);
    expect(prodCfg.rpID).toBe("get-fit-asap.vercel.app");
    expect(prodCfg.origin).toBe("https://get-fit-asap.vercel.app");

    const localReq = new Request("http://localhost:3000/api/auth/passkey/register/options", {
      headers: { host: "localhost:3000", "x-forwarded-proto": "http" },
    });
    const localCfg = getWebAuthnRpConfig(localReq);
    expect(localCfg.rpID).toBe("localhost");
    expect(localCfg.origin).toBe("http://localhost:3000");

    const spoofReq = new Request("https://evil.example.com/api/auth/passkey/login/options", {
      headers: { host: "evil.example.com", "x-forwarded-proto": "https" },
    });
    const spoofCfg = getWebAuthnRpConfig(spoofReq);
    expect(spoofCfg.rpID).not.toBe("evil.example.com");
  });
});
