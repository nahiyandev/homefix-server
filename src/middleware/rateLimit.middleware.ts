import type { NextFunction, Response } from "express";
import type { AuthenticatedRequest } from "../types/auth-request";
import { sendError } from "../utils/http-error";

interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  message?: string;
}

export const createUserRateLimiter = (options: RateLimiterOptions) => {
  const { maxRequests, windowMs, message } = options;
  const userRequestTimestamps = new Map<string, number[]>();

  return (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void => {
    const key = req.user ? String(req.user._id) : req.ip || "anonymous";
    const now = Date.now();
    const cutoff = now - windowMs;

    const existing = userRequestTimestamps.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= maxRequests) {
      const oldestTs = recent[0] ?? now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldestTs + windowMs - now) / 1000)
      );

      res.setHeader("Retry-After", String(retryAfterSeconds));
      sendError(res, 429, message ||
          "Rate limit exceeded. Please wait a little and try again.");
      return;
    }

    recent.push(now);
    userRequestTimestamps.set(key, recent);
    next();
  };
};
