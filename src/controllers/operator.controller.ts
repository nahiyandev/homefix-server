import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";

interface OperatorSummaryAgg {
  totalAppointments: number;
  confirmedCount: number;
  completedCount: number;
  totalRevenue: number;
  monthlyRevenue: number;
  totalPatients: number;
}

interface DailyRevenueAgg {
  _id: string;
  revenue: number;
  consultations: number;
}

export const getOperatorAnalytics = async (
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

  try {
    const doctorId = req.user._id as mongoose.Types.ObjectId;
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
    );

    const [summaryRows, dailyRows] = await Promise.all([
      Appointment.aggregate<OperatorSummaryAgg>([
        { $match: { doctor: doctorId } },
        {
          $group: {
            _id: null,
            totalAppointments: { $sum: 1 },
            confirmedCount: {
              $sum: { $cond: [{ $eq: ["$status", "Confirmed"] }, 1, 0] },
            },
            completedCount: {
              $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] },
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
            confirmedCount: 1,
            completedCount: 1,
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
    ]);

    const summary = summaryRows[0] ?? {
      totalAppointments: 0,
      confirmedCount: 0,
      completedCount: 0,
      totalRevenue: 0,
      monthlyRevenue: 0,
      totalPatients: 0,
    };

    res.status(200).json({
      status: "ok",
      analytics: {
        totalAppointments: summary.totalAppointments,
        confirmedCount: summary.confirmedCount,
        completedCount: summary.completedCount,
        totalRevenue: summary.totalRevenue,
        monthlyRevenue: summary.monthlyRevenue,
        averageRating: typeof req.user.rating === "number" ? req.user.rating : 0,
        totalPatients: summary.totalPatients,
        dailyBreakdown: dailyRows.map((row) => ({
          date: row._id,
          revenue: row.revenue,
          consultations: row.consultations,
        })),
      },
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load operator analytics.",
    });
  }
};
