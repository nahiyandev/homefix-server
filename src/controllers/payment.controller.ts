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
  Booking: IBooking,
  tranId: string,
  amount: number,
  method = "SSLCommerz",
  cardLast4?: string
): Promise<void> => {
  // Idempotent: if already Paid, ensure Transaction exists without duplicating
  if (Booking.paymentStatus === "Paid") {
    await upsertPaidTransaction(Booking, tranId, amount, method, cardLast4);
    return;
  }

  const resolvedMode = normalizeConsultationMode(Booking.consultationMode);
  Booking.status = "Confirmed";
  Booking.paymentStatus = "Paid";
  Booking.transactionId = Booking.transactionId || tranId;
  Booking.holdExpiresAt = undefined;
  Booking.meetingLink = resolveConfirmedMeetingLink(
    resolvedMode,
    String(Booking._id),
    Booking.meetingLink
  );

  try {
    await Booking.save();
  } catch (saveError) {
    if (!isDuplicateKeyError(saveError)) {
      throw saveError;
    }

    // Re-read Booking: if a concurrent callback/IPN/webhook already marked it Paid, treat as success
    const latest = await Booking.findById(Booking._id);
    if (latest && latest.paymentStatus === "Paid") {
      await upsertPaidTransaction(latest, tranId, amount, method, cardLast4);
      return;
    }

    throw saveError;
  }

  if (Booking.slot) {
    await Slot.updateOne(
      { _id: Booking.slot },
      { $set: { isBooked: true } }
    );
  }

  await upsertPaidTransaction(Booking, tranId, amount, method, cardLast4);

  const effectiveAmount = amount > 0 ? amount : Booking.consultationFee;
  const dateLabel = Booking.date.toISOString().slice(0, 10);
  const [CustomerDoc, ProviderDoc] = await Promise.all([
    User.findById(Booking.Customer).select("name email").lean(),
    User.findById(Booking.Provider).select("name email clinic location").lean(),
  ]);
  const CustomerName = CustomerDoc?.name || "A Customer";
  const ProviderName = ProviderDoc?.name || "Specialist";

  await Promise.all([
    createNotification({
      recipient: Booking.Provider,
      type: "payment_received",
      title: "Consultation Payment Received",
      message: `${CustomerName} paid BDT ${effectiveAmount.toLocaleString()} for ${dateLabel} at ${Booking.slotTime}.`,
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
            transactionId: Booking.transactionId || tranId,
            date: dateLabel,
          }),
          sendBookingConfirmedEmail({
            to: CustomerDoc.email,
            CustomerName,
            ProviderName,
            date: dateLabel,
            slotTime: Booking.slotTime,
            mode: resolvedMode,
            meetingLink: Booking.meetingLink,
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
    const Booking = await Booking.findById(BookingId);

    if (!Booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (String(Booking.Customer) !== String(req.user._id)) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (Booking.paymentStatus === "Paid") {
      sendError(res, 409, "This Booking has already been paid.", "BOOKING_NOT_PAYABLE");
      return;
    }

    if (
      Booking.status === "Cancelled" ||
      Booking.status === "Completed"
    ) {
      sendError(res, 409, `Cannot pay for a ${Booking.status.toLowerCase()} Booking.`, "BOOKING_NOT_PAYABLE");
      return;
    }

    // If retrying payment after a failed/cancelled attempt, re-reserve the slot atomically
    if (
      Booking.slot &&
      (Booking.paymentStatus === "Failed" ||
        Booking.paymentStatus === "Cancelled")
    ) {
      const reReserved = await Slot.findOneAndUpdate(
        { _id: Booking.slot, isBooked: false },
        { $set: { isBooked: true } },
        { new: true }
      );

      if (!reReserved) {
        sendError(res, 409, "This slot is already booked, please choose another", "SLOT_ALREADY_BOOKED");
        return;
      }
    }

    const Provider = await User.findById(Booking.Provider).select("name");

    // Stable transactionId across retries and multi-tab attempts while unpaid
    const existingTranId =
      typeof Booking.transactionId === "string"
        ? Booking.transactionId.trim()
        : "";
    const tranId =
      existingTranId ||
      `SC-${String(Booking._id).slice(-8).toUpperCase()}-${Date.now()}`;

    const needsReset =
      Booking.paymentStatus === "Failed" ||
      Booking.paymentStatus === "Cancelled";

    if (!existingTranId || needsReset) {
      Booking.transactionId = tranId;
      if (needsReset) {
        Booking.paymentStatus = "Unpaid";
      }
      await Booking.save();
    }

    const productName = `HomeFix Consultation - ${Provider?.name || "Specialist"}`;

    let gatewayUrl: string;
    if (rawGateway === "stripe") {
      const stripeSession = await initiateStripeCheckoutSession({
        transactionId: tranId,
        BookingId: String(Booking._id),
        amount: Booking.consultationFee,
        productName,
        customerName: req.user.name,
        customerEmail: req.user.email,
      });
      gatewayUrl = stripeSession.gatewayUrl;
      Booking.stripeSessionId = stripeSession.sessionId;
      await Booking.save();
    } else {
      const sslSession = await initiateSslCommerzSession({
        transactionId: tranId,
        BookingId: String(Booking._id),
        amount: Booking.consultationFee,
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
        "Paid amount is less than the Booking consultation fee.",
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
    const Booking = await Booking.findById(BookingId);

    if (!Booking) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (String(Booking.Customer) !== String(req.user._id)) {
      sendError(
        res,
        403,
        "You are not authorized to finalize payment for this Booking.",
        "FORBIDDEN"
      );
      return;
    }

    // Idempotent: already Paid Bookings return immediately without creating duplicates
    if (Booking.paymentStatus === "Paid") {
      res.status(200).json({
        status: "ok",
        alreadyPaid: true,
        Booking: {
          id: String(Booking._id),
          status: Booking.status,
          paymentStatus: Booking.paymentStatus,
          ...(Booking.transactionId
            ? { transactionId: Booking.transactionId }
            : {}),
          ...(Booking.meetingLink
            ? { meetingLink: Booking.meetingLink }
            : {}),
        },
      });
      return;
    }

    if (
      Booking.status === "Cancelled" ||
      Booking.status === "Completed"
    ) {
      sendError(
        res,
        409,
        `Cannot finalize payment for a ${Booking.status.toLowerCase()} Booking.`,
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    const sessionId =
      typeof Booking.stripeSessionId === "string"
        ? Booking.stripeSessionId.trim()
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
    if (sessionBookingId && sessionBookingId !== String(Booking._id)) {
      sendError(
        res,
        409,
        "Stripe session does not match this Booking.",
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
      Booking.transactionId ||
      "";

    const paidAmount =
      typeof session.amount_total === "number" && session.amount_total > 0
        ? session.amount_total / 100
        : Booking.consultationFee;

    if (paidAmount + 0.01 < Booking.consultationFee) {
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
      Booking,
      tranId,
      paidAmount,
      "stripe",
      cardLast4
    );

    res.status(200).json({
      status: "ok",
      alreadyPaid: false,
      Booking: {
        id: String(Booking._id),
        status: Booking.status,
        paymentStatus: Booking.paymentStatus,
        ...(Booking.transactionId
          ? { transactionId: Booking.transactionId }
          : {}),
        ...(Booking.meetingLink
          ? { meetingLink: Booking.meetingLink }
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
    const Booking = await Booking.findById(BookingId);
    if (!Booking || String(Booking.Customer) !== String(req.user._id)) {
      sendError(res, 404, "Booking not found.");
      return;
    }

    if (Booking.paymentStatus === "Paid") {
      sendError(
        res,
        409,
        "This Booking has already been paid.",
        "BOOKING_NOT_PAYABLE"
      );
      return;
    }

    if (
      Booking.status === "Cancelled" ||
      Booking.status === "Completed"
    ) {
      sendError(
        res,
        409,
        `Cannot submit payment for a ${Booking.status.toLowerCase()} Booking.`,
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
    const internalTranId = `MFS-${gateway.toUpperCase()}-${String(Booking._id).slice(-6).toUpperCase()}-${Date.now()}`;
    const verifiedAt = new Date();

    const tx = await Transaction.create({
      Customer: Booking.Customer,
      Provider: Booking.Provider,
      Booking: Booking._id,
      amount: Booking.consultationFee,
      method: methodLabel,
      gateway,
      transactionId: internalTranId,
      mfsTransactionId: trxId,
      mfsSenderNumber: senderNumber,
      mfsStatus: "verified",
      mfsVerifiedAt: verifiedAt,
      status: "Paid",
    });

    const resolvedMode = normalizeConsultationMode(Booking.consultationMode);
    Booking.paymentStatus = "Paid";
    Booking.transactionId = tx.transactionId;
    Booking.holdExpiresAt = undefined;
    if (Booking.status === "Pending") {
      Booking.status = "Confirmed";
    }
    if (Booking.status === "Confirmed") {
      Booking.meetingLink = resolveConfirmedMeetingLink(
        resolvedMode,
        String(Booking._id),
        Booking.meetingLink
      );
    }
    await Booking.save();

    if (Booking.slot) {
      await Slot.findByIdAndUpdate(Booking.slot, {
        $set: { isBooked: true },
      });
    }

    const ProviderInfo = await User.findById(Booking.Provider)
      .select("name clinic location")
      .lean();
    const dateLabel = Booking.date.toISOString().slice(0, 10);

    await Promise.all([
      createNotification({
        recipient: Booking.Customer,
        type: "payment_received",
        title: `${methodLabel} Payment Confirmed`,
        message: `Your ${methodLabel} payment of BDT ${Booking.consultationFee.toLocaleString()} (TrxID: ${trxId}) has been confirmed and your Booking is now Confirmed.`,
        link: "/dashboard/Customer/Bookings",
      }),
      createNotification({
        recipient: Booking.Provider,
        type: "payment_received",
        title: `${methodLabel} Payment Received`,
        message: `${req.user.name} completed ${methodLabel} payment of BDT ${Booking.consultationFee.toLocaleString()} (TrxID: ${trxId}).`,
        link: "/dashboard/operator/Customers",
      }),
      notifyAdmins({
        type: "payment_received",
        title: `${methodLabel} Payment Completed`,
        message: `${req.user.name} paid BDT ${Booking.consultationFee.toLocaleString()} via ${methodLabel} (TrxID: ${trxId}, sender: ${senderNumber}).`,
        link: "/dashboard/admin/transactions",
      }),
      sendPaymentReceiptEmail({
        to: req.user.email,
        CustomerName: req.user.name,
        amount: Booking.consultationFee,
        method: methodLabel,
        transactionId: trxId,
        date: dateLabel,
      }),
      sendBookingConfirmedEmail({
        to: req.user.email,
        CustomerName: req.user.name,
        ProviderName: ProviderInfo?.name || "Specialist",
        date: dateLabel,
        slotTime: Booking.slotTime,
        mode: resolvedMode,
        meetingLink: Booking.meetingLink,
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
        id: String(Booking._id),
        status: Booking.status,
        paymentStatus: Booking.paymentStatus,
        transactionId: Booking.transactionId,
        ...(Booking.meetingLink
          ? { meetingLink: Booking.meetingLink }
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

    const Booking = tx.Booking
      ? await Booking.findById(tx.Booking)
      : null;

    if (!Booking) {
      sendError(res, 404, "Associated Booking not found.");
      return;
    }

    const now = new Date();
    const methodLabel =
      resolvedGateway === "bkash"
        ? "bKash"
        : resolvedGateway === "nagad"
          ? "Nagad"
          : "Rocket";
    const dateLabel = Booking.date.toISOString().slice(0, 10);

    if (action === "approve") {
      tx.status = "Paid";
      tx.mfsStatus = "verified";
      tx.mfsVerifiedBy = req.user._id as mongoose.Types.ObjectId;
      tx.mfsVerifiedAt = now;
      tx.mfsRejectReason = undefined;
      await tx.save();

      Booking.paymentStatus = "Paid";
      if (Booking.status === "Pending") {
        Booking.status = "Confirmed";
      }
      Booking.transactionId = tx.mfsTransactionId || tx.transactionId;
      await Booking.save();

      if (Booking.slot) {
        await Slot.updateOne(
          { _id: Booking.slot },
          { $set: { isBooked: true } }
        );
      }

      const notifications: Array<Promise<void>> = [
        createNotification({
          recipient: Booking.Customer,
          type: "payment_received",
          title: `${methodLabel} Payment Verified`,
          message: `Your ${methodLabel} payment (TrxID: ${tx.mfsTransactionId}) has been verified and your Booking on ${dateLabel} is now confirmed.`,
          link: "/dashboard/Customer/Bookings",
        }),
      ];

      if (String(req.user._id) !== String(Booking.Provider)) {
        notifications.push(
          createNotification({
            recipient: Booking.Provider,
            type: "payment_received",
            title: `${methodLabel} Payment Confirmed`,
            message: `${methodLabel} payment (BDT ${tx.amount.toLocaleString()}) for ${dateLabel} at ${Booking.slotTime} has been verified.`,
            link: "/dashboard/operator/Customers",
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

      // Keep Booking Unpaid and extend hold window so Customer can submit a corrected TrxID
      if (Booking.status === "Pending" && Booking.paymentStatus !== "Paid") {
        Booking.holdExpiresAt = new Date(
          now.getTime() + PENDING_HOLD_DURATION_MS
        );
        await Booking.save();
      }

      await createNotification({
        recipient: Booking.Customer,
        type: "Booking_updated",
        title: `${methodLabel} Payment Rejected`,
        message: `Your ${methodLabel} payment (TrxID: ${tx.mfsTransactionId}) was not verified: ${reason}. Please submit a valid TrxID.`,
        link: "/dashboard/Customer/Bookings",
      });
    }

    res.status(200).json({
      status: "ok",
      transaction: formatTransactionForClient(tx),
      Booking: {
        id: String(Booking._id),
        status: Booking.status,
        paymentStatus: Booking.paymentStatus,
      },
    });
  } catch {
    sendError(res, 500, "Failed to verify mobile banking payment.");
  }
};
