import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Booking } from "../models/Booking.model";
import { Slot } from "../models/slot.model";
import { User } from "../models/user.model";
import { releaseExpiredHolds } from "../services/hold-expiry.service";
import { buildPaginatedResponse, parsePagination } from "../utils/pagination";
import { normalizeConsultationMode } from "../utils/meeting";
import { getSingleProviderRatingStats } from "../utils/ratings";
import {
  getTodayUtcMidnight,
  getUtcDayRange,
  normalizeDateToUtcMidnight,
  parseTimeToMinutes,
} from "../utils/time";
import { sendError } from "../utils/http-error";

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const getQueryString = (value: unknown): string => {
  return typeof value === "string" ? value.trim() : "";
};

interface AggregatedProviderRow {
  _id: mongoose.Types.ObjectId;
  name: string;
  profileImage?: string;
  bio?: string;
  department?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  licenseNumber?: string;
  experienceYears?: number;
  isVerified?: boolean;
  createdAt: Date;
  averageRating: number | null;
  reviewCount: number;
}

interface TodaySlotSummary {
  count: number;
  nextTime?: string;
}

const formatAggregatedProvider = (
  doc: AggregatedProviderRow,
  todaySlot?: TodaySlotSummary
) => ({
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
  ...(typeof doc.experienceYears === "number"
    ? { experienceYears: doc.experienceYears }
    : {}),
  isVerified: Boolean(doc.isVerified),
  averageRating:
    typeof doc.averageRating === "number"
      ? Math.round(doc.averageRating * 10) / 10
      : null,
  reviewCount: typeof doc.reviewCount === "number" ? doc.reviewCount : 0,
  availableToday: Boolean(todaySlot && todaySlot.count > 0),
  availableSlotsToday: todaySlot?.count ?? 0,
  ...(todaySlot?.nextTime ? { nextSlotTimeToday: todaySlot.nextTime } : {}),
  createdAt: doc.createdAt,
});

const getTodayAvailableSlotsMap = async (
  ProviderIds?: mongoose.Types.ObjectId[]
): Promise<Map<string, TodaySlotSummary>> => {
  const todayStart = getTodayUtcMidnight();
  const { end: todayEnd } = getUtcDayRange(todayStart);

  const match: Record<string, unknown> = {
    date: { $gte: todayStart, $lt: todayEnd },
    isBooked: false,
  };
  if (ProviderIds && ProviderIds.length > 0) {
    match.Provider = { $in: ProviderIds };
  }

  const rows = await Slot.aggregate<{
    _id: mongoose.Types.ObjectId;
    count: number;
    times: string[];
  }>([
    { $match: match },
    {
      $group: {
        _id: "$Provider",
        count: { $sum: 1 },
        times: { $push: "$startTime" },
      },
    },
  ]);

  const map = new Map<string, TodaySlotSummary>();
  for (const row of rows) {
    const sortedTimes = [...row.times].sort(
      (a, b) => (parseTimeToMinutes(a) ?? 0) - (parseTimeToMinutes(b) ?? 0)
    );
    map.set(String(row._id), {
      count: row.count,
      nextTime: sortedTimes[0],
    });
  }
  return map;
};

const buildRatingLookupStages = () => [
  {
    $lookup: {
      from: "reviews",
      let: { ProviderId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$Provider", "$$ProviderId"] },
            $or: [
              { moderationStatus: "approved" },
              { moderationStatus: { $exists: false } },
            ],
          },
        },
      ],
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

const ALLOWED_Provider_SORTS = [
  "fee-asc",
  "fee-desc",
  "rating-desc",
  "createdAt-desc",
] as const;

type ProviderSort = (typeof ALLOWED_Provider_SORTS)[number];

export const getProviders = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const department = getQueryString(req.query.department);
    const location = getQueryString(req.query.location);
    const search = getQueryString(req.query.search);
    const minFeeRaw = getQueryString(req.query.minFee);
    const maxFeeRaw = getQueryString(req.query.maxFee);

    let sortParam: ProviderSort = "rating-desc";
    if (req.query.sort !== undefined) {
      const rawSort =
        typeof req.query.sort === "string" ? req.query.sort.trim() : "";
      if (
        !rawSort ||
        !ALLOWED_Provider_SORTS.includes(rawSort as ProviderSort)
      ) {
        sendError(res, 400, `Invalid sort value. Allowed values: ${ALLOWED_Provider_SORTS.join(", ")}.`, "VALIDATION_ERROR");
        return;
      }
      sortParam = rawSort as ProviderSort;
    }

    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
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

    await releaseExpiredHolds();

    const [docs, totalItems] = await Promise.all([
      User.aggregate<AggregatedProviderRow>([
        { $match: filter },
        ...buildRatingLookupStages(),
        { $sort: sortSpec },
        { $skip: skip },
        { $limit: pageSize },
      ]),
      User.countDocuments(filter),
    ]);

    const todayMap =
      docs.length > 0
        ? await getTodayAvailableSlotsMap(docs.map((d) => d._id))
        : new Map<string, TodaySlotSummary>();

    res
      .status(200)
      .json(
        buildPaginatedResponse(
          docs.map((doc) =>
            formatAggregatedProvider(doc, todayMap.get(String(doc._id)))
          ),
          page,
          pageSize,
          totalItems
        )
      );
  } catch {
    sendError(res, 500, "Failed to load specialists.");
  }
};

export const getFeaturedProviders = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    await releaseExpiredHolds();

    const verifiedFilter = {
      role: "operator" as const,
      isVerified: true,
      isSuspended: { $ne: true },
    };

    const [docs, todayMap] = await Promise.all([
      User.aggregate<AggregatedProviderRow>([
        { $match: verifiedFilter },
        ...buildRatingLookupStages(),
        { $sort: { _sortRating: -1, reviewCount: -1, createdAt: -1, name: 1 } },
        { $limit: 6 },
      ]),
      getTodayAvailableSlotsMap(),
    ]);

    const availableProviderObjectIds = Array.from(todayMap.keys())
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    let availableProvidersNow = 0;
    let liveProviders: Array<ReturnType<typeof formatAggregatedProvider>> = [];

    if (availableProviderObjectIds.length > 0) {
      const [availableCount, liveDocs] = await Promise.all([
        User.countDocuments({
          ...verifiedFilter,
          _id: { $in: availableProviderObjectIds },
        }),
        User.aggregate<AggregatedProviderRow>([
          {
            $match: {
              ...verifiedFilter,
              _id: { $in: availableProviderObjectIds },
            },
          },
          ...buildRatingLookupStages(),
          { $sort: { _sortRating: -1, reviewCount: -1, createdAt: -1, name: 1 } },
          { $limit: 10 },
        ]),
      ]);

      availableProvidersNow = availableCount;
      liveProviders = liveDocs.map((doc) =>
        formatAggregatedProvider(doc, todayMap.get(String(doc._id)))
      );
    }

    res.status(200).json({
      status: "ok",
      Providers: docs.map((doc) =>
        formatAggregatedProvider(doc, todayMap.get(String(doc._id)))
      ),
      availableProvidersNow,
      liveProvider: liveProviders[0] ?? null,
      liveProviders,
    });
  } catch {
    sendError(res, 500, "Failed to load featured specialists.");
  }
};

export const getProviderById = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Specialist not found.");
    return;
  }

  try {
    const Provider = await User.findOne({
      _id: id,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    });

    if (!Provider) {
      sendError(res, 404, "Specialist not found.");
      return;
    }

    const ratingStats = await getSingleProviderRatingStats(
      Provider._id as mongoose.Types.ObjectId
    );

    res.status(200).json({
      status: "ok",
      Provider: Provider.toPublicProvider(ratingStats),
    });
  } catch {
    sendError(res, 500, "Failed to load specialist profile.");
  }
};

export const getProviderPublicSlots = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Specialist not found.");
    return;
  }

  try {
    const Provider = await User.findOne({
      _id: id,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    });

    if (!Provider) {
      sendError(res, 404, "Verified specialist not found.");
      return;
    }

    await releaseExpiredHolds({
      ProviderId: Provider._id as mongoose.Types.ObjectId,
    });

    const todayUtc = getTodayUtcMidnight();
    const dateParam = getQueryString(req.query.date);

    const allUpcomingSlots = await Slot.find({
      Provider: Provider._id,
      date: { $gte: todayUtc },
    });

    const upcomingSlotIds = allUpcomingSlots.map((s) => s._id);
    const confirmedBookings =
      upcomingSlotIds.length > 0
        ? await Booking.find({
            Provider: Provider._id,
            slot: { $in: upcomingSlotIds },
            status: "Confirmed",
          }).select("slot")
        : [];

    const confirmedSlotIds = new Set(
      confirmedBookings
        .map((a) => (a.slot ? String(a.slot) : ""))
        .filter(Boolean)
    );

    // Only include dates that have at least one unbooked slot
    const availableDates = Array.from(
      new Set(
        allUpcomingSlots
          .filter(
            (slot) =>
              !slot.isBooked && !confirmedSlotIds.has(String(slot._id))
          )
          .map((slot) => slot.date.toISOString().slice(0, 10))
      )
    ).sort();

    let targetSlots = allUpcomingSlots;

    if (dateParam) {
      const normalized = normalizeDateToUtcMidnight(dateParam);
      if (!normalized) {
        sendError(res, 400, "Invalid date format. Expected YYYY-MM-DD.");
        return;
      }

      const { start, end } = getUtcDayRange(normalized);
      targetSlots = await Slot.find({
        Provider: Provider._id,
        date: { $gte: start, $lt: end },
      });

      const targetExtraIds = targetSlots
        .map((s) => s._id)
        .filter((sid) => !upcomingSlotIds.some((u) => String(u) === String(sid)));

      if (targetExtraIds.length > 0) {
        const extraConfirmed = await Booking.find({
          Provider: Provider._id,
          slot: { $in: targetExtraIds },
          status: "Confirmed",
        }).select("slot");
        for (const appt of extraConfirmed) {
          if (appt.slot) confirmedSlotIds.add(String(appt.slot));
        }
      }
    }

    targetSlots.sort((a, b) => {
      const dateDiff = a.date.getTime() - b.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      return (
        (parseTimeToMinutes(a.startTime) ?? 0) -
        (parseTimeToMinutes(b.startTime) ?? 0)
      );
    });

    res.status(200).json({
      status: "ok",
      availableDates,
      slots: targetSlots.map((slot) => {
        const slotId = String(slot._id);
        const booked = Boolean(slot.isBooked || confirmedSlotIds.has(slotId));
        return {
          id: slotId,
          Provider: String(slot.Provider),
          date: slot.date,
          startTime: slot.startTime,
          endTime: slot.endTime,
          fee: slot.fee,
          mode: normalizeConsultationMode(slot.mode),
          isBooked: booked,
          booked,
        };
      }),
    });
  } catch {
    sendError(res, 500, "Failed to load specialist slots.");
  }
};

export const getProviderAvailabilityCalendar = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Specialist not found.");
    return;
  }

  const rawMonth = getQueryString(req.query.month);
  const now = new Date();
  const monthStr =
    rawMonth ||
    `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  const monthMatch = /^(\d{4})-(\d{2})$/.exec(monthStr);
  if (!monthMatch) {
    sendError(
      res,
      400,
      "Invalid month format. Expected YYYY-MM.",
      "VALIDATION_ERROR"
    );
    return;
  }

  const year = Number(monthMatch[1]);
  const monthNum = Number(monthMatch[2]);
  if (monthNum < 1 || monthNum > 12) {
    sendError(res, 400, "Month must be between 01 and 12.", "VALIDATION_ERROR");
    return;
  }

  try {
    const Provider = await User.findOne({
      _id: id,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    }).select("_id");

    if (!Provider) {
      sendError(res, 404, "Specialist not found.");
      return;
    }

    await releaseExpiredHolds({
      ProviderId: Provider._id as mongoose.Types.ObjectId,
    });

    const startOfMonth = new Date(Date.UTC(year, monthNum - 1, 1));
    const startOfNextMonth = new Date(Date.UTC(year, monthNum, 1));

    const slots = await Slot.find({
      Provider: Provider._id,
      date: { $gte: startOfMonth, $lt: startOfNextMonth },
    }).lean();

    const slotIds = slots.map((s) => s._id);
    const confirmedBookings =
      slotIds.length > 0
        ? await Booking.find({
            Provider: Provider._id,
            slot: { $in: slotIds },
            status: "Confirmed",
          })
            .select("slot")
            .lean()
        : [];

    const confirmedSet = new Set(
      confirmedBookings
        .map((a) => (a.slot ? String(a.slot) : ""))
        .filter(Boolean)
    );

    const days: Record<
      string,
      { free: number; booked: number; total: number }
    > = {};

    for (const slot of slots) {
      const dayKey = new Date(slot.date).toISOString().slice(0, 10);
      if (!days[dayKey]) {
        days[dayKey] = { free: 0, booked: 0, total: 0 };
      }
      const isBooked = Boolean(
        slot.isBooked || confirmedSet.has(String(slot._id))
      );
      days[dayKey].total += 1;
      if (isBooked) {
        days[dayKey].booked += 1;
      } else {
        days[dayKey].free += 1;
      }
    }

    res.status(200).json({
      status: "ok",
      month: monthStr,
      days,
    });
  } catch {
    sendError(res, 500, "Failed to load availability calendar.");
  }
};
