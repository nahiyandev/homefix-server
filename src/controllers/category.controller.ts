import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Category } from "../models/category.model";
import { User } from "../models/user.model";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const CATEGORY_ALLOWED_FIELDS = ["name", "description"] as const;

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const getProviderCountMap = async (
  verifiedOnly: boolean
): Promise<Map<string, number>> => {
  const matchFilter: Record<string, unknown> = {
    role: "operator",
    category: { $exists: true, $nin: [null, ""] },
  };
  if (verifiedOnly) {
    matchFilter.isVerified = true;
    matchFilter.isSuspended = { $ne: true };
  }

  const rows = await User.aggregate<{ _id: string; count: number }>([
    { $match: matchFilter },
    {
      $group: {
        _id: { $toLower: "$category" },
        count: { $sum: 1 },
      },
    },
  ]);

  const map = new Map<string, number>();
  for (const row of rows) {
    if (typeof row._id === "string") {
      map.set(row._id.trim(), row.count);
    }
  }
  return map;
};

export const getPublicCategories = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const [categories, countMap] = await Promise.all([
      Category.find({}).sort({ name: 1 }),
      getProviderCountMap(true),
    ]);

    res.status(200).json({
      status: "ok",
      categories: categories.map((cat) => ({
        id: String(cat._id),
        name: cat.name,
        ...(cat.description ? { description: cat.description } : {}),
        ProviderCount: countMap.get(cat.name.trim().toLowerCase()) ?? 0,
        createdAt: cat.createdAt,
      })),
    });
  } catch {
    sendError(res, 500, "Failed to load service categories.");
  }
};

export const getAdminCategories = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const [categories, countMap] = await Promise.all([
      Category.find({}).sort({ name: 1 }),
      getProviderCountMap(false),
    ]);

    res.status(200).json({
      status: "ok",
      categories: categories.map((cat) => ({
        id: String(cat._id),
        name: cat.name,
        ...(cat.description ? { description: cat.description } : {}),
        ProviderCount: countMap.get(cat.name.trim().toLowerCase()) ?? 0,
        createdAt: cat.createdAt,
      })),
    });
  } catch {
    sendError(res, 500, "Failed to load service categories.");
  }
};

export const createAdminCategory = async (
  req: Request,
  res: Response
): Promise<void> => {
  const guard = validateAllowedBody(req.body, CATEGORY_ALLOWED_FIELDS);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";

  if (name.length < 2 || name.length > 80) {
    sendError(
      res,
      400,
      "Service category name must be between 2 and 80 characters."
    );
    return;
  }

  if (description.length > 300) {
    sendError(res, 400, "Description cannot exceed 300 characters.");
    return;
  }

  try {
    const existing = await Category.findOne({
      name: new RegExp(`^${escapeRegex(name)}$`, "i"),
    });

    if (existing) {
      sendError(
        res,
        409,
        `Service category '${existing.name}' already exists.`,
        "CONFLICT"
      );
      return;
    }

    const category = await Category.create({
      name,
      ...(description ? { description } : {}),
    });

    res.status(201).json({
      status: "ok",
      category: {
        id: String(category._id),
        name: category.name,
        ...(category.description ? { description: category.description } : {}),
        ProviderCount: 0,
        createdAt: category.createdAt,
      },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      sendError(
        res,
        409,
        `Service category '${name}' already exists.`,
        "CONFLICT"
      );
      return;
    }

    sendError(res, 500, "Failed to create service category.");
  }
};

export const updateAdminCategory = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Service category not found.");
    return;
  }

  const guard = validateAllowedBody(req.body, CATEGORY_ALLOWED_FIELDS);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;

  try {
    const category = await Category.findById(id);
    if (!category) {
      sendError(res, 404, "Service category not found.");
      return;
    }

    const previousName = category.name;

    if (body.name !== undefined) {
      if (typeof body.name !== "string") {
        sendError(res, 400, "Service category name must be a string.");
        return;
      }
      const nextName = body.name.trim();
      if (nextName.length < 2 || nextName.length > 80) {
        sendError(
          res,
          400,
          "Service category name must be between 2 and 80 characters."
        );
        return;
      }

      const duplicate = await Category.findOne({
        _id: { $ne: category._id },
        name: new RegExp(`^${escapeRegex(nextName)}$`, "i"),
      });

      if (duplicate) {
        sendError(
          res,
          409,
          `Service category '${duplicate.name}' already exists.`,
          "CONFLICT"
        );
        return;
      }

      category.name = nextName;
    }

    if (body.description !== undefined) {
      if (typeof body.description !== "string") {
        sendError(res, 400, "Description must be a string.");
        return;
      }
      const nextDesc = body.description.trim();
      if (nextDesc.length > 300) {
        sendError(res, 400, "Description cannot exceed 300 characters.");
        return;
      }
      category.description = nextDesc || undefined;
    }

    await category.save();

    // Keep linked Providers synced if the category was renamed
    if (previousName !== category.name) {
      await User.updateMany(
        {
          role: "operator",
          category: new RegExp(`^${escapeRegex(previousName)}$`, "i"),
        },
        { $set: { category: category.name } }
      );
    }

    const ProviderCount = await User.countDocuments({
      role: "operator",
      category: new RegExp(`^${escapeRegex(category.name)}$`, "i"),
    });

    res.status(200).json({
      status: "ok",
      category: {
        id: String(category._id),
        name: category.name,
        ...(category.description ? { description: category.description } : {}),
        ProviderCount,
        createdAt: category.createdAt,
      },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      sendError(
        res,
        409,
        "A service category with that name already exists.",
        "CONFLICT"
      );
      return;
    }

    sendError(res, 500, "Failed to update service category.");
  }
};

export const deleteAdminCategory = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Service category not found.");
    return;
  }

  try {
    const category = await Category.findById(id);
    if (!category) {
      sendError(res, 404, "Service category not found.");
      return;
    }

    const assignedProviders = await User.countDocuments({
      role: "operator",
      category: new RegExp(`^${escapeRegex(category.name)}$`, "i"),
    });

    if (assignedProviders > 0) {
      sendError(
        res,
        400,
        `Cannot delete '${category.name}' because ${assignedProviders} ${assignedProviders === 1 ? "provider is" : "providers are"} still assigned to it. Reassign those providers first.`
      );
      return;
    }

    await category.deleteOne();

    res.status(200).json({
      status: "ok",
      message: "Service category deleted successfully.",
      id: String(category._id),
    });
  } catch {
    sendError(res, 500, "Failed to delete service category.");
  }
};
