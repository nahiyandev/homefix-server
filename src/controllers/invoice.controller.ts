import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import mongoose from "mongoose";
import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from "pdf-lib";
import QRCode from "qrcode";
import { Appointment } from "../models/appointment.model";
import { SiteSettings } from "../models/settings.model";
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
  licenseNumber?: string;
  experienceYears?: number;
}

const MISSING_PLACEHOLDER = "...";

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

const deriveInvoiceNumber = (transactionId: string): string => {
  const scMatch = /^SC-([A-Za-z0-9]+)/i.exec(transactionId.trim());
  if (scMatch?.[1]) {
    return `INV-${scMatch[1].toUpperCase()}`;
  }
  const clean = transactionId.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return `INV-${clean.slice(-8) || "00000000"}`;
};

const displayValue = (value?: string | null): string => {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed || MISSING_PLACEHOLDER;
};

// Standard PDF Helvetica fonts use WinAnsi encoding; replace unsupported characters safely
const sanitizePdfText = (input: string): string => {
  return input
    .replace(/\u09F3/g, "BDT ")
    .replace(
      /[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g,
      ""
    )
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

const loadInvoiceLogoBytes = (): Buffer | null => {
  const candidates = [
    path.resolve(process.cwd(), "assets", "safecare-logo-white.png"),
    path.resolve(__dirname, "../../assets/safecare-logo-white.png"),
  ];

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath);
      }
    } catch {
      // Try next candidate path or fall back cleanly without logo
    }
  }

  return null;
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
    const [appointment, siteSettings] = await Promise.all([
      Appointment.findById(appointmentId)
        .populate("patient", "name email phone")
        .populate(
          "doctor",
          "name department clinic location licenseNumber experienceYears"
        ),
      SiteSettings.findOne({ key: "default" }).lean(),
    ]);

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
    const invoiceNumber = deriveInvoiceNumber(transactionId);
    const paymentMethod = formatPaymentMethodLabel(transaction?.method);
    const cardSuffix = transaction?.cardLast4 || MISSING_PLACEHOLDER;
    const paymentMethodDisplay = `${paymentMethod} \u2022\u2022\u2022\u2022 ${cardSuffix}`;
    const paymentDate = transaction?.createdAt || appointment.createdAt;
    const amountPaid =
      typeof transaction?.amount === "number"
        ? transaction.amount
        : appointment.consultationFee;
    const consultationFee =
      typeof appointment.consultationFee === "number" &&
      appointment.consultationFee > 0
        ? appointment.consultationFee
        : amountPaid;

    const officeAddress = displayValue(siteSettings?.officeAddress);
    const officePhone = displayValue(siteSettings?.officePhone);
    const officeEmail = displayValue(siteSettings?.officeEmail);

    const doctorBmdc = displayValue(doctorObj?.licenseNumber);
    const doctorExperience =
      typeof doctorObj?.experienceYears === "number"
        ? `${doctorObj.experienceYears} ${doctorObj.experienceYears === 1 ? "year" : "years"}`
        : MISSING_PLACEHOLDER;

    const safeFileName = `SafeCare-Invoice-${transactionId.replace(/[^a-zA-Z0-9_-]/g, "")}.pdf`;

    // Build A4 PDF with pdf-lib (pure JS, built-in Helvetica StandardFonts)
    const pdfDoc = await PDFDocument.create();
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const page = pdfDoc.addPage([pageWidth, pageHeight]);

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const colorTeal = hexRgb("#0d9488");
    const colorTealDark = hexRgb("#0f766e");
    const colorTealSoft = hexRgb("#f0fdfa");
    const colorTealBorder = hexRgb("#ccfbf1");
    const colorWhite = hexRgb("#ffffff");
    const colorMint = hexRgb("#ccfbf1");
    const colorSlate900 = hexRgb("#0f172a");
    const colorSlate700 = hexRgb("#334155");
    const colorSlate600 = hexRgb("#475569");
    const colorSlate500 = hexRgb("#64748b");
    const colorSlate300 = hexRgb("#cbd5e1");
    const colorSlate200 = hexRgb("#e2e8f0");
    const colorSlate50 = hexRgb("#f8fafc");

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
        start: { x: 48, y: lineY },
        end: { x: 547, y: lineY },
        thickness: 1,
        color,
      });
    };

    // Diagonal "PAID" watermark behind content
    page.drawText("PAID", {
      x: 195,
      y: 350,
      size: 96,
      font: fontBold,
      color: colorTeal,
      opacity: 0.08,
      rotate: degrees(32),
    });

    // Header band
    page.drawRectangle({
      x: 0,
      y: pageHeight - 102,
      width: pageWidth,
      height: 102,
      color: colorTeal,
    });

    let brandTextX = 48;
    const logoBytes = loadInvoiceLogoBytes();
    if (logoBytes) {
      try {
        const logoImage = await pdfDoc.embedPng(logoBytes);
        const logoSize = 36;
        page.drawImage(logoImage, {
          x: 48,
          y: pageHeight - 33 - logoSize,
          width: logoSize,
          height: logoSize,
        });
        brandTextX = 94;
      } catch (logoError) {
        // Fallback: generate invoice without logo instead of failing with 500
        console.warn(
          "[SafeCare Invoice] Could not embed header logo:",
          logoError instanceof Error ? logoError.message : String(logoError)
        );
      }
    }

    drawTextTop("SafeCare", brandTextX, 28, {
      font: fontBold,
      size: 24,
      color: colorWhite,
    });

    drawTextTop("Telehealth & Specialist Care Booking Platform", brandTextX, 60, {
      font: fontRegular,
      size: 10,
      color: colorMint,
    });

    drawTextTop("PAYMENT INVOICE", 347, 26, {
      font: fontBold,
      size: 16,
      color: colorWhite,
      align: "right",
      width: 200,
    });

    drawTextTop(`Invoice No: ${invoiceNumber}`, 347, 49, {
      font: fontBold,
      size: 10,
      color: colorWhite,
      align: "right",
      width: 200,
    });

    drawTextTop("STATUS: PAID", 347, 66, {
      font: fontRegular,
      size: 9.5,
      color: colorMint,
      align: "right",
      width: 200,
    });

    // Office contact strip (populated from Admin Site Settings; "..." when unset)
    page.drawRectangle({
      x: 0,
      y: pageHeight - 128,
      width: pageWidth,
      height: 26,
      color: colorTealSoft,
    });
    page.drawLine({
      start: { x: 0, y: pageHeight - 128 },
      end: { x: pageWidth, y: pageHeight - 128 },
      thickness: 0.8,
      color: colorTealBorder,
    });

    drawTextTop(
      `Address: ${officeAddress}   |   Phone: ${officePhone}   |   Email: ${officeEmail}`,
      48,
      110,
      {
        font: fontRegular,
        size: 8.5,
        color: colorSlate700,
        width: 499,
      }
    );

    // Invoice Summary
    let y = 146;
    drawTextTop("Invoice Summary", 48, y, {
      font: fontBold,
      size: 11,
      color: colorSlate900,
    });
    y += 20;

    const metaRows: Array<[string, string]> = [
      ["Invoice Number", invoiceNumber],
      ["Transaction ID", transactionId],
      ["Payment Date", formatDisplayDate(paymentDate)],
      ["Payment Method", paymentMethodDisplay],
      ["Payment Status", "Paid"],
    ];

    for (const [label, value] of metaRows) {
      drawTextTop(label, 48, y, {
        font: fontRegular,
        size: 9.5,
        color: colorSlate500,
      });
      drawTextTop(value, 180, y, {
        font: fontBold,
        size: 9.5,
        color: colorSlate900,
        width: 367,
      });
      y += 16;
    }

    y += 10;

    // Patient & Specialist cards side by side with light background
    const cardTop = y;
    const cardHeight = 114;
    const leftCardX = 48;
    const rightCardX = 306;
    const cardWidth = 241;

    page.drawRectangle({
      x: leftCardX,
      y: pageHeight - cardTop - cardHeight,
      width: cardWidth,
      height: cardHeight,
      color: colorSlate50,
      borderColor: colorSlate200,
      borderWidth: 1,
    });

    page.drawRectangle({
      x: rightCardX,
      y: pageHeight - cardTop - cardHeight,
      width: cardWidth,
      height: cardHeight,
      color: colorTealSoft,
      borderColor: colorTealBorder,
      borderWidth: 1,
    });

    // Left card: Patient Details
    let leftY = cardTop + 12;
    drawTextTop("Patient Details", leftCardX + 12, leftY, {
      font: fontBold,
      size: 10,
      color: colorTealDark,
    });
    leftY += 18;
    drawTextTop(displayValue(patientObj?.name || req.user.name), leftCardX + 12, leftY, {
      font: fontBold,
      size: 10,
      color: colorSlate900,
      width: cardWidth - 24,
    });
    leftY += 15;
    drawTextTop(
      `Email: ${displayValue(patientObj?.email || req.user.email)}`,
      leftCardX + 12,
      leftY,
      {
        font: fontRegular,
        size: 9,
        color: colorSlate600,
        width: cardWidth - 24,
      }
    );
    leftY += 14;
    drawTextTop(
      `Phone: ${displayValue(patientObj?.phone)}`,
      leftCardX + 12,
      leftY,
      {
        font: fontRegular,
        size: 9,
        color: colorSlate600,
        width: cardWidth - 24,
      }
    );

    // Right card: Specialist Details (BMDC + Experience + Clinic + Location)
    let rightY = cardTop + 12;
    drawTextTop("Specialist Details", rightCardX + 12, rightY, {
      font: fontBold,
      size: 10,
      color: colorTealDark,
    });
    rightY += 18;
    drawTextTop(displayValue(doctorObj?.name), rightCardX + 12, rightY, {
      font: fontBold,
      size: 10,
      color: colorSlate900,
      width: cardWidth - 24,
    });
    rightY += 15;
    drawTextTop(
      `Department: ${displayValue(doctorObj?.department)}`,
      rightCardX + 12,
      rightY,
      {
        font: fontRegular,
        size: 8.8,
        color: colorSlate600,
        width: cardWidth - 24,
      }
    );
    rightY += 13.5;
    drawTextTop(
      `BMDC No: ${doctorBmdc}  |  Exp: ${doctorExperience}`,
      rightCardX + 12,
      rightY,
      {
        font: fontRegular,
        size: 8.8,
        color: colorSlate600,
        width: cardWidth - 24,
      }
    );
    rightY += 13.5;
    drawTextTop(
      `Clinic: ${displayValue(doctorObj?.clinic)}`,
      rightCardX + 12,
      rightY,
      {
        font: fontRegular,
        size: 8.8,
        color: colorSlate600,
        width: cardWidth - 24,
      }
    );
    rightY += 13.5;
    drawTextTop(
      `Location: ${displayValue(doctorObj?.location)}`,
      rightCardX + 12,
      rightY,
      {
        font: fontRegular,
        size: 8.8,
        color: colorSlate600,
        width: cardWidth - 24,
      }
    );

    y = cardTop + cardHeight + 22;

    // Consultation Details table
    drawTextTop("Consultation Details", 48, y, {
      font: fontBold,
      size: 11,
      color: colorSlate900,
    });
    y += 18;

    // Teal table header row with white text
    page.drawRectangle({
      x: 48,
      y: pageHeight - y - 28,
      width: 499,
      height: 28,
      color: colorTeal,
    });

    drawTextTop("Description", 60, y + 9, {
      font: fontBold,
      size: 9.5,
      color: colorWhite,
    });
    drawTextTop("Appointment Date", 258, y + 9, {
      font: fontBold,
      size: 9.5,
      color: colorWhite,
    });
    drawTextTop("Slot", 382, y + 9, {
      font: fontBold,
      size: 9.5,
      color: colorWhite,
    });
    drawTextTop("Fee (BDT)", 458, y + 9, {
      font: fontBold,
      size: 9.5,
      color: colorWhite,
      align: "right",
      width: 77,
    });

    y += 28;

    // Alternating light-tinted table row
    page.drawRectangle({
      x: 48,
      y: pageHeight - y - 34,
      width: 499,
      height: 34,
      color: colorSlate50,
      borderColor: colorSlate200,
      borderWidth: 0.75,
    });

    drawTextTop(
      `Consultation \u2014 ${displayValue(doctorObj?.department)}`,
      60,
      y + 12,
      {
        font: fontRegular,
        size: 9.5,
        color: colorSlate900,
        width: 190,
      }
    );
    drawTextTop(formatDisplayDate(appointment.date), 258, y + 12, {
      font: fontRegular,
      size: 9.5,
      color: colorSlate900,
      width: 118,
    });
    drawTextTop(appointment.slotTime, 382, y + 12, {
      font: fontRegular,
      size: 9.5,
      color: colorSlate900,
      width: 70,
    });
    drawTextTop(`BDT ${consultationFee.toLocaleString("en-US")}`, 458, y + 12, {
      font: fontBold,
      size: 9.5,
      color: colorSlate900,
      align: "right",
      width: 77,
    });

    y += 48;

    // Summary box (Consultation Fee + Total Paid)
    const summaryBoxX = 327;
    const summaryBoxW = 220;
    const summaryBoxH = 66;
    page.drawRectangle({
      x: summaryBoxX,
      y: pageHeight - y - summaryBoxH,
      width: summaryBoxW,
      height: summaryBoxH,
      color: colorTealSoft,
      borderColor: colorTealBorder,
      borderWidth: 1,
    });

    drawTextTop("Consultation Fee", summaryBoxX + 14, y + 12, {
      font: fontRegular,
      size: 9.5,
      color: colorSlate600,
    });
    drawTextTop(
      `BDT ${consultationFee.toLocaleString("en-US")}`,
      summaryBoxX + 110,
      y + 12,
      {
        font: fontBold,
        size: 9.5,
        color: colorSlate900,
        align: "right",
        width: 96,
      }
    );

    const summaryMidY = pageHeight - (y + 33);
    page.drawLine({
      start: { x: summaryBoxX + 14, y: summaryMidY },
      end: { x: summaryBoxX + summaryBoxW - 14, y: summaryMidY },
      thickness: 0.75,
      color: colorTealBorder,
    });

    drawTextTop("Total Paid", summaryBoxX + 14, y + 42, {
      font: fontBold,
      size: 11.5,
      color: colorSlate900,
    });
    drawTextTop(
      `BDT ${amountPaid.toLocaleString("en-US")}`,
      summaryBoxX + 100,
      y + 42,
      {
        font: fontBold,
        size: 11.5,
        color: colorTealDark,
        align: "right",
        width: 106,
      }
    );

    y += summaryBoxH + 14;
    drawTextTop("Thank you for choosing SafeCare.", 327, y, {
      font: fontBold,
      size: 9.5,
      color: colorTealDark,
      align: "right",
      width: 220,
    });

    // QR Code verification section at lower portion of page
    const qrBuffer = await QRCode.toBuffer(transactionId, {
      type: "png",
      width: 160,
      margin: 1,
      color: { dark: "#0f172a", light: "#ffffff" },
    });
    const qrImage = await pdfDoc.embedPng(qrBuffer);

    const qrTop = 668;
    const qrSize = 74;
    drawDivider(qrTop - 12, colorSlate200);

    page.drawImage(qrImage, {
      x: 48,
      y: pageHeight - qrTop - qrSize,
      width: qrSize,
      height: qrSize,
    });

    drawTextTop("Invoice Verification", 136, qrTop + 6, {
      font: fontBold,
      size: 10,
      color: colorSlate900,
    });
    drawTextTop(
      `Scan to verify \u2014 Transaction ID: ${transactionId}`,
      136,
      qrTop + 23,
      {
        font: fontRegular,
        size: 9,
        color: colorSlate700,
        width: 410,
      }
    );
    drawTextTop(
      "Verify this invoice at safecare-health.vercel.app",
      136,
      qrTop + 39,
      {
        font: fontBold,
        size: 9,
        color: colorTealDark,
        width: 410,
      }
    );
    drawTextTop(
      `SafeCare \u2014 Telehealth & Specialist Care Booking Platform. This invoice confirms payment received via ${paymentMethod}.`,
      136,
      qrTop + 56,
      {
        font: fontRegular,
        size: 8.2,
        color: colorSlate500,
        width: 410,
      }
    );

    // Bottom teal accent bar
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWidth,
      height: 8,
      color: colorTeal,
    });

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
