import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";

const DOCTOR_PUBLIC_SELECT =
  "name department clinic consultationFee location profileImage isVerified";

interface PopulatedDoctor {
  _id: mongoose.Types.ObjectId;
  name: string;
  department?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  profileImage?: string;
  isVerified?: boolean;
}

const formatAppointment = (doc: {
  _id: mongoose.Types.ObjectId;
  patient: mongoose.Types.ObjectId;
  doctor: PopulatedDoctor | mongoose.Types.ObjectId | null;
  date: Date;
  slotTime: string;
  status: string;
  paymentStatus: string;
  transactionId?: string;
  consultationFee: number;
  createdAt: Date;
}) => {
  const populatedDoctor =
    doc.doctor && typeof doc.doctor === "object" && "name" in doc.doctor
      ? {
          id: String(doc.doctor._id),
          name: doc.doctor.name,
          ...(doc.doctor.department ? { department: doc.doctor.department } : {}),
          ...(doc.doctor.clinic ? { clinic: doc.doctor.clinic } : {}),
          ...(typeof doc.doctor.consultationFee === "number"
            ? { consultationFee: doc.doctor.consultationFee }
            : {}),
          ...(doc.doctor.location ? { location: doc.doctor.location } : {}),
          ...(doc.doctor.profileImage
            ? { profileImage: doc.doctor.profileImage }
            : {}),
          isVerified: Boolean(doc.doctor.isVerified),
        }
      : null;

  return {
    id: String(doc._id),
    patient: String(doc.patient),
    doctor: populatedDoctor,
    date: doc.date,
    slotTime: doc.slotTime,
    status: doc.status,
    paymentStatus: doc.paymentStatus,
    ...(doc.transactionId ? { transactionId: doc.transactionId } : {}),
    consultationFee: doc.consultationFee,
    createdAt: doc.createdAt,
  };
};

export const getMyAppointments = async (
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
    const statusParam =
      typeof req.query.status === "string"
        ? req.query.status.trim().toLowerCase()
        : "";

    const filter: Record<string, unknown> = {
      patient: req.user._id,
    };

    if (statusParam === "upcoming") {
      filter.status = { $in: ["Pending", "Confirmed"] };
    } else if (statusParam === "completed") {
      filter.status = "Completed";
    } else if (statusParam === "cancelled") {
      filter.status = "Cancelled";
    } else if (statusParam === "pending") {
      filter.status = "Pending";
    } else if (statusParam === "confirmed") {
      filter.status = "Confirmed";
    }

    const appointments = await Appointment.find(filter)
      .sort({ createdAt: -1 })
      .populate("doctor", DOCTOR_PUBLIC_SELECT);

    res.status(200).json({
      status: "ok",
      appointments: appointments.map((item) =>
        formatAppointment(item as unknown as Parameters<typeof formatAppointment>[0])
      ),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load appointments.",
    });
  }
};

export const cancelMyAppointment = async (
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

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    res.status(404).json({
      status: "error",
      message: "Appointment not found.",
    });
    return;
  }

  try {
    const appointment = await Appointment.findById(id);

    if (!appointment) {
      res.status(404).json({
        status: "error",
        message: "Appointment not found.",
      });
      return;
    }

    if (String(appointment.patient) !== String(req.user._id)) {
      res.status(403).json({
        status: "error",
        message: "Forbidden. You can only cancel your own appointments.",
      });
      return;
    }

    if (
      appointment.status !== "Pending" &&
      appointment.status !== "Confirmed"
    ) {
      res.status(400).json({
        status: "error",
        message: `Cannot cancel an appointment that is already ${appointment.status}.`,
      });
      return;
    }

    appointment.status = "Cancelled";
    await appointment.save();
    await appointment.populate("doctor", DOCTOR_PUBLIC_SELECT);

    res.status(200).json({
      status: "ok",
      appointment: formatAppointment(
        appointment as unknown as Parameters<typeof formatAppointment>[0]
      ),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to cancel appointment.",
    });
  }
};
