import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";

export const OFFLINE_PIN_WINDOW_MS = 15 * 60 * 1000;

function encryptionKey(): Buffer {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret || Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error("A 32-character SESSION_SECRET is required for offline PIN protection.");
  }
  return createHmac("sha256", sessionSecret)
    .update("instashop-offline-pin-encryption-v1")
    .digest();
}

export function createOfflinePinSeed(): { seed: Buffer; encrypted: string } {
  const seed = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(seed), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    seed,
    encrypted: [iv, tag, ciphertext]
      .map((part) => part.toString("base64url"))
      .join("."),
  };
}

export function decryptOfflinePinSeed(encrypted: string): Buffer {
  const [ivText, tagText, ciphertextText] = encrypted.split(".");
  if (!ivText || !tagText || !ciphertextText) {
    throw new Error("Stored offline PIN seed has an invalid format.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(ivText, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, "base64url")),
    decipher.final(),
  ]);
}

export function createOfflineUnlockPin(
  seed: Buffer,
  imei: string,
  now = new Date(),
): { pin: string; expiresAt: Date; validForSeconds: number } {
  const slot = Math.floor(now.getTime() / OFFLINE_PIN_WINDOW_MS);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(slot));
  const digest = createHmac("sha256", seed)
    .update(imei)
    .update(":")
    .update(counter)
    .digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  const expiresAt = new Date((slot + 1) * OFFLINE_PIN_WINDOW_MS);
  return {
    pin: String(binary % 1_000_000).padStart(6, "0"),
    expiresAt,
    validForSeconds: Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000)),
  };
}
