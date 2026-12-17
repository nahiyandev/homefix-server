import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import { Slot } from "../models/slot.model";
import { User } from "../models/user.model";
import { buildPaginatedResponse, parsePagination } from "../utils/pagination";
import { getSingleDoctorRatingStats } from "../utils/ratings";
import {
  getTodayUtcMidnight,
  getUtcDayRange,
  normalizeDateToUtcMidnight,
  parseTimeToMinutes,
} from "../utils/time";

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const getQueryString = (value: unknown): string => {
  return typeof value === "string" ? value.trim() : "";
};

interface AggregatedDoctorRow {
  _id: mongoose.Types.ObjectId;
  name: string;
  profileImage?: string;
  bio?: string;
  department?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  licenseNumber?: string;
  isVerified?: boolean;
  createdAt: Date;
  averageRating: number | null;
  reviewCount: number;
}

const formatAggregatedDoctor = (doc: AggregatedDoctorRow) => ({
  id: String(doc._id),
  name: doc.name,
  ...(doc.profileImage ? { profileImage: doc.profileImage } : {}),
  ...(doc.bio ? { bio: doc.bio } : {}),
  ...(doc.department ? { department: doc.department } : {}),
  ...(doc.clinic ? { clinic: doc.clinic } : {}),
  ...(typeof doc.consultationFee === "number"
    ? { consultationFee: doc.consultationFee }
    : {}),
  ...(doc.location ? { location: doc.location } : {}),
  ...(doc.licenseNumber ? { licenseNumber: doc.licenseNumber } : {}),
  isVerified: Boolean(doc.isVerified),
  averageRating:
    typeof doc.averageRating === "number"
      ? Math.round(doc.averageRating * 10) / 10
      : null,
  reviewCount: typeof doc.reviewCount === "number" ? doc.reviewCount : 0,
  createdAt: doc.createdAt,
});

const buildRatingLookupStages = () => [
  {
    $lookup: {
      from: "reviews",
      localField: "_id",
      foreignField: "doctor",
      as: "_reviews",
    },
  },
  {
    $addFields: {
      reviewCount: { $size: "$_reviews" },
      averageRating: {
        $cond: [
          { $gt: [{ $size: "$_reviews" }, 0] },
          { $avg: "$_reviews.rating" },
          null,
        ],
      },
      _sortRating: {
        $cond: [
          { $gt: [{ $size: "$_reviews" }, 0] },
          { $avg: "$_reviews.rating" },
          -1,
        ],
      },
    },
  },
  {
    $project: {
      password: 0,
      email: 0,
      _reviews: 0,
    },
  },
];

const ALLOWED_DOCTOR_SORTS = [
  "fee-asc",
  "fee-desc",
  "rating-desc",
  "createdAt-desc",
] as const;

type DoctorSort = (typeof ALLOWED_DOCTOR_SORTS)[number];

export const getDoctors = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const department = getQueryString(req.query.department);
    const location = getQueryString(req.query.location);
    const search = getQueryString(req.query.search);
    const minFeeRaw = getQueryString(req.query.minFee);
    const maxFeeRaw = getQueryString(req.query.maxFee);

    let sortParam: DoctorSort = "rating-desc";
    if (req.query.sort !== undefined) {
      const rawSort =
        typeof req.query.sort === "string" ? req.query.sort.trim() : "";
      if (
        !rawSort ||
        !ALLOWED_DOCTOR_SORTS.includes(rawSort as DoctorSort)
      ) {
        res.status(400).json({
          status: "error",
          code: "VALIDATION_ERROR",
          message: `Invalid sort value. Allowed values: ${ALLOWED_DOCTOR_SORTS.join(", ")}.`,
        });
        return;
      }
      sortParam = rawSort as DoctorSort;
    }

    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      res.status(400).json(pagination.error);
      return;
    }
    const { page, pageSize, skip } = pagination;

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
        sortSpec = { consultationFee: 1, _sortRating: -1, name: 1 };
        break;
      case "fee-desc":
        sortSpec = { consultationFee: -1, _sortRating: -1, name: 1 };
        break;
      case "createdAt-desc":
        sortSpec = { createdAt: -1, _id: -1 };
        break;
      case "rating-desc":
        sortSpec = { _sortRating: -1, reviewCount: -1, name: 1 };
        break;
    }

    const [docs, totalItems] = await Promise.all([
      User.aggregate<AggregatedDoctorRow>([
        { $match: filter },
        ...buildRatingLookupStages(),
        { $sort: sortSpec },
        { $skip: skip },
        { $limit: pageSize },
      ]),
      User.countDocuments(filter),
    ]);

    res
      .status(200)
      .json(
        buildPaginatedResponse(
          docs.map(formatAggregatedDoctor),
          page,
          pageSize,
          totalItems
        )
      );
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

    const docs = await User.aggregate<AggregatedDoctorRow>([
      { $match: verifiedFilter },
      ...buildRatingLookupStages(),
      { $sort: { _sortRating: -1, reviewCount: -1, createdAt: -1, name: 1 } },
      { $limit: 6 },
    ]);

    res.status(200).json({
      status: "ok",
      doctors: docs.map(formatAggregatedDoctor),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load featured specialists.",
    });
  }
};

export const getDepartments = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const rows = await User.aggregate<{ name: string; doctorCount: number }>([
      {
        $match: {
          role: "operator",
          isVerified: true,
          isSuspended: { $ne: true },
          department: { $exists: true, $nin: [null, ""] },
        },
      },
      {
        $group: {
          _id: "$department",
          doctorCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          name: "$_id",
          doctorCount: 1,
        },
      },
    ]);

    res.status(200).json({
      status: "ok",
      departments: rows,
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load departments.",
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

    const ratingStats = await getSingleDoctorRatingStats(
      doctor._id as mongoose.Types.ObjectId
    );

    res.status(200).json({
      status: "ok",
      doctor: doctor.toPublicDoctor(ratingStats),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load specialist profile.",
    });
  }
};

export const getDoctorPublicSlots = async (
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
        message: "Verified specialist not found.",
      });
      return;
    }

    const todayUtc = getTodayUtcMidnight();
    const dateParam = getQueryString(req.query.date);

    const allUpcomingSlots = await Slot.find({
      doctor: doctor._id,
      date: { $gte: todayUtc },
    }).sort({ date: 1 });

    const availableDates = Array.from(
      new Set(allUpcomingSlots.map((slot) => slot.date.toISOString().slice(0, 10)))
    ).sort();

    let targetSlots = allUpcomingSlots;

    if (dateParam) {
      const normalized = normalizeDateToUtcMidnight(dateParam);
      if (!normalized) {
        res.status(400).json({
          status: "error",
          message: "Invalid date format. Expected YYYY-MM-DD.",
        });
        return;
      }

      const { start, end } = getUtcDayRange(normalized);
      targetSlots = await Slot.find({
        doctor: doctor._id,
        date: { $gte: start, $lt: end },
      }).sort({ date: 1 });
    }

    targetSlots.sort((a, b) => {
      const dateDiff = a.date.getTime() - b.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      return (
        (parseTimeToMinutes(a.startTime) ?? 0) -
        (parseTimeToMinutes(b.startTime) ?? 0)
      );
    });

    const slotIds = targetSlots.map((s) => s._id);
    const confirmedAppointments =
      slotIds.length > 0
        ? await Appointment.find({
            doctor: doctor._id,
            slot: { $in: slotIds },
            status: "Confirmed",
          }).select("slot")
        : [];

    const confirmedSlotIds = new Set(
      confirmedAppointments
        .map((a) => (a.slot ? String(a.slot) : ""))
        .filter(Boolean)
    );

    res.status(200).json({
      status: "ok",
      availableDates,
      slots: targetSlots.map((slot) => {
        const slotId = String(slot._id);
        const booked = Boolean(slot.isBooked || confirmedSlotIds.has(slotId));
        return {
          id: slotId,
          doctor: String(slot.doctor),
          date: slot.date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          fee: slot.fee,
          mode: slot.mode,
          isBooked: booked,
          booked,
        };
      }),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load specialist slots.",
    });
  }
};
