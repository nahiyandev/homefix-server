import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Department } from "../models/department.model";
import { User } from "../models/user.model";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const DEPARTMENT_ALLOWED_FIELDS = ["name", "description"] as const;

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const getProviderCountMap = async (verifiedOnly: boolean): Promise<Map<string, number>> => {
  const matchFilter: Record<string, unknown> = {
    role: "operator",
    department: { $exists: true, $nin: [null, ""] },
  };
  if (verifiedOnly) {
    matchFilter.isVerified = true;
    matchFilter.isSuspended = { $ne: true };
  }

  const rows = await User.aggregate<{ _id: string; count: number }>([
    { $match: matchFilter },
    {
      $group: {
        _id: { $toLower: "$department" },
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

export const getPublicDepartments = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const [departments, countMap] = await Promise.all([
      Department.find({}).sort({ name: 1 }),
      getProviderCountMap(true),
    ]);

    res.status(200).json({
      status: "ok",
      departments: departments.map((dept) => ({
        id: String(dept._id),
        name: dept.name,
        ...(dept.description ? { description: dept.description } : {}),
        ProviderCount: countMap.get(dept.name.trim().toLowerCase()) ?? 0,
        createdAt: dept.createdAt,
      })),
    });
  } catch {
    sendError(res, 500, "Failed to load departments.");
  }
};

export const getAdminDepartments = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const [departments, countMap] = await Promise.all([
      Department.find({}).sort({ name: 1 }),
      getProviderCountMap(false),
    ]);

    res.status(200).json({
      status: "ok",
      departments: departments.map((dept) => ({
        id: String(dept._id),
        name: dept.name,
        ...(dept.description ? { description: dept.description } : {}),
        ProviderCount: countMap.get(dept.name.trim().toLowerCase()) ?? 0,
        createdAt: dept.createdAt,
      })),
    });
  } catch {
    sendError(res, 500, "Failed to load departments.");
  }
};

export const createAdminDepartment = async (
  req: Request,
  res: Response
): Promise<void> => {
  const guard = validateAllowedBody(req.body, DEPARTMENT_ALLOWED_FIELDS);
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
      "Department name must be between 2 and 80 characters."
    );
    return;
  }

  if (description.length > 300) {
    sendError(res, 400, "Description cannot exceed 300 characters.");
    return;
  }

  try {
    const existing = await Department.findOne({
      name: new RegExp(`^${escapeRegex(name)}$`, "i"),
    });

    if (existing) {
      sendError(
        res,
        409,
        `Department '${existing.name}' already exists.`,
        "CONFLICT"
      );
      return;
    }

    const department = await Department.create({
      name,
      ...(description ? { description } : {}),
    });

    res.status(201).json({
      status: "ok",
      department: {
        id: String(department._id),
        name: department.name,
        ...(department.description
          ? { description: department.description }
          : {}),
        ProviderCount: 0,
        createdAt: department.createdAt,
      },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      sendError(res, 409, `Department '${name}' already exists.`, "CONFLICT");
      return;
    }

    sendError(res, 500, "Failed to create department.");
  }
};

export const updateAdminDepartment = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Department not found.");
    return;
  }

  const guard = validateAllowedBody(req.body, DEPARTMENT_ALLOWED_FIELDS);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;

  try {
    const department = await Department.findById(id);
    if (!department) {
      sendError(res, 404, "Department not found.");
      return;
    }

    const previousName = department.name;

    if (body.name !== undefined) {
      if (typeof body.name !== "string") {
        sendError(res, 400, "Department name must be a string.");
        return;
      }
      const nextName = body.name.trim();
      if (nextName.length < 2 || nextName.length > 80) {
        sendError(
          res,
          400,
          "Department name must be between 2 and 80 characters."
        );
        return;
      }

      const duplicate = await Department.findOne({
        _id: { $ne: department._id },
        name: new RegExp(`^${escapeRegex(nextName)}$`, "i"),
      });

      if (duplicate) {
        sendError(
          res,
          409,
          `Department '${duplicate.name}' already exists.`,
          "CONFLICT"
        );
        return;
      }

      department.name = nextName;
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
      department.description = nextDesc || undefined;
    }

    await department.save();

    // Keep linked Providers synced if the department was renamed
    if (previousName !== department.name) {
      await User.updateMany(
        {
          role: "operator",
          department: new RegExp(`^${escapeRegex(previousName)}$`, "i"),
        },
        { $set: { department: department.name } }
      );
    }

    const ProviderCount = await User.countDocuments({
      role: "operator",
      department: new RegExp(`^${escapeRegex(department.name)}$`, "i"),
    });

    res.status(200).json({
      status: "ok",
      department: {
        id: String(department._id),
        name: department.name,
        ...(department.description
          ? { description: department.description }
          : {}),
        ProviderCount,
        createdAt: department.createdAt,
      },
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      sendError(res, 409, "A department with that name already exists.", "CONFLICT");
      return;
    }

    sendError(res, 500, "Failed to update department.");
  }
};

export const deleteAdminDepartment = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Department not found.");
    return;
  }

  try {
    const department = await Department.findById(id);
    if (!department) {
      sendError(res, 404, "Department not found.");
      return;
    }

    const assignedProviders = await User.countDocuments({
      role: "operator",
      department: new RegExp(`^${escapeRegex(department.name)}$`, "i"),
    });

    if (assignedProviders > 0) {
      sendError(
        res,
        400,
        `Cannot delete '${department.name}' because ${assignedProviders} ${assignedProviders === 1 ? "Provider is" : "Providers are"} still assigned to it. Reassign those Providers first.`
      );
      return;
    }

    await department.deleteOne();

    res.status(200).json({
      status: "ok",
      message: "Department deleted successfully.",
      id: String(department._id),
    });
  } catch {
    sendError(res, 500, "Failed to delete department.");
  }
};
