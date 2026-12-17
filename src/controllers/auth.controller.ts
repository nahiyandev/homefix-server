import crypto from "crypto";
import type { Request, Response } from "express";
import { OAuth2Client } from "google-auth-library";
import { env } from "../config/env";
import { User } from "../models/user.model";
import { signAuthToken } from "../utils/jwt";
import { validateRegistrationInput } from "../utils/validation";

const googleClient = new OAuth2Client();

export const register = async (req: Request, res: Response): Promise<void> => {
  const validation = validateRegistrationInput(
    (req.body ?? {}) as Record<string, unknown>
  );

  if (!validation.valid || !validation.data) {
    res.status(400).json({
      status: "error",
      message: validation.error ?? "Invalid registration details.",
    });
    return;
  }

  const { name, email, password, role, profileImage } = validation.data;

  try {
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      res.status(409).json({
        status: "error",
        message: "An account with this email already exists.",
      });
      return;
    }

    const user = await User.create({
      name,
      email,
      password,
      role,
      ...(profileImage ? { profileImage } : {}),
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
      res.status(409).json({
        status: "error",
        message: "An account with this email already exists.",
      });
      return;
    }

    res.status(500).json({
      status: "error",
      message: "Failed to register user.",
    });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    res.status(401).json({
      status: "error",
      message: "Invalid email or password",
    });
    return;
  }

  try {
    const user = await User.findOne({ email }).select("+password");

    if (!user) {
      res.status(401).json({
        status: "error",
        message: "Invalid email or password",
      });
      return;
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      res.status(401).json({
        status: "error",
        message: "Invalid email or password",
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
    res.status(500).json({
      status: "error",
      message: "Failed to log in.",
    });
  }
};

export const getMe = (req: Request, res: Response): void => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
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
    res.status(401).json({
      status: "error",
      message: "Invalid Google authentication token.",
    });
    return;
  }

  try {
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: googleClientId,
    });

    const payload = ticket.getPayload();

    if (!payload || !payload.email) {
      res.status(401).json({
        status: "error",
        message: "Unable to verify Google account email.",
      });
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
      res.status(403).json({
        status: "error",
        message: "Your account has been suspended. Please contact support.",
      });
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
    res.status(401).json({
      status: "error",
      message: "Google token verification failed.",
    });
  }
};
