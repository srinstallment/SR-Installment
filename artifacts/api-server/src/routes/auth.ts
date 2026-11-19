import { Router, type IRouter } from "express";
import {
  AdminLoginBody,
  AdminLoginResponse,
  AdminLogoutResponse,
  GetAdminSessionResponse,
} from "@workspace/api-zod";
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

router.post("/auth/login", (req, res): void => {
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
