import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";

const JWT_SECRET = process.env.JWT_SECRET ?? "dev-secret-change-me";
const COOKIE_NAME = "nf_token";

export type AuthedRequest = Request & { userId?: string };

export function issueToken(userId: string) {
  return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: "7d" });
}

export function setAuthCookie(res: Response, token: string) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: false,
    maxAge: 7 * 24 * 60 * 60 * 1000
  });
}

export function clearAuthCookie(res: Response) {
  res.clearCookie(COOKIE_NAME);
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = (req.cookies?.[COOKIE_NAME] as string | undefined) ?? "";
  if (!token) return res.status(401).json({ error: "unauthorized" });
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { sub?: string };
    if (!decoded.sub) return res.status(401).json({ error: "unauthorized" });
    req.userId = decoded.sub;
    next();
  } catch {
    return res.status(401).json({ error: "unauthorized" });
  }
}

