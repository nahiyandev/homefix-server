import type { Response } from "express";
import mongoose from "mongoose";
import {
  Appointment,
  PENDING_HOLD_DURATION_MS,
} from "../models/appointment.model";
import { Prescription, type IPrescription } from "../models/prescription.model";
import { Review } from "../models/review.model";
import { Slot } from "../models/slot.model";
import { User } from "../models/user.model";
import { releaseExpiredHolds } from "../services/hold-expiry.service";
import { createNotification } from "../services/notification.service";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import { buildPaginatedResponse, parsePagination } from "../utils/pagination";
import {
  getTodayUtcMidnight,
  getUtcDayRange,
  normalizeDateToUtcMidnight,
} from "../utils/time";
import { sendError } from "../utils/http-error";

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
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    await releaseExpiredHolds();

    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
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
    sendError(res, 500, "Failed to load appointments.");
  }
};

export const cancelMyAppointment = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Appointment not found.");
    return;
  }

  try {
    const appointment = await Appointment.findById(id);

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (String(appointment.patient) !== String(req.user._id)) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (
      appointment.status !== "Pending" &&
      appointment.status !== "Confirmed"
    ) {
      sendError(res, 400, `Cannot cancel an appointment that is already ${appointment.status}.`);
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
    sendError(res, 500, "Failed to cancel appointment.");
  }
};

export const getDoctorAppointments = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    await releaseExpiredHolds({
      doctorId: req.user._id as mongoose.Types.ObjectId,
    });

    const pagination = parsePagination(req.query);
    if (!pagination.ok) {
      sendError(res, 400, pagination.error.message, "VALIDATION_ERROR");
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
    sendError(res, 500, "Failed to load patient appointments.");
  }
};

export const updateAppointmentStatus = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Appointment not found.");
    return;
  }

  const statusGuard = validateAllowedBody(
    req.body,
    ["status"],
    ["patient", "doctor", "consultationFee"]
  );
  if (!statusGuard.ok) {
    sendError(res, 403, statusGuard.message);
    return;
  }

  const body = statusGuard.data;
  const nextStatus = typeof body.status === "string" ? body.status.trim() : "";

  if (nextStatus !== "Confirmed" && nextStatus !== "Completed") {
    sendError(res, 400, "Status must be either 'Confirmed' or 'Completed'.");
    return;
  }

  try {
    const appointment = await Appointment.findById(id);

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (String(appointment.doctor) !== String(req.user._id)) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (appointment.status === "Cancelled") {
      sendError(res, 400, "Cancelled appointments cannot be updated.");
      return;
    }

    if (nextStatus === "Confirmed" && appointment.paymentStatus !== "Paid") {
      sendError(res, 400, "Appointment must be paid before it can be confirmed.");
      return;
    }

    const patientRecipientId = appointment.patient;
    appointment.status = nextStatus;
    await appointment.save();
    await appointment.populate("patient", PATIENT_PUBLIC_SELECT);

    const dateLabel = appointment.date.toISOString().slice(0, 10);
    await createNotification({
      recipient: patientRecipientId,
      type: "appointment_updated",
      title:
        nextStatus === "Confirmed"
          ? "Appointment Confirmed"
          : "Appointment Completed",
      message:
        nextStatus === "Confirmed"
          ? `Dr. ${req.user.name} confirmed your appointment on ${dateLabel} at ${appointment.slotTime}.`
          : `Dr. ${req.user.name} marked your consultation on ${dateLabel} as completed.`,
      link: "/dashboard/patient/appointments",
    });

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
    sendError(res, 500, "Failed to update appointment status.");
  }
};

export const createAppointmentPrescription = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Appointment not found.");
    return;
  }

  const rxGuard = validateAllowedBody(
    req.body,
    ["medicines", "advice"],
    ["doctor", "patient", "appointment"]
  );
  if (!rxGuard.ok) {
    sendError(res, 403, rxGuard.message);
    return;
  }

  const body = rxGuard.data;
  const rawMedicines = body.medicines;
  const advice = typeof body.advice === "string" ? body.advice.trim() : "";

  if (!Array.isArray(rawMedicines) || rawMedicines.length === 0) {
    sendError(res, 400, "At least one medicine entry is required.");
    return;
  }

  const medicines: Array<{ name: string; dosage: string; duration: string }> =
    [];

  for (const item of rawMedicines) {
    if (typeof item !== "object" || item === null) {
      sendError(res, 400, "Each medicine must include name, dosage, and duration.");
      return;
    }

    const record = item as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const dosage =
      typeof record.dosage === "string" ? record.dosage.trim() : "";
    const duration =
      typeof record.duration === "string" ? record.duration.trim() : "";

    if (!name || !dosage || !duration) {
      sendError(res, 400, "Each medicine must include name, dosage, and duration.");
      return;
    }

    medicines.push({ name, dosage, duration });
  }

  try {
    const appointment = await Appointment.findById(id);

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (String(appointment.doctor) !== String(req.user._id)) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (appointment.status !== "Completed") {
      sendError(res, 400, "Prescriptions can only be written after the appointment is marked Completed.");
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
    sendError(res, 500, "Failed to save prescription.");
  }
};

export const createAppointment = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const createGuard = validateAllowedBody(
    req.body,
    ["doctorId", "date", "slotId", "slotTime", "reason"],
    ["patient", "consultationFee"]
  );
  if (!createGuard.ok) {
    sendError(res, 403, createGuard.message);
    return;
  }

  const body = createGuard.data;
  const doctorId =
    typeof body.doctorId === "string" ? body.doctorId.trim() : "";
  const slotId = typeof body.slotId === "string" ? body.slotId.trim() : "";
  const slotTimeRaw =
    typeof body.slotTime === "string" ? body.slotTime.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const dateInput = normalizeDateToUtcMidnight(body.date);

  if (!doctorId || !mongoose.Types.ObjectId.isValid(doctorId)) {
    sendError(res, 400, "Please provide a valid specialist ID.");
    return;
  }

  if (!slotId && !slotTimeRaw) {
    sendError(res, 400, "Please select a consultation slot.");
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
      sendError(res, 400, "Selected specialist is not available for booking.");
      return;
    }

    // 2. Locate the slot belonging to that doctor
    let targetSlotId: mongoose.Types.ObjectId | null = null;

    if (slotId) {
      if (!mongoose.Types.ObjectId.isValid(slotId)) {
        sendError(res, 404, "Selected slot was not found.");
        return;
      }

      const existingSlot = await Slot.findOne({
        _id: slotId,
        doctor: doctor._id,
      });

      if (!existingSlot) {
        sendError(res, 404, "Selected slot does not belong to this specialist.");
        return;
      }

      if (
        dateInput &&
        existingSlot.date.toISOString().slice(0, 10) !==
          dateInput.toISOString().slice(0, 10)
      ) {
        sendError(res, 400, "Selected slot does not match the chosen date.");
        return;
      }

      const todayUtc = getTodayUtcMidnight();
      if (existingSlot.date.getTime() < todayUtc.getTime()) {
        sendError(res, 400, "Cannot book a slot in the past.");
        return;
      }

      targetSlotId = existingSlot._id as mongoose.Types.ObjectId;
    } else {
      if (!dateInput) {
        sendError(res, 400, "Please provide a valid date for the selected slot time.");
        return;
      }

      const { start, end } = getUtcDayRange(dateInput);
      const existingSlot = await Slot.findOne({
        doctor: doctor._id,
        date: { $gte: start, $lt: end },
        startTime: slotTimeRaw,
      });

      if (!existingSlot) {
        sendError(res, 404, "No matching slot found for this specialist on that date.");
        return;
      }

      targetSlotId = existingSlot._id as mongoose.Types.ObjectId;
    }

    // 2b. Release any expired 30-minute pending hold on this slot before reserving
    await releaseExpiredHolds({
      doctorId: doctor._id as mongoose.Types.ObjectId,
      slotId: targetSlotId,
    });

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
      sendError(res, 409, "This slot is already booked, please choose another", "SLOT_ALREADY_BOOKED");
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
      sendError(res, 409, "This slot is already booked, please choose another", "SLOT_ALREADY_BOOKED");
      return;
    }

    const consultationFee =
      typeof reservedSlot.fee === "number" && reservedSlot.fee > 0
        ? reservedSlot.fee
        : (doctor.consultationFee ?? 0);

    try {
      const createdAt = new Date();
      const holdExpiresAt = new Date(
        createdAt.getTime() + PENDING_HOLD_DURATION_MS
      );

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
        holdExpiresAt,
        createdAt,
      });

      await appointment.populate("doctor", DOCTOR_PUBLIC_SELECT);

      const dateLabel = reservedSlot.date.toISOString().slice(0, 10);
      await createNotification({
        recipient: doctor._id as mongoose.Types.ObjectId,
        type: "booking_created",
        title: "New Appointment Booked",
        message: `${req.user.name} booked a consultation on ${dateLabel} at ${reservedSlot.startTime}.`,
        link: "/dashboard/operator/patients",
      });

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
        sendError(res, 409, "This slot is already booked, please choose another", "SLOT_ALREADY_BOOKED");
        return;
      }

      throw createError;
    }
  } catch {
    sendError(res, 500, "Failed to create appointment.");
  }
};

export const getAppointmentById = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Appointment not found.");
    return;
  }

  try {
    const appointment = await Appointment.findById(id).populate(
      "doctor",
      DOCTOR_PUBLIC_SELECT
    );

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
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
      sendError(res, 404, "Appointment not found.");
      return;
    }

    res.status(200).json({
      status: "ok",
      appointment: formatAppointment(
        appointment as unknown as Parameters<typeof formatAppointment>[0]
      ),
    });
  } catch {
    sendError(res, 500, "Failed to load appointment details.");
  }
};
