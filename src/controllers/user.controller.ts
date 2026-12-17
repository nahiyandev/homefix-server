import type { Request, Response } from "express";

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

export const updateProfile = async (
  req: Request,
  res: Response
): Promise<void> => {
  const user = req.user;

  if (!user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;

  if (
    typeof body.role === "string" &&
    body.role.trim().toLowerCase() !== user.role
  ) {
    res.status(403).json({
      status: "error",
      message: "You are not allowed to change your account role.",
    });
    return;
  }

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      res.status(400).json({
        status: "error",
        message: "Name must be a non-empty string.",
      });
      return;
    }
    user.name = body.name.trim();
  }

  if (body.bio !== undefined) {
    if (typeof body.bio !== "string") {
      res.status(400).json({
        status: "error",
        message: "Bio must be a string.",
      });
      return;
    }
    user.bio = body.bio.trim() || undefined;
  }

  if (body.phone !== undefined) {
    if (typeof body.phone !== "string") {
      res.status(400).json({
        status: "error",
        message: "Phone must be a string.",
      });
      return;
    }
    user.phone = body.phone.trim() || undefined;
  }

  if (body.profileImage !== undefined) {
    if (typeof body.profileImage !== "string") {
      res.status(400).json({
        status: "error",
        message: "Profile image must be a valid URL string.",
      });
      return;
    }
    const trimmedUrl = body.profileImage.trim();
    if (trimmedUrl && !isValidHttpUrl(trimmedUrl)) {
      res.status(400).json({
        status: "error",
        message: "Profile image must be a valid http or https URL.",
      });
      return;
    }
    user.profileImage = trimmedUrl || undefined;
  }

  if (user.role === "operator") {
    if (body.department !== undefined) {
      if (typeof body.department !== "string") {
        res.status(400).json({
          status: "error",
          message: "Department must be a string.",
        });
        return;
      }
      user.department = body.department.trim() || undefined;
    }

    if (body.clinic !== undefined) {
      if (typeof body.clinic !== "string") {
        res.status(400).json({
          status: "error",
          message: "Clinic must be a string.",
        });
        return;
      }
      user.clinic = body.clinic.trim() || undefined;
    }

    if (body.location !== undefined) {
      if (typeof body.location !== "string") {
        res.status(400).json({
          status: "error",
          message: "Location must be a string.",
        });
        return;
      }
      user.location = body.location.trim() || undefined;
    }

    if (body.licenseNumber !== undefined) {
      if (typeof body.licenseNumber !== "string") {
        res.status(400).json({
          status: "error",
          message: "License number must be a string.",
        });
        return;
      }
      user.licenseNumber = body.licenseNumber.trim() || undefined;
    }

    if (body.consultationFee !== undefined && body.consultationFee !== "") {
      const fee = Number(body.consultationFee);
      if (!Number.isFinite(fee) || fee <= 0) {
        res.status(400).json({
          status: "error",
          message: "Consultation fee must be a positive number.",
        });
        return;
      }
      user.consultationFee = fee;
    }
  }

  try {
    await user.save();

    res.status(200).json({
      status: "ok",
      user: user.toPublicUser(),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to update profile.",
    });
  }
};
