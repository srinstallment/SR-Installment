import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { and, eq, isNull, or } from "drizzle-orm";
import { db, devicesTable } from "@workspace/db";

const PASSWORD_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

type OfflineReleaseCredential = {
  password: string;
  hash: string;
  encrypted: string;
};

function encryptionKey(): Buffer {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret || Buffer.byteLength(sessionSecret, "utf8") < 32) {
    throw new Error(
      "A 32-character SESSION_SECRET is required for offline release passwords.",
    );
  }
  return createHmac("sha256", sessionSecret)
    .update("instashop-offline-release-password-encryption-v1")
    .digest();
}

function normalizePassword(password: string): string | null {
  const normalized = password.trim().toUpperCase().replace(/[-\s]/g, "");
  return /^[A-Z0-9]{8}$/.test(normalized) ? normalized : null;
}

export function hashOfflineReleasePassword(password: string): string {
  const normalized = normalizePassword(password);
  if (!normalized) {
    throw new Error("Offline release password must contain eight letters or digits.");
  }
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function verifyOfflineReleasePassword(
  password: string,
  expectedHash: string | null,
): boolean {
  if (!expectedHash || !/^[a-f0-9]{64}$/i.test(expectedHash)) return false;
  const normalized = normalizePassword(password);
  if (!normalized) return false;
  const actual = Buffer.from(
    createHash("sha256").update(normalized, "utf8").digest("hex"),
    "hex",
  );
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function randomPasswordCharacters(length: number): string {
  let result = "";
  while (result.length < length) {
    for (const byte of randomBytes(16)) {
      // 252 is the largest multiple of the 36-character alphabet below 256.
      if (byte < 252) {
        result += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length]!;
        if (result.length === length) break;
      }
    }
  }
  return result;
}

function encryptPassword(password: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(password, "utf8"),
    cipher.final(),
  ]);
  return [iv, cipher.getAuthTag(), ciphertext]
    .map((part) => part.toString("base64url"))
    .join(".");
}

export function decryptOfflineReleasePassword(encrypted: string): string {
  const [ivText, tagText, ciphertextText] = encrypted.split(".");
  if (!ivText || !tagText || !ciphertextText) {
    throw new Error("Stored offline release password has an invalid format.");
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
  ]).toString("utf8");
}

export function createOfflineReleaseCredential(): OfflineReleaseCredential {
  const characters = randomPasswordCharacters(8);
  const password = `${characters.slice(0, 2)}-${characters.slice(2, 6)}-${characters.slice(6)}`;
  return {
    password,
    hash: hashOfflineReleasePassword(password),
    encrypted: encryptPassword(password),
  };
}

/**
 * Lazily provisions legacy devices and recovers the same password for every
 * caller. The unique hash index prevents two devices from receiving one code.
 */
export async function ensureOfflineReleaseCredential(
  deviceId: string,
): Promise<{ password: string; hash: string }> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const [current] = await db
      .select({
        hash: devicesTable.offlineReleasePasswordHash,
        encrypted: devicesTable.offlineReleasePasswordEncrypted,
      })
      .from(devicesTable)
      .where(eq(devicesTable.id, deviceId))
      .limit(1);
    if (!current) throw new Error("Device not found.");
    if (current.hash && current.encrypted) {
      return {
        password: decryptOfflineReleasePassword(current.encrypted),
        hash: current.hash,
      };
    }

    const credential = createOfflineReleaseCredential();
    try {
      const [saved] = await db
        .update(devicesTable)
        .set({
          offlineReleasePasswordHash: credential.hash,
          offlineReleasePasswordEncrypted: credential.encrypted,
        })
        .where(
          and(
            eq(devicesTable.id, deviceId),
            or(
              isNull(devicesTable.offlineReleasePasswordHash),
              isNull(devicesTable.offlineReleasePasswordEncrypted),
            ),
          ),
        )
        .returning({ id: devicesTable.id });
      if (saved) {
        return { password: credential.password, hash: credential.hash };
      }
    } catch (error) {
      const databaseError = error as { code?: string; constraint?: string };
      if (
        databaseError.code !== "23505" ||
        databaseError.constraint !==
          "devices_offline_release_password_hash_unique"
      ) {
        throw error;
      }
    }
  }
  throw new Error("A unique offline release password could not be provisioned.");
}
