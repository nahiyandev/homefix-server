import type { Request, Response } from "express";
import mongoose from "mongoose";
import type Stripe from "stripe";
import { env } from "../config/env";
import {
  Booking,
  PENDING_HOLD_DURATION_MS,
  type IBooking,
} from "../models/Booking.model";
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

const findBookingForCallback = async (
  tranId: string,
  BookingId: string
): Promise<IBooking | null> => {
  if (tranId) {
    const byTran = await Booking.findOne({ transactionId: tranId });
    if (byTran) return byTran;
  }

  if (BookingId && mongoose.Types.ObjectId.isValid(BookingId)) {
    return Booking.findById(BookingId);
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
  ...(tx.Booking ? { Booking: String(tx.Booking) } : {}),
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
  Booking: IBooking,
  tranId: string,
  amount: number,
  method = "SSLCommerz",
  cardLast4?: string
): Promise<void> => {
  const effectiveTranId = Booking.transactionId || tranId;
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
          Customer: Booking.Customer,
          Provider: Booking.Provider,
          Booking: Booking._id,
          amount: amount > 0 ? amount : Booking.consultationFee,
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
  booking: IBooking,
  tranId: string,
  amount: number,
  method = "SSLCommerz",
  cardLast4?: string
): Promise<void> => {
  // Idempotent: if already Paid, ensure Transaction exists without duplicating
  if (booking.paymentStatus === "Paid") {
    await upsertPaidTransaction(booking, tranId, amount, method, cardLast4);
    return;
  }

  const resolvedMode = normalizeConsultationMode(booking.consultationMode);
  booking.status = "Confirmed";
  booking.paymentStatus = "Paid";
  booking.transactionId = booking.transactionId || tranId;
  booking.holdExpiresAt = undefined;
  booking.meetingLink = resolveConfirmedMeetingLink(
    resolvedMode,
    String(booking._id),
    booking.meetingLink
  );

  try {
    await booking.save();
  } catch (saveError) {
    if (!isDuplicateKeyError(saveError)) {
      throw saveError;
    }

    // Re-read booking: if a concurrent callback/IPN/webhook already marked it Paid, treat as success
    const latest = await Booking.findById(booking._id);
    if (latest && latest.paymentStatus === "Paid") {
      await upsertPaidTransaction(latest, tranId, amount, method, cardLast4);
      return;
    }

    throw saveError;
  }

  if (booking.slot) {
    await Slot.updateOne(
      { _id: booking.slot },
      { $set: { isBooked: true } }
    );
  }

  await upsertPaidTransaction(booking, tranId, amount, method, cardLast4);

  const effectiveAmount = amount > 0 ? amount : booking.consultationFee;
  const dateLabel = booking.date.toISOString().slice(0, 10);
  const [CustomerDoc, ProviderDoc] = await Promise.all([
    User.findById(booking.Customer).select("name email").lean(),
    User.findById(booking.Provider).select("name email clinic location").lean(),
  ]);
  const CustomerName = CustomerDoc?.name || "A Customer";
  const ProviderName = ProviderDoc?.name || "Service Provider";

  await Promise.all([
    createNotification({
      recipient: booking.Provider,
      type: "payment_received",
      title: "Booking Payment Received",
      message: `${CustomerName} paid BDT ${effectiveAmount.toLocaleString()} for ${dateLabel} at ${booking.slotTime}.`,
      link: "/dashboard/operator/earnings",
    }),
    notifyAdmins({
      type: "payment_received",
      title: "New Platform Payment",
      message: `${CustomerName} paid BDT ${effectiveAmount.toLocaleString()} for ${ProviderName} (${method}).`,
      link: "/dashboard/admin/transactions",
    }),
    ...(CustomerDoc?.email
      ? [
          sendPaymentReceiptEmail({
            to: CustomerDoc.email,
            CustomerName,
            amount: effectiveAmount,
            method,
            transactionId: booking.transactionId || tranId,
            date: dateLabel,
          }),
          sendBookingConfirmedEmail({
            to: CustomerDoc.email,
            CustomerName,
            ProviderName,
            date: dateLabel,
            slotTime: booking.slotTime,
            mode: resolvedMode,
            meetingLink: booking.meetingLink,
            clinic:
              [ProviderDoc?.clinic, ProviderDoc?.location]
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
    const transactions = await Transaction.find({ Customer: req.user._id }).sort(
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
    ["BookingId", "gateway"],
    ["amount", "consultationFee", "Customer", "Provider"]
  );
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const BookingId =
    typeof body.BookingId === "string" ? body.BookingId.trim() : "";

  if (!BookingId || !mongoose.Types.ObjectId.isValid(BookingId)) {
    sendError(res, 400, "Please provide a valid BookingId.");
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
    const booking = await Booking.findById(BookingId);

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (String(booking.Customer) !== String(req.user._id)) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (booking.paymentStatus === "Paid") {
      sendError(res, 409, "This booking has already been paid.", "BOOKING_NOT_PAYABLE");
      return;
    }

    if (
      booking.status === "Cancelled" ||
      booking.status === "Completed"
    ) {
      sendError(res, 409, `Cannot pay for a ${booking.status.toLowerCase()} booking.`, "BOOKING_NOT_PAYABLE");
      return;
    }

    // If retrying payment after a failed/cancelled attempt, re-reserve the slot atomically
    if (
      booking.slot &&
      (booking.paymentStatus === "Failed" ||
        booking.paymentStatus === "Cancelled")
    ) {
      const reReserved = await Slot.findOneAndUpdate(
        { _id: booking.slot, isBooked: false },
        { $set: { isBooked: true } },
        { new: true }
      );

      if (!reReserved) {
        sendError(res, 409, "This slot is already booked, please choose another", "SLOT_ALREADY_BOOKED");
        return;
      }
    }

    const Provider = await User.findById(booking.Provider).select("name");

    // Stable transactionId across retries and multi-tab attempts while unpaid
    const existingTranId =
      typeof booking.transactionId === "string"
        ? booking.transactionId.trim()
        : "";
    const tranId =
      existingTranId ||
      `HF-${String(booking._id).slice(-8).toUpperCase()}-${Date.now()}`;

    const needsReset =
      booking.paymentStatus === "Failed" ||
      booking.paymentStatus === "Cancelled";

    if (!existingTranId || needsReset) {
      booking.transactionId = tranId;
      if (needsReset) {
        booking.paymentStatus = "Unpaid";
      }
      await booking.save();
    }

    const productName = booking.servicePackage?.name
      ? `HomeFix Package: ${booking.servicePackage.name} - ${Provider?.name || "Provider"}`
      : `HomeFix Service - ${Provider?.name || "Provider"}`;

    let gatewayUrl: string;
    if (rawGateway === "stripe") {
      const stripeSession = await initiateStripeCheckoutSession({
        transactionId: tranId,
        BookingId: String(booking._id),
        amount: booking.consultationFee,
        productName,
        customerName: req.user.name,
        customerEmail: req.user.email,
      });
      gatewayUrl = stripeSession.gatewayUrl;
      booking.stripeSessionId = stripeSession.sessionId;
      await booking.save();
    } else {
      const sslSession = await initiateSslCommerzSession({
        transactionId: tranId,
        BookingId: String(booking._id),
        amount: booking.consultationFee,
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
  const BookingId =
    readParam(req, "value_a") || readParam(req, "BookingId");

  try {
    const Booking = await findBookingForCallback(tranId, BookingId);

    if (!Booking || !valId) {
      res.redirect(
        302,
        `${env.clientUrl}/payment/fail?BookingId=${encodeURIComponent(BookingId)}&reason=missing_validation`
      );
      return;
    }

    const validation = await validateSslCommerzPayment(valId);

    if (
      !validation.valid ||
      (Booking.transactionId &&
        validation.tranId !== Booking.transactionId) ||
      validation.amount + 0.01 < Booking.consultationFee
    ) {
      res.redirect(
        302,
        `${env.clientUrl}/payment/fail?BookingId=${encodeURIComponent(String(Booking._id))}&reason=validation_failed`
      );
      return;
    }

    await finalizeSuccessfulPayment(
      Booking,
      validation.tranId || tranId,
      validation.amount
    );

    res.redirect(
      302,
      `${env.clientUrl}/payment/success?BookingId=${encodeURIComponent(String(Booking._id))}`
    );
  } catch {
    res.redirect(
      302,
      `${env.clientUrl}/payment/fail?BookingId=${encodeURIComponent(BookingId)}&reason=server_error`
    );
  }
};

export const handlePaymentFail = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readParam(req, "tran_id");
  const BookingId =
    readParam(req, "value_a") || readParam(req, "BookingId");

  try {
    const Booking = await findBookingForCallback(tranId, BookingId);

    if (Booking && Booking.paymentStatus !== "Paid") {
      Booking.paymentStatus = "Failed";
      Booking.status = "Pending";
      await Booking.save();

      if (Booking.slot) {
        await Slot.updateOne(
          { _id: Booking.slot },
          { $set: { isBooked: false } }
        );
      }
    }

    const redirectId = Booking ? String(Booking._id) : BookingId;
    res.redirect(
      302,
      `${env.clientUrl}/payment/fail?BookingId=${encodeURIComponent(redirectId)}`
    );
  } catch {
    res.redirect(
      302,
      `${env.clientUrl}/payment/fail?BookingId=${encodeURIComponent(BookingId)}`
    );
  }
};

export const handlePaymentCancel = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readParam(req, "tran_id");
  const BookingId =
    readParam(req, "value_a") || readParam(req, "BookingId");

  try {
    const Booking = await findBookingForCallback(tranId, BookingId);

    if (Booking && Booking.paymentStatus !== "Paid") {
      Booking.paymentStatus = "Cancelled";
      Booking.status = "Pending";
      await Booking.save();

      if (Booking.slot) {
        await Slot.updateOne(
          { _id: Booking.slot },
          { $set: { isBooked: false } }
        );
      }
    }

    const redirectId = Booking ? String(Booking._id) : BookingId;
    res.redirect(
      302,
      `${env.clientUrl}/payment/cancel?BookingId=${encodeURIComponent(redirectId)}`
    );
  } catch {
    res.redirect(
      302,
      `${env.clientUrl}/payment/cancel?BookingId=${encodeURIComponent(BookingId)}`
    );
  }
};

export const handlePaymentIpn = async (
  req: Request,
  res: Response
): Promise<void> => {
  const tranId = readParam(req, "tran_id");
  const valId = readParam(req, "val_id");
  const BookingId =
    readParam(req, "value_a") || readParam(req, "BookingId");

  try {
    const Booking = await findBookingForCallback(tranId, BookingId);

    if (!Booking) {
      sendError(res, 404, "Booking not found for IPN.");
      return;
    }

    // Idempotent check: if already Paid, do nothing and return 200
    if (Booking.paymentStatus === "Paid") {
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
      (Booking.transactionId &&
        validation.tranId !== Booking.transactionId) ||
      validation.amount + 0.01 < Booking.consultationFee
    ) {
      sendError(res, 400, "SSLCommerz payment validation failed.");
      return;
    }

    await finalizeSuccessfulPayment(
      Booking,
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
  const BookingId =
    typeof session.metadata?.BookingId === "string"
      ? session.metadata.BookingId.trim()
      : "";

  try {
    const Booking = await findBookingForCallback(tranId, BookingId);

    if (!Booking) {
      sendError(res, 404, "Booking not found for Stripe webhook.");
      return;
    }

    if (
      Booking.paymentStatus !== "Paid" &&
      (Booking.status === "Cancelled" || Booking.status === "Completed")
    ) {
      sendError(
        res,
        409,
        `Cannot mark a ${Booking.status.toLowerCase()} Booking as paid.`,
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    if (
      Booking.transactionId &&
      tranId &&
      tranId !== Booking.transactionId
    ) {
      sendError(
        res,
        400,
        "Stripe session transaction reference does not match Booking.",
        "VALIDATION_ERROR"
      );
      return;
    }

    const paidAmount =
      typeof session.amount_total === "number" && session.amount_total > 0
        ? session.amount_total / 100
        : Booking.consultationFee;

    if (paidAmount + 0.01 < Booking.consultationFee) {
      sendError(
        res,
        400,
        "Paid amount is less than the booking fee.",
        "VALIDATION_ERROR"
      );
      return;
    }

    const cardLast4 = await retrieveStripeCardLast4(session.payment_intent);

    await finalizeSuccessfulPayment(
      Booking,
      tranId || Booking.transactionId || "",
      paidAmount,
      "stripe",
      cardLast4
    );

    res.status(200).json({
      status: "ok",
      received: true,
      BookingId: String(Booking._id),
      transactionId: Booking.transactionId || tranId,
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

  const BookingId =
    typeof req.params.BookingId === "string"
      ? req.params.BookingId.trim()
      : "";

  if (!BookingId || !mongoose.Types.ObjectId.isValid(BookingId)) {
    sendError(res, 400, "Please provide a valid BookingId.", "VALIDATION_ERROR");
    return;
  }

  try {
    const booking = await Booking.findById(BookingId);

    if (!booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (String(booking.Customer) !== String(req.user._id)) {
      sendError(
        res,
        403,
        "You are not authorized to finalize payment for this booking.",
        "FORBIDDEN"
      );
      return;
    }

    // Idempotent: already Paid Bookings return immediately without creating duplicates
    if (booking.paymentStatus === "Paid") {
      res.status(200).json({
        status: "ok",
        alreadyPaid: true,
        Booking: {
          id: String(booking._id),
          status: booking.status,
          paymentStatus: booking.paymentStatus,
          ...(booking.transactionId
            ? { transactionId: booking.transactionId }
            : {}),
          ...(booking.meetingLink
            ? { meetingLink: booking.meetingLink }
            : {}),
        },
      });
      return;
    }

    if (
      booking.status === "Cancelled" ||
      booking.status === "Completed"
    ) {
      sendError(
        res,
        409,
        `Cannot finalize payment for a ${booking.status.toLowerCase()} booking.`,
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    const sessionId =
      typeof booking.stripeSessionId === "string"
        ? booking.stripeSessionId.trim()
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

    const sessionBookingId =
      typeof session.metadata?.BookingId === "string"
        ? session.metadata.BookingId.trim()
        : "";
    if (sessionBookingId && sessionBookingId !== String(booking._id)) {
      sendError(
        res,
        409,
        "Stripe session does not match this booking.",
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
      booking.transactionId ||
      "";

    const paidAmount =
      typeof session.amount_total === "number" && session.amount_total > 0
        ? session.amount_total / 100
        : booking.consultationFee;

    if (paidAmount + 0.01 < booking.consultationFee) {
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
      booking,
      tranId,
      paidAmount,
      "stripe",
      cardLast4
    );

    res.status(200).json({
      status: "ok",
      alreadyPaid: false,
      Booking: {
        id: String(booking._id),
        status: booking.status,
        paymentStatus: booking.paymentStatus,
        ...(booking.transactionId
          ? { transactionId: booking.transactionId }
          : {}),
        ...(booking.meetingLink
          ? { meetingLink: booking.meetingLink }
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
    ["BookingId", "gateway", "trxId", "senderNumber"],
    ["amount", "consultationFee", "Customer", "Provider"]
  );
  if (!guard.ok) {
    sendError(res, 403, guard.message);
    return;
  }

  const body = guard.data;
  const BookingId =
    typeof body.BookingId === "string" ? body.BookingId.trim() : "";
  const gateway =
    typeof body.gateway === "string" ? body.gateway.trim().toLowerCase() : "";
  const trxId = typeof body.trxId === "string" ? body.trxId.trim() : "";
  const rawSender =
    typeof body.senderNumber === "string" ? body.senderNumber : "";
  const senderNumber = rawSender.replace(/[\s-]/g, "").trim();

  if (!BookingId || !mongoose.Types.ObjectId.isValid(BookingId)) {
    sendError(res, 400, "Please provide a valid BookingId.", "VALIDATION_ERROR");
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
    const booking = await Booking.findById(BookingId);
    if (!booking || String(booking.Customer) !== String(req.user._id)) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (booking.paymentStatus === "Paid") {
      sendError(
        res,
        409,
        "This booking has already been paid.",
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    if (
      booking.status === "Cancelled" ||
      booking.status === "Completed"
    ) {
      sendError(
        res,
        409,
        `Cannot submit payment for a ${booking.status.toLowerCase()} booking.`,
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
    const internalTranId = `MFS-${gateway.toUpperCase()}-${String(booking._id).slice(-6).toUpperCase()}-${Date.now()}`;
    const verifiedAt = new Date();

    const tx = await Transaction.create({
      Customer: booking.Customer,
      Provider: booking.Provider,
      Booking: booking._id,
      amount: booking.consultationFee,
      method: methodLabel,
      gateway,
      transactionId: internalTranId,
      mfsTransactionId: trxId,
      mfsSenderNumber: senderNumber,
      mfsStatus: "verified",
      mfsVerifiedAt: verifiedAt,
      status: "Paid",
    });

    const resolvedMode = normalizeConsultationMode(booking.consultationMode);
    booking.paymentStatus = "Paid";
    booking.transactionId = tx.transactionId;
    booking.holdExpiresAt = undefined;
    if (booking.status === "Pending") {
      booking.status = "Confirmed";
    }
    if (booking.status === "Confirmed") {
      booking.meetingLink = resolveConfirmedMeetingLink(
        resolvedMode,
        String(booking._id),
        booking.meetingLink
      );
    }
    await booking.save();

    if (booking.slot) {
      await Slot.findByIdAndUpdate(booking.slot, {
        $set: { isBooked: true },
      });
    }

    const ProviderInfo = await User.findById(booking.Provider)
      .select("name clinic location")
      .lean();
    const dateLabel = booking.date.toISOString().slice(0, 10);

    await Promise.all([
      createNotification({
        recipient: booking.Customer,
        type: "payment_received",
        title: `${methodLabel} Payment Confirmed`,
        message: `Your ${methodLabel} payment of BDT ${booking.consultationFee.toLocaleString()} (TrxID: ${trxId}) has been confirmed and your booking is now Confirmed.`,
        link: "/dashboard/customer/bookings",
      }),
      createNotification({
        recipient: booking.Provider,
        type: "payment_received",
        title: `${methodLabel} Payment Received`,
        message: `${req.user.name} completed ${methodLabel} payment of BDT ${booking.consultationFee.toLocaleString()} (TrxID: ${trxId}).`,
        link: "/dashboard/operator/customers",
      }),
      notifyAdmins({
        type: "payment_received",
        title: `${methodLabel} Payment Completed`,
        message: `${req.user.name} paid BDT ${booking.consultationFee.toLocaleString()} via ${methodLabel} (TrxID: ${trxId}, sender: ${senderNumber}).`,
        link: "/dashboard/admin/transactions",
      }),
      sendPaymentReceiptEmail({
        to: req.user.email,
        CustomerName: req.user.name,
        amount: booking.consultationFee,
        method: methodLabel,
        transactionId: trxId,
        date: dateLabel,
      }),
      sendBookingConfirmedEmail({
        to: req.user.email,
        CustomerName: req.user.name,
        ProviderName: ProviderInfo?.name || "Service Provider",
        date: dateLabel,
        slotTime: booking.slotTime,
        mode: resolvedMode,
        meetingLink: booking.meetingLink,
        clinic:
          [ProviderInfo?.clinic, ProviderInfo?.location]
            .filter(Boolean)
            .join(", ") || "...",
      }),
    ]);

    res.status(201).json({
      status: "ok",
      transaction: formatTransactionForClient(tx),
      Booking: {
        id: String(booking._id),
        status: booking.status,
        paymentStatus: booking.paymentStatus,
        transactionId: booking.transactionId,
        ...(booking.meetingLink
          ? { meetingLink: booking.meetingLink }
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
      String(tx.Provider) !== String(req.user._id)
    ) {
      sendError(res, 403, "You can only verify payments for your own Bookings.");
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

    const booking = tx.Booking
      ? await Booking.findById(tx.Booking)
      : null;

    if (!booking) {
      sendError(res, 404, "Associated booking not found.");
      return;
    }

    const now = new Date();
    const methodLabel =
      resolvedGateway === "bkash"
        ? "bKash"
        : resolvedGateway === "nagad"
          ? "Nagad"
          : "Rocket";
    const dateLabel = booking.date.toISOString().slice(0, 10);

    if (action === "approve") {
      tx.status = "Paid";
      tx.mfsStatus = "verified";
      tx.mfsVerifiedBy = req.user._id as mongoose.Types.ObjectId;
      tx.mfsVerifiedAt = now;
      tx.mfsRejectReason = undefined;
      await tx.save();

      booking.paymentStatus = "Paid";
      if (booking.status === "Pending") {
        booking.status = "Confirmed";
      }
      booking.transactionId = tx.mfsTransactionId || tx.transactionId;
      await booking.save();

      if (booking.slot) {
        await Slot.updateOne(
          { _id: booking.slot },
          { $set: { isBooked: true } }
        );
      }

      const notifications: Array<Promise<void>> = [
        createNotification({
          recipient: booking.Customer,
          type: "payment_received",
          title: `${methodLabel} Payment Verified`,
          message: `Your ${methodLabel} payment (TrxID: ${tx.mfsTransactionId}) has been verified and your booking on ${dateLabel} is now confirmed.`,
          link: "/dashboard/customer/bookings",
        }),
      ];

      if (String(req.user._id) !== String(booking.Provider)) {
        notifications.push(
          createNotification({
            recipient: booking.Provider,
            type: "payment_received",
            title: `${methodLabel} Payment Confirmed`,
            message: `${methodLabel} payment (BDT ${tx.amount.toLocaleString()}) for ${dateLabel} at ${booking.slotTime} has been verified.`,
            link: "/dashboard/operator/customers",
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

      // Keep booking Unpaid and extend hold window so Customer can submit a corrected TrxID
      if (booking.status === "Pending" && booking.paymentStatus !== "Paid") {
        booking.holdExpiresAt = new Date(
          now.getTime() + PENDING_HOLD_DURATION_MS
        );
        await booking.save();
      }

      await createNotification({
        recipient: booking.Customer,
        type: "Booking_updated",
        title: `${methodLabel} Payment Rejected`,
        message: `Your ${methodLabel} payment (TrxID: ${tx.mfsTransactionId}) was not verified: ${reason}. Please submit a valid TrxID.`,
        link: "/dashboard/customer/bookings",
      });
    }

    res.status(200).json({
      status: "ok",
      transaction: formatTransactionForClient(tx),
      Booking: {
        id: String(booking._id),
        status: booking.status,
        paymentStatus: booking.paymentStatus,
      },
    });
  } catch {
    sendError(res, 500, "Failed to verify mobile banking payment.");
  }
};
