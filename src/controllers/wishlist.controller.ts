import type { Request, Response } from "express";
import mongoose from "mongoose";
import { User, type IUser } from "../models/user.model";
import { Wishlist } from "../models/wishlist.model";

export const getMyWishlist = async (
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
    const entries = await Wishlist.find({ patient: req.user._id })
      .sort({ createdAt: -1 })
      .populate("doctor");

    const doctors = entries
      .map((entry) => entry.doctor as unknown as IUser | null)
      .filter(
        (doc): doc is IUser =>
          doc !== null &&
          doc.role === "operator" &&
          Boolean(doc.isVerified) &&
          !doc.isSuspended
      )
      .map((doc) => doc.toPublicDoctor());

    res.status(200).json({
      status: "ok",
      doctors,
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load saved specialists.",
    });
  }
};

export const addToWishlist = async (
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

  const doctorId =
    typeof req.params.doctorId === "string" ? req.params.doctorId.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(doctorId)) {
    res.status(404).json({
      status: "error",
      message: "Specialist not found.",
    });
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
      res.status(404).json({
        status: "error",
        message: "Verified specialist not found.",
      });
      return;
    }

    const existing = await Wishlist.findOne({
      patient: req.user._id,
      doctor: doctor._id,
    });

    if (existing) {
      res.status(200).json({
        status: "ok",
        message: "Specialist is already in your wishlist.",
        doctor: doctor.toPublicDoctor(),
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
      doctor: doctor.toPublicDoctor(),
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

    res.status(500).json({
      status: "error",
      message: "Failed to save specialist to wishlist.",
    });
  }
};

export const removeFromWishlist = async (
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

  const doctorId =
    typeof req.params.doctorId === "string" ? req.params.doctorId.trim() : "";

  if (!mongoose.Types.ObjectId.isValid(doctorId)) {
    res.status(404).json({
      status: "error",
      message: "Specialist not found.",
    });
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
    res.status(500).json({
      status: "error",
      message: "Failed to remove specialist from wishlist.",
    });
  }
};
