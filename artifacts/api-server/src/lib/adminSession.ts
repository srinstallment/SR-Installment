import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ADMIN_SESSION_COOKIE = "instashop_admin_session";
export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const ADMIN_SESSION_TTL_SECONDS = ADMIN_SESSION_TTL_MS / 1000;

type AdminCredentials = {
  email: string;
  password: string;
  sessionSecret: string;
};

type AdminSessionPayload = {
  email: string;
  expiresAt: number;
  nonce: string;
};

export function getAdminNotificationEmail(): string | null {
  const email = process.env.ADMIN_LOGIN_EMAIL?.trim().toLowerCase();
  return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

function getAdminCredentials(): AdminCredentials | null {
  const email = getAdminNotificationEmail();
  const password = process.env.ADMIN_LOGIN_PASSWORD;
  const sessionSecret = process.env.SESSION_SECRET;

  if (
    !email ||
    !password ||
    !sessionSecret ||
    Buffer.byteLength(sessionSecret, "utf8") < 32
  ) {
    return null;
  }

  return { email, password, sessionSecret };
}

function passwordMatches(candidate: string, expected: string): boolean {
  const candidateDigest = createHash("sha256").update(candidate, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(candidateDigest, expectedDigest);
}

function signingKey(credentials: AdminCredentials): Buffer {
  return createHmac("sha256", credentials.sessionSecret)
    .update(`instashop-admin-session:${credentials.email}:${credentials.password}`)
    .digest();
}

function sign(payload: string, key: Buffer): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export function authenticateAdmin(
  email: string,
  password: string,
): { configured: false } | { configured: true; authenticated: boolean; email: string } {
  const credentials = getAdminCredentials();
  if (!credentials) return { configured: false };

  const emailMatches = email.trim().toLowerCase() === credentials.email;
  const passwordMatchesValue = passwordMatches(password, credentials.password);
  return {
    configured: true,
    authenticated: emailMatches && passwordMatchesValue,
    email: credentials.email,
  };
}

export function createAdminSessionToken(email: string): string | null {
  const credentials = getAdminCredentials();
  if (!credentials || email !== credentials.email) return null;

  const payload: AdminSessionPayload = {
    email: credentials.email,
    expiresAt: Math.floor(Date.now() / 1000) + ADMIN_SESSION_TTL_SECONDS,
    nonce: randomBytes(18).toString("base64url"),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = sign(encodedPayload, signingKey(credentials));
  return `${encodedPayload}.${signature}`;
}

export function verifyAdminSessionToken(token?: string): string | null {
  if (!token) return null;
  const [encodedPayload, providedSignature, extra] = token.split(".");
  if (!encodedPayload || !providedSignature || extra !== undefined) return null;

  const credentials = getAdminCredentials();
  if (!credentials) return null;

  const expectedSignature = Buffer.from(
    sign(encodedPayload, signingKey(credentials)),
    "base64url",
  );
  const receivedSignature = Buffer.from(providedSignature, "base64url");
  if (
    receivedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(receivedSignature, expectedSignature)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Partial<AdminSessionPayload>;
    if (
      payload.email !== credentials.email ||
      typeof payload.expiresAt !== "number" ||
      payload.expiresAt <= Math.floor(Date.now() / 1000) ||
      typeof payload.nonce !== "string" ||
      payload.nonce.length < 16
    ) {
      return null;
    }
    return credentials.email;
  } catch {
    return null;
  }
}
