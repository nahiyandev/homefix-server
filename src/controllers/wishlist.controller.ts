import type { Response } from "express";
import mongoose from "mongoose";
import { User, type IUser } from "../models/user.model";
import { Wishlist } from "../models/wishlist.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import {
  getDoctorRatingStatsMap,
  getSingleDoctorRatingStats,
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
    const entries = await Wishlist.find({ patient: req.user._id })
      .sort({ createdAt: -1 })
      .populate("doctor");

    const validDocs = entries
      .map((entry) => entry.doctor as unknown as IUser | null)
      .filter(
        (doc): doc is IUser =>
          doc !== null &&
          doc.role === "operator" &&
          Boolean(doc.isVerified) &&
          !doc.isSuspended
      );

    const ratingMap = await getDoctorRatingStatsMap(
      validDocs.map((d) => d._id as mongoose.Types.ObjectId)
    );

    const doctors = validDocs.map((doc) =>
      doc.toPublicDoctor(ratingMap.get(String(doc._id)))
    );

    res.status(200).json({
      status: "ok",
      doctors,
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

  const doctorId =
    typeof req.params.doctorId === "string" ? req.params.doctorId.trim() : "";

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
    });

    if (!doctor) {
      sendError(res, 404, "Verified specialist not found.");
      return;
    }

    const existing = await Wishlist.findOne({
      patient: req.user._id,
      doctor: doctor._id,
    });

    const ratingStats = await getSingleDoctorRatingStats(
      doctor._id as mongoose.Types.ObjectId
    );

    if (existing) {
      res.status(200).json({
        status: "ok",
        message: "Specialist is already in your wishlist.",
        doctor: doctor.toPublicDoctor(ratingStats),
      });
      return;
    }

    await Wishlist.create({
      patient: req.user._id,
      doctor: doctor._id,
    });

    res.status(201).json({
      status: "ok",
      message: "Specialist saved to your wishlist.",
      doctor: doctor.toPublicDoctor(ratingStats),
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

  const doctorId =
    typeof req.params.doctorId === "string" ? req.params.doctorId.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(doctorId)) {
    sendError(res, 404, "Specialist not found.");
    return;
  }

  try {
    await Wishlist.deleteOne({
      patient: req.user._id,
      doctor: doctorId,
    });

    res.status(200).json({
      status: "ok",
      message: "Removed specialist from your wishlist.",
      doctorId,
    });
  } catch {
    sendError(res, 500, "Failed to remove specialist from wishlist.");
  }
};
