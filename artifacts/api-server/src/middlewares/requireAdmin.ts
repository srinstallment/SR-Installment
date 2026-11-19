import type { NextFunction, Request, Response } from "express";
import {
  ADMIN_SESSION_COOKIE,
  verifyAdminSessionToken,
} from "../lib/adminSession";

export async function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const email = verifyAdminSessionToken(req.cookies?.[ADMIN_SESSION_COOKIE]);
  if (!email) {
    res.status(401).json({ error: "Sign in with an administrator account." });
    return;
  }

  req.adminUserId = email;
  req.adminEmail = email;
  next();
}
