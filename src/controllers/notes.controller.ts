import fs from "node:fs";
import path from "node:path";
import type { Response } from "express";
import mongoose from "mongoose";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { Appointment } from "../models/appointment.model";
import { Prescription } from "../models/prescription.model";
import type { AuthenticatedRequest } from "../types/auth-request";
import { sendError } from "../utils/http-error";

interface PopulatedPerson {
  _id: mongoose.Types.ObjectId;
  name: string;
  email?: string;
  phone?: string;
  department?: string;
  clinic?: string;
  location?: string;
  licenseNumber?: string;
}

const MISSING = "...";

const sanitizePdfText = (input: string): string => {
  return input
    .replace(/\u09F3/g, "BDT ")
    .replace(
      /[^\x20-\x7E\xA0-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g,
      ""
    )
    .trim();
};

const displayVal = (value?: string | null): string => {
  const cleaned = typeof value === "string" ? sanitizePdfText(value) : "";
  return cleaned || MISSING;
};

const wrapLines = (
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number
): string[] => {
  const safe = sanitizePdfText(text);
  if (!safe) return [];
  const words = safe.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
};

const hexRgb = (hex: string) => {
  const clean = hex.replace("#", "");
  return rgb(
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255
  );
};

const loadLogoBytes = (): Buffer | null => {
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
      // Try next candidate
    }
  }
  return null;
};

const formatUtcDate = (date: Date): string =>
  date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

export const downloadConsultationNotesPdf = async (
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
      .populate("patient", "name email phone")
      .populate("doctor", "name department clinic location licenseNumber")
      .populate("slot", "mode");

    if (!appointment) {
      sendError(res, 404, "Appointment not found.");
      return;
    }

    const patientObj = appointment.patient as unknown as PopulatedPerson | null;
    const doctorObj = appointment.doctor as unknown as PopulatedPerson | null;
    const slotObj = appointment.slot as unknown as { mode?: string } | null;

    const userId = String(req.user._id);
    const isAuthorized =
      req.user.role === "admin" ||
      (patientObj && String(patientObj._id) === userId) ||
      (doctorObj && String(doctorObj._id) === userId);

    if (!isAuthorized) {
      sendError(
        res,
        403,
        "You do not have permission to download these consultation notes.",
        "FORBIDDEN"
      );
      return;
    }

    const prescription = await Prescription.findOne({
      appointment: appointment._id,
    }).sort({ createdAt: -1 });

    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const { width, height } = page.getSize();

    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const tealPrimary = hexRgb("#0d9488");
    const tealDark = hexRgb("#115e59");
    const tealTint = hexRgb("#f0fdfa");
    const slate900 = hexRgb("#0f172a");
    const slate600 = hexRgb("#475569");
    const slateBorder = hexRgb("#cbd5e1");
    const white = rgb(1, 1, 1);

    // Top Header Banner
    const headerH = 86;
    page.drawRectangle({
      x: 0,
      y: height - headerH,
      width,
      height: headerH,
      color: tealPrimary,
    });

    const logoBytes = loadLogoBytes();
    let titleStartX = 42;
    if (logoBytes) {
      try {
        const logoImg = await pdfDoc.embedPng(logoBytes);
        page.drawImage(logoImg, {
          x: 42,
          y: height - 62,
          width: 36,
          height: 36,
        });
        titleStartX = 88;
      } catch {
        // Fallback without logo
      }
    }

    page.drawText("SafeCare", {
      x: titleStartX,
      y: height - 42,
      size: 20,
      font: fontBold,
      color: white,
    });
    page.drawText("CONSULTATION NOTES & PRESCRIPTION", {
      x: titleStartX,
      y: height - 60,
      size: 9.5,
      font: fontBold,
      color: rgb(0.85, 0.98, 0.96),
    });

    const refCode = `CN-${String(appointment._id).slice(-8).toUpperCase()}`;
    const refText = `Ref: ${refCode}`;
    const refWidth = fontBold.widthOfTextAtSize(refText, 10);
    page.drawText(refText, {
      x: width - 42 - refWidth,
      y: height - 42,
      size: 10,
      font: fontBold,
      color: white,
    });

    const statusLine = `Status: ${appointment.status} | Attendance: ${appointment.attendance || "Not Marked"}`;
    const statusWidth = fontRegular.widthOfTextAtSize(statusLine, 8.5);
    page.drawText(statusLine, {
      x: width - 42 - statusWidth,
      y: height - 58,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.9, 0.99, 0.97),
    });

    let cursorY = height - headerH - 26;
    const marginX = 42;
    const contentW = width - marginX * 2;
    const colGap = 16;
    const colW = (contentW - colGap) / 2;

    // Patient & Doctor Info Cards
    const cardH = 104;
    page.drawRectangle({
      x: marginX,
      y: cursorY - cardH,
      width: colW,
      height: cardH,
      color: tealTint,
      borderColor: slateBorder,
      borderWidth: 0.75,
    });
    page.drawRectangle({
      x: marginX + colW + colGap,
      y: cursorY - cardH,
      width: colW,
      height: cardH,
      color: tealTint,
      borderColor: slateBorder,
      borderWidth: 0.75,
    });

    // Patient card text
    page.drawText("PATIENT DETAILS", {
      x: marginX + 12,
      y: cursorY - 20,
      size: 8.5,
      font: fontBold,
      color: tealDark,
    });
    page.drawText(displayVal(patientObj?.name), {
      x: marginX + 12,
      y: cursorY - 38,
      size: 11.5,
      font: fontBold,
      color: slate900,
    });
    page.drawText(
      `Phone: ${displayVal(appointment.contactPhone || patientObj?.phone)}`,
      {
        x: marginX + 12,
        y: cursorY - 56,
        size: 9,
        font: fontRegular,
        color: slate600,
      }
    );
    page.drawText(`Date: ${formatUtcDate(appointment.date)}`, {
      x: marginX + 12,
      y: cursorY - 72,
      size: 9,
      font: fontRegular,
      color: slate600,
    });
    const modeLabel =
      appointment.consultationMode || slotObj?.mode || MISSING;
    page.drawText(`Time: ${displayVal(appointment.slotTime)} (${modeLabel})`, {
      x: marginX + 12,
      y: cursorY - 88,
      size: 9,
      font: fontRegular,
      color: slate600,
    });

    // Specialist card text
    const rightX = marginX + colW + colGap + 12;
    page.drawText("SPECIALIST DETAILS", {
      x: rightX,
      y: cursorY - 20,
      size: 8.5,
      font: fontBold,
      color: tealDark,
    });
    page.drawText(displayVal(doctorObj?.name), {
      x: rightX,
      y: cursorY - 38,
      size: 11.5,
      font: fontBold,
      color: slate900,
    });
    page.drawText(`Department: ${displayVal(doctorObj?.department)}`, {
      x: rightX,
      y: cursorY - 56,
      size: 9,
      font: fontRegular,
      color: slate600,
    });
    page.drawText(`BMDC Reg No: ${displayVal(doctorObj?.licenseNumber)}`, {
      x: rightX,
      y: cursorY - 72,
      size: 9,
      font: fontRegular,
      color: slate600,
    });
    const clinicLoc = [doctorObj?.clinic, doctorObj?.location]
      .filter(Boolean)
      .join(", ");
    page.drawText(`Clinic: ${displayVal(clinicLoc)}`, {
      x: rightX,
      y: cursorY - 88,
      size: 9,
      font: fontRegular,
      color: slate600,
    });

    cursorY -= cardH + 24;

    // Consultation Notes / Reason & Medical History
    page.drawText("CONSULTATION NOTES & CLINICAL CONTEXT", {
      x: marginX,
      y: cursorY,
      size: 10,
      font: fontBold,
      color: tealDark,
    });
    cursorY -= 8;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: width - marginX, y: cursorY },
      thickness: 0.75,
      color: slateBorder,
    });
    cursorY -= 16;

    const reasonText = `Reason for Visit: ${displayVal(appointment.reason)}`;
    for (const line of wrapLines(reasonText, fontRegular, 9.5, contentW)) {
      page.drawText(line, {
        x: marginX,
        y: cursorY,
        size: 9.5,
        font: fontRegular,
        color: slate900,
      });
      cursorY -= 14;
    }

    if (appointment.medicalHistory) {
      cursorY -= 4;
      const historyText = `Medical History: ${displayVal(appointment.medicalHistory)}`;
      for (const line of wrapLines(historyText, fontRegular, 9.5, contentW)) {
        page.drawText(line, {
          x: marginX,
          y: cursorY,
          size: 9.5,
          font: fontRegular,
          color: slate600,
        });
        cursorY -= 14;
      }
    }

    cursorY -= 14;

    // Prescription Section
    page.drawText("DIGITAL PRESCRIPTION", {
      x: marginX,
      y: cursorY,
      size: 10,
      font: fontBold,
      color: tealDark,
    });
    cursorY -= 8;
    page.drawLine({
      start: { x: marginX, y: cursorY },
      end: { x: width - marginX, y: cursorY },
      thickness: 0.75,
      color: slateBorder,
    });
    cursorY -= 18;

    if (!prescription || prescription.medicines.length === 0) {
      page.drawRectangle({
        x: marginX,
        y: cursorY - 36,
        width: contentW,
        height: 36,
        color: rgb(0.97, 0.98, 0.99),
        borderColor: slateBorder,
        borderWidth: 0.75,
      });
      page.drawText("No prescription yet", {
        x: marginX + 14,
        y: cursorY - 22,
        size: 10,
        font: fontBold,
        color: slate600,
      });
      cursorY -= 54;
    } else {
      // Table header
      const rowH = 24;
      page.drawRectangle({
        x: marginX,
        y: cursorY - rowH,
        width: contentW,
        height: rowH,
        color: tealPrimary,
      });
      page.drawText("#", {
        x: marginX + 10,
        y: cursorY - 16,
        size: 9,
        font: fontBold,
        color: white,
      });
      page.drawText("Medicine", {
        x: marginX + 36,
        y: cursorY - 16,
        size: 9,
        font: fontBold,
        color: white,
      });
      page.drawText("Dosage", {
        x: marginX + 275,
        y: cursorY - 16,
        size: 9,
        font: fontBold,
        color: white,
      });
      page.drawText("Duration", {
        x: marginX + 395,
        y: cursorY - 16,
        size: 9,
        font: fontBold,
        color: white,
      });
      cursorY -= rowH;

      prescription.medicines.forEach((med, idx) => {
        if (cursorY < 130) return;
        const fill = idx % 2 === 0 ? white : rgb(0.98, 0.99, 1);
        page.drawRectangle({
          x: marginX,
          y: cursorY - rowH,
          width: contentW,
          height: rowH,
          color: fill,
          borderColor: slateBorder,
          borderWidth: 0.5,
        });
        page.drawText(String(idx + 1), {
          x: marginX + 10,
          y: cursorY - 16,
          size: 9,
          font: fontRegular,
          color: slate600,
        });
        page.drawText(displayVal(med.name).slice(0, 42), {
          x: marginX + 36,
          y: cursorY - 16,
          size: 9,
          font: fontBold,
          color: slate900,
        });
        page.drawText(displayVal(med.dosage).slice(0, 22), {
          x: marginX + 275,
          y: cursorY - 16,
          size: 9,
          font: fontRegular,
          color: slate900,
        });
        page.drawText(displayVal(med.duration).slice(0, 20), {
          x: marginX + 395,
          y: cursorY - 16,
          size: 9,
          font: fontRegular,
          color: slate900,
        });
        cursorY -= rowH;
      });

      cursorY -= 16;

      // Doctor Advice
      page.drawText("DOCTOR'S ADVICE", {
        x: marginX,
        y: cursorY,
        size: 9.5,
        font: fontBold,
        color: tealDark,
      });
      cursorY -= 14;
      const adviceLines = prescription.advice
        ? wrapLines(prescription.advice, fontRegular, 9.5, contentW)
        : ["No additional clinical advice recorded."];
      for (const line of adviceLines) {
        if (cursorY < 90) break;
        page.drawText(line, {
          x: marginX,
          y: cursorY,
          size: 9.5,
          font: fontRegular,
          color: slate900,
        });
        cursorY -= 14;
      }
    }

    // Bottom Footer Bar
    page.drawRectangle({
      x: 0,
      y: 0,
      width,
      height: 44,
      color: tealTint,
    });
    page.drawLine({
      start: { x: 0, y: 44 },
      end: { x: width, y: 44 },
      thickness: 1,
      color: tealPrimary,
    });
    page.drawText(
      `Generated on ${formatUtcDate(new Date())} by SafeCare Telehealth Platform. Follow your physician's guidance.`,
      {
        x: marginX,
        y: 18,
        size: 8,
        font: fontRegular,
        color: slate600,
      }
    );

    const pdfBytes = await pdfDoc.save();
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="SafeCare-Notes-${refCode}.pdf"`
    );
    res.status(200).send(Buffer.from(pdfBytes));
  } catch {
    sendError(res, 500, "Failed to generate consultation notes PDF.");
  }
};
