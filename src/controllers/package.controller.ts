import type { Request, Response } from "express";
import mongoose from "mongoose";
import { ServicePackage, type IServicePackage } from "../models/package.model";
import { User } from "../models/user.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const PACKAGE_ALLOWED_FIELDS = [
  "name",
  "description",
  "price",
  "includedItems",
  "isActive",
] as const;

const formatPackage = (pkg: IServicePackage) => ({
  id: String(pkg._id),
  Provider: String(pkg.Provider),
  name: pkg.name,
  description: pkg.description,
  price: pkg.price,
  includedItems: pkg.includedItems,
  isActive: Boolean(pkg.isActive),
  createdAt: pkg.createdAt,
  updatedAt: pkg.updatedAt,
});

const parseIncludedItems = (raw: unknown): string[] | null => {
  if (!Array.isArray(raw)) return null;
  const cleaned = raw
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 20);
  return cleaned.length > 0 ? cleaned : null;
};

export const getProviderPackages = async (
  req: Request,
  res: Response
): Promise<void> => {
  const providerId =
    typeof req.params.id === "string" ? req.params.id.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(providerId)) {
    sendError(res, 404, "Provider not found.");
    return;
  }

  try {
    const provider = await User.findOne({
      _id: providerId,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    }).select("_id");

    if (!provider) {
      sendError(res, 404, "Provider not found.");
      return;
    }

    const packages = await ServicePackage.find({
      Provider: provider._id,
      isActive: true,
    }).sort({ price: 1, createdAt: -1 });

    res.status(200).json({
      status: "ok",
      packages: packages.map(formatPackage),
    });
  } catch {
    sendError(res, 500, "Failed to load service packages.");
  }
};

export const getMyPackages = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    const packages = await ServicePackage.find({
      Provider: req.user._id,
    }).sort({ createdAt: -1 });

    res.status(200).json({
      status: "ok",
      packages: packages.map(formatPackage),
    });
  } catch {
    sendError(res, 500, "Failed to load your service packages.");
  }
};

export const createPackage = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const guard = validateAllowedBody(req.body, PACKAGE_ALLOWED_FIELDS, [
    "Provider",
  ]);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  const price = Number(body.price);
  const includedItems = parseIncludedItems(body.includedItems);

  if (name.length < 2 || name.length > 100) {
    sendError(
      res,
      400,
      "Package name must be between 2 and 100 characters.",
      "VALIDATION_ERROR"
    );
    return;
  }

  if (description.length < 3 || description.length > 500) {
    sendError(
      res,
      400,
      "Package description must be between 3 and 500 characters.",
      "VALIDATION_ERROR"
    );
    return;
  }

  if (!Number.isFinite(price) || price <= 0) {
    sendError(
      res,
      400,
      "Package price must be a positive number.",
      "VALIDATION_ERROR"
    );
    return;
  }

  if (!includedItems) {
    sendError(
      res,
      400,
      "Please include at least one item in this service package.",
      "VALIDATION_ERROR"
    );
    return;
  }

  try {
    const created = await ServicePackage.create({
      Provider: req.user._id,
      name,
      description,
      price: Math.round(price),
      includedItems,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
    });

    res.status(201).json({
      status: "ok",
      package: formatPackage(created),
    });
  } catch {
    sendError(res, 500, "Failed to create service package.");
  }
};

export const updatePackage = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Service package not found.");
    return;
  }

  const guard = validateAllowedBody(req.body, PACKAGE_ALLOWED_FIELDS, [
    "Provider",
  ]);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;

  try {
    const pkg = await ServicePackage.findById(id);
    if (!pkg || String(pkg.Provider) !== String(req.user._id)) {
      sendError(res, 404, "Service package not found.");
      return;
    }

    if (body.name !== undefined) {
      const nextName = typeof body.name === "string" ? body.name.trim() : "";
      if (nextName.length < 2 || nextName.length > 100) {
        sendError(
          res,
          400,
          "Package name must be between 2 and 100 characters.",
          "VALIDATION_ERROR"
        );
        return;
      }
      pkg.name = nextName;
    }

    if (body.description !== undefined) {
      const nextDesc =
        typeof body.description === "string" ? body.description.trim() : "";
      if (nextDesc.length < 3 || nextDesc.length > 500) {
        sendError(
          res,
          400,
          "Package description must be between 3 and 500 characters.",
          "VALIDATION_ERROR"
        );
        return;
      }
      pkg.description = nextDesc;
    }

    if (body.price !== undefined) {
      const nextPrice = Number(body.price);
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        sendError(
          res,
          400,
          "Package price must be a positive number.",
          "VALIDATION_ERROR"
        );
        return;
      }
      pkg.price = Math.round(nextPrice);
    }

    if (body.includedItems !== undefined) {
      const nextItems = parseIncludedItems(body.includedItems);
      if (!nextItems) {
        sendError(
          res,
          400,
          "Please include at least one item in this service package.",
          "VALIDATION_ERROR"
        );
        return;
      }
      pkg.includedItems = nextItems;
    }

    if (body.isActive !== undefined) {
      pkg.isActive = Boolean(body.isActive);
    }

    await pkg.save();

    res.status(200).json({
      status: "ok",
      package: formatPackage(pkg),
    });
  } catch {
    sendError(res, 500, "Failed to update service package.");
  }
};

export const deletePackage = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Service package not found.");
    return;
  }

  try {
    const pkg = await ServicePackage.findById(id);
    if (!pkg || String(pkg.Provider) !== String(req.user._id)) {
      sendError(res, 404, "Service package not found.");
      return;
    }

    await pkg.deleteOne();

    res.status(200).json({
      status: "ok",
      id: String(pkg._id),
      message: "Service package deleted successfully.",
    });
  } catch {
    sendError(res, 500, "Failed to delete service package.");
  }
};
