import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Booking } from "../models/Booking.model";
import {
  APPROVED_REVIEW_FILTER,
  Review,
  type ReviewModerationStatus,
} from "../models/review.model";
import { User } from "../models/user.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import { buildPaginatedResponse, parsePagination } from "../utils/pagination";
import { getSingleProviderRatingStats } from "../utils/ratings";
import { sendError } from "../utils/http-error";

interface PopulatedName {
  _id: mongoose.Types.ObjectId;
  name: string;
  category?: string;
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
    ["BookingId", "rating", "feedback"],
    ["Customer", "Provider"]
  );
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const BookingId =
    typeof body.BookingId === "string" ? body.BookingId.trim() : "";
  const rating = Number(body.rating);
  const feedback =
    typeof body.feedback === "string" ? body.feedback.trim() : "";

  if (!BookingId || !mongoose.Types.ObjectId.isValid(BookingId)) {
    sendError(res, 400, "Please provide a valid BookingId.");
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
    const booking = await Booking.findById(BookingId);

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (String(booking.Customer) !== String(req.user._id)) {
      sendError(res, 403, "Forbidden. You can only review your own bookings.");
      return;
    }

    if (booking.status !== "Completed") {
      sendError(
        res,
        403,
        "Forbidden. Reviews can only be submitted after the booking is Completed."
      );
      return;
    }

    const existing = await Review.findOne({
      Customer: req.user._id,
      Booking: booking._id,
    });

    if (existing) {
      sendError(
        res,
        409,
        "You have already submitted a review for this booking."
      );
      return;
    }

    const review = await Review.create({
      Customer: req.user._id,
      Provider: booking.Provider,
      Booking: booking._id,
      rating,
      feedback,
      moderationStatus: "approved",
    });

    const stats = await getSingleProviderRatingStats(booking.Provider);

    res.status(201).json({
      status: "ok",
      review: {
        id: String(review._id),
        Booking: String(review.Booking),
        Provider: String(review.Provider),
        CustomerName: req.user.name,
        rating: review.rating,
        feedback: review.feedback,
        moderationStatus: review.moderationStatus,
        createdAt: review.createdAt,
      },
      ProviderRating: stats,
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      sendError(res, 409, "You have already submitted a review for this Booking.");
      return;
    }

    sendError(res, 500, "Failed to submit review.");
  }
};

export const getProviderReviews = async (
  req: Request,
  res: Response
): Promise<void> => {
  const ProviderId =
    typeof req.params.id === "string" ? req.params.id.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(ProviderId)) {
    sendError(res, 404, "Provider not found.");
    return;
  }

  try {
    const Provider = await User.findOne({
      _id: ProviderId,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    }).select("_id");

    if (!Provider) {
      sendError(res, 404, "Provider not found.");
      return;
    }

    const [reviews, stats] = await Promise.all([
      Review.find({ Provider: Provider._id, ...APPROVED_REVIEW_FILTER })
        .sort({ createdAt: -1 })
        .populate("Customer", "name"),
      getSingleProviderRatingStats(Provider._id as mongoose.Types.ObjectId),
    ]);

    res.status(200).json({
      status: "ok",
      averageRating: stats.averageRating,
      reviewCount: stats.reviewCount,
      reviews: reviews.map((item) => {
        const CustomerObj = item.Customer as unknown as PopulatedName | null;
        return {
          id: String(item._id),
          Booking: String(item.Booking),
          CustomerName: CustomerObj?.name || "Verified Customer",
          rating: item.rating,
          feedback: item.feedback,
          createdAt: item.createdAt,
        };
      }),
    });
  } catch {
    sendError(res, 500, "Failed to load provider reviews.");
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
        .populate("Customer", "name")
        .populate("Provider", "name category"),
      Review.countDocuments(APPROVED_REVIEW_FILTER),
    ]);

    const items = reviews.map((item) => {
      const CustomerObj = item.Customer as unknown as PopulatedName | null;
      const ProviderObj = item.Provider as unknown as PopulatedName | null;
      return {
        id: String(item._id),
        CustomerName: CustomerObj?.name || "Verified Customer",
        ProviderName: ProviderObj?.name || "Verified Provider",
        category: ProviderObj?.category || "Home Services",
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
    sendError(res, 500, "Failed to load Customer feedback.");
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
        .populate("Customer", "name")
        .populate("Provider", "name category"),
      Review.countDocuments(filter),
    ]);

    const items = reviews.map((item) => {
      const CustomerObj = item.Customer as unknown as PopulatedName | null;
      const ProviderObj = item.Provider as unknown as PopulatedName | null;
      const resolvedStatus: ReviewModerationStatus =
        item.moderationStatus || "approved";
      return {
        id: String(item._id),
        Booking: String(item.Booking),
        CustomerName: CustomerObj?.name || "Verified Customer",
        ProviderName: ProviderObj?.name || "Verified Provider",
        category: ProviderObj?.category || "Home Services",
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
      .populate("Customer", "name")
      .populate("Provider", "name category");

    if (!review) {
      sendError(res, 404, "Review not found.");
      return;
    }

    const CustomerObj = review.Customer as unknown as PopulatedName | null;
    const ProviderObj = review.Provider as unknown as PopulatedName | null;

    res.status(200).json({
      status: "ok",
      review: {
        id: String(review._id),
        Booking: String(review.Booking),
        CustomerName: CustomerObj?.name || "Verified Customer",
        ProviderName: ProviderObj?.name || "Verified Provider",
        category: ProviderObj?.category || "Home Services",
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
