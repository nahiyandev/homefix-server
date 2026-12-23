import type { Response } from "express";
import mongoose from "mongoose";
import { User, type IUser } from "../models/user.model";
import { Wishlist } from "../models/wishlist.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import {
  getProviderRatingStatsMap,
  getSingleProviderRatingStats,
} from "../utils/ratings";
import { sendError } from "../utils/http-error";

export const getMyWishlist = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    const entries = await Wishlist.find({ Customer: req.user._id })
      .sort({ createdAt: -1 })
      .populate("Provider");

    const validDocs = entries
      .map((entry) => entry.Provider as unknown as IUser | null)
      .filter(
        (doc): doc is IUser =>
          doc !== null &&
          doc.role === "operator" &&
          Boolean(doc.isVerified) &&
          !doc.isSuspended
      );

    const ratingMap = await getProviderRatingStatsMap(
      validDocs.map((d) => d._id as mongoose.Types.ObjectId)
    );

    const Providers = validDocs.map((doc) =>
      doc.toPublicProvider(ratingMap.get(String(doc._id)))
    );

    res.status(200).json({
      status: "ok",
      Providers,
    });
  } catch {
    sendError(res, 500, "Failed to load saved specialists.");
  }
};

export const addToWishlist = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const ProviderId =
    typeof req.params.ProviderId === "string" ? req.params.ProviderId.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(ProviderId)) {
    sendError(res, 404, "Specialist not found.");
    return;
  }

  try {
    const Provider = await User.findOne({
      _id: ProviderId,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    });

    if (!Provider) {
      sendError(res, 404, "Verified specialist not found.");
      return;
    }

    const existing = await Wishlist.findOne({
      Customer: req.user._id,
      Provider: Provider._id,
    });

    const ratingStats = await getSingleProviderRatingStats(
      Provider._id as mongoose.Types.ObjectId
    );

    if (existing) {
      res.status(200).json({
        status: "ok",
        message: "Specialist is already in your wishlist.",
        Provider: Provider.toPublicProvider(ratingStats),
      });
      return;
    }

    await Wishlist.create({
      Customer: req.user._id,
      Provider: Provider._id,
    });

    res.status(201).json({
      status: "ok",
      message: "Specialist saved to your wishlist.",
      Provider: Provider.toPublicProvider(ratingStats),
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: number }).code === 11000
    ) {
      res.status(200).json({
        status: "ok",
        message: "Specialist is already in your wishlist.",
      });
      return;
    }

    sendError(res, 500, "Failed to save specialist to wishlist.");
  }
};

export const removeFromWishlist = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const ProviderId =
    typeof req.params.ProviderId === "string" ? req.params.ProviderId.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(ProviderId)) {
    sendError(res, 404, "Specialist not found.");
    return;
  }

  try {
    await Wishlist.deleteOne({
      Customer: req.user._id,
      Provider: ProviderId,
    });

    res.status(200).json({
      status: "ok",
      message: "Removed specialist from your wishlist.",
      ProviderId,
    });
  } catch {
    sendError(res, 500, "Failed to remove specialist from wishlist.");
  }
};
