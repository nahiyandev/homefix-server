import type { Request, Response } from "express";
import mongoose from "mongoose";
import { User } from "../models/user.model";

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const getQueryString = (value: unknown): string => {
  return typeof value === "string" ? value.trim() : "";
};

export const getDoctors = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const department = getQueryString(req.query.department);
    const location = getQueryString(req.query.location);
    const search = getQueryString(req.query.search);
    const sortParam = getQueryString(req.query.sort) || "rating-desc";
    const minFeeRaw = getQueryString(req.query.minFee);
    const maxFeeRaw = getQueryString(req.query.maxFee);

    const parsedPage = Number.parseInt(getQueryString(req.query.page), 10);
    const parsedLimit = Number.parseInt(getQueryString(req.query.limit), 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 50)
        : 6;
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    };

    if (department && department.toLowerCase() !== "all") {
      filter.department = new RegExp(`^${escapeRegex(department)}$`, "i");
    }

    if (location) {
      filter.location = new RegExp(escapeRegex(location), "i");
    }

    const feeFilter: Record<string, number> = {};
    if (minFeeRaw !== "") {
      const minFee = Number(minFeeRaw);
      if (Number.isFinite(minFee) && minFee >= 0) {
        feeFilter.$gte = minFee;
      }
    }
    if (maxFeeRaw !== "") {
      const maxFee = Number(maxFeeRaw);
      if (Number.isFinite(maxFee) && maxFee >= 0) {
        feeFilter.$lte = maxFee;
      }
    }
    if (Object.keys(feeFilter).length > 0) {
      filter.consultationFee = feeFilter;
    }

    if (search) {
      const searchRegex = new RegExp(escapeRegex(search), "i");
      filter.$or = [
        { name: searchRegex },
        { department: searchRegex },
        { location: searchRegex },
        { clinic: searchRegex },
      ];
    }

    let sortSpec: Record<string, 1 | -1>;
    switch (sortParam) {
      case "fee-asc":
        sortSpec = { consultationFee: 1, rating: -1, name: 1 };
        break;
      case "fee-desc":
        sortSpec = { consultationFee: -1, rating: -1, name: 1 };
        break;
      case "rating-desc":
      default:
        sortSpec = { rating: -1, totalReviews: -1, name: 1 };
        break;
    }

    const [docs, total] = await Promise.all([
      User.find(filter).sort(sortSpec).skip(skip).limit(limit),
      User.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.status(200).json({
      status: "ok",
      doctors: docs.map((doc) => doc.toPublicDoctor()),
      total,
      page,
      limit,
      totalPages,
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load specialists.",
    });
  }
};

export const getFeaturedDoctors = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const verifiedFilter = {
      role: "operator" as const,
      isVerified: true,
      isSuspended: { $ne: true },
    };

    const [docs, verifiedDoctors, distinctDepartments, reviewTotals] =
      await Promise.all([
        User.find(verifiedFilter)
          .sort({ rating: -1, totalReviews: -1, name: 1 })
          .limit(6),
        User.countDocuments(verifiedFilter),
        User.distinct("department", verifiedFilter),
        User.aggregate<{ totalReviews: number }>([
          { $match: verifiedFilter },
          {
            $group: {
              _id: null,
              totalReviews: { $sum: { $ifNull: ["$totalReviews", 0] } },
            },
          },
        ]),
      ]);

    const departmentsCount = distinctDepartments.filter(
      (dept): dept is string => typeof dept === "string" && dept.trim().length > 0
    ).length;

    const totalReviews = reviewTotals[0]?.totalReviews ?? 0;

    res.status(200).json({
      status: "ok",
      doctors: docs.map((doc) => doc.toPublicDoctor()),
      stats: {
        verifiedDoctors,
        departmentsCount,
        totalReviews,
      },
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load featured specialists.",
    });
  }
};

export const getDoctorById = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(404).json({
      status: "error",
      message: "Specialist not found.",
    });
    return;
  }

  try {
    const doctor = await User.findOne({
      _id: id,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    });

    if (!doctor) {
      res.status(404).json({
        status: "error",
        message: "Specialist not found.",
      });
      return;
    }

    res.status(200).json({
      status: "ok",
      doctor: doctor.toPublicDoctor(),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load specialist profile.",
    });
  }
};
