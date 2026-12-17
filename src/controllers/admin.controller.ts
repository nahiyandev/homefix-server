import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import { Transaction } from "../models/transaction.model";
import { USER_ROLES, User, type UserRole } from "../models/user.model";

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
    const [
      roleAgg,
      totalVerifiedDoctors,
      pendingVerifications,
      apptAgg,
      topSpecialtiesAgg,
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
      Appointment.aggregate<{
        totalAppointments: number;
        activeAppointments: number;
        totalRevenue: number;
      }>([
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
            activeAppointments: {
              $sum: {
                $cond: [{ $in: ["$status", ["Pending", "Confirmed"]] }, 1, 0],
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
            totalAppointments: 1,
            activeAppointments: 1,
            totalRevenue: 1,
          },
        },
      ]),
      Appointment.aggregate<{ department: string; count: number }>([
        {
          $lookup: {
            from: "users",
            localField: "doctor",
            foreignField: "_id",
            as: "doctorInfo",
          },
        },
        { $unwind: "$doctorInfo" },
        {
          $match: {
            "doctorInfo.department": { $exists: true, $nin: [null, ""] },
          },
        },
        {
          $group: {
            _id: "$doctorInfo.department",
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
    ]);

    const usersByRole: Record<UserRole, number> = {
      patient: 0,
      operator: 0,
      admin: 0,
    };

    for (const row of roleAgg) {
      if (row._id in usersByRole) {
        usersByRole[row._id] = row.count;
      }
    }

    const totalUsers =
      usersByRole.patient + usersByRole.operator + usersByRole.admin;

    const apptStats = apptAgg[0] ?? {
      totalAppointments: 0,
      activeAppointments: 0,
      totalRevenue: 0,
    };

    res.status(200).json({
      status: "ok",
      analytics: {
        totalUsers,
        usersByRole,
        totalVerifiedDoctors,
        pendingVerifications,
        totalAppointments: apptStats.totalAppointments,
        activeAppointments: apptStats.activeAppointments,
        totalRevenue: apptStats.totalRevenue,
        topSpecialties: topSpecialtiesAgg,
      },
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load platform analytics.",
    });
  }
};

export const getPendingDoctors = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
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

    const doctors = await User.find(filter).sort({ createdAt: -1 });

    res.status(200).json({
      status: "ok",
      doctors: doctors.map((doc) => ({
        id: String(doc._id),
        name: doc.name,
        email: doc.email,
        ...(doc.profileImage ? { profileImage: doc.profileImage } : {}),
        ...(doc.department ? { department: doc.department } : {}),
        ...(doc.clinic ? { clinic: doc.clinic } : {}),
        ...(doc.location ? { location: doc.location } : {}),
        ...(doc.licenseNumber ? { licenseNumber: doc.licenseNumber } : {}),
        ...(doc.bio ? { bio: doc.bio } : {}),
        ...(typeof doc.consultationFee === "number"
          ? { consultationFee: doc.consultationFee }
          : {}),
        isVerified: Boolean(doc.isVerified),
        createdAt: doc.createdAt,
      })),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load pending doctor verifications.",
    });
  }
};

export const verifyDoctor = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(404).json({
      status: "error",
      message: "Doctor account not found.",
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.verified !== "boolean") {
    res.status(400).json({
      status: "error",
      message: "The 'verified' field must be a boolean.",
    });
    return;
  }

  const reason =
    typeof body.reason === "string" ? body.reason.trim() : "";

  try {
    const target = await User.findById(id);

    if (!target) {
      res.status(404).json({
        status: "error",
        message: "Doctor account not found.",
      });
      return;
    }

    if (target.role !== "operator") {
      res.status(400).json({
        status: "error",
        message: "Only operator (doctor) accounts can be verified.",
      });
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

    res.status(200).json({
      status: "ok",
      user: target.toPublicUser(),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to update verification status.",
    });
  }
};

export const getAdminUsers = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const roleParam = getQueryString(req.query.role).toLowerCase();
    const search = getQueryString(req.query.search);

    const parsedPage = Number.parseInt(getQueryString(req.query.page), 10);
    const parsedLimit = Number.parseInt(getQueryString(req.query.limit), 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 50)
        : 10;
    const skip = (page - 1) * limit;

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

    const [users, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      User.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.status(200).json({
      status: "ok",
      users: users.map((u) => u.toPublicUser()),
      total,
      page,
      limit,
      totalPages,
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load users.",
    });
  }
};

export const updateUserRole = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(404).json({
      status: "error",
      message: "User not found.",
    });
    return;
  }

  if (String(req.user._id) === id) {
    res.status(400).json({
      status: "error",
      message: "You cannot change your own role.",
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const nextRole =
    typeof body.role === "string" ? body.role.trim().toLowerCase() : "";

  if (!USER_ROLES.includes(nextRole as UserRole)) {
    res.status(400).json({
      status: "error",
      message: "Role must be 'patient', 'operator', or 'admin'.",
    });
    return;
  }

  try {
    const target = await User.findById(id);

    if (!target) {
      res.status(404).json({
        status: "error",
        message: "User not found.",
      });
      return;
    }

    target.role = nextRole as UserRole;
    await target.save();

    res.status(200).json({
      status: "ok",
      user: target.toPublicUser(),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to update user role.",
    });
  }
};

export const updateUserSuspension = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(404).json({
      status: "error",
      message: "User not found.",
    });
    return;
  }

  if (String(req.user._id) === id) {
    res.status(400).json({
      status: "error",
      message: "You cannot suspend your own account.",
    });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.suspended !== "boolean") {
    res.status(400).json({
      status: "error",
      message: "The 'suspended' field must be a boolean.",
    });
    return;
  }

  try {
    const target = await User.findById(id);

    if (!target) {
      res.status(404).json({
        status: "error",
        message: "User not found.",
      });
      return;
    }

    target.isSuspended = body.suspended;
    await target.save();

    res.status(200).json({
      status: "ok",
      user: target.toPublicUser(),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to update suspension status.",
    });
  }
};

export const getAdminTransactions = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const statusParam = getQueryString(req.query.status).toLowerCase();

    const parsedPage = Number.parseInt(getQueryString(req.query.page), 10);
    const parsedLimit = Number.parseInt(getQueryString(req.query.limit), 10);
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(parsedLimit, 50)
        : 10;
    const skip = (page - 1) * limit;

    const filter: Record<string, unknown> = {};
    if (statusParam === "paid") filter.status = "Paid";
    else if (statusParam === "unpaid") filter.status = "Unpaid";
    else if (statusParam === "failed") filter.status = "Failed";

    const [transactions, total] = await Promise.all([
      Transaction.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate("patient", "name"),
      Transaction.countDocuments(filter),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    res.status(200).json({
      status: "ok",
      transactions: transactions.map((tx) => {
        const patientObj = tx.patient as unknown as
          | { _id: mongoose.Types.ObjectId; name?: string }
          | mongoose.Types.ObjectId
          | null;
        const patientName =
          patientObj && typeof patientObj === "object" && "name" in patientObj
            ? patientObj.name || "Unknown Patient"
            : "Unknown Patient";

        return {
          id: String(tx._id),
          ...(tx.appointment ? { appointment: String(tx.appointment) } : {}),
          patientName,
          amount: tx.amount,
          method: tx.method,
          transactionId: tx.transactionId,
          status: tx.status,
          date: tx.createdAt,
          createdAt: tx.createdAt,
        };
      }),
      total,
      page,
      limit,
      totalPages,
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load transactions.",
    });
  }
};
