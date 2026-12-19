import type { Response } from "express";
import mongoose from "mongoose";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { Appointment } from "../models/appointment.model";
import { Transaction } from "../models/transaction.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { sendError } from "../utils/http-error";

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
    timeZone: "UTC",
  });
};

const formatPaymentMethodLabel = (rawMethod?: string): string => {
  const trimmed = (rawMethod || "").trim();
  const normalized = trimmed.toLowerCase();
  if (normalized === "stripe") return "Stripe";
  if (normalized === "sslcommerz") return "SSLCommerz";
  return trimmed || "SSLCommerz";
};

// Standard PDF Helvetica fonts use WinAnsi encoding; replace unsupported characters safely
const sanitizePdfText = (input: string): string => {
  return input
    .replace(/\u09F3/g, "BDT ")
    .replace(/[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, "")
    .trim();
};

const truncateToWidth = (
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number
): string => {
  const safe = sanitizePdfText(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) {
    return safe;
  }
  const ellipsis = "...";
  let cut = safe;
  while (
    cut.length > 0 &&
    font.widthOfTextAtSize(`${cut}${ellipsis}`, size) > maxWidth
  ) {
    cut = cut.slice(0, -1);
  }
  return `${cut}${ellipsis}`;
};

const hexRgb = (hex: string) => {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
};

export const downloadPaymentInvoice = async (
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

  if (!mongoose.Types.ObjectId.isValid(appointmentId)) {
    sendError(res, 404, "Appointment not found.");
    return;
  }

  try {
    const appointment = await Appointment.findById(appointmentId)
      .populate("patient", "name email phone")
      .populate("doctor", "name department clinic location");

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    const patientObj = appointment.patient as unknown as PopulatedUser | null;
    const doctorObj = appointment.doctor as unknown as PopulatedUser | null;
    const ownerId = patientObj
      ? String(patientObj._id)
      : String(appointment.patient);

    if (ownerId !== String(req.user._id)) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    if (appointment.paymentStatus !== "Paid") {
      sendError(
        res,
        400,
        "Invoice download is only available for paid appointments."
      );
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
    const paymentMethod = formatPaymentMethodLabel(transaction?.method);
    const paymentDate = transaction?.createdAt || appointment.createdAt;
    const amountPaid =
      typeof transaction?.amount === "number"
        ? transaction.amount
        : appointment.consultationFee;

    const safeFileName = `SafeCare-Invoice-${transactionId.replace(/[^a-zA-Z0-9_-]/g, "")}.pdf`;

    // Build A4 PDF with pdf-lib (pure JS, built-in Helvetica StandardFonts)
    const pdfDoc = await PDFDocument.create();
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const page = pdfDoc.addPage([pageWidth, pageHeight]);

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const colorTeal = hexRgb("#0d9488");
    const colorWhite = hexRgb("#ffffff");
    const colorMint = hexRgb("#ccfbf1");
    const colorSlate900 = hexRgb("#0f172a");
    const colorSlate700 = hexRgb("#334155");
    const colorSlate600 = hexRgb("#475569");
    const colorSlate500 = hexRgb("#64748b");
    const colorSlate300 = hexRgb("#cbd5e1");
    const colorSlate200 = hexRgb("#e2e8f0");
    const colorSlate100 = hexRgb("#f1f5f9");

    const drawTextTop = (
      rawText: string,
      x: number,
      topY: number,
      options: {
        font: PDFFont;
        size: number;
        color: ReturnType<typeof rgb>;
        align?: "left" | "right" | "center";
        width?: number;
      }
    ): void => {
      const text = options.width
        ? truncateToWidth(rawText, options.font, options.size, options.width)
        : sanitizePdfText(rawText);
      const textWidth = options.font.widthOfTextAtSize(text, options.size);
      let drawX = x;
      if (options.align === "right" && options.width) {
        drawX = x + options.width - textWidth;
      } else if (options.align === "center" && options.width) {
        drawX = x + (options.width - textWidth) / 2;
      }
      page.drawText(text, {
        x: drawX,
        y: pageHeight - topY - options.size,
        size: options.size,
        font: options.font,
        color: options.color,
      });
    };

    const drawDivider = (topY: number, color = colorSlate200): void => {
      const lineY = pageHeight - topY;
      page.drawLine({
        start: { x: 50, y: lineY },
        end: { x: 545, y: lineY },
        thickness: 1,
        color,
      });
    };

    // Header band
    page.drawRectangle({
      x: 0,
      y: pageHeight - 108,
      width: pageWidth,
      height: 108,
      color: colorTeal,
    });

    drawTextTop("SafeCare", 50, 32, {
      font: fontBold,
      size: 24,
      color: colorWhite,
    });

    drawTextTop("Telehealth & Specialist Care Booking Platform", 50, 64, {
      font: fontRegular,
      size: 10,
      color: colorMint,
    });

    drawTextTop("PAYMENT INVOICE", 350, 38, {
      font: fontBold,
      size: 16,
      color: colorWhite,
      align: "right",
      width: 195,
    });

    drawTextTop("STATUS: PAID", 350, 62, {
      font: fontRegular,
      size: 10,
      color: colorMint,
      align: "right",
      width: 195,
    });

    // Invoice metadata
    let y = 136;
    drawTextTop("Invoice Summary", 50, y, {
      font: fontBold,
      size: 11,
      color: colorSlate900,
    });
    y += 22;

    const metaRows: Array<[string, string]> = [
      ["Transaction ID", transactionId],
      ["Payment Date", formatDisplayDate(paymentDate)],
      ["Payment Method", paymentMethod],
      ["Payment Status", "Paid"],
    ];

    for (const [label, value] of metaRows) {
      drawTextTop(label, 50, y, {
        font: fontRegular,
        size: 10,
        color: colorSlate500,
      });
      drawTextTop(value, 190, y, {
        font: fontBold,
        size: 10,
        color: colorSlate900,
        width: 355,
      });
      y += 18;
    }

    y += 12;
    drawDivider(y, colorSlate200);
    y += 20;

    // Patient & Specialist details side by side
    drawTextTop("Patient Details", 50, y, {
      font: fontBold,
      size: 11,
      color: colorTeal,
    });
    drawTextTop("Specialist Details", 300, y, {
      font: fontBold,
      size: 11,
      color: colorTeal,
    });
    y += 20;

    drawTextTop(patientObj?.name || req.user.name, 50, y, {
      font: fontBold,
      size: 10,
      color: colorSlate900,
      width: 235,
    });
    drawTextTop(doctorObj?.name || "Verified Specialist", 300, y, {
      font: fontBold,
      size: 10,
      color: colorSlate900,
      width: 245,
    });
    y += 16;

    drawTextTop(patientObj?.email || req.user.email, 50, y, {
      font: fontRegular,
      size: 9.5,
      color: colorSlate600,
      width: 235,
    });
    drawTextTop(doctorObj?.department || "Specialist Consultation", 300, y, {
      font: fontRegular,
      size: 9.5,
      color: colorSlate600,
      width: 245,
    });
    y += 16;

    if (patientObj?.phone) {
      drawTextTop(`Phone: ${patientObj.phone}`, 50, y, {
        font: fontRegular,
        size: 9.5,
        color: colorSlate600,
        width: 235,
      });
    }
    if (doctorObj?.clinic) {
      drawTextTop(doctorObj.clinic, 300, y, {
        font: fontRegular,
        size: 9.5,
        color: colorSlate600,
        width: 245,
      });
    }

    y += 32;
    drawDivider(y, colorSlate200);
    y += 20;

    // Consultation Details table
    drawTextTop("Consultation Details", 50, y, {
      font: fontBold,
      size: 11,
      color: colorSlate900,
    });
    y += 22;

    page.drawRectangle({
      x: 50,
      y: pageHeight - y - 26,
      width: 495,
      height: 26,
      color: colorSlate100,
    });

    drawTextTop("Description", 62, y + 8, {
      font: fontBold,
      size: 9.5,
      color: colorSlate700,
    });
    drawTextTop("Appointment Date", 260, y + 8, {
      font: fontBold,
      size: 9.5,
      color: colorSlate700,
    });
    drawTextTop("Slot", 380, y + 8, {
      font: fontBold,
      size: 9.5,
      color: colorSlate700,
    });
    drawTextTop("Fee (BDT)", 465, y + 8, {
      font: fontBold,
      size: 9.5,
      color: colorSlate700,
      align: "right",
      width: 70,
    });

    y += 36;
    drawTextTop(
      `Consultation — ${doctorObj?.department || "Specialist"}`,
      62,
      y,
      {
        font: fontRegular,
        size: 10,
        color: colorSlate900,
        width: 190,
      }
    );
    drawTextTop(formatDisplayDate(appointment.date), 260, y, {
      font: fontRegular,
      size: 10,
      color: colorSlate900,
      width: 115,
    });
    drawTextTop(appointment.slotTime, 380, y, {
      font: fontRegular,
      size: 10,
      color: colorSlate900,
      width: 70,
    });
    drawTextTop(`BDT ${amountPaid.toLocaleString("en-US")}`, 455, y, {
      font: fontBold,
      size: 10,
      color: colorSlate900,
      align: "right",
      width: 80,
    });

    y += 36;
    drawDivider(y, colorSlate300);
    y += 18;

    drawTextTop("Total Paid", 340, y, {
      font: fontBold,
      size: 12,
      color: colorSlate900,
    });
    drawTextTop(`BDT ${amountPaid.toLocaleString("en-US")}`, 435, y, {
      font: fontBold,
      size: 12,
      color: colorTeal,
      align: "right",
      width: 100,
    });

    // Footer
    drawTextTop(
      `SafeCare — Telehealth & Specialist Care Booking Platform. This invoice confirms payment received via ${paymentMethod}.`,
      50,
      750,
      {
        font: fontRegular,
        size: 9,
        color: colorSlate500,
        align: "center",
        width: 495,
      }
    );

    const pdfBytes = await pdfDoc.save();
    const pdfBuffer = Buffer.from(pdfBytes);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${safeFileName}"`
    );
    res.setHeader("Content-Length", String(pdfBuffer.length));
    res.status(200).send(pdfBuffer);
  } catch (error) {
    console.error(
      "[SafeCare Invoice] Failed to generate PDF invoice:",
      error instanceof Error
        ? { message: error.message, stack: error.stack }
        : error
    );
    if (!res.headersSent) {
      sendError(res, 500, "Failed to generate PDF invoice.");
    }
  }
};
