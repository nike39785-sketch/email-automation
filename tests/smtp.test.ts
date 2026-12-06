import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/smtp-crypto";
import { smtpTestRequestSchema } from "@/lib/smtp-validation";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("SMTP test request validation", () => {
  it("accepts an empty or whitespace-only recipient for a connection-only test", () => {
    expect(smtpTestRequestSchema.parse({})).toEqual({});
    expect(smtpTestRequestSchema.parse({ testRecipient: "" })).toEqual({ testRecipient: undefined });
    expect(smtpTestRequestSchema.parse({ testRecipient: "   " })).toEqual({ testRecipient: undefined });
  });

  it("trims and accepts valid email recipients", () => {
    expect(smtpTestRequestSchema.parse({ testRecipient: "  user+test@example.com  " }))
      .toEqual({ testRecipient: "user+test@example.com" });
  });

  it("rejects malformed recipients and unexpected fields", () => {
    expect(smtpTestRequestSchema.safeParse({ testRecipient: "not-an-email" }).success).toBe(false);
    expect(smtpTestRequestSchema.safeParse({ testRecipient: "good@example.com", password: "secret" }).success).toBe(false);
  });
});

describe("SMTP credential encryption", () => {
  it("encrypts with AES-GCM and decrypts with a dedicated 32-byte key", () => {
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    vi.stubEnv("ENCRYPTION_KEY", "a".repeat(64));
    const encrypted = encryptSecret("sample-smtp-key");
    expect(encrypted).not.toContain("sample-smtp-key");
    expect(decryptSecret(encrypted)).toBe("sample-smtp-key");
  });

  it("requires a valid dedicated key and retains legacy APP_ENCRYPTION_KEY compatibility", () => {
    vi.stubEnv("ENCRYPTION_KEY", "not-a-valid-key");
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    expect(() => encryptSecret("sample")).toThrow("ENCRYPTION_KEY must contain exactly 64 hexadecimal characters");

    vi.stubEnv("ENCRYPTION_KEY", "");
    vi.stubEnv("APP_ENCRYPTION_KEY", "legacy-encryption-passphrase");
    const legacyCiphertext = encryptSecret("legacy-compatible");
    expect(decryptSecret(legacyCiphertext)).toBe("legacy-compatible");

    vi.stubEnv("ENCRYPTION_KEY", "b".repeat(64));
    expect(decryptSecret(legacyCiphertext)).toBe("legacy-compatible");
  });

  it("reports missing encryption configuration clearly", () => {
    vi.stubEnv("ENCRYPTION_KEY", "");
    vi.stubEnv("APP_ENCRYPTION_KEY", "");
    expect(() => encryptSecret("sample")).toThrow("ENCRYPTION_KEY must be configured");
  });
});
