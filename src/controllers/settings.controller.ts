import type { Request, Response } from "express";
import { SiteSettings, type IAdvisorItem } from "../models/settings.model";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BD_MFS_NUMBER_REGEX = /^01[3-9]\d{8}$/;

const isValidHttpUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
};

const formatSettings = (doc?: {
  officeAddress?: string;
  officePhone?: string;
  supportPhone?: string;
  officeEmail?: string;
  bkashNumber?: string;
  nagadNumber?: string;
  rocketNumber?: string;
  xUrl?: string;
  facebookUrl?: string;
  linkedinUrl?: string;
  youtubeUrl?: string;
  advisors?: IAdvisorItem[];
  partnerCenters?: string[];
  updatedAt?: Date;
} | null) => ({
  officeAddress: doc?.officeAddress || "",
  officePhone: doc?.officePhone || "",
  supportPhone: doc?.supportPhone || "",
  officeEmail: doc?.officeEmail || "",
  bkashNumber: doc?.bkashNumber || "",
  nagadNumber: doc?.nagadNumber || "",
  rocketNumber: doc?.rocketNumber || "",
  xUrl: doc?.xUrl || "",
  facebookUrl: doc?.facebookUrl || "",
  linkedinUrl: doc?.linkedinUrl || "",
  youtubeUrl: doc?.youtubeUrl || "",
  advisors: Array.isArray(doc?.advisors) ? doc.advisors : [],
  partnerCenters: Array.isArray(doc?.partnerCenters) ? doc.partnerCenters : [],
  ...(doc?.updatedAt ? { updatedAt: doc.updatedAt } : {}),
});

export const getPublicSettings = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const doc = await SiteSettings.findOne({ key: "default" }).lean();
    const advisors = Array.isArray(doc?.advisors)
      ? doc.advisors.filter(
          (item) => item && item.name?.trim() && item.title?.trim()
        )
      : [];
    const partnerCenters = Array.isArray(doc?.partnerCenters)
      ? doc.partnerCenters.map((p) => p.trim()).filter(Boolean)
      : [];

    res.status(200).json({
      status: "ok",
      settings: {
        ...(doc?.bkashNumber ? { bkashNumber: doc.bkashNumber } : {}),
        ...(doc?.nagadNumber ? { nagadNumber: doc.nagadNumber } : {}),
        ...(doc?.rocketNumber ? { rocketNumber: doc.rocketNumber } : {}),
        ...(doc?.officeAddress ? { officeAddress: doc.officeAddress } : {}),
        ...(doc?.officePhone ? { officePhone: doc.officePhone } : {}),
        ...(doc?.supportPhone ? { supportPhone: doc.supportPhone } : {}),
        ...(doc?.officeEmail ? { officeEmail: doc.officeEmail } : {}),
        ...(doc?.xUrl ? { xUrl: doc.xUrl } : {}),
        ...(doc?.facebookUrl ? { facebookUrl: doc.facebookUrl } : {}),
        ...(doc?.linkedinUrl ? { linkedinUrl: doc.linkedinUrl } : {}),
        ...(doc?.youtubeUrl ? { youtubeUrl: doc.youtubeUrl } : {}),
        ...(advisors.length > 0 ? { advisors } : {}),
        ...(partnerCenters.length > 0 ? { partnerCenters } : {}),
      },
    });
  } catch {
    sendError(res, 500, "Failed to load site settings.");
  }
};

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
    "supportPhone",
    "officeEmail",
    "bkashNumber",
    "nagadNumber",
    "rocketNumber",
    "xUrl",
    "facebookUrl",
    "linkedinUrl",
    "youtubeUrl",
    "advisors",
    "partnerCenters",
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

  if (body.supportPhone !== undefined) {
    if (typeof body.supportPhone !== "string") {
      sendError(res, 400, "Support phone must be a string.");
      return;
    }
    const trimmed = body.supportPhone.trim();
    if (trimmed) setFields.supportPhone = trimmed;
    else unsetFields.supportPhone = 1;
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

  if (body.bkashNumber !== undefined) {
    if (typeof body.bkashNumber !== "string") {
      sendError(res, 400, "bKash number must be a string.");
      return;
    }
    const compact = body.bkashNumber.replace(/[\s-]/g, "").trim();
    if (compact) {
      if (!BD_MFS_NUMBER_REGEX.test(compact)) {
        sendError(
          res,
          400,
          "bKash number must be a valid 11-digit Bangladeshi mobile number (01XXXXXXXXX)."
        );
        return;
      }
      setFields.bkashNumber = compact;
    } else {
      unsetFields.bkashNumber = 1;
    }
  }

  if (body.nagadNumber !== undefined) {
    if (typeof body.nagadNumber !== "string") {
      sendError(res, 400, "Nagad number must be a string.");
      return;
    }
    const compact = body.nagadNumber.replace(/[\s-]/g, "").trim();
    if (compact) {
      if (!BD_MFS_NUMBER_REGEX.test(compact)) {
        sendError(
          res,
          400,
          "Nagad number must be a valid 11-digit Bangladeshi mobile number (01XXXXXXXXX)."
        );
        return;
      }
      setFields.nagadNumber = compact;
    } else {
      unsetFields.nagadNumber = 1;
    }
  }

  if (body.rocketNumber !== undefined) {
    if (typeof body.rocketNumber !== "string") {
      sendError(res, 400, "Rocket number must be a string.");
      return;
    }
    const compact = body.rocketNumber.replace(/[\s-]/g, "").trim();
    if (compact) {
      if (!BD_MFS_NUMBER_REGEX.test(compact)) {
        sendError(
          res,
          400,
          "Rocket number must be a valid 11-digit Bangladeshi mobile number (01XXXXXXXXX)."
        );
        return;
      }
      setFields.rocketNumber = compact;
    } else {
      unsetFields.rocketNumber = 1;
    }
  }

  const socialFields: Array<{ key: "xUrl" | "facebookUrl" | "linkedinUrl" | "youtubeUrl"; label: string }> = [
    { key: "xUrl", label: "X (Twitter) URL" },
    { key: "facebookUrl", label: "Facebook URL" },
    { key: "linkedinUrl", label: "LinkedIn URL" },
    { key: "youtubeUrl", label: "YouTube URL" },
  ];

  for (const field of socialFields) {
    const raw = body[field.key];
    if (raw !== undefined) {
      if (typeof raw !== "string") {
        sendError(res, 400, `${field.label} must be a string.`);
        return;
      }
      const trimmed = raw.trim();
      if (trimmed) {
        if (!isValidHttpUrl(trimmed)) {
          sendError(
            res,
            400,
            `${field.label} must be a valid http:// or https:// URL.`
          );
          return;
        }
        setFields[field.key] = trimmed;
      } else {
        unsetFields[field.key] = 1;
      }
    }
  }

  if (body.advisors !== undefined) {
    if (!Array.isArray(body.advisors)) {
      sendError(res, 400, "Advisors must be a list.");
      return;
    }
    const cleanedAdvisors: IAdvisorItem[] = [];
    for (const item of body.advisors) {
      if (typeof item !== "object" || item === null) {
        sendError(res, 400, "Each advisor must include name and title.");
        return;
      }
      const rec = item as Record<string, unknown>;
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      const title = typeof rec.title === "string" ? rec.title.trim() : "";
      const imageUrl =
        typeof rec.imageUrl === "string" ? rec.imageUrl.trim() : "";
      if (!name || !title) {
        sendError(res, 400, "Each advisor must include both name and title.");
        return;
      }
      if (imageUrl && !isValidHttpUrl(imageUrl)) {
        sendError(
          res,
          400,
          "Advisor imageUrl must be a valid http:// or https:// URL."
        );
        return;
      }
      cleanedAdvisors.push({
        name,
        title,
        ...(imageUrl ? { imageUrl } : {}),
      });
    }
    setFields.advisors = cleanedAdvisors;
  }

  if (body.partnerCenters !== undefined) {
    if (!Array.isArray(body.partnerCenters)) {
      sendError(res, 400, "Partner medical centers must be a list of names.");
      return;
    }
    const cleanedPartners: string[] = [];
    for (const item of body.partnerCenters) {
      if (typeof item !== "string") {
        sendError(res, 400, "Each partner medical center must be a string.");
        return;
      }
      const trimmed = item.trim();
      if (trimmed) cleanedPartners.push(trimmed);
    }
    setFields.partnerCenters = cleanedPartners;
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
