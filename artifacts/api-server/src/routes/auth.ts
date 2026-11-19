import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { Router, type IRouter } from "express";
import { desc, eq } from "drizzle-orm";
import {
  AdminLoginBody,
  AdminLoginResponse,
  AdminLogoutResponse,
  GetAdminSessionResponse,
} from "@workspace/api-zod";
import { adminLoginCodesTable, db, workspaceSettingsTable } from "@workspace/db";
import { EmailDeliveryError, getEmailDeliveryStatus, sendTemplateEmail } from "../lib/emailDelivery";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_MS,
  authenticateAdmin,
  createAdminSessionToken,
  verifyAdminSessionToken,
} from "../lib/adminSession";

const router: IRouter = Router();
const attemptWindowMs = 15 * 60 * 1000;
const maxAttempts = 5;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const otpTtlMs = 10 * 60 * 1000;
const maxOtpAttempts = 5;

function hashLoginCode(id: string, email: string, code: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is not configured.");
  return createHmac("sha256", secret)
    .update(`instashop-admin-otp:${id}:${email}:${code}`)
    .digest("hex");
}

async function sendLoginCode(
  email: string,
): Promise<{ ok: true } | { ok: false; statusCode: number; message: string }> {
  if (!getEmailDeliveryStatus().configured) {
    return {
      ok: false,
      statusCode: 503,
      message:
        "Email OTP is enabled, but email delivery is not configured. Add RESEND_API_KEY and a verified RESEND_FROM_EMAIL.",
    };
  }
  const id = randomUUID();
  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  await db
    .delete(adminLoginCodesTable)
    .where(eq(adminLoginCodesTable.email, email));
  await db.insert(adminLoginCodesTable).values({
    id,
    email,
    codeHash: hashLoginCode(id, email, code),
    expiresAt: new Date(Date.now() + otpTtlMs),
  });
  try {
    await sendTemplateEmail("admin_login_otp", email, { otp_code: code });
  } catch (error) {
    await db
      .delete(adminLoginCodesTable)
      .where(eq(adminLoginCodesTable.id, id));
    if (error instanceof EmailDeliveryError) {
      return {
        ok: false,
        statusCode: error.statusCode,
        message: error.message,
      };
    }
    throw error;
  }
  return { ok: true };
}

async function verifyLoginCode(email: string, code: string): Promise<boolean> {
  const [challenge] = await db
    .select()
    .from(adminLoginCodesTable)
    .where(eq(adminLoginCodesTable.email, email))
    .orderBy(desc(adminLoginCodesTable.createdAt))
    .limit(1);
  if (!challenge) return false;
  if (challenge.expiresAt.getTime() <= Date.now()) {
    await db
      .delete(adminLoginCodesTable)
      .where(eq(adminLoginCodesTable.id, challenge.id));
    return false;
  }
  if (challenge.attempts >= maxOtpAttempts) {
    await db
      .delete(adminLoginCodesTable)
      .where(eq(adminLoginCodesTable.id, challenge.id));
    return false;
  }
  const expected = Buffer.from(challenge.codeHash, "hex");
  const actual = Buffer.from(hashLoginCode(challenge.id, email, code), "hex");
  if (
    expected.length !== actual.length ||
    !timingSafeEqual(expected, actual)
  ) {
    await db
      .update(adminLoginCodesTable)
      .set({ attempts: challenge.attempts + 1 })
      .where(eq(adminLoginCodesTable.id, challenge.id));
    return false;
  }
  await db
    .delete(adminLoginCodesTable)
    .where(eq(adminLoginCodesTable.id, challenge.id));
  return true;
}

function consumeLoginAttempt(ip: string): boolean {
  const now = Date.now();
  if (loginAttempts.size > 1_000) {
    for (const [key, entry] of loginAttempts) {
      if (entry.resetAt <= now) loginAttempts.delete(key);
    }
  }

  const current = loginAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + attemptWindowMs });
    return true;
  }
  if (current.count >= maxAttempts) return false;
  current.count += 1;
  return true;
}

function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge: ADMIN_SESSION_TTL_MS,
  };
}

router.post("/auth/login", async (req, res): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const input = AdminLoginBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: "Enter a valid administrator email and password." });
    return;
  }

  const result = authenticateAdmin(input.data.email, input.data.password);
  if (!result.configured) {
    res.status(503).json({ error: "Administrator sign-in is not configured." });
    return;
  }

  const ip = req.ip || "unknown";
  if (!consumeLoginAttempt(ip)) {
    res.status(429).json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
    return;
  }
  if (!result.authenticated) {
    res.status(401).json({ error: "Email or password is incorrect." });
    return;
  }

  const [settings] = await db
    .select({ settings: workspaceSettingsTable.settings })
    .from(workspaceSettingsTable)
    .limit(1);
  const otpEnabled = settings?.settings.emailOtpEnabled === true;
  if (otpEnabled && input.data.otpCode) {
    const valid = await verifyLoginCode(result.email, input.data.otpCode);
    if (!valid) {
      res.status(401).json({ error: "The code is invalid or expired. Request a new code and try again." });
      return;
    }
  } else if (otpEnabled) {
    const issued = await sendLoginCode(result.email);
    if (!issued.ok) {
      res.status(issued.statusCode).json({ error: issued.message });
      return;
    }
    res.json(AdminLoginResponse.parse({
      authenticated: false,
      email: result.email,
      otpRequired: true,
      message: "A one-time code was sent to your administrator email.",
    }));
    return;
  }

  loginAttempts.delete(ip);
  const token = createAdminSessionToken(result.email);
  if (!token) {
    res.status(503).json({ error: "Administrator sign-in is not configured." });
    return;
  }
  res.cookie(ADMIN_SESSION_COOKIE, token, sessionCookieOptions());
  res.json(AdminLoginResponse.parse({ authenticated: true, email: result.email }));
});

router.get("/auth/session", (req, res): void => {
  res.setHeader("Cache-Control", "no-store");
  const email = verifyAdminSessionToken(req.cookies?.[ADMIN_SESSION_COOKIE]);
  res.json(GetAdminSessionResponse.parse({
    authenticated: Boolean(email),
    email,
  }));
});

router.post("/auth/logout", (_req, res): void => {
  res.setHeader("Cache-Control", "no-store");
  res.clearCookie(ADMIN_SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
  });
  res.json(AdminLogoutResponse.parse({ status: "signed_out" }));
});

export default router;
