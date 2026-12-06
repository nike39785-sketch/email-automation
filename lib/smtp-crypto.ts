import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function getEncryptionKeys(): Buffer[] {
  const dedicatedKey = process.env.ENCRYPTION_KEY?.trim();
  const keys: Buffer[] = [];
  if (dedicatedKey) {
    if (!/^[a-f0-9]{64}$/i.test(dedicatedKey)) {
      throw new Error("ENCRYPTION_KEY must contain exactly 64 hexadecimal characters (32 bytes).");
    }
    keys.push(Buffer.from(dedicatedKey, "hex"));
  }

  const legacyKey = process.env.APP_ENCRYPTION_KEY?.trim();
  if (!keys.length && !legacyKey) {
    throw new Error("ENCRYPTION_KEY must be configured before saving SMTP credentials.");
  }
  if (legacyKey) {
    const legacy = /^[a-f0-9]{64}$/i.test(legacyKey)
      ? Buffer.from(legacyKey, "hex")
      : createHash("sha256").update(legacyKey).digest();
    if (!keys.some((key) => key.equals(legacy))) keys.push(legacy);
  }
  return keys;
}

export function encryptSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKeys()[0], iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(".");
}

export function decryptSecret(value: string): string {
  const [ivValue, tagValue, encryptedValue] = value.split(".");
  if (!ivValue || !tagValue || !encryptedValue) throw new Error("Stored SMTP credential has an invalid format.");
  const iv = Buffer.from(ivValue, "base64");
  const tag = Buffer.from(tagValue, "base64");
  const body = Buffer.from(encryptedValue, "base64");
  for (const key of getEncryptionKeys()) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
    } catch {
      continue;
    }
  }
  throw new Error("Stored SMTP credential cannot be decrypted with the configured server keys.");
}
