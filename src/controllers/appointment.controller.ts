import type { Response } from "express";
import mongoose from "mongoose";
import {
  Appointment,
  PENDING_HOLD_DURATION_MS,
} from "../models/appointment.model";
import { Prescription, type IPrescription } from "../models/prescription.model";
import { Review } from "../models/review.model";
import { Slot } from "../models/slot.model";
import { Transaction } from "../models/transaction.model";
import { User } from "../models/user.model";
import {
  sendAppointmentCancelledEmail,
  sendBookingConfirmedEmail,
} from "../services/email.service";
import { releaseExpiredHolds } from "../services/hold-expiry.service";
import { createNotification } from "../services/notification.service";
import { emitSlotUpdate } from "../services/slot-events.service";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import {
  normalizeConsultationMode,
  resolveConfirmedMeetingLink,
} from "../utils/meeting";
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

interface PopulatedSlot {
  _id: mongoose.Types.ObjectId;
  mode?: "In-Person" | "Online";
}

const BD_PHONE_REGEX = /^\+880(?:0?1[3-9]\d{8})$/;

const normalizeBangladeshPhone = (raw: string): string | null => {
  const compact = raw.replace(/[\s-]/g, "").trim();
  if (!BD_PHONE_REGEX.test(compact)) {
    return null;
  }
  if (compact.startsWith("+88001")) {
    return `+880${compact.slice(5)}`;
  }
  return compact;
};

const validateMeetingLink = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
};

const resolveSlotMode = (
  explicitMode?: "In-Person" | "Offline" | "Online",
  slot?: PopulatedSlot | mongoose.Types.ObjectId | null
): "Online" | "Offline" | undefined => {
  if (explicitMode) {
    return normalizeConsultationMode(explicitMode);
  }
  if (slot && typeof slot === "object" && "mode" in slot && slot.mode) {
    return normalizeConsultationMode(slot.mode);
  }
  return undefined;
};

const resolveSlotId = (
  slot?: PopulatedSlot | mongoose.Types.ObjectId | null
): string | undefined => {
  if (!slot) return undefined;
  if (typeof slot === "object" && "_id" in slot) {
    return String(slot._id);
  }
  return String(slot);
};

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
  slot?: PopulatedSlot | mongoose.Types.ObjectId | null;
  date: Date;
  slotTime: string;
  consultationMode?: "In-Person" | "Offline" | "Online";
  contactPhone?: string;
  reason?: string;
  medicalHistory?: string;
  meetingLink?: string;
  status: string;
  attendance?: string;
  paymentStatus: string;
  transactionId?: string;
  consultationFee: number;
  holdExpiresAt?: Date;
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

  const slotId = resolveSlotId(doc.slot);
  const consultationMode = resolveSlotMode(doc.consultationMode, doc.slot);

  return {
    id: String(doc._id),
    patient: String(doc.patient),
    doctor: populatedDoctor,
    ...(slotId ? { slot: slotId } : {}),
    date: doc.date,
    slotTime: doc.slotTime,
    ...(consultationMode ? { consultationMode } : {}),
    ...(doc.contactPhone ? { contactPhone: doc.contactPhone } : {}),
    ...(doc.reason ? { reason: doc.reason } : {}),
    ...(doc.medicalHistory ? { medicalHistory: doc.medicalHistory } : {}),
    ...(doc.meetingLink ? { meetingLink: doc.meetingLink } : {}),
    status: doc.status,
    attendance: doc.attendance || "Not Marked",
    paymentStatus: doc.paymentStatus,
    ...(doc.transactionId ? { transactionId: doc.transactionId } : {}),
    consultationFee: doc.consultationFee,
    ...(doc.holdExpiresAt ? { holdExpiresAt: doc.holdExpiresAt } : {}),
    createdAt: doc.createdAt,
  };
};

const formatDoctorAppointment = (
  doc: {
    _id: mongoose.Types.ObjectId;
    patient: PopulatedPatient | mongoose.Types.ObjectId | null;
    doctor: mongoose.Types.ObjectId;
    slot?: PopulatedSlot | mongoose.Types.ObjectId | null;
    date: Date;
    slotTime: string;
    consultationMode?: "In-Person" | "Offline" | "Online";
    contactPhone?: string;
    reason?: string;
    medicalHistory?: string;
    meetingLink?: string;
    status: string;
    attendance?: string;
    paymentStatus: string;
    transactionId?: string;
    consultationFee: number;
    holdExpiresAt?: Date;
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

  const consultationMode = resolveSlotMode(doc.consultationMode, doc.slot);

  return {
    id: String(doc._id),
    doctor: String(doc.doctor),
    patient: populatedPatient,
    date: doc.date,
    slotTime: doc.slotTime,
    ...(consultationMode ? { consultationMode } : {}),
    ...(doc.contactPhone ? { contactPhone: doc.contactPhone } : {}),
    ...(doc.reason ? { reason: doc.reason } : {}),
    ...(doc.medicalHistory ? { medicalHistory: doc.medicalHistory } : {}),
    ...(doc.meetingLink ? { meetingLink: doc.meetingLink } : {}),
    status: doc.status,
    attendance: doc.attendance || "Not Marked",
    paymentStatus: doc.paymentStatus,
    ...(doc.transactionId ? { transactionId: doc.transactionId } : {}),
    consultationFee: doc.consultationFee,
    ...(doc.holdExpiresAt ? { holdExpiresAt: doc.holdExpiresAt } : {}),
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
      filter.status = { $in: ["Pending", "Confirmed", "In-Progress"] };
    } else if (statusParam === "completed") {
      filter.status = "Completed";
    } else if (statusParam === "cancelled") {
      filter.status = "Cancelled";
    } else if (statusParam === "pending") {
      filter.status = "Pending";
    } else if (statusParam === "confirmed") {
      filter.status = "Confirmed";
    } else if (statusParam === "in-progress" || statusParam === "in_progress") {
      filter.status = "In-Progress";
    }

    const [appointments, totalItems] = await Promise.all([
      Appointment.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("doctor", DOCTOR_PUBLIC_SELECT)
        .populate("slot", "mode"),
      Appointment.countDocuments(filter),
    ]);

    const apptIds = appointments.map((a) => a._id);
    const [existingReviews, mfsTransactions] =
      apptIds.length > 0
        ? await Promise.all([
            Review.find({
              patient: req.user._id,
              appointment: { $in: apptIds },
            }).select("appointment"),
            Transaction.find({
              patient: req.user._id,
              appointment: { $in: apptIds },
              gateway: { $in: ["bkash", "nagad", "rocket"] },
            })
              .sort({ createdAt: -1 })
              .select(
                "appointment gateway mfsTransactionId mfsSenderNumber mfsStatus mfsRejectReason createdAt"
              )
              .lean(),
          ])
        : [[], []];
    const reviewedSet = new Set(existingReviews.map((r) => String(r.appointment)));
    const latestMfsMap = new Map<
      string,
      {
        id: string;
        gateway: "bkash" | "nagad" | "rocket";
        mfsTransactionId?: string;
        mfsSenderNumber?: string;
        mfsStatus?: "pending" | "verified" | "rejected";
        mfsRejectReason?: string;
        createdAt: Date;
      }
    >();
    for (const tx of mfsTransactions) {
      const key = tx.appointment ? String(tx.appointment) : "";
      if (
        key &&
        !latestMfsMap.has(key) &&
        (tx.gateway === "bkash" ||
          tx.gateway === "nagad" ||
          tx.gateway === "rocket")
      ) {
        latestMfsMap.set(key, {
          id: String(tx._id),
          gateway: tx.gateway,
          ...(tx.mfsTransactionId
            ? { mfsTransactionId: tx.mfsTransactionId }
            : {}),
          ...(tx.mfsSenderNumber
            ? { mfsSenderNumber: tx.mfsSenderNumber }
            : {}),
          ...(tx.mfsStatus ? { mfsStatus: tx.mfsStatus } : {}),
          ...(tx.mfsRejectReason
            ? { mfsRejectReason: tx.mfsRejectReason }
            : {}),
          createdAt: tx.createdAt,
        });
      }
    }

    res.status(200).json(
      buildPaginatedResponse(
        appointments.map((item) => {
          const idKey = String(item._id);
          const latestMfs = latestMfsMap.get(idKey);
          return {
            ...formatAppointment(
              item as unknown as Parameters<typeof formatAppointment>[0]
            ),
            hasReviewed: reviewedSet.has(idKey),
            ...(latestMfs ? { latestMfsPayment: latestMfs } : {}),
          };
        }),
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
      emitSlotUpdate({
        doctorId: String(appointment.doctor),
        slotId: String(appointment.slot),
        action: "released",
        isBooked: false,
        date: appointment.date.toISOString().slice(0, 10),
      });
    }

    const doctorForEmail = await User.findById(appointment.doctor)
      .select("name email")
      .lean();
    const cancelDate = appointment.date.toISOString().slice(0, 10);
    await Promise.all([
      sendAppointmentCancelledEmail({
        to: req.user.email,
        recipientName: req.user.name,
        otherPartyName: doctorForEmail?.name || "Specialist",
        date: cancelDate,
        slotTime: appointment.slotTime,
      }),
      ...(doctorForEmail?.email
        ? [
            sendAppointmentCancelledEmail({
              to: doctorForEmail.email,
              recipientName: doctorForEmail.name || "Doctor",
              otherPartyName: req.user.name,
              date: cancelDate,
              slotTime: appointment.slotTime,
            }),
          ]
        : []),
    ]);

    await appointment.populate("doctor", DOCTOR_PUBLIC_SELECT);
    await appointment.populate("slot", "mode");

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
      filter.status = { $in: ["Pending", "Confirmed", "In-Progress"] };
    } else if (statusParam === "pending") {
      filter.status = "Pending";
    } else if (statusParam === "confirmed") {
      filter.status = "Confirmed";
    } else if (statusParam === "in-progress" || statusParam === "in_progress") {
      filter.status = "In-Progress";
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
        .populate("patient", PATIENT_PUBLIC_SELECT)
        .populate("slot", "mode"),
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
    ["status", "meetingLink"],
    ["patient", "doctor", "consultationFee"]
  );
  if (!statusGuard.ok) {
    sendError(res, 403, statusGuard.message);
    return;
  }

  const body = statusGuard.data;
  const nextStatus = typeof body.status === "string" ? body.status.trim() : "";
  const hasMeetingLinkField = body.meetingLink !== undefined;
  const rawMeetingLink =
    typeof body.meetingLink === "string" ? body.meetingLink.trim() : "";

  if (
    nextStatus &&
    nextStatus !== "Confirmed" &&
    nextStatus !== "In-Progress" &&
    nextStatus !== "Completed" &&
    nextStatus !== "Cancelled"
  ) {
    sendError(
      res,
      400,
      "Status must be 'Confirmed', 'In-Progress', 'Completed', or 'Cancelled'."
    );
    return;
  }

  const parsedNextStatus:
    | "Confirmed"
    | "In-Progress"
    | "Completed"
    | "Cancelled"
    | "" =
    nextStatus === "Confirmed" ||
    nextStatus === "In-Progress" ||
    nextStatus === "Completed" ||
    nextStatus === "Cancelled"
      ? nextStatus
      : "";

  if (!parsedNextStatus && !hasMeetingLinkField) {
    sendError(res, 400, "Provide a valid status or meetingLink to update.");
    return;
  }

  let validatedMeetingLink: string | undefined;
  if (hasMeetingLinkField) {
    if (typeof body.meetingLink !== "string") {
      sendError(res, 400, "Meeting link must be a valid HTTPS URL.");
      return;
    }
    const parsedLink = validateMeetingLink(rawMeetingLink);
    if (parsedLink === null) {
      sendError(
        res,
        400,
        "Please provide a valid HTTPS meeting link (e.g. https://meet.google.com/xxx-xxxx-xxx)."
      );
      return;
    }
    validatedMeetingLink = parsedLink;
  }

  try {
    const appointment = await Appointment.findById(id).populate("slot", "mode");

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (
      req.user.role !== "admin" &&
      String(appointment.doctor) !== String(req.user._id)
    ) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (appointment.status === "Cancelled") {
      sendError(res, 400, "Cancelled appointments cannot be updated.");
      return;
    }

    const effectiveMode = resolveSlotMode(
      appointment.consultationMode,
      appointment.slot as unknown as PopulatedSlot | mongoose.Types.ObjectId | null
    );

    if (hasMeetingLinkField && validatedMeetingLink) {
      if (effectiveMode !== "Online") {
        sendError(
          res,
          400,
          "Meeting links can only be added to Online consultations."
        );
        return;
      }
      appointment.meetingLink = validatedMeetingLink;
    } else if (hasMeetingLinkField && validatedMeetingLink === "") {
      appointment.meetingLink = undefined;
    }

    const previousStatus = appointment.status;
    if (parsedNextStatus && parsedNextStatus !== previousStatus) {
      if (parsedNextStatus === "Cancelled") {
        if (previousStatus === "Completed") {
          sendError(
            res,
            400,
            "Completed appointments cannot be cancelled."
          );
          return;
        }
      } else {
        const VALID_NEXT: Record<string, string> = {
          Pending: "Confirmed",
          Confirmed: "In-Progress",
          "In-Progress": "Completed",
        };
        if (VALID_NEXT[previousStatus] !== parsedNextStatus) {
          sendError(
            res,
            400,
            `Invalid status transition from '${previousStatus}' to '${parsedNextStatus}'. Allowed flow: Pending -> Confirmed -> In-Progress -> Completed.`
          );
          return;
        }
        if (
          parsedNextStatus === "Confirmed" &&
          appointment.paymentStatus !== "Paid"
        ) {
          sendError(
            res,
            400,
            "Appointment must be paid before it can be confirmed."
          );
          return;
        }
      }
      appointment.status = parsedNextStatus;
      if (parsedNextStatus === "Confirmed") {
        appointment.meetingLink = resolveConfirmedMeetingLink(
          effectiveMode,
          String(appointment._id),
          appointment.meetingLink
        );
      }
    }

    const patientRecipientId = appointment.patient;
    await appointment.save();

    if (parsedNextStatus === "Cancelled" && appointment.slot) {
      const slotIdToRelease =
        typeof appointment.slot === "object" && "_id" in appointment.slot
          ? appointment.slot._id
          : appointment.slot;
      await Slot.updateOne(
        { _id: slotIdToRelease },
        { $set: { isBooked: false } }
      );
      emitSlotUpdate({
        doctorId: String(appointment.doctor),
        slotId: String(slotIdToRelease),
        action: "released",
        isBooked: false,
        date: appointment.date.toISOString().slice(0, 10),
      });
    }

    await appointment.populate("patient", PATIENT_PUBLIC_SELECT);

    const dateLabel = appointment.date.toISOString().slice(0, 10);
    if (parsedNextStatus && parsedNextStatus !== previousStatus) {
      const [patientEmailDoc, doctorEmailDoc] = await Promise.all([
        User.findById(patientRecipientId).select("name email").lean(),
        User.findById(appointment.doctor)
          .select("name email clinic location")
          .lean(),
      ]);

      if (parsedNextStatus === "Confirmed" && patientEmailDoc?.email) {
        await sendBookingConfirmedEmail({
          to: patientEmailDoc.email,
          patientName: patientEmailDoc.name || "Patient",
          doctorName: doctorEmailDoc?.name || req.user.name,
          date: dateLabel,
          slotTime: appointment.slotTime,
          mode: effectiveMode || "Offline",
          meetingLink: appointment.meetingLink,
          clinic:
            [doctorEmailDoc?.clinic, doctorEmailDoc?.location]
              .filter(Boolean)
              .join(", ") || "...",
        });
      } else if (parsedNextStatus === "Cancelled") {
        await Promise.all([
          ...(patientEmailDoc?.email
            ? [
                sendAppointmentCancelledEmail({
                  to: patientEmailDoc.email,
                  recipientName: patientEmailDoc.name || "Patient",
                  otherPartyName: doctorEmailDoc?.name || req.user.name,
                  date: dateLabel,
                  slotTime: appointment.slotTime,
                }),
              ]
            : []),
          ...(doctorEmailDoc?.email
            ? [
                sendAppointmentCancelledEmail({
                  to: doctorEmailDoc.email,
                  recipientName: doctorEmailDoc.name || "Doctor",
                  otherPartyName: patientEmailDoc?.name || "Patient",
                  date: dateLabel,
                  slotTime: appointment.slotTime,
                }),
              ]
            : []),
        ]);
      }
      const notifTitle =
        parsedNextStatus === "Confirmed"
          ? "Appointment Confirmed"
          : parsedNextStatus === "In-Progress"
            ? "Consultation Started"
            : parsedNextStatus === "Completed"
              ? "Appointment Completed"
              : "Appointment Cancelled";
      const notifMessage =
        parsedNextStatus === "Confirmed"
          ? `Dr. ${req.user.name} confirmed your appointment on ${dateLabel} at ${appointment.slotTime}.`
          : parsedNextStatus === "In-Progress"
            ? `Dr. ${req.user.name} has started your consultation for ${dateLabel} at ${appointment.slotTime}.`
            : parsedNextStatus === "Completed"
              ? `Dr. ${req.user.name} marked your consultation on ${dateLabel} as completed.`
              : `Dr. ${req.user.name} cancelled your appointment on ${dateLabel} at ${appointment.slotTime}.`;

      await createNotification({
        recipient: patientRecipientId,
        type: "appointment_updated",
        title: notifTitle,
        message: notifMessage,
        link: "/dashboard/patient/appointments",
      });
    } else if (hasMeetingLinkField && validatedMeetingLink) {
      await createNotification({
        recipient: patientRecipientId,
        type: "appointment_updated",
        title: "Google Meet Link Shared",
        message: `Dr. ${req.user.name} added the video consultation link for ${dateLabel} at ${appointment.slotTime}.`,
        link: "/dashboard/patient/appointments",
      });
    }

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

export const updateAppointmentAttendance = async (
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

  const guard = validateAllowedBody(req.body, ["attendance"]);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const nextAttendance =
    typeof guard.data.attendance === "string"
      ? guard.data.attendance.trim()
      : "";

  if (nextAttendance !== "Present" && nextAttendance !== "Absent") {
    sendError(
      res,
      400,
      "Attendance must be either 'Present' or 'Absent'.",
      "VALIDATION_ERROR"
    );
    return;
  }

  try {
    const appointment = await Appointment.findById(id).populate("slot", "mode");

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (String(appointment.doctor) !== String(req.user._id)) {
      sendError(
        res,
        403,
        "Only the assigned specialist can mark patient attendance."
      );
      return;
    }

    appointment.attendance = nextAttendance;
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
    sendError(res, 500, "Failed to update patient attendance.");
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
    [
      "doctorId",
      "date",
      "slotId",
      "slotTime",
      "contactPhone",
      "reason",
      "medicalHistory",
    ],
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
  const rawContactPhone =
    typeof body.contactPhone === "string" ? body.contactPhone.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const medicalHistory =
    typeof body.medicalHistory === "string" ? body.medicalHistory.trim() : "";
  const dateInput = normalizeDateToUtcMidnight(body.date);

  if (!doctorId || !mongoose.Types.ObjectId.isValid(doctorId)) {
    sendError(res, 400, "Please provide a valid specialist ID.");
    return;
  }

  if (!slotId && !slotTimeRaw) {
    sendError(res, 400, "Please select a consultation slot.");
    return;
  }

  const normalizedPhone = normalizeBangladeshPhone(rawContactPhone);
  if (!normalizedPhone) {
    sendError(
      res,
      400,
      "Please enter a valid Bangladeshi contact phone starting with +880 (e.g. +8801712345678).",
      "VALIDATION_ERROR"
    );
    return;
  }

  if (!reason || reason.length < 3) {
    sendError(
      res,
      400,
      "Please provide a reason for your visit (at least 3 characters).",
      "VALIDATION_ERROR"
    );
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
        consultationMode: normalizeConsultationMode(reservedSlot.mode),
        contactPhone: normalizedPhone,
        reason,
        ...(medicalHistory ? { medicalHistory } : {}),
        status: "Pending",
        paymentStatus: "Unpaid",
        consultationFee,
        holdExpiresAt,
        createdAt,
      });

      emitSlotUpdate({
        doctorId: String(doctor._id),
        slotId: String(reservedSlot._id),
        action: "booked",
        isBooked: true,
        date: reservedSlot.date.toISOString().slice(0, 10),
      });

      await appointment.populate("doctor", DOCTOR_PUBLIC_SELECT);
    await appointment.populate("slot", "mode");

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
    const appointment = await Appointment.findById(id)
      .populate("doctor", DOCTOR_PUBLIC_SELECT)
      .populate("slot", "mode");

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
