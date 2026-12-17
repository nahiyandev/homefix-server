import type { Request, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/appointment.model";
import { Prescription, type IPrescription } from "../models/prescription.model";
import { Review } from "../models/review.model";
import { Slot } from "../models/slot.model";
import { User } from "../models/user.model";
import { buildPaginatedResponse, parsePagination } from "../utils/pagination";
import {
  getTodayUtcMidnight,
  getUtcDayRange,
  normalizeDateToUtcMidnight,
} from "../utils/time";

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
  slot?: mongoose.Types.ObjectId;
  date: Date;
  slotTime: string;
  reason?: string;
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
    ...(doc.slot ? { slot: String(doc.slot) } : {}),
    date: doc.date,
    slotTime: doc.slotTime,
    ...(doc.reason ? { reason: doc.reason } : {}),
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
    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      res.status(400).json(pagination.error);
      return;
    }
    const { page, pageSize, skip } = pagination;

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

    const [appointments, totalItems] = await Promise.all([
      Appointment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("doctor", DOCTOR_PUBLIC_SELECT),
      Appointment.countDocuments(filter),
    ]);

    const apptIds = appointments.map((a) => a._id);
    const existingReviews =
      apptIds.length > 0
        ? await Review.find({
            patient: req.user._id,
            appointment: { $in: apptIds },
          }).select("appointment")
        : [];
    const reviewedSet = new Set(existingReviews.map((r) => String(r.appointment)));

    res.status(200).json(
      buildPaginatedResponse(
        appointments.map((item) => ({
          ...formatAppointment(
            item as unknown as Parameters<typeof formatAppointment>[0]
          ),
          hasReviewed: reviewedSet.has(String(item._id)),
        })),
        page,
        pageSize,
        totalItems
      )
    );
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

    if (appointment.slot) {
      await Slot.updateOne(
        { _id: appointment.slot },
        { $set: { isBooked: false } }
      );
    }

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
    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      res.status(400).json(pagination.error);
      return;
    }
    const { page, pageSize, skip } = pagination;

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

    const [appointments, totalItems] = await Promise.all([
      Appointment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("patient", PATIENT_PUBLIC_SELECT),
      Appointment.countDocuments(filter),
    ]);

    const appointmentIds = appointments.map((a) => a._id);
    const prescriptions =
      appointmentIds.length > 0
        ? await Prescription.find({
            appointment: { $in: appointmentIds },
          }).sort({ createdAt: -1 })
        : [];

    const prescriptionMap = new Map<string, IPrescription>();
    for (const rx of prescriptions) {
      const key = String(rx.appointment);
      if (!prescriptionMap.has(key)) {
        prescriptionMap.set(key, rx);
      }
    }

    res.status(200).json(
      buildPaginatedResponse(
        appointments.map((item) =>
          formatDoctorAppointment(
            item as unknown as Parameters<typeof formatDoctorAppointment>[0],
            prescriptionMap.get(String(item._id)) ?? null
          )
        ),
        page,
        pageSize,
        totalItems
      )
    );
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

    if (nextStatus === "Confirmed" && appointment.paymentStatus !== "Paid") {
      res.status(400).json({
        status: "error",
        message: "Appointment must be paid before it can be confirmed.",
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

export const createAppointment = async (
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

  const body = (req.body ?? {}) as Record<string, unknown>;
  const doctorId =
    typeof body.doctorId === "string" ? body.doctorId.trim() : "";
  const slotId = typeof body.slotId === "string" ? body.slotId.trim() : "";
  const slotTimeRaw =
    typeof body.slotTime === "string" ? body.slotTime.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const dateInput = normalizeDateToUtcMidnight(body.date);

  if (!doctorId || !mongoose.Types.ObjectId.isValid(doctorId)) {
    res.status(400).json({
      status: "error",
      message: "Please provide a valid specialist ID.",
    });
    return;
  }

  if (!slotId && !slotTimeRaw) {
    res.status(400).json({
      status: "error",
      message: "Please select a consultation slot.",
    });
    return;
  }

  try {
    // 1. Verify doctor exists, is verified, and is not suspended
    const doctor = await User.findOne({
      _id: doctorId,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    });

    if (!doctor) {
      res.status(400).json({
        status: "error",
        message: "Selected specialist is not available for booking.",
      });
      return;
    }

    // 2. Locate the slot belonging to that doctor
    let targetSlotId: mongoose.Types.ObjectId | null = null;

    if (slotId) {
      if (!mongoose.Types.ObjectId.isValid(slotId)) {
        res.status(404).json({
          status: "error",
          message: "Selected slot was not found.",
        });
        return;
      }

      const existingSlot = await Slot.findOne({
        _id: slotId,
        doctor: doctor._id,
      });

      if (!existingSlot) {
        res.status(404).json({
          status: "error",
          message: "Selected slot does not belong to this specialist.",
        });
        return;
      }

      if (
        dateInput &&
        existingSlot.date.toISOString().slice(0, 10) !==
          dateInput.toISOString().slice(0, 10)
      ) {
        res.status(400).json({
          status: "error",
          message: "Selected slot does not match the chosen date.",
        });
        return;
      }

      const todayUtc = getTodayUtcMidnight();
      if (existingSlot.date.getTime() < todayUtc.getTime()) {
        res.status(400).json({
          status: "error",
          message: "Cannot book a slot in the past.",
        });
        return;
      }

      targetSlotId = existingSlot._id as mongoose.Types.ObjectId;
    } else {
      if (!dateInput) {
        res.status(400).json({
          status: "error",
          message: "Please provide a valid date for the selected slot time.",
        });
        return;
      }

      const { start, end } = getUtcDayRange(dateInput);
      const existingSlot = await Slot.findOne({
        doctor: doctor._id,
        date: { $gte: start, $lt: end },
        startTime: slotTimeRaw,
      });

      if (!existingSlot) {
        res.status(404).json({
          status: "error",
          message: "No matching slot found for this specialist on that date.",
        });
        return;
      }

      targetSlotId = existingSlot._id as mongoose.Types.ObjectId;
    }

    // 3. Atomic slot reservation — prevents race conditions when two patients click simultaneously
    const reservedSlot = await Slot.findOneAndUpdate(
      {
        _id: targetSlotId,
        doctor: doctor._id,
        isBooked: false,
      },
      {
        $set: { isBooked: true },
      },
      { new: true }
    );

    if (!reservedSlot) {
      res.status(409).json({
        status: "error",
        message: "This slot is already booked, please choose another",
      });
      return;
    }

    // 4. Also verify no Confirmed appointment already occupies this doctor + date + slot
    const existingConfirmed = await Appointment.exists({
      doctor: doctor._id,
      date: reservedSlot.date,
      slot: reservedSlot._id,
      status: "Confirmed",
    });

    if (existingConfirmed) {
      res.status(409).json({
        status: "error",
        message: "This slot is already booked, please choose another",
      });
      return;
    }

    const consultationFee =
      typeof reservedSlot.fee === "number" && reservedSlot.fee > 0
        ? reservedSlot.fee
        : (doctor.consultationFee ?? 0);

    try {
      const appointment = await Appointment.create({
        patient: req.user._id,
        doctor: doctor._id,
        slot: reservedSlot._id,
        date: reservedSlot.date,
        slotTime: reservedSlot.startTime,
        ...(reason ? { reason } : {}),
        status: "Pending",
        paymentStatus: "Unpaid",
        consultationFee,
      });

      await appointment.populate("doctor", DOCTOR_PUBLIC_SELECT);

      res.status(201).json({
        status: "ok",
        appointment: formatAppointment(
          appointment as unknown as Parameters<typeof formatAppointment>[0]
        ),
        consultationFee,
      });
    } catch (createError) {
      // Roll back slot reservation if appointment creation fails
      await Slot.updateOne(
        { _id: reservedSlot._id },
        { $set: { isBooked: false } }
      );

      if (
        typeof createError === "object" &&
        createError !== null &&
        "code" in createError &&
        (createError as { code?: number }).code === 11000
      ) {
        res.status(409).json({
          status: "error",
          message: "This slot is already booked, please choose another",
        });
        return;
      }

      throw createError;
    }
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to create appointment.",
    });
  }
};

export const getAppointmentById = async (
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
    const appointment = await Appointment.findById(id).populate(
      "doctor",
      DOCTOR_PUBLIC_SELECT
    );

    if (!appointment) {
      res.status(404).json({
        status: "error",
        message: "Appointment not found.",
      });
      return;
    }

    const userId = String(req.user._id);
    const isOwner =
      String(appointment.patient) === userId ||
      String(
        appointment.doctor &&
          typeof appointment.doctor === "object" &&
          "_id" in appointment.doctor
          ? appointment.doctor._id
          : appointment.doctor
      ) === userId ||
      req.user.role === "admin";

    if (!isOwner) {
      res.status(403).json({
        status: "error",
        message: "Forbidden. You do not have access to this appointment.",
      });
      return;
    }

    res.status(200).json({
      status: "ok",
      appointment: formatAppointment(
        appointment as unknown as Parameters<typeof formatAppointment>[0]
      ),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load appointment details.",
    });
  }
};
