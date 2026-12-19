import type { Request, Response } from "express";
import { SiteSettings } from "../models/settings.model";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const formatSettings = (doc?: {
  officeAddress?: string;
  officePhone?: string;
  officeEmail?: string;
  updatedAt?: Date;
} | null) => ({
  officeAddress: doc?.officeAddress || "",
  officePhone: doc?.officePhone || "",
  officeEmail: doc?.officeEmail || "",
  ...(doc?.updatedAt ? { updatedAt: doc.updatedAt } : {}),
});

export const getAdminSettings = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const doc = await SiteSettings.findOne({ key: "default" }).lean();
    res.status(200).json({
      status: "ok",
      settings: formatSettings(doc),
    });
  } catch {
    sendError(res, 500, "Failed to load site settings.");
  }
};

export const updateAdminSettings = async (
  req: Request,
  res: Response
): Promise<void> => {
  const guard = validateAllowedBody(req.body, [
    "officeAddress",
    "officePhone",
    "officeEmail",
  ]);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const setFields: Record<string, unknown> = { updatedAt: new Date() };
  const unsetFields: Record<string, 1> = {};

  if (body.officeAddress !== undefined) {
    if (typeof body.officeAddress !== "string") {
      sendError(res, 400, "Office address must be a string.");
      return;
    }
    const trimmed = body.officeAddress.trim();
    if (trimmed) setFields.officeAddress = trimmed;
    else unsetFields.officeAddress = 1;
  }

  if (body.officePhone !== undefined) {
    if (typeof body.officePhone !== "string") {
      sendError(res, 400, "Office phone must be a string.");
      return;
    }
    const trimmed = body.officePhone.trim();
    if (trimmed) setFields.officePhone = trimmed;
    else unsetFields.officePhone = 1;
  }

  if (body.officeEmail !== undefined) {
    if (typeof body.officeEmail !== "string") {
      sendError(res, 400, "Office email must be a string.");
      return;
    }
    const trimmed = body.officeEmail.trim();
    if (trimmed) {
      if (!EMAIL_REGEX.test(trimmed)) {
        sendError(res, 400, "Please enter a valid office email address.");
        return;
      }
      setFields.officeEmail = trimmed;
    } else {
      unsetFields.officeEmail = 1;
    }
  }

  try {
    const updateOps: Record<string, unknown> = {
      $set: setFields,
      $setOnInsert: { key: "default" },
    };
    if (Object.keys(unsetFields).length > 0) {
      updateOps.$unset = unsetFields;
    }

    const updated = await SiteSettings.findOneAndUpdate(
      { key: "default" },
      updateOps,
      { upsert: true, returnDocument: "after" }
    ).lean();

    res.status(200).json({
      status: "ok",
      settings: formatSettings(updated),
    });
  } catch {
    sendError(res, 500, "Failed to update site settings.");
  }
};
