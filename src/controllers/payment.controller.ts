import type { Request, Response } from "express";
import mongoose from "mongoose";
import type Stripe from "stripe";
import { env } from "../config/env";
import {
  Appointment,
  PENDING_HOLD_DURATION_MS,
  type IAppointment,
} from "../models/appointment.model";
import { Slot } from "../models/slot.model";
import {
  Transaction,
  type ITransaction,
  type TransactionGateway,
} from "../models/transaction.model";
import { User } from "../models/user.model";
import {
  sendBookingConfirmedEmail,
  sendPaymentReceiptEmail,
} from "../services/email.service";
import {
  createNotification,
  notifyAdmins,
} from "../services/notification.service";
import {
  normalizeConsultationMode,
  resolveConfirmedMeetingLink,
} from "../utils/meeting";
import {
  initiateSslCommerzSession,
  validateSslCommerzPayment,
} from "../services/sslcommerz.service";
import {
  constructStripeWebhookEvent,
  initiateStripeCheckoutSession,
  retrieveStripeCardLast4,
  retrieveStripeCheckoutSession,
} from "../services/stripe.service";
import type { AuthenticatedRequest } from "../types/auth-request";
import { validateAllowedBody } from "../utils/field-guard";
import { sendError } from "../utils/http-error";

const readParam = (req: Request, key: string): string => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const fromBody = body[key];
  if (typeof fromBody === "string" && fromBody.trim()) {
    return fromBody.trim();
  }
  const fromQuery = req.query[key];
  if (typeof fromQuery === "string" && fromQuery.trim()) {
    return fromQuery.trim();
  }
  return "";
};

const findAppointmentForCallback = async (
  tranId: string,
  appointmentId: string
): Promise<IAppointment | null> => {
  if (tranId) {
    const byTran = await Appointment.findOne({ transactionId: tranId });
    if (byTran) return byTran;
  }

  if (appointmentId && mongoose.Types.ObjectId.isValid(appointmentId)) {
    return Appointment.findById(appointmentId);
  }

  return null;
};

const isDuplicateKeyError = (error: unknown): boolean => {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: number }).code === 11000
  );
};

const BD_MFS_SENDER_REGEX = /^01[3-9]\d{8}$/;

const resolveTransactionGateway = (
  tx: Pick<ITransaction, "gateway" | "method">
): TransactionGateway => {
  if (tx.gateway) return tx.gateway;
  const lower = (tx.method || "").trim().toLowerCase();
  if (lower === "stripe") return "stripe";
  if (lower === "bkash") return "bkash";
  if (lower === "nagad") return "nagad";
  if (lower === "rocket") return "rocket";
  return "sslcommerz";
};

const formatTransactionForClient = (tx: ITransaction) => ({
  id: String(tx._id),
  ...(tx.appointment ? { appointment: String(tx.appointment) } : {}),
  amount: tx.amount,
  method: tx.method,
  gateway: resolveTransactionGateway(tx),
  transactionId: tx.transactionId,
  ...(tx.cardLast4 ? { cardLast4: tx.cardLast4 } : {}),
  ...(tx.mfsTransactionId ? { mfsTransactionId: tx.mfsTransactionId } : {}),
  ...(tx.mfsSenderNumber ? { mfsSenderNumber: tx.mfsSenderNumber } : {}),
  ...(tx.mfsStatus ? { mfsStatus: tx.mfsStatus } : {}),
  ...(tx.mfsVerifiedAt ? { mfsVerifiedAt: tx.mfsVerifiedAt } : {}),
  ...(tx.mfsRejectReason ? { mfsRejectReason: tx.mfsRejectReason } : {}),
  status: tx.status,
  date: tx.createdAt,
  createdAt: tx.createdAt,
});

const upsertPaidTransaction = async (
  appointment: IAppointment,
  tranId: string,
  amount: number,
  method = "SSLCommerz",
  cardLast4?: string
): Promise<void> => {
  const effectiveTranId = appointment.transactionId || tranId;
  const normalizedMethod = method.trim().toLowerCase();
  const gateway: TransactionGateway =
    normalizedMethod === "stripe"
      ? "stripe"
      : normalizedMethod === "bkash"
        ? "bkash"
        : normalizedMethod === "nagad"
          ? "nagad"
          : "sslcommerz";
  try {
    const existing = await Transaction.findOneAndUpdate(
      { transactionId: effectiveTranId },
      {
        $setOnInsert: {
          patient: appointment.patient,
          doctor: appointment.doctor,
          appointment: appointment._id,
          amount: amount > 0 ? amount : appointment.consultationFee,
          method,
          gateway,
          transactionId: effectiveTranId,
          ...(cardLast4 ? { cardLast4 } : {}),
          status: "Paid",
        },
      },
      { upsert: true, new: true }
    );

    if (existing && cardLast4 && !existing.cardLast4) {
      existing.cardLast4 = cardLast4;
      await existing.save();
    }
  } catch (txError) {
    if (!isDuplicateKeyError(txError)) {
      throw txError;
    }
    // Concurrent callback/IPN/webhook already persisted this transaction record
  }
};

export const finalizeSuccessfulPayment = async (
  appointment: IAppointment,
  tranId: string,
  amount: number,
  method = "SSLCommerz",
  cardLast4?: string
): Promise<void> => {
  // Idempotent: if already Paid, ensure Transaction exists without duplicating
  if (appointment.paymentStatus === "Paid") {
    await upsertPaidTransaction(appointment, tranId, amount, method, cardLast4);
    return;
  }

  const resolvedMode = normalizeConsultationMode(appointment.consultationMode);
  appointment.status = "Confirmed";
  appointment.paymentStatus = "Paid";
  appointment.transactionId = appointment.transactionId || tranId;
  appointment.holdExpiresAt = undefined;
  appointment.meetingLink = resolveConfirmedMeetingLink(
    resolvedMode,
    String(appointment._id),
    appointment.meetingLink
  );

  try {
    await appointment.save();
  } catch (saveError) {
    if (!isDuplicateKeyError(saveError)) {
      throw saveError;
    }

    // Re-read appointment: if a concurrent callback/IPN/webhook already marked it Paid, treat as success
    const latest = await Appointment.findById(appointment._id);
    if (latest && latest.paymentStatus === "Paid") {
      await upsertPaidTransaction(latest, tranId, amount, method, cardLast4);
      return;
    }

    throw saveError;
  }

  if (appointment.slot) {
    await Slot.updateOne(
      { _id: appointment.slot },
      { $set: { isBooked: true } }
    );
  }

  await upsertPaidTransaction(appointment, tranId, amount, method, cardLast4);

  const effectiveAmount = amount > 0 ? amount : appointment.consultationFee;
  const dateLabel = appointment.date.toISOString().slice(0, 10);
  const [patientDoc, doctorDoc] = await Promise.all([
    User.findById(appointment.patient).select("name email").lean(),
    User.findById(appointment.doctor).select("name email clinic location").lean(),
  ]);
  const patientName = patientDoc?.name || "A patient";
  const doctorName = doctorDoc?.name || "Specialist";

  await Promise.all([
    createNotification({
      recipient: appointment.doctor,
      type: "payment_received",
      title: "Consultation Payment Received",
      message: `${patientName} paid BDT ${effectiveAmount.toLocaleString()} for ${dateLabel} at ${appointment.slotTime}.`,
      link: "/dashboard/operator/earnings",
    }),
    notifyAdmins({
      type: "payment_received",
      title: "New Platform Payment",
      message: `${patientName} paid BDT ${effectiveAmount.toLocaleString()} for ${doctorName} (${method}).`,
      link: "/dashboard/admin/transactions",
    }),
    ...(patientDoc?.email
      ? [
          sendPaymentReceiptEmail({
            to: patientDoc.email,
            patientName,
            amount: effectiveAmount,
            method,
            transactionId: appointment.transactionId || tranId,
            date: dateLabel,
          }),
          sendBookingConfirmedEmail({
            to: patientDoc.email,
            patientName,
            doctorName,
            date: dateLabel,
            slotTime: appointment.slotTime,
            mode: resolvedMode,
            meetingLink: appointment.meetingLink,
            clinic:
              [doctorDoc?.clinic, doctorDoc?.location]
                .filter(Boolean)
                .join(", ") || "...",
          }),
        ]
      : []),
  ]);
};

export const getMyPayments = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  try {
    const transactions = await Transaction.find({ patient: req.user._id }).sort(
      { createdAt: -1 }
    );

    res.status(200).json({
      status: "ok",
      transactions: transactions.map(formatTransactionForClient),
    });
  } catch {
    sendError(res, 500, "Failed to load payment history.");
  }
};

export const initiatePayment = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const guard = validateAllowedBody(
    req.body,
    ["appointmentId", "gateway"],
    ["amount", "consultationFee", "patient", "doctor"]
  );
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const appointmentId =
    typeof body.appointmentId === "string" ? body.appointmentId.trim() : "";

  if (!appointmentId || !mongoose.Types.ObjectId.isValid(appointmentId)) {
    sendError(res, 400, "Please provide a valid appointmentId.");
    return;
  }

  const rawGateway =
    body.gateway === undefined
      ? "stripe"
      : typeof body.gateway === "string"
        ? body.gateway.trim().toLowerCase()
        : "";

  if (rawGateway !== "sslcommerz" && rawGateway !== "stripe") {
    sendError(
      res,
      400,
      "Invalid payment gateway. Allowed values: 'sslcommerz' or 'stripe'.",
      "VALIDATION_ERROR"
    );
    return;
  }

  try {
    const appointment = await Appointment.findById(appointmentId);

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (String(appointment.patient) !== String(req.user._id)) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (appointment.paymentStatus === "Paid") {
      sendError(res, 409, "This appointment has already been paid.", "BOOKING_NOT_PAYABLE");
      return;
    }

    if (
      appointment.status === "Cancelled" ||
      appointment.status === "Completed"
    ) {
      sendError(res, 409, `Cannot pay for a ${appointment.status.toLowerCase()} appointment.`, "BOOKING_NOT_PAYABLE");
      return;
    }

    // If retrying payment after a failed/cancelled attempt, re-reserve the slot atomically
    if (
      appointment.slot &&
      (appointment.paymentStatus === "Failed" ||
        appointment.paymentStatus === "Cancelled")
    ) {
      const reReserved = await Slot.findOneAndUpdate(
        { _id: appointment.slot, isBooked: false },
        { $set: { isBooked: true } },
        { new: true }
      );

      if (!reReserved) {
        sendError(res, 409, "This slot is already booked, please choose another", "SLOT_ALREADY_BOOKED");
        return;
      }
    }

    const doctor = await User.findById(appointment.doctor).select("name");

    // Stable transactionId across retries and multi-tab attempts while unpaid
    const existingTranId =
      typeof appointment.transactionId === "string"
        ? appointment.transactionId.trim()
        : "";
    const tranId =
      existingTranId ||
      `SC-${String(appointment._id).slice(-8).toUpperCase()}-${Date.now()}`;

    const needsReset =
      appointment.paymentStatus === "Failed" ||
      appointment.paymentStatus === "Cancelled";

    if (!existingTranId || needsReset) {
      appointment.transactionId = tranId;
      if (needsReset) {
        appointment.paymentStatus = "Unpaid";
      }
      await appointment.save();
    }

    const productName = `SafeCare Consultation - ${doctor?.name || "Specialist"}`;

    let gatewayUrl: string;
    if (rawGateway === "stripe") {
      const stripeSession = await initiateStripeCheckoutSession({
        transactionId: tranId,
        appointmentId: String(appointment._id),
        amount: appointment.consultationFee,
        productName,
        customerName: req.user.name,
        customerEmail: req.user.email,
      });
      gatewayUrl = stripeSession.gatewayUrl;
      appointment.stripeSessionId = stripeSession.sessionId;
      await appointment.save();
    } else {
      const sslSession = await initiateSslCommerzSession({
        transactionId: tranId,
        appointmentId: String(appointment._id),
        amount: appointment.consultationFee,
        productName,
        customerName: req.user.name,
        customerEmail: req.user.email,
        customerPhone: req.user.phone,
      });
      gatewayUrl = sslSession.gatewayUrl;
    }

    res.status(200).json({
      status: "ok",
      gateway: rawGateway,
      gatewayUrl,
      GatewayPageURL: gatewayUrl,
      transactionId: tranId,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to initiate payment session.";
    sendError(res, 502, message, "BAD_GATEWAY");
  }
};

export const handlePaymentSuccess = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readParam(req, "tran_id");
  const valId = readParam(req, "val_id");
  const appointmentId =
    readParam(req, "value_a") || readParam(req, "appointmentId");

  try {
    const appointment = await findAppointmentForCallback(tranId, appointmentId);

    if (!appointment || !valId) {
      res.redirect(
        302,
        `${env.clientUrl}/payment/fail?appointmentId=${encodeURIComponent(appointmentId)}&reason=missing_validation`
      );
      return;
    }

    const validation = await validateSslCommerzPayment(valId);

    if (
      !validation.valid ||
      (appointment.transactionId &&
        validation.tranId !== appointment.transactionId) ||
      validation.amount + 0.01 < appointment.consultationFee
    ) {
      res.redirect(
        302,
        `${env.clientUrl}/payment/fail?appointmentId=${encodeURIComponent(String(appointment._id))}&reason=validation_failed`
      );
      return;
    }

    await finalizeSuccessfulPayment(
      appointment,
      validation.tranId || tranId,
      validation.amount
    );

    res.redirect(
      302,
      `${env.clientUrl}/payment/success?appointmentId=${encodeURIComponent(String(appointment._id))}`
    );
  } catch {
    res.redirect(
      302,
      `${env.clientUrl}/payment/fail?appointmentId=${encodeURIComponent(appointmentId)}&reason=server_error`
    );
  }
};

export const handlePaymentFail = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readParam(req, "tran_id");
  const appointmentId =
    readParam(req, "value_a") || readParam(req, "appointmentId");

  try {
    const appointment = await findAppointmentForCallback(tranId, appointmentId);

    if (appointment && appointment.paymentStatus !== "Paid") {
      appointment.paymentStatus = "Failed";
      appointment.status = "Pending";
      await appointment.save();

      if (appointment.slot) {
        await Slot.updateOne(
          { _id: appointment.slot },
          { $set: { isBooked: false } }
        );
      }
    }

    const redirectId = appointment ? String(appointment._id) : appointmentId;
    res.redirect(
      302,
      `${env.clientUrl}/payment/fail?appointmentId=${encodeURIComponent(redirectId)}`
    );
  } catch {
    res.redirect(
      302,
      `${env.clientUrl}/payment/fail?appointmentId=${encodeURIComponent(appointmentId)}`
    );
  }
};

export const handlePaymentCancel = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readParam(req, "tran_id");
  const appointmentId =
    readParam(req, "value_a") || readParam(req, "appointmentId");

  try {
    const appointment = await findAppointmentForCallback(tranId, appointmentId);

    if (appointment && appointment.paymentStatus !== "Paid") {
      appointment.paymentStatus = "Cancelled";
      appointment.status = "Pending";
      await appointment.save();

      if (appointment.slot) {
        await Slot.updateOne(
          { _id: appointment.slot },
          { $set: { isBooked: false } }
        );
      }
    }

    const redirectId = appointment ? String(appointment._id) : appointmentId;
    res.redirect(
      302,
      `${env.clientUrl}/payment/cancel?appointmentId=${encodeURIComponent(redirectId)}`
    );
  } catch {
    res.redirect(
      302,
      `${env.clientUrl}/payment/cancel?appointmentId=${encodeURIComponent(appointmentId)}`
    );
  }
};

export const handlePaymentIpn = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readParam(req, "tran_id");
  const valId = readParam(req, "val_id");
  const appointmentId =
    readParam(req, "value_a") || readParam(req, "appointmentId");

  try {
    const appointment = await findAppointmentForCallback(tranId, appointmentId);

    if (!appointment) {
      sendError(res, 404, "Appointment not found for IPN.");
      return;
    }

    // Idempotent check: if already Paid, do nothing and return 200
    if (appointment.paymentStatus === "Paid") {
      res.status(200).json({
        status: "ok",
        message: "Payment already confirmed.",
      });
      return;
    }

    if (!valId) {
      sendError(res, 400, "Missing val_id for IPN validation.");
      return;
    }

    const validation = await validateSslCommerzPayment(valId);

    if (
      !validation.valid ||
      (appointment.transactionId &&
        validation.tranId !== appointment.transactionId) ||
      validation.amount + 0.01 < appointment.consultationFee
    ) {
      sendError(res, 400, "SSLCommerz payment validation failed.");
      return;
    }

    await finalizeSuccessfulPayment(
      appointment,
      validation.tranId || tranId,
      validation.amount
    );

    res.status(200).json({
      status: "ok",
      message: "IPN validated and payment confirmed.",
    });
  } catch {
    sendError(res, 500, "Failed to process payment IPN.");
  }
};

export const handleStripeWebhook = async (
  req: Request,
  res: Response
): Promise<void> => {
  const signatureHeader = req.headers["stripe-signature"];
  const signature =
    typeof signatureHeader === "string" ? signatureHeader.trim() : "";

  if (!signature || !Buffer.isBuffer(req.body)) {
    sendError(
      res,
      400,
      "Missing Stripe webhook signature or raw payload.",
      "VALIDATION_ERROR"
    );
    return;
  }

  let event: Stripe.Event;
  try {
    event = constructStripeWebhookEvent(req.body, signature);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Invalid Stripe webhook signature.";
    if (message.includes("not configured")) {
      sendError(res, 500, message, "INTERNAL_ERROR");
      return;
    }
    sendError(res, 400, "Invalid Stripe webhook signature.", "VALIDATION_ERROR");
    return;
  }

  if (event.type !== "checkout.session.completed") {
    res.status(200).json({ status: "ok", received: true });
    return;
  }

  const session = event.data.object as Stripe.Checkout.Session;

  if (session.payment_status !== "paid") {
    res.status(200).json({ status: "ok", received: true, ignored: true });
    return;
  }

  const tranId =
    (typeof session.metadata?.transactionId === "string"
      ? session.metadata.transactionId.trim()
      : "") ||
    (typeof session.client_reference_id === "string"
      ? session.client_reference_id.trim()
      : "");
  const appointmentId =
    typeof session.metadata?.appointmentId === "string"
      ? session.metadata.appointmentId.trim()
      : "";

  try {
    const appointment = await findAppointmentForCallback(tranId, appointmentId);

    if (!appointment) {
      sendError(res, 404, "Appointment not found for Stripe webhook.");
      return;
    }

    if (
      appointment.paymentStatus !== "Paid" &&
      (appointment.status === "Cancelled" || appointment.status === "Completed")
    ) {
      sendError(
        res,
        409,
        `Cannot mark a ${appointment.status.toLowerCase()} appointment as paid.`,
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    if (
      appointment.transactionId &&
      tranId &&
      tranId !== appointment.transactionId
    ) {
      sendError(
        res,
        400,
        "Stripe session transaction reference does not match appointment.",
        "VALIDATION_ERROR"
      );
      return;
    }

    const paidAmount =
      typeof session.amount_total === "number" && session.amount_total > 0
        ? session.amount_total / 100
        : appointment.consultationFee;

    if (paidAmount + 0.01 < appointment.consultationFee) {
      sendError(
        res,
        400,
        "Paid amount is less than the appointment consultation fee.",
        "VALIDATION_ERROR"
      );
      return;
    }

    const cardLast4 = await retrieveStripeCardLast4(session.payment_intent);

    await finalizeSuccessfulPayment(
      appointment,
      tranId || appointment.transactionId || "",
      paidAmount,
      "stripe",
      cardLast4
    );

    res.status(200).json({
      status: "ok",
      received: true,
      appointmentId: String(appointment._id),
      transactionId: appointment.transactionId || tranId,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      sendError(
        res,
        409,
        "This slot is already confirmed for another booking.",
        "SLOT_ALREADY_BOOKED"
      );
      return;
    }
    sendError(res, 500, "Failed to process Stripe webhook.");
  }
};

export const finalizeStripePayment = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const appointmentId =
    typeof req.params.appointmentId === "string"
      ? req.params.appointmentId.trim()
      : "";

  if (!appointmentId || !mongoose.Types.ObjectId.isValid(appointmentId)) {
    sendError(res, 400, "Please provide a valid appointmentId.", "VALIDATION_ERROR");
    return;
  }

  try {
    const appointment = await Appointment.findById(appointmentId);

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (String(appointment.patient) !== String(req.user._id)) {
      sendError(
        res,
        403,
        "You are not authorized to finalize payment for this appointment.",
        "FORBIDDEN"
      );
      return;
    }

    // Idempotent: already Paid appointments return immediately without creating duplicates
    if (appointment.paymentStatus === "Paid") {
      res.status(200).json({
        status: "ok",
        alreadyPaid: true,
        appointment: {
          id: String(appointment._id),
          status: appointment.status,
          paymentStatus: appointment.paymentStatus,
          ...(appointment.transactionId
            ? { transactionId: appointment.transactionId }
            : {}),
          ...(appointment.meetingLink
            ? { meetingLink: appointment.meetingLink }
            : {}),
        },
      });
      return;
    }

    if (
      appointment.status === "Cancelled" ||
      appointment.status === "Completed"
    ) {
      sendError(
        res,
        409,
        `Cannot finalize payment for a ${appointment.status.toLowerCase()} appointment.`,
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    const sessionId =
      typeof appointment.stripeSessionId === "string"
        ? appointment.stripeSessionId.trim()
        : "";

    if (!sessionId) {
      sendError(res, 409, "Payment not completed yet.", "CONFLICT");
      return;
    }

    // Never trust client claims — verify directly with Stripe API
    let session: Stripe.Checkout.Session;
    try {
      session = await retrieveStripeCheckoutSession(sessionId);
    } catch (stripeError) {
      const message =
        stripeError instanceof Error
          ? stripeError.message
          : "Unable to verify payment with Stripe.";
      if (message.includes("No such checkout.session")) {
        sendError(res, 409, "Payment not completed yet.", "CONFLICT");
        return;
      }
      sendError(res, 502, message, "BAD_GATEWAY");
      return;
    }

    if (session.payment_status !== "paid") {
      sendError(res, 409, "Payment not completed yet.", "CONFLICT");
      return;
    }

    const sessionAppointmentId =
      typeof session.metadata?.appointmentId === "string"
        ? session.metadata.appointmentId.trim()
        : "";
    if (sessionAppointmentId && sessionAppointmentId !== String(appointment._id)) {
      sendError(
        res,
        409,
        "Stripe session does not match this appointment.",
        "VALIDATION_ERROR"
      );
      return;
    }

    const tranId =
      (typeof session.metadata?.transactionId === "string"
        ? session.metadata.transactionId.trim()
        : "") ||
      (typeof session.client_reference_id === "string"
        ? session.client_reference_id.trim()
        : "") ||
      appointment.transactionId ||
      "";

    const paidAmount =
      typeof session.amount_total === "number" && session.amount_total > 0
        ? session.amount_total / 100
        : appointment.consultationFee;

    if (paidAmount + 0.01 < appointment.consultationFee) {
      sendError(
        res,
        409,
        "Payment not completed yet.",
        "CONFLICT"
      );
      return;
    }

    const cardLast4 = await retrieveStripeCardLast4(session.payment_intent);

    await finalizeSuccessfulPayment(
      appointment,
      tranId,
      paidAmount,
      "stripe",
      cardLast4
    );

    res.status(200).json({
      status: "ok",
      alreadyPaid: false,
      appointment: {
        id: String(appointment._id),
        status: appointment.status,
        paymentStatus: appointment.paymentStatus,
        ...(appointment.transactionId
          ? { transactionId: appointment.transactionId }
          : {}),
        ...(appointment.meetingLink
          ? { meetingLink: appointment.meetingLink }
          : {}),
      },
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      sendError(
        res,
        409,
        "This slot is already confirmed for another booking.",
        "SLOT_ALREADY_BOOKED"
      );
      return;
    }
    sendError(res, 500, "Failed to finalize Stripe payment.");
  }
};

export const initiateMfsPayment = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const guard = validateAllowedBody(
    req.body,
    ["appointmentId", "gateway", "trxId", "senderNumber"],
    ["amount", "consultationFee", "patient", "doctor"]
  );
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const appointmentId =
    typeof body.appointmentId === "string" ? body.appointmentId.trim() : "";
  const gateway =
    typeof body.gateway === "string" ? body.gateway.trim().toLowerCase() : "";
  const trxId = typeof body.trxId === "string" ? body.trxId.trim() : "";
  const rawSender =
    typeof body.senderNumber === "string" ? body.senderNumber : "";
  const senderNumber = rawSender.replace(/[\s-]/g, "").trim();

  if (!appointmentId || !mongoose.Types.ObjectId.isValid(appointmentId)) {
    sendError(res, 400, "Please provide a valid appointmentId.", "VALIDATION_ERROR");
    return;
  }

  if (gateway !== "bkash" && gateway !== "nagad" && gateway !== "rocket") {
    sendError(
      res,
      400,
      "Gateway must be 'bkash', 'nagad', or 'rocket'.",
      "VALIDATION_ERROR"
    );
    return;
  }

  if (!trxId || trxId.length < 4) {
    sendError(
      res,
      400,
      "Please enter a valid Transaction ID (TrxID).",
      "VALIDATION_ERROR"
    );
    return;
  }

  if (!BD_MFS_SENDER_REGEX.test(senderNumber)) {
    sendError(
      res,
      400,
      "Sender number must be a valid 11-digit Bangladeshi mobile number (01XXXXXXXXX).",
      "VALIDATION_ERROR"
    );
    return;
  }

  try {
    const appointment = await Appointment.findById(appointmentId);
    if (!appointment || String(appointment.patient) !== String(req.user._id)) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (appointment.paymentStatus === "Paid") {
      sendError(
        res,
        409,
        "This appointment has already been paid.",
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    if (
      appointment.status === "Cancelled" ||
      appointment.status === "Completed"
    ) {
      sendError(
        res,
        409,
        `Cannot submit payment for a ${appointment.status.toLowerCase()} appointment.`,
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    const methodLabel =
      gateway === "bkash"
        ? "bKash"
        : gateway === "nagad"
          ? "Nagad"
          : "Rocket";
    const internalTranId = `MFS-${gateway.toUpperCase()}-${String(appointment._id).slice(-6).toUpperCase()}-${Date.now()}`;
    const verifiedAt = new Date();

    const tx = await Transaction.create({
      patient: appointment.patient,
      doctor: appointment.doctor,
      appointment: appointment._id,
      amount: appointment.consultationFee,
      method: methodLabel,
      gateway,
      transactionId: internalTranId,
      mfsTransactionId: trxId,
      mfsSenderNumber: senderNumber,
      mfsStatus: "verified",
      mfsVerifiedAt: verifiedAt,
      status: "Paid",
    });

    const resolvedMode = normalizeConsultationMode(appointment.consultationMode);
    appointment.paymentStatus = "Paid";
    appointment.transactionId = tx.transactionId;
    appointment.holdExpiresAt = undefined;
    if (appointment.status === "Pending") {
      appointment.status = "Confirmed";
    }
    if (appointment.status === "Confirmed") {
      appointment.meetingLink = resolveConfirmedMeetingLink(
        resolvedMode,
        String(appointment._id),
        appointment.meetingLink
      );
    }
    await appointment.save();

    if (appointment.slot) {
      await Slot.findByIdAndUpdate(appointment.slot, {
        $set: { isBooked: true },
      });
    }

    const doctorInfo = await User.findById(appointment.doctor)
      .select("name clinic location")
      .lean();
    const dateLabel = appointment.date.toISOString().slice(0, 10);

    await Promise.all([
      createNotification({
        recipient: appointment.patient,
        type: "payment_received",
        title: `${methodLabel} Payment Confirmed`,
        message: `Your ${methodLabel} payment of BDT ${appointment.consultationFee.toLocaleString()} (TrxID: ${trxId}) has been confirmed and your appointment is now Confirmed.`,
        link: "/dashboard/patient/appointments",
      }),
      createNotification({
        recipient: appointment.doctor,
        type: "payment_received",
        title: `${methodLabel} Payment Received`,
        message: `${req.user.name} completed ${methodLabel} payment of BDT ${appointment.consultationFee.toLocaleString()} (TrxID: ${trxId}).`,
        link: "/dashboard/operator/patients",
      }),
      notifyAdmins({
        type: "payment_received",
        title: `${methodLabel} Payment Completed`,
        message: `${req.user.name} paid BDT ${appointment.consultationFee.toLocaleString()} via ${methodLabel} (TrxID: ${trxId}, sender: ${senderNumber}).`,
        link: "/dashboard/admin/transactions",
      }),
      sendPaymentReceiptEmail({
        to: req.user.email,
        patientName: req.user.name,
        amount: appointment.consultationFee,
        method: methodLabel,
        transactionId: trxId,
        date: dateLabel,
      }),
      sendBookingConfirmedEmail({
        to: req.user.email,
        patientName: req.user.name,
        doctorName: doctorInfo?.name || "Specialist",
        date: dateLabel,
        slotTime: appointment.slotTime,
        mode: resolvedMode,
        meetingLink: appointment.meetingLink,
        clinic:
          [doctorInfo?.clinic, doctorInfo?.location]
            .filter(Boolean)
            .join(", ") || "...",
      }),
    ]);

    res.status(201).json({
      status: "ok",
      transaction: formatTransactionForClient(tx),
      appointment: {
        id: String(appointment._id),
        status: appointment.status,
        paymentStatus: appointment.paymentStatus,
        transactionId: appointment.transactionId,
        ...(appointment.meetingLink
          ? { meetingLink: appointment.meetingLink }
          : {}),
      },
    });
  } catch {
    sendError(res, 500, "Failed to process mobile banking payment.");
  }
};

export const verifyMfsPayment = async (
  req: AuthenticatedRequest,
  res: Response
): Promise<void> => {
  if (!req.user) {
    sendError(res, 401, "Authentication required.");
    return;
  }

  const rawId =
    typeof req.params.transactionId === "string"
      ? req.params.transactionId.trim()
      : "";
  if (!rawId) {
    sendError(res, 404, "Transaction not found.");
    return;
  }

  const guard = validateAllowedBody(req.body, ["action", "reason"]);
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const action =
    typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (action !== "approve" && action !== "reject") {
    sendError(
      res,
      400,
      "Action must be either 'approve' or 'reject'.",
      "VALIDATION_ERROR"
    );
    return;
  }

  if (action === "reject" && !reason) {
    sendError(
      res,
      400,
      "Please provide a reason when rejecting a payment.",
      "VALIDATION_ERROR"
    );
    return;
  }

  try {
    const queryConditions: Array<Record<string, unknown>> = [
      { transactionId: rawId },
      { mfsTransactionId: rawId },
    ];
    if (mongoose.Types.ObjectId.isValid(rawId)) {
      queryConditions.unshift({ _id: rawId });
    }

    const tx = await Transaction.findOne({ $or: queryConditions });
    if (!tx) {
      sendError(res, 404, "Transaction not found.");
      return;
    }

    const resolvedGateway = resolveTransactionGateway(tx);
    if (
      resolvedGateway !== "bkash" &&
      resolvedGateway !== "nagad" &&
      resolvedGateway !== "rocket"
    ) {
      sendError(
        res,
        400,
        "Only bKash, Nagad, and Rocket mobile banking transactions can be verified here."
      );
      return;
    }

    if (
      req.user.role === "operator" &&
      String(tx.doctor) !== String(req.user._id)
    ) {
      sendError(res, 403, "You can only verify payments for your own appointments.");
      return;
    }

    if (tx.mfsStatus !== "pending") {
      sendError(
        res,
        409,
        `This transaction has already been ${tx.mfsStatus || "processed"}.`
      );
      return;
    }

    const appointment = tx.appointment
      ? await Appointment.findById(tx.appointment)
      : null;

    if (!appointment) {
      sendError(res, 404, "Associated appointment not found.");
      return;
    }

    const now = new Date();
    const methodLabel =
      resolvedGateway === "bkash"
        ? "bKash"
        : resolvedGateway === "nagad"
          ? "Nagad"
          : "Rocket";
    const dateLabel = appointment.date.toISOString().slice(0, 10);

    if (action === "approve") {
      tx.status = "Paid";
      tx.mfsStatus = "verified";
      tx.mfsVerifiedBy = req.user._id as mongoose.Types.ObjectId;
      tx.mfsVerifiedAt = now;
      tx.mfsRejectReason = undefined;
      await tx.save();

      appointment.paymentStatus = "Paid";
      if (appointment.status === "Pending") {
        appointment.status = "Confirmed";
      }
      appointment.transactionId = tx.mfsTransactionId || tx.transactionId;
      await appointment.save();

      if (appointment.slot) {
        await Slot.updateOne(
          { _id: appointment.slot },
          { $set: { isBooked: true } }
        );
      }

      const notifications: Array<Promise<void>> = [
        createNotification({
          recipient: appointment.patient,
          type: "payment_received",
          title: `${methodLabel} Payment Verified`,
          message: `Your ${methodLabel} payment (TrxID: ${tx.mfsTransactionId}) has been verified and your appointment on ${dateLabel} is now confirmed.`,
          link: "/dashboard/patient/appointments",
        }),
      ];

      if (String(req.user._id) !== String(appointment.doctor)) {
        notifications.push(
          createNotification({
            recipient: appointment.doctor,
            type: "payment_received",
            title: `${methodLabel} Payment Confirmed`,
            message: `${methodLabel} payment (BDT ${tx.amount.toLocaleString()}) for ${dateLabel} at ${appointment.slotTime} has been verified.`,
            link: "/dashboard/operator/patients",
          })
        );
      }

      await Promise.all(notifications);
    } else {
      tx.status = "Rejected";
      tx.mfsStatus = "rejected";
      tx.mfsVerifiedBy = req.user._id as mongoose.Types.ObjectId;
      tx.mfsVerifiedAt = now;
      tx.mfsRejectReason = reason;
      await tx.save();

      // Keep appointment Unpaid and extend hold window so patient can submit a corrected TrxID
      if (appointment.status === "Pending" && appointment.paymentStatus !== "Paid") {
        appointment.holdExpiresAt = new Date(
          now.getTime() + PENDING_HOLD_DURATION_MS
        );
        await appointment.save();
      }

      await createNotification({
        recipient: appointment.patient,
        type: "appointment_updated",
        title: `${methodLabel} Payment Rejected`,
        message: `Your ${methodLabel} payment (TrxID: ${tx.mfsTransactionId}) was not verified: ${reason}. Please submit a valid TrxID.`,
        link: "/dashboard/patient/appointments",
      });
    }

    res.status(200).json({
      status: "ok",
      transaction: formatTransactionForClient(tx),
      appointment: {
        id: String(appointment._id),
        status: appointment.status,
        paymentStatus: appointment.paymentStatus,
      },
    });
  } catch {
    sendError(res, 500, "Failed to verify mobile banking payment.");
  }
};
