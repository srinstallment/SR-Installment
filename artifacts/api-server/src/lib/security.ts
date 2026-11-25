import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export function createOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Derives one permanent, single-use enrollment credential for a device without
 * storing its plaintext. The optional expiry argument exists only to recover
 * credentials issued by the previous time-limited format.
 */
export function createEnrollmentToken(
  deviceId: string,
  legacyExpiresAt?: Date,
  generation = 0,
): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("A 32-character SESSION_SECRET is required for device enrollment.");
  }
  const tokenPayload = legacyExpiresAt
    ? `instashop-device-enrollment-v1:${deviceId}:${legacyExpiresAt.toISOString()}`
    : generation > 0
      ? `instashop-device-enrollment-v3:${deviceId}:${generation}`
      : `instashop-device-enrollment-v2:${deviceId}`;
  return createHmac("sha256", secret)
    .update(tokenPayload)
    .digest("base64url");
}

export function isDerivedEnrollmentToken(
  token: string,
  deviceId: string,
  legacyExpiresAt?: Date | null,
  generation = 0,
): boolean {
  const candidates = [createEnrollmentToken(deviceId, undefined, generation)];
  if (legacyExpiresAt && generation === 0) {
    candidates.push(createEnrollmentToken(deviceId, legacyExpiresAt));
  }

  return candidates.some((candidate) => {
    const submitted = Buffer.from(token);
    const expected = Buffer.from(candidate);
    return (
      submitted.length === expected.length &&
      timingSafeEqual(submitted, expected)
    );
  });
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

export function addCalendarDays(dateText: string, offset: number): string {
  const [year, month, day] = dateText.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset))
    .toISOString()
    .slice(0, 10);
}

export function isPastInstallmentGracePeriod(
  dueDate: string,
  graceDays: number,
  today: string,
): boolean {
  return addCalendarDays(dueDate, graceDays) < today;
}

export function isInInstallmentGracePeriod(
  dueDate: string,
  graceDays: number,
  today: string,
): boolean {
  return (
    graceDays > 0 &&
    dueDate <= today &&
    !isPastInstallmentGracePeriod(dueDate, graceDays, today)
  );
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
