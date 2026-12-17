import type { Request, Response } from "express";
import mongoose from "mongoose";
import PDFDocument from "pdfkit";
import { Appointment } from "../models/appointment.model";
import { Transaction } from "../models/transaction.model";

interface PopulatedUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email?: string;
  phone?: string;
  department?: string;
  clinic?: string;
  location?: string;
}

const formatDisplayDate = (value: Date): string => {
  return value.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
};

export const downloadPaymentInvoice = async (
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

  const appointmentId =
    typeof req.params.appointmentId === "string"
      ? req.params.appointmentId.trim()
      : "";

  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    res.status(404).json({
      status: "error",
      message: "Appointment not found.",
    });
    return;
  }

  try {
    const appointment = await Appointment.findById(appointmentId)
      .populate("patient", "name email phone")
      .populate("doctor", "name department clinic location");

    if (!appointment) {
      res.status(404).json({
        status: "error",
        message: "Appointment not found.",
      });
      return;
    }

    const patientObj = appointment.patient as unknown as PopulatedUser | null;
    const doctorObj = appointment.doctor as unknown as PopulatedUser | null;
    const ownerId = patientObj ? String(patientObj._id) : String(appointment.patient);

    if (ownerId !== String(req.user._id)) {
      res.status(403).json({
        status: "error",
        message: "Forbidden. You can only download invoices for your own appointments.",
      });
      return;
    }

    if (appointment.paymentStatus !== "Paid") {
      res.status(400).json({
        status: "error",
        message: "Invoice download is only available for paid appointments.",
      });
      return;
    }

    const transaction = await Transaction.findOne({
      appointment: appointment._id,
      status: "Paid",
    }).sort({ createdAt: -1 });

    const transactionId =
      transaction?.transactionId ||
      appointment.transactionId ||
      `SC-${String(appointment._id).slice(-8).toUpperCase()}`;
    const paymentMethod = transaction?.method || "SSLCommerz";
    const paymentDate = transaction?.createdAt || appointment.createdAt;
    const amountPaid =
      typeof transaction?.amount === "number"
        ? transaction.amount
        : appointment.consultationFee;

    const safeFileName = `SafeCare-Invoice-${transactionId.replace(/[^a-zA-Z0-9_-]/g, "")}.pdf`;

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeFileName}"`
    );

    const doc = new PDFDocument({ size: "A4", margin: 50 });
    doc.pipe(res);

    // Header band
    doc
      .rect(0, 0, doc.page.width, 108)
      .fill("#0d9488");

    doc
      .fillColor("#ffffff")
      .fontSize(24)
      .font("Helvetica-Bold")
      .text("SafeCare", 50, 32);

    doc
      .fontSize(10)
      .font("Helvetica")
      .fillColor("#ccfbf1")
      .text("Telehealth & Specialist Care Booking Platform", 50, 62);

    doc
      .fillColor("#ffffff")
      .fontSize(16)
      .font("Helvetica-Bold")
      .text("PAYMENT INVOICE", 350, 38, { align: "right", width: 195 });

    doc
      .fontSize(10)
      .font("Helvetica")
      .fillColor("#ccfbf1")
      .text("STATUS: PAID", 350, 62, { align: "right", width: 195 });

    // Invoice metadata
    let y = 136;
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text("Invoice Summary", 50, y);
    y += 20;

    const metaRows: Array<[string, string]> = [
      ["Transaction ID", transactionId],
      ["Payment Date", formatDisplayDate(paymentDate)],
      ["Payment Method", paymentMethod],
      ["Payment Status", "Paid"],
    ];

    doc.font("Helvetica").fontSize(10);
    for (const [label, value] of metaRows) {
      doc.fillColor("#64748b").text(label, 50, y);
      doc.fillColor("#0f172a").font("Helvetica-Bold").text(value, 190, y);
      doc.font("Helvetica");
      y += 18;
    }

    y += 12;
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#e2e8f0").stroke();
    y += 20;

    // Patient & Doctor details side by side
    doc.fillColor("#0d9488").font("Helvetica-Bold").fontSize(11).text("Patient Details", 50, y);
    doc.fillColor("#0d9488").font("Helvetica-Bold").fontSize(11).text("Specialist Details", 300, y);
    y += 18;

    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10).text(patientObj?.name || req.user.name, 50, y);
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10).text(doctorObj?.name || "Verified Specialist", 300, y);
    y += 16;

    doc.fillColor("#475569").font("Helvetica").fontSize(9.5);
    doc.text(patientObj?.email || req.user.email, 50, y);
    doc.text(doctorObj?.department || "Specialist Consultation", 300, y);
    y += 15;

    if (patientObj?.phone) {
      doc.text(`Phone: ${patientObj.phone}`, 50, y);
    }
    if (doctorObj?.clinic) {
      doc.text(doctorObj.clinic, 300, y);
    }

    y += 32;
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#e2e8f0").stroke();
    y += 20;

    // Appointment & Fee table
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(11).text("Consultation Details", 50, y);
    y += 20;

    doc.rect(50, y, 495, 26).fill("#f1f5f9");
    doc.fillColor("#334155").font("Helvetica-Bold").fontSize(9.5);
    doc.text("Description", 62, y + 8);
    doc.text("Appointment Date", 260, y + 8);
    doc.text("Slot", 380, y + 8);
    doc.text("Fee (BDT)", 465, y + 8, { width: 70, align: "right" });

    y += 34;
    doc.fillColor("#0f172a").font("Helvetica").fontSize(10);
    doc.text(
      `Consultation — ${doctorObj?.department || "Specialist"}`,
      62,
      y,
      { width: 190 }
    );
    doc.text(formatDisplayDate(appointment.date), 260, y);
    doc.text(appointment.slotTime, 380, y);
    doc
      .font("Helvetica-Bold")
      .text(`BDT ${amountPaid.toLocaleString()}`, 455, y, {
        width: 80,
        align: "right",
      });

    y += 36;
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#cbd5e1").stroke();
    y += 16;

    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(12);
    doc.text("Total Paid", 340, y);
    doc
      .fillColor("#0d9488")
      .text(`BDT ${amountPaid.toLocaleString()}`, 435, y, {
        width: 100,
        align: "right",
      });

    // Footer
    doc
      .fillColor("#64748b")
      .font("Helvetica")
      .fontSize(9)
      .text(
        "SafeCare — Telehealth & Specialist Care Booking Platform. This invoice confirms payment received via SSLCommerz.",
        50,
        740,
        { width: 495, align: "center" }
      );

    doc.end();
  } catch {
    if (!res.headersSent) {
      res.status(500).json({
        status: "error",
        message: "Failed to generate PDF invoice.",
      });
    }
  }
};
