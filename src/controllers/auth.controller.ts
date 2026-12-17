import type { Request, Response } from "express";
import { User } from "../models/user.model";
import { signAuthToken } from "../utils/jwt";
import { validateRegistrationInput } from "../utils/validation";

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
