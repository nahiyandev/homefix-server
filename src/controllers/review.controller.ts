import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import {
  APPROVED_REVIEW_FILTER,
  Review,
  type ReviewModerationStatus,
} from "../models/review.model";
import { User } from "../models/user.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import { buildPaginatedResponse, parsePagination } from "../utils/pagination";
import { getSingleDoctorRatingStats } from "../utils/ratings";
import { sendError } from "../utils/http-error";

interface PopulatedName {
  _id: mongoose.Types.ObjectId;
  name: string;
  department?: string;
}

export const createReview = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const guard = validateAllowedBody(
    req.body,
    ["appointmentId", "rating", "feedback"],
    ["patient", "doctor"]
  );
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const appointmentId =
    typeof body.appointmentId === "string" ? body.appointmentId.trim() : "";
  const rating = Number(body.rating);
  const feedback =
    typeof body.feedback === "string" ? body.feedback.trim() : "";

  if (!appointmentId || !mongoose.Types.ObjectId.isValid(appointmentId)) {
    sendError(res, 400, "Please provide a valid appointmentId.");
    return;
  }

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    sendError(res, 400, "Rating must be a whole number between 1 and 5.");
    return;
  }

  if (!feedback || feedback.length < 3) {
    sendError(res, 400, "Please provide written feedback for your review.");
    return;
  }

  try {
    const appointment = await Appointment.findById(appointmentId);

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (String(appointment.patient) !== String(req.user._id)) {
      sendError(res, 403, "Forbidden. You can only review your own appointments.");
      return;
    }

    if (appointment.status !== "Completed") {
      sendError(res, 403, "Forbidden. Reviews can only be submitted after the appointment is Completed.");
      return;
    }

    const existing = await Review.findOne({
      patient: req.user._id,
      appointment: appointment._id,
    });

    if (existing) {
      sendError(res, 409, "You have already submitted a review for this appointment.");
      return;
    }

    const review = await Review.create({
      patient: req.user._id,
      doctor: appointment.doctor,
      appointment: appointment._id,
      rating,
      feedback,
      moderationStatus: "pending",
    });

    const stats = await getSingleDoctorRatingStats(appointment.doctor);

    res.status(201).json({
      status: "ok",
      review: {
        id: String(review._id),
        appointment: String(review.appointment),
        doctor: String(review.doctor),
        patientName: req.user.name,
        rating: review.rating,
        feedback: review.feedback,
        moderationStatus: review.moderationStatus,
        createdAt: review.createdAt,
      },
      doctorRating: stats,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      sendError(res, 409, "You have already submitted a review for this appointment.");
      return;
    }

    sendError(res, 500, "Failed to submit review.");
  }
};

export const getDoctorReviews = async (
  req: Request,
  res: Response
): Promise<void> => {
  const doctorId =
    typeof req.params.id === "string" ? req.params.id.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(doctorId)) {
    sendError(res, 404, "Specialist not found.");
    return;
  }

  try {
    const doctor = await User.findOne({
      _id: doctorId,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    }).select("_id");

    if (!doctor) {
      sendError(res, 404, "Specialist not found.");
      return;
    }

    const [reviews, stats] = await Promise.all([
      Review.find({ doctor: doctor._id, ...APPROVED_REVIEW_FILTER })
        .sort({ createdAt: -1 })
        .populate("patient", "name"),
      getSingleDoctorRatingStats(doctor._id as mongoose.Types.ObjectId),
    ]);

    res.status(200).json({
      status: "ok",
      averageRating: stats.averageRating,
      reviewCount: stats.reviewCount,
      reviews: reviews.map((item) => {
        const patientObj = item.patient as unknown as PopulatedName | null;
        return {
          id: String(item._id),
          appointment: String(item.appointment),
          patientName: patientObj?.name || "Verified Patient",
          rating: item.rating,
          feedback: item.feedback,
          createdAt: item.createdAt,
        };
      }),
    });
  } catch {
    sendError(res, 500, "Failed to load specialist reviews.");
  }
};

export const getPublicReviews = async (
  req: Request,
  res: Response
): Promise<void> => {
  const pagination = parsePagination(req.query, {
    defaultPageSize: 10,
    maxPageSize: 50,
  });
  if (!pagination.ok) {
    sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
    return;
  }

  const { page, pageSize, skip } = pagination;

  try {
    const [reviews, totalItems] = await Promise.all([
      Review.find(APPROVED_REVIEW_FILTER)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("patient", "name")
        .populate("doctor", "name department"),
      Review.countDocuments(APPROVED_REVIEW_FILTER),
    ]);

    const items = reviews.map((item) => {
      const patientObj = item.patient as unknown as PopulatedName | null;
      const doctorObj = item.doctor as unknown as PopulatedName | null;
      return {
        id: String(item._id),
        patientName: patientObj?.name || "Verified Patient",
        doctorName: doctorObj?.name || "Verified Specialist",
        department: doctorObj?.department || "Specialist Care",
        rating: item.rating,
        feedback: item.feedback,
        createdAt: item.createdAt,
      };
    });

    const envelope = buildPaginatedResponse(items, page, pageSize, totalItems);

    res.status(200).json({
      ...envelope,
      reviews: items,
    });
  } catch {
    sendError(res, 500, "Failed to load patient feedback.");
  }
};

export const getAdminReviews = async (
  req: Request,
  res: Response
): Promise<void> => {
  const pagination = parsePagination(req.query, {
    defaultPageSize: 20,
    maxPageSize: 100,
  });
  if (!pagination.ok) {
    sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
    return;
  }

  const { page, pageSize, skip } = pagination;
  const rawStatus =
    typeof req.query.status === "string"
      ? req.query.status.trim().toLowerCase()
      : "all";

  const filter: Record<string, unknown> = {};
  if (rawStatus === "pending") {
    filter.moderationStatus = "pending";
  } else if (rawStatus === "approved") {
    Object.assign(filter, APPROVED_REVIEW_FILTER);
  } else if (rawStatus === "rejected") {
    filter.moderationStatus = "rejected";
  }

  try {
    const [reviews, totalItems] = await Promise.all([
      Review.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("patient", "name")
        .populate("doctor", "name department"),
      Review.countDocuments(filter),
    ]);

    const items = reviews.map((item) => {
      const patientObj = item.patient as unknown as PopulatedName | null;
      const doctorObj = item.doctor as unknown as PopulatedName | null;
      const resolvedStatus: ReviewModerationStatus =
        item.moderationStatus || "approved";
      return {
        id: String(item._id),
        appointment: String(item.appointment),
        patientName: patientObj?.name || "Verified Patient",
        doctorName: doctorObj?.name || "Verified Specialist",
        department: doctorObj?.department || "Specialist Care",
        rating: item.rating,
        feedback: item.feedback,
        status: resolvedStatus,
        moderationStatus: resolvedStatus,
        createdAt: item.createdAt,
      };
    });

    res.status(200).json(buildPaginatedResponse(items, page, pageSize, totalItems));
  } catch {
    sendError(res, 500, "Failed to load reviews for moderation.");
  }
};

export const moderateReview = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Review not found.");
    return;
  }

  const guard = validateAllowedBody(req.body, ["status", "moderationStatus"]);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const rawStatus =
    typeof guard.data.status === "string"
      ? guard.data.status.trim().toLowerCase()
      : typeof guard.data.moderationStatus === "string"
        ? guard.data.moderationStatus.trim().toLowerCase()
        : "";

  if (rawStatus !== "approved" && rawStatus !== "rejected") {
    sendError(
      res,
      400,
      "Status must be either 'approved' or 'rejected'.",
      "VALIDATION_ERROR"
    );
    return;
  }

  try {
    const review = await Review.findByIdAndUpdate(
      id,
      { $set: { moderationStatus: rawStatus } },
      { returnDocument: "after" }
    )
      .populate("patient", "name")
      .populate("doctor", "name department");

    if (!review) {
      sendError(res, 404, "Review not found.");
      return;
    }

    const patientObj = review.patient as unknown as PopulatedName | null;
    const doctorObj = review.doctor as unknown as PopulatedName | null;

    res.status(200).json({
      status: "ok",
      review: {
        id: String(review._id),
        appointment: String(review.appointment),
        patientName: patientObj?.name || "Verified Patient",
        doctorName: doctorObj?.name || "Verified Specialist",
        department: doctorObj?.department || "Specialist Care",
        rating: review.rating,
        feedback: review.feedback,
        status: review.moderationStatus,
        moderationStatus: review.moderationStatus,
        createdAt: review.createdAt,
      },
    });
  } catch {
    sendError(res, 500, "Failed to update review moderation status.");
  }
};

export const deleteReview = async (
  req: Request,
  res: Response
): Promise<void> => {
  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Review not found.");
    return;
  }

  try {
    const deleted = await Review.findByIdAndDelete(id);
    if (!deleted) {
      sendError(res, 404, "Review not found.");
      return;
    }

    res.status(200).json({
      status: "ok",
      id: String(deleted._id),
      message: "Review deleted successfully.",
    });
  } catch {
    sendError(res, 500, "Failed to delete review.");
  }
};
