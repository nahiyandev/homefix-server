import type { Response } from "express";
import mongoose from "mongoose";
import { Booking } from "../models/Booking.model";
import { APPROVED_REVIEW_FILTER, Review } from "../models/review.model";
import { Transaction } from "../models/transaction.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import {
  buildLastNDaysSeries,
  getLastNDaysStartUtc,
  type DateAmountRow,
  type DateCountRow,
} from "../utils/analytics-series";
import { getSingleProviderRatingStats } from "../utils/ratings";
import { sendError } from "../utils/http-error";

interface OperatorSummaryAgg {
  totalBookings: number;
  pendingCount: number;
  confirmedCount: number;
  inProgressCount: number;
  completedCount: number;
  cancelledCount: number;
  totalRevenue: number;
  monthlyRevenue: number;
  totalCustomers: number;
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
    const ProviderId = req.user._id as mongoose.Types.ObjectId;
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
    );
    const weekStart = getLastNDaysStartUtc(7, now);
    const thirtyDaysStart = getLastNDaysStartUtc(30, now);

    const [
      summaryRows,
      dailyRows,
      monthlyRows,
      ratingStats,
      txSummaryRows,
      dailyAppt30dRows,
      dailyRevenue30dRows,
      recentReviewDocs,
    ] = await Promise.all([
      Booking.aggregate<OperatorSummaryAgg>([
        { $match: { Provider: ProviderId } },
        {
          $group: {
            _id: null,
            totalBookings: { $sum: 1 },
            pendingCount: {
              $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] },
            },
            confirmedCount: {
              $sum: { $cond: [{ $eq: ["$status", "Confirmed"] }, 1, 0] },
            },
            inProgressCount: {
              $sum: { $cond: [{ $eq: ["$status", "In-Progress"] }, 1, 0] },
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
            CustomerSet: { $addToSet: "$Customer" },
          },
        },
        {
          $project: {
            _id: 0,
            totalBookings: 1,
            pendingCount: 1,
            confirmedCount: 1,
            inProgressCount: 1,
            completedCount: 1,
            cancelledCount: 1,
            totalRevenue: 1,
            monthlyRevenue: 1,
            totalCustomers: { $size: "$CustomerSet" },
          },
        },
      ]),
      Transaction.aggregate<DailyRevenueAgg>([
        {
          $match: {
            Provider: ProviderId,
            status: "Paid",
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m-%d", date: "$createdAt" },
            },
            revenue: { $sum: "$amount" },
            consultations: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
      ]),
      Transaction.aggregate<MonthlyRevenueAgg>([
        {
          $match: {
            Provider: ProviderId,
            status: "Paid",
          },
        },
        {
          $group: {
            _id: {
              $dateToString: { format: "%Y-%m", date: "$createdAt" },
            },
            revenue: { $sum: "$amount" },
            consultations: { $sum: 1 },
          },
        },
        { $sort: { _id: -1 } },
      ]),
      getSingleProviderRatingStats(ProviderId),
      Transaction.aggregate<{
        weeklyRevenue: number;
        monthlyPaidRevenue: number;
        totalPaidRevenue: number;
      }>([
        { $match: { Provider: ProviderId, status: "Paid" } },
        {
          $group: {
            _id: null,
            weeklyRevenue: {
              $sum: {
                $cond: [{ $gte: ["$createdAt", weekStart] }, "$amount", 0],
              },
            },
            monthlyPaidRevenue: {
              $sum: {
                $cond: [{ $gte: ["$createdAt", monthStart] }, "$amount", 0],
              },
            },
            totalPaidRevenue: { $sum: "$amount" },
          },
        },
        {
          $project: {
            _id: 0,
            weeklyRevenue: 1,
            monthlyPaidRevenue: 1,
            totalPaidRevenue: 1,
          },
        },
      ]),
      Booking.aggregate<DateCountRow>([
        {
          $match: {
            Provider: ProviderId,
            createdAt: { $gte: thirtyDaysStart },
          },
        },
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
            Provider: ProviderId,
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
      Review.find({ Provider: ProviderId, ...APPROVED_REVIEW_FILTER })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("Customer", "name"),
    ]);

    const txSummary = txSummaryRows[0] ?? {
      weeklyRevenue: 0,
      monthlyPaidRevenue: 0,
      totalPaidRevenue: 0,
    };

    const dailySeries30d = buildLastNDaysSeries(
      30,
      dailyAppt30dRows,
      dailyRevenue30dRows,
      now
    );

    const recentReviews = recentReviewDocs.map((rev) => {
      const CustomerObj = rev.Customer as unknown as
        | { _id: mongoose.Types.ObjectId; name?: string }
        | mongoose.Types.ObjectId
        | null;
      const CustomerName =
        CustomerObj && typeof CustomerObj === "object" && "name" in CustomerObj
          ? CustomerObj.name || "Customer"
          : "Customer";
      return {
        id: String(rev._id),
        CustomerName,
        rating: rev.rating,
        feedback: rev.feedback,
        createdAt: rev.createdAt,
      };
    });

    const summary = summaryRows[0] ?? {
      totalBookings: 0,
      pendingCount: 0,
      confirmedCount: 0,
      inProgressCount: 0,
      completedCount: 0,
      cancelledCount: 0,
      totalRevenue: 0,
      monthlyRevenue: 0,
      totalCustomers: 0,
    };

    res.status(200).json({
      status: "ok",
      analytics: {
        totalBookings: summary.totalBookings,
        pendingCount: summary.pendingCount,
        confirmedCount: summary.confirmedCount,
        inProgressCount: summary.inProgressCount,
        completedCount: summary.completedCount,
        cancelledCount: summary.cancelledCount,
        statusCounts: {
          Pending: summary.pendingCount,
          Confirmed: summary.confirmedCount,
          "In-Progress": summary.inProgressCount,
          Completed: summary.completedCount,
          Cancelled: summary.cancelledCount,
        },
        totalRevenue: txSummary.totalPaidRevenue,
        completedRevenue: summary.totalRevenue,
        monthlyRevenue: txSummary.monthlyPaidRevenue,
        weeklyRevenue: txSummary.weeklyRevenue,
        monthlyPaidRevenue: txSummary.monthlyPaidRevenue,
        totalPaidRevenue: txSummary.totalPaidRevenue,
        averageRating: ratingStats.averageRating,
        reviewCount: ratingStats.reviewCount,
        totalReviews: ratingStats.reviewCount,
        totalCustomers: summary.totalCustomers,
        dailySeries30d,
        recentReviews,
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
