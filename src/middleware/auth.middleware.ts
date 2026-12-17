import type { NextFunction, Request, Response } from "express";
import { User, type UserRole } from "../models/user.model";
import { verifyAuthToken } from "../utils/jwt";

export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({
      status: "error",
      message: "Authentication required. Provide a valid Bearer token.",
    });
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();

  if (!token) {
    res.status(401).json({
      status: "error",
      message: "Authentication required. Provide a valid Bearer token.",
    });
    return;
  }

  try {
    const payload = verifyAuthToken(token);
    const user = await User.findById(payload.id);

    if (!user) {
      res.status(401).json({
        status: "error",
        message: "Invalid or expired authentication token.",
      });
      return;
    }

    if (user.isSuspended) {
      res.status(403).json({
        status: "error",
        message: "Your account has been suspended. Please contact support.",
      });
      return;
    }

    req.user = user;
    next();
  } catch {
    res.status(401).json({
      status: "error",
      message: "Invalid or expired authentication token.",
    });
  }
};

export const requireRole = (...allowedRoles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        status: "error",
        message: "Authentication required.",
      });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        status: "error",
        message: "Forbidden. You do not have permission to access this resource.",
      });
      return;
    }

    next();
  };
};
