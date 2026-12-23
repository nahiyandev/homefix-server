import type { Response } from "express";
import mongoose from "mongoose";
import {
  Booking,
  PENDING_HOLD_DURATION_MS,
  type IBookingServicePackage,
} from "../models/Booking.model";
import { ServicePackage } from "../models/package.model";
import { Review } from "../models/review.model";
import { Slot } from "../models/slot.model";
import { Transaction } from "../models/transaction.model";
import { User } from "../models/user.model";
import {
  sendBookingCancelledEmail,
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

const Provider_PUBLIC_SELECT =
  "name category clinic consultationFee location profileImage isVerified";

const Customer_PUBLIC_SELECT = "name phone profileImage";

interface PopulatedProvider {
  _id: mongoose.Types.ObjectId;
  name: string;
  category?: string;
  clinic?: string;
  consultationFee?: number;
  location?: string;
  profileImage?: string;
  isVerified?: boolean;
}

interface PopulatedCustomer {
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

const formatServicePackage = (pkg?: IBookingServicePackage) =>
  pkg
    ? {
        ...(pkg.packageId ? { packageId: String(pkg.packageId) } : {}),
        name: pkg.name,
        price: pkg.price,
        includedItems: Array.isArray(pkg.includedItems) ? pkg.includedItems : [],
      }
    : undefined;

const formatBooking = (doc: {
  _id: mongoose.Types.ObjectId;
  Customer: mongoose.Types.ObjectId;
  Provider: PopulatedProvider | mongoose.Types.ObjectId | null;
  slot?: PopulatedSlot | mongoose.Types.ObjectId | null;
  servicePackage?: IBookingServicePackage;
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
  const populatedProvider =
    doc.Provider && typeof doc.Provider === "object" && "name" in doc.Provider
      ? {
          id: String(doc.Provider._id),
          name: doc.Provider.name,
          ...(doc.Provider.category ? { category: doc.Provider.category } : {}),
          ...(doc.Provider.clinic ? { clinic: doc.Provider.clinic } : {}),
          ...(typeof doc.Provider.consultationFee === "number"
            ? { consultationFee: doc.Provider.consultationFee }
            : {}),
          ...(doc.Provider.location ? { location: doc.Provider.location } : {}),
          ...(doc.Provider.profileImage
            ? { profileImage: doc.Provider.profileImage }
            : {}),
          isVerified: Boolean(doc.Provider.isVerified),
        }
      : null;

  const slotId = resolveSlotId(doc.slot);
  const consultationMode = resolveSlotMode(doc.consultationMode, doc.slot);
  const servicePackage = formatServicePackage(doc.servicePackage);

  return {
    id: String(doc._id),
    Customer: String(doc.Customer),
    Provider: populatedProvider,
    ...(slotId ? { slot: slotId } : {}),
    ...(servicePackage ? { servicePackage } : {}),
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

const formatProviderBooking = (
  doc: {
    _id: mongoose.Types.ObjectId;
    Customer: PopulatedCustomer | mongoose.Types.ObjectId | null;
    Provider: mongoose.Types.ObjectId;
    slot?: PopulatedSlot | mongoose.Types.ObjectId | null;
    servicePackage?: IBookingServicePackage;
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
  }
) => {
  const populatedCustomer =
    doc.Customer && typeof doc.Customer === "object" && "name" in doc.Customer
      ? {
          id: String(doc.Customer._id),
          name: doc.Customer.name,
          ...(doc.Customer.phone ? { phone: doc.Customer.phone } : {}),
          ...(doc.Customer.profileImage
            ? { profileImage: doc.Customer.profileImage }
            : {}),
        }
      : null;

  const consultationMode = resolveSlotMode(doc.consultationMode, doc.slot);
  const servicePackage = formatServicePackage(doc.servicePackage);

  return {
    id: String(doc._id),
    Provider: String(doc.Provider),
    Customer: populatedCustomer,
    ...(servicePackage ? { servicePackage } : {}),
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

export const getMyBookings = async (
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
      Customer: req.user._id,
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

    const [Bookings, totalItems] = await Promise.all([
      Booking.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("Provider", Provider_PUBLIC_SELECT)
        .populate("slot", "mode"),
      Booking.countDocuments(filter),
    ]);

    const apptIds = Bookings.map((a) => a._id);
    const [existingReviews, mfsTransactions] =
      apptIds.length > 0
        ? await Promise.all([
            Review.find({
              Customer: req.user._id,
              Booking: { $in: apptIds },
            }).select("Booking"),
            Transaction.find({
              Customer: req.user._id,
              Booking: { $in: apptIds },
              gateway: { $in: ["bkash", "nagad", "rocket"] },
            })
              .sort({ createdAt: -1 })
              .select(
                "Booking gateway mfsTransactionId mfsSenderNumber mfsStatus mfsRejectReason createdAt"
              )
              .lean(),
          ])
        : [[], []];
    const reviewedSet = new Set(existingReviews.map((r) => String(r.Booking)));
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
      const key = tx.Booking ? String(tx.Booking) : "";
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
        Bookings.map((item) => {
          const idKey = String(item._id);
          const latestMfs = latestMfsMap.get(idKey);
          return {
            ...formatBooking(
              item as unknown as Parameters<typeof formatBooking>[0]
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
    sendError(res, 500, "Failed to load Bookings.");
  }
};

export const cancelMyBooking = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Booking not found.");
    return;
  }

  try {
    const booking = await Booking.findById(id);

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (String(booking.Customer) !== String(req.user._id)) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (
      booking.status !== "Pending" &&
      booking.status !== "Confirmed"
    ) {
      sendError(res, 400, `Cannot cancel a booking that is already ${booking.status}.`);
      return;
    }

    booking.status = "Cancelled";
    await booking.save();

    if (booking.slot) {
      await Slot.updateOne(
        { _id: booking.slot },
        { $set: { isBooked: false } }
      );
      emitSlotUpdate({
        ProviderId: String(booking.Provider),
        slotId: String(booking.slot),
        action: "released",
        isBooked: false,
        date: booking.date.toISOString().slice(0, 10),
      });
    }

    const ProviderForEmail = await User.findById(booking.Provider)
      .select("name email")
      .lean();
    const cancelDate = booking.date.toISOString().slice(0, 10);
    await Promise.all([
      sendBookingCancelledEmail({
        to: req.user.email,
        recipientName: req.user.name,
        otherPartyName: ProviderForEmail?.name || "Service Provider",
        date: cancelDate,
        slotTime: booking.slotTime,
      }),
      ...(ProviderForEmail?.email
        ? [
            sendBookingCancelledEmail({
              to: ProviderForEmail.email,
              recipientName: ProviderForEmail.name || "Provider",
              otherPartyName: req.user.name,
              date: cancelDate,
              slotTime: booking.slotTime,
            }),
          ]
        : []),
    ]);

    await booking.populate("Provider", Provider_PUBLIC_SELECT);
    await booking.populate("slot", "mode");

    res.status(200).json({
      status: "ok",
      Booking: formatBooking(
        booking as unknown as Parameters<typeof formatBooking>[0]
      ),
    });
  } catch {
    sendError(res, 500, "Failed to cancel Booking.");
  }
};

export const getProviderBookings = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    await releaseExpiredHolds({
      ProviderId: req.user._id as mongoose.Types.ObjectId,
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
      Provider: req.user._id,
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

    const [Bookings, totalItems] = await Promise.all([
      Booking.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(pageSize)
        .populate("Customer", Customer_PUBLIC_SELECT)
        .populate("slot", "mode"),
      Booking.countDocuments(filter),
    ]);

    res.status(200).json(
      buildPaginatedResponse(
        Bookings.map((item) =>
          formatProviderBooking(
            item as unknown as Parameters<typeof formatProviderBooking>[0]
          )
        ),
        page,
        pageSize,
        totalItems
      )
    );
  } catch {
    sendError(res, 500, "Failed to load Customer Bookings.");
  }
};

export const updateBookingStatus = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Booking not found.");
    return;
  }

  const statusGuard = validateAllowedBody(
    req.body,
    ["status", "meetingLink"],
    ["Customer", "Provider", "consultationFee"]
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
    const booking = await Booking.findById(id).populate("slot", "mode");

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (
      req.user.role !== "admin" &&
      String(booking.Provider) !== String(req.user._id)
    ) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (booking.status === "Cancelled") {
      sendError(res, 400, "Cancelled bookings cannot be updated.");
      return;
    }

    const effectiveMode = resolveSlotMode(
      booking.consultationMode,
      booking.slot as unknown as PopulatedSlot | mongoose.Types.ObjectId | null
    );

    if (hasMeetingLinkField && validatedMeetingLink) {
      if (effectiveMode !== "Online") {
        sendError(
          res,
          400,
          "Meeting links can only be added to Online sessions."
        );
        return;
      }
      booking.meetingLink = validatedMeetingLink;
    } else if (hasMeetingLinkField && validatedMeetingLink === "") {
      booking.meetingLink = undefined;
    }

    const previousStatus = booking.status;
    if (parsedNextStatus && parsedNextStatus !== previousStatus) {
      if (parsedNextStatus === "Cancelled") {
        if (previousStatus === "Completed") {
          sendError(
            res,
            400,
            "Completed bookings cannot be cancelled."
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
          booking.paymentStatus !== "Paid"
        ) {
          sendError(
            res,
            400,
            "Booking must be paid before it can be confirmed."
          );
          return;
        }
      }
      booking.status = parsedNextStatus;
      if (parsedNextStatus === "Confirmed") {
        booking.meetingLink = resolveConfirmedMeetingLink(
          effectiveMode,
          String(booking._id),
          booking.meetingLink
        );
      }
    }

    const CustomerRecipientId = booking.Customer;
    await booking.save();

    if (parsedNextStatus === "Cancelled" && booking.slot) {
      const slotIdToRelease =
        typeof booking.slot === "object" && "_id" in booking.slot
          ? booking.slot._id
          : booking.slot;
      await Slot.updateOne(
        { _id: slotIdToRelease },
        { $set: { isBooked: false } }
      );
      emitSlotUpdate({
        ProviderId: String(booking.Provider),
        slotId: String(slotIdToRelease),
        action: "released",
        isBooked: false,
        date: booking.date.toISOString().slice(0, 10),
      });
    }

    await booking.populate("Customer", Customer_PUBLIC_SELECT);

    const dateLabel = booking.date.toISOString().slice(0, 10);
    if (parsedNextStatus && parsedNextStatus !== previousStatus) {
      const [CustomerEmailDoc, ProviderEmailDoc] = await Promise.all([
        User.findById(CustomerRecipientId).select("name email").lean(),
        User.findById(booking.Provider)
          .select("name email clinic location")
          .lean(),
      ]);

      if (parsedNextStatus === "Confirmed" && CustomerEmailDoc?.email) {
        await sendBookingConfirmedEmail({
          to: CustomerEmailDoc.email,
          CustomerName: CustomerEmailDoc.name || "Customer",
          ProviderName: ProviderEmailDoc?.name || req.user.name,
          date: dateLabel,
          slotTime: booking.slotTime,
          mode: effectiveMode || "Offline",
          meetingLink: booking.meetingLink,
          clinic:
            [ProviderEmailDoc?.clinic, ProviderEmailDoc?.location]
              .filter(Boolean)
              .join(", ") || "...",
        });
      } else if (parsedNextStatus === "Cancelled") {
        await Promise.all([
          ...(CustomerEmailDoc?.email
            ? [
                sendBookingCancelledEmail({
                  to: CustomerEmailDoc.email,
                  recipientName: CustomerEmailDoc.name || "Customer",
                  otherPartyName: ProviderEmailDoc?.name || req.user.name,
                  date: dateLabel,
                  slotTime: booking.slotTime,
                }),
              ]
            : []),
          ...(ProviderEmailDoc?.email
            ? [
                sendBookingCancelledEmail({
                  to: ProviderEmailDoc.email,
                  recipientName: ProviderEmailDoc.name || "Provider",
                  otherPartyName: CustomerEmailDoc?.name || "Customer",
                  date: dateLabel,
                  slotTime: booking.slotTime,
                }),
              ]
            : []),
        ]);
      }
      const notifTitle =
        parsedNextStatus === "Confirmed"
          ? "Booking Confirmed"
          : parsedNextStatus === "In-Progress"
            ? "Service Started"
            : parsedNextStatus === "Completed"
              ? "Booking Completed"
              : "Booking Cancelled";
      const notifMessage =
        parsedNextStatus === "Confirmed"
          ? `${req.user.name} confirmed your booking on ${dateLabel} at ${booking.slotTime}.`
          : parsedNextStatus === "In-Progress"
            ? `${req.user.name} has started your service on ${dateLabel} at ${booking.slotTime}.`
            : parsedNextStatus === "Completed"
              ? `${req.user.name} marked your service on ${dateLabel} as completed.`
              : `${req.user.name} cancelled your booking on ${dateLabel} at ${booking.slotTime}.`;

      await createNotification({
        recipient: CustomerRecipientId,
        type: "Booking_updated",
        title: notifTitle,
        message: notifMessage,
        link: "/dashboard/customer/bookings",
      });
    } else if (hasMeetingLinkField && validatedMeetingLink) {
      await createNotification({
        recipient: CustomerRecipientId,
        type: "Booking_updated",
        title: "Meeting Link Shared",
        message: `${req.user.name} added the video link for ${dateLabel} at ${booking.slotTime}.`,
        link: "/dashboard/customer/bookings",
      });
    }

    res.status(200).json({
      status: "ok",
      Booking: formatProviderBooking(
        booking as unknown as Parameters<typeof formatProviderBooking>[0]
      ),
    });
  } catch {
    sendError(res, 500, "Failed to update Booking status.");
  }
};

export const updateBookingAttendance = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Booking not found.");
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
    const booking = await Booking.findById(id).populate("slot", "mode");

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (String(booking.Provider) !== String(req.user._id)) {
      sendError(
        res,
        403,
        "Only the assigned provider can mark customer attendance."
      );
      return;
    }

    booking.attendance = nextAttendance;
    await booking.save();
    await booking.populate("Customer", Customer_PUBLIC_SELECT);

    res.status(200).json({
      status: "ok",
      Booking: formatProviderBooking(
        booking as unknown as Parameters<typeof formatProviderBooking>[0]
      ),
    });
  } catch {
    sendError(res, 500, "Failed to update customer attendance.");
  }
};

export const createBooking = async (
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
      "ProviderId",
      "date",
      "slotId",
      "slotTime",
      "packageId",
      "contactPhone",
      "reason",
      "medicalHistory",
    ],
    ["Customer", "consultationFee"]
  );
  if (!createGuard.ok) {
    sendError(res, 403, createGuard.message);
    return;
  }

  const body = createGuard.data;
  const ProviderId =
    typeof body.ProviderId === "string" ? body.ProviderId.trim() : "";
  const slotId = typeof body.slotId === "string" ? body.slotId.trim() : "";
  const packageId =
    typeof body.packageId === "string" ? body.packageId.trim() : "";
  const slotTimeRaw =
    typeof body.slotTime === "string" ? body.slotTime.trim() : "";
  const rawContactPhone =
    typeof body.contactPhone === "string" ? body.contactPhone.trim() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const medicalHistory =
    typeof body.medicalHistory === "string" ? body.medicalHistory.trim() : "";
  const dateInput = normalizeDateToUtcMidnight(body.date);

  if (!ProviderId || !mongoose.Types.ObjectId.isValid(ProviderId)) {
    sendError(res, 400, "Please provide a valid provider ID.");
    return;
  }

  if (!slotId && !slotTimeRaw) {
    sendError(res, 400, "Please select a booking slot.");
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
    // 1. Verify Provider exists, is verified, and is not suspended
    const Provider = await User.findOne({
      _id: ProviderId,
      role: "operator",
      isVerified: true,
      isSuspended: { $ne: true },
    });

    if (!Provider) {
      sendError(res, 400, "Selected provider is not available for booking.");
      return;
    }

    // 1b. If a service package was chosen, verify it belongs to this provider and is active
    let selectedServicePackage: IBookingServicePackage | undefined;
    if (packageId) {
      if (!mongoose.Types.ObjectId.isValid(packageId)) {
        sendError(res, 400, "Selected service package is invalid.");
        return;
      }

      const pkg = await ServicePackage.findOne({
        _id: packageId,
        Provider: Provider._id,
        isActive: true,
      });

      if (!pkg) {
        sendError(
          res,
          404,
          "Selected service package was not found for this provider."
        );
        return;
      }

      selectedServicePackage = {
        packageId: pkg._id as mongoose.Types.ObjectId,
        name: pkg.name,
        price: pkg.price,
        includedItems: pkg.includedItems,
      };
    }

    // 2. Locate the slot belonging to that Provider
    let targetSlotId: mongoose.Types.ObjectId | null = null;

    if (slotId) {
      if (!mongoose.Types.ObjectId.isValid(slotId)) {
        sendError(res, 404, "Selected slot was not found.");
        return;
      }

      const existingSlot = await Slot.findOne({
        _id: slotId,
        Provider: Provider._id,
      });

      if (!existingSlot) {
        sendError(res, 404, "Selected slot does not belong to this provider.");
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
        Provider: Provider._id,
        date: { $gte: start, $lt: end },
        startTime: slotTimeRaw,
      });

      if (!existingSlot) {
        sendError(res, 404, "No matching slot found for this provider on that date.");
        return;
      }

      targetSlotId = existingSlot._id as mongoose.Types.ObjectId;
    }

    // 2b. Release any expired 30-minute pending hold on this slot before reserving
    await releaseExpiredHolds({
      ProviderId: Provider._id as mongoose.Types.ObjectId,
      slotId: targetSlotId,
    });

    // 3. Atomic slot reservation — prevents race conditions when two Customers click simultaneously
    const reservedSlot = await Slot.findOneAndUpdate(
      {
        _id: targetSlotId,
        Provider: Provider._id,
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

    // 4. Also verify no Confirmed Booking already occupies this Provider + date + slot
    const existingConfirmed = await Booking.exists({
      Provider: Provider._id,
      date: reservedSlot.date,
      slot: reservedSlot._id,
      status: "Confirmed",
    });

    if (existingConfirmed) {
      sendError(res, 409, "This slot is already booked, please choose another", "SLOT_ALREADY_BOOKED");
      return;
    }

    const consultationFee = selectedServicePackage
      ? selectedServicePackage.price
      : typeof reservedSlot.fee === "number" && reservedSlot.fee > 0
        ? reservedSlot.fee
        : (Provider.consultationFee ?? 0);

    try {
      const createdAt = new Date();
      const holdExpiresAt = new Date(
        createdAt.getTime() + PENDING_HOLD_DURATION_MS
      );

      const booking = await Booking.create({
        Customer: req.user._id,
        Provider: Provider._id,
        slot: reservedSlot._id,
        ...(selectedServicePackage
          ? { servicePackage: selectedServicePackage }
          : {}),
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
        ProviderId: String(Provider._id),
        slotId: String(reservedSlot._id),
        action: "booked",
        isBooked: true,
        date: reservedSlot.date.toISOString().slice(0, 10),
      });

      await booking.populate("Provider", Provider_PUBLIC_SELECT);
      await booking.populate("slot", "mode");

      const dateLabel = reservedSlot.date.toISOString().slice(0, 10);
      await createNotification({
        recipient: Provider._id as mongoose.Types.ObjectId,
        type: "booking_created",
        title: "New Booking Received",
        message: `${req.user.name} booked a service on ${dateLabel} at ${reservedSlot.startTime}.`,
        link: "/dashboard/operator/customers",
      });

      res.status(201).json({
        status: "ok",
        Booking: formatBooking(
          booking as unknown as Parameters<typeof formatBooking>[0]
        ),
        consultationFee,
      });
    } catch (createError) {
      // Roll back slot reservation if Booking creation fails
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
    sendError(res, 500, "Failed to create Booking.");
  }
};

export const getBookingById = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
  if (!mongoose.Types.ObjectId.isValid(id)) {
    sendError(res, 404, "Booking not found.");
    return;
  }

  try {
    const booking = await Booking.findById(id)
      .populate("Provider", Provider_PUBLIC_SELECT)
      .populate("slot", "mode");

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    const userId = String(req.user._id);
    const isOwner =
      String(booking.Customer) === userId ||
      String(
        booking.Provider &&
          typeof booking.Provider === "object" &&
          "_id" in booking.Provider
          ? booking.Provider._id
          : booking.Provider
      ) === userId ||
      req.user.role === "admin";

    if (!isOwner) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    res.status(200).json({
      status: "ok",
      Booking: formatBooking(
        booking as unknown as Parameters<typeof formatBooking>[0]
      ),
    });
  } catch {
    sendError(res, 500, "Failed to load Booking details.");
  }
};
