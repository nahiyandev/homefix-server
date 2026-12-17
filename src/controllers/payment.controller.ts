import type { Request, Response } from "express";
import mongoose from "mongoose";
import { env } from "../config/env";
import { Appointment, type IAppointment } from "../models/appointment.model";
import { Slot } from "../models/slot.model";
import { Transaction } from "../models/transaction.model";
import { User } from "../models/user.model";
import {
  initiateSslCommerzSession,
  validateSslCommerzPayment,
} from "../services/sslcommerz.service";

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

const upsertPaidTransaction = async (
  appointment: IAppointment,
  tranId: string,
  amount: number
): Promise<void> => {
  const effectiveTranId = appointment.transactionId || tranId;
  try {
    await Transaction.findOneAndUpdate(
      { transactionId: effectiveTranId },
      {
        $setOnInsert: {
          patient: appointment.patient,
          doctor: appointment.doctor,
          appointment: appointment._id,
          amount: amount > 0 ? amount : appointment.consultationFee,
          method: "SSLCommerz",
          transactionId: effectiveTranId,
          status: "Paid",
        },
      },
      { upsert: true, new: true }
    );
  } catch (txError) {
    if (!isDuplicateKeyError(txError)) {
      throw txError;
    }
    // Concurrent callback/IPN already persisted this transaction record
  }
};

export const finalizeSuccessfulPayment = async (
  appointment: IAppointment,
  tranId: string,
  amount: number
): Promise<void> => {
  // Idempotent: if already Paid, ensure Transaction exists without duplicating
  if (appointment.paymentStatus === "Paid") {
    await upsertPaidTransaction(appointment, tranId, amount);
    return;
  }

  appointment.status = "Confirmed";
  appointment.paymentStatus = "Paid";
  appointment.transactionId = appointment.transactionId || tranId;

  try {
    await appointment.save();
  } catch (saveError) {
    if (!isDuplicateKeyError(saveError)) {
      throw saveError;
    }

    // Re-read appointment: if a concurrent callback/IPN already marked it Paid, treat as success
    const latest = await Appointment.findById(appointment._id);
    if (latest && latest.paymentStatus === "Paid") {
      await upsertPaidTransaction(latest, tranId, amount);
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

  await upsertPaidTransaction(appointment, tranId, amount);
};

export const getMyPayments = async (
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
    const transactions = await Transaction.find({ patient: req.user._id }).sort(
      { createdAt: -1 }
    );

    res.status(200).json({
      status: "ok",
      transactions: transactions.map((tx) => ({
        id: String(tx._id),
        ...(tx.appointment ? { appointment: String(tx.appointment) } : {}),
        amount: tx.amount,
        method: tx.method,
        transactionId: tx.transactionId,
        status: tx.status,
        date: tx.createdAt,
        createdAt: tx.createdAt,
      })),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load payment history.",
    });
  }
};

export const initiatePayment = async (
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
  const appointmentId =
    typeof body.appointmentId === "string" ? body.appointmentId.trim() : "";

  if (!appointmentId || !mongoose.Types.ObjectId.isValid(appointmentId)) {
    res.status(400).json({
      status: "error",
      message: "Please provide a valid appointmentId.",
    });
    return;
  }

  try {
    const appointment = await Appointment.findById(appointmentId);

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
        message: "Forbidden. You can only pay for your own appointments.",
      });
      return;
    }

    if (appointment.paymentStatus === "Paid") {
      res.status(409).json({
        status: "error",
        code: "BOOKING_NOT_PAYABLE",
        message: "This appointment has already been paid.",
      });
      return;
    }

    if (
      appointment.status === "Cancelled" ||
      appointment.status === "Completed"
    ) {
      res.status(409).json({
        status: "error",
        code: "BOOKING_NOT_PAYABLE",
        message: `Cannot pay for a ${appointment.status.toLowerCase()} appointment.`,
      });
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
        res.status(409).json({
          status: "error",
          message: "This slot is already booked, please choose another",
        });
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

    const { gatewayUrl } = await initiateSslCommerzSession({
      transactionId: tranId,
      appointmentId: String(appointment._id),
      amount: appointment.consultationFee,
      productName: `SafeCare Consultation - ${doctor?.name || "Specialist"}`,
      customerName: req.user.name,
      customerEmail: req.user.email,
      customerPhone: req.user.phone,
    });

    res.status(200).json({
      status: "ok",
      gatewayUrl,
      GatewayPageURL: gatewayUrl,
      transactionId: tranId,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to initiate payment session.";
    res.status(502).json({
      status: "error",
      message,
    });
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
      res.status(404).json({
        status: "error",
        message: "Appointment not found for IPN.",
      });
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
      res.status(400).json({
        status: "error",
        message: "Missing val_id for IPN validation.",
      });
      return;
    }

    const validation = await validateSslCommerzPayment(valId);

    if (
      !validation.valid ||
      (appointment.transactionId &&
        validation.tranId !== appointment.transactionId) ||
      validation.amount + 0.01 < appointment.consultationFee
    ) {
      res.status(400).json({
        status: "error",
        message: "SSLCommerz payment validation failed.",
      });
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
    res.status(500).json({
      status: "error",
      message: "Failed to process payment IPN.",
    });
  }
};
