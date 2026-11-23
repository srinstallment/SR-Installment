import { createHash, createHmac, randomBytes } from "node:crypto";

export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Derives the same expiring enrollment credential for a device without storing
 * its plaintext in the database. SESSION_SECRET is already required for the
 * device recovery credentials and must remain stable for the token lifetime.
 */
export function createEnrollmentToken(deviceId: string, expiresAt: Date): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("A 32-character SESSION_SECRET is required for device enrollment.");
  }
  return createHmac("sha256", secret)
    .update(`instashop-device-enrollment-v1:${deviceId}:${expiresAt.toISOString()}`)
    .digest("base64url");
}

export function getTodayCalendarDate(
  now = new Date(),
  timeZone = process.env.SHOP_TIMEZONE ?? "Asia/Karachi",
): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((value) => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function addMonths(dateText: string, offset: number): string {
  const [year, month, day] = dateText.split("-").map(Number);
  const targetMonth = month - 1 + offset;
  const targetYear = year + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const normalizedDay = Math.min(day, lastDay);
  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, "0")}-${String(normalizedDay).padStart(2, "0")}`;
}

export function splitMoney(total: number, count: number): number[] {
  const totalCents = Math.round(total * 100);
  const baseCents = Math.floor(totalCents / count);
  return Array.from({ length: count }, (_, index) =>
    index === count - 1
      ? (totalCents - baseCents * (count - 1)) / 100
      : baseCents / 100,
  );
}
