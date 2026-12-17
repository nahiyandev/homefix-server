import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import { Prescription, type IPrescription } from "../models/prescription.model";
import { getUtcDayRange, normalizeDateToUtcMidnight } from "../utils/time";

const DOCTOR_PUBLIC_SELECT =
  "name department clinic consultationFee location profileImage isVerified";

const PATIENT_PUBLIC_SELECT = "name phone profileImage";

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

interface PopulatedPatient {
  _id: mongoose.Types.ObjectId;
  name: string;
  phone?: string;
  profileImage?: string;
}

const formatPrescription = (rx: IPrescription) => ({
  id: String(rx._id),
  appointment: String(rx.appointment),
  doctor: String(rx.doctor),
  patient: String(rx.patient),
  medicines: rx.medicines.map((m) => ({
    name: m.name,
    dosage: m.dosage,
    duration: m.duration,
  })),
  ...(rx.advice ? { advice: rx.advice } : {}),
  createdAt: rx.createdAt,
});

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

const formatDoctorAppointment = (
  doc: {
    _id: mongoose.Types.ObjectId;
    patient: PopulatedPatient | mongoose.Types.ObjectId | null;
    doctor: mongoose.Types.ObjectId;
    date: Date;
    slotTime: string;
    status: string;
    paymentStatus: string;
    transactionId?: string;
    consultationFee: number;
    createdAt: Date;
  },
  prescription?: IPrescription | null
) => {
  const populatedPatient =
    doc.patient && typeof doc.patient === "object" && "name" in doc.patient
      ? {
          id: String(doc.patient._id),
          name: doc.patient.name,
          ...(doc.patient.phone ? { phone: doc.patient.phone } : {}),
          ...(doc.patient.profileImage
            ? { profileImage: doc.patient.profileImage }
            : {}),
        }
      : null;

  return {
    id: String(doc._id),
    doctor: String(doc.doctor),
    patient: populatedPatient,
    date: doc.date,
    slotTime: doc.slotTime,
    status: doc.status,
    paymentStatus: doc.paymentStatus,
    ...(doc.transactionId ? { transactionId: doc.transactionId } : {}),
    consultationFee: doc.consultationFee,
    prescription: prescription ? formatPrescription(prescription) : null,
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
        formatAppointment(
          item as unknown as Parameters<typeof formatAppointment>[0]
        )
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

export const getDoctorAppointments = async (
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
    const dateParam =
      typeof req.query.date === "string" ? req.query.date.trim() : "";

    const filter: Record<string, unknown> = {
      doctor: req.user._id,
    };

    if (statusParam === "upcoming") {
      filter.status = { $in: ["Pending", "Confirmed"] };
    } else if (statusParam === "pending") {
      filter.status = "Pending";
    } else if (statusParam === "confirmed") {
      filter.status = "Confirmed";
    } else if (statusParam === "completed") {
      filter.status = "Completed";
    } else if (statusParam === "cancelled") {
      filter.status = "Cancelled";
    }

    if (dateParam) {
      const normalizedDate = normalizeDateToUtcMidnight(dateParam);
      if (normalizedDate) {
        const { start, end } = getUtcDayRange(normalizedDate);
        filter.date = { $gte: start, $lt: end };
      }
    }

    const appointments = await Appointment.find(filter)
      .sort({ createdAt: -1 })
      .populate("patient", PATIENT_PUBLIC_SELECT);

    const appointmentIds = appointments.map((a) => a._id);
    const prescriptions = await Prescription.find({
      appointment: { $in: appointmentIds },
    }).sort({ createdAt: -1 });

    const prescriptionMap = new Map<string, IPrescription>();
    for (const rx of prescriptions) {
      const key = String(rx.appointment);
      if (!prescriptionMap.has(key)) {
        prescriptionMap.set(key, rx);
      }
    }

    res.status(200).json({
      status: "ok",
      appointments: appointments.map((item) =>
        formatDoctorAppointment(
          item as unknown as Parameters<typeof formatDoctorAppointment>[0],
          prescriptionMap.get(String(item._id)) ?? null
        )
      ),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load patient appointments.",
    });
  }
};

export const updateAppointmentStatus = async (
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

  const body = (req.body ?? {}) as Record<string, unknown>;
  const nextStatus = typeof body.status === "string" ? body.status.trim() : "";

  if (nextStatus !== "Confirmed" && nextStatus !== "Completed") {
    res.status(400).json({
      status: "error",
      message: "Status must be either 'Confirmed' or 'Completed'.",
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

    if (String(appointment.doctor) !== String(req.user._id)) {
      res.status(403).json({
        status: "error",
        message: "Forbidden. You can only update your own appointments.",
      });
      return;
    }

    if (appointment.status === "Cancelled") {
      res.status(400).json({
        status: "error",
        message: "Cancelled appointments cannot be updated.",
      });
      return;
    }

    appointment.status = nextStatus;
    await appointment.save();
    await appointment.populate("patient", PATIENT_PUBLIC_SELECT);

    const existingRx = await Prescription.findOne({
      appointment: appointment._id,
    }).sort({ createdAt: -1 });

    res.status(200).json({
      status: "ok",
      appointment: formatDoctorAppointment(
        appointment as unknown as Parameters<typeof formatDoctorAppointment>[0],
        existingRx
      ),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to update appointment status.",
    });
  }
};

export const createAppointmentPrescription = async (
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

  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawMedicines = body.medicines;
  const advice = typeof body.advice === "string" ? body.advice.trim() : "";

  if (!Array.isArray(rawMedicines) || rawMedicines.length === 0) {
    res.status(400).json({
      status: "error",
      message: "At least one medicine entry is required.",
    });
    return;
  }

  const medicines: Array<{ name: string; dosage: string; duration: string }> =
    [];

  for (const item of rawMedicines) {
    if (typeof item !== "object" || item === null) {
      res.status(400).json({
        status: "error",
        message: "Each medicine must include name, dosage, and duration.",
      });
      return;
    }

    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const dosage =
      typeof record.dosage === "string" ? record.dosage.trim() : "";
    const duration =
      typeof record.duration === "string" ? record.duration.trim() : "";

    if (!name || !dosage || !duration) {
      res.status(400).json({
        status: "error",
        message: "Each medicine must include name, dosage, and duration.",
      });
      return;
    }

    medicines.push({ name, dosage, duration });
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

    if (String(appointment.doctor) !== String(req.user._id)) {
      res.status(403).json({
        status: "error",
        message:
          "Forbidden. You can only write prescriptions for your own appointments.",
      });
      return;
    }

    if (appointment.status !== "Completed") {
      res.status(400).json({
        status: "error",
        message:
          "Prescriptions can only be written after the appointment is marked Completed.",
      });
      return;
    }

    const prescription = await Prescription.create({
      appointment: appointment._id,
      doctor: req.user._id,
      patient: appointment.patient,
      medicines,
      ...(advice ? { advice } : {}),
    });

    res.status(201).json({
      status: "ok",
      prescription: formatPrescription(prescription),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to save prescription.",
    });
  }
};
