import type { Response } from "express";
import { Department } from "../models/department.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const BASE_PROFILE_ALLOWED_FIELDS = [
  "name",
  "bio",
  "phone",
  "profileImage",
] as const;

const OPERATOR_PROFILE_ALLOWED_FIELDS = [
  ...BASE_PROFILE_ALLOWED_FIELDS,
  "department",
  "clinic",
  "location",
  "licenseNumber",
  "consultationFee",
  "experienceYears",
] as const;

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

export const getProfile = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  res.status(200).json({
    status: "ok",
    user: req.user.toPublicUser(),
  });
};

export const updateProfile = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  const user = req.user;

  if (!user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const allowedFields =
    user.role === "operator"
      ? OPERATOR_PROFILE_ALLOWED_FIELDS
      : BASE_PROFILE_ALLOWED_FIELDS;

  const guard = validateAllowedBody(req.body, allowedFields);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;

  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      sendError(res, 400, "Name must be a non-empty string.");
      return;
    }
    user.name = body.name.trim();
  }

  if (body.bio !== undefined) {
    if (typeof body.bio !== "string") {
      sendError(res, 400, "Bio must be a string.");
      return;
    }
    user.bio = body.bio.trim() || undefined;
  }

  if (body.phone !== undefined) {
    if (typeof body.phone !== "string") {
      sendError(res, 400, "Phone must be a string.");
      return;
    }
    user.phone = body.phone.trim() || undefined;
  }

  if (body.profileImage !== undefined) {
    if (typeof body.profileImage !== "string") {
      sendError(res, 400, "Profile image must be a valid URL string.");
      return;
    }
    const trimmedUrl = body.profileImage.trim();
    if (trimmedUrl && !isValidHttpUrl(trimmedUrl)) {
      sendError(res, 400, "Profile image must be a valid http or https URL.");
      return;
    }
    user.profileImage = trimmedUrl || undefined;
  }

  if (user.role === "operator") {
    if (body.department !== undefined) {
      if (typeof body.department !== "string") {
        sendError(res, 400, "Department must be a string.");
        return;
      }
      const trimmedDept = body.department.trim();
      if (!trimmedDept) {
        user.department = undefined;
      } else {
        const managedDept = await Department.findOne({
          name: new RegExp(`^${escapeRegex(trimmedDept)}$`, "i"),
        });
        if (!managedDept) {
          sendError(
            res,
            400,
            "Please select one of the managed SafeCare departments."
          );
          return;
        }
        user.department = managedDept.name;
      }
    }

    if (body.clinic !== undefined) {
      if (typeof body.clinic !== "string") {
        sendError(res, 400, "Clinic must be a string.");
        return;
      }
      user.clinic = body.clinic.trim() || undefined;
    }

    if (body.location !== undefined) {
      if (typeof body.location !== "string") {
        sendError(res, 400, "Location must be a string.");
        return;
      }
      user.location = body.location.trim() || undefined;
    }

    if (body.licenseNumber !== undefined) {
      if (typeof body.licenseNumber !== "string") {
        sendError(res, 400, "License number must be a string.");
        return;
      }
      user.licenseNumber = body.licenseNumber.trim() || undefined;
    }

    if (body.consultationFee !== undefined && body.consultationFee !== "") {
      const fee = Number(body.consultationFee);
      if (!Number.isFinite(fee) || fee <= 0) {
        sendError(res, 400, "Consultation fee must be a positive number.");
        return;
      }
      user.consultationFee = fee;
    }

    if (body.experienceYears !== undefined) {
      if (body.experienceYears === "" || body.experienceYears === null) {
        user.experienceYears = undefined;
      } else {
        const years = Number(body.experienceYears);
        if (!Number.isFinite(years) || years < 0 || years > 80) {
          sendError(
            res,
            400,
            "Years of experience must be a number between 0 and 80."
          );
          return;
        }
        user.experienceYears = Math.floor(years);
      }
    }
  }

  try {
    await user.save();

    res.status(200).json({
      status: "ok",
      user: user.toPublicUser(),
    });
  } catch {
    sendError(res, 500, "Failed to update profile.");
  }
};
