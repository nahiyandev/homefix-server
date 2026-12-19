import crypto from "crypto";
import type { Request, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import { env } from "../config/env";
import { Department } from "../models/department.model";
import { User } from "../models/user.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import { signAuthToken } from "../utils/jwt";
import { validateRegistrationInput } from "../utils/validation";
import { sendError } from "../utils/http-error";

const googleClient = new OAuth2Client();

const REGISTER_ALLOWED_FIELDS = [
  "name",
  "email",
  "password",
  "role",
  "profileImage",
  "department",
  "consultationFee",
  "clinic",
  "location",
  "licenseNumber",
  "licenseDocumentUrl",
  "experienceYears",
] as const;

const escapeRegex = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const register = async (req: Request, res: Response): Promise<void> => {
  const guard = validateAllowedBody(req.body, REGISTER_ALLOWED_FIELDS);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const validation = validateRegistrationInput(guard.data);

  if (!validation.valid || !validation.data) {
    sendError(res, 400, validation.error ?? "Invalid registration details.");
    return;
  }

  const {
    name,
    email,
    password,
    role,
    profileImage,
    department,
    consultationFee,
    clinic,
    location,
    licenseNumber,
    licenseDocumentUrl,
    experienceYears,
  } = validation.data;

  try {
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      sendError(res, 409, "An account with this email already exists.");
      return;
    }

    let resolvedDepartment = department;
    if (role === "operator" && department) {
      const managedDept = await Department.findOne({
        name: new RegExp(`^${escapeRegex(department)}$`, "i"),
      });
      if (!managedDept) {
        sendError(
          res,
          400,
          "Please select one of the managed SafeCare departments."
        );
        return;
      }
      resolvedDepartment = managedDept.name;
    }

    const user = await User.create({
      name,
      email,
      password,
      role,
      ...(profileImage ? { profileImage } : {}),
      ...(role === "operator" && resolvedDepartment
        ? { department: resolvedDepartment }
        : {}),
      ...(role === "operator" && typeof consultationFee === "number"
        ? { consultationFee }
        : {}),
      ...(role === "operator" && clinic ? { clinic } : {}),
      ...(role === "operator" && location ? { location } : {}),
      ...(role === "operator" && licenseNumber ? { licenseNumber } : {}),
      ...(role === "operator" && licenseDocumentUrl
        ? { licenseDocumentUrl }
        : {}),
      ...(role === "operator" && typeof experienceYears === "number"
        ? { experienceYears }
        : {}),
    });

    const token = signAuthToken({
      id: String(user._id),
      role: user.role,
    });

    res.status(201).json({
      status: "ok",
      user: user.toPublicUser(),
      token,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      sendError(res, 409, "An account with this email already exists.");
      return;
    }

    sendError(res, 500, "Failed to register user.");
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    sendError(res, 401, "Invalid email or password");
    return;
  }

  try {
    const user = await User.findOne({ email }).select("+password");

    if (!user) {
      sendError(res, 401, "Invalid email or password");
      return;
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      sendError(res, 401, "Invalid email or password");
      return;
    }

    if (user.isSuspended) {
      sendError(res, 403, "Your account has been suspended. Please contact support.");
      return;
    }

    const token = signAuthToken({
      id: String(user._id),
      role: user.role,
    });

    res.status(200).json({
      status: "ok",
      user: user.toPublicUser(),
      token,
    });
  } catch {
    sendError(res, 500, "Failed to log in.");
  }
};

export const getMe = (req: AuthenticatedRequest, res: Response): void => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  res.status(200).json({
    status: "ok",
    user: req.user.toPublicUser(),
  });
};

export const googleAuth = async (
  req: Request,
  res: Response
): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const idToken =
    typeof body.credential === "string"
      ? body.credential.trim()
      : typeof body.idToken === "string"
        ? body.idToken.trim()
        : "";

  const googleClientId = env.googleClientId || process.env.GOOGLE_CLIENT_ID || "";

  if (!idToken || !googleClientId) {
    sendError(res, 401, "Invalid Google authentication token.");
    return;
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: googleClientId,
    });

    const payload = ticket.getPayload();

    if (!payload || !payload.email) {
      sendError(res, 401, "Unable to verify Google account email.");
      return;
    }

    const email = payload.email.trim().toLowerCase();
    let user = await User.findOne({ email });

    if (!user) {
      const generatedPassword = `${crypto.randomBytes(24).toString("hex")}Aa1`;
      user = await User.create({
        name: payload.name?.trim() || email.split("@")[0] || "SafeCare User",
        email,
        password: generatedPassword,
        role: "patient",
        ...(payload.picture ? { profileImage: payload.picture } : {}),
      });
    } else if (user.isSuspended) {
      sendError(res, 403, "Your account has been suspended. Please contact support.");
      return;
    }

    const token = signAuthToken({
      id: String(user._id),
      role: user.role,
    });

    res.status(200).json({
      status: "ok",
      user: user.toPublicUser(),
      token,
    });
  } catch {
    sendError(res, 401, "Google token verification failed.");
  }
};
