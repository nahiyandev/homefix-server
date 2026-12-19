import type { NextFunction, Response } from "express";
import { User, type UserRole } from "../models/user.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { AUTH_COOKIE_NAME, parseCookies } from "../utils/cookies";
import { verifyAuthToken } from "../utils/jwt";
import { sendError } from "../utils/http-error";

export const authenticate = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  let token = "";

  if (authHeader && authHeader.startsWith("Bearer ")) {
    token = authHeader.slice("Bearer ".length).trim();
  }

  if (!token && req.headers.cookie) {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies[AUTH_COOKIE_NAME]) {
      token = cookies[AUTH_COOKIE_NAME].trim();
    }
  }

  if (!token) {
    sendError(
      res,
      401,
      "Authentication required. Provide a valid session cookie or Bearer token."
    );
    return;
  }

  try {
    const payload = verifyAuthToken(token);
    const user = await User.findById(payload.id);

    if (!user) {
      sendError(res, 401, "Invalid or expired authentication token.");
      return;
    }

    if (user.isSuspended) {
      sendError(res, 403, "Your account has been suspended. Please contact support.");
      return;
    }

    req.user = user;
    next();
  } catch {
    sendError(res, 401, "Invalid or expired authentication token.");
  }
};

export const requireRole = (...allowedRoles: UserRole[]) => {
  return (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): void => {
    if (!req.user) {
      sendError(res, 401, "Authentication required.");
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      sendError(res, 403, "Forbidden. You do not have permission to access this resource.");
      return;
    }

    next();
  };
};
