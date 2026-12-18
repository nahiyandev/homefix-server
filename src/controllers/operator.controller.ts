import type { Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { getSingleDoctorRatingStats } from "../utils/ratings";
import { sendError } from "../utils/http-error";

interface OperatorSummaryAgg {
  totalAppointments: number;
  pendingCount: number;
  confirmedCount: number;
  completedCount: number;
  cancelledCount: number;
  totalRevenue: number;
  monthlyRevenue: number;
  totalPatients: number;
}

interface DailyRevenueAgg {
  _id: string;
  revenue: number;
  consultations: number;
}

interface MonthlyRevenueAgg {
  _id: string;
  revenue: number;
  consultations: number;
}

export const getOperatorAnalytics = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    const doctorId = req.user._id as mongoose.Types.ObjectId;
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
    );

    const [summaryRows, dailyRows, monthlyRows, ratingStats] = await Promise.all([
      Appointment.aggregate<OperatorSummaryAgg>([
        { $match: { doctor: doctorId } },
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
            pendingCount: {
              $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] },
            },
            confirmedCount: {
              $sum: { $cond: [{ $eq: ["$status", "Confirmed"] }, 1, 0] },
            },
            completedCount: {
              $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] },
            },
            cancelledCount: {
              $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] },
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
            monthlyRevenue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "Completed"] },
                      { $eq: ["$paymentStatus", "Paid"] },
                      { $gte: ["$date", monthStart] },
                    ],
                  },
                  "$consultationFee",
                  0,
                ],
              },
            },
            patientSet: { $addToSet: "$patient" },
          },
        },
        {
          $project: {
            _id: 0,
            totalAppointments: 1,
            pendingCount: 1,
            confirmedCount: 1,
            completedCount: 1,
            cancelledCount: 1,
            totalRevenue: 1,
            monthlyRevenue: 1,
            totalPatients: { $size: "$patientSet" },
          },
        },
      ]),
      Appointment.aggregate<DailyRevenueAgg>([
        {
          $match: {
            doctor: doctorId,
            status: "Completed",
            paymentStatus: "Paid",
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m-%d", date: "$date" },
            },
            revenue: { $sum: "$consultationFee" },
            consultations: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
      ]),
      Appointment.aggregate<MonthlyRevenueAgg>([
        {
          $match: {
            doctor: doctorId,
            status: "Completed",
            paymentStatus: "Paid",
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m", date: "$date" },
            },
            revenue: { $sum: "$consultationFee" },
            consultations: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
      ]),
      getSingleDoctorRatingStats(doctorId),
    ]);

    const summary = summaryRows[0] ?? {
      totalAppointments: 0,
      pendingCount: 0,
      confirmedCount: 0,
      completedCount: 0,
      cancelledCount: 0,
      totalRevenue: 0,
      monthlyRevenue: 0,
      totalPatients: 0,
    };

    res.status(200).json({
      status: "ok",
      analytics: {
        totalAppointments: summary.totalAppointments,
        pendingCount: summary.pendingCount,
        confirmedCount: summary.confirmedCount,
        completedCount: summary.completedCount,
        cancelledCount: summary.cancelledCount,
        statusCounts: {
          Pending: summary.pendingCount,
          Confirmed: summary.confirmedCount,
          Completed: summary.completedCount,
          Cancelled: summary.cancelledCount,
        },
        totalRevenue: summary.totalRevenue,
        monthlyRevenue: summary.monthlyRevenue,
        averageRating: ratingStats.averageRating,
        reviewCount: ratingStats.reviewCount,
        totalReviews: ratingStats.reviewCount,
        totalPatients: summary.totalPatients,
        dailyBreakdown: dailyRows.map((row) => ({
          date: row._id,
          revenue: row.revenue,
          consultations: row.consultations,
        })),
        monthlyBreakdown: monthlyRows.map((row) => ({
          month: row._id,
          revenue: row.revenue,
          consultations: row.consultations,
        })),
      },
    });
  } catch {
    sendError(res, 500, "Failed to load operator analytics.");
  }
};
