import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Booking } from "../models/Booking.model";
import { Transaction } from "../models/transaction.model";
import { USER_ROLES, User, type UserRole } from "../models/user.model";
import { sendProviderVerifiedEmail } from "../services/email.service";
import { createNotification } from "../services/notification.service";
import type { AuthenticatedRequest } from "../types/auth-request";
import {
  buildLastNDaysSeries,
  getLastNDaysStartUtc,
  type DateAmountRow,
  type DateCountRow,
} from "../utils/analytics-series";
import { validateAllowedBody } from "../utils/field-guard";
import { buildPaginatedResponse, parsePagination } from "../utils/pagination";
import { sendError } from "../utils/http-error";
import { getUtcDayRange, normalizeDateToUtcMidnight } from "../utils/time";

const escapeRegex = (value: string): string => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const getQueryString = (value: unknown): string => {
  return typeof value === "string" ? value.trim() : "";
};

const PENDING_OPERATOR_BASE_FILTER = {
  role: "operator" as const,
  isVerified: false,
  isSuspended: { $ne: true },
  $or: [{ rejectionReason: { $exists: false } }, { rejectionReason: "" }, { rejectionReason: null }],
};

export const getAdminAnalytics = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const now = new Date();
    const thirtyDaysStart = getLastNDaysStartUtc(30, now);

    const [
      roleAgg,
      totalVerifiedProviders,
      pendingVerifications,
      apptAgg,
      topSpecialtiesAgg,
      unpaidBookings,
      specialtiesByProviderAgg,
      paidTxTotalAgg,
      dailyAppt30dRows,
      dailyRevenue30dRows,
    ] = await Promise.all([
      User.aggregate<{ _id: UserRole; count: number }>([
        { $match: { isSuspended: { $ne: true } } },
        { $group: { _id: "$role", count: { $sum: 1 } } },
      ]),
      User.countDocuments({
        role: "operator",
        isVerified: true,
        isSuspended: { $ne: true },
      }),
      User.countDocuments(PENDING_OPERATOR_BASE_FILTER),
      Booking.aggregate<{
        totalBookings: number;
        activeBookings: number;
        totalRevenue: number;
      }>([
        {
          $group: {
            _id: null,
            totalBookings: { $sum: 1 },
            activeBookings: {
              $sum: {
                $cond: [
                  { $in: ["$status", ["Pending", "Confirmed", "In-Progress"]] },
                  1,
                  0,
                ],
              },
            },
            totalRevenue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "Completed"] },
                      { $eq: ["$paymentStatus", "Paid"] },
                    ],
                  },
                  "$consultationFee",
                  0,
                ],
              },
            },
          },
        },
        {
          $project: {
            _id: 0,
            totalBookings: 1,
            activeBookings: 1,
            totalRevenue: 1,
          },
        },
      ]),
      Booking.aggregate<{ department: string; count: number }>([
        {
          $lookup: {
            from: "users",
            localField: "Provider",
            foreignField: "_id",
            as: "ProviderInfo",
          },
        },
        { $unwind: "$ProviderInfo" },
        {
          $match: {
            "ProviderInfo.department": { $exists: true, $nin: [null, ""] },
          },
        },
        {
          $group: {
            _id: "$ProviderInfo.department",
            count: { $sum: 1 },
          },
        },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 5 },
        {
          $project: {
            _id: 0,
            department: "$_id",
            count: 1,
          },
        },
      ]),
      Booking.countDocuments({
        status: { $ne: "Cancelled" },
        paymentStatus: { $ne: "Paid" },
      }),
      User.aggregate<{ department: string; ProviderCount: number }>([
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
            ProviderCount: { $sum: 1 },
          },
        },
        { $sort: { ProviderCount: -1, _id: 1 } },
        { $limit: 8 },
        {
          $project: {
            _id: 0,
            department: "$_id",
            ProviderCount: 1,
          },
        },
      ]),
      Transaction.aggregate<{ totalPaidRevenue: number }>([
        { $match: { status: "Paid" } },
        {
          $group: {
            _id: null,
            totalPaidRevenue: { $sum: "$amount" },
          },
        },
        { $project: { _id: 0, totalPaidRevenue: 1 } },
      ]),
      Booking.aggregate<DateCountRow>([
        { $match: { createdAt: { $gte: thirtyDaysStart } } },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
            },
            count: { $sum: 1 },
          },
        },
      ]),
      Transaction.aggregate<DateAmountRow>([
        {
          $match: {
            status: "Paid",
            createdAt: { $gte: thirtyDaysStart },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
            },
            amount: { $sum: "$amount" },
          },
        },
      ]),
    ]);

    const usersByRole: Record<UserRole, number> = {
      Customer: 0,
      operator: 0,
      admin: 0,
    };

    for (const row of roleAgg) {
      if (row._id in usersByRole) {
        usersByRole[row._id] = row.count;
      }
    }

    const totalUsers =
      usersByRole.Customer + usersByRole.operator + usersByRole.admin;

    const apptStats = apptAgg[0] ?? {
      totalBookings: 0,
      activeBookings: 0,
      totalRevenue: 0,
    };

    const totalPaidRevenue = paidTxTotalAgg[0]?.totalPaidRevenue ?? 0;
    const dailySeries30d = buildLastNDaysSeries(
      30,
      dailyAppt30dRows,
      dailyRevenue30dRows,
      now
    );

    res.status(200).json({
      status: "ok",
      analytics: {
        totalUsers,
        usersByRole,
        totalProviders: usersByRole.operator,
        totalVerifiedProviders,
        pendingVerifications,
        unpaidBookings,
        totalBookings: apptStats.totalBookings,
        activeBookings: apptStats.activeBookings,
        totalRevenue: totalPaidRevenue,
        totalPaidRevenue,
        completedRevenue: apptStats.totalRevenue,
        topSpecialties: topSpecialtiesAgg,
        specialtiesByProviderCount: specialtiesByProviderAgg,
        dailySeries30d,
      },
    });
  } catch {
    sendError(res, 500, "Failed to load platform analytics.");
  }
};

export const getPendingProviders = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
      return;
    }
    const { page, pageSize, skip } = pagination;

    const search = getQueryString(req.query.search);

    const filter: Record<string, unknown> = {
      role: "operator",
      isVerified: false,
      isSuspended: { $ne: true },
      $and: [
        {
          $or: [
            { rejectionReason: { $exists: false } },
            { rejectionReason: "" },
            { rejectionReason: null },
          ],
        },
      ],
    };

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      (filter.$and as unknown[]).push({
        $or: [{ name: regex }, { department: regex }],
      });
    }

    const [Providers, totalItems] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize),
      User.countDocuments(filter),
    ]);

    res.status(200).json(
      buildPaginatedResponse(
        Providers.map((doc) => ({
          id: String(doc._id),
          name: doc.name,
          email: doc.email,
          ...(doc.profileImage ? { profileImage: doc.profileImage } : {}),
          ...(doc.department ? { department: doc.department } : {}),
          ...(doc.clinic ? { clinic: doc.clinic } : {}),
          ...(doc.location ? { location: doc.location } : {}),
          ...(doc.licenseNumber ? { licenseNumber: doc.licenseNumber } : {}),
          ...(doc.licenseDocumentUrl
            ? { licenseDocumentUrl: doc.licenseDocumentUrl }
            : {}),
          ...(typeof doc.experienceYears === "number"
            ? { experienceYears: doc.experienceYears }
            : {}),
          ...(doc.bio ? { bio: doc.bio } : {}),
          ...(typeof doc.consultationFee === "number"
            ? { consultationFee: doc.consultationFee }
            : {}),
          isVerified: Boolean(doc.isVerified),
          createdAt: doc.createdAt,
        })),
        page,
        pageSize,
        totalItems
      )
    );
  } catch {
    sendError(res, 500, "Failed to load pending Provider verifications.");
  }
};

export const verifyProvider = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Provider account not found.");
    return;
  }

  const verifyGuard = validateAllowedBody(req.body, ["verified", "reason"]);
  if (!verifyGuard.ok) {
    sendError(res, 403, verifyGuard.message);
    return;
  }

  const body = verifyGuard.data;
  if (typeof body.verified !== "boolean") {
    sendError(res, 400, "The 'verified' field must be a boolean.");
    return;
  }

  const reason =
    typeof body.reason === "string" ? body.reason.trim() : "";

  try {
    const target = await User.findById(id);

    if (!target) {
      sendError(res, 404, "Provider account not found.");
      return;
    }

    if (target.role !== "operator") {
      sendError(res, 400, "Only operator (Provider) accounts can be verified.");
      return;
    }

    if (body.verified) {
      target.isVerified = true;
      target.rejectionReason = undefined;
    } else {
      target.isVerified = false;
      target.rejectionReason = reason || "Verification rejected by admin.";
    }

    await target.save();

    await Promise.all([
      createNotification({
        recipient: target._id as mongoose.Types.ObjectId,
        type: "Provider_verified",
        title: body.verified
          ? "Provider Account Verified"
          : "Verification Request Update",
        message: body.verified
          ? "Congratulations! Your specialist profile is now verified and visible to Customers."
          : `Your verification request was not approved: ${target.rejectionReason}`,
        link: "/dashboard/operator",
      }),
      ...(body.verified && target.email
        ? [
            sendProviderVerifiedEmail({
              to: target.email,
              ProviderName: target.name,
            }),
          ]
        : []),
    ]);

    res.status(200).json({
      status: "ok",
      user: target.toPublicUser(),
    });
  } catch {
    sendError(res, 500, "Failed to update verification status.");
  }
};

export const getAdminUsers = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
      return;
    }
    const { page, pageSize, skip } = pagination;

    const roleParam = getQueryString(req.query.role).toLowerCase();
    const search = getQueryString(req.query.search);

    const filter: Record<string, unknown> = {};

    if (
      roleParam &&
      roleParam !== "all" &&
      USER_ROLES.includes(roleParam as UserRole)
    ) {
      filter.role = roleParam;
    }

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const [users, totalItems] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize),
      User.countDocuments(filter),
    ]);

    res.status(200).json(
      buildPaginatedResponse(
        users.map((u) => u.toPublicUser()),
        page,
        pageSize,
        totalItems
      )
    );
  } catch {
    sendError(res, 500, "Failed to load users.");
  }
};

export const updateUserRole = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "User not found.");
    return;
  }

  if (String(req.user._id) === id) {
    sendError(res, 400, "You cannot change your own role.");
    return;
  }

  const roleGuard = validateAllowedBody(req.body, ["role"]);
  if (!roleGuard.ok) {
    sendError(res, 403, roleGuard.message);
    return;
  }

  const body = roleGuard.data;
  const nextRole =
    typeof body.role === "string" ? body.role.trim().toLowerCase() : "";

  if (!USER_ROLES.includes(nextRole as UserRole)) {
    sendError(res, 400, "Role must be 'Customer', 'operator', or 'admin'.");
    return;
  }

  try {
    const target = await User.findById(id);

    if (!target) {
      sendError(res, 404, "User not found.");
      return;
    }

    target.role = nextRole as UserRole;
    await target.save();

    await Promise.all([
      createNotification({
        recipient: target._id as mongoose.Types.ObjectId,
        type: "Provider_verified",
        title: body.verified
          ? "Provider Account Verified"
          : "Verification Request Update",
        message: body.verified
          ? "Congratulations! Your specialist profile is now verified and visible to Customers."
          : `Your verification request was not approved: ${target.rejectionReason}`,
        link: "/dashboard/operator",
      }),
      ...(body.verified && target.email
        ? [
            sendProviderVerifiedEmail({
              to: target.email,
              ProviderName: target.name,
            }),
          ]
        : []),
    ]);

    res.status(200).json({
      status: "ok",
      user: target.toPublicUser(),
    });
  } catch {
    sendError(res, 500, "Failed to update user role.");
  }
};

export const updateUserSuspension = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "User not found.");
    return;
  }

  if (String(req.user._id) === id) {
    sendError(res, 400, "You cannot suspend your own account.");
    return;
  }

  const suspendGuard = validateAllowedBody(req.body, ["suspended"]);
  if (!suspendGuard.ok) {
    sendError(res, 403, suspendGuard.message);
    return;
  }

  const body = suspendGuard.data;
  if (typeof body.suspended !== "boolean") {
    sendError(res, 400, "The 'suspended' field must be a boolean.");
    return;
  }

  try {
    const target = await User.findById(id);

    if (!target) {
      sendError(res, 404, "User not found.");
      return;
    }

    target.isSuspended = body.suspended;
    await target.save();

    res.status(200).json({
      status: "ok",
      user: target.toPublicUser(),
    });
  } catch {
    sendError(res, 500, "Failed to update suspension status.");
  }
};

export const getAdminTransactions = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
      return;
    }
    const { page, pageSize, skip } = pagination;

    const statusParam = getQueryString(req.query.status).toLowerCase();
    const gatewayParam = getQueryString(req.query.gateway).toLowerCase();

    const filter: Record<string, unknown> = {};
    if (statusParam === "paid") filter.status = "Paid";
    else if (statusParam === "unpaid") filter.status = "Unpaid";
    else if (statusParam === "failed") filter.status = "Failed";
    else if (statusParam === "pending" || statusParam === "pending verification") {
      filter.status = "Pending Verification";
    } else if (statusParam === "rejected") {
      filter.status = "Rejected";
    }

    if (gatewayParam === "mobile" || gatewayParam === "mfs") {
      filter.$or = [
        { gateway: { $in: ["bkash", "nagad", "rocket"] } },
        { method: /^(bkash|nagad|rocket)$/i },
      ];
    } else if (
      gatewayParam === "stripe" ||
      gatewayParam === "bkash" ||
      gatewayParam === "nagad" ||
      gatewayParam === "rocket" ||
      gatewayParam === "sslcommerz"
    ) {
      filter.$or = [
        { gateway: gatewayParam },
        { method: new RegExp(`^${gatewayParam}$`, "i") },
      ];
    }

    const [transactions, totalItems] = await Promise.all([
      Transaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("Customer", "name"),
      Transaction.countDocuments(filter),
    ]);

    res.status(200).json(
      buildPaginatedResponse(
        transactions.map((tx) => {
          const CustomerObj = tx.Customer as unknown as
            | { _id: mongoose.Types.ObjectId; name?: string }
            | mongoose.Types.ObjectId
            | null;
          const CustomerName =
            CustomerObj && typeof CustomerObj === "object" && "name" in CustomerObj
              ? CustomerObj.name || "Unknown Customer"
              : "Unknown Customer";

          const resolvedGateway =
            tx.gateway ||
            (() => {
              const lower = (tx.method || "").trim().toLowerCase();
              if (lower === "stripe") return "stripe";
              if (lower === "bkash") return "bkash";
              if (lower === "nagad") return "nagad";
              return "sslcommerz";
            })();

          return {
            id: String(tx._id),
            ...(tx.Booking ? { Booking: String(tx.Booking) } : {}),
            CustomerName,
            amount: tx.amount,
            method: tx.method,
            gateway: resolvedGateway,
            transactionId: tx.transactionId,
            ...(tx.mfsTransactionId
              ? { mfsTransactionId: tx.mfsTransactionId }
              : {}),
            ...(tx.mfsSenderNumber
              ? { mfsSenderNumber: tx.mfsSenderNumber }
              : {}),
            ...(tx.mfsStatus ? { mfsStatus: tx.mfsStatus } : {}),
            ...(tx.mfsVerifiedAt ? { mfsVerifiedAt: tx.mfsVerifiedAt } : {}),
            ...(tx.mfsRejectReason
              ? { mfsRejectReason: tx.mfsRejectReason }
              : {}),
            status: tx.status,
            date: tx.createdAt,
            createdAt: tx.createdAt,
          };
        }),
        page,
        pageSize,
        totalItems
      )
    );
  } catch {
    sendError(res, 500, "Failed to load transactions.");
  }
};

interface AdminBookingAggRow {
  _id: mongoose.Types.ObjectId;
  date: Date;
  slotTime: string;
  consultationFee: number;
  status: string;
  paymentStatus: string;
  transactionId?: string;
  reason?: string;
  createdAt: Date;
  CustomerInfo?: {
    _id: mongoose.Types.ObjectId;
    name?: string;
    email?: string;
    phone?: string;
  };
  ProviderInfo?: {
    _id: mongoose.Types.ObjectId;
    name?: string;
    department?: string;
    clinic?: string;
  };
}

const ADMIN_STATUS_MAP: Record<string, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  "in-progress": "In-Progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

export const getAdminBookings = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
      return;
    }
    const { page, pageSize, skip } = pagination;

    const statusParam = getQueryString(req.query.status).toLowerCase();
    const dateParam = getQueryString(req.query.date);
    const ProviderParam = getQueryString(req.query.Provider);
    const search = getQueryString(req.query.search);

    const baseMatch: Record<string, unknown> = {};

    if (statusParam && statusParam !== "all") {
      const mappedStatus = ADMIN_STATUS_MAP[statusParam];
      if (!mappedStatus) {
        sendError(
          res,
          400,
          "Invalid status filter. Allowed values: Pending, Confirmed, Completed, Cancelled."
        );
        return;
      }
      baseMatch.status = mappedStatus;
    }

    if (dateParam) {
      const normalized = normalizeDateToUtcMidnight(dateParam);
      if (!normalized) {
        sendError(res, 400, "Invalid date filter. Use YYYY-MM-DD format.");
        return;
      }
      const { start, end } = getUtcDayRange(normalized);
      baseMatch.date = { $gte: start, $lt: end };
    }

    if (ProviderParam && ProviderParam.toLowerCase() !== "all") {
      if (!mongoose.Types.ObjectId.isValid(ProviderParam)) {
        sendError(res, 400, "Invalid Provider ID filter.");
        return;
      }
      baseMatch.Provider = new mongoose.Types.ObjectId(ProviderParam);
    }

    const pipeline: mongoose.PipelineStage[] = [
      ...(Object.keys(baseMatch).length > 0 ? [{ $match: baseMatch }] : []),
      {
        $lookup: {
          from: "users",
          localField: "Customer",
          foreignField: "_id",
          as: "CustomerInfo",
          pipeline: [{ $project: { name: 1, email: 1, phone: 1 } }],
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "Provider",
          foreignField: "_id",
          as: "ProviderInfo",
          pipeline: [{ $project: { name: 1, department: 1, clinic: 1 } }],
        },
      },
      {
        $unwind: {
          path: "$CustomerInfo",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $unwind: {
          path: "$ProviderInfo",
          preserveNullAndEmptyArrays: true,
        },
      },
    ];

    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      pipeline.push({
        $match: {
          $or: [{ "CustomerInfo.name": regex }, { "ProviderInfo.name": regex }],
        },
      });
    }

    pipeline.push({
      $facet: {
        data: [
          { $sort: { createdAt: -1 } },
          { $skip: skip },
          { $limit: pageSize },
        ],
        total: [{ $count: "count" }],
      },
    });

    const [facetResult] = await Booking.aggregate<{
      data: AdminBookingAggRow[];
      total: Array<{ count: number }>;
    }>(pipeline);

    const rows = facetResult?.data ?? [];
    const totalItems = facetResult?.total?.[0]?.count ?? 0;

    res.status(200).json(
      buildPaginatedResponse(
        rows.map((row) => ({
          id: String(row._id),
          Customer: row.CustomerInfo
            ? {
                id: String(row.CustomerInfo._id),
                name: row.CustomerInfo.name || "Unknown Customer",
                ...(row.CustomerInfo.email
                  ? { email: row.CustomerInfo.email }
                  : {}),
              }
            : null,
          Provider: row.ProviderInfo
            ? {
                id: String(row.ProviderInfo._id),
                name: row.ProviderInfo.name || "Unknown Specialist",
                ...(row.ProviderInfo.department
                  ? { department: row.ProviderInfo.department }
                  : {}),
                ...(row.ProviderInfo.clinic
                  ? { clinic: row.ProviderInfo.clinic }
                  : {}),
              }
            : null,
          date: row.date,
          slotTime: row.slotTime,
          consultationFee: row.consultationFee,
          paymentStatus: row.paymentStatus,
          status: row.status,
          ...(row.transactionId ? { transactionId: row.transactionId } : {}),
          createdAt: row.createdAt,
        })),
        page,
        pageSize,
        totalItems
      )
    );
  } catch {
    sendError(res, 500, "Failed to load Bookings.");
  }
};
