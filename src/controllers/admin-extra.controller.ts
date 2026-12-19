import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import { APPROVED_REVIEW_FILTER, Review } from "../models/review.model";
import { Transaction } from "../models/transaction.model";
import { User } from "../models/user.model";
import { normalizeConsultationMode } from "../utils/meeting";
import { sendError } from "../utils/http-error";

const csvEscape = (value: unknown): string => {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const toCsv = (headers: string[], rows: unknown[][]): string => {
  const lines = [
    headers.map(csvEscape).join(","),
    ...rows.map((row) => row.map(csvEscape).join(",")),
  ];
  return lines.join("\r\n");
};

export const exportAdminCsv = async (
  req: Request,
  res: Response
): Promise<void> => {
  const rawType =
    typeof req.query.type === "string" ? req.query.type.trim().toLowerCase() : "";

  if (
    rawType !== "transactions" &&
    rawType !== "appointments" &&
    rawType !== "users"
  ) {
    sendError(
      res,
      400,
      "Export type must be 'transactions', 'appointments', or 'users'.",
      "VALIDATION_ERROR"
    );
    return;
  }

  const today = new Date().toISOString().slice(0, 10);

  try {
    let csv = "";

    if (rawType === "transactions") {
      const transactions = await Transaction.find({})
        .sort({ createdAt: -1 })
        .populate("patient", "name email")
        .populate("doctor", "name")
        .lean();

      const rows = transactions.map((tx) => {
        const patient = tx.patient as unknown as { name?: string } | null;
        const doctor = tx.doctor as unknown as { name?: string } | null;
        return [
          new Date(tx.createdAt).toISOString().slice(0, 10),
          patient?.name || "",
          doctor?.name || "",
          tx.amount,
          tx.method,
          tx.gateway || tx.method,
          tx.mfsTransactionId || tx.transactionId,
          tx.status,
        ];
      });

      csv = toCsv(
        [
          "Date",
          "Patient",
          "Doctor",
          "Amount (BDT)",
          "Method",
          "Gateway",
          "TrxID",
          "Status",
        ],
        rows
      );
    } else if (rawType === "appointments") {
      const appointments = await Appointment.find({})
        .sort({ createdAt: -1 })
        .populate("patient", "name email")
        .populate("doctor", "name department")
        .lean();

      const rows = appointments.map((appt) => {
        const patient = appt.patient as unknown as { name?: string } | null;
        const doctor = appt.doctor as unknown as {
          name?: string;
          department?: string;
        } | null;
        return [
          new Date(appt.date).toISOString().slice(0, 10),
          appt.slotTime,
          normalizeConsultationMode(appt.consultationMode),
          patient?.name || "",
          doctor?.name || "",
          doctor?.department || "",
          appt.consultationFee,
          appt.status,
          appt.attendance || "Not Marked",
          appt.paymentStatus,
        ];
      });

      csv = toCsv(
        [
          "Date",
          "Slot Time",
          "Mode",
          "Patient",
          "Doctor",
          "Department",
          "Fee (BDT)",
          "Status",
          "Attendance",
          "Payment Status",
        ],
        rows
      );
    } else {
      const users = await User.find({})
        .select("-password -resetPasswordTokenHash -resetPasswordExpiresAt")
        .sort({ createdAt: -1 })
        .lean();

      const rows = users.map((u) => [
        u.name,
        u.email,
        u.role,
        u.department || "",
        u.phone || "",
        u.role === "operator" ? (u.isVerified ? "Verified" : "Pending") : "",
        u.isSuspended ? "Suspended" : "Active",
        new Date(u.createdAt).toISOString().slice(0, 10),
      ]);

      csv = toCsv(
        [
          "Name",
          "Email",
          "Role",
          "Department",
          "Phone",
          "Verification",
          "Account Status",
          "Joined",
        ],
        rows
      );
    }

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="safecare-${rawType}-${today}.csv"`
    );
    res.status(200).send(csv);
  } catch {
    sendError(res, 500, "Failed to export CSV data.");
  }
};

export const getAdminDoctorPerformance = async (
  req: Request,
  res: Response
): Promise<void> => {
  const sortBy =
    typeof req.query.sort === "string"
      ? req.query.sort.trim().toLowerCase()
      : "revenue";

  try {
    const doctors = await User.find({
      role: "operator",
      isSuspended: { $ne: true },
    })
      .select("name email department clinic profileImage isVerified consultationFee")
      .lean();

    const doctorIds = doctors.map((d) => d._id as mongoose.Types.ObjectId);

    const [apptAgg, txAgg, reviewAgg] =
      doctorIds.length > 0
        ? await Promise.all([
            Appointment.aggregate<{
              _id: mongoose.Types.ObjectId;
              totalAppointments: number;
              completedCount: number;
              uniquePatients: mongoose.Types.ObjectId[];
            }>([
              { $match: { doctor: { $in: doctorIds } } },
              {
                $group: {
                  _id: "$doctor",
                  totalAppointments: { $sum: 1 },
                  completedCount: {
                    $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] },
                  },
                  uniquePatients: { $addToSet: "$patient" },
                },
              },
            ]),
            Transaction.aggregate<{
              _id: mongoose.Types.ObjectId;
              totalRevenue: number;
            }>([
              {
                $match: {
                  doctor: { $in: doctorIds },
                  status: "Paid",
                },
              },
              {
                $group: {
                  _id: "$doctor",
                  totalRevenue: { $sum: "$amount" },
                },
              },
            ]),
            Review.aggregate<{
              _id: mongoose.Types.ObjectId;
              averageRating: number;
              reviewCount: number;
            }>([
              {
                $match: {
                  doctor: { $in: doctorIds },
                  ...APPROVED_REVIEW_FILTER,
                },
              },
              {
                $group: {
                  _id: "$doctor",
                  averageRating: { $avg: "$rating" },
                  reviewCount: { $sum: 1 },
                },
              },
            ]),
          ])
        : [[], [], []];

    const apptMap = new Map(apptAgg.map((r) => [String(r._id), r]));
    const txMap = new Map(txAgg.map((r) => [String(r._id), r.totalRevenue]));
    const reviewMap = new Map(reviewAgg.map((r) => [String(r._id), r]));

    const rows = doctors.map((doc) => {
      const id = String(doc._id);
      const appt = apptMap.get(id);
      const rev = reviewMap.get(id);
      const totalRevenue = txMap.get(id) ?? 0;

      return {
        id,
        name: doc.name,
        email: doc.email,
        ...(doc.department ? { department: doc.department } : {}),
        ...(doc.clinic ? { clinic: doc.clinic } : {}),
        ...(doc.profileImage ? { profileImage: doc.profileImage } : {}),
        isVerified: Boolean(doc.isVerified),
        totalAppointments: appt?.totalAppointments ?? 0,
        completedCount: appt?.completedCount ?? 0,
        totalPatients: appt?.uniquePatients?.length ?? 0,
        totalRevenue,
        averageRating:
          rev && rev.reviewCount > 0
            ? Math.round(rev.averageRating * 10) / 10
            : null,
        reviewCount: rev?.reviewCount ?? 0,
      };
    });

    rows.sort((a, b) => {
      if (sortBy === "rating") {
        const ra = a.averageRating ?? -1;
        const rb = b.averageRating ?? -1;
        if (rb !== ra) return rb - ra;
        return b.reviewCount - a.reviewCount;
      }
      if (sortBy === "completed") {
        if (b.completedCount !== a.completedCount) {
          return b.completedCount - a.completedCount;
        }
        return b.totalRevenue - a.totalRevenue;
      }
      if (sortBy === "patients") {
        if (b.totalPatients !== a.totalPatients) {
          return b.totalPatients - a.totalPatients;
        }
        return b.completedCount - a.completedCount;
      }
      // default: revenue desc
      if (b.totalRevenue !== a.totalRevenue) {
        return b.totalRevenue - a.totalRevenue;
      }
      return b.completedCount - a.completedCount;
    });

    res.status(200).json({
      status: "ok",
      doctors: rows,
    });
  } catch {
    sendError(res, 500, "Failed to load doctor performance report.");
  }
};
