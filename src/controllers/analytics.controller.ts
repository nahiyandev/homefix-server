import type { Request, Response } from "express";
import { Appointment } from "../models/appointment.model";
import { Review } from "../models/review.model";
import { User } from "../models/user.model";
import { sendError } from "../utils/http-error";

export const getPublicAnalytics = async (
  _req: Request,
  res: Response
): Promise<void> => {
  try {
    const [verifiedDoctors, distinctDepartments, completedAppointments, totalReviews] =
      await Promise.all([
        User.countDocuments({
          role: "operator",
          isVerified: true,
          isSuspended: { $ne: true },
        }),
        User.distinct("department", {
          role: "operator",
          isVerified: true,
          isSuspended: { $ne: true },
          department: { $exists: true, $nin: ["", null] },
        }),
        Appointment.countDocuments({ status: "Completed" }),
        Review.countDocuments({}),
      ]);

    const departmentsCount = distinctDepartments.filter(
      (dept): dept is string => typeof dept === "string" && dept.trim().length > 0
    ).length;

    res.status(200).json({
      status: "ok",
      analytics: {
        verifiedDoctors,
        departmentsCount,
        completedAppointments,
        totalReviews,
      },
    });
  } catch {
    sendError(res, 500, "Failed to load platform analytics.");
  }
};
