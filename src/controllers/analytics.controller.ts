import type { Request, Response } from "express";
import { Appointment } from "../models/appointment.model";
import { Department } from "../models/department.model";
import { APPROVED_REVIEW_FILTER, Review } from "../models/review.model";
import { User } from "../models/user.model";
import { sendError } from "../utils/http-error";

export const getPublicAnalytics = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const [
      verifiedDoctors,
      departmentsCount,
      completedAppointments,
      totalReviews,
      ratingAgg,
    ] = await Promise.all([
      User.countDocuments({
        role: "operator",
        isVerified: true,
        isSuspended: { $ne: true },
      }),
      Department.countDocuments({}),
      Appointment.countDocuments({ status: "Completed" }),
      Review.countDocuments(APPROVED_REVIEW_FILTER),
      Review.aggregate<{ averageRating: number }>([
        { $match: APPROVED_REVIEW_FILTER },
        {
          $group: {
            _id: null,
            averageRating: { $avg: "$rating" },
          },
        },
        { $project: { _id: 0, averageRating: 1 } },
      ]),
    ]);

    const rawAvg = ratingAgg[0]?.averageRating;
    const averageRating =
      totalReviews > 0 && typeof rawAvg === "number" && Number.isFinite(rawAvg)
        ? Math.round(rawAvg * 10) / 10
        : null;

    res.status(200).json({
      status: "ok",
      analytics: {
        verifiedDoctors,
        departmentsCount,
        completedAppointments,
        totalReviews,
        averageRating,
      },
    });
  } catch {
    sendError(res, 500, "Failed to load platform analytics.");
  }
};
